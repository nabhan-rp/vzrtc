import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Link2,
  LogIn,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Send,
  ShieldCheck,
  UserPlus,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { useOptInMedia } from '../hooks/useOptInMedia';
import type { ChatMessage, ServiceView } from '../types/rtc';
import {
  buildCanonicalShareUrl,
  extractInviteKeyFromInput,
  formatDurationClock,
  generateSessionCode,
  normalizeRoomCode,
} from '../utils/routing';
import { vzAudioEngine } from '../utils/audioSynth';
import { detachMediaElement, rtcMemoryCollector } from '../utils/memoryManager';
import { AccessGate, type AccessGrantedPayload } from './AccessGate';

interface VzTalkViewProps {
  initialCallCode?: string;
  onNavigate?: (view: ServiceView) => void;
}

export function VzTalkView({ initialCallCode, onNavigate }: VzTalkViewProps) {
  const { user, isAuthenticated, isLoading: authLoading, login, signup } = useAuth0Vz();
  const media = useOptInMedia();

  const [callCodeInput, setCallCodeInput] = useState(
    initialCallCode ? normalizeRoomCode(initialCallCode) : generateSessionCode('vz')
  );
  const [pendingGateSlug, setPendingGateSlug] = useState<string | null>(
    initialCallCode ? normalizeRoomCode(initialCallCode) : null
  );
  const [pendingAccessKey, setPendingAccessKey] = useState<string | undefined>(() =>
    initialCallCode ? extractInviteKeyFromInput(initialCallCode) : undefined
  );
  const [activeCallCode, setActiveCallCode] = useState<string | null>(null);
  const [activeCallTitle, setActiveCallTitle] = useState('Panggilan 1:1 VZ Talk');
  const [peerName, setPeerName] = useState<string | null>(null);
  const [connectionLabel, setConnectionLabel] = useState('Menunggu lawan bicara bergabung...');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);

  const [screenSharing, setScreenSharing] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const clientIdRef = useRef(`talk-${Math.random().toString(36).slice(2, 9)}`);

  // Duration timer while call is active
  useEffect(() => {
    if (!activeCallCode) return;
    setElapsedSec(0);
    const id = window.setInterval(() => setElapsedSec((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [activeCallCode]);

  const cleanupCall = useCallback(() => {
    wsRef.current?.close();
    wsRef.current = null;
    rtcMemoryCollector.releasePeerConnection(pcRef.current);
    pcRef.current = null;
    rtcMemoryCollector.releaseMediaStream(screenStreamRef.current);
    screenStreamRef.current = null;
    detachMediaElement(remoteVideoRef.current);
    setScreenSharing(false);
    setPeerName(null);
    media.stopAllDevices();
    vzAudioEngine.releaseIdleAudioContext();
  }, [media]);

  useEffect(() => {
    return () => {
      cleanupCall();
    };
  }, [cleanupCall]);

  // Attach any newly enabled opt-in tracks to active RTCPeerConnection
  const syncTracksToPeer = useCallback(async () => {
    const pc = pcRef.current;
    const stream = media.streamRef.current;
    if (!pc || !stream) return;

    const existingTrackIds = new Set(
      pc
        .getSenders()
        .map((s) => s.track?.id)
        .filter(Boolean)
    );

    let added = false;
    stream.getTracks().forEach((track) => {
      if (!existingTrackIds.has(track.id)) {
        pc.addTrack(track, stream);
        added = true;
      }
    });

    if (added && wsRef.current?.readyState === WebSocket.OPEN) {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        wsRef.current.send(JSON.stringify({ type: 'offer', sdp: offer }));
      } catch {
        // ignore renegotiation race
      }
    }
  }, [media.streamRef]);

  const startCallSession = useCallback(
    async (slug: string, title?: string) => {
      if (!user) return;
      cleanupCall();
      const code = normalizeRoomCode(slug) || generateSessionCode('vz');
      setActiveCallCode(code);
      setActiveCallTitle(title || `Panggilan ${code}`);
      setPendingGateSlug(null);
      setConnectionLabel('Menghubungkan sesi aman...');
      setChatMessages([]);
      vzAudioEngine.playChime('join');

      let iceServers: RTCIceServer[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];
      try {
        const res = await fetch('/api/rtc/turn-credentials', { method: 'POST' });
        if (res.ok) {
          const data = (await res.json()) as { iceServers?: RTCIceServer[] };
          if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
            iceServers = data.iceServers;
          }
        }
      } catch {
        // fallback STUN
      }

      const pc = rtcMemoryCollector.registerPeerConnection(new RTCPeerConnection({ iceServers }));
      pcRef.current = pc;

      pc.ontrack = (ev) => {
        if (remoteVideoRef.current && ev.streams[0]) {
          remoteVideoRef.current.srcObject = ev.streams[0];
        }
      };

      pc.onicecandidate = (ev) => {
        if (ev.candidate && wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'ice-candidate', candidate: ev.candidate }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          setConnectionLabel('Terhubung langsung · Kualitas jernih');
        } else if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
          setConnectionLabel('Menyambungkan ulang...');
        }
      };

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/talk/${encodeURIComponent(code)}?clientId=${encodeURIComponent(clientIdRef.current)}&name=${encodeURIComponent(user.name)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnectionLabel('Menunggu lawan bicara bergabung...');
      };

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(event.data as string) as Record<string, unknown>;
          if (msg.type === 'init') {
            const peers = (msg.peers as Array<{ clientId: string; name: string }>) || [];
            const other = peers.find((p) => p.clientId !== clientIdRef.current);
            if (other) {
              setPeerName(other.name);
              setConnectionLabel(`Tersambung dengan ${other.name}`);
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              ws.send(JSON.stringify({ type: 'offer', sdp: offer, targetId: other.clientId }));
            }
          } else if (msg.type === 'peer-joined') {
            setPeerName(String(msg.name || 'Lawan Bicara'));
            setConnectionLabel(`Tersambung dengan ${String(msg.name || 'Lawan Bicara')}`);
            vzAudioEngine.playChime('join');
          } else if (msg.type === 'peer-left') {
            setPeerName(null);
            setConnectionLabel('Lawan bicara meninggalkan panggilan.');
            detachMediaElement(remoteVideoRef.current);
          } else if (msg.type === 'offer' && msg.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            ws.send(JSON.stringify({ type: 'answer', sdp: answer, targetId: msg.fromId }));
          } else if (msg.type === 'answer' && msg.sdp) {
            await pc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit));
          } else if (msg.type === 'ice-candidate' && msg.candidate) {
            await pc.addIceCandidate(new RTCIceCandidate(msg.candidate as RTCIceCandidateInit));
          } else if (msg.type === 'chat') {
            const incoming: ChatMessage = {
              id: String(msg.id || Date.now()),
              senderId: String(msg.senderId || ''),
              senderName: String(msg.senderName || 'Peserta'),
              text: String(msg.text || ''),
              timestamp: String(msg.timestamp || ''),
            };
            setChatMessages((prev) =>
              prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
            );
          }
        } catch {
          // ignore malformed signaling frames
        }
      };
    },
    [cleanupCall, user]
  );

  const handleToggleMic = async () => {
    await media.toggleMicrophone();
    await syncTracksToPeer();
  };

  const handleToggleCam = async () => {
    await media.toggleCamera();
    await syncTracksToPeer();
  };

  const handleToggleScreen = async () => {
    if (screenSharing) {
      rtcMemoryCollector.releaseMediaStream(screenStreamRef.current);
      screenStreamRef.current = null;
      setScreenSharing(false);
      return;
    }
    if (!navigator.mediaDevices?.getDisplayMedia) return;
    try {
      const display = rtcMemoryCollector.registerMediaStream(
        await navigator.mediaDevices.getDisplayMedia({ video: true })
      );
      screenStreamRef.current = display;
      setScreenSharing(true);
      const track = display.getVideoTracks()[0];
      if (track && pcRef.current) {
        pcRef.current.addTrack(track, display);
      }
      track?.addEventListener('ended', () => {
        rtcMemoryCollector.releaseMediaStream(screenStreamRef.current);
        setScreenSharing(false);
        screenStreamRef.current = null;
      });
    } catch {
      // user cancelled picker
    }
  };

  const handleCopyInvite = (code: string) => {
    const url = buildCanonicalShareUrl('talk', code);
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopiedLink(true);
    window.setTimeout(() => setCopiedLink(false), 2000);
  };

  const handleSendChat = (e: FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'chat', text }));
    } else if (user) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: `local-${Date.now()}`,
          senderId: clientIdRef.current,
          senderName: user.name,
          text,
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    }
    setChatInput('');
  };

  const handleEndCall = () => {
    vzAudioEngine.playChime('leave');
    cleanupCall();
    setActiveCallCode(null);
  };

  // Duo-Style Mandatory Auth0 SSO Wall for BOTH caller and callee
  if (!authLoading && (!isAuthenticated || !user)) {
    return (
      <div className="max-w-[920px] mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 sm:p-10 space-y-6">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <p className="font-mono text-xs text-blue-600 dark:text-blue-400">talk.vz.gay</p>
              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                VZ Talk — Panggilan 1:1 Privat
              </h1>
            </div>
          </div>

          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            Demi kenyamanan dan keamanan panggilan personal, <strong className="text-slate-900 dark:text-white">VZ Talk</strong>{' '}
            mewajibkan penelpon dan penerima sama-sama masuk menggunakan akun{' '}
            <span className="font-medium text-slate-900 dark:text-white">vz.gay (Auth0 SSO)</span>. Kamera dan
            mikrofon tetap nonaktif sampai Anda menyalakannya secara manual.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void login()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Masuk dengan Akun vz.gay</span>
            </button>
            <button
              type="button"
              onClick={() => void signup()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium transition-colors cursor-pointer"
            >
              <UserPlus className="w-4 h-4" />
              <span>Daftar Akun</span>
            </button>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('room')}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <span>Butuh rapat bersama tamu? Gunakan VZ Room</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // If user opened a managed Talk slug directly, verify through AccessGate first (handles Allowlist/Inactive/Expiry/Keys)
  if (pendingGateSlug && !activeCallCode) {
    return (
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-6">
        <AccessGate
          service="talk"
          slug={pendingGateSlug}
          initialAccessKey={pendingAccessKey}
          onBack={() => {
            setPendingGateSlug(null);
            setPendingAccessKey(undefined);
          }}
          onAccessGranted={(payload: AccessGrantedPayload) => {
            void startCallSession(payload.descriptor.slug, payload.descriptor.title);
          }}
        />
      </div>
    );
  }

  // Pre-call Lobby (Authenticated User, Zero Auto Media Prompt)
  if (!activeCallCode) {
    const cleanCode = normalizeRoomCode(callCodeInput) || generateSessionCode('vz');
    const canonicalInvite = buildCanonicalShareUrl('talk', cleanCode);

    return (
      <div className="max-w-[960px] mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-8">
        <div className="space-y-2">
          <p className="font-mono text-xs text-blue-600 dark:text-blue-400">talk.vz.gay</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            Mulai Panggilan 1:1 Privat
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-xl">
            Bagikan tautan panggilan kepada rekan yang memiliki akun vz.gay. Mikrofon dan kamera dimulai dalam keadaan
            nonaktif hingga Anda menyalakannya di dalam panggilan.
          </p>
        </div>

        <div className="grid md:grid-cols-12 gap-6 items-start">
          <div className="md:col-span-7 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-5">
            <div className="space-y-1.5">
              <label
                htmlFor="vz-talk-code"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Kode Sesi Acak (8 Karakter Case-Sensitive) atau Slug Kustom
              </label>
              <div className="flex gap-2">
                <input
                  id="vz-talk-code"
                  type="text"
                  value={callCodeInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setCallCodeInput(val);
                    const k = extractInviteKeyFromInput(val);
                    if (k) setPendingAccessKey(k);
                  }}
                  className="flex-1 px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setCallCodeInput(generateSessionCode('vz'))}
                  className="px-3 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer"
                >
                  Acak 8 Karakter
                </button>
              </div>
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {canonicalInvite}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed pt-1">
                Kode bawaan menggunakan <strong>8 karakter alfanumerik case-sensitive (A-Z, a-z, 0-9)</strong> yang jauh
                lebih aman terhadap penebakan tautan daripada slug kustom, kecuali slug kustom tidak bersifat umum.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void startCallSession(cleanCode)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                <Phone className="w-4 h-4" />
                <span>Mulai Panggilan</span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyInvite(cleanCode)}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
              >
                {copiedLink ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
                <span>{copiedLink ? 'Tautan Tersalin' : 'Salin Tautan'}</span>
              </button>
            </div>
          </div>

          <div className="md:col-span-5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4">
            <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
              Status Perangkat (Opt-In)
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Perangkat kamera dan mikrofon Anda saat ini <strong>nonaktif</strong>. Anda dapat menguji atau
              menyalakannya kapan saja saat panggilan sudah dimulai.
            </p>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('dashboard')}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>Buat Tautan Allowlist di Dashboard</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Active 1:1 Call Stage
  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-6 space-y-4">
      {/* Top Call Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
              {activeCallTitle}
            </h1>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatDurationClock(elapsedSec)}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">{connectionLabel}</p>
        </div>

        <button
          type="button"
          onClick={() => handleCopyInvite(activeCallCode)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
        >
          {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
          <span>{copiedLink ? 'Tautan Tersalin' : `talk.vz.gay/c/${activeCallCode}`}</span>
        </button>
      </div>

      {media.notice && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{media.notice}</span>
        </div>
      )}

      {/* Video Stage + Optional Chat Drawer */}
      <div className="grid lg:grid-cols-12 gap-4">
        <div className={`${chatOpen ? 'lg:col-span-8' : 'lg:col-span-12'} grid sm:grid-cols-2 gap-4`}>
          {/* Local Tile */}
          <div className="relative aspect-video rounded-2xl border border-slate-200 dark:border-[#232732] bg-slate-900 overflow-hidden flex items-center justify-center">
            <video
              ref={media.attachVideoElement}
              autoPlay
              muted
              playsInline
              className={`w-full h-full object-cover ${media.hasLiveVideoTrack ? 'block' : 'hidden'}`}
            />
            {!media.hasLiveVideoTrack && (
              <div className="text-center space-y-2 p-4">
                <div className="w-16 h-16 mx-auto rounded-2xl bg-blue-600 text-white font-display text-xl font-bold flex items-center justify-center">
                  {user?.avatarInitials || 'VZ'}
                </div>
                <p className="text-sm font-medium text-white">{user?.name} (Anda)</p>
                <p className="text-xs text-slate-400">
                  {media.camOn ? 'Kamera aktif' : 'Kamera nonaktif'} · {media.micOn ? 'Mikrofon aktif' : 'Mikrofon nonaktif'}
                </p>
              </div>
            )}
            <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-black/65 text-xs text-white font-medium">
              {user?.name} (Anda)
            </span>
          </div>

          {/* Remote Tile */}
          <div className="relative aspect-video rounded-2xl border border-slate-200 dark:border-[#232732] bg-slate-950 overflow-hidden flex items-center justify-center">
            <video ref={remoteVideoRef} autoPlay playsInline className="w-full h-full object-cover" />
            {!peerName && (
              <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-6 space-y-2">
                <div className="w-14 h-14 rounded-2xl border border-slate-800 bg-slate-900 text-slate-400 flex items-center justify-center">
                  <Phone className="w-6 h-6" />
                </div>
                <p className="text-sm font-medium text-white">Menunggu lawan bicara</p>
                <p className="text-xs text-slate-400 max-w-xs">
                  Salin tautan di atas dan kirimkan kepada rekan Anda untuk tersambung langsung.
                </p>
              </div>
            )}
            {peerName && (
              <span className="absolute bottom-3 left-3 px-2.5 py-1 rounded-md bg-black/65 text-xs text-white font-medium">
                {peerName}
              </span>
            )}
          </div>
        </div>

        {chatOpen && (
          <aside className="lg:col-span-4 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] flex flex-col h-[360px] lg:h-auto">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-white">Obrolan Panggilan</h2>
              <button
                type="button"
                onClick={() => setChatOpen(false)}
                aria-label="Tutup obrolan"
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {chatMessages.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">Belum ada pesan pada sesi ini.</p>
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
                placeholder="Tulis pesan..."
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-xs text-slate-900 dark:text-white"
              />
              <button
                type="submit"
                aria-label="Kirim pesan"
                className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white cursor-pointer"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </aside>
        )}
      </div>

      {/* Explicit Opt-In Controls Bar */}
      <div className="flex flex-wrap items-center justify-center gap-2.5 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-3">
        <button
          type="button"
          onClick={() => void handleToggleMic()}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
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
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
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
          onClick={() => void handleToggleScreen()}
          className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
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
          onClick={() => setChatOpen((o) => !o)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-xs font-medium border border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
        >
          <MessageSquare className="w-4 h-4" />
          <span>Obrolan</span>
        </button>

        <button
          type="button"
          onClick={handleEndCall}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium transition-colors cursor-pointer"
        >
          <PhoneOff className="w-4 h-4" />
          <span>Akhiri Panggilan</span>
        </button>
      </div>
    </div>
  );
}
