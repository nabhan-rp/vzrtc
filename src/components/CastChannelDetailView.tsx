import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  Headphones,
  Pause,
  Pencil,
  Play,
  Plus,
  Radio,
  Rss,
  Search,
  Share2,
  Upload,
} from 'lucide-react';
import type { CastEpisode, CastLiveSpace } from '../types/rtc';
import {
  buildCanonicalChannelUrl,
  type DerivedCastChannel,
} from '../utils/castChannels';
import { formatDurationClock } from '../utils/routing';

interface CastChannelDetailViewProps {
  channel: DerivedCastChannel;
  episodes: CastEpisode[];
  liveSpaces: CastLiveSpace[];
  isOwner: boolean;
  playingEpisodeId?: string | null;
  isPlaying: boolean;
  onBack: () => void;
  onSelectEpisode: (ep: CastEpisode) => void;
  onOpenEpisodePage: (slug: string) => void;
  onShareEpisode: (ep: CastEpisode) => void;
  onJoinSpace: (sp: CastLiveSpace) => void;
  onOpenRss: (channel: DerivedCastChannel) => void;
  onEditChannel?: (channel: DerivedCastChannel) => void;
  onPublishToChannel?: (channel: DerivedCastChannel) => void;
  onStartLiveInChannel?: (channel: DerivedCastChannel) => void;
}

