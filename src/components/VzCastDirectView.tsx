import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Globe,
  Headphones,
  Link2,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  Radio,
  Share2,
  Upload,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import type {
  CastEpisode,
  CastLiveSpace,
  LinkPublicDescriptor,
  LinkVisibility,
} from '../types/rtc';
import {
  buildCanonicalShareUrl,
  formatDurationClock,
  normalizeRoomCode,
} from '../utils/routing';
import { applyClientSeoMetadata, computeRtcSeoMetadata } from '../utils/seoManager';
import { AccessGate, type AccessGrantedPayload } from './AccessGate';

interface VzCastDirectViewProps {
  slug: string;
  playingEpisode: CastEpisode | null;
  isPlaying: boolean;
  onSelectEpisode: (ep: CastEpisode, mediaGrant?: string) => void;
  onShare: (target: { title: string; slug: string; visibility: LinkVisibility }) => void;
  onJoinSpace: (space: CastLiveSpace, asHost: boolean) => void;
  onBackToDirectory: () => void;
  onVisibilityChange?: (visibility?: LinkVisibility) => void;
  onOwnerPublishForSlug: (slug: string, descriptor?: LinkPublicDescriptor | null) => void;
  onOwnerStartLiveForSlug: (slug: string, descriptor?: LinkPublicDescriptor | null) => void;
}

type DirectLoadStatus =
  | 'loading'
  | 'not_found'
  | 'gate'
  | 'episode'
  | 'space'
  | 'empty_link';

