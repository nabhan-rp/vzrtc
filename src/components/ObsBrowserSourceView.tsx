import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  HelpCircle,
  MessageSquare,
  Mic,
  MicOff,
  Radio,
  ShieldAlert,
  ThumbsUp,
  Users,
} from 'lucide-react';
import type { ObsServiceScope, ObsWidgetType } from '../types/rtc';

export interface ObsBrowserSourceViewProps {
  service: ObsServiceScope;
  slug: string;
  widget: ObsWidgetType;
  token: string;
  compact?: boolean;
}

interface OverlayPeer {
  id: string;
  name: string;
  role: string;
  micOn?: boolean;
  camOn?: boolean;
  handRaised?: boolean;
}

interface OverlayChatMsg {
  id: string;
  senderName: string;
  senderRole?: string;
  text: string;
  timestamp: string;
  scope?: string;
  attachment?: { name: string };
}

interface OverlayPoll {
  id: string;
  mode: 'poll' | 'quiz';
  question: string;
  options: Array<{ id: string; text: string }>;
  correctOptionId?: string | null;
  status: 'open' | 'closed';
  votes: Record<string, string[]>;
}

interface OverlayQaItem {
  id: string;
  authorName: string;
  question: string;
  upvoterIds: string[];
  status: 'open' | 'answered' | 'dismissed';
  answerText?: string;
}

interface OverlayBurst {
  id: string;
  emoji: string;
  senderName: string;
}

interface RawPeerWire {
  id?: string;
  clientId?: string;
  name?: string;
  role?: string;
  micOn?: boolean;
  camOn?: boolean;
  handRaised?: boolean;
  meta?: { micOn?: boolean; camOn?: boolean; handRaised?: boolean };
}

function mapWirePeer(raw: RawPeerWire): OverlayPeer {
  return {
    id: String(raw.clientId || raw.id || Math.random()),
    name: String(raw.name || 'Peserta'),
    role: String(raw.role || 'participant'),
    micOn: typeof raw.micOn === 'boolean' ? raw.micOn : Boolean(raw.meta?.micOn),
    camOn: typeof raw.camOn === 'boolean' ? raw.camOn : Boolean(raw.meta?.camOn),
    handRaised:
      typeof raw.handRaised === 'boolean' ? raw.handRaised : Boolean(raw.meta?.handRaised),
  };
}

function mapWireQa(raw: Record<string, unknown>): OverlayQaItem {
  const upvoterIds = Array.isArray(raw.upvoterIds)
    ? (raw.upvoterIds as string[])
    : Array.isArray(raw.upvotes)
    ? (raw.upvotes as string[])
    : [];
  return {
    id: String(raw.id || ''),
    authorName: Boolean(raw.isAnonymous) ? 'Anonim' : String(raw.authorName || 'Peserta'),
    question: String(raw.question || ''),
    upvoterIds,
    status:
      raw.status === 'answered' || raw.status === 'dismissed' ? raw.status : 'open',
    answerText: typeof raw.answerText === 'string' ? raw.answerText : undefined,
  };
}

interface OverlaySnapshotResponse {
  service: ObsServiceScope;
  slug: string;
  title?: string;
  whipActive?: boolean;
  whipIngestLabel?: string | null;
  pinnedQaId?: string | null;
  obsState?: {
    whipActive?: boolean;
    whipIngestLabel?: string | null;
    pinnedQaId?: string | null;
  };
  peers?: RawPeerWire[];
  castSpeakers?: RawPeerWire[];
  polls?: OverlayPoll[];
  qaItems?: Array<Record<string, unknown>>;
  publicChat?: OverlayChatMsg[];
  publicChats?: OverlayChatMsg[];
}

