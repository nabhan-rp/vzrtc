import { useMemo, useRef, useState, type FormEvent } from 'react';
import {
  BarChart3,
  Check,
  Cloud,
  Copy,
  FileText,
  HardDrive,
  HelpCircle,
  History,
  Loader2,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Quote,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ChatMessage, RoomPoll, RoomQaItem } from '../types/rtc';
import {
  DEFAULT_RTC_AI_MODEL,
  RTC_AI_MODELS,
  sanitizePublicChatForAi,
  type ParsedCastShowNotes,
  type ParsedPollDraft,
  type RtcAiTaskType,
} from '../utils/rtcAiCatalog';
import {
  buildOptimized16MessageMemory,
  compactExcerpt,
  filterRtcAiThreads,
  generateAiEntityId,
  MAX_AI_MEMORY_MESSAGES,
  type RtcAiChatMessage,
  type RtcAiQuotedMessage,
} from '../utils/rtcAiMemory';
import { useRtcAiThreads } from '../hooks/useRtcAiThreads';

export interface RtcAiAssistantPanelProps {
  mode: 'room' | 'cast_shownotes' | 'recording';
  // Room mode context
  roomTitle?: string;
  roomSlug?: string;
  chatMessages?: ChatMessage[];
  qaItems?: RoomQaItem[];
  polls?: RoomPoll[];
  canCreatePoll?: boolean;
  onApplyPollDraft?: (draft: ParsedPollDraft) => void;
  onShareSummaryToChat?: (summaryText: string) => void;
  // Cast Show Notes / Live Space mode context
  castTitle?: string;
  castShowName?: string;
  castHostName?: string;
  castNotes?: string;
  applyButtonLabel?: string;
  onApplyShowNotes?: (text: string, showNotes?: ParsedCastShowNotes | null) => void;
  // Recording mode context
  recordingTitle?: string;
  recordingDurationSec?: number;
  recordingHostName?: string;
}

const CF_MODELS = RTC_AI_MODELS.filter((m) => m.provider === 'workers-ai');
const GEMINI_MODELS = RTC_AI_MODELS.filter((m) => m.provider === 'gemini-server');

function renderRichInlineText(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, idx) =>
    part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
      <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
        {part.slice(2, -2)}
      </strong>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

