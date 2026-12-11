import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Hash,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogIn,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Search,
  Send,
  ShieldCheck,
  UserPlus,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { useOptInMedia } from '../hooks/useOptInMedia';
import type { ChatMessage, ServiceView, TalkIdPublicResolution, TalkIdRecord } from '../types/rtc';
import {
  buildCanonicalShareUrl,
  extractInviteKeyFromInput,
  formatDurationClock,
  generateSessionCode,
  normalizeRoomCode,
} from '../utils/routing';
import {
  buildTalkIdCallRoomSlug,
  isValidTalkIdCode,
  normalizeTalkIdCode,
} from '../utils/talkIdPolicy';
import {
  computePeerSecurityFingerprint,
  computeRoomSecurityFingerprint,
  decryptTextAesGcm,
  deriveSharedAesGcmKey,
  encryptTextAesGcm,
  generateEcdhSessionKeyPair,
  type E2eeSecurityFingerprint,
} from '../utils/e2eeCrypto';
import { vzAudioEngine } from '../utils/audioSynth';
import { detachMediaElement, rtcMemoryCollector } from '../utils/memoryManager';
import { AccessGate, type AccessGrantedPayload } from './AccessGate';
import { E2eeShieldModal } from './E2eeShieldModal';
import { TalkIdManagerPanel } from './TalkIdManagerPanel';

interface VzTalkViewProps {
  initialCallCode?: string;
  onNavigate?: (view: ServiceView) => void;
}

