import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Download,
  ExternalLink,
  FileArchive,
  FileText,
  Image as ImageIcon,
  Loader2,
  Lock,
  Paperclip,
  Send,
  Shield,
  Trash2,
} from 'lucide-react';
import type {
  ChatAttachment,
  ChatExportPolicy,
  ChatMessage,
  ChatScope,
  RoomParticipant,
  RoomRole,
} from '../types/rtc';
import {
  ROOM_ROLE_META,
  canUserExportChat,
  canUserSeeChatMessage,
  getRoomPermissions,
} from '../utils/rolesAndPermissions';
import {
  buildChatFileAcceptAttribute,
  formatFileSizeCompact,
  parseSafeVzDeskShortcutUrl,
  validateChatUploadFile,
} from '../utils/vzDeskCatalog';
import {
  buildZipArchive,
  formatChatTranscriptCsv,
  formatChatTranscriptJson,
  formatChatTranscriptTxt,
  type ZipInputEntry,
} from '../utils/chatExportAndZip';
import { decryptBytesAesGcm, encryptBytesAesGcm } from '../utils/e2eeCrypto';

interface RoomChatPanelProps {
  roomSlug: string;
  roomTitle: string;
  myClientId: string;
  myDisplayName: string;
  myRole: RoomRole;
  participants: RoomParticipant[];
  messages: ChatMessage[];
  exportPolicy: ChatExportPolicy;
  roomE2eeEnabled: boolean;
  roomAesKey: CryptoKey | null;
  authFetch: (input: string, init?: RequestInit) => Promise<Response>;
  onSendMessage: (payload: {
    text: string;
    scope: ChatScope;
    targetId?: string;
    targetName?: string;
    attachment?: ChatAttachment;
  }) => Promise<void> | void;
  onDeleteMessage: (messageId: string) => void;
  onChangeExportPolicy: (policy: ChatExportPolicy) => void;
}

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function RoomChatPanel({
  roomSlug,
  roomTitle,
  myClientId,
  myDisplayName,
  myRole,
  participants,
  messages,
  exportPolicy,
  roomE2eeEnabled,
  roomAesKey,
  authFetch,
  onSendMessage,
  onDeleteMessage,
  onChangeExportPolicy,
}: RoomChatPanelProps) {
  const perms = useMemo(() => getRoomPermissions(myRole), [myRole]);
  const canExport = useMemo(() => canUserExportChat(myRole, exportPolicy), [myRole, exportPolicy]);

  const [scope, setScope] = useState<ChatScope>('everyone');
  const [dmTargetId, setDmTargetId] = useState<string>('');
  const [chatInput, setChatInput] = useState('');
  const [uploadingFile, setUploadingFile] = useState(false);
  const [exportingZip, setExportingZip] = useState(false);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const dmCandidates = useMemo(
    () => participants.filter((p) => !p.isLocal && p.id !== myClientId),
    [participants, myClientId]
  );

  const effectiveScope: ChatScope =
    scope === 'admins' && !perms.canUseAdminChat ? 'everyone' : scope;

  const visibleMessages = useMemo(
    () => messages.filter((m) => !m.deleted && canUserSeeChatMessage(m, myClientId, myRole)),
    [messages, myClientId, myRole]
  );

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    setNotice(null);

    if (effectiveScope === 'dm') {
      const target = dmCandidates.find((p) => p.id === dmTargetId) || dmCandidates[0];
      if (!target) {
        setNotice('Belum ada peserta lain di ruang untuk menerima pesan pribadi (DM).');
        return;
      }
      await onSendMessage({
        text,
        scope: 'dm',
        targetId: target.id,
        targetName: target.name,
      });
    } else {
      await onSendMessage({ text, scope: effectiveScope });
    }
    setChatInput('');
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNotice(null);

    const validation = validateChatUploadFile(file.name, file.size, file.type);
    if (!validation.valid) {
      setNotice(validation.reason || 'Berkas tidak didukung.');
      return;
    }

    let targetId: string | undefined;
    let targetName: string | undefined;
    if (effectiveScope === 'dm') {
      const target = dmCandidates.find((p) => p.id === dmTargetId) || dmCandidates[0];
      if (!target) {
        setNotice('Pilih penerima DM terlebih dahulu sebelum melampirkan berkas pribadi.');
        return;
      }
      targetId = target.id;
      targetName = target.name;
    }

    setUploadingFile(true);
    try {
      let vzDeskShortcutUrl: string | undefined;
      if (validation.extension === '.vzdesk') {
        const rawText = await file.text();
        vzDeskShortcutUrl = parseSafeVzDeskShortcutUrl(rawText) || undefined;
      }

      const rawBytes = new Uint8Array(await file.arrayBuffer());
      let uploadBody: BodyInit = rawBytes;
      let encrypted = false;
      let ivBase64: string | undefined;

      if (roomE2eeEnabled && roomAesKey) {
        const enc = await encryptBytesAesGcm(roomAesKey, rawBytes);
        uploadBody = enc.ciphertext;
        encrypted = true;
        ivBase64 = enc.ivBase64;
      }

      const qs = new URLSearchParams({
        fileName: validation.sanitizedName,
        scope: effectiveScope,
        uploadedBy: myDisplayName,
      });
      if (targetId) qs.set('targetId', targetId);
      if (encrypted && ivBase64) {
        qs.set('encrypted', '1');
        qs.set('iv', ivBase64);
      }
      if (vzDeskShortcutUrl) {
        qs.set('shortcutUrl', vzDeskShortcutUrl);
      }

      const res = await authFetch(
        `/api/room/${encodeURIComponent(roomSlug)}/chat-files?${qs.toString()}`,
        {
          method: 'POST',
          headers: { 'Content-Type': encrypted ? 'application/octet-stream' : validation.effectiveMimeType },
          body: uploadBody,
        }
      );

      const data = (await res.json().catch(() => ({}))) as {
        attachment?: ChatAttachment;
        error?: string;
      };

      if (!res.ok || !data.attachment) {
        setNotice(data.error || 'Gagal mengunggah lampiran sementara sesi.');
        return;
      }

      const finalAttachment: ChatAttachment = {
        ...data.attachment,
        vzDeskShortcutUrl: data.attachment.vzDeskShortcutUrl || vzDeskShortcutUrl,
        encrypted,
        ivBase64,
      };

      await onSendMessage({
        text: `Melampirkan berkas sementara: ${finalAttachment.fileName}`,
        scope: effectiveScope,
        targetId,
        targetName,
        attachment: finalAttachment,
      });
    } catch {
      setNotice('Terjadi kendala saat mengunggah berkas ke ruang sesi.');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleDownloadAttachment = async (att: ChatAttachment) => {
    setNotice(null);
    setDownloadingId(att.id);
    try {
      const res = await authFetch(att.downloadUrl);
      if (!res.ok) {
        setNotice('Berkas sementara ini sudah tidak tersedia atau sesi telah berakhir.');
        return;
      }
      let bytes = new Uint8Array(await res.arrayBuffer());
      if (att.encrypted) {
        if (!roomAesKey || !att.ivBase64) {
          setNotice('Kunci dekripsi E2EE ruang belum tersedia untuk membuka berkas terenkripsi ini.');
          return;
        }
        bytes = await decryptBytesAesGcm(roomAesKey, bytes, att.ivBase64);
      }
      const blob = new Blob([bytes], { type: att.mimeType || 'application/octet-stream' });
      triggerBlobDownload(blob, att.fileName);
    } catch {
      setNotice('Gagal mengunduh atau mendekripsi berkas sementara.');
    } finally {
      setDownloadingId(null);
    }
  };

  const exportMeta = useMemo(
    () => ({
      roomSlug,
      roomTitle,
      exportedBy: myDisplayName,
      exportedAtIso: new Date().toISOString(),
      e2eeEnabled: roomE2eeEnabled,
    }),
    [roomSlug, roomTitle, myDisplayName, roomE2eeEnabled]
  );

  const handleExportFormat = (format: 'txt' | 'json' | 'csv') => {
    if (!canExport) return;
    if (format === 'txt') {
      const content = formatChatTranscriptTxt(exportMeta, visibleMessages);
      triggerBlobDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), `transkrip-${roomSlug}.txt`);
    } else if (format === 'json') {
      const content = formatChatTranscriptJson(exportMeta, visibleMessages);
      triggerBlobDownload(new Blob([content], { type: 'application/json;charset=utf-8' }), `transkrip-${roomSlug}.json`);
    } else {
      const content = formatChatTranscriptCsv(exportMeta, visibleMessages);
      triggerBlobDownload(new Blob([content], { type: 'text/csv;charset=utf-8' }), `transkrip-${roomSlug}.csv`);
    }
  };

  const handleExportZipBundle = async () => {
    if (!canExport || exportingZip) return;
    setExportingZip(true);
    setNotice(null);
    try {
      const enc = new TextEncoder();
      const entries: ZipInputEntry[] = [
        {
          name: 'transkrip/transkrip.txt',
          data: enc.encode(formatChatTranscriptTxt(exportMeta, visibleMessages)),
        },
        {
          name: 'transkrip/transkrip.json',
          data: enc.encode(formatChatTranscriptJson(exportMeta, visibleMessages)),
        },
        {
          name: 'transkrip/transkrip.csv',
          data: enc.encode(formatChatTranscriptCsv(exportMeta, visibleMessages)),
        },
      ];

      const seenNames = new Set<string>();
      for (const m of visibleMessages) {
        if (!m.attachment) continue;
        try {
          const res = await authFetch(m.attachment.downloadUrl);
          if (!res.ok) continue;
          let bytes = new Uint8Array(await res.arrayBuffer());
          if (m.attachment.encrypted && roomAesKey && m.attachment.ivBase64) {
            bytes = await decryptBytesAesGcm(roomAesKey, bytes, m.attachment.ivBase64);
          }
          let entryName = m.attachment.fileName;
          if (seenNames.has(entryName)) {
            entryName = `${m.attachment.id.slice(-4)}-${entryName}`;
          }
          seenNames.add(entryName);
          entries.push({ name: `lampiran/${entryName}`, data: bytes });
        } catch {
          // Skip unavailable temporary files without failing the entire ZIP export
        }
      }

      const zipBytes = buildZipArchive(entries);
      const strictZip = new Uint8Array(new ArrayBuffer(zipBytes.byteLength));
      strictZip.set(zipBytes);
      triggerBlobDownload(new Blob([strictZip], { type: 'application/zip' }), `arsip-sesi-${roomSlug}.zip`);
    } catch {
      setNotice('Gagal menyusun bundel ZIP arsip obrolan.');
    } finally {
      setExportingZip(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0" data-testid="room-chat-panel">
      {/* Export & Host Export Policy Strip */}
      <div className="px-3.5 py-2 border-b border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
            Ekspor Transkrip &amp; Berkas Sesi
          </span>
          {perms.canChangeExportPolicy && (
            <select
              aria-label="Aturan izin ekspor obrolan"
              data-testid="room-export-policy-select"
              value={exportPolicy}
              onChange={(e) => onChangeExportPolicy(e.target.value as ChatExportPolicy)}
              className="px-2 py-1 rounded-md border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] text-slate-800 dark:text-slate-200 cursor-pointer"
            >
              <option value="host_only">Izin Ekspor: Hanya Host</option>
              <option value="admins_only">Izin Ekspor: Admin (Host/Mod/Collab)</option>
              <option value="everyone">Izin Ekspor: Semua Peserta</option>
            </select>
          )}
        </div>

        {canExport ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleExportFormat('txt')}
              data-testid="export-chat-txt-btn"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
            >
              <FileText className="w-3 h-3" />
              <span>.txt</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportFormat('json')}
              data-testid="export-chat-json-btn"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
            >
              <span>.json</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportFormat('csv')}
              data-testid="export-chat-csv-btn"
              className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] font-mono text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
            >
              <span>.csv</span>
            </button>
            <button
              type="button"
              disabled={exportingZip}
              onClick={() => void handleExportZipBundle()}
              data-testid="export-chat-zip-btn"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[11px] font-medium cursor-pointer"
            >
              {exportingZip ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <FileArchive className="w-3 h-3" />
              )}
              <span>Unduh Semua (.zip)</span>
            </button>
          </div>
        ) : (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Host membatasi ekspor percakapan ({exportPolicy === 'host_only' ? 'hanya Host' : 'khusus Admin'}).
          </p>
        )}
      </div>

      {/* Notice */}
      {notice && (
        <div className="mx-3 mt-2 rounded-lg border border-amber-300 dark:border-amber-500/35 bg-amber-50 dark:bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-300 flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{notice}</span>
        </div>
      )}

      {/* Message List */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {visibleMessages.length === 0 ? (
          <div className="text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
            <p>
              Kirim pesan ke Semua Orang, khusus Admin, atau Pribadi (DM 1:1).
            </p>
            <p className="text-[11px]">
              Mendukung lampiran gambar, media, dokumen, dan seluruh berkas ekosistem VZ Desk (.vzdoc, .vzsheet, .vzslide, .vzflow, .vzdesk, .anf). Berkas otomatis terhapus saat sesi berakhir.
            </p>
          </div>
        ) : (
          visibleMessages.map((m) => {
            const roleLabel =
              m.senderRole && m.senderRole in ROOM_ROLE_META
                ? ROOM_ROLE_META[m.senderRole as RoomRole].shortLabel
                : null;
            const scopeNote =
              m.scope === 'admins'
                ? 'Hanya Admin'
                : m.scope === 'dm'
                  ? `Pribadi → ${m.targetName || 'Peserta'}`
                  : null;

            return (
              <div
                key={m.id}
                data-testid={`chat-msg-${m.id}`}
                className={`rounded-xl border px-3 py-2 text-xs space-y-1.5 ${
                  m.scope === 'admins'
                    ? 'border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/10'
                    : m.scope === 'dm'
                      ? 'border-amber-500/30 bg-amber-50/40 dark:bg-amber-500/10'
                      : 'border-slate-200 dark:border-[#232732] bg-slate-50/60 dark:bg-[#0D1017]'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1 min-w-0">
                    <span className="font-semibold text-slate-900 dark:text-white truncate">
                      {m.senderName}
                    </span>
                    {roleLabel && m.senderRole !== 'participant' && (
                      <span className="text-blue-600 dark:text-blue-400 font-medium">
                        · {roleLabel}
                      </span>
                    )}
                    {scopeNote && (
                      <span className="font-medium text-indigo-700 dark:text-indigo-300">
                        · {scopeNote}
                      </span>
                    )}
                    {m.encrypted && (
                      <span title="Terenkripsi AES-256-GCM" className="text-emerald-600 dark:text-emerald-400">
                        <Lock className="w-3 h-3 inline" />
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="font-mono text-slate-500">{m.timestamp}</span>
                    {perms.canModerateChat && (
                      <button
                        type="button"
                        onClick={() => onDeleteMessage(m.id)}
                        aria-label="Hapus pesan obrolan"
                        title="Hapus pesan (Moderasi)"
                        className="text-slate-400 hover:text-rose-500 cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {m.text && (
                  <p className="text-slate-700 dark:text-slate-200 break-words leading-relaxed">
                    {m.text}
                  </p>
                )}

                {m.attachment && (
                  <div
                    data-testid={`chat-attachment-${m.attachment.id}`}
                    className="rounded-lg border border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] p-2.5 space-y-2"
                  >
                    {m.attachment.isImage && !m.attachment.encrypted && (
                      <img
                        src={m.attachment.downloadUrl}
                        alt={m.attachment.fileName}
                        className="w-full max-h-36 object-cover rounded border border-slate-200 dark:border-[#232732]"
                      />
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white truncate">
                          {m.attachment.isImage ? (
                            <ImageIcon className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                          ) : (
                            <FileText className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                          )}
                          <span className="truncate">{m.attachment.fileName}</span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          {m.attachment.vzDeskAppName ? `${m.attachment.vzDeskAppName} · ` : ''}
                          {m.attachment.extension} · {formatFileSizeCompact(m.attachment.sizeBytes)}
                          {m.attachment.encrypted ? ' · E2EE' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={downloadingId === m.attachment.id}
                        onClick={() => void handleDownloadAttachment(m.attachment!)}
                        data-testid={`download-attachment-${m.attachment.id}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-[11px] font-medium shrink-0 cursor-pointer disabled:opacity-50"
                      >
                        {downloadingId === m.attachment.id ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Download className="w-3 h-3" />
                        )}
                        <span>Unduh</span>
                      </button>
                    </div>

                    {m.attachment.vzDeskShortcutUrl && (
                      <a
                        href={m.attachment.vzDeskShortcutUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                      >
                        <span>Buka Pintasan di VZ Desk ({m.attachment.vzDeskSubdomain || 'desk.vz.gay'})</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Scoped Composer + Ephemeral Attachment Upload */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="p-3 border-t border-slate-200 dark:border-[#232732] space-y-2"
      >
        {/* Target Scope Row */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-slate-500 dark:text-slate-400">Kepada:</span>
          <select
            aria-label="Target penerima obrolan"
            data-testid="room-chat-scope-select"
            value={effectiveScope}
            onChange={(e) => {
              const next = e.target.value as ChatScope;
              setScope(next);
              if (next === 'dm' && !dmTargetId && dmCandidates[0]) {
                setDmTargetId(dmCandidates[0].id);
              }
            }}
            className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-[11px] font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
          >
            <option value="everyone">Semua Orang</option>
            {perms.canUseAdminChat && (
              <option value="admins">Hanya Admin (Host/Mod/Collab)</option>
            )}
            <option value="dm">Pribadi (DM 1:1)</option>
          </select>

          {effectiveScope === 'dm' && (
            <select
              aria-label="Pilih peserta tujuan pesan pribadi"
              data-testid="room-chat-dm-target-select"
              value={dmTargetId || dmCandidates[0]?.id || ''}
              onChange={(e) => setDmTargetId(e.target.value)}
              className="flex-1 min-w-[110px] px-2 py-1 rounded-md border border-amber-400/50 bg-amber-50/50 dark:bg-amber-500/10 text-[11px] font-medium text-slate-800 dark:text-slate-200"
            >
              {dmCandidates.length === 0 ? (
                <option value="">Belum ada peserta lain</option>
              ) : (
                dmCandidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))
              )}
            </select>
          )}

          {roomE2eeEnabled && (
            <span className="ml-auto inline-flex items-center gap-1 text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
              <Shield className="w-3 h-3" />
              <span>E2EE</span>
            </span>
          )}
        </div>

        {/* Input & Attach */}
        <div className="flex items-center gap-1.5">
          <input
            ref={fileInputRef}
            type="file"
            accept={buildChatFileAcceptAttribute()}
            onChange={(e) => void handleFileChange(e)}
            data-testid="room-chat-file-input"
            className="hidden"
          />
          <button
            type="button"
            disabled={uploadingFile}
            onClick={() => fileInputRef.current?.click()}
            data-testid="room-chat-attach-btn"
            title="Lampirkan gambar, media, dokumen, atau berkas VZ Desk (.vz* / .vzdesk / .anf)"
            aria-label="Lampirkan berkas sementara sesi"
            className="p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A] disabled:opacity-50 cursor-pointer"
          >
            {uploadingFile ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Paperclip className="w-4 h-4" />
            )}
          </button>
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            data-testid="room-chat-text-input"
            placeholder={
              effectiveScope === 'admins'
                ? 'Pesan khusus Admin (Host/Mod/Collab)...'
                : effectiveScope === 'dm'
                  ? 'Tulis pesan pribadi (DM)...'
                  : 'Tulis pesan atau lampirkan berkas...'
            }
            className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-xs text-slate-900 dark:text-white"
          />
          <button
            type="submit"
            data-testid="room-chat-send-btn"
            aria-label="Kirim pesan ruang"
            className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </form>
    </div>
  );
}