export const ObsBrowserSourceView: React.FC<ObsBrowserSourceViewProps> = ({
  service,
  slug,
  widget,
  token,
  compact = false,
}) => {
  const [authError, setAuthError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [peers, setPeers] = useState<OverlayPeer[]>([]);
  const [publicChats, setPublicChats] = useState<OverlayChatMsg[]>([]);
  const [polls, setPolls] = useState<OverlayPoll[]>([]);
  const [qaItems, setQaItems] = useState<OverlayQaItem[]>([]);
  const [whipActive, setWhipActive] = useState(false);
  const [whipLabel, setWhipLabel] = useState<string | null>(null);
  const [pinnedQaId, setPinnedQaId] = useState<string | null>(null);
  const [bursts, setBursts] = useState<OverlayBurst[]>([]);
  const [waveTick, setWaveTick] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);

  // Guarantee 100% transparent document canvas for OBS Browser Source
  useEffect(() => {
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'transparent';
    document.body.style.background = 'transparent';
    return () => {
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  // Gentle animation tick for waveform widget
  useEffect(() => {
    if (widget !== 'waveform') return;
    const timer = window.setInterval(() => setWaveTick((t) => (t + 1) % 1000), 220);
    return () => window.clearInterval(timer);
  }, [widget]);

  // Fetch initial authenticated snapshot + open read-only WS stream
  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      if (!token) {
        setAuthError('Token Overlay OBS tidak ditemukan pada URL.');
        setLoading(false);
        return;
      }

      try {
        const res = await fetch(
          `/api/obs/overlay/${encodeURIComponent(service)}/${encodeURIComponent(slug)}/snapshot?token=${encodeURIComponent(token)}`
        );
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || 'Token Overlay OBS tidak valid atau telah dicabut.');
        }
        const snap = (await res.json()) as OverlaySnapshotResponse;
        if (cancelled) return;
        const initialPeers =
          Array.isArray(snap.peers) && snap.peers.length > 0
            ? snap.peers.map(mapWirePeer)
            : Array.isArray(snap.castSpeakers)
            ? snap.castSpeakers.map(mapWirePeer)
            : [];
        setPeers(initialPeers);
        setPolls(Array.isArray(snap.polls) ? snap.polls : []);
        setQaItems(Array.isArray(snap.qaItems) ? snap.qaItems.map(mapWireQa) : []);
        const rawChats = Array.isArray(snap.publicChat)
          ? snap.publicChat
          : Array.isArray(snap.publicChats)
          ? snap.publicChats
          : [];
        setPublicChats(rawChats.filter((m) => !m.scope || m.scope === 'everyone'));
        const obsSt = snap.obsState;
        setWhipActive(Boolean(obsSt?.whipActive ?? snap.whipActive));
        setWhipLabel(obsSt?.whipIngestLabel || snap.whipIngestLabel || null);
        setPinnedQaId(obsSt?.pinnedQaId || snap.pinnedQaId || null);
        setAuthError(null);
      } catch (err) {
        if (!cancelled) {
          setAuthError(err instanceof Error ? err.message : 'Gagal memuat overlay OBS.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }

      if (cancelled) return;

      try {
        const clientId = `obs-ov-${Math.random().toString(36).slice(2, 10)}`;
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const wsUrl = `${proto}//${window.location.host}/ws/${service}/${encodeURIComponent(slug)}?role=obs_overlay&obsToken=${encodeURIComponent(token)}&clientId=${encodeURIComponent(clientId)}&name=${encodeURIComponent('OBS Browser Source')}`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onmessage = (ev) => {
          try {
            const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
            const type = String(msg.type || '');

            if (type === 'init') {
              if (Array.isArray(msg.peers)) {
                setPeers((msg.peers as RawPeerWire[]).map(mapWirePeer));
              }
              if (Array.isArray(msg.polls)) setPolls(msg.polls as OverlayPoll[]);
              if (Array.isArray(msg.qaItems)) {
                setQaItems((msg.qaItems as Array<Record<string, unknown>>).map(mapWireQa));
              }
              if (Array.isArray(msg.publicChats)) {
                setPublicChats(
                  (msg.publicChats as OverlayChatMsg[]).filter(
                    (c) => !c.scope || c.scope === 'everyone'
                  )
                );
              }
              if (msg.obsState && typeof msg.obsState === 'object') {
                const st = msg.obsState as {
                  whipActive?: boolean;
                  whipIngestLabel?: string | null;
                  pinnedQaId?: string | null;
                };
                setWhipActive(Boolean(st.whipActive));
                setWhipLabel(st.whipIngestLabel || null);
                setPinnedQaId(st.pinnedQaId || null);
              }
            } else if (type === 'peer-joined') {
              const p = mapWirePeer(
                (msg.peer && typeof msg.peer === 'object' ? msg.peer : msg) as RawPeerWire
              );
              setPeers((prev) => (prev.some((x) => x.id === p.id) ? prev : [...prev, p]));
            } else if (type === 'peer-left') {
              const cid = String(msg.clientId || msg.peerId || '');
              setPeers((prev) => prev.filter((x) => x.id !== cid));
            } else if (type === 'state-update' || type === 'peer-updated') {
              const cid = String(msg.clientId || msg.peerId || '');
              const meta = (msg.meta as Record<string, unknown>) || msg;
              setPeers((prev) =>
                prev.map((x) =>
                  x.id === cid
                    ? {
                        ...x,
                        micOn: typeof meta.micOn === 'boolean' ? meta.micOn : x.micOn,
                        camOn: typeof meta.camOn === 'boolean' ? meta.camOn : x.camOn,
                        handRaised:
                          typeof meta.handRaised === 'boolean' ? meta.handRaised : x.handRaised,
                      }
                    : x
                )
              );
            } else if (type === 'role-updated' || type === 'peer-role-updated') {
              const cid = String(msg.targetId || msg.peerId || '');
              if (typeof msg.role === 'string') {
                setPeers((prev) =>
                  prev.map((x) => (x.id === cid ? { ...x, role: msg.role as string } : x))
                );
              }
            } else if (type === 'chat') {
              // Strictly accept only public everyone-scoped messages
              if (msg.scope && msg.scope !== 'everyone') return;
              const entry: OverlayChatMsg = {
                id: String(msg.id || Date.now()),
                senderName: String(msg.senderName || 'Peserta'),
                senderRole: typeof msg.senderRole === 'string' ? msg.senderRole : undefined,
                text: String(msg.text || ''),
                timestamp: String(msg.timestamp || ''),
                scope: 'everyone',
                attachment:
                  msg.attachment && typeof msg.attachment === 'object'
                    ? { name: String((msg.attachment as { name?: string }).name || 'Berkas') }
                    : undefined,
              };
              setPublicChats((prev) =>
                prev.some((m) => m.id === entry.id) ? prev : [...prev.slice(-24), entry]
              );
            } else if (type === 'chat-deleted' && typeof msg.messageId === 'string') {
              setPublicChats((prev) => prev.filter((m) => m.id !== msg.messageId));
            } else if (type === 'reaction' && typeof msg.emoji === 'string') {
              const burstId = `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
              setBursts((prev) => [
                ...prev.slice(-6),
                {
                  id: burstId,
                  emoji: msg.emoji as string,
                  senderName: String(msg.senderName || ''),
                },
              ]);
              window.setTimeout(() => {
                setBursts((prev) => prev.filter((b) => b.id !== burstId));
              }, 4200);
            } else if (type === 'poll-created' && msg.poll && typeof msg.poll === 'object') {
              const nextPoll = msg.poll as OverlayPoll;
              setPolls((prev) => [nextPoll, ...prev.filter((p) => p.id !== nextPoll.id)]);
            } else if (
              (type === 'poll-updated' || type === 'poll-closed') &&
              msg.poll &&
              typeof msg.poll === 'object'
            ) {
              const nextPoll = msg.poll as OverlayPoll;
              setPolls((prev) => prev.map((p) => (p.id === nextPoll.id ? nextPoll : p)));
            } else if (type === 'qa-created' && msg.item && typeof msg.item === 'object') {
              const item = mapWireQa(msg.item as Record<string, unknown>);
              setQaItems((prev) => [item, ...prev.filter((q) => q.id !== item.id)]);
            } else if (type === 'qa-updated' && msg.item && typeof msg.item === 'object') {
              const item = mapWireQa(msg.item as Record<string, unknown>);
              setQaItems((prev) => prev.map((q) => (q.id === item.id ? item : q)));
            } else if (type === 'qa-deleted' && typeof msg.qaId === 'string') {
              setQaItems((prev) => prev.filter((q) => q.id !== msg.qaId));
            } else if (type === 'obs-state') {
              setWhipActive(Boolean(msg.whipActive));
              setWhipLabel(typeof msg.whipIngestLabel === 'string' ? msg.whipIngestLabel : null);
              setPinnedQaId(typeof msg.pinnedQaId === 'string' ? msg.pinnedQaId : null);
            }
          } catch {
            // ignore malformed frame
          }
        };
      } catch {
        // ignore WS error if snapshot already loaded
      }
    }

    void bootstrap();

    return () => {
      cancelled = true;
      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
        wsRef.current = null;
      }
    };
  }, [service, slug, token]);

  const activePoll = useMemo(
    () => polls.find((p) => p.status === 'open') || polls[0] || null,
    [polls]
  );

  const spotlightQa = useMemo(() => {
    if (pinnedQaId) {
      const pinned = qaItems.find((q) => q.id === pinnedQaId && q.status !== 'dismissed');
      if (pinned) return { item: pinned, isPinned: true };
    }
    const openOrAnswered = qaItems.filter((q) => q.status !== 'dismissed');
    if (openOrAnswered.length === 0) return null;
    const sorted = [...openOrAnswered].sort((a, b) => b.upvoterIds.length - a.upvoterIds.length);
    return { item: sorted[0], isPinned: false };
  }, [pinnedQaId, qaItems]);

  if (authError) {
    return (
      <div
        className="min-h-screen w-full bg-transparent p-4 flex items-center justify-center"
        data-testid="obs-overlay-root"
        data-obs-widget={widget}
      >
        <div className="max-w-md rounded-2xl border border-rose-500/40 bg-slate-950/90 text-white px-5 py-4 shadow-2xl flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="text-sm font-bold">Overlay OBS Tidak Terotorisasi</div>
            <p className="text-xs text-slate-300 leading-relaxed">{authError}</p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen w-full bg-transparent text-white select-none overflow-hidden p-4"
      data-testid="obs-overlay-root"
      data-obs-widget={widget}
    >
      {/* WIDGET 1: STAGE CLEAN FEED */}
      {widget === 'stage' && (
        <div className="h-[calc(100vh-2rem)] flex flex-col justify-between gap-4">
          {/* Minimal top broadcast header */}
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex items-center gap-2.5 rounded-xl bg-slate-950/80 border border-white/15 px-3.5 py-2 backdrop-blur-md">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="text-xs font-bold tracking-wide uppercase">
                {service === 'room' ? 'VZ Room Clean Feed' : 'VZ Cast Live Stage'}
              </span>
              <span className="text-xs font-mono text-slate-300">{slug}</span>
            </div>

            {whipActive && (
              <div className="inline-flex items-center gap-2 rounded-xl bg-rose-950/85 border border-rose-400/40 px-3.5 py-2 backdrop-blur-md">
                <Radio className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
                <span className="text-xs font-semibold">{whipLabel || 'OBS WHIP LIVE'}</span>
              </div>
            )}
          </div>

          {/* Stage Tiles */}
          <div
            className={`flex-1 grid gap-3 ${
              peers.length <= 1
                ? 'grid-cols-1'
                : peers.length <= 4
                ? 'grid-cols-2'
                : 'grid-cols-3'
            }`}
          >
            {loading ? (
              <div className="rounded-2xl border border-white/15 bg-slate-950/70 flex items-center justify-center text-sm text-slate-300">
                Menghubungkan ke panggung VZ RTC...
              </div>
            ) : peers.length === 0 ? (
              <div className="rounded-2xl border border-white/15 bg-slate-950/75 flex flex-col items-center justify-center gap-2 p-6 text-center">
                <Users className="w-8 h-8 text-emerald-400" />
                <div className="text-base font-bold">
                  {whipActive ? whipLabel || 'Siaran Studio OBS Aktif' : 'Panggung Siaga'}
                </div>
                <p className="text-xs text-slate-300 max-w-sm">
                  {whipActive
                    ? 'Sinyal WHIP aktif. Peserta yang bergabung akan tampil otomatis di kanvas Clean Feed ini.'
                    : 'Menunggu pembicara atau peserta bergabung ke sesi.'}
                </p>
              </div>
            ) : (
              peers.map((peer) => (
                <div
                  key={peer.id}
                  className="relative rounded-2xl border border-white/15 bg-slate-950/80 backdrop-blur-md p-5 flex flex-col items-center justify-center gap-3 overflow-hidden"
                >
                  <div className="w-16 h-16 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-xl font-bold text-emerald-200">
                    {peer.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="text-center">
                    <div className="text-sm font-bold">{peer.name}</div>
                    <div className="text-[11px] uppercase tracking-wider text-emerald-300 font-semibold">
                      {peer.role}
                    </div>
                  </div>
                  <div className="absolute bottom-3 right-3 rounded-lg bg-slate-900/90 border border-white/10 p-1.5">
                    {peer.micOn ? (
                      <Mic className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <MicOff className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Floating reaction strip */}
          {bursts.length > 0 && (
            <div className="flex items-center gap-2 justify-end">
              {bursts.map((b) => (
                <div
                  key={b.id}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-slate-950/85 border border-white/15 px-3 py-1.5 text-sm shadow-lg"
                >
                  <span>{b.emoji}</span>
                  {b.senderName && <span className="text-[11px] text-slate-300">{b.senderName}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* WIDGET 2: PUBLIC CHAT & EMOJI REACTIONS */}
      {widget === 'chat' && (
        <div className="h-[calc(100vh-2rem)] max-w-md flex flex-col justify-end gap-2.5">
          {bursts.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {bursts.map((b) => (
                <div
                  key={b.id}
                  className="inline-flex items-center gap-1 rounded-lg bg-slate-950/85 border border-white/15 px-2.5 py-1 text-xs"
                >
                  <span className="text-base">{b.emoji}</span>
                  <span className="text-slate-300">{b.senderName}</span>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-2xl bg-slate-950/82 border border-white/15 backdrop-blur-md p-3.5 space-y-2.5 shadow-2xl">
            <div className="flex items-center justify-between border-b border-white/10 pb-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Obrolan Publik</span>
              </div>
              <span className="text-[11px] font-mono text-slate-400">{slug}</span>
            </div>

            {publicChats.length === 0 ? (
              <p className="text-xs text-slate-300 py-3">
                Belum ada pesan publik. Pesan ke Semua Orang akan muncul otomatis di sini.
              </p>
            ) : (
              <div className="space-y-2 max-h-[65vh] overflow-hidden">
                {publicChats.slice(compact ? -5 : -8).map((msg) => (
                  <div
                    key={msg.id}
                    className="rounded-xl bg-white/5 border border-white/10 px-3 py-2 space-y-0.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-bold text-emerald-300 truncate">{msg.senderName}</span>
                      <span className="font-mono text-slate-400 shrink-0">{msg.timestamp}</span>
                    </div>
                    {msg.text && (
                      <p className="text-xs text-slate-100 leading-relaxed break-words">{msg.text}</p>
                    )}
                    {msg.attachment && (
                      <div className="text-[11px] text-amber-300 font-mono truncate">
                        Lampiran: {msg.attachment.name}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* WIDGET 3: POLL & QUIZ REAL-TIME */}
      {widget === 'poll' && (
        <div className="max-w-xl">
          <div className="rounded-2xl bg-slate-950/88 border border-white/15 backdrop-blur-md p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <BarChart3 className="w-4 h-4" />
                <span>{activePoll?.mode === 'quiz' ? 'Kuis Live' : 'Polling Live'}</span>
              </div>
              {activePoll && (
                <span className="text-[11px] font-mono text-slate-300">
                  {activePoll.status === 'open' ? 'DIBUKA' : 'DITUTUP'}
                </span>
              )}
            </div>

            {!activePoll ? (
              <p className="text-xs text-slate-300">
                Belum ada polling atau kuis aktif di sesi <span className="font-mono">{slug}</span>.
              </p>
            ) : (
              <>
                <h2 className="text-base font-bold leading-snug">{activePoll.question}</h2>
                <div className="space-y-2.5">
                  {(() => {
                    const totalVotes = Object.values(activePoll.votes || {}).reduce(
                      (acc, arr) => acc + arr.length,
                      0
                    );
                    return activePoll.options.map((opt) => {
                      const count = Object.values(activePoll.votes || {}).filter((arr) =>
                        arr.includes(opt.id)
                      ).length;
                      const pct = totalVotes > 0 ? Math.round((count / totalVotes) * 100) : 0;
                      const isCorrect =
                        activePoll.mode === 'quiz' &&
                        activePoll.status === 'closed' &&
                        activePoll.correctOptionId === opt.id;
                      return (
                        <div key={opt.id} className="space-y-1">
                          <div className="flex items-center justify-between text-xs gap-2">
                            <span className="font-semibold flex items-center gap-1.5">
                              {isCorrect && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />}
                              <span>{opt.text}</span>
                            </span>
                            <span className="font-mono tabular-nums text-slate-300">
                              {pct}% ({count})
                            </span>
                          </div>
                          <div className="h-2.5 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${
                                isCorrect ? 'bg-emerald-400' : 'bg-sky-400'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    });
                  })()}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* WIDGET 4: Q&A SPOTLIGHT */}
      {widget === 'qa' && (
        <div className="max-w-2xl">
          <div className="rounded-2xl bg-slate-950/90 border border-emerald-400/35 backdrop-blur-md p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-300">
                <HelpCircle className="w-4 h-4" />
                <span>
                  {spotlightQa?.isPinned ? 'Sorotan Q&A (Disematkan Host)' : 'Pertanyaan Q&A Teratas'}
                </span>
              </div>
              {spotlightQa && (
                <span className="inline-flex items-center gap-1 text-xs font-mono tabular-nums text-amber-300">
                  <ThumbsUp className="w-3.5 h-3.5" />
                  {spotlightQa.item.upvoterIds.length}
                </span>
              )}
            </div>

            {!spotlightQa ? (
              <p className="text-xs text-slate-300">
                Belum ada pertanyaan Q&amp;A yang masuk. Host atau Collaborator dapat menekan &ldquo;Sorot ke OBS&rdquo; pada tab Q&amp;A.
              </p>
            ) : (
              <>
                <p className="text-base font-bold leading-snug">{spotlightQa.item.question}</p>
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span>Penanya: {spotlightQa.item.authorName}</span>
                  <span className="uppercase font-mono text-[11px] text-emerald-300">
                    {spotlightQa.item.status === 'answered' ? 'Terjawab' : 'Sedang Dibahas'}
                  </span>
                </div>
                {spotlightQa.item.answerText && (
                  <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/25 px-3.5 py-2 text-xs text-emerald-100">
                    {spotlightQa.item.answerText}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* WIDGET 5: AUDIO WAVEFORM & ACTIVE SPEAKERS */}
      {widget === 'waveform' && (
        <div className="max-w-xl">
          <div className="rounded-2xl bg-slate-950/88 border border-white/15 backdrop-blur-md px-5 py-4 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                <span className="text-xs font-bold uppercase tracking-wider">
                  {whipActive
                    ? whipLabel || 'Studio Audio WHIP'
                    : service === 'cast'
                    ? 'VZ Cast Live Audio'
                    : 'VZ Room Audio'}
                </span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-300">
                {peers.filter((p) => p.micOn).length} Pembicara Aktif
              </span>
            </div>

            {/* Dynamic Audio Bars */}
            <div className="h-14 flex items-end gap-1.5" aria-label="Spektrum audio live">
              {Array.from({ length: 28 }).map((_, idx) => {
                const isLiveEnergy = whipActive || peers.some((p) => p.micOn);
                const waveVal = isLiveEnergy
                  ? 24 + Math.abs(Math.sin((waveTick * 0.45 + idx * 0.65)) * 72)
                  : 14 + ((idx % 4) * 4);
                return (
                  <div
                    key={idx}
                    className="flex-1 rounded-full bg-gradient-to-t from-emerald-500 to-cyan-300 transition-all duration-200"
                    style={{ height: `${Math.min(100, Math.round(waveVal))}%` }}
                  />
                );
              })}
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-300 truncate">
              <span className="truncate">
                {peers.filter((p) => p.micOn).length > 0
                  ? `Berbicara: ${peers
                      .filter((p) => p.micOn)
                      .map((p) => p.name)
                      .join(', ')}`
                  : whipActive
                  ? 'Sumber: OBS Studio WHIP Audio Ingest'
                  : 'Menunggu audio pembicara aktif...'}
              </span>
              <span className="font-mono text-slate-400 shrink-0">{slug}</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
