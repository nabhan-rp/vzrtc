import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Globe,
  Hand,
  KeyRound,
  Link2,
  Lock,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Pin,
  PinOff,
  Send,
  Smile,
  UserCheck,
  UserX,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { useOptInMedia } from '../hooks/useOptInMedia';
import type {
  ChatMessage,
  LinkPublicDescriptor,
  ReactionBurst,
  RoomParticipant,
  ServiceView,
  WaitingGuest,
} from '../types/rtc';
import {
  computeSfuGridPage,
  type GridPageSize,
  type SimulcastMode,
} from '../utils/sfuPagination';
import {
  buildCanonicalShareUrl,
  extractInviteKeyFromInput,
  normalizeRoomCode,
} from '../utils/routing';
import { vzAudioEngine } from '../utils/audioSynth';
import { rtcMemoryCollector } from '../utils/memoryManager';
import { AccessGate, type AccessGrantedPayload } from './AccessGate';

interface VzRoomViewProps {
  initialRoomCode?: string;
  onDescriptorChange?: (descriptor: LinkPublicDescriptor | null) => void;
  onNavigate?: (view: ServiceView) => void;
}

const SAMPLE_FIRST_NAMES = [
  'Alya', 'Raka', 'Nadya', 'Dimas', 'Siti', 'Budi', 'Fajar', 'Intan', 'Bagas', 'Laras',
  'Reza', 'Citra', 'Hendra', 'Putri', 'Kevin', 'Nadia', 'Yusuf', 'Maya', 'Ilham', 'Dewi',
];
const SAMPLE_LAST_NAMES = [
  'Kusuma', 'Pratama', 'Putri', 'Setiawan', 'Rahma', 'Santoso', 'Nugroho', 'Wijaya', 'Saputra', 'Lestari',
];
const ACCENT_PALETTE = ['#2563EB', '#4F46E5', '#059669', '#0284C7', '#D97706', '#7C3AED', '#0D9488'];

function generateCrowdParticipants(count: number): RoomParticipant[] {
  return Array.from({ length: count }, (_, idx) => {
    const first = SAMPLE_FIRST_NAMES[idx % SAMPLE_FIRST_NAMES.length];
    const last = SAMPLE_LAST_NAMES[(idx * 3 + Math.floor(idx / SAMPLE_FIRST_NAMES.length)) % SAMPLE_LAST_NAMES.length];
    return {
      id: `sim-${idx + 1}`,
      name: `${first} ${last}`,
      role: 'participant',
      micOn: idx < 3,
      camOn: idx % 3 === 0,
      isSpeaking: idx === 0,
      handRaised: idx === 4,
      audioLevel: idx === 0 ? 0.8 : 0.05,
      accentColor: ACCENT_PALETTE[idx % ACCENT_PALETTE.length],
    };
  });
}

