import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Hash,
  KeyRound,
  Loader2,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { TalkIdRecord, TalkIdStyle } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { MAX_ACTIVE_TALK_IDS_PER_ACCOUNT } from '../utils/talkIdPolicy';

interface TalkIdManagerPanelProps {
  compact?: boolean;
  onStartCallWithId?: (record: TalkIdRecord) => void;
  onActiveIdsChange?: (activeIds: TalkIdRecord[]) => void;
}

const LABEL_PRESETS = ['Keluarga', 'Publik VZ Room', 'Teman Dekat', 'Tim Kerja'];

export function TalkIdManagerPanel({
  compact = false,
  onStartCallWithId,
  onActiveIdsChange,
}: TalkIdManagerPanelProps) {
  const { isAuthenticated, authFetch } = useAuth0Vz();

  const [activeIds, setActiveIds] = useState<TalkIdRecord[]>([]);
  const [revokedIds, setRevokedIds] = useState<TalkIdRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // Create form state
  const [label, setLabel] = useState('Publik VZ Room');
  const [style, setStyle] = useState<TalkIdStyle>('bb_pin');
  const [requireKey, setRequireKey] = useState(false);
  const [creating, setCreating] = useState(false);

  // Keys drawer state per Talk ID
  const [expandedKeysId, setExpandedKeysId] = useState<string | null>(null);
  const [keyMaxUses, setKeyMaxUses] = useState<number>(1);
  const [keyCount, setKeyCount] = useState<number>(2);

  const loadTalkIds = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await authFetch('/api/talk/ids');
      if (!res.ok) return;
      const data = (await res.json()) as {
        activeIds?: TalkIdRecord[];
        revokedIds?: TalkIdRecord[];
      };
      const act = data.activeIds ?? [];
      setActiveIds(act);
      setRevokedIds(data.revokedIds ?? []);
      onActiveIdsChange?.(act);
    } finally {
      setLoading(false);
    }
  }, [authFetch, isAuthenticated, onActiveIdsChange]);

  useEffect(() => {
    void loadTalkIds();
  }, [loadTalkIds]);

  const copyText = (value: string, token: string) => {
    navigator.clipboard?.writeText(value).catch(() => {});
    setCopiedToken(token);
    window.setTimeout(() => setCopiedToken((prev) => (prev === token ? null : prev)), 2000);
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (creating || activeIds.length >= MAX_ACTIVE_TALK_IDS_PER_ACCOUNT) return;
    setErrorMsg(null);
    setSuccessMsg(null);
    setCreating(true);
    try {
      const res = await authFetch('/api/talk/ids', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          style,
          label: label.trim() || 'VZ Talk ID',
          requireKey,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        talkId?: TalkIdRecord;
        error?: string;
      };
      if (!res.ok || !data.talkId) {
        setErrorMsg(data.error || 'Gagal membuat VZ Talk ID baru.');
        return;
      }
      setSuccessMsg(`VZ Talk ID baru (${data.talkId.talkCode}) siap digunakan untuk VZ Talk dan Allowlist VZ Room.`);
      await loadTalkIds();
    } catch {
      setErrorMsg('Kendala jaringan saat membuat VZ Talk ID.');
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (record: TalkIdRecord) => {
    setBusyId(record.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/talk/ids/${encodeURIComponent(record.id)}/revoke`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal mencabut VZ Talk ID.');
        return;
      }
      setSuccessMsg(`ID ${record.talkCode} dicabut & dikunci sebagai Tombstone permanen (diblokir untuk orang lain).`);
      await loadTalkIds();
    } finally {
      setBusyId(null);
    }
  };

  const handleRotate = async (record: TalkIdRecord) => {
    setBusyId(record.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/talk/ids/${encodeURIComponent(record.id)}/rotate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ style: record.style }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        talkId?: TalkIdRecord;
        previousCode?: string;
        error?: string;
      };
      if (!res.ok || !data.talkId) {
        setErrorMsg(data.error || 'Gagal mengganti VZ Talk ID baru.');
        return;
      }
      setSuccessMsg(
        `ID lama ${data.previousCode || record.talkCode} dikunci (Tombstone) dan diganti ke ${data.talkId.talkCode}.`
      );
      await loadTalkIds();
    } finally {
      setBusyId(null);
    }
  };

  const handleReuse = async (record: TalkIdRecord) => {
    setBusyId(record.id);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await authFetch(`/api/talk/ids/${encodeURIComponent(record.id)}/reuse`, {
        method: 'POST',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setErrorMsg(data.error || 'Gagal mengaktifkan kembali VZ Talk ID.');
        return;
      }
      setSuccessMsg(`ID ${record.talkCode} berhasil diaktifkan kembali dari riwayat Tombstone Anda.`);
      await loadTalkIds();
    } finally {
      setBusyId(null);
    }
  };

  const handleKeyAction = async (
    record: TalkIdRecord,
    payload: {
      action: 'generate' | 'revoke_key' | 'toggle_require';
      count?: number;
      maxUses?: number;
      key?: string;
      requireKey?: boolean;
    }
  ) => {
    setBusyId(record.id);
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/talk/ids/${encodeURIComponent(record.id)}/keys`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        await loadTalkIds();
      }
    } finally {
      setBusyId(null);
    }
  };

  const remainingSlots = Math.max(0, MAX_ACTIVE_TALK_IDS_PER_ACCOUNT - activeIds.length);

  return (
    <div
      data-testid="talk-id-manager-panel"
      className={`rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] ${
        compact ? 'p-5' : 'p-6'
      } space-y-5`}
    >
      {/* Header & Combinatorial Quota */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-[#232732] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Hash className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              VZ Talk ID (BlackBerry PIN &amp; Nomor Zangi)
            </h2>
            <span
              data-testid="talk-id-quota-counter"
              className="font-mono text-xs font-semibold tabular-nums text-blue-600 dark:text-blue-400"
            >
              · {activeIds.length} / {MAX_ACTIVE_TALK_IDS_PER_ACCOUNT} ID Aktif
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
            1 akun SSO dapat mengaktifkan hingga <strong>5 VZ Talk ID sekaligus</strong> (misal untuk Keluarga, Publik VZ Room, dan Teman Dekat) tanpa memperlihatkan alamat email SSO Anda. Setiap ID aktif juga dapat digunakan untuk masuk ke ruang VZ Room ber-Allowlist.
          </p>
          <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            Ruang kombinasi: BB PIN 32⁸ (1,1 triliun) · Nomor Zangi 8 miliar · Tombstone permanen anti-pembajakan
          </p>
        </div>
      </div>

      {/* Create New VZ Talk ID Form */}
      <form
        onSubmit={(e) => void handleCreate(e)}
        data-testid="create-talk-id-form"
        className="rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50/70 dark:bg-[#0D1017] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-900 dark:text-white">
            Buat VZ Talk ID Baru ({remainingSlots} slot tersisa)
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {LABEL_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setLabel(preset)}
                className={`px-2 py-0.5 rounded text-[11px] border cursor-pointer transition-colors ${
                  label === preset
                    ? 'border-blue-600 bg-blue-600/10 text-blue-600 dark:text-blue-400 font-medium'
                    : 'border-slate-200 dark:border-[#2A3040] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid sm:grid-cols-12 gap-2.5">
          <div className="sm:col-span-5">
            <input
              type="text"
              required
              maxLength={40}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              data-testid="talk-id-label-input"
              placeholder="Label profil (misal: Keluarga, Publik VZ Room)"
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs text-slate-900 dark:text-white"
            />
          </div>
          <div className="sm:col-span-4">
            <select
              aria-label="Pilih gaya format VZ Talk ID"
              data-testid="talk-id-style-select"
              value={style}
              onChange={(e) => setStyle(e.target.value as TalkIdStyle)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs text-slate-900 dark:text-white cursor-pointer"
            >
              <option value="bb_pin">Gaya BlackBerry PIN (VZ-XXXX-XXXX)</option>
              <option value="zangi_number">Gaya Nomor Zangi (XXX-XXX-XXXX)</option>
            </select>
          </div>
          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={creating || remainingSlots === 0}
              data-testid="talk-id-create-submit-btn"
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {creating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{remainingSlots === 0 ? 'Batas 5 ID Penuh' : 'Buat Talk ID'}</span>
            </button>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
          <input
            type="checkbox"
            checked={requireKey}
            onChange={(e) => setRequireKey(e.target.checked)}
            className="rounded accent-blue-600"
          />
          <span>Wajibkan kunci undangan sekali/beberapa pakai (?key=...) selain VZ Talk ID saat dihubungi</span>
        </label>
      </form>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}
      {successMsg && (
        <div
          role="status"
          className="rounded-lg border border-emerald-300 dark:border-emerald-500/35 bg-emerald-50 dark:bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-300 flex items-start gap-2"
        >
          <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Active Talk IDs */}
      {loading ? (
        <div className="py-6 text-center text-xs text-slate-500">
          <Loader2 className="w-4 h-4 animate-spin inline mr-1.5" />
          Memuat daftar VZ Talk ID...
        </div>
      ) : activeIds.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Belum ada VZ Talk ID aktif. Buat hingga 5 ID sekaligus di atas untuk menerima panggilan privat tanpa membagikan email SSO Anda.
        </p>
      ) : (
        <div className="space-y-2.5">
          {activeIds.map((rec) => {
            const shareUrl = `https://talk.vz.gay/${rec.talkCode}`;
            const isKeysOpen = expandedKeysId === rec.id;
            const activeKeys = rec.accessKeys.filter((k) => !k.isRevoked && k.usedCount < k.maxUses);

            return (
              <div
                key={rec.id}
                data-testid={`active-talk-id-${rec.talkCode}`}
                className="rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50/50 dark:bg-[#0D1017] p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-sm font-bold tracking-wide tabular-nums text-slate-900 dark:text-white">
                        {rec.talkCode}
                      </span>
                      <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                        · {rec.label}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400">
                        · {rec.style === 'bb_pin' ? 'BlackBerry PIN' : 'Nomor Zangi'}
                      </span>
                      {rec.requireKey && (
                        <span className="text-[11px] font-medium text-amber-600 dark:text-amber-400">
                          · Wajib ?key=
                        </span>
                      )}
                    </div>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {shareUrl}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {onStartCallWithId && (
                      <button
                        type="button"
                        onClick={() => onStartCallWithId(rec)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Siaga Terima Panggilan</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => copyText(rec.talkCode, `code-${rec.id}`)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
                    >
                      {copiedToken === `code-${rec.id}` ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>Salin ID</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setExpandedKeysId(isKeysOpen ? null : rec.id)}
                      data-testid={`talk-id-keys-btn-${rec.talkCode}`}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer ${
                        isKeysOpen
                          ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
                          : 'border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>Kunci ?key= ({activeKeys.length})</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyId === rec.id}
                      onClick={() => void handleRotate(rec)}
                      data-testid={`talk-id-rotate-btn-${rec.talkCode}`}
                      title="Ganti dengan ID baru (ID lama dikunci Tombstone)"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-blue-500 disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busyId === rec.id ? 'animate-spin' : ''}`} />
                      <span>Ganti Baru</span>
                    </button>

                    <button
                      type="button"
                      disabled={busyId === rec.id}
                      onClick={() => void handleRevoke(rec)}
                      data-testid={`talk-id-revoke-btn-${rec.talkCode}`}
                      title="Cabut ID & kunci Tombstone permanen"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-xs font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Cabut</span>
                    </button>
                  </div>
                </div>

                {/* Expandable ?key= Management Drawer for this Talk ID */}
                {isKeysOpen && (
                  <div className="pt-3 border-t border-slate-200 dark:border-[#232732] space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <label className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rec.requireKey}
                          onChange={(e) =>
                            void handleKeyAction(rec, {
                              action: 'toggle_require',
                              requireKey: e.target.checked,
                            })
                          }
                          className="rounded accent-blue-600"
                        />
                        <span>Wajibkan kunci ?key= untuk panggilan ke ID ini</span>
                      </label>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label="Kuota pakai per kunci"
                          value={keyMaxUses}
                          onChange={(e) => setKeyMaxUses(Number(e.target.value))}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] text-slate-700 dark:text-slate-200"
                        >
                          <option value={1}>1x pakai</option>
                          <option value={3}>3x pakai</option>
                          <option value={5}>5x pakai</option>
                          <option value={10}>10x pakai</option>
                        </select>
                        <select
                          aria-label="Jumlah kunci baru"
                          value={keyCount}
                          onChange={(e) => setKeyCount(Number(e.target.value))}
                          className="px-2 py-1 rounded border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] text-slate-700 dark:text-slate-200"
                        >
                          <option value={1}>Buat 1 kunci</option>
                          <option value={2}>Buat 2 kunci</option>
                          <option value={5}>Buat 5 kunci</option>
                        </select>
                        <button
                          type="button"
                          disabled={busyId === rec.id}
                          onClick={() =>
                            void handleKeyAction(rec, {
                              action: 'generate',
                              count: keyCount,
                              maxUses: keyMaxUses,
                            })
                          }
                          className="px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Terbitkan ?key=
                        </button>
                      </div>
                    </div>

                    {rec.accessKeys.length === 0 ? (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Belum ada kunci ?key= untuk ID ini. Terbitkan kunci sekali/beberapa pakai untuk lapisan keamanan tambahan.
                      </p>
                    ) : (
                      <div className="space-y-1.5">
                        {rec.accessKeys.map((k) => {
                          const exhausted = k.isRevoked || k.usedCount >= k.maxUses;
                          const keyLink = `https://talk.vz.gay/${rec.talkCode}?key=${encodeURIComponent(k.key)}`;
                          return (
                            <div
                              key={k.key}
                              className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-[11px] ${
                                exhausted
                                  ? 'border-slate-200 dark:border-[#232732] opacity-55'
                                  : 'border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B]'
                              }`}
                            >
                              <div className="flex flex-wrap items-center gap-2 font-mono">
                                <span className={exhausted ? 'line-through text-slate-400' : 'text-slate-900 dark:text-white font-semibold'}>
                                  {k.key}
                                </span>
                                <span className="text-slate-500 tabular-nums">
                                  ({k.usedCount}/{k.maxUses} dipakai)
                                </span>
                                {k.isRevoked && <span className="text-rose-500">Dicabut</span>}
                              </div>
                              {!exhausted && (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => copyText(keyLink, k.key)}
                                    className="px-2 py-0.5 rounded border border-slate-300 dark:border-[#2A3040] text-slate-700 dark:text-slate-200 hover:border-blue-500 cursor-pointer"
                                  >
                                    {copiedToken === k.key ? 'Tersalin' : 'Salin Tautan ?key='}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleKeyAction(rec, { action: 'revoke_key', key: k.key })
                                    }
                                    className="px-2 py-0.5 rounded border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                  >
                                    Cabut
                                  </button>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Tombstone History (Owner-Only Reuse) */}
      {revokedIds.length > 0 && (
        <div className="pt-4 border-t border-slate-200 dark:border-[#232732] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Riwayat Tombstone ({revokedIds.length}) — Diblokir Selamanya untuk Orang Lain, Bisa Anda Pakai Ulang
            </h3>
          </div>
          <div className="grid sm:grid-cols-2 gap-2">
            {revokedIds.map((rec) => (
              <div
                key={rec.id}
                data-testid={`revoked-talk-id-${rec.talkCode}`}
                className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/40 dark:bg-[#0B0E14] px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-mono font-semibold text-slate-500 dark:text-slate-400 line-through truncate">
                    {rec.talkCode}
                  </p>
                  <p className="text-[11px] text-slate-500 truncate">
                    {rec.label} · Tombstone
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busyId === rec.id || remainingSlots === 0}
                  onClick={() => void handleReuse(rec)}
                  data-testid={`talk-id-reuse-btn-${rec.talkCode}`}
                  title={
                    remainingSlots === 0
                      ? 'Cabut salah satu ID aktif dulu (maks. 5 aktif)'
                      : 'Aktifkan kembali ID ini ke akun Anda'
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-blue-500/40 text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 disabled:opacity-45 text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Pakai Ulang</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