export function RtcAiAssistantPanel({
  mode,
  roomTitle,
  roomSlug,
  chatMessages = [],
  qaItems = [],
  polls = [],
  canCreatePoll = false,
  onApplyPollDraft,
  onShareSummaryToChat,
  castTitle,
  castShowName,
  castHostName,
  castNotes,
  applyButtonLabel = 'Terapkan ke Deskripsi (Smart Apply)',
  onApplyShowNotes,
  recordingTitle,
  recordingDurationSec,
  recordingHostName,
}: RtcAiAssistantPanelProps) {
  const contextKey =
    mode === 'room'
      ? roomSlug || roomTitle || 'room-default'
      : mode === 'cast_shownotes'
        ? castTitle || castShowName || 'cast-default'
        : recordingTitle || 'recording-default';

  const {
    threads,
    activeThread,
    syncState,
    autoSyncBanner,
    dismissAutoSyncBanner,
    startNewChat,
    selectThread,
    appendTurnToThread,
    togglePinThread,
    renameThread,
    deleteThread,
    clearScopedThreads,
  } = useRtcAiThreads({
    scope: mode,
    contextKey,
    defaultModelId: DEFAULT_RTC_AI_MODEL,
  });

  const [model, setModel] = useState<string>(DEFAULT_RTC_AI_MODEL);
  const [customPrompt, setCustomPrompt] = useState('');
  const [activeTask, setActiveTask] = useState<RtcAiTaskType>(
    mode === 'room' ? 'room_summary' : mode === 'cast_shownotes' ? 'cast_shownotes' : 'recording_highlights'
  );
  const [activeActionKey, setActiveActionKey] = useState<string>('summary');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [appliedMsgId, setAppliedMsgId] = useState<string | null>(null);
  const [sharedMsgId, setSharedMsgId] = useState<string | null>(null);

  // History Drawer & Inline Rename state
  const [showHistory, setShowHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');

  // Quoted Reply (Balas Kutipan) state
  const [quotedMessage, setQuotedMessage] = useState<RtcAiQuotedMessage | null>(null);

  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);

  const publicChatOnly = sanitizePublicChatForAi(chatMessages);
  const activeMessages = activeThread?.messages || [];

  const filteredHistory = useMemo(
    () => filterRtcAiThreads(threads, historySearch, mode),
    [threads, historySearch, mode]
  );

  const memoryPreview = useMemo(
    () => buildOptimized16MessageMemory(activeMessages, quotedMessage),
    [activeMessages, quotedMessage]
  );

  const executeTask = async (
    task: RtcAiTaskType,
    promptOverride?: string,
    bypassCache = false,
    actionKey: string = task,
    userDisplayLabel?: string
  ) => {
    setActiveTask(task);
    setActiveActionKey(actionKey);
    setLoading(true);
    setError(null);

    const effectivePrompt = (promptOverride ?? customPrompt).trim();
    const currentQuote = quotedMessage;
    const mem = buildOptimized16MessageMemory(activeMessages, currentQuote);

    let context: Record<string, unknown> = {};
    if (mode === 'room') {
      context = {
        roomTitle: roomTitle || roomSlug || 'VZ Room',
        roomSlug: roomSlug || 'room',
        publicChat: publicChatOnly,
        qaItems: qaItems.slice(-20).map((q) => ({
          authorName: q.authorName,
          question: q.question,
          upvotes: q.upvoterIds.length,
          status: q.status,
        })),
        polls: polls.slice(0, 10).map((p) => ({
          question: p.question,
          options: p.options.map((o) => o.text),
          totalVotes: Object.keys(p.votes).length,
        })),
      };
    } else if (mode === 'cast_shownotes') {
      context = {
        episodeTitle: castTitle?.trim() || 'Episode Podcast Baru',
        showName: castShowName?.trim() || 'VZ Cast',
        hostName: castHostName?.trim() || 'Penyiar',
        topicNotes: [castNotes?.trim(), effectivePrompt].filter(Boolean).join('\n'),
      };
    } else {
      context = {
        recordingTitle: recordingTitle || 'Rekaman Rapat VZ Room',
        recordingDurationSec: recordingDurationSec || 0,
        recordingOwner: recordingHostName || 'Host',
        topicNotes: effectivePrompt,
      };
    }

    try {
      const res = await fetch('/api/rtc/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task,
          model,
          prompt: effectivePrompt || undefined,
          bypassCache,
          olderDigest: mem.olderDigest || undefined,
          history: mem.recentMessages.length > 0 ? mem.recentMessages : undefined,
          quotedMessage: currentQuote || undefined,
          context,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Permintaan AI gagal diproses.');
        return;
      }

      const nowIso = new Date().toISOString();
      const userText =
        userDisplayLabel ||
        effectivePrompt ||
        (task === 'room_poll_draft'
          ? 'Buat Draf Polling 1-Klik'
          : task === 'room_summary'
            ? 'Ringkas Obrolan & Buat Notula'
            : task === 'cast_shownotes'
              ? `Buat Show Notes: ${castTitle || 'Episode Baru'}`
              : `Ringkas Sorotan: ${recordingTitle || 'Rekaman 7 Hari'}`);

      const userMsg: RtcAiChatMessage = {
        id: generateAiEntityId('u'),
        role: 'user',
        content: userText,
        createdAt: nowIso,
        task,
        quotedMessage: currentQuote,
      };

      const assistantMsg: RtcAiChatMessage = {
        id: generateAiEntityId('a'),
        role: 'assistant',
        content: String(data.answer || data.text || ''),
        createdAt: new Date(Date.now() + 1).toISOString(),
        task,
        pollDraft: data.pollDraft || null,
        showNotes: data.showNotes || null,
        meta: {
          model: data.modelId || data.model || model,
          requestedModel: data.requestedModelId || data.requestedModel || model,
          provider: data.provider || 'workers-ai',
          cached: Boolean(data.cached),
          cacheTtlSec: Number(data.cacheTtlSec || 600),
          latencyMs: Number(data.latencyMs || 0),
          fallbackUsed: Boolean(data.fallbackUsed),
          fallbackNotice: data.fallbackNotice || null,
          cacheNamespace: data.cacheNamespace || 'RTC_AI_KV',
        },
      };

      const fallbackTitle =
        mode === 'room'
          ? `Notula ${roomSlug || 'VZ Room'}`
          : mode === 'cast_shownotes'
            ? `Show Notes ${castTitle || 'VZ Cast'}`
            : `Sorotan ${recordingTitle || 'Rekaman'}`;

      appendTurnToThread(userMsg, assistantMsg, model, fallbackTitle);
      setQuotedMessage(null);
      if (!promptOverride) {
        setCustomPrompt('');
      }
    } catch {
      setError('Gagal menghubungi endpoint Asisten AI VZ RTC.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyMessage = (msgId: string, text: string) => {
    navigator.clipboard.writeText(text).catch(() => {});
    setCopiedMsgId(msgId);
    window.setTimeout(() => setCopiedMsgId((prev) => (prev === msgId ? null : prev)), 2000);
  };

  const handleQuoteMessage = (msg: RtcAiChatMessage) => {
    setQuotedMessage({
      messageId: msg.id,
      role: msg.role,
      excerpt: compactExcerpt(msg.content, 200),
    });
    window.setTimeout(() => inputRef.current?.focus(), 30);
  };

  const handleStartRename = (threadId: string, currentTitle: string) => {
    setRenamingId(threadId);
    setRenameDraft(currentTitle);
  };

  const handleCommitRename = (threadId: string) => {
    if (renameDraft.trim()) {
      renameThread(threadId, renameDraft.trim());
    }
    setRenamingId(null);
    setRenameDraft('');
  };

  const handleCustomSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim() && !quotedMessage) return;
    const defaultTaskForMode: RtcAiTaskType =
      mode === 'room'
        ? 'room_summary'
        : mode === 'cast_shownotes'
          ? 'cast_shownotes'
          : 'recording_highlights';
    void executeTask(defaultTaskForMode, customPrompt, false, 'custom');
  };

  const syncLabel =
    syncState === 'synced_d1'
      ? 'Tersinkron DB_AI'
      : syncState === 'syncing'
        ? 'Menyinkronkan DB_AI...'
        : syncState === 'local_fallback'
          ? 'Cache Lokal (DB_AI siap)'
          : 'Lokal Tamu · Auto-sync saat login';

  return (
    <div
      data-testid={`rtc-ai-panel-${mode}`}
      className={
        mode === 'room'
          ? 'flex-1 flex flex-col overflow-hidden'
          : 'rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-3.5 space-y-3'
      }
    >
      <div className={mode === 'room' ? 'flex-1 overflow-y-auto p-3.5 space-y-3' : 'space-y-3'}>
        {/* Header + Multi-Conversation Toolbar */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 min-w-0">
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {activeThread
                  ? activeThread.title
                  : mode === 'room'
                    ? 'Asisten Rapat AI Cepat'
                    : mode === 'cast_shownotes'
                      ? 'Asisten AI Show Notes & Topik'
                      : 'Ringkas Sorotan Rekaman AI'}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                data-testid={`rtc-ai-new-chat-btn-${mode}`}
                aria-label="Mulai percakapan AI baru"
                onClick={() => {
                  startNewChat();
                  setQuotedMessage(null);
                  setShowHistory(false);
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3040] bg-white dark:bg-[#161A24] hover:border-blue-500 text-[11px] font-medium text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>Chat Baru</span>
              </button>

              <button
                type="button"
                data-testid={`rtc-ai-history-toggle-btn-${mode}`}
                aria-expanded={showHistory}
                aria-label={`Buka riwayat percakapan AI (${threads.length} utas)`}
                onClick={() => setShowHistory((prev) => !prev)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  showHistory
                    ? 'border-blue-500 bg-blue-600 text-white'
                    : 'border-slate-200 dark:border-[#2A3040] bg-white dark:bg-[#161A24] text-slate-700 dark:text-slate-200 hover:border-blue-500'
                }`}
              >
                <History className="w-3 h-3" />
                <span className="tabular-nums">Riwayat ({threads.length})</span>
              </button>
            </div>
          </div>

          {/* Model Picker + Unboxed Sync & Memory Status */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
            <select
              aria-label="Pilih model AI cepat"
              data-testid={`rtc-ai-model-select-${mode}`}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] font-mono text-slate-800 dark:text-slate-200 max-w-[205px]"
            >
              <optgroup label="Workers AI (Cepat)">
                {CF_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="Gemini / Gemma Lite">
                {GEMINI_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </optgroup>
            </select>

            <span className="inline-flex items-center gap-1 font-mono text-[10px] tabular-nums">
              {syncState === 'synced_d1' ? (
                <Cloud className="w-3 h-3 text-emerald-500 shrink-0" />
              ) : (
                <HardDrive className="w-3 h-3 text-slate-400 shrink-0" />
              )}
              <span>{syncLabel}</span>
            </span>
          </div>
        </div>

        {/* VZ Files-Style Auto-Sync Confirmation Note */}
        {autoSyncBanner && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-800 dark:text-emerald-300">
            <span>{autoSyncBanner}</span>
            <button
              type="button"
              onClick={dismissAutoSyncBanner}
              aria-label="Tutup pemberitahuan sinkronisasi"
              className="p-0.5 hover:text-emerald-950 dark:hover:text-white cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}

        {/* History Management Drawer (Search, Pin, Rename, Delete, Clear) */}
        {showHistory && (
          <div
            data-testid={`rtc-ai-history-drawer-${mode}`}
            className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-2.5 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                Manajemen Riwayat Percakapan
              </span>
              {threads.length > 0 && (
                <button
                  type="button"
                  data-testid={`rtc-ai-clear-history-btn-${mode}`}
                  onClick={clearScopedThreads}
                  className="text-[10px] font-medium text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                >
                  Hapus Semua
                </button>
              )}
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                data-testid={`rtc-ai-history-search-${mode}`}
                aria-label="Cari riwayat percakapan AI"
                placeholder="Cari judul atau isi percakapan..."
                className="w-full pl-8 pr-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#0D1017] text-[11px] text-slate-900 dark:text-white"
              />
            </div>

            {filteredHistory.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 py-2 text-center">
                {threads.length === 0
                  ? 'Belum ada riwayat percakapan. Mulai chat pertama Anda di bawah.'
                  : 'Tidak ada percakapan yang cocok dengan kata kunci pencarian.'}
              </p>
            ) : (
              <ul className="space-y-1 max-h-52 overflow-y-auto">
                {filteredHistory.map((thr) => {
                  const isActive = activeThread?.id === thr.id;
                  const isEditing = renamingId === thr.id;
                  return (
                    <li
                      key={thr.id}
                      data-testid="rtc-ai-history-item"
                      className={`rounded-lg border px-2 py-1.5 transition-colors ${
                        isActive
                          ? 'border-blue-500/50 bg-blue-600/8 dark:bg-blue-500/12'
                          : 'border-slate-200/80 dark:border-[#232732] hover:border-slate-300 dark:hover:border-[#343B4E]'
                      }`}
                    >
                      {isEditing ? (
                        <div className="flex items-center gap-1">
                          <input
                            type="text"
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleCommitRename(thr.id);
                              if (e.key === 'Escape') setRenamingId(null);
                            }}
                            aria-label="Judul percakapan baru"
                            data-testid="rtc-ai-rename-input"
                            autoFocus
                            className="flex-1 px-2 py-1 rounded border border-blue-500 bg-white dark:bg-[#0D1017] text-[11px] text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            data-testid="rtc-ai-rename-save-btn"
                            aria-label="Simpan nama percakapan"
                            onClick={() => handleCommitRename(thr.id)}
                            className="p-1 rounded bg-blue-600 text-white hover:bg-blue-500 cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Batal ubah nama"
                            onClick={() => setRenamingId(null)}
                            className="p-1 rounded border border-slate-200 dark:border-[#2A3040] text-slate-500 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-1.5">
                          <button
                            type="button"
                            data-testid="rtc-ai-thread-select-btn"
                            onClick={() => {
                              selectThread(thr.id);
                              setShowHistory(false);
                            }}
                            className="flex-1 min-w-0 text-left cursor-pointer"
                          >
                            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-900 dark:text-white truncate">
                              {thr.pinned && <Pin className="w-3 h-3 text-amber-500 shrink-0" />}
                              <span className="truncate">{thr.title}</span>
                            </div>
                            <div className="text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                              {thr.messages.length} pesan · {thr.pinned ? 'Disematkan · ' : ''}
                              {new Date(thr.updatedAt).toLocaleTimeString('id-ID', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </div>
                          </button>

                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              data-testid="rtc-ai-thread-pin-btn"
                              aria-label={thr.pinned ? `Lepas sematan '${thr.title}'` : `Sematkan '${thr.title}'`}
                              title={thr.pinned ? 'Lepas sematan' : 'Sematkan di atas'}
                              onClick={() => togglePinThread(thr.id)}
                              className={`p-1 rounded hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer ${
                                thr.pinned ? 'text-amber-500' : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                              }`}
                            >
                              {thr.pinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                            </button>

                            <button
                              type="button"
                              data-testid="rtc-ai-thread-rename-btn"
                              aria-label={`Ubah nama '${thr.title}'`}
                              title="Ubah nama percakapan"
                              onClick={() => handleStartRename(thr.id, thr.title)}
                              className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>

                            <button
                              type="button"
                              data-testid="rtc-ai-thread-delete-btn"
                              aria-label={`Hapus '${thr.title}'`}
                              title="Hapus percakapan"
                              onClick={() => deleteThread(thr.id)}
                              className="p-1 rounded text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}

        {/* Room Mode: Privacy guarantee & 3 quick action buttons */}
        {mode === 'room' && (
          <>
            <div className="flex items-start gap-2 rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] px-2.5 py-2 text-[11px] text-slate-600 dark:text-slate-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
              <span>
                Hanya membaca obrolan publik (<strong className="text-slate-800 dark:text-slate-200 tabular-nums">{publicChatOnly.length} pesan</strong>), Q&amp;A ({qaItems.length}), dan Polling ({polls.length}). Pesan DM &amp; Moderator tidak pernah dikirim ke AI.
              </span>
            </div>

            <div className={activeMessages.length > 0 ? 'flex flex-wrap gap-1.5' : 'grid grid-cols-1 gap-1.5'}>
              <button
                type="button"
                disabled={loading}
                data-testid="room-ai-summary-btn"
                onClick={() =>
                  void executeTask('room_summary', undefined, false, 'room_summary', 'Ringkas Obrolan & Buat Notula')
                }
                className={`${
                  activeMessages.length > 0
                    ? 'inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]'
                    : 'w-full inline-flex items-center justify-between px-3 py-2 text-xs'
                } rounded-lg border border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#161A24] hover:border-blue-500 font-medium text-slate-800 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                  <span>{activeMessages.length > 0 ? 'Ringkas Notula' : 'Ringkas Obrolan & Buat Notula'}</span>
                </span>
                {loading && activeActionKey === 'room_summary' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              </button>

              <button
                type="button"
                disabled={loading}
                data-testid="room-ai-qa-btn"
                onClick={() =>
                  void executeTask(
                    'room_summary',
                    'Fokus khusus: prioritaskan dan rangkum pertanyaan Q&A peserta yang belum terjawab serta saran jawaban singkat untuk Host.',
                    false,
                    'room_qa_priority',
                    'Prioritaskan & Rangkum Q&A'
                  )
                }
                className={`${
                  activeMessages.length > 0
                    ? 'inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]'
                    : 'w-full inline-flex items-center justify-between px-3 py-2 text-xs'
                } rounded-lg border border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#161A24] hover:border-blue-500 font-medium text-slate-800 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <HelpCircle className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span>{activeMessages.length > 0 ? 'Rangkum Q&A' : 'Prioritaskan & Rangkum Q&A'}</span>
                </span>
                {loading && activeActionKey === 'room_qa_priority' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              </button>

              <button
                type="button"
                disabled={loading}
                data-testid="room-ai-poll-draft-btn"
                onClick={() =>
                  void executeTask('room_poll_draft', undefined, false, 'room_poll_draft', 'Buat Draf Polling 1-Klik')
                }
                className={`${
                  activeMessages.length > 0
                    ? 'inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px]'
                    : 'w-full inline-flex items-center justify-between px-3 py-2 text-xs'
                } rounded-lg border border-blue-500/35 bg-blue-600/8 hover:bg-blue-600/15 font-semibold text-blue-700 dark:text-blue-300 transition-colors cursor-pointer disabled:opacity-50`}
              >
                <span className="inline-flex items-center gap-1.5">
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>{activeMessages.length > 0 ? 'Draf Polling' : 'Buat Draf Polling 1-Klik'}</span>
                </span>
                {loading && activeActionKey === 'room_poll_draft' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              </button>
            </div>
          </>
        )}

        {/* Cast Show Notes Mode Quick Action */}
        {mode === 'cast_shownotes' && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading}
              data-testid="cast-ai-generate-btn"
              onClick={() =>
                void executeTask(
                  'cast_shownotes',
                  customPrompt,
                  false,
                  'cast_shownotes',
                  customPrompt.trim() || `Buat Show Notes & Bab: ${castTitle || 'Episode Baru'}`
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              <span>{loading ? 'Menyusun...' : 'Buat Show Notes & Bab dengan AI'}</span>
            </button>
          </div>
        )}

        {/* Recording Highlights Mode Quick Action */}
        {mode === 'recording' && (
          <div className="space-y-2">
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Ringkas sorotan, tanyakan tindak lanjut multi-giliran, atau kutip bagian jawaban AI untuk rekaman 7 hari ini.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={loading}
                data-testid="recording-ai-generate-btn"
                onClick={() =>
                  void executeTask(
                    'recording_highlights',
                    customPrompt,
                    false,
                    'recording_highlights',
                    customPrompt.trim() || `Ringkas Sorotan: ${recordingTitle || 'Rekaman 7 Hari'}`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                <span>{loading ? 'Meringkas...' : 'Ringkas Sorotan Rekaman'}</span>
              </button>
            </div>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300"
          >
            {error}
          </div>
        )}

        {/* Multi-Turn Conversation Feed */}
        {activeMessages.length > 0 && (
          <div data-testid={`rtc-ai-chat-feed-${mode}`} className="space-y-2.5">
            {activeMessages.map((msg, index) => {
              const isUser = msg.role === 'user';
              const isLatestAssistant = !isUser && index === activeMessages.length - 1;

              if (isUser) {
                return (
                  <div
                    key={msg.id}
                    data-testid="rtc-ai-msg-user"
                    className="rounded-xl border border-blue-500/25 bg-blue-600/8 dark:bg-blue-500/10 p-2.5 space-y-1.5"
                  >
                    {msg.quotedMessage && (
                      <div className="rounded-md border border-slate-200 dark:border-[#2A3040] bg-white/80 dark:bg-[#0D1017]/80 px-2 py-1 text-[10px] text-slate-600 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-300">
                          Membalas {msg.quotedMessage.role === 'assistant' ? 'Asisten' : 'Anda'}:
                        </span>{' '}
                        “{msg.quotedMessage.excerpt}”
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs text-slate-900 dark:text-slate-100 whitespace-pre-line leading-relaxed">
                        {msg.content}
                      </p>
                      <button
                        type="button"
                        data-testid="rtc-ai-quote-btn"
                        aria-label="Balas kutipan pesan pengguna ini"
                        title="Balas kutipan"
                        onClick={() => handleQuoteMessage(msg)}
                        className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 shrink-0 cursor-pointer"
                      >
                        <Quote className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              }

              return (
                <div
                  key={msg.id}
                  data-testid={isLatestAssistant ? `rtc-ai-result-${mode}` : 'rtc-ai-msg-assistant'}
                  className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-3 space-y-2.5"
                >
                  {/* Unboxed tabular metadata line */}
                  {msg.meta && (
                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-[#232732] pb-1.5">
                      <span className="truncate">
                        {msg.meta.model} · {msg.meta.latencyMs} ms ·{' '}
                        <strong
                          className={
                            msg.meta.cached
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-blue-600 dark:text-blue-400'
                          }
                        >
                          {msg.meta.cached
                            ? `Cache ${msg.meta.cacheNamespace || 'RTC_AI_KV'} (0 Neuron)`
                            : 'Langsung'}
                        </strong>
                      </span>
                      {isLatestAssistant && (
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() =>
                            void executeTask(msg.task || activeTask, activeMessages[index - 1]?.content || customPrompt, true, activeActionKey)
                          }
                          title="Segarkan tanpa Cache KV"
                          className="inline-flex items-center gap-1 text-slate-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Bypass KV</span>
                        </button>
                      )}
                    </div>
                  )}

                  {msg.meta?.fallbackUsed && msg.meta.fallbackNotice && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">{msg.meta.fallbackNotice}</p>
                  )}

                  {/* Structured Poll Draft Preview & 1-Click Smart Apply */}
                  {mode === 'room' && msg.pollDraft && (
                    <div
                      data-testid="room-ai-poll-draft-card"
                      className="rounded-lg border border-blue-500/30 bg-blue-600/5 p-2.5 space-y-2"
                    >
                      <div className="text-[11px] font-semibold text-blue-700 dark:text-blue-300">
                        Draf {msg.pollDraft.kind === 'quiz' ? 'Kuis' : 'Polling'} Siap Terapkan
                      </div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white">{msg.pollDraft.question}</p>
                      <ul className="space-y-1 text-[11px] text-slate-700 dark:text-slate-300">
                        {msg.pollDraft.options.map((opt, idx) => (
                          <li key={idx} className="font-mono">
                            {idx + 1}. {opt}
                          </li>
                        ))}
                      </ul>
                      {onApplyPollDraft && (
                        <button
                          type="button"
                          disabled={!canCreatePoll}
                          data-testid="room-ai-apply-poll-btn"
                          onClick={() => {
                            onApplyPollDraft(msg.pollDraft!);
                            setAppliedMsgId(msg.id);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                        >
                          {appliedMsgId === msg.id ? <Check className="w-3.5 h-3.5" /> : <BarChart3 className="w-3.5 h-3.5" />}
                          <span>
                            {appliedMsgId === msg.id
                              ? 'Polling Diterapkan ke Sesi!'
                              : canCreatePoll
                                ? 'Terapkan ke Panel Polling (1-Klik)'
                                : 'Khusus Host / Moderator / Collaborator'}
                          </span>
                        </button>
                      )}
                    </div>
                  )}

                  {/* Plain text output */}
                  {!(mode === 'room' && msg.pollDraft) && (
                    <div className="text-xs text-slate-800 dark:text-slate-200 whitespace-pre-line leading-relaxed max-h-60 overflow-y-auto">
                      {renderRichInlineText(msg.content)}
                    </div>
                  )}

                  {/* Message Action Footer (Quote Reply, Smart Apply, Share, Copy) */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1.5 border-t border-slate-200 dark:border-[#232732]">
                    {mode === 'cast_shownotes' && onApplyShowNotes && (
                      <button
                        type="button"
                        data-testid="cast-ai-apply-btn"
                        onClick={() => {
                          const targetText = msg.showNotes?.description || msg.content;
                          onApplyShowNotes(targetText, msg.showNotes);
                          setAppliedMsgId(msg.id);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        {appliedMsgId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
                        <span>{appliedMsgId === msg.id ? 'Diterapkan ke Formulir' : applyButtonLabel}</span>
                      </button>
                    )}

                    {mode === 'room' && onShareSummaryToChat && !msg.pollDraft && (
                      <button
                        type="button"
                        data-testid="room-ai-share-chat-btn"
                        onClick={() => {
                          onShareSummaryToChat(`[Notula AI VZ Room]\n${msg.content.slice(0, 900)}`);
                          setSharedMsgId(msg.id);
                        }}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold cursor-pointer"
                      >
                        {sharedMsgId === msg.id ? <Check className="w-3.5 h-3.5" /> : <Send className="w-3.5 h-3.5" />}
                        <span>{sharedMsgId === msg.id ? 'Terkirim ke Obrolan' : 'Bagikan ke Obrolan'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid="rtc-ai-quote-btn"
                      aria-label="Balas kutipan jawaban AI ini"
                      onClick={() => handleQuoteMessage(msg)}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-blue-500 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                    >
                      <Quote className="w-3 h-3" />
                      <span>Kutip</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleCopyMessage(msg.id, msg.content)}
                      className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                    >
                      {copiedMsgId === msg.id ? <Check className="w-3 h-3 text-emerald-500" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedMsgId === msg.id ? 'Disalin' : 'Salin'}</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Quoted Reply Banner + Multi-Turn Composer */}
        <div className="space-y-1.5 pt-1">
          {quotedMessage && (
            <div
              data-testid={`rtc-ai-quote-banner-${mode}`}
              className="flex items-start justify-between gap-2 rounded-lg border border-blue-500/35 bg-blue-600/6 dark:bg-blue-500/10 px-2.5 py-1.5 text-[11px]"
            >
              <div className="min-w-0">
                <div className="font-semibold text-blue-700 dark:text-blue-300">
                  Balas Kutipan ({quotedMessage.role === 'assistant' ? 'Jawaban AI' : 'Pesan Anda'})
                </div>
                <p className="text-slate-600 dark:text-slate-300 truncate">“{quotedMessage.excerpt}”</p>
              </div>
              <button
                type="button"
                data-testid="rtc-ai-cancel-quote-btn"
                aria-label="Batalkan kutipan"
                onClick={() => setQuotedMessage(null)}
                className="p-0.5 text-slate-500 hover:text-slate-900 dark:hover:text-white shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {activeMessages.length > 0 && (
            <div className="flex items-center justify-between text-[10px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <span>
                Memori: {memoryPreview.totalConsidered}/{MAX_AI_MEMORY_MESSAGES} pesan
                {memoryPreview.olderCompressedCount > 0
                  ? ` (${memoryPreview.olderCompressedCount} dipadatkan · ${memoryPreview.recentKeptCount} utuh)`
                  : ' (utuh)'}
              </span>
            </div>
          )}

          <form onSubmit={handleCustomSubmit} className="flex gap-1.5">
            <input
              ref={(el) => {
                inputRef.current = el;
              }}
              type="text"
              data-testid={`rtc-ai-prompt-input-${mode}`}
              value={customPrompt}
              onChange={(e) => setCustomPrompt(e.target.value)}
              placeholder={
                quotedMessage
                  ? 'Tulis pertanyaan lanjutan atas kutipan di atas...'
                  : mode === 'room'
                    ? 'Tanya tindak lanjut rapat atau topik polling...'
                    : mode === 'cast_shownotes'
                      ? 'Tambah poin diskusi atau minta revisi show notes...'
                      : 'Tanyakan poin atau catatan tambahan rekaman ini...'
              }
              className="flex-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-xs text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              data-testid={`rtc-ai-send-btn-${mode}`}
              disabled={loading || (!customPrompt.trim() && !quotedMessage)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
            >
              {loading && activeActionKey === 'custom' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              <span>Kirim</span>
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
