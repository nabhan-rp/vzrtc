import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  Eye,
  EyeOff,
  Globe,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogIn,
  Radio,
  ShieldCheck,
  User,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import type { LinkPublicDescriptor, ServiceType, TalkIdRecord } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { buildCanonicalShareUrl } from '../utils/routing';

export interface AccessGrantedPayload {
  displayName: string;
  isGuest: boolean;
  isHost: boolean;
  descriptor: LinkPublicDescriptor;
  mediaGrant?: string;
  talkIdBadge?: string;
}

interface AccessGateProps {
  service: ServiceType;
  slug: string;
  initialAccessKey?: string;
  onDescriptorLoaded?: (descriptor: LinkPublicDescriptor) => void;
  onAccessGranted: (payload: AccessGrantedPayload) => void;
  onBack?: () => void;
}

function readUrlAccessKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    const params = new URLSearchParams(window.location.search);
    return (params.get('key') || params.get('token') || '').trim();
  } catch {
    return '';
  }
}

export function AccessGate({
  service,
  slug,
  initialAccessKey,
  onDescriptorLoaded,
  onAccessGranted,
  onBack,
}: AccessGateProps) {
  const { user, isAuthenticated, isLoading: authLoading, login, signup, authFetch } = useAuth0Vz();

  const [descriptor, setDescriptor] = useState<LinkPublicDescriptor | null>(null);
  const [notFound404, setNotFound404] = useState(false);
  const [loadingDesc, setLoadingDesc] = useState(true);
  const [guestNickname, setGuestNickname] = useState('');
  const [pin, setPin] = useState('');
  const [accessKey, setAccessKey] = useState(() => (initialAccessKey || readUrlAccessKey()).trim());
  const [showPin, setShowPin] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Real-time Waiting Room & Recording Transparency State
  const [waitingState, setWaitingState] = useState<'none' | 'waiting' | 'denied'>('none');
  const [waitingName, setWaitingName] = useState('');
  const [liveRecordingActive, setLiveRecordingActive] = useState(false);
  const [myActiveTalkIds, setMyActiveTalkIds] = useState<TalkIdRecord[]>([]);
  const [selectedTalkIdBadge, setSelectedTalkIdBadge] = useState<string>('');
  const waitingWsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    if (!isAuthenticated || service !== 'room') return;
    let cancelled = false;
    void authFetch('/api/talk/ids')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { activeIds?: TalkIdRecord[] } | null) => {
        if (!cancelled && Array.isArray(data?.activeIds)) {
          setMyActiveTalkIds(data.activeIds);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authFetch, isAuthenticated, service]);

  const onDescriptorLoadedRef = useRef(onDescriptorLoaded);
  onDescriptorLoadedRef.current = onDescriptorLoaded;

  useEffect(() => {
    const nextKey = (initialAccessKey || readUrlAccessKey()).trim();
    if (nextKey) {
      setAccessKey(nextKey);
    }
  }, [initialAccessKey, slug]);

  useEffect(() => {
    let cancelled = false;
    setLoadingDesc(true);
    setNotFound404(false);
    setDescriptor(null);
    setErrorMsg(null);
    setWaitingState('none');
    setLiveRecordingActive(false);

    fetch(`/api/links/resolve/${service}/${encodeURIComponent(slug)}`)
      .then(async (r) => {
        const body = (await r.json().catch(() => null)) as {
          found?: boolean;
          notFound?: boolean;
          descriptor?: LinkPublicDescriptor;
        } | null;
        return { status: r.status, ok: r.ok, body };
      })
      .then(({ status, body }) => {
        if (cancelled) return;
        if (status === 404 || body?.notFound || body?.descriptor?.isRevoked) {
          setNotFound404(true);
          setDescriptor(null);
        } else if (body?.descriptor) {
          setDescriptor(body.descriptor);
          setLiveRecordingActive(Boolean(body.descriptor.recordingEnabled));
          onDescriptorLoadedRef.current?.(body.descriptor);
        }
        setLoadingDesc(false);
      })
      .catch(() => {
        if (!cancelled) setLoadingDesc(false);
      });

    return () => {
      cancelled = true;
      waitingWsRef.current?.close();
      waitingWsRef.current = null;
    };
  }, [service, slug]);

  const enterWaitingRoomSocket = (
    name: string,
    desc: LinkPublicDescriptor,
    isGuest: boolean,
    talkIdBadge?: string
  ) => {
    waitingWsRef.current?.close();
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const clientId = `wait-${Math.random().toString(36).slice(2, 8)}`;
    const badgeParam = talkIdBadge ? `&talkIdBadge=${encodeURIComponent(talkIdBadge)}` : '';
    const wsUrl = `${protocol}//${window.location.host}/ws/${service}/${encodeURIComponent(slug)}?clientId=${encodeURIComponent(clientId)}&name=${encodeURIComponent(name)}&role=waiting${badgeParam}`;

    setWaitingName(name);
    setWaitingState('waiting');

    const ws = new WebSocket(wsUrl);
    waitingWsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as { type?: string; isRecording?: boolean };
        if (msg.type === 'waiting-admitted') {
          ws.close();
          waitingWsRef.current = null;
          setWaitingState('none');
          onAccessGranted({
            displayName: name,
            isGuest,
            isHost: false,
            descriptor: desc,
            talkIdBadge,
          });
        } else if (msg.type === 'waiting-denied') {
          ws.close();
          waitingWsRef.current = null;
          setWaitingState('denied');
        } else if (msg.type === 'recording-state') {
          setLiveRecordingActive(Boolean(msg.isRecording));
        }
      } catch {
        // ignore malformed frames
      }
    };
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!descriptor) return;
    setErrorMsg(null);

    const trimmedNick = guestNickname.trim();
    const trimmedKey = accessKey.trim();
    if (service === 'room' && !isAuthenticated && trimmedNick.length < 2) {
      setErrorMsg('Masukkan nama panggilan minimal 2 karakter untuk bergabung sebagai tamu.');
      return;
    }
    if (descriptor.requireKey && !trimmedKey) {
      setErrorMsg('Tautan ini mewajibkan Kunci Undangan (?key=) sekali-pakai atau kuota terbatas.');
      return;
    }
    if (descriptor.hasPin && !pin.trim() && !trimmedKey) {
      setErrorMsg('Masukkan kode PIN akses yang diberikan oleh penyelenggara.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await authFetch(`/api/links/verify/${service}/${encodeURIComponent(slug)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pin: pin.trim() || undefined,
          key: trimmedKey || undefined,
          guestNickname: trimmedNick || undefined,
        }),
      });
      const data = (await res.json()) as {
        notFound?: boolean;
        decision?: { status: string; allowed: boolean; reason: string };
        descriptor?: LinkPublicDescriptor;
        isHost?: boolean;
        mediaGrant?: string;
      };

      if (res.status === 404 || data.notFound || data.decision?.status === 'not_found') {
        setNotFound404(true);
        setDescriptor(null);
        return;
      }

      const activeDesc = data.descriptor || descriptor;
      const resolvedName = isAuthenticated && user ? user.name : trimmedNick || 'Tamu';
      const isHost = Boolean(data.isHost);
      const chosenBadge = selectedTalkIdBadge || undefined;

      if (data.decision?.allowed || (data.decision?.status === 'waiting_room' && isHost)) {
        onAccessGranted({
          displayName: resolvedName,
          isGuest: !isAuthenticated,
          isHost,
          descriptor: activeDesc,
          mediaGrant: data.mediaGrant,
          talkIdBadge: chosenBadge,
        });
        return;
      }

      if (data.decision?.status === 'waiting_room') {
        enterWaitingRoomSocket(resolvedName, activeDesc, !isAuthenticated, chosenBadge);
        return;
      }

      setErrorMsg(data.decision?.reason || 'Akses ditolak. Periksa kembali kredensial Anda.');
    } catch {
      setErrorMsg('Gagal memverifikasi tautan. Periksa koneksi internet Anda lalu coba lagi.');
    } finally {
      setSubmitting(false);
    }
  };

  const cancelWaiting = () => {
    waitingWsRef.current?.close();
    waitingWsRef.current = null;
    setWaitingState('none');
  };

  const canonicalUrl = buildCanonicalShareUrl(service, slug);

  if (loadingDesc || authLoading) {
    return (
      <div className="max-w-lg mx-auto my-12 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 text-center">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-3" />
        <p className="text-sm text-slate-600 dark:text-slate-400">Memeriksa kebijakan akses tautan...</p>
      </div>
    );
  }

  if (notFound404 || !descriptor || descriptor.isRevoked) {
    return (
      <div className="max-w-lg mx-auto my-12 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-[#191E2A] text-slate-500 dark:text-slate-400 font-mono text-sm font-bold flex items-center justify-center mx-auto">
          404
        </div>
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          Halaman atau Ruang Tidak Ditemukan
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Tautan atau ruang yang Anda tuju tidak tersedia. Pastikan alamat URL sudah benar atau hubungi penyelenggara
          untuk mendapatkan tautan aktif.
        </p>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-medium cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Beranda</span>
          </button>
        )}
      </div>
    );
  }

  // Disabled or Expired Link
  if (!descriptor.isActive || descriptor.isExpired) {
    return (
      <div className="max-w-lg mx-auto my-12 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 space-y-4">
        <div className="w-11 h-11 rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-center justify-center">
          <Lock className="w-5 h-5" />
        </div>
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          {descriptor.isExpired ? 'Tautan Sudah Kedaluwarsa' : 'Tautan Dinonaktifkan'}
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          {descriptor.isExpired
            ? 'Masa berlaku tautan undangan ini telah berakhir. Hubungi penyelenggara untuk mendapatkan tautan baru.'
            : 'Pemilik tautan telah menonaktifkan akses untuk sementara waktu.'}
        </p>
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-medium cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali</span>
          </button>
        )}
      </div>
    );
  }

  const showRecordingBanner =
    service === 'room' && (Boolean(descriptor.recordingEnabled) || liveRecordingActive);

  // Waiting Room live screen
  if (waitingState === 'waiting' || waitingState === 'denied') {
    return (
      <div className="max-w-lg mx-auto my-10 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 space-y-5">
        <div className="flex items-center gap-3">
          <div
            className={`w-11 h-11 rounded-xl flex items-center justify-center ${
              waitingState === 'denied'
                ? 'bg-rose-500/10 text-rose-500'
                : 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
            }`}
          >
            {waitingState === 'denied' ? (
              <AlertCircle className="w-5 h-5" />
            ) : (
              <Clock className="w-5 h-5 animate-pulse" />
            )}
          </div>
          <div>
            <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Ruang Tunggu VZ Room</p>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              {descriptor.title}
            </h2>
          </div>
        </div>

        {showRecordingBanner && (
          <div
            role="status"
            data-testid="room-recording-banner"
            className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 flex items-start gap-2.5"
          >
            <span className="mt-1 w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 shrink-0" />
                <span>Rapat ini sedang direkam oleh penyelenggara</span>
              </p>
              <p className="text-rose-700/90 dark:text-rose-300/90 leading-relaxed">
                Rekaman rapat bersifat sementara maksimal 7 hari untuk diunduh ke perangkat atau dicadangkan ke
                penyimpanan cloud penyelenggara.
              </p>
            </div>
          </div>
        )}

        {waitingState === 'waiting' ? (
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] p-4 space-y-2">
            <p className="text-sm font-medium text-slate-900 dark:text-white">
              Menunggu persetujuan Host ({descriptor.ownerName})...
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Anda masuk antrean sebagai <strong className="text-slate-900 dark:text-white">{waitingName}</strong>.
              Halaman akan langsung terhubung begitu Host menekan tombol Izinkan. Kamera dan mikrofon tetap nonaktif
              sampai Anda menyalakannya sendiri.
            </p>
          </div>
        ) : (
          <div className="rounded-xl border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 p-4 text-sm text-rose-700 dark:text-rose-300">
            Permintaan bergabung Anda ditolak oleh Host ruang rapat ini.
          </div>
        )}

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={cancelWaiting}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Batal & Kembali</span>
          </button>
        </div>
      </div>
    );
  }

  const visibilityBadge =
    descriptor.visibility === 'public'
      ? { icon: Globe, label: 'Publik (Terindeks)' }
      : descriptor.visibility === 'unlisted'
        ? { icon: Link2, label: 'Tidak Publik (Hanya Tautan)' }
        : { icon: Lock, label: 'Pribadi' };
  const VisIcon = visibilityBadge.icon;
  const showKeyInput =
    Boolean(descriptor.requireKey) ||
    Boolean(accessKey.trim()) ||
    Boolean(descriptor.activeKeysCount && descriptor.activeKeysCount > 0);

  return (
    <div className="max-w-lg mx-auto my-8 sm:my-12 rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] overflow-hidden shadow-sm">
      <div className="px-6 py-5 border-b border-slate-200 dark:border-[#232732] space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300">
            <VisIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>{visibilityBadge.label}</span>
          </span>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
            {canonicalUrl.replace(/^https:\/\//, '')}
          </span>
        </div>

        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white leading-snug">
          {descriptor.title}
        </h2>
        {descriptor.description && (
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            {descriptor.description}
          </p>
        )}
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Penyelenggara: <span className="font-medium text-slate-700 dark:text-slate-200">{descriptor.ownerName}</span>
        </p>
      </div>

      <div className="p-6 space-y-5">
        {showRecordingBanner && (
          <div
            role="status"
            data-testid="room-recording-banner"
            className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-4 py-3 flex items-start gap-2.5"
          >
            <span className="mt-1 w-2.5 h-2.5 rounded-full bg-rose-600 animate-pulse shrink-0" />
            <div className="space-y-0.5 text-xs">
              <p className="font-semibold text-rose-800 dark:text-rose-200 flex items-center gap-1.5">
                <Radio className="w-3.5 h-3.5 shrink-0" />
                <span>Rapat ini sedang direkam oleh penyelenggara</span>
              </p>
              <p className="text-rose-700/90 dark:text-rose-300/90 leading-relaxed">
                Rekaman bersifat sementara maksimal 7 hari untuk diunduh ke perangkat atau dicadangkan ke layanan cloud.
                Dengan bergabung, Anda mengetahui bahwa sesi ini direkam.
              </p>
            </div>
          </div>
        )}

        {/* Auth0 Required Wall (Talk 1:1 Duo Rule, or Private SSO-Only / Email Allowlist) */}
        {descriptor.requiresAuth && !isAuthenticated ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-blue-200 dark:border-blue-500/25 bg-blue-50/70 dark:bg-blue-500/10 p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-sm font-semibold text-blue-800 dark:text-blue-300">
                <ShieldCheck className="w-4 h-4 shrink-0" />
                <span>
                  {service === 'talk'
                    ? 'Masuk dengan Akun vz.gay untuk Panggilan 1:1'
                    : descriptor.allowlistEnabled
                      ? 'Akses Khusus Daftar Undangan (Email SSO atau VZ Talk ID)'
                      : 'Wajib Masuk dengan Akun vz.gay'}
                </span>
              </div>
              <p className="text-xs text-blue-700/90 dark:text-blue-200/80 leading-relaxed">
                {service === 'talk'
                  ? 'Demi privasi panggilan personal, VZ Talk mewajibkan penelpon dan penerima sama-sama masuk menggunakan akun vz.gay (Auth0 SSO).'
                  : descriptor.allowlistEnabled
                    ? 'Penyelenggara membatasi tautan ini hanya untuk akun vz.gay yang Email SSO atau salah satu VZ Talk ID aktifnya terdaftar di daftar undangan.'
                    : 'Tautan pribadi ini tidak menggunakan kode PIN tamu dan mewajibkan login Auth0 SSO.'}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => void login()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Masuk dengan Auth0</span>
              </button>
              <button
                type="button"
                onClick={() => void signup()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium transition-colors cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Daftar</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Authenticated User Chip + Optional VZ Talk ID Identity Picker for VZ Room */}
            {isAuthenticated && user ? (
              <div className="space-y-2.5">
                <div className="flex items-center gap-3 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017] px-3.5 py-2.5">
                  <div className="w-8 h-8 rounded-lg bg-blue-600 text-white font-display font-bold text-xs flex items-center justify-center shrink-0">
                    {user.avatarInitials}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{user.name}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {selectedTalkIdBadge ? `Identitas Ruang: ${selectedTalkIdBadge}` : user.email}
                    </p>
                  </div>
                  <UserCheck className="w-4 h-4 text-emerald-500 ml-auto shrink-0" />
                </div>

                {service === 'room' && myActiveTalkIds.length > 0 && (
                  <div className="space-y-1">
                    <label
                      htmlFor="vz-room-talkid-select"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
                    >
                      Pilih Identitas VZ Talk ID untuk Ruang Ini (Opsional · Lindungi Email SSO)
                    </label>
                    <select
                      id="vz-room-talkid-select"
                      value={selectedTalkIdBadge}
                      onChange={(e) => setSelectedTalkIdBadge(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs font-mono text-slate-800 dark:text-slate-200 cursor-pointer"
                    >
                      <option value="">Profil Akun Standar ({user.name})</option>
                      {myActiveTalkIds.map((tid) => (
                        <option key={tid.id} value={tid.talkCode}>
                          {tid.talkCode} — {tid.label}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            ) : service === 'room' ? (
              /* Guest Nickname Field (Meet / Zoom style) */
              <div className="space-y-1.5">
                <label
                  htmlFor="vz-guest-nickname"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Nama Panggilan (Tamu)
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="vz-guest-nickname"
                    type="text"
                    required
                    minLength={2}
                    maxLength={40}
                    value={guestNickname}
                    onChange={(e) => setGuestNickname(e.target.value)}
                    placeholder="Contoh: Budi Santoso"
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Atau{' '}
                  <button
                    type="button"
                    onClick={() => void login()}
                    className="text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                  >
                    masuk dengan akun vz.gay
                  </button>{' '}
                  untuk memakai profil terverifikasi Anda.
                </p>
              </div>
            ) : null}

            {/* Personal One-Time / Quota-Limited Invite Key (?key=pk_...) */}
            {showKeyInput && (
              <div className="space-y-1.5">
                <label
                  htmlFor="vz-access-key"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Kunci Undangan (<span className="font-mono">?key=</span>)
                  {descriptor.requireKey ? ' — Wajib' : ' — Opsional'}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-blue-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="vz-access-key"
                    type="text"
                    required={Boolean(descriptor.requireKey)}
                    value={accessKey}
                    onChange={(e) => setAccessKey(e.target.value)}
                    placeholder="Contoh: pk_Abc123XYZ789"
                    className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm font-mono text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {accessKey.trim()
                    ? 'Kunci undangan (?key=) terdeteksi otomatis dari tautan dan akan diverifikasi kuota pakainya.'
                    : 'Masukkan kunci sekali-pakai atau kuota terbatas yang dibagikan penyelenggara.'}
                </p>
              </div>
            )}

            {/* PIN Passcode Input (Zoom Hybrid) */}
            {descriptor.hasPin && (
              <div className="space-y-1.5">
                <label
                  htmlFor="vz-access-pin"
                  className="block text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  {service === 'cast' ? 'Kode PIN Akses' : 'Kode PIN Ruang'}
                  {accessKey.trim() ? ' (Opsional jika ?key= valid)' : ''}
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="vz-access-pin"
                    type={showPin ? 'text' : 'password'}
                    required={!accessKey.trim()}
                    value={pin}
                    onChange={(e) => setPin(e.target.value)}
                    placeholder="Masukkan PIN dari penyelenggara"
                    className="w-full pl-9 pr-10 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm font-mono text-slate-900 dark:text-white placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((v) => !v)}
                    aria-label={showPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    {showPin ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            )}

            {/* Waiting Room Info */}
            {descriptor.waitingRoomEnabled && (
              <div className="rounded-lg border border-amber-200 dark:border-amber-500/25 bg-amber-50/70 dark:bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2">
                <Clock className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Ruang Tunggu aktif. Setelah menekan Gabung, Host akan meninjau dan mengizinkan Anda masuk.
                </span>
              </div>
            )}

            {/* Error Alert */}
            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* Opt-In Privacy Assurance */}
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              {service === 'cast'
                ? 'Akses diverifikasi langsung di server sebelum audio atau siaran pribadi ditampilkan. Tautan pribadi tidak muncul di direktori publik maupun RSS.'
                : 'Kamera dan mikrofon dimulai dalam keadaan nonaktif. Browser tidak akan meminta izin perangkat sampai Anda menekan tombol aktifkan secara manual di dalam ruang.'}
            </p>

            <div className="flex items-center gap-2.5 pt-1">
              {onBack && (
                <button
                  type="button"
                  onClick={onBack}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
                >
                  Kembali
                </button>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {descriptor.waitingRoomEnabled
                    ? 'Masuk ke Ruang Tunggu'
                    : descriptor.requireKey || accessKey.trim()
                      ? service === 'cast'
                        ? 'Verifikasi Kunci & Buka'
                        : 'Verifikasi Kunci & Gabung'
                      : descriptor.hasPin
                        ? service === 'cast'
                          ? 'Verifikasi PIN & Buka'
                          : 'Verifikasi PIN & Gabung'
                        : service === 'cast'
                          ? 'Buka Sekarang'
                          : 'Gabung Sekarang'}
                </span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
