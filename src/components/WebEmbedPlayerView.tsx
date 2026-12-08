import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  Clock,
  HelpCircle,
  Lock,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Radio,
  Send,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
  Tv,
  Users,
  Video,
  Volume2,
} from 'lucide-react';
import type { EmbedTargetType, RoomPoll, RoomQaItem } from '../types/rtc';

export interface WebEmbedPlayerViewProps {
  targetType: EmbedTargetType;
  slug: string;
  embedKey?: string;
  showChat?: boolean;
  showPolls?: boolean;
  showQa?: boolean;
  theme?: 'dark' | 'light';
  compact?: boolean;
}

interface EmbedPeerSummary {
  clientId: string;
  name: string;
  role: string;
  meta?: Record<string, unknown>;
}

interface EmbedPublicChatMessage {
  id: string;
  senderId?: string;
  senderName: string;
  senderRole?: string;
  text: string;
  timestamp: string;
}

interface EmbedObsState {
  whipActive: boolean;
  whipSessionId: string | null;
  whipIngestLabel: string;
  whipStartedAt: string | null;
  pinnedQaId: string | null;
}

interface EmbedVerifyResponse {
  allowed: boolean;
  pinRequired?: boolean;
  error?: string;
  targetType?: EmbedTargetType;
  slug?: string;
  title?: string;
  description?: string;
  allowGuestInteraction?: boolean;
  domainPolicy?: 'any' | 'allowlist';
  matchedTokenLabel?: string | null;
  remainingUses?: number | null;
  peers?: EmbedPeerSummary[];
  castSpeakers?: Array<{ id?: string; name: string; role?: string; isSpeaking?: boolean }>;
  polls?: RoomPoll[];
  qaItems?: RoomQaItem[];
  publicChat?: EmbedPublicChatMessage[];
  obsState?: EmbedObsState;
  episode?: {
    id: string;
    slug: string;
    title: string;
    showName: string;
    hostName: string;
    description: string;
    durationSec: number;
    publishedAt: string;
    coverUrl?: string;
    audioUrl?: string | null;
    format?: string;
  };
  recording?: {
    id: string;
    roomSlug: string;
    title: string;
    ownerName: string;
    mimeType: string;
    fileSizeBytes: number;
    durationSec: number;
    createdAt: string;
    expiresAt: string;
    remainingLabel?: string;
    mediaUrl: string;
  };
}

function isSafeMediaUrl(url: string | null | undefined): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed.startsWith('/') || trimmed.startsWith('https://') || trimmed.startsWith('http://')) {
    return trimmed;
  }
  return null;
}