export function CastChannelDetailView({
  channel,
  episodes,
  liveSpaces,
  isOwner,
  playingEpisodeId,
  isPlaying,
  onBack,
  onSelectEpisode,
  onOpenEpisodePage,
  onShareEpisode,
  onJoinSpace,
  onOpenRss,
  onEditChannel,
  onPublishToChannel,
  onStartLiveInChannel,
}: CastChannelDetailViewProps) {
  const [innerSearch, setInnerSearch] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const filteredEpisodes = useMemo(() => {
    const q = innerSearch.trim().toLowerCase();
    if (!q) return episodes;
    return episodes.filter(
      (ep) =>
        ep.title.toLowerCase().includes(q) ||
        ep.description.toLowerCase().includes(q) ||
        ep.hostName.toLowerCase().includes(q) ||
        ep.category.toLowerCase().includes(q)
    );
  }, [episodes, innerSearch]);

  const canonicalUrl = buildCanonicalChannelUrl(channel.slug);

  return (
    <section data-testid="cast-channel-detail-view" className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          data-testid="cast-channel-back-btn"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Kembali ke Direktori Channel</span>
        </button>

        {channel.isAutoGrouped && (
          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            Dikelompokkan otomatis dari nama acara
          </span>
        )}
      </div>

      {/* Channel Header Profile Banner */}
      <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] overflow-hidden">
        <div className="h-2.5 w-full" style={{ backgroundColor: channel.accentColor || '#2563EB' }} />
        <div className="p-6 flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div className="flex items-start gap-4 min-w-0">
            <div
              className="w-16 h-16 rounded-2xl text-white font-display text-xl font-bold flex items-center justify-center shrink-0 shadow-xs"
              style={{ backgroundColor: channel.accentColor || '#2563EB' }}
            >
              {channel.name.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                  {channel.name}
                </h2>
                <span className="font-mono text-xs text-blue-600 dark:text-blue-400">
                  @{channel.slug}
                </span>
                {liveSpaces.length > 0 && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-500">
                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                    <span>{liveSpaces.length} LIVE SEKARANG</span>
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span>
                  Penyiar: <strong className="text-slate-800 dark:text-slate-200">{channel.creatorAlias}</strong>
                </span>
                <span aria-hidden="true">·</span>
                <span>{channel.category}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{episodes.length} episode</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{channel.totalPlays.toLocaleString('id-ID')} putar</span>
              </div>

              {channel.description && (
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 max-w-2xl leading-relaxed pt-1">
                  {channel.description}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="cast-channel-rss-btn"
              onClick={() => onOpenRss(channel)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-amber-400/50 bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/20 text-xs font-semibold cursor-pointer"
            >
              <Rss className="w-3.5 h-3.5" />
              <span>RSS Channel</span>
            </button>

            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(canonicalUrl).catch(() => {});
                setCopiedUrl(true);
                window.setTimeout(() => setCopiedUrl(false), 2000);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] cursor-pointer"
            >
              {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedUrl ? 'Tautan Disalin' : 'Salin URL'}</span>
            </button>

            {isOwner && !channel.isAutoGrouped && (
              <>
                {onPublishToChannel && (
                  <button
                    type="button"
                    onClick={() => onPublishToChannel(channel)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Unggah Episode</span>
                  </button>
                )}
                {onStartLiveInChannel && (
                  <button
                    type="button"
                    onClick={() => onStartLiveInChannel(channel)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 text-xs font-medium cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Siaran Live</span>
                  </button>
                )}
                {onEditChannel && (
                  <button
                    type="button"
                    onClick={() => onEditChannel(channel)}
                    aria-label={`Ubah profil channel ${channel.name}`}
                    className="p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:text-blue-600 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Active Live Spaces inside this Channel */}
      {liveSpaces.length > 0 && (
        <div className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-rose-500 flex items-center gap-1.5">
            <Radio className="w-3.5 h-3.5" />
            <span>Siaran Live Berlangsung di Channel Ini ({liveSpaces.length})</span>
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {liveSpaces.map((sp) => (
              <article
                key={sp.id}
                className="rounded-xl border border-rose-300/60 dark:border-rose-500/35 bg-white dark:bg-[#11141B] p-4 flex items-center justify-between gap-4"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 text-xs text-rose-500 font-medium">
                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                    <span>LIVE · {sp.listenersCount + sp.speakers.length} hadir</span>
                  </div>
                  <h4 className="font-display text-sm font-semibold text-slate-900 dark:text-white truncate">
                    {sp.title}
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {sp.topic} · Penyiar: {sp.hostName}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onJoinSpace(sp)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium shrink-0 cursor-pointer"
                >
                  <Headphones className="w-3.5 h-3.5" />
                  <span>Masuk</span>
                </button>
              </article>
            ))}
          </div>
        </div>
      )}

      {/* Channel Episode List with Internal Search */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
            Episode di @{channel.slug} ({filteredEpisodes.length})
          </h3>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={innerSearch}
              onChange={(e) => setInnerSearch(e.target.value)}
              placeholder={`Cari episode di @${channel.slug}...`}
              aria-label={`Cari episode di channel ${channel.name}`}
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141B] text-slate-900 dark:text-white"
            />
          </div>
        </div>

        {filteredEpisodes.length === 0 ? (
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {episodes.length === 0
                ? `Belum ada episode yang diterbitkan di channel ${channel.name}.`
                : 'Tidak ada episode yang cocok dengan kata kunci pencarian di channel ini.'}
            </p>
            {episodes.length === 0 && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Episode baru yang diterbitkan ke @{channel.slug} akan langsung muncul di sini dan di umpan RSS Channel.
              </p>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-[#232732] rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] overflow-hidden">
            {filteredEpisodes.map((ep) => {
              const isCurrent = playingEpisodeId === ep.id;
              return (
                <article
                  key={ep.id}
                  className="p-5 flex flex-col sm:flex-row items-start gap-4 hover:bg-slate-50/70 dark:hover:bg-[#151923] transition-colors"
                >
                  <div className="w-16 h-16 rounded-lg overflow-hidden border border-slate-200 dark:border-[#262B38] bg-[#0D1017] shrink-0">
                    <img
                      src={ep.coverUrl}
                      alt={`Sampul episode ${ep.title}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span>{ep.category}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{ep.publishedAt}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatDurationClock(ep.durationSec)}</span>
                    </div>
                    <h4 className="font-display text-base font-semibold text-slate-900 dark:text-white leading-snug">
                      <button
                        type="button"
                        onClick={() => onOpenEpisodePage(ep.slug)}
                        className="text-left hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
                      >
                        {ep.title}
                      </button>
                    </h4>
                    {ep.description && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{ep.description}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-x-2.5 text-xs text-slate-500 dark:text-slate-400 pt-0.5">
                      <span>Penyiar: {ep.hostName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{ep.format}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{ep.plays.toLocaleString('id-ID')} putar</span>
                    </div>
                  </div>
                  <div className="shrink-0 self-start sm:self-center flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onShareEpisode(ep)}
                      aria-label={`Bagikan ${ep.title}`}
                      className="p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2330] cursor-pointer"
                    >
                      <Share2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onSelectEpisode(ep)}
                      aria-label={`${isCurrent && isPlaying ? 'Jeda' : 'Dengarkan'} ${ep.title}`}
                      className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        isCurrent && isPlaying
                          ? 'bg-blue-600 text-white'
                          : 'border border-slate-300 dark:border-[#2A303E] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1E2330]'
                      }`}
                    >
                      {isCurrent && isPlaying ? (
                        <>
                          <Pause className="w-3.5 h-3.5" />
                          <span>Jeda</span>
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5" />
                          <span>Dengarkan</span>
                        </>
                      )}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