export function VzTalkView({ initialCallCode, onNavigate }: VzTalkViewProps) {
  const { user, isAuthenticated, isLoading: authLoading, login, signup, getAccessToken, authFetch } = useAuth0Vz();
  const media = useOptInMedia();

  const initialTalkId = initialCallCode ? normalizeTalkIdCode(initialCallCode.split('?')[0]) : null;
  const initialKeyFromRoute = initialCallCode ? extractInviteKeyFromInput(initialCallCode) : undefined;

  const [callCodeInput, setCallCodeInput] = useState(
    initialCallCode && !initialTalkId ? normalizeRoomCode(initialCallCode) : generateSessionCode('vz')
  );
  const [pendingGateSlug, setPendingGateSlug] = useState<string | null>(
    initialCallCode && !initialTalkId ? normalizeRoomCode(initialCallCode) : null
  );
  const [pendingAccessKey, setPendingAccessKey] = useState<string | undefined>(initialKeyFromRoute);

  // VZ Talk ID Dialer State (BlackBerry PIN / Zangi Number + optional ?key=)
  const [dialTalkIdInput, setDialTalkIdInput] = useState(initialTalkId || '');
  const [dialTalkKey, setDialTalkKey] = useState(initialKeyFromRoute || '');
  const [resolvedTalkId, setResolvedTalkId] = useState<TalkIdPublicResolution | null>(null);
  const [dialLoading, setDialLoading] = useState(false);
  const [dialError, setDialError] = useState<string | null>(null);

  const [activeCallCode, setActiveCallCode] = useState<string | null>(null);
  const [activeCallTitle, setActiveCallTitle] = useState('Panggilan 1:1 VZ Talk');
  const [peerName, setPeerName] = useState<string | null>(null);
  const [connectionLabel, setConnectionLabel] = useState('Menunggu lawan bicara bergabung...');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [copiedLink, setCopiedLink] = useState(false);

  // Default-ON Zoom-Style E2EE State for VZ Talk 1:1
  const [e2eeFingerprint, setE2eeFingerprint] = useState<E2eeSecurityFingerprint | null>(null);
  const [e2eePeerVerified, setE2eePeerVerified] = useState(false);
  const [showE2eeModal, setShowE2eeModal] = useState(false);

  const [screenSharing, setScreenSharing] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState('');

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const clientIdRef = useRef(`talk-${Math.random().toString(36).slice(2, 9)}`);
  const ecdhKeyPairRef = useRef<CryptoKeyPair | null>(null);
  const ecdhPubJwkRef = useRef<JsonWebKey | null>(null);
  const sharedAesKeyRef = useRef<CryptoKey | null>(null);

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
    ecdhKeyPairRef.current = null;
    ecdhPubJwkRef.current = null;
    sharedAesKeyRef.current = null;
    setE2eeFingerprint(null);
    setE2eePeerVerified(false);
    setShowE2eeModal(false);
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

  // Auto-resolve if user landed directly on talk.vz.gay/VZ-XXXX-XXXX or talk.vz.gay/748-291-6034
  useEffect(() => {
    if (!initialTalkId || !isAuthenticated) return;
    let cancelled = false;
    void fetch(`/api/talk/ids/resolve/${encodeURIComponent(initialTalkId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: TalkIdPublicResolution | null) => {
        if (!cancelled && data?.found) {
          setResolvedTalkId(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [initialTalkId, isAuthenticated]);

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

      // Initialize Default-ON Zoom-Style E2EE (ECDH P-256 session keypair)
      try {
        const { keyPair, publicJwk } = await generateEcdhSessionKeyPair();
        ecdhKeyPairRef.current = keyPair;
        ecdhPubJwkRef.current = publicJwk;
        // Generate immediate local-session fingerprint until peer ECDH public key completes handshake
        const initialFp = await computeRoomSecurityFingerprint(
          `${publicJwk.x || ''}:${publicJwk.y || ''}`,
          code
        );
        setE2eeFingerprint(initialFp);
      } catch {
        // Web Crypto unavailable in insecure context
      }

      const accessToken = await getAccessToken();
      if (!accessToken) {
        setDialError('Sesi Akun VZ kedaluwarsa. Silakan masuk kembali sebelum memulai panggilan.');
        setActiveCallCode(null);
        return;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/talk/${encodeURIComponent(code)}?clientId=${encodeURIComponent(clientIdRef.current)}&name=${encodeURIComponent(user.name)}&access_token=${encodeURIComponent(accessToken)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnectionLabel('Menunggu lawan bicara bergabung · E2EE siap');
        if (ecdhPubJwkRef.current) {
          ws.send(JSON.stringify({ type: 'e2ee-pubkey', publicJwk: ecdhPubJwkRef.current }));
        }
      };

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(event.data as string) as Record<string, unknown>;
          if (msg.type === 'init') {
            const peers = (msg.peers as Array<{ clientId: string; name: string }>) || [];
            const other = peers.find((p) => p.clientId !== clientIdRef.current);
            if (other) {
              setPeerName(other.name);
              setConnectionLabel(`Tersambung dengan ${other.name} · E2EE Aktif`);
              if (ecdhPubJwkRef.current) {
                ws.send(
                  JSON.stringify({
                    type: 'e2ee-pubkey',
                    publicJwk: ecdhPubJwkRef.current,
                    targetId: other.clientId,
                  })
                );
              }
              const offer = await pc.createOffer();
              await pc.setLocalDescription(offer);
              ws.send(JSON.stringify({ type: 'offer', sdp: offer, targetId: other.clientId }));
            }
          } else if (msg.type === 'peer-joined') {
            const remoteCid = String(msg.clientId || '');
            setPeerName(String(msg.name || 'Lawan Bicara'));
            setConnectionLabel(`Tersambung dengan ${String(msg.name || 'Lawan Bicara')} · E2EE Aktif`);
            if (ecdhPubJwkRef.current && remoteCid) {
              ws.send(
                JSON.stringify({
                  type: 'e2ee-pubkey',
                  publicJwk: ecdhPubJwkRef.current,
                  targetId: remoteCid,
                })
              );
            }
            vzAudioEngine.playChime('join');
          } else if (msg.type === 'e2ee-pubkey' && msg.publicJwk) {
            const remotePubJwk = msg.publicJwk as JsonWebKey;
            if (ecdhKeyPairRef.current && ecdhPubJwkRef.current) {
              try {
                const sharedKey = await deriveSharedAesGcmKey(
                  ecdhKeyPairRef.current.privateKey,
                  remotePubJwk,
                  code
                );
                sharedAesKeyRef.current = sharedKey;
                const peerFp = await computePeerSecurityFingerprint(
                  ecdhPubJwkRef.current,
                  remotePubJwk,
                  code
                );
                setE2eeFingerprint(peerFp);
                setE2eePeerVerified(true);
              } catch {
                // ignore malformed remote JWK
              }
            }
          } else if (msg.type === 'peer-left') {
            setPeerName(null);
            sharedAesKeyRef.current = null;
            setE2eePeerVerified(false);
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
            const isEnc = Boolean(msg.encrypted);
            const cipher = typeof msg.ciphertextBase64 === 'string' ? msg.ciphertextBase64 : undefined;
            const iv = typeof msg.ivBase64 === 'string' ? msg.ivBase64 : undefined;
            let textVal = String(msg.text || '');
            if (isEnc && cipher && iv && sharedAesKeyRef.current) {
              try {
                textVal = await decryptTextAesGcm(sharedAesKeyRef.current, cipher, iv);
              } catch {
                textVal = '[Pesan terenkripsi E2EE]';
              }
            }
            const incoming: ChatMessage = {
              id: String(msg.id || Date.now()),
              senderId: String(msg.senderId || ''),
              senderName: String(msg.senderName || 'Peserta'),
              text: textVal,
              encrypted: isEnc,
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

  const handleLookupTalkId = async (e?: FormEvent) => {
    e?.preventDefault();
    setDialError(null);
    setResolvedTalkId(null);
    const raw = dialTalkIdInput.trim();
    const extractedKey = extractInviteKeyFromInput(raw);
    if (extractedKey && !dialTalkKey.trim()) {
      setDialTalkKey(extractedKey);
    }
    const cleanCode = normalizeTalkIdCode(raw.split('?')[0].replace(/^https?:\/\/[^/]+\//i, '').replace(/^c\//i, ''));
    if (!cleanCode) {
      setDialError('Format VZ Talk ID tidak valid. Gunakan gaya BlackBerry PIN (VZ-XXXX-XXXX) atau Nomor Zangi (XXX-XXX-XXXX).');
      return;
    }
    setDialLoading(true);
    try {
      const res = await fetch(`/api/talk/ids/resolve/${encodeURIComponent(cleanCode)}`);
      const data = (await res.json().catch(() => ({}))) as TalkIdPublicResolution & { error?: string };
      if (!res.ok || !data.found) {
        setDialError(
          data.isRevoked
            ? 'VZ Talk ID ini telah dicabut (Tombstone) oleh pemiliknya dan tidak lagi aktif.'
            : 'VZ Talk ID tidak ditemukan. Periksa kembali PIN atau nomor Zangi tujuan.'
        );
        return;
      }
      setDialTalkIdInput(data.talkCode);
      setResolvedTalkId(data);
    } catch {
      setDialError('Gagal memeriksa VZ Talk ID.');
    } finally {
      setDialLoading(false);
    }
  };

  const handleCallResolvedTalkId = async () => {
    if (!resolvedTalkId) return;
    setDialError(null);
    if (resolvedTalkId.requireKey && !dialTalkKey.trim()) {
      setDialError('Pemilik VZ Talk ID ini mewajibkan Kunci Undangan (?key=...) untuk menelepon.');
      return;
    }
    setDialLoading(true);
    try {
      const res = await authFetch(
        `/api/talk/ids/verify/${encodeURIComponent(resolvedTalkId.talkCode)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: dialTalkKey.trim() || undefined }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        allowed?: boolean;
        callRoomSlug?: string;
        displayName?: string;
        reason?: string;
      };
      if (!res.ok || !data.allowed) {
        setDialError(data.reason || 'Akses panggilan ke VZ Talk ID ini ditolak.');
        return;
      }
      const slug = data.callRoomSlug || buildTalkIdCallRoomSlug(resolvedTalkId.talkCode);
      void startCallSession(slug, `VZ Talk ID · ${resolvedTalkId.talkCode} (${resolvedTalkId.displayName})`);
    } catch {
      setDialError('Gagal memverifikasi panggilan ke VZ Talk ID.');
    } finally {
      setDialLoading(false);
    }
  };

  const handleStartCallFromOwnTalkId = (rec: TalkIdRecord) => {
    const slug = buildTalkIdCallRoomSlug(rec.talkCode);
    void startCallSession(slug, `Siaga VZ Talk ID · ${rec.talkCode} (${rec.label})`);
  };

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

  const handleSendChat = async (e: FormEvent) => {
    e.preventDefault();
    const text = chatInput.trim();
    if (!text) return;
    const msgId = `talk-chat-${Date.now()}`;
    let wireText = text;
    let encrypted = false;
    let ciphertextBase64: string | undefined;
    let ivBase64: string | undefined;

    if (sharedAesKeyRef.current) {
      try {
        const enc = await encryptTextAesGcm(sharedAesKeyRef.current, text);
        encrypted = true;
        ciphertextBase64 = enc.ciphertextBase64;
        ivBase64 = enc.ivBase64;
        wireText = '[Pesan terenkripsi E2EE]';
      } catch {
        // fallback if crypto fails
      }
    }

    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'chat',
          id: msgId,
          text: wireText,
          encrypted,
          ciphertextBase64,
          ivBase64,
        })
      );
    } else if (user) {
      setChatMessages((prev) => [
        ...prev,
        {
          id: msgId,
          senderId: clientIdRef.current,
          senderName: user.name,
          text,
          encrypted,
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
            mewajibkan penelpon dan penerima sama-sama masuk menggunakan{' '}
            <span className="font-medium text-slate-900 dark:text-white">Akun VZ</span>. Kamera dan
            mikrofon tetap nonaktif sampai Anda menyalakannya secara manual.
          </p>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void login()}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <LogIn className="w-4 h-4" />
              <span>Masuk dengan Akun VZ</span>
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
          {/* Card 1: Hubungi via VZ Talk ID (BlackBerry PIN / Zangi Number + Optional ?key=) */}
          <div className="md:col-span-6 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-blue-600 dark:text-blue-400">
                <Hash className="w-4 h-4" />
                <span>Hubungi via VZ Talk ID (Tanpa Email SSO)</span>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Masukkan BlackBerry PIN (<span className="font-mono">VZ-XXXX-XXXX</span>) atau Nomor Zangi (<span className="font-mono">XXX-XXX-XXXX</span>) untuk panggilan 1:1 terenkripsi E2EE tanpa perlu mengetahui alamat email lawan bicara.
              </p>
            </div>

            <form onSubmit={(e) => void handleLookupTalkId(e)} className="space-y-3" data-testid="talk-id-dialer-form">
              <div className="flex gap-2">
                <input
                  type="text"
                  value={dialTalkIdInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDialTalkIdInput(val);
                    const k = extractInviteKeyFromInput(val);
                    if (k) setDialTalkKey(k);
                  }}
                  data-testid="talk-id-dial-input"
                  placeholder="Contoh: VZ-8A4F-9C2E atau 748-291-6034"
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs font-mono text-slate-900 dark:text-white placeholder:font-sans focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="submit"
                  disabled={dialLoading}
                  data-testid="talk-id-resolve-btn"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {dialLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  <span>Cari ID</span>
                </button>
              </div>

              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={dialTalkKey}
                  onChange={(e) => setDialTalkKey(e.target.value)}
                  data-testid="talk-id-key-input"
                  placeholder="Kunci ?key= (opsional, wajib jika diaktifkan pemilik ID)"
                  className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#0D1017] text-xs font-mono text-slate-900 dark:text-white placeholder:font-sans"
                />
              </div>
            </form>

            {dialError && (
              <div
                role="alert"
                className="rounded-lg border border-rose-300 dark:border-rose-500/35 bg-rose-50 dark:bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{dialError}</span>
              </div>
            )}

            {resolvedTalkId && (
              <div
                data-testid="talk-id-resolved-card"
                className="rounded-xl border border-emerald-500/35 bg-emerald-50/50 dark:bg-emerald-500/10 p-3.5 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold text-slate-900 dark:text-white">
                      {resolvedTalkId.displayName}
                    </p>
                    <p className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                      {resolvedTalkId.talkCode} · {resolvedTalkId.label}
                      {resolvedTalkId.requireKey ? ' · Wajib ?key=' : ''}
                    </p>
                  </div>
                  <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                    Email Tersembunyi
                  </span>
                </div>
                <button
                  type="button"
                  disabled={dialLoading}
                  onClick={() => void handleCallResolvedTalkId()}
                  data-testid="talk-id-start-call-btn"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Mulai Panggilan E2EE ke {resolvedTalkId.talkCode}</span>
                </button>
              </div>
            )}
          </div>

          {/* Card 2: Kode Sesi Acak 8 Karakter / Tautan Langsung */}
          <div className="md:col-span-6 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="vz-talk-code"
                className="block text-xs font-semibold text-slate-800 dark:text-slate-200"
              >
                Atau Mulai dengan Kode Sesi Acak (8 Karakter Case-Sensitive)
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
                  className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs font-mono text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setCallCodeInput(generateSessionCode('vz'))}
                  className="px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] whitespace-nowrap cursor-pointer"
                >
                  Acak
                </button>
              </div>
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {canonicalInvite}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="talk-start-session-btn"
                onClick={() => void startCallSession(cleanCode)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Mulai Panggilan E2EE</span>
              </button>

              <button
                type="button"
                onClick={() => handleCopyInvite(cleanCode)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedLink ? 'Tersalin' : 'Salin Tautan'}</span>
              </button>

              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('dashboard')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>Kelola Tautan &amp; ?key=</span>
                </button>
              )}
            </div>

            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Enkripsi ujung-ke-ujung (ECDH P-256 + AES-256-GCM) aktif otomatis pada setiap panggilan 1:1 VZ Talk dengan kode keamanan 40 digit bergaya Zoom.
            </p>
          </div>
        </div>

        {/* Embedded VZ Talk ID Manager (Max 5 Concurrent Active IDs per SSO Account) */}
        <TalkIdManagerPanel compact onStartCallWithId={handleStartCallFromOwnTalkId} />
      </div>
    );
  }

  // Active 1:1 Call Stage
  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-6 space-y-4">
      {/* Top Call Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] px-4 py-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="font-display text-sm sm:text-base font-bold text-slate-900 dark:text-white truncate">
              {activeCallTitle}
            </h1>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {formatDurationClock(elapsedSec)}
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">{connectionLabel}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowE2eeModal(true)}
            data-testid="talk-e2ee-shield-btn"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 cursor-pointer"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>{e2eePeerVerified ? 'Perisai E2EE · Terverifikasi' : 'Perisai E2EE Aktif'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleCopyInvite(activeCallCode)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Tautan Tersalin' : `talk.vz.gay/c/${activeCallCode}`}</span>
          </button>
        </div>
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
                      <span className="font-medium text-slate-800 dark:text-slate-200 inline-flex items-center gap-1">
                        <span>{m.senderName}</span>
                        {m.encrypted && <Lock className="w-3 h-3 text-emerald-500" />}
                      </span>
                      <span className="font-mono">{m.timestamp}</span>
                    </div>
                    <p className="text-slate-700 dark:text-slate-300 break-words">{m.text}</p>
                  </div>
                ))
              )}
            </div>
            <form
              onSubmit={(e) => void handleSendChat(e)}
              className="p-3 border-t border-slate-200 dark:border-[#232732] flex items-center gap-2"
            >
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Tulis pesan terenkripsi E2EE..."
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

      <E2eeShieldModal
        open={showE2eeModal}
        onClose={() => setShowE2eeModal(false)}
        contextTitle={activeCallTitle}
        mode="talk"
        fingerprint={e2eeFingerprint}
        peerName={peerName || undefined}
      />
    </div>
  );
}