function formatDurationSec(sec: number): string {
  const total = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

const QUICK_REACTIONS = ['👏', '🔥', '❤️', '👍', '🎉'];

export const WebEmbedPlayerView: React.FC<WebEmbedPlayerViewProps> = ({
  targetType,
  slug,
  embedKey = '',
  showChat = false,
  showPolls = false,
  showQa = false,
  theme = 'dark',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef<string>(`emb-${Math.random().toString(36).slice(2, 9)}`);

  const [loading, setLoading] = useState(true);
  const [deniedReason, setDeniedReason] = useState<string | null>(null);
  const [pinRequired, setPinRequired] = useState(false);
  const [pinPromptTitle, setPinPromptTitle] = useState<string>('');
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [verified, setVerified] = useState<EmbedVerifyResponse | null>(null);

  // Realtime stage states (for room & cast_live)
  const [wsConnected, setWsConnected] = useState(false);
  const [peers, setPeers] = useState<EmbedPeerSummary[]>([]);
  const [polls, setPolls] = useState<RoomPoll[]>([]);
  const [qaItems, setQaItems] = useState<RoomQaItem[]>([]);
  const [publicChat, setPublicChat] = useState<EmbedPublicChatMessage[]>([]);
  const [obsState, setObsState] = useState<EmbedObsState>({
    whipActive: false,
    whipSessionId: null,
    whipIngestLabel: 'Siaran Studio OBS (WHIP)',
    whipStartedAt: null,
    pinnedQaId: null,
  });
  const [floatingReactions, setFloatingReactions] = useState<Array<{ id: string; emoji: string }>>([]);

  // Interactive drawer UI state
  const availableTabs = useMemo(() => {
    const list: Array<'chat' | 'polls' | 'qa'> = [];
    if (targetType === 'room' || targetType === 'cast_live') {
      if (showChat) list.push('chat');
      if (targetType === 'room' && showPolls) list.push('polls');
      if (targetType === 'room' && showQa) list.push('qa');
    }
    return list;
  }, [showChat, showPolls, showQa, targetType]);

  const [drawerOpen, setDrawerOpen] = useState(availableTabs.length > 0);
  const [activeTab, setActiveTab] = useState<'chat' | 'polls' | 'qa'>(availableTabs[0] || 'chat');
  const [guestName, setGuestName] = useState('Penonton Web');
  const guestNameRef = useRef('Penonton Web');
  guestNameRef.current = guestName;
  const [chatInput, setChatInput] = useState('');
  const [qaInput, setQaInput] = useState('');
  const [isFullscreen, setIsFullscreen] = useState(false);

  const isLight = theme === 'light';

  useEffect(() => {
    if (availableTabs.length > 0 && !availableTabs.includes(activeTab)) {
      setActiveTab(availableTabs[0]);
    }
  }, [activeTab, availableTabs]);

  // Step 1: Verify embed access (token, quota, domain allowlist, optional recording PIN)
  const runEmbedVerify = useCallback(
    async (submittedPin?: string) => {
      if (submittedPin !== undefined) {
        setVerifyingPin(true);
        setPinError(null);
      } else {
        setLoading(true);
        setDeniedReason(null);
        setPinRequired(false);
        setPinError(null);
      }
      try {
        const res = await fetch(
          `/api/embed/verify/${encodeURIComponent(targetType)}/${encodeURIComponent(slug)}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              embedKey: embedKey || undefined,
              refererOrigin: typeof document !== 'undefined' && document.referrer ? document.referrer : undefined,
              pin: submittedPin ? submittedPin.trim() : undefined,
            }),
          }
        );
        const data = (await res.json().catch(() => ({}))) as EmbedVerifyResponse;
        if (!res.ok || !data.allowed) {
          if (data.pinRequired) {
            setPinRequired(true);
            setPinPromptTitle(data.title || slug);
            if (submittedPin !== undefined) {
              setPinError(data.error || 'Kode PIN tidak sesuai.');
            }
            setVerified(null);
            return;
          }
          setPinRequired(false);
          setDeniedReason(data.error || 'Akses penyematan tidak diizinkan.');
          setVerified(null);
          return;
        }
        setPinRequired(false);
        setPinError(null);
        setVerified(data);
        if (Array.isArray(data.peers)) setPeers(data.peers);
        if (Array.isArray(data.polls)) setPolls(data.polls);
        if (Array.isArray(data.qaItems)) setQaItems(data.qaItems);
        if (Array.isArray(data.publicChat)) setPublicChat(data.publicChat);
        if (data.obsState) setObsState(data.obsState);
      } catch {
        if (submittedPin !== undefined) {
          setPinError('Tidak dapat menghubungi server verifikasi PIN.');
        } else {
          setDeniedReason('Tidak dapat memverifikasi izin penyematan ke server VZ RTC.');
        }
      } finally {
        setLoading(false);
        setVerifyingPin(false);
      }
    },
    [embedKey, slug, targetType]
  );

  useEffect(() => {
    runEmbedVerify();
  }, [runEmbedVerify]);

  const handleSubmitPin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim() || verifyingPin) return;
    runEmbedVerify(pinInput.trim());
  };

  // Step 2: Open live WebSocket in embed_viewer mode for room & cast_live
  useEffect(() => {
    if (!verified?.allowed) return;
    if (targetType !== 'room' && targetType !== 'cast_live') return;

    const svc = targetType === 'room' ? 'room' : 'cast';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsQs = new URLSearchParams({
      role: 'embed_viewer',
      clientId: clientIdRef.current,
      name: guestNameRef.current.trim() || 'Penonton Web',
    });
    if (embedKey) wsQs.set('embedKey', embedKey);
    const wsUrl = `${proto}//${window.location.host}/ws/${svc}/${encodeURIComponent(slug)}?${wsQs.toString()}`;

    let closedByCleanup = false;
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onopen = () => {
      if (!closedByCleanup) setWsConnected(true);
    };
    ws.onclose = () => {
      if (!closedByCleanup) setWsConnected(false);
    };
    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        const type = String(msg.type || '');
        if (type === 'init') {
          if (Array.isArray(msg.peers)) setPeers(msg.peers as EmbedPeerSummary[]);
          if (Array.isArray(msg.polls)) setPolls(msg.polls as RoomPoll[]);
          if (Array.isArray(msg.qaItems)) setQaItems(msg.qaItems as RoomQaItem[]);
          if (Array.isArray(msg.publicChat)) setPublicChat(msg.publicChat as EmbedPublicChatMessage[]);
          if (msg.obsState && typeof msg.obsState === 'object') {
            setObsState((prev) => ({ ...prev, ...(msg.obsState as Partial<EmbedObsState>) }));
          }
        } else if (type === 'peer-joined') {
          const cid = String(msg.clientId || '');
          if (!cid) return;
          setPeers((prev) =>
            prev.some((p) => p.clientId === cid)
              ? prev
              : [
                  ...prev,
                  {
                    clientId: cid,
                    name: String(msg.name || 'Peserta'),
                    role: String(msg.role || 'participant'),
                  },
                ]
          );
        } else if (type === 'peer-left') {
          const cid = String(msg.clientId || '');
          setPeers((prev) => prev.filter((p) => p.clientId !== cid));
        } else if (type === 'obs-state') {
          setObsState((prev) => ({
            whipActive: typeof msg.whipActive === 'boolean' ? msg.whipActive : prev.whipActive,
            whipSessionId: msg.whipSessionId !== undefined ? (msg.whipSessionId as string | null) : prev.whipSessionId,
            whipIngestLabel: typeof msg.whipIngestLabel === 'string' ? msg.whipIngestLabel : prev.whipIngestLabel,
            whipStartedAt: msg.whipStartedAt !== undefined ? (msg.whipStartedAt as string | null) : prev.whipStartedAt,
            pinnedQaId: msg.pinnedQaId !== undefined ? (msg.pinnedQaId as string | null) : prev.pinnedQaId,
          }));
        } else if (type === 'chat' && msg.scope === 'everyone') {
          const entry: EmbedPublicChatMessage = {
            id: String(msg.id || `c-${Date.now()}`),
            senderId: typeof msg.senderId === 'string' ? msg.senderId : undefined,
            senderName: String(msg.senderName || 'Peserta'),
            senderRole: typeof msg.senderRole === 'string' ? msg.senderRole : undefined,
            text: String(msg.text || ''),
            timestamp: String(msg.timestamp || ''),
          };
          setPublicChat((prev) =>
            prev.some((m) => m.id === entry.id) ? prev : [...prev.slice(-49), entry]
          );
        } else if (type === 'chat-deleted' && typeof msg.messageId === 'string') {
          setPublicChat((prev) => prev.filter((m) => m.id !== msg.messageId));
        } else if (type === 'poll-created' && msg.poll) {
          const p = msg.poll as RoomPoll;
          setPolls((prev) => (prev.some((x) => x.id === p.id) ? prev : [p, ...prev]));
        } else if (type === 'poll-updated' && msg.poll) {
          const p = msg.poll as RoomPoll;
          setPolls((prev) => prev.map((x) => (x.id === p.id ? p : x)));
        } else if (type === 'qa-created' && msg.item) {
          const q = msg.item as RoomQaItem;
          setQaItems((prev) => (prev.some((x) => x.id === q.id) ? prev : [q, ...prev]));
        } else if (type === 'qa-updated' && msg.item) {
          const q = msg.item as RoomQaItem;
          setQaItems((prev) => prev.map((x) => (x.id === q.id ? q : x)));
        } else if (type === 'reaction' && typeof msg.emoji === 'string') {
          const rxId = String(msg.id || `rx-${Date.now()}-${Math.random()}`);
          setFloatingReactions((prev) => [...prev.slice(-6), { id: rxId, emoji: msg.emoji as string }]);
          setTimeout(() => {
            setFloatingReactions((prev) => prev.filter((r) => r.id !== rxId));
          }, 2600);
        }
      } catch {
        // Ignore malformed frame
      }
    };

    return () => {
      closedByCleanup = true;
      ws.close();
      wsRef.current = null;
    };
  }, [embedKey, slug, targetType, verified?.allowed]);

  const sendWsPayload = useCallback((payload: Record<string, unknown>) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          ...payload,
          senderName: guestNameRef.current.trim() || 'Penonton Web',
        })
      );
    }
  }, []);

  const canInteract = Boolean(verified?.allowGuestInteraction);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canInteract) return;
    const text = chatInput.trim();
    if (!text) return;
    sendWsPayload({
      type: 'chat',
      scope: 'everyone',
      text,
      timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    });
    setChatInput('');
  };

  const handleVotePoll = (pollId: string, optionId: string) => {
    if (!canInteract) return;
    sendWsPayload({ type: 'poll-vote', pollId, optionIds: [optionId] });
  };

  const handleSubmitQa = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canInteract) return;
    const question = qaInput.trim();
    if (!question) return;
    sendWsPayload({ type: 'qa-submit', question, isAnonymous: false });
    setQaInput('');
  };

  const handleUpvoteQa = (qaId: string) => {
    if (!canInteract) return;
    sendWsPayload({ type: 'qa-upvote', qaId });
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current) {
        await containerRef.current.requestFullscreen();
        setIsFullscreen(true);
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
        setIsFullscreen(false);
      }
    } catch {
      // Ignore if iframe host blocks fullscreen
    }
  };

  const surfaceClass = isLight
    ? 'bg-white text-slate-900 border-slate-200'
    : 'bg-[#0B0F19] text-slate-100 border-slate-800';
  const cardClass = isLight
    ? 'bg-slate-50 border-slate-200 text-slate-900'
    : 'bg-[#131B2E] border-slate-800 text-slate-100';

  if (loading) {
    return (
      <div className={`min-h-screen w-full flex items-center justify-center p-6 ${surfaceClass}`}>
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="h-8 w-8 rounded-full border-2 border-indigo-500 border-t-transparent animate-spin" />
          <p className="text-xs font-medium opacity-75">Memverifikasi izin pemutar embed VZ RTC...</p>
        </div>
      </div>
    );
  }

  if (pinRequired && !verified) {
    return (
      <div
        data-testid="embed-pin-gate"
        className={`min-h-screen w-full flex items-center justify-center p-6 ${surfaceClass}`}
      >
        <form
          onSubmit={handleSubmitPin}
          className={`max-w-sm w-full rounded-xl border p-6 space-y-4 ${cardClass}`}
        >
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-500">
              <Lock className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-semibold truncate">Rekaman Dilindungi PIN</h1>
              <p className="text-[11px] opacity-70 truncate">{pinPromptTitle || slug}</p>
            </div>
          </div>
          <p className="text-xs leading-relaxed opacity-80">
            Masukkan kode PIN dari penyelenggara untuk memutar rekaman VZ Room ini di dalam pemutar sematan.
          </p>
          {pinError && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
              {pinError}
            </div>
          )}
          <div className="flex gap-2">
            <input
              type="password"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              placeholder="Masukkan PIN rekaman..."
              className={`flex-1 rounded-lg border px-3 py-2 text-xs focus:outline-none ${
                isLight
                  ? 'border-slate-300 bg-white text-slate-900'
                  : 'border-slate-700 bg-slate-950 text-slate-100'
              }`}
            />
            <button
              type="submit"
              disabled={verifyingPin || !pinInput.trim()}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {verifyingPin ? '...' : 'Buka'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (deniedReason || !verified) {
    return (
      <div
        data-testid="embed-access-denied"
        className={`min-h-screen w-full flex items-center justify-center p-6 ${surfaceClass}`}
      >
        <div className={`max-w-md w-full rounded-xl border p-6 text-center space-y-3 ${cardClass}`}>
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-rose-500/15 text-rose-500">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <h1 className="text-base font-semibold">Penyematan Tidak Diizinkan</h1>
          <p className="text-xs leading-relaxed opacity-80">
            {deniedReason || 'Akses ke pemutar embed ini dibatasi oleh pemilik konten.'}
          </p>
          <div className="pt-2 text-[11px] opacity-60">
            Hubungi pemilik siaran atau penerbit tautan untuk memperbarui daftar domain atau menerbitkan Token Embed baru.
          </div>
        </div>
      </div>
    );
  }

  const safeEpisodeAudio = isSafeMediaUrl(verified.episode?.audioUrl);
  const safeEpisodeCover = isSafeMediaUrl(verified.episode?.coverUrl);
  const safeRecordingMedia = isSafeMediaUrl(verified.recording?.mediaUrl);
  const isRecordingVideo = (verified.recording?.mimeType || '').startsWith('video/');

  return (
    <div
      ref={containerRef}
      data-testid="embed-player-stage"
      className={`h-screen w-full overflow-hidden flex flex-col ${surfaceClass}`}
    >
      {/* Compact Frameless Embed Top Bar */}
      <header
        className={`flex items-center justify-between gap-3 px-3.5 py-2 border-b shrink-0 ${
          isLight ? 'border-slate-200 bg-slate-50/90' : 'border-slate-800 bg-[#0F1626]'
        }`}
      >
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white font-bold text-xs">
            VZ
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-xs sm:text-sm font-semibold">{verified.title || slug}</h1>
              {(targetType === 'room' || targetType === 'cast_live') && (
                <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-rose-500 shrink-0">
                  <Radio className="h-2.5 w-2.5" />
                  {obsState.whipActive ? 'OBS LIVE' : wsConnected ? 'LIVE' : 'SIAGA'}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-[11px] opacity-65 truncate">
              <span>
                {targetType === 'room'
                  ? 'Mode Tonton · VZ Room'
                  : targetType === 'cast_live'
                    ? 'Mode Dengar · VZ Cast Live'
                    : targetType === 'cast_episode'
                      ? `${verified.episode?.showName || 'VZ Cast'} · ${verified.episode?.hostName || ''}`
                      : `Rekaman VZ Room · ${verified.recording?.ownerName || ''}`}
              </span>
              {verified.matchedTokenLabel && (
                <span className="font-mono text-[10px]">
                  · Token: {verified.matchedTokenLabel}
                  {verified.remainingUses !== null && verified.remainingUses !== undefined
                    ? ` (sisa ${verified.remainingUses}x)`
                    : ''}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {availableTabs.length > 0 && (
            <button
              type="button"
              onClick={() => setDrawerOpen((o) => !o)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                isLight
                  ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
              }`}
            >
              {drawerOpen ? (
                <PanelRightClose className="h-3.5 w-3.5" />
              ) : (
                <PanelRightOpen className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">Interaksi</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleFullscreen}
            className={`rounded-lg border p-1.5 ${
              isLight
                ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
            title={isFullscreen ? 'Keluar layar penuh' : 'Layar penuh'}
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </header>

      {/* Main Content Split: Stage/Player + Optional Interactive Side Drawer */}
      <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
        {/* Left/Main Stage Area */}
        <main className="relative flex-1 min-w-0 min-h-0 flex flex-col justify-between p-4 overflow-y-auto">
          {/* Floating live emoji reactions */}
          {floatingReactions.length > 0 && (
            <div className="pointer-events-none absolute right-4 bottom-16 flex flex-col gap-1.5 z-20">
              {floatingReactions.map((rx) => (
                <span key={rx.id} className="text-2xl drop-shadow">
                  {rx.emoji}
                </span>
              ))}
            </div>
          )}

          {/* MODE A: VZ Room / OBS WHIP Live Stage */}
          {targetType === 'room' && (
            <div className="flex-1 flex flex-col justify-center gap-4">
              {obsState.whipActive ? (
                <div className="rounded-xl border border-rose-500/40 bg-gradient-to-br from-slate-950 via-indigo-950/70 to-slate-950 p-6 text-white flex flex-col items-center justify-center min-h-[260px] text-center space-y-3">
                  <div className="inline-flex items-center gap-2 rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider">
                    <Tv className="h-3.5 w-3.5" />
                    Siaran Studio OBS (WHIP) Aktif
                  </div>
                  <h2 className="text-lg sm:text-xl font-semibold">{obsState.whipIngestLabel}</h2>
                  <p className="max-w-md text-xs text-slate-300">
                    Umpan siaran langsung dari OBS Studio sedang mengudara ke ruang <span className="font-mono">{slug}</span>.
                  </p>
                </div>
              ) : (
                <div className={`rounded-xl border p-6 flex flex-col items-center justify-center min-h-[240px] text-center space-y-3 ${cardClass}`}>
                  <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-indigo-600/15 text-indigo-500">
                    <Video className="h-6 w-6" />
                  </div>
                  <h2 className="text-base sm:text-lg font-semibold">{verified.title || `VZ Room · ${slug}`}</h2>
                  <p className="max-w-md text-xs opacity-75">
                    Pemutar embed dalam mode tonton langsung. Kamera dan mikrofon Anda tidak diakses di halaman ini.
                  </p>
                  <div className="inline-flex items-center gap-2 text-xs font-mono opacity-80">
                    <Users className="h-3.5 w-3.5 text-indigo-500" />
                    <span>{peers.length} pembicara/peserta di panggung</span>
                  </div>
                </div>
              )}

              {peers.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                  {peers.slice(0, 8).map((p) => (
                    <div
                      key={p.clientId}
                      className={`rounded-lg border px-3 py-2.5 flex items-center gap-2.5 ${cardClass}`}
                    >
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-xs font-bold text-white">
                        {p.name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold">{p.name}</div>
                        <div className="text-[10px] uppercase tracking-wider opacity-60">{p.role}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* MODE B: VZ Cast Live Audio Space */}
          {targetType === 'cast_live' && (
            <div className="flex-1 flex flex-col justify-center gap-4">
              <div className={`rounded-xl border p-6 text-center space-y-4 ${cardClass}`}>
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-500">
                  <Volume2 className="h-7 w-7" />
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-500">
                    {obsState.whipActive ? `OBS Audio Live · ${obsState.whipIngestLabel}` : 'Ruang Audio Langsung VZ Cast'}
                  </div>
                  <h2 className="mt-1 text-lg font-semibold">{verified.title || slug}</h2>
                  {verified.description && (
                    <p className="mt-1 text-xs opacity-75 max-w-lg mx-auto">{verified.description}</p>
                  )}
                </div>
                {/* Static/clean audio bars representation */}
                <div className="flex items-end justify-center gap-1.5 h-10 pt-2">
                  {[22, 34, 18, 38, 28, 36, 20, 32, 24, 30, 16, 26].map((h, i) => (
                    <div
                      key={i}
                      style={{ height: `${h}px` }}
                      className="w-1.5 rounded-sm bg-emerald-500/80"
                    />
                  ))}
                </div>
              </div>

              {(verified.castSpeakers?.length || peers.length) > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {(verified.castSpeakers || []).map((sp, idx) => (
                    <div key={sp.id || idx} className={`rounded-lg border px-3 py-2.5 ${cardClass}`}>
                      <div className="text-xs font-semibold truncate">{sp.name}</div>
                      <div className="text-[10px] opacity-60 uppercase">{sp.role || 'Pembicara'}</div>
                    </div>
                  ))}
                  {peers.map((p) => (
                    <div key={p.clientId} className={`rounded-lg border px-3 py-2.5 ${cardClass}`}>
                      <div className="text-xs font-semibold truncate">{p.name}</div>
                      <div className="text-[10px] opacity-60 uppercase">{p.role}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* MODE C: VZ Cast Podcast Episode */}
          {targetType === 'cast_episode' && verified.episode && (
            <div className="flex-1 flex items-center justify-center">
              <div className={`w-full max-w-xl rounded-xl border p-5 space-y-4 ${cardClass}`}>
                <div className="flex items-start gap-4">
                  {safeEpisodeCover ? (
                    <img
                      src={safeEpisodeCover}
                      alt={verified.episode.title}
                      className="h-20 w-20 rounded-lg object-cover shrink-0 border border-slate-700/40"
                    />
                  ) : (
                    <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg bg-indigo-600/20 text-indigo-400">
                      <Volume2 className="h-8 w-8" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-[11px] font-semibold text-indigo-500">
                      {verified.episode.showName} · {verified.episode.hostName}
                    </div>
                    <h2 className="text-base font-semibold leading-snug">{verified.episode.title}</h2>
                    <div className="flex items-center gap-3 text-[11px] opacity-70 font-mono tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {formatDurationSec(verified.episode.durationSec)}
                      </span>
                      <span>{verified.episode.publishedAt}</span>
                    </div>
                  </div>
                </div>
                {verified.episode.description && (
                  <p className="text-xs leading-relaxed opacity-80">{verified.episode.description}</p>
                )}
                {safeEpisodeAudio ? (
                  <audio controls className="w-full" src={safeEpisodeAudio} preload="metadata">
                    Browser Anda tidak mendukung pemutar audio HTML5.
                  </audio>
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-500/40 px-3.5 py-3 text-xs opacity-75">
                    Pratinjau metadata episode tersedia. Unggah berkas audio pada VZ Cast untuk memutar audio langsung di iframe ini.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* MODE D: VZ Room 7-Day Cloud Recording */}
          {targetType === 'recording' && verified.recording && (
            <div className="flex-1 flex flex-col items-center justify-center gap-3">
              <div className={`w-full max-w-3xl rounded-xl border p-4 space-y-3 ${cardClass}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm sm:text-base font-semibold">{verified.recording.title}</h2>
                    <div className="text-[11px] opacity-70">
                      Oleh {verified.recording.ownerName}
                      {verified.recording.remainingLabel ? ` · ${verified.recording.remainingLabel}` : ''}
                    </div>
                  </div>
                  <span className="font-mono text-[11px] tabular-nums opacity-75">
                    {formatDurationSec(verified.recording.durationSec)}
                  </span>
                </div>
                {safeRecordingMedia ? (
                  isRecordingVideo ? (
                    <video
                      controls
                      src={safeRecordingMedia}
                      className="w-full max-h-[65vh] rounded-lg bg-black"
                      preload="metadata"
                    />
                  ) : (
                    <audio controls src={safeRecordingMedia} className="w-full" preload="metadata" />
                  )
                ) : (
                  <div className="rounded-lg border border-dashed border-slate-500/40 px-4 py-6 text-center text-xs opacity-75">
                    Berkas media rekaman tidak tersedia.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Bottom Reaction Bar for Live Embeds */}
          {(targetType === 'room' || targetType === 'cast_live') && canInteract && (
            <div className="pt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-500/15 mt-3">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-amber-500" />
                <span className="text-[11px] opacity-70 mr-1">Reaksi cepat:</span>
                {QUICK_REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => sendWsPayload({ type: 'reaction', emoji })}
                    className={`rounded-md border px-2 py-1 text-xs transition-transform active:scale-95 ${
                      isLight
                        ? 'border-slate-200 bg-white hover:bg-slate-100'
                        : 'border-slate-700 bg-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <span className="text-[11px] opacity-60">
                Disematkan via VZ RTC · Tanpa Kamera/Mikrofon
              </span>
            </div>
          )}
        </main>

        {/* Optional Interactive Right Drawer (Chat, Polls, Q&A) */}
        {drawerOpen && availableTabs.length > 0 && (
          <aside
            className={`w-full md:w-80 lg:w-96 shrink-0 border-t md:border-t-0 md:border-l flex flex-col min-h-[240px] md:min-h-0 ${
              isLight ? 'border-slate-200 bg-slate-50' : 'border-slate-800 bg-[#0F1626]'
            }`}
          >
            {/* Drawer Tabs */}
            <div
              className={`flex border-b shrink-0 ${
                isLight ? 'border-slate-200' : 'border-slate-800'
              }`}
            >
              {availableTabs.includes('chat') && (
                <button
                  type="button"
                  onClick={() => setActiveTab('chat')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                    activeTab === 'chat'
                      ? 'border-indigo-500 text-indigo-500'
                      : 'border-transparent opacity-65 hover:opacity-100'
                  }`}
                >
                  <MessageSquare className="h-3.5 w-3.5" />
                  Obrolan
                </button>
              )}
              {availableTabs.includes('polls') && (
                <button
                  type="button"
                  onClick={() => setActiveTab('polls')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                    activeTab === 'polls'
                      ? 'border-indigo-500 text-indigo-500'
                      : 'border-transparent opacity-65 hover:opacity-100'
                  }`}
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  Polling ({polls.length})
                </button>
              )}
              {availableTabs.includes('qa') && (
                <button
                  type="button"
                  onClick={() => setActiveTab('qa')}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
                    activeTab === 'qa'
                      ? 'border-indigo-500 text-indigo-500'
                      : 'border-transparent opacity-65 hover:opacity-100'
                  }`}
                >
                  <HelpCircle className="h-3.5 w-3.5" />
                  Q&amp;A ({qaItems.length})
                </button>
              )}
            </div>

            {/* Guest Nickname bar or Read-Only Notice */}
            <div
              className={`px-3 py-2 border-b text-[11px] flex items-center justify-between gap-2 shrink-0 ${
                isLight ? 'border-slate-200 bg-white' : 'border-slate-800 bg-slate-900/60'
              }`}
            >
              {canInteract ? (
                <>
                  <span className="opacity-65 shrink-0">Nama Anda:</span>
                  <input
                    type="text"
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value.slice(0, 40))}
                    className={`w-full rounded border px-2 py-0.5 text-xs ${
                      isLight
                        ? 'border-slate-300 bg-slate-50 text-slate-900'
                        : 'border-slate-700 bg-slate-950 text-slate-100'
                    }`}
                  />
                </>
              ) : (
                <div className="inline-flex items-center gap-1.5 opacity-75">
                  <Lock className="h-3 w-3" />
                  <span>Mode Tonton Saja (interaksi dinonaktifkan pemilik)</span>
                </div>
              )}
            </div>

            {/* TAB: Public Chat */}
            {activeTab === 'chat' && (
              <>
                <div className="flex-1 overflow-y-auto p-3 space-y-2">
                  {publicChat.length === 0 ? (
                    <p className="text-xs opacity-60 text-center py-8">
                      Belum ada pesan obrolan publik di sesi ini.
                    </p>
                  ) : (
                    publicChat.map((m) => (
                      <div key={m.id} className={`rounded-lg border px-2.5 py-2 text-xs ${cardClass}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold truncate">{m.senderName}</span>
                          <span className="text-[10px] opacity-55 font-mono">{m.timestamp}</span>
                        </div>
                        <p className="mt-0.5 leading-relaxed break-words opacity-90">{m.text}</p>
                      </div>
                    ))
                  )}
                </div>
                {canInteract && (
                  <form
                    onSubmit={handleSendChat}
                    className={`p-2.5 border-t flex gap-1.5 shrink-0 ${
                      isLight ? 'border-slate-200' : 'border-slate-800'
                    }`}
                  >
                    <input
                      type="text"
                      value={chatInput}
                      onChange={(e) => setChatInput(e.target.value)}
                      placeholder="Tulis obrolan publik..."
                      className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-900'
                          : 'border-slate-700 bg-slate-950 text-slate-100'
                      }`}
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1.5 text-white"
                      title="Kirim pesan"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </form>
                )}
              </>
            )}

            {/* TAB: Live Polls / Quiz */}
            {activeTab === 'polls' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {polls.length === 0 ? (
                  <p className="text-xs opacity-60 text-center py-8">
                    Belum ada polling atau kuis aktif dari Host.
                  </p>
                ) : (
                  polls.map((poll) => {
                    const totalVotes = Object.values(poll.votes || {}).reduce(
                      (acc, arr) => acc + (Array.isArray(arr) ? arr.length : 0),
                      0
                    );
                    const myVotes = poll.votes?.[clientIdRef.current] || [];
                    return (
                      <div key={poll.id} className={`rounded-lg border p-3 space-y-2 ${cardClass}`}>
                        <div className="flex items-start justify-between gap-2">
                          <div className="text-xs font-semibold">{poll.question}</div>
                          <span className="text-[10px] uppercase font-mono opacity-65">
                            {poll.status === 'open' ? 'Buka' : 'Tutup'}
                          </span>
                        </div>
                        <div className="space-y-1.5">
                          {poll.options.map((opt) => {
                            const count = Object.values(poll.votes || {}).filter(
                              (arr) => Array.isArray(arr) && arr.includes(opt.id)
                            ).length;
                            const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                            const picked = myVotes.includes(opt.id);
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                disabled={!canInteract || poll.status !== 'open'}
                                onClick={() => handleVotePoll(poll.id, opt.id)}
                                className={`w-full text-left rounded-md border px-2.5 py-1.5 text-xs transition-colors ${
                                  picked
                                    ? 'border-indigo-500 bg-indigo-500/15'
                                    : isLight
                                      ? 'border-slate-200 bg-white hover:bg-slate-50'
                                      : 'border-slate-700 bg-slate-950/60 hover:bg-slate-900'
                                } disabled:opacity-70`}
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span>{opt.text}</span>
                                  <span className="font-mono text-[11px] tabular-nums opacity-75">
                                    {pct}% ({count})
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* TAB: Live Q&A */}
            {activeTab === 'qa' && (
              <>
                <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                  {qaItems.filter((q) => q.status !== 'dismissed').length === 0 ? (
                    <p className="text-xs opacity-60 text-center py-8">
                      Belum ada pertanyaan Q&amp;A. Ajukan pertanyaan pertama Anda!
                    </p>
                  ) : (
                    qaItems
                      .filter((q) => q.status !== 'dismissed')
                      .map((item) => {
                        const upvoted = item.upvoterIds?.includes(clientIdRef.current);
                        return (
                          <div key={item.id} className={`rounded-lg border p-2.5 space-y-1.5 text-xs ${cardClass}`}>
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-medium leading-snug">{item.question}</p>
                              <button
                                type="button"
                                disabled={!canInteract}
                                onClick={() => handleUpvoteQa(item.id)}
                                className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[11px] tabular-nums shrink-0 ${
                                  upvoted
                                    ? 'border-indigo-500 bg-indigo-500/15 text-indigo-400'
                                    : 'border-slate-500/30 opacity-75 hover:opacity-100'
                                }`}
                              >
                                <ThumbsUp className="h-3 w-3" />
                                {item.upvoterIds?.length || 0}
                              </button>
                            </div>
                            <div className="text-[10px] opacity-60">
                              {item.authorName} · {item.createdAt}
                            </div>
                            {item.status === 'answered' && item.answerText && (
                              <div className="rounded bg-emerald-500/10 border border-emerald-500/30 px-2 py-1.5 text-[11px]">
                                <span className="font-semibold text-emerald-500">Dijawab: </span>
                                {item.answerText}
                              </div>
                            )}
                          </div>
                        );
                      })
                  )}
                </div>
                {canInteract && (
                  <form
                    onSubmit={handleSubmitQa}
                    className={`p-2.5 border-t flex gap-1.5 shrink-0 ${
                      isLight ? 'border-slate-200' : 'border-slate-800'
                    }`}
                  >
                    <input
                      type="text"
                      value={qaInput}
                      onChange={(e) => setQaInput(e.target.value)}
                      placeholder="Ajukan pertanyaan Q&A..."
                      className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs focus:outline-none ${
                        isLight
                          ? 'border-slate-300 bg-white text-slate-900'
                          : 'border-slate-700 bg-slate-950 text-slate-100'
                      }`}
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-indigo-600 hover:bg-indigo-700 px-2.5 py-1.5 text-white"
                      title="Kirim pertanyaan"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </form>
                )}
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
};