export function VzRoomView({ initialRoomCode, onDescriptorChange, onNavigate }: VzRoomViewProps) {
  const { isAuthenticated } = useAuth0Vz();
  const media = useOptInMedia();

  const [joinInput, setJoinInput] = useState(initialRoomCode ? normalizeRoomCode(initialRoomCode) : '');
  const [pendingSlug, setPendingSlug] = useState<string | null>(
    initialRoomCode ? normalizeRoomCode(initialRoomCode) : null
  );
  const [pendingAccessKey, setPendingAccessKey] = useState<string | undefined>(() =>
    initialRoomCode ? extractInviteKeyFromInput(initialRoomCode) : undefined
  );
  const [session, setSession] = useState<AccessGrantedPayload | null>(null);

  // Room Stage state
  const [livePeers, setLivePeers] = useState<RoomParticipant[]>([]);
  const [crowdCount, setCrowdCount] = useState<number>(12);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<GridPageSize>(9);
  const [qualityMode, setQualityMode] = useState<SimulcastMode>('auto');
  const [pinnedId, setPinnedId] = useState<string | null>(null);
  const [handRaised, setHandRaised] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);

  // Waiting Room Host Queue
  const [waitingList, setWaitingList] = useState<WaitingGuest[]>([]);
  const [sidePanel, setSidePanel] = useState<'none' | 'chat' | 'waiting'>('none');

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');
  const [reactions, setReactions] = useState<ReactionBurst[]>([]);
  const [copiedLink, setCopiedLink] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef(`rm-${Math.random().toString(36).slice(2, 9)}`);

  // Sync external route changes
  useEffect(() => {
    if (initialRoomCode) {
      const clean = normalizeRoomCode(initialRoomCode);
      const parsedKey = extractInviteKeyFromInput(initialRoomCode);
      if (clean && session?.descriptor.slug !== clean) {
        setSession(null);
        setPendingSlug(clean);
        setPendingAccessKey(parsedKey);
      }
    }
  }, [initialRoomCode, session?.descriptor.slug]);

  const leaveRoom = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    media.stopAllDevices();
    rtcMemoryCollector.releaseAllMediaResources();
    setSession(null);
    setPendingSlug(null);
    setPendingAccessKey(undefined);
    setLivePeers([]);
    setWaitingList([]);
    setSidePanel('none');
    setHandRaised(false);
    setScreenSharing(false);
    onDescriptorChange?.(null);
    vzAudioEngine.playChime('leave');
  }, [media, onDescriptorChange]);

  useEffect(() => {
    return () => {
      wsRef.current?.close();
      rtcMemoryCollector.releaseAllMediaResources();
      vzAudioEngine.releaseIdleAudioContext();
    };
  }, []);

  // Connect real WebSocket once AccessGate grants entry
  useEffect(() => {
    if (!session) return;
    const slug = session.descriptor.slug;
    const role = session.isHost ? 'host' : 'participant';
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}/ws/room/${encodeURIComponent(slug)}?clientId=${encodeURIComponent(clientIdRef.current)}&name=${encodeURIComponent(session.displayName)}&role=${role}`;

    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as Record<string, unknown>;
        if (msg.type === 'init') {
          const peers = (msg.peers as Array<{ clientId: string; name: string; role: 'host' | 'participant'; meta?: Record<string, unknown> }>) || [];
          const others: RoomParticipant[] = peers
            .filter((p) => p.clientId !== clientIdRef.current)
            .map((p, i) => ({
              id: p.clientId,
              name: p.name,
              role: p.role,
              isLiveSocket: true,
              micOn: Boolean(p.meta?.micOn),
              camOn: Boolean(p.meta?.camOn),
              handRaised: Boolean(p.meta?.handRaised),
              audioLevel: 0.1,
              accentColor: ACCENT_PALETTE[i % ACCENT_PALETTE.length],
            }));
          setLivePeers(others);
          if (Array.isArray(msg.waitingList)) {
            setWaitingList(msg.waitingList as WaitingGuest[]);
          }
        } else if (msg.type === 'peer-joined') {
          const cid = String(msg.clientId || '');
          if (!cid || cid === clientIdRef.current) return;
          setWaitingList((prev) => prev.filter((g) => g.clientId !== cid));
          setLivePeers((prev) =>
            prev.some((p) => p.id === cid)
              ? prev
              : [
                  ...prev,
                  {
                    id: cid,
                    name: String(msg.name || 'Peserta'),
                    role: msg.role === 'host' ? 'host' : 'participant',
                    isLiveSocket: true,
                    micOn: false,
                    camOn: false,
                    handRaised: false,
                    audioLevel: 0.1,
                    accentColor: ACCENT_PALETTE[prev.length % ACCENT_PALETTE.length],
                  },
                ]
          );
          vzAudioEngine.playChime('join');
        } else if (msg.type === 'peer-left') {
          const cid = String(msg.clientId || '');
          setLivePeers((prev) => prev.filter((p) => p.id !== cid));
        } else if (msg.type === 'waiting-knock') {
          const guest: WaitingGuest = {
            clientId: String(msg.clientId || ''),
            name: String(msg.name || 'Tamu'),
            requestedAt: String(msg.requestedAt || ''),
          };
          setWaitingList((prev) => (prev.some((g) => g.clientId === guest.clientId) ? prev : [...prev, guest]));
          vzAudioEngine.playChime('hand');
        } else if (msg.type === 'waiting-left') {
          const cid = String(msg.clientId || '');
          setWaitingList((prev) => prev.filter((g) => g.clientId !== cid));
        } else if (msg.type === 'state-update') {
          const cid = String(msg.clientId || '');
          const meta = (msg.meta as Record<string, unknown>) || {};
          setLivePeers((prev) =>
            prev.map((p) =>
              p.id === cid
                ? {
                    ...p,
                    micOn: typeof meta.micOn === 'boolean' ? meta.micOn : p.micOn,
                    camOn: typeof meta.camOn === 'boolean' ? meta.camOn : p.camOn,
                    handRaised: typeof meta.handRaised === 'boolean' ? meta.handRaised : p.handRaised,
                  }
                : p
            )
          );
        } else if (msg.type === 'chat') {
          const incoming: ChatMessage = {
            id: String(msg.id || Date.now()),
            senderId: String(msg.senderId || ''),
            senderName: String(msg.senderName || 'Peserta'),
            text: String(msg.text || ''),
            timestamp: String(msg.timestamp || ''),
          };
          setChatMessages((prev) => (prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]));
        } else if (msg.type === 'reaction') {
          const rx: ReactionBurst = {
            id: String(msg.id || Date.now()),
            emoji: String(msg.emoji || '👍'),
            senderName: String(msg.senderName || 'Peserta'),
            createdAt: Date.now(),
          };
          setReactions((prev) => [...prev.slice(-4), rx]);
          window.setTimeout(() => {
            setReactions((prev) => prev.filter((r) => r.id !== rx.id));
          }, 3000);
        }
      } catch {
        // ignore malformed frames
      }
    };

    return () => {
      ws.close();
      wsRef.current = null;
    };
  }, [session]);

  const broadcastState = (meta: Record<string, unknown>) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'state-update', meta }));
    }
  };

  const handleToggleMic = async () => {
    await media.toggleMicrophone();
    broadcastState({ micOn: !media.micOn });
  };

  const handleToggleCam = async () => {
    await media.toggleCamera();
    broadcastState({ camOn: !media.camOn });
  };

  const handleToggleHand = () => {
    const next = !handRaised;
    setHandRaised(next);
    broadcastState({ handRaised: next });
    if (next) vzAudioEngine.playChime('hand');
  };

  const handleAdmitGuest = (guest: WaitingGuest) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'admit-guest', targetId: guest.clientId }));
    }
    setWaitingList((prev) => prev.filter((g) => g.clientId !== guest.clientId));
  };

  const handleDenyGuest = (guest: WaitingGuest) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'deny-guest', targetId: guest.clientId }));
    }
    setWaitingList((prev) => prev.filter((g) => g.clientId !== guest.clientId));
  };

  const handleSendReaction = (emoji: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'reaction', emoji }));
    }
  };

  const handleSendChat = (e: FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'chat', text }));
    } else if (session) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `rm-chat-${Date.now()}`,
          senderId: clientIdRef.current,
          senderName: session.displayName,
          text,
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    }
    setChatInput('');
  };

  const simulatedCrowd = useMemo(() => generateCrowdParticipants(crowdCount), [crowdCount]);

  const allParticipants = useMemo<RoomParticipant[]>(() => {
    if (!session) return [];
    const local: RoomParticipant = {
      id: clientIdRef.current,
      name: `${session.displayName} (Anda)`,
      role: session.isHost ? 'host' : 'participant',
      isLocal: true,
      isGuest: session.isGuest,
      micOn: media.micOn,
      camOn: media.camOn,
      screenSharing,
      handRaised,
      isSpeaking: media.micOn,
      audioLevel: media.micOn ? 0.7 : 0,
      accentColor: '#2563EB',
    };
    return [local, ...livePeers, ...simulatedCrowd];
  }, [session, media.micOn, media.camOn, screenSharing, handRaised, livePeers, simulatedCrowd]);

  const gridResult = useMemo(
    () => computeSfuGridPage(allParticipants, page, pageSize, pinnedId, qualityMode),
    [allParticipants, page, pageSize, pinnedId, qualityMode]
  );

  // Step 1: Room Access Gate when opening a specific slug
  if (pendingSlug && !session) {
    return (
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-4">
        <AccessGate
          service="room"
          slug={pendingSlug}
          initialAccessKey={pendingAccessKey}
          onDescriptorLoaded={(desc) => onDescriptorChange?.(desc)}
          onBack={() => {
            setPendingSlug(null);
            setPendingAccessKey(undefined);
            onDescriptorChange?.(null);
          }}
          onAccessGranted={(granted) => {
            setSession(granted);
            onDescriptorChange?.(granted.descriptor);
            vzAudioEngine.playChime('join');
          }}
        />
      </div>
    );
  }

  // Step 2: Room Lobby (No slug selected yet — zero auto media calls)
  if (!session) {
    const sampleRooms: {
      slug: string;
      title: string;
      badge: string;
      note: string;
      icon: typeof Globe;
    }[] = [
      {
        slug: 'diskusi-komunitas-vz',
        title: 'Ruang Diskusi Komunitas vz.gay',
        badge: 'Publik · Tamu Bebas Masuk',
        note: 'Langsung bergabung cukup dengan nama panggilan atau akun vz.gay.',
        icon: Globe,
      },
      {
        slug: 'rapat-pin-tim',
        title: 'Rapat Sinkronisasi Produk',
        badge: 'Pribadi · Kode PIN (2026)',
        note: 'Tamu masuk menggunakan nama panggilan + kode PIN akses dari Host.',
        icon: KeyRound,
      },
      {
        slug: 'wawancara-kandidat',
        title: 'Ruang Wawancara & Konsultasi',
        badge: 'Pribadi · Ruang Tunggu Host',
        note: 'Tamu menunggu persetujuan Host secara real-time di Ruang Tunggu.',
        icon: Clock,
      },
      {
        slug: 'rapat-internal-inti',
        title: 'Rapat Internal Tim Inti',
        badge: 'Pribadi · Allowlist Email SSO',
        note: 'Hanya dapat diakses akun vz.gay yang emailnya terdaftar pada undangan.',
        icon: Lock,
      },
    ];

    return (
      <div className="max-w-[1100px] mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-10">
        <div className="grid lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-7 space-y-3">
            <p className="font-mono text-xs text-blue-600 dark:text-blue-400">room.vz.gay</p>
            <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
              Konferensi Video Grup hingga 100+ Peserta
            </h1>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed">
              Gabung ke ruang rapat cukup dengan nama panggilan sebagai tamu pada ruang Publik, Tidak Publik, PIN,
              Kunci Undangan (<span className="font-mono text-xs">?key=</span>), atau Ruang Tunggu—atau kelola ruang pribadi Anda sendiri melalui akun vz.gay.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Privasi terjaga: kamera dan mikrofon selalu dimulai dalam keadaan nonaktif hingga Anda menyalakannya.
            </p>
          </div>

          <div className="lg:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              Masuk dengan Kode atau Tautan Ruang
            </h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = normalizeRoomCode(joinInput);
                const parsedKey = extractInviteKeyFromInput(joinInput);
                if (clean) {
                  setPendingAccessKey(parsedKey);
                  setPendingSlug(clean);
                }
              }}
              className="space-y-3"
            >
              <input
                type="text"
                required
                value={joinInput}
                onChange={(e) => setJoinInput(e.target.value)}
                placeholder="Contoh: 8kLm2Xq9 atau room.vz.gay/r/8kLm2Xq9?key=..."
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm font-mono text-slate-900 dark:text-white placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                className="w-full px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                Lanjutkan ke Ruang
              </button>
            </form>

            {onNavigate && (
              <div className="pt-3 border-t border-slate-200 dark:border-[#232732]">
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>
                    {isAuthenticated ? 'Buat Ruang Baru di Dashboard' : 'Masuk Auth0 untuk Buat Ruang Baru'}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Public & Hybrid Access Sample Rooms */}
        <section className="space-y-4">
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            Ruang Publik &amp; Contoh Kebijakan Akses
          </h2>
          <div className="grid sm:grid-cols-2 gap-4">
            {sampleRooms.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.slug}
                  type="button"
                  onClick={() => setPendingSlug(item.slug)}
                  className="text-left rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 hover:border-blue-500/60 transition-colors space-y-2 cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
                      <Icon className="w-3.5 h-3.5" />
                      <span>{item.badge}</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      room.vz.gay/r/{item.slug}
                    </span>
                  </div>
                  <h3 className="font-display font-semibold text-base text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{item.note}</p>
                </button>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  // Step 3: Active Video Conference Stage
  const canonicalUrl = buildCanonicalShareUrl('room', session.descriptor.slug);
  const gridColsClass =
    pageSize === 9
      ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
      : pageSize === 12
        ? 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
        : 'grid-cols-2 sm:grid-cols-4';

  const handleCopyLink = () => {
    navigator.clipboard?.writeText(canonicalUrl).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2000);
  };

  return (
    <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-5 space-y-4">
      {/* Clean Room Header (Zero SFU / Egress / Mbps Jargon) */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] px-4 py-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
              {session.descriptor.title}
            </h1>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              · {allParticipants.length} peserta · Halaman {gridResult.currentPage} / {gridResult.totalPages}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Bergabung sebagai <strong className="text-slate-800 dark:text-slate-200">{session.displayName}</strong>
            {session.isGuest ? ' (Tamu)' : ' (Akun vz.gay)'} · Video adaptif aktif
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Jumlah peserta simulasi"
            value={crowdCount}
            onChange={(e) => {
              setCrowdCount(Number(e.target.value));
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-700 dark:text-slate-200"
          >
            <option value={0}>Hanya Peserta Langsung</option>
            <option value={12}>Demo 12 Peserta</option>
            <option value={107}>Demo 108 Peserta</option>
          </select>

          <select
            aria-label="Kualitas video"
            value={qualityMode}
            onChange={(e) => setQualityMode(e.target.value as SimulcastMode)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="auto">Kualitas Otomatis</option>
            <option value="720p">Jernih (HD)</option>
            <option value="480p">Standar</option>
            <option value="360p">Hemat Data</option>
          </select>

          <select
            aria-label="Jumlah kotak per halaman"
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value) as GridPageSize);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-700 dark:text-slate-200"
          >
            <option value={9}>9 kotak</option>
            <option value={12}>12 kotak</option>
            <option value={16}>16 kotak</option>
          </select>

          <button
            type="button"
            onClick={handleCopyLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Tersalin' : 'Salin Tautan'}</span>
          </button>
        </div>
      </div>

      {/* Permission / Device Notice */}
      {media.notice && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{media.notice}</span>
        </div>
      )}

      {/* Reaction Toast */}
      {reactions.length > 0 && (
        <div className="flex items-center gap-2 flex-wrap">
          {reactions.map((rx) => (
            <span
              key={rx.id}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] text-xs text-slate-700 dark:text-slate-200"
            >
              <span>{rx.emoji}</span>
              <span>{rx.senderName}</span>
            </span>
          ))}
        </div>
      )}

      {/* Main Grid + Side Drawer */}
      <div className="grid lg:grid-cols-12 gap-4 items-start">
        <div className={`${sidePanel !== 'none' ? 'lg:col-span-8' : 'lg:col-span-12'} space-y-3`}>
          <div className={`grid ${gridColsClass} gap-3`}>
            {gridResult.visibleParticipants.map((p) => {
              const isPinned = pinnedId === p.id;
              const initials = p.name
                .replace(/\(Anda\)/g, '')
                .trim()
                .split(/\s+/)
                .slice(0, 2)
                .map((w) => w[0])
                .join('')
                .toUpperCase();

              return (
                <div
                  key={p.id}
                  className={`relative aspect-video rounded-xl border overflow-hidden flex items-center justify-center bg-[#0D1017] ${
                    p.isSpeaking && p.micOn
                      ? 'border-blue-500 ring-1 ring-blue-500/40'
                      : 'border-slate-200 dark:border-[#232732]'
                  }`}
                >
                  {p.isLocal ? (
                    <>
                      <video
                        ref={media.attachVideoElement}
                        autoPlay
                        muted
                        playsInline
                        className={`w-full h-full object-cover ${media.hasLiveVideoTrack ? 'block' : 'hidden'}`}
                      />
                      {!media.hasLiveVideoTrack && (
                        <div className="text-center space-y-1.5 p-3">
                          <div className="w-12 h-12 mx-auto rounded-xl bg-blue-600 text-white font-display font-bold flex items-center justify-center">
                            {initials}
                          </div>
                          <p className="text-[11px] text-slate-400">Kamera nonaktif</p>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="text-center space-y-1.5 p-3">
                      <div
                        className="w-12 h-12 mx-auto rounded-xl text-white font-display font-bold flex items-center justify-center"
                        style={{ backgroundColor: p.accentColor }}
                      >
                        {initials}
                      </div>
                      <p className="text-[11px] text-slate-400">
                        {p.camOn ? 'Video aktif' : 'Mode audio'}
                      </p>
                    </div>
                  )}

                  {/* Top right Pin & Hand Badges */}
                  <div className="absolute top-2 right-2 flex items-center gap-1">
                    {p.handRaised && (
                      <span
                        title="Angkat tangan"
                        className="w-6 h-6 rounded-md bg-amber-500 text-slate-950 flex items-center justify-center"
                      >
                        <Hand className="w-3.5 h-3.5" />
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => setPinnedId(isPinned ? null : p.id)}
                      aria-label={isPinned ? `Lepas sematan ${p.name}` : `Sematkan ${p.name}`}
                      className="w-6 h-6 rounded-md bg-black/55 hover:bg-black/80 text-white flex items-center justify-center cursor-pointer"
                    >
                      {isPinned ? <PinOff className="w-3 h-3" /> : <Pin className="w-3 h-3" />}
                    </button>
                  </div>

                  {/* Bottom Name & Mic Badge */}
                  <div className="absolute bottom-2 inset-x-2 flex items-center justify-between gap-2">
                    <span className="px-2 py-0.5 rounded bg-black/65 text-[11px] text-white font-medium truncate">
                      {p.name}
                    </span>
                    <span
                      className={`w-6 h-6 rounded-md flex items-center justify-center ${
                        p.micOn ? 'bg-blue-600/85 text-white' : 'bg-black/65 text-slate-300'
                      }`}
                    >
                      {p.micOn ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Pagination Controls */}
          {gridResult.totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-1">
              <button
                type="button"
                disabled={gridResult.currentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Sebelumnya</span>
              </button>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                Halaman {gridResult.currentPage} dari {gridResult.totalPages}
              </span>
              <button
                type="button"
                disabled={gridResult.currentPage >= gridResult.totalPages}
                onClick={() => setPage((p) => Math.min(gridResult.totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40 cursor-pointer"
              >
                <span>Berikutnya</span>
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          )}
        </div>

        {/* Side Drawer: Chat or Host Waiting Room Queue */}
        {sidePanel !== 'none' && (
          <aside className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] flex flex-col h-[460px]">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                {sidePanel === 'waiting' ? `Ruang Tunggu (${waitingList.length})` : 'Obrolan Ruang'}
              </h2>
              <button
                type="button"
                onClick={() => setSidePanel('none')}
                aria-label="Tutup panel samping"
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {sidePanel === 'waiting' ? (
              <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
                {waitingList.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Tidak ada tamu yang sedang menunggu persetujuan saat ini.
                  </p>
                ) : (
                  waitingList.map((guest) => (
                    <div
                      key={guest.clientId}
                      className="rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-slate-900 dark:text-white">{guest.name}</span>
                        <span className="font-mono text-[11px] text-slate-500">{guest.requestedAt}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleAdmitGuest(guest)}
                          className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Izinkan</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDenyGuest(guest)}
                          className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
                        >
                          <UserX className="w-3.5 h-3.5" />
                          <span>Tolak</span>
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Kirim pesan atau tautan untuk seluruh peserta di dalam ruang ini.
                    </p>
                  ) : (
                    chatMessages.map((m) => (
                      <div key={m.id} className="space-y-0.5 text-xs">
                        <div className="flex items-center justify-between text-slate-500">
                          <span className="font-medium text-slate-800 dark:text-slate-200">{m.senderName}</span>
                          <span className="font-mono">{m.timestamp}</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 break-words">{m.text}</p>
                      </div>
                    ))
                  )}
                </div>
                <form
                  onSubmit={handleSendChat}
                  className="p-3 border-t border-slate-200 dark:border-[#232732] flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Tulis pesan ruang..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-xs text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    aria-label="Kirim pesan ruang"
                    className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </>
            )}
          </aside>
        )}
      </div>

      {/* Explicit Opt-In Bottom Control Bar (Sticky above the fold) */}
      <div className="sticky bottom-4 z-30 flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white/95 dark:bg-[#11141B]/95 backdrop-blur-md shadow-xl p-3">
        <button
          type="button"
          onClick={() => void handleToggleMic()}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            media.micOn
              ? 'bg-blue-600 text-white hover:bg-blue-500'
              : 'border border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
          }`}
        >
          {media.micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
          <span>{media.micOn ? 'Matikan Mikrofon' : 'Aktifkan Mikrofon'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleCam()}
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
            media.camOn
              ? 'bg-blue-600 text-white hover:bg-blue-500'
              : 'border border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
          }`}
        >
          {media.camOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
          <span>{media.camOn ? 'Matikan Kamera' : 'Aktifkan Kamera'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleHand}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
            handRaised
              ? 'border-amber-500 bg-amber-500/15 text-amber-600 dark:text-amber-400'
              : 'border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
          }`}
        >
          <Hand className="w-4 h-4" />
          <span>{handRaised ? 'Turunkan Tangan' : 'Angkat Tangan'}</span>
        </button>

        <button
          type="button"
          onClick={() => handleSendReaction('👏')}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
        >
          <Smile className="w-4 h-4" />
          <span>Reaksi</span>
        </button>

        <button
          type="button"
          onClick={() => setScreenSharing((s) => !s)}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
            screenSharing
              ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
              : 'border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
          }`}
        >
          <MonitorUp className="w-4 h-4" />
          <span>{screenSharing ? 'Hentikan Layar' : 'Bagikan Layar'}</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'waiting' ? 'none' : 'waiting'))}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
            sidePanel === 'waiting'
              ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
              : 'border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Ruang Tunggu{waitingList.length > 0 ? ` (${waitingList.length})` : ''}</span>
        </button>

        <button
          type="button"
          onClick={() => setSidePanel((p) => (p === 'chat' ? 'none' : 'chat'))}
          className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
            sidePanel === 'chat'
              ? 'border-blue-500 bg-blue-600/10 text-blue-600 dark:text-blue-400'
              : 'border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A]'
          }`}
        >
          <MessageSquare className="w-4 h-4" />
          <span>Obrolan</span>
        </button>

        <button
          type="button"
          onClick={leaveRoom}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition-colors cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Keluar Ruang</span>
        </button>
      </div>
    </div>
  );
}