export function VzCastDirectView({
  slug,
  playingEpisode,
  isPlaying,
  onSelectEpisode,
  onShare,
  onJoinSpace,
  onBackToDirectory,
  onVisibilityChange,
  onOwnerPublishForSlug,
  onOwnerStartLiveForSlug,
}: VzCastDirectViewProps) {
  const { user, isAuthenticated, authFetch } = useAuth0Vz();
  const cleanSlug = normalizeRoomCode(slug);

  const [status, setStatus] = useState<DirectLoadStatus>('loading');
  const [episode, setEpisode] = useState<CastEpisode | null>(null);
  const [space, setSpace] = useState<CastLiveSpace | null>(null);
  const [descriptor, setDescriptor] = useState<LinkPublicDescriptor | null>(null);
  const [mediaGrant, setMediaGrant] = useState<string | undefined>(undefined);
  const [gateUnlocked, setGateUnlocked] = useState(false);
  const [isOwnerOrHost, setIsOwnerOrHost] = useState(false);
  const onVisibilityChangeRef = useRef(onVisibilityChange);
  onVisibilityChangeRef.current = onVisibilityChange;

  const loadDirectTarget = useCallback(
    async (grantToken?: string, unlocked = false) => {
      if (!cleanSlug) {
        setStatus('not_found');
        return;
      }

      setStatus('loading');
      const grantHeaders: Record<string, string> = grantToken
        ? { 'X-VZ-Grant': grantToken }
        : {};

      try {
        const resolveRes = await fetch(`/api/links/resolve/cast/${encodeURIComponent(cleanSlug)}`);
        const resolveBody = (await resolveRes.json().catch(() => null)) as {
          found?: boolean;
          notFound?: boolean;
          descriptor?: LinkPublicDescriptor;
        } | null;

        const desc = resolveBody?.descriptor ?? null;
        setDescriptor(desc);

        // Revoked tombstone -> neutral 404 immediately
        if (desc?.isRevoked) {
          setEpisode(null);
          setSpace(null);
          setStatus('not_found');
          onVisibilityChangeRef.current?.('private');
          return;
        }

        // If unauthenticated without a verified gate grant and the link clearly requires gate,
        // show AccessGate directly without triggering avoidable 403/404 console noise
        const descNeedsGate =
          Boolean(desc) &&
          (!desc!.isActive ||
            desc!.isExpired ||
            desc!.visibility === 'private' ||
            Boolean(desc!.requireKey) ||
            Boolean(desc!.hasPin));

        if (!isAuthenticated && !grantToken && !unlocked && descNeedsGate) {
          setEpisode(null);
          setSpace(null);
          setStatus('gate');
          onVisibilityChangeRef.current?.(desc!.visibility);
          return;
        }

        const epRes = await authFetch(`/api/cast/episodes/${encodeURIComponent(cleanSlug)}`, {
          headers: grantHeaders,
        });

        if (epRes.status === 403) {
          setEpisode(null);
          setSpace(null);
          setStatus('gate');
          onVisibilityChangeRef.current?.('private');
          return;
        }

        if (epRes.ok) {
          const epBody = (await epRes.json().catch(() => null)) as {
            episode?: CastEpisode;
            mediaGrant?: string;
          } | null;
          if (epBody?.episode) {
            const effectiveGrant = epBody.mediaGrant || grantToken;
            if (effectiveGrant) setMediaGrant(effectiveGrant);
            setEpisode(epBody.episode);
            setSpace(null);
            setStatus('episode');
            onVisibilityChangeRef.current?.(epBody.episode.visibility);
            const seo = computeRtcSeoMetadata({
              hostname: window.location.hostname,
              pathname: window.location.pathname,
              view: 'cast',
              entityCode: epBody.episode.slug,
              activeVisibility: epBody.episode.visibility,
              episode: epBody.episode,
            });
            applyClientSeoMetadata(seo);
            return;
          }
        }

        const spRes = await authFetch(`/api/cast/spaces/${encodeURIComponent(cleanSlug)}`, {
          headers: grantHeaders,
        });

        if (spRes.status === 403) {
          setEpisode(null);
          setSpace(null);
          setStatus('gate');
          onVisibilityChangeRef.current?.('private');
          return;
        }

        if (spRes.ok) {
          const spBody = (await spRes.json().catch(() => null)) as {
            space?: CastLiveSpace;
            mediaGrant?: string;
          } | null;
          if (spBody?.space) {
            const effectiveGrant = spBody.mediaGrant || grantToken;
            if (effectiveGrant) setMediaGrant(effectiveGrant);
            setSpace(spBody.space);
            setEpisode(null);
            setStatus('space');
            onVisibilityChangeRef.current?.(spBody.space.visibility);
            return;
          }
        }

        // Neither episode nor live space exists yet; inspect cast_links descriptor
        if (desc) {
          if (!unlocked && descNeedsGate) {
            setStatus('gate');
            onVisibilityChangeRef.current?.(desc.visibility);
            return;
          }
          setStatus('empty_link');
          onVisibilityChangeRef.current?.(desc.visibility);
          return;
        }

        setEpisode(null);
        setSpace(null);
        setStatus('not_found');
        onVisibilityChangeRef.current?.('private');
      } catch {
        setStatus('not_found');
      }
    },
    [authFetch, cleanSlug, isAuthenticated]
  );

  useEffect(() => {
    setMediaGrant(undefined);
    setGateUnlocked(false);
    setIsOwnerOrHost(false);
    void loadDirectTarget(undefined, false);
  }, [loadDirectTarget]);

  const handleGateGranted = (payload: AccessGrantedPayload) => {
    setDescriptor(payload.descriptor);
    setGateUnlocked(true);
    setIsOwnerOrHost(payload.isHost);
    if (payload.mediaGrant) {
      setMediaGrant(payload.mediaGrant);
    }
    void loadDirectTarget(payload.mediaGrant, true);
  };

  const canOwnerPublish =
    isAuthenticated &&
    (isOwnerOrHost ||
      (Boolean(user?.name) && Boolean(descriptor?.ownerName) && user?.name === descriptor?.ownerName));

  if (status === 'loading') {
    return (
      <div className="max-w-2xl mx-auto px-4 sm:px-6 py-16 text-center space-y-3">
        <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto" />
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Memuat tautan VZ Cast...
        </p>
      </div>
    );
  }

  if (status === 'gate') {
    return (
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-6">
        <AccessGate
          service="cast"
          slug={cleanSlug}
          onDescriptorLoaded={(desc) => {
            setDescriptor(desc);
            onVisibilityChange?.(desc.visibility);
          }}
          onAccessGranted={handleGateGranted}
          onBack={onBackToDirectory}
        />
      </div>
    );
  }

  if (status === 'not_found') {
    return (
      <div className="max-w-lg mx-auto px-4 sm:px-6 py-12">
        <div
          data-testid="cast-direct-not-found"
          className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-xl bg-slate-100 dark:bg-[#191E2A] text-slate-500 dark:text-slate-400 font-mono text-sm font-bold flex items-center justify-center mx-auto">
            404
          </div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            Episode atau Siaran Tidak Ditemukan
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Tautan yang Anda buka tidak tersedia, telah dicabut, atau belum diterbitkan. Periksa kembali
            alamat URL atau jelajahi episode publik di Direktori VZ Cast.
          </p>
          <button
            type="button"
            onClick={onBackToDirectory}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Direktori Publik VZ Cast</span>
          </button>
        </div>
      </div>
    );
  }

  if (status === 'episode' && episode) {
    const isCurrent = playingEpisode?.id === episode.id;
    const visLabel =
      episode.visibility === 'public'
        ? { icon: Globe, text: 'Publik' }
        : episode.visibility === 'unlisted'
          ? { icon: Link2, text: 'Tidak Publik (Hanya Tautan)' }
          : { icon: Lock, text: 'Pribadi (Terverifikasi)' };
    const VisIcon = visLabel.icon;

    return (
      <div
        data-testid="cast-direct-episode"
        className={`max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6 ${playingEpisode ? 'pb-28' : ''}`}
      >
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBackToDirectory}
            className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Kembali ke Direktori Publik VZ Cast</span>
          </button>
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400">
            <VisIcon className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
            <span>{visLabel.text}</span>
          </span>
        </div>

        <article className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 sm:p-8 space-y-6 shadow-xs">
          <div className="flex flex-col sm:flex-row items-start gap-6">
            <div className="w-28 h-28 sm:w-32 sm:h-32 rounded-xl overflow-hidden border border-slate-200 dark:border-[#262B38] bg-[#0D1017] shrink-0">
              <img
                src={episode.coverUrl}
                alt={`Sampul episode ${episode.title}`}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>

            <div className="flex-1 min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                {episode.showName && (
                  <>
                    <span className="font-semibold text-blue-600 dark:text-blue-400">{episode.showName}</span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>{episode.category}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{episode.publishedAt}</span>
              </div>

              <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white leading-tight">
                {episode.title}
              </h1>

              <p className="text-xs text-slate-500 dark:text-slate-400">
                Penyiar: <strong className="text-slate-800 dark:text-slate-200">{episode.hostName}</strong> ·{' '}
                <span className="font-mono tabular-nums">
                  {formatDurationClock(episode.durationSec)} · {episode.format}
                  {episode.fileSizeMb > 0 ? ` · ${episode.fileSizeMb} MB` : ''}
                </span>{' '}
                · <span className="font-mono tabular-nums">{episode.plays.toLocaleString('id-ID')} putar</span>
              </p>
            </div>
          </div>

          {episode.description && (
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-200 dark:border-[#232732] pt-5">
              {episode.description}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-[#232732] pt-5">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onSelectEpisode(episode, mediaGrant)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                {isCurrent && isPlaying ? (
                  <>
                    <Pause className="w-4 h-4" />
                    <span>Jeda Episode</span>
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    <span>Putar Episode</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() =>
                  onShare({
                    title: episode.title,
                    slug: episode.slug,
                    visibility: episode.visibility,
                  })
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium cursor-pointer"
              >
                <Share2 className="w-4 h-4" />
                <span>Bagikan Tautan</span>
              </button>
            </div>

            <span className="font-mono text-[11px] text-slate-400 truncate max-w-full">
              {buildCanonicalShareUrl('cast', episode.slug).replace(/^https:\/\//, '')}
            </span>
          </div>
        </article>
      </div>
    );
  }

  if (status === 'space' && space) {
    return (
      <div
        data-testid="cast-direct-space"
        className="max-w-2xl mx-auto px-4 sm:px-6 py-10 space-y-6"
      >
        <button
          type="button"
          onClick={onBackToDirectory}
          className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Direktori Publik VZ Cast</span>
        </button>

        <article className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 sm:p-8 space-y-5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-rose-600 dark:text-rose-400">
              <Radio className="w-4 h-4" />
              <span>Siaran Live VZ Cast</span>
            </span>
            <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {space.listenersCount + space.speakers.length} hadir
            </span>
          </div>

          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
              {space.title}
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-400">{space.topic}</p>
          </div>

          {space.isRecording && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              Siaran langsung ini direkam oleh penyelenggara untuk diterbitkan sebagai arsip episode.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onJoinSpace(space, isOwnerOrHost)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
            >
              <Headphones className="w-4 h-4" />
              <span>Masuk ke Panggung Siaran</span>
            </button>
            <button
              type="button"
              onClick={() =>
                onShare({
                  title: space.title,
                  slug: space.slug,
                  visibility: space.visibility,
                })
              }
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>Bagikan</span>
            </button>
          </div>
        </article>
      </div>
    );
  }

  // status === 'empty_link': cast_links exists & unlocked, but no episode or live space published yet
  return (
    <div className="max-w-xl mx-auto px-4 sm:px-6 py-12 space-y-5">
      <button
        type="button"
        onClick={onBackToDirectory}
        className="inline-flex items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Kembali ke Direktori Publik VZ Cast</span>
      </button>

      <div
        data-testid="cast-direct-empty-link"
        className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 sm:p-8 space-y-4"
      >
        <div className="space-y-1">
          <p className="font-mono text-xs text-blue-600 dark:text-blue-400">
            {buildCanonicalShareUrl('cast', cleanSlug).replace(/^https:\/\//, '')}
          </p>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
            {descriptor?.title || cleanSlug}
          </h1>
          {descriptor?.description && (
            <p className="text-sm text-slate-600 dark:text-slate-400">{descriptor.description}</p>
          )}
        </div>

        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          {canOwnerPublish
            ? 'Tautan ini belum memiliki rekaman episode atau ruang siaran live aktif. Anda dapat mengunggah berkas audio atau membuka panggung live langsung pada slug ini.'
            : 'Episode atau siaran langsung untuk tautan ini belum diterbitkan oleh penyelenggara.'}
        </p>

        {canOwnerPublish ? (
          <div className="flex flex-wrap items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => onOwnerPublishForSlug(cleanSlug, descriptor)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Unggah Audio Episode</span>
            </button>
            <button
              type="button"
              onClick={() => onOwnerStartLiveForSlug(cleanSlug, descriptor)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-xs font-medium cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Mulai Siaran Live</span>
            </button>
          </div>
        ) : gateUnlocked ? null : null}
      </div>
    </div>
  );
}
