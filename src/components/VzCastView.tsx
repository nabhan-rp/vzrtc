import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Globe,
  Hand,
  Headphones,
  Link2,
  Lock,
  LogIn,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  Radio,
  RotateCcw,
  RotateCw,
  Rss,
  Search,
  Send,
  Share2,
  ShieldCheck,
  Upload,
  UserCheck,
  UserMinus,
  UserPlus,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { useOptInMedia } from '../hooks/useOptInMedia';
import type {
  CastEpisode,
  CastLiveSpace,
  CastSpeaker,
  ChatMessage,
  LinkVisibility,
} from '../types/rtc';
import {
  buildCanonicalShareUrl,
  buildSlugSuggestionFromTitle,
  formatDurationClock,
  generateRandomSlug,
  normalizeRoomCode,
} from '../utils/routing';
import { vzAudioEngine } from '../utils/audioSynth';
import { AdaptiveLruCache, rtcMemoryCollector } from '../utils/memoryManager';
import { applyClientSeoMetadata, computeRtcSeoMetadata } from '../utils/seoManager';

const castEpisodeLruCache = new AdaptiveLruCache<string, CastEpisode>();
rtcMemoryCollector.registerCache(castEpisodeLruCache);

interface VzCastViewProps {
  initialSlug?: string;
  onVisibilityChange?: (visibility?: LinkVisibility) => void;
}

export function VzCastView({ initialSlug, onVisibilityChange }: VzCastViewProps) {
  const { user, isAuthenticated, lang, login, signup, authFetch } = useAuth0Vz();
  const media = useOptInMedia();
  const [activeTab, setActiveTab] = useState<'episodes' | 'live'>('episodes');

  // Public Cast Directory Episodes
  const [episodes, setEpisodes] = useState<CastEpisode[]>([]);
  const [directEpisode, setDirectEpisode] = useState<CastEpisode | null>(null);
  const [loadingEpisodes, setLoadingEpisodes] = useState(true);
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('Semua');

  // Persistent Audio Player State
  const [playingEpisode, setPlayingEpisode] = useState<CastEpisode | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 1.25 | 1.5 | 2>(1);
  const [volume, setVolume] = useState(0.7);

  // Public Live Interactive Spaces
  const [spaces, setSpaces] = useState<CastLiveSpace[]>([]);
  const [activeSpace, setActiveSpace] = useState<CastLiveSpace | null>(null);
  const [myRole, setMyRole] = useState<'host' | 'speaker' | 'listener'>('listener');
  const [myHandRaised, setMyHandRaised] = useState(false);
  const [handQueue, setHandQueue] = useState<{ id: string; name: string }[]>([
    { id: 'q-fajar', name: 'Fajar Nugroho' },
  ]);
  const [spaceChat, setSpaceChat] = useState<ChatMessage[]>([]);
  const [spaceChatText, setSpaceChatText] = useState('');

  // Auth0 Required Prompt Modal (for creating episodes or starting live broadcasts)
  const [authPromptReason, setAuthPromptReason] = useState<'episode' | 'space' | null>(null);

  // Share Modal
  const [shareTarget, setShareTarget] = useState<{
    title: string;
    slug: string;
    visibility: LinkVisibility;
  } | null>(null);
  const [copiedShare, setCopiedShare] = useState(false);

  // Modals: Publish Episode, Start Live Space, RSS Feed XML
  const [uploadOpen, setUploadOpen] = useState(false);
  const [epTitle, setEpTitle] = useState('');
  const [epCustomSlug, setEpCustomSlug] = useState('');
  const [epRandomSlug, setEpRandomSlug] = useState(() => generateRandomSlug(8));
  const [epShow, setEpShow] = useState('Suara Ekosistem VZ');
  const [epCategory, setEpCategory] = useState('Produk & Desain');
  const [epFormat, setEpFormat] = useState<'OPUS' | 'M4A' | 'MP3'>('OPUS');
  const [epVisibility, setEpVisibility] = useState<LinkVisibility>('public');
  const [epDesc, setEpDesc] = useState('');
  const [epError, setEpError] = useState<string | null>(null);
  const [submittingEp, setSubmittingEp] = useState(false);

  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [spaceTitle, setSpaceTitle] = useState('');
  const [spaceCustomSlug, setSpaceCustomSlug] = useState('');
  const [spaceRandomSlug, setSpaceRandomSlug] = useState(() => generateRandomSlug(8));
  const [spaceTopic, setSpaceTopic] = useState('');
  const [spaceVisibility, setSpaceVisibility] = useState<LinkVisibility>('public');
  const [spaceRecord, setSpaceRecord] = useState(true);
  const [spaceError, setSpaceError] = useState<string | null>(null);

  const [rssOpen, setRssOpen] = useState(false);
  const [rssXml, setRssXml] = useState('');
  const [copiedRss, setCopiedRss] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef(`cast-${Math.random().toString(36).slice(2, 9)}`);
  const speakerDisplayName = user?.name || 'Pendengar Tamu';

  // Fetch public Cast directory
  useEffect(() => {
    Promise.all([
      fetch('/api/cast/episodes').then((r) => (r.ok ? r.json() : { episodes: [] })),
      fetch('/api/cast/spaces').then((r) => (r.ok ? r.json() : { spaces: [] })),
    ])
      .then(([epData, spData]) => {
        const fetchedEpisodes = (epData as { episodes: CastEpisode[] }).episodes || [];
        fetchedEpisodes.forEach((ep) => castEpisodeLruCache.set(ep.slug, ep));
        setEpisodes(fetchedEpisodes);
        setSpaces((spData as { spaces: CastLiveSpace[] }).spaces || []);
      })
      .finally(() => setLoadingEpisodes(false));

    return () => {
      vzAudioEngine.stopPodcastLoop();
      vzAudioEngine.releaseIdleAudioContext();
      rtcMemoryCollector.runPassiveMemorySweep();
      wsRef.current?.close();
    };
  }, []);

  // Support opening direct unlisted/public episode link (/cast/:slug or cast.vz.gay/e/:slug)
  useEffect(() => {
    if (!initialSlug) {
      setDirectEpisode(null);
      onVisibilityChange?.('public');
      return;
    }
    const clean = normalizeRoomCode(initialSlug);
    const applyDirectEpisode = (ep: CastEpisode) => {
      castEpisodeLruCache.set(ep.slug, ep);
      setDirectEpisode(ep);
      onVisibilityChange?.(ep.visibility);
      const seo = computeRtcSeoMetadata({
        hostname: window.location.hostname,
        pathname: window.location.pathname,
        view: 'cast',
        entityCode: ep.slug,
        activeVisibility: ep.visibility,
        episode: ep,
      });
      applyClientSeoMetadata(seo);
    };

    const cached = castEpisodeLruCache.get(clean);
    if (cached) {
      applyDirectEpisode(cached);
      return;
    }

    fetch(`/api/cast/episodes/${encodeURIComponent(clean)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { episode?: CastEpisode } | null) => {
        if (data?.episode) {
          applyDirectEpisode(data.episode);
        }
      })
      .catch(() => {});
  }, [initialSlug, onVisibilityChange]);

  // Playback ticker
  useEffect(() => {
    if (!isPlaying || !playingEpisode) return;
    const id = window.setInterval(() => {
      setPlayheadSec((prev) => {
        if (prev + playbackSpeed >= playingEpisode.durationSec) {
          setIsPlaying(false);
          vzAudioEngine.stopPodcastLoop();
          return playingEpisode.durationSec;
        }
        return prev + playbackSpeed;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [isPlaying, playingEpisode, playbackSpeed]);

  const handleSelectEpisode = (ep: CastEpisode) => {
    if (playingEpisode?.id === ep.id) {
      if (isPlaying) {
        setIsPlaying(false);
        vzAudioEngine.stopPodcastLoop();
      } else {
        setIsPlaying(true);
        vzAudioEngine.setVolume(volume);
        vzAudioEngine.setPlaybackRate(playbackSpeed);
        vzAudioEngine.startPodcastLoop(ep.synthSeed);
      }
      return;
    }

    setPlayingEpisode(ep);
    setPlayheadSec(0);
    setIsPlaying(true);
    vzAudioEngine.setVolume(volume);
    vzAudioEngine.setPlaybackRate(playbackSpeed);
    vzAudioEngine.startPodcastLoop(ep.synthSeed);

    fetch(`/api/cast/episodes/${encodeURIComponent(ep.id)}/play`, { method: 'POST' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { id?: string; plays?: number } | null) => {
        if (data?.id && typeof data.plays === 'number') {
          setEpisodes((prev) =>
            prev.map((item) => (item.id === data.id ? { ...item, plays: data.plays! } : item))
          );
        }
      })
      .catch(() => {});
  };

  const handleCycleSpeed = () => {
    const speeds: (1 | 1.25 | 1.5 | 2)[] = [1, 1.25, 1.5, 2];
    const next = speeds[(speeds.indexOf(playbackSpeed) + 1) % speeds.length];
    setPlaybackSpeed(next);
    vzAudioEngine.setPlaybackRate(next);
  };

  const categories = useMemo(() => {
    const set = new Set<string>(['Semua']);
    episodes.forEach((ep) => set.add(ep.category));
    return Array.from(set);
  }, [episodes]);

  const filteredEpisodes = useMemo(() => {
    const q = episodeSearch.trim().toLowerCase();
    return episodes.filter((ep) => {
      const catOk = categoryFilter === 'Semua' || ep.category === categoryFilter;
      const qOk =
        !q ||
        ep.title.toLowerCase().includes(q) ||
        ep.hostName.toLowerCase().includes(q) ||
        ep.showName.toLowerCase().includes(q);
      return catOk && qOk;
    });
  }, [episodes, episodeSearch, categoryFilter]);

  const requestOpenUpload = () => {
    if (!isAuthenticated) {
      setAuthPromptReason('episode');
      return;
    }
    setUploadOpen(true);
  };

  const requestOpenNewSpace = () => {
    if (!isAuthenticated) {
      setAuthPromptReason('space');
      return;
    }
    setNewSpaceOpen(true);
  };

  const handlePublishEpisode = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      setUploadOpen(false);
      setAuthPromptReason('episode');
      return;
    }
    if (epTitle.trim().length < 3) {
      setEpError('Judul episode wajib diisi (minimal 3 karakter).');
      return;
    }
    setEpError(null);
    setSubmittingEp(true);
    try {
      const finalSlug = epCustomSlug.trim() ? normalizeRoomCode(epCustomSlug) : epRandomSlug;
      const res = await authFetch('/api/cast/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: epTitle.trim(),
          slug: finalSlug,
          showName: epShow.trim(),
          category: epCategory,
          format: epFormat,
          visibility: epVisibility,
          description: epDesc.trim(),
          durationSec: 1540,
          fileSizeMb: 18.2,
        }),
      });
      const data = (await res.json()) as { episode?: CastEpisode; error?: string };
      if (!res.ok || !data.episode) {
        setEpError(data.error || 'Gagal menerbitkan episode.');
        return;
      }
      if (data.episode.visibility === 'public') {
        setEpisodes((prev) => [data.episode!, ...prev]);
      } else {
        setShareTarget({
          title: data.episode.title,
          slug: data.episode.slug,
          visibility: data.episode.visibility,
        });
      }
      setEpTitle('');
      setEpCustomSlug('');
      setEpRandomSlug(generateRandomSlug(8));
      setEpDesc('');
      setUploadOpen(false);
    } catch {
      setEpError('Koneksi ke server gagal.');
    } finally {
      setSubmittingEp(false);
    }
  };

  const openRssModal = async () => {
    setRssOpen(true);
    try {
      const res = await fetch('/api/cast/rss.xml');
      if (res.ok) {
        setRssXml(await res.text());
      }
    } catch {
      setRssXml('<!-- Gagal memuat XML RSS -->');
    }
  };

  const joinLiveSpace = useCallback(
    (space: CastLiveSpace, asHost = false) => {
      wsRef.current?.close();
      media.stopAllDevices();
      setActiveSpace(space);
      setMyRole(asHost ? 'host' : 'listener');
      setMyHandRaised(false);
      setSpaceChat([]);
      setActiveTab('live');
      vzAudioEngine.playChime('join');

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws/cast/${encodeURIComponent(space.id)}?clientId=${encodeURIComponent(clientIdRef.current)}&name=${encodeURIComponent(speakerDisplayName)}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as Record<string, unknown>;
          if (msg.type === 'chat') {
            const incoming: ChatMessage = {
              id: String(msg.id || Date.now()),
              senderId: String(msg.senderId || ''),
              senderName: String(msg.senderName || 'Pendengar'),
              text: String(msg.text || ''),
              timestamp: String(msg.timestamp || ''),
            };
            setSpaceChat((prev) =>
              prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
            );
          }
        } catch {
          // ignore
        }
      };
    },
    [media, speakerDisplayName]
  );

  const handleCreateLiveSpace = async (e: FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated) {
      setNewSpaceOpen(false);
      setAuthPromptReason('space');
      return;
    }
    if (spaceTitle.trim().length < 3) {
      setSpaceError('Judul ruang siaran minimal 3 karakter.');
      return;
    }
    setSpaceError(null);
    try {
      const finalSlug = spaceCustomSlug.trim() ? normalizeRoomCode(spaceCustomSlug) : spaceRandomSlug;
      const res = await authFetch('/api/cast/spaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: spaceTitle.trim(),
          slug: finalSlug,
          topic: spaceTopic.trim() || 'Diskusi Live · VZ Cast',
          isRecording: spaceRecord,
          visibility: spaceVisibility,
        }),
      });
      const data = (await res.json()) as { space?: CastLiveSpace; error?: string };
      if (!res.ok || !data.space) {
        setSpaceError(data.error || 'Gagal membuat ruang siaran.');
        return;
      }
      if (data.space.visibility === 'public') {
        setSpaces((prev) => [data.space!, ...prev]);
      }
      setNewSpaceOpen(false);
      setSpaceTitle('');
      setSpaceCustomSlug('');
      setSpaceRandomSlug(generateRandomSlug(8));
      setSpaceTopic('');
      joinLiveSpace(data.space, true);
    } catch {
      setSpaceError('Gagal menghubungi server siaran.');
    }
  };

  const handleRaiseHand = () => {
    const next = !myHandRaised;
    setMyHandRaised(next);
    if (next) {
      vzAudioEngine.playChime('hand');
      setHandQueue((prev) =>
        prev.some((q) => q.id === clientIdRef.current)
          ? prev
          : [...prev, { id: clientIdRef.current, name: speakerDisplayName }]
      );
    } else {
      setHandQueue((prev) => prev.filter((q) => q.id !== clientIdRef.current));
    }
  };

  const promoteToSpeaker = (person: { id: string; name: string }) => {
    if (!activeSpace) return;
    setHandQueue((prev) => prev.filter((q) => q.id !== person.id));
    if (person.id === clientIdRef.current) {
      setMyRole('speaker');
      setMyHandRaised(false);
    } else {
      const added: CastSpeaker = {
        id: person.id,
        name: person.name,
        role: 'speaker',
        micOn: false,
        isSpeaking: false,
        handRaised: false,
        accentColor: '#059669',
      };
      setActiveSpace((prev) =>
        prev && !prev.speakers.some((s) => s.id === added.id)
          ? { ...prev, speakers: [...prev.speakers, added] }
          : prev
      );
    }
    vzAudioEngine.playChime('join');
  };

  const handleSendSpaceChat = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = spaceChatText.trim();
    if (!trimmed) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'chat', text: trimmed }));
    } else {
      setSpaceChat((prev) => [
        ...prev,
        {
          id: `sc-${Date.now()}`,
          senderId: clientIdRef.current,
          senderName: speakerDisplayName,
          text: trimmed,
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    }
    setSpaceChatText('');
  };

  return (
    <div className={`max-w-[1200px] mx-auto px-4 sm:px-6 py-10 space-y-8 ${playingEpisode ? 'pb-28' : ''}`}>
      {/* Header + Segmented Mode Switch */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono text-blue-600 dark:text-blue-400">cast.vz.gay</span>
            <span aria-hidden="true">·</span>
            <span>Direktori Publik &amp; Siaran Audio Interaktif</span>
            <span aria-hidden="true">·</span>
            <span>Mendukung RSS 2.0</span>
          </div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            {lang === 'id' ? 'VZ Cast — Direktori Podcast & Siaran Live' : 'VZ Cast — Public Podcast Directory & Live Audio'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Mode layanan VZ Cast"
            className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#11141B] border border-slate-200 dark:border-[#232732]"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'episodes'}
              onClick={() => setActiveTab('episodes')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'episodes'
                  ? 'bg-white dark:bg-[#1E2330] text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Direktori Publik ({episodes.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'live'}
              onClick={() => setActiveTab('live')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'live'
                  ? 'bg-white dark:bg-[#1E2330] text-slate-900 dark:text-white'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Siaran Live ({spaces.length})
            </button>
          </div>
        </div>
      </div>

      {/* Direct Link Highlight Banner (for Unlisted/Direct Episode URLs) */}
      {directEpisode && (
        <div className="rounded-xl border border-blue-500/40 bg-blue-600/5 p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 dark:text-blue-400">
              {directEpisode.visibility === 'unlisted' ? <Link2 className="w-3.5 h-3.5" /> : <Globe className="w-3.5 h-3.5" />}
              <span>
                {directEpisode.visibility === 'unlisted'
                  ? 'Tautan Episode Tidak Publik (Tersembunyi dari Direktori & RSS)'
                  : 'Episode Terpilih'}
              </span>
            </span>
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              {directEpisode.title}
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">{directEpisode.description}</p>
          </div>
          <button
            type="button"
            onClick={() => handleSelectEpisode(directEpisode)}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Putar Episode Ini</span>
          </button>
        </div>
      )}

      {/* TAB 1: PUBLIC ON-DEMAND EPISODE DIRECTORY */}
      {activeTab === 'episodes' && (
        <div className="space-y-6">
          {/* Filter + Actions Toolbar */}
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#232732]">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={episodeSearch}
                  onChange={(e) => setEpisodeSearch(e.target.value)}
                  placeholder="Cari judul atau penyiar..."
                  aria-label="Cari episode podcast"
                  className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141B] text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {categories.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
                      categoryFilter === cat
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#171B24]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void openRssModal()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A1E28] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Rss className="w-3.5 h-3.5 text-amber-500" />
                <span>RSS Feed Publik</span>
              </button>

              <button
                type="button"
                onClick={requestOpenUpload}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Terbitkan Episode</span>
              </button>
            </div>
          </div>

          {/* Episode List */}
          {loadingEpisodes ? (
            <div className="space-y-4">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className="h-28 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-100 dark:bg-[#11141B] animate-pulse"
                />
              ))}
            </div>
          ) : filteredEpisodes.length === 0 ? (
            <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-10 text-center space-y-3">
              <p className="text-sm text-slate-500 dark:text-slate-400">
                Tidak ada episode publik yang cocok dengan pencarian Anda.
              </p>
              <button
                type="button"
                onClick={() => {
                  setEpisodeSearch('');
                  setCategoryFilter('Semua');
                }}
                className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Reset filter pencarian
              </button>
            </div>
          ) : (
            <div className="divide-y divide-slate-200 dark:divide-[#232732] rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] overflow-hidden">
              {filteredEpisodes.map((ep) => {
                const isCurrent = playingEpisode?.id === ep.id;
                return (
                  <article
                    key={ep.id}
                    className="p-5 flex flex-col sm:flex-row items-start gap-5 hover:bg-slate-50/70 dark:hover:bg-[#151923] transition-colors"
                  >
                    <div className="w-20 h-20 rounded-lg overflow-hidden border border-slate-200 dark:border-[#262B38] bg-[#0D1017] shrink-0">
                      <img
                        src={ep.coverUrl}
                        alt={`Sampul episode ${ep.title}`}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>

                    <div className="flex-1 min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-blue-600 dark:text-blue-400">{ep.showName}</span>
                        <span aria-hidden="true">·</span>
                        <span>{ep.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{ep.publishedAt}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatDurationClock(ep.durationSec)}</span>
                      </div>

                      <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white leading-snug">
                        {ep.title}
                      </h2>

                      <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 line-clamp-2">
                        {ep.description}
                      </p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-slate-500 dark:text-slate-400">
                        <span>Penyiar: {ep.hostName}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">
                          {ep.format} · {ep.fileSizeMb} MB
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{ep.plays.toLocaleString('id-ID')} putar</span>
                      </div>
                    </div>

                    <div className="shrink-0 self-start sm:self-center flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setShareTarget({
                            title: ep.title,
                            slug: ep.slug,
                            visibility: ep.visibility,
                          })
                        }
                        aria-label={`Bagikan ${ep.title}`}
                        className="p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2330] cursor-pointer"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectEpisode(ep)}
                        aria-label={`${isCurrent && isPlaying ? 'Jeda' : 'Dengarkan'} ${ep.title}`}
                        className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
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
      )}

      {/* TAB 2: INTERACTIVE LIVE AUDIO SPACES */}
      {activeTab === 'live' && (
        <div className="space-y-6">
          {!activeSpace ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <p className="text-sm text-slate-600 dark:text-slate-300">
                  Dengarkan diskusi suara secara langsung tanpa perlu login. Pemilik akun vz.gay dapat membuka panggung
                  siaran sendiri dan mengundang pendengar naik berbicara.
                </p>
                <button
                  type="button"
                  onClick={requestOpenNewSpace}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Mulai Siaran Live</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {spaces.map((sp) => (
                  <article
                    key={sp.id}
                    className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 flex flex-col justify-between gap-5"
                  >
                    <div className="space-y-3">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium text-rose-500 inline-flex items-center gap-1.5">
                          <Radio className="w-3.5 h-3.5" />
                          <span>Siaran Langsung · Publik</span>
                        </span>
                        <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {sp.listenersCount + sp.speakers.length} hadir
                        </span>
                      </div>

                      <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white leading-snug">
                        {sp.title}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">{sp.topic}</p>

                      <div className="flex flex-wrap items-center gap-2 pt-2 text-xs text-slate-600 dark:text-slate-300">
                        <span>Pembicara:</span>
                        {sp.speakers.map((s) => (
                          <span key={s.id} className="font-medium text-slate-900 dark:text-white">
                            {s.name}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-200 dark:border-[#232732] flex items-center justify-between gap-2">
                      <span className="text-xs text-slate-500 dark:text-slate-400">
                        {sp.isRecording ? 'Tersimpan sebagai arsip' : 'Siaran langsung'}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setShareTarget({
                              title: sp.title,
                              slug: sp.slug,
                              visibility: sp.visibility,
                            })
                          }
                          aria-label={`Bagikan ruang ${sp.title}`}
                          className="p-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1E2330] cursor-pointer"
                        >
                          <Share2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => joinLiveSpace(sp, false)}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                        >
                          <Headphones className="w-3.5 h-3.5" />
                          <span>Masuk Ruang</span>
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </>
          ) : (
            /* Active Live Space Stage */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-8 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#232732]">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                      <span className="text-rose-500 font-semibold">SIARAN LANGSUNG</span>
                      <span aria-hidden="true">·</span>
                      <span>{activeSpace.isRecording ? 'Rekaman Arsip Aktif' : 'Audio Langsung'}</span>
                    </div>
                    <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {activeSpace.title}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400">{activeSpace.topic}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      wsRef.current?.close();
                      media.stopAllDevices();
                      setActiveSpace(null);
                      vzAudioEngine.playChime('leave');
                    }}
                    className="px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                  >
                    Keluar Ruang
                  </button>
                </div>

                {media.notice && (
                  <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{media.notice}</span>
                  </div>
                )}

                {/* Speakers Grid */}
                <div className="space-y-3">
                  <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                    Panggung Pembicara ({activeSpace.speakers.length + (myRole !== 'listener' ? 1 : 0)})
                  </h3>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    {activeSpace.speakers.map((sp) => (
                      <div
                        key={sp.id}
                        className={`p-4 rounded-xl border text-center space-y-2 ${
                          sp.isSpeaking
                            ? 'border-blue-500 bg-blue-600/5'
                            : 'border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017]'
                        }`}
                      >
                        <div
                          className="w-12 h-12 mx-auto rounded-xl text-white font-display font-bold flex items-center justify-center"
                          style={{ backgroundColor: sp.accentColor }}
                        >
                          {sp.name
                            .split(' ')
                            .slice(0, 2)
                            .map((w) => w[0])
                            .join('')}
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {sp.name}
                          </p>
                          <p className="text-[11px] text-slate-500 dark:text-slate-400">
                            {sp.role === 'host' ? 'Host' : sp.role === 'co-host' ? 'Co-Host' : 'Pembicara'} ·{' '}
                            {sp.micOn ? 'Aktif' : 'Bisu'}
                          </p>
                        </div>
                      </div>
                    ))}

                    {myRole !== 'listener' && (
                      <div className="p-4 rounded-xl border border-blue-500 bg-blue-600/10 text-center space-y-2">
                        <div className="w-12 h-12 mx-auto rounded-xl bg-blue-600 text-white font-display font-bold flex items-center justify-center">
                          {user?.avatarInitials || 'TM'}
                        </div>
                        <div>
                          <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                            {speakerDisplayName} (Anda)
                          </p>
                          <p className="text-[11px] text-blue-600 dark:text-blue-400">
                            {myRole === 'host' ? 'Host' : 'Pembicara'} · {media.micOn ? 'Mic Aktif' : 'Bisu'}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                {/* Hand Raise Queue */}
                {handQueue.length > 0 && (
                  <div className="pt-4 border-t border-slate-200 dark:border-[#232732] space-y-2.5">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                      Antrean Angkat Tangan ({handQueue.length})
                    </h3>
                    <div className="space-y-2">
                      {handQueue.map((person) => (
                        <div
                          key={person.id}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#232732] text-xs"
                        >
                          <span className="font-medium text-slate-800 dark:text-slate-200">
                            {person.name} ingin berbicara di panggung
                          </span>
                          <button
                            type="button"
                            onClick={() => promoteToSpeaker(person)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors cursor-pointer"
                          >
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>Naikkan ke Panggung</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Stage Bottom Controls (Opt-In Microphone) */}
                <div className="pt-4 border-t border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-3">
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                    {activeSpace.listenersCount + (myRole === 'listener' ? 1 : 0)} pendengar menyimak
                  </span>

                  <div className="flex items-center gap-2">
                    {myRole === 'listener' ? (
                      <button
                        type="button"
                        onClick={handleRaiseHand}
                        className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                          myHandRaised
                            ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                            : 'border-slate-300 dark:border-[#2A303E] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#1A1E28]'
                        }`}
                      >
                        <Hand className="w-4 h-4" />
                        <span>{myHandRaised ? 'Batalkan Angkat Tangan' : 'Angkat Tangan untuk Bicara'}</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => void media.toggleMicrophone()}
                          className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                            media.micOn
                              ? 'border-blue-500 bg-blue-600/10 text-blue-500'
                              : 'border-slate-300 dark:border-[#2A303E] text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {media.micOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                          <span>{media.micOn ? 'Matikan Mikrofon' : 'Aktifkan Mikrofon'}</span>
                        </button>
                        {myRole === 'speaker' && (
                          <button
                            type="button"
                            onClick={() => {
                              setMyRole('listener');
                              media.stopAllDevices();
                            }}
                            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            <UserMinus className="w-3.5 h-3.5" />
                            <span>Turun ke Pendengar</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>

              {/* Live Space Listener Chat */}
              <aside className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] flex flex-col h-[460px]">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between">
                  <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                    Diskusi Pendengar
                  </h3>
                  <span className="text-xs text-slate-500">Langsung</span>
                </div>
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {spaceChat.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Kirim pertanyaan atau tanggapan langsung untuk penyiar di panggung.
                    </p>
                  ) : (
                    spaceChat.map((m) => (
                      <div key={m.id} className="space-y-0.5 text-xs sm:text-sm">
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <span className="font-medium text-slate-800 dark:text-slate-200">{m.senderName}</span>
                          <span className="font-mono">{m.timestamp}</span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-300 break-words">{m.text}</p>
                      </div>
                    ))
                  )}
                </div>
                <form
                  onSubmit={handleSendSpaceChat}
                  className="p-3 border-t border-slate-200 dark:border-[#232732] flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={spaceChatText}
                    onChange={(e) => setSpaceChatText(e.target.value)}
                    placeholder="Tulis tanggapan live..."
                    aria-label="Tulis pesan di ruang podcast live"
                    className="flex-1 px-3 py-2 text-xs sm:text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                  />
                  <button
                    type="submit"
                    aria-label="Kirim pesan ruang live"
                    className="p-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                  >
                    <Send className="w-4 h-4" />
                  </button>
                </form>
              </aside>
            </div>
          )}
        </div>
      )}

      {/* Persistent Audio Player Bar */}
      {playingEpisode && (
        <div
          data-testid="cast-audio-player"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 dark:border-[#232732] bg-white/95 dark:bg-[#0F1219]/95 backdrop-blur-md"
        >
          <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-3 flex flex-col sm:flex-row items-center gap-4">
            <div className="flex items-center justify-between gap-3 min-w-0 w-full sm:w-72 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <img
                  src={playingEpisode.coverUrl}
                  alt={playingEpisode.title}
                  referrerPolicy="no-referrer"
                  className="w-10 h-10 rounded-md object-cover border border-slate-200 dark:border-[#262B38]"
                />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                    {playingEpisode.title}
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                    {playingEpisode.showName} · {playingEpisode.format}
                  </p>
                </div>
              </div>
              <div className="flex md:hidden items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleCycleSpeed}
                  aria-label="Ubah kecepatan putar"
                  className="px-2 py-1 text-xs font-mono font-medium rounded-md border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {playbackSpeed}x
                </button>
                <button
                  type="button"
                  onClick={() => {
                    vzAudioEngine.stopPodcastLoop();
                    setIsPlaying(false);
                    setPlayingEpisode(null);
                  }}
                  aria-label="Tutup pemutar audio"
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 w-full flex flex-col gap-1">
              <div className="flex items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => setPlayheadSec((s) => Math.max(0, s - 15))}
                  aria-label="Mundur 15 detik"
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectEpisode(playingEpisode)}
                  aria-label={isPlaying ? 'Jeda pemutar' : 'Putar episode'}
                  className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setPlayheadSec((s) => Math.min(playingEpisode.durationSec, s + 30))}
                  aria-label="Maju 30 detik"
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <RotateCw className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-2.5 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                <span>{formatDurationClock(playheadSec)}</span>
                <input
                  type="range"
                  min={0}
                  max={playingEpisode.durationSec}
                  value={Math.floor(playheadSec)}
                  onChange={(e) => setPlayheadSec(Number(e.target.value))}
                  aria-label="Posisi pemutaran episode"
                  className="flex-1 accent-blue-600 h-1.5 cursor-pointer"
                />
                <span>{formatDurationClock(playingEpisode.durationSec)}</span>
              </div>
            </div>

            <div className="hidden md:flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={handleCycleSpeed}
                aria-label="Ubah kecepatan putar"
                className="px-2.5 py-1 text-xs font-mono font-medium rounded-md border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A1E28] cursor-pointer"
              >
                {playbackSpeed}x
              </button>
              <div className="flex items-center gap-1.5 w-24">
                <Volume2 className="w-4 h-4 text-slate-400 shrink-0" />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={volume}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setVolume(v);
                    vzAudioEngine.setVolume(v);
                  }}
                  aria-label="Volume audio"
                  className="w-full accent-blue-600 h-1 cursor-pointer"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  vzAudioEngine.stopPodcastLoop();
                  setIsPlaying(false);
                  setPlayingEpisode(null);
                }}
                aria-label="Tutup pemutar audio"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Auth0 SSO Required for Publishing / Hosting Podcast */}
      {authPromptReason && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Wajib masuk akun vz.gay"
          onClick={() => setAuthPromptReason(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <button
                type="button"
                onClick={() => setAuthPromptReason(null)}
                aria-label="Tutup dialog"
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                {authPromptReason === 'episode'
                  ? 'Masuk untuk Menerbitkan Episode Podcast'
                  : 'Masuk untuk Memulai Siaran Live'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Siapa saja dapat menjelajahi Direktori VZ Cast Publik dan mendengarkan episode tanpa login. Namun,
                untuk menerbitkan episode atau membuka ruang siaran podcast baru, Anda wajib masuk dengan akun{' '}
                <strong className="text-slate-900 dark:text-white">vz.gay (Auth0 SSO)</strong>.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => void login()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Masuk dengan Auth0</span>
              </button>
              <button
                type="button"
                onClick={() => void signup()}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>Daftar</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Share Cast Link */}
      {shareTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Bagikan tautan VZ Cast"
          onClick={() => setShareTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">Bagikan Tautan</h2>
              <button
                type="button"
                onClick={() => setShareTarget(null)}
                aria-label="Tutup dialog bagikan"
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">{shareTarget.title}</p>
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
              {shareTarget.visibility === 'public' ? (
                <Globe className="w-3.5 h-3.5 text-emerald-500" />
              ) : shareTarget.visibility === 'unlisted' ? (
                <Link2 className="w-3.5 h-3.5 text-blue-500" />
              ) : (
                <Lock className="w-3.5 h-3.5 text-amber-500" />
              )}
              <span>
                {shareTarget.visibility === 'public'
                  ? 'Publik · Tampil di direktori & RSS'
                  : shareTarget.visibility === 'unlisted'
                    ? 'Tidak Publik · Hanya dapat dibuka lewat tautan ini'
                    : 'Pribadi · Terkunci oleh pengaturan akses'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={buildCanonicalShareUrl('cast', shareTarget.slug)}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0D1017] font-mono text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(buildCanonicalShareUrl('cast', shareTarget.slug)).catch(() => {});
                  setCopiedShare(true);
                  window.setTimeout(() => setCopiedShare(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
              >
                {copiedShare ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedShare ? 'Tersalin' : 'Salin'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Publish Episode (Auth0 Authenticated Only) */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-ep-title"
          onClick={() => setUploadOpen(false)}
        >
          <form
            onSubmit={(e) => void handlePublishEpisode(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 id="upload-ep-title" className="font-display text-base font-bold text-slate-900 dark:text-white">
                Terbitkan Episode Podcast Baru
              </h2>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                aria-label="Tutup modal terbitkan episode"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="ep-title-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                Judul Episode
              </label>
              <input
                id="ep-title-input"
                type="text"
                required
                value={epTitle}
                onChange={(e) => {
                  setEpTitle(e.target.value);
                  setEpError(null);
                }}
                placeholder="Contoh: Obrolan Santai Desain Aplikasi Web"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ep-slug-input" className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Slug Kustom (opsional)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setEpCustomSlug('');
                    setEpRandomSlug(generateRandomSlug(8));
                  }}
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Acak Ulang ({epRandomSlug})
                </button>
              </div>
              <input
                id="ep-slug-input"
                type="text"
                value={epCustomSlug}
                onChange={(e) => setEpCustomSlug(e.target.value)}
                placeholder={`Kosongkan untuk kode acak 8 karakter (${epRandomSlug})`}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white placeholder:font-sans"
              />
              {buildSlugSuggestionFromTitle(epTitle) &&
                epCustomSlug.trim() !== buildSlugSuggestionFromTitle(epTitle) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Saran dari judul:</span>
                    <button
                      type="button"
                      onClick={() => setEpCustomSlug(buildSlugSuggestionFromTitle(epTitle))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-500/40 bg-blue-600/10 hover:bg-blue-600/20 text-blue-600 dark:text-blue-400 font-mono text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      <span>{buildSlugSuggestionFromTitle(epTitle)}</span>
                    </button>
                  </div>
                )}
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Pratinjau: {buildCanonicalShareUrl('cast', epCustomSlug.trim() ? normalizeRoomCode(epCustomSlug) : epRandomSlug)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Lebih aman menggunakan <strong>slug acak 8 karakter case-sensitive (A-Z, a-z, 0-9)</strong> daripada
                slug kustom agar tautan tidak mudah ditebak, kecuali slug kustom tidak bersifat umum.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Nama Acara</label>
                <input
                  type="text"
                  value={epShow}
                  onChange={(e) => setEpShow(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Kategori</label>
                <input
                  type="text"
                  value={epCategory}
                  onChange={(e) => setEpCategory(e.target.value)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Format Audio</label>
                <select
                  value={epFormat}
                  onChange={(e) => setEpFormat(e.target.value as 'OPUS' | 'M4A' | 'MP3')}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                >
                  <option value="OPUS">OPUS (Ringan &amp; Jernih)</option>
                  <option value="M4A">M4A / AAC</option>
                  <option value="MP3">MP3 Universal</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Visibilitas</label>
                <select
                  value={epVisibility}
                  onChange={(e) => setEpVisibility(e.target.value as LinkVisibility)}
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
                >
                  <option value="public">Publik (Direktori &amp; RSS)</option>
                  <option value="unlisted">Tidak Publik (Hanya Tautan)</option>
                  <option value="private">Pribadi (Wajib Login)</option>
                </select>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Deskripsi Singkat</label>
              <textarea
                rows={3}
                value={epDesc}
                onChange={(e) => setEpDesc(e.target.value)}
                placeholder="Ringkasan topik yang dibahas pada episode ini..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              />
            </div>

            {epError && <p className="text-xs text-rose-500">{epError}</p>}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submittingEp}
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
              >
                {submittingEp ? 'Menerbitkan...' : 'Terbitkan Episode'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Start Live Space (Auth0 Authenticated Only) */}
      {newSpaceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-space-title"
          onClick={() => setNewSpaceOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreateLiveSpace(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 id="new-space-title" className="font-display text-base font-bold text-slate-900 dark:text-white">
                Mulai Siaran Podcast Live
              </h2>
              <button
                type="button"
                onClick={() => setNewSpaceOpen(false)}
                aria-label="Tutup modal siaran baru"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Judul Siaran</label>
              <input
                type="text"
                required
                value={spaceTitle}
                onChange={(e) => setSpaceTitle(e.target.value)}
                placeholder="Contoh: Tanya Jawab Komunitas Pekan Ini"
                className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Slug Kustom (opsional)
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setSpaceCustomSlug('');
                    setSpaceRandomSlug(generateRandomSlug(8));
                  }}
                  className="text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Acak Ulang ({spaceRandomSlug})
                </button>
              </div>
              <input
                type="text"
                value={spaceCustomSlug}
                onChange={(e) => setSpaceCustomSlug(e.target.value)}
                placeholder={`Kosongkan untuk kode acak 8 karakter (${spaceRandomSlug})`}
                className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white placeholder:font-sans"
              />
              {buildSlugSuggestionFromTitle(spaceTitle) &&
                spaceCustomSlug.trim() !== buildSlugSuggestionFromTitle(spaceTitle) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">Saran dari judul:</span>
                    <button
                      type="button"
                      onClick={() => setSpaceCustomSlug(buildSlugSuggestionFromTitle(spaceTitle))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-blue-500/40 bg-blue-600/10 hover:bg-blue-600/20 text-blue-600 dark:text-blue-400 font-mono text-[11px] font-medium transition-colors cursor-pointer"
                    >
                      <span>{buildSlugSuggestionFromTitle(spaceTitle)}</span>
                    </button>
                  </div>
                )}
              <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Pratinjau: {buildCanonicalShareUrl('cast', spaceCustomSlug.trim() ? normalizeRoomCode(spaceCustomSlug) : spaceRandomSlug)}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Lebih aman menggunakan <strong>slug acak 8 karakter case-sensitive (A-Z, a-z, 0-9)</strong> daripada
                slug kustom agar tautan siaran tidak mudah ditebak, kecuali slug kustom tidak bersifat umum.
              </p>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Topik / Catatan</label>
              <input
                type="text"
                value={spaceTopic}
                onChange={(e) => setSpaceTopic(e.target.value)}
                placeholder="Diskusi Terbuka · VZ Cast"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Visibilitas Siaran</label>
              <select
                value={spaceVisibility}
                onChange={(e) => setSpaceVisibility(e.target.value as LinkVisibility)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              >
                <option value="public">Publik (Tampil di Direktori Siaran)</option>
                <option value="unlisted">Tidak Publik (Hanya Tautan)</option>
                <option value="private">Pribadi (Wajib Login)</option>
              </select>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={spaceRecord}
                onChange={(e) => setSpaceRecord(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Simpan rekaman siaran agar bisa diputar ulang</span>
            </label>

            {spaceError && <p className="text-xs text-rose-500">{spaceError}</p>}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setNewSpaceOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] text-xs font-medium text-slate-600 dark:text-slate-300 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
              >
                Buka Panggung Live
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: RSS 2.0 Feed XML (Public Episodes Only) */}
      {rssOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Feed RSS 2.0 Publik VZ Cast"
          onClick={() => setRssOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  Feed RSS 2.0 Publik (cast.vz.gay)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Hanya memuat episode berstatus Publik. Episode Tidak Publik &amp; Pribadi otomatis dikecualikan.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRssOpen(false)}
                aria-label="Tutup modal RSS"
                className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={`${window.location.origin}/api/cast/rss.xml`}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0D1017] font-mono text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(`${window.location.origin}/api/cast/rss.xml`).catch(() => {});
                  setCopiedRss(true);
                  window.setTimeout(() => setCopiedRss(false), 2000);
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
              >
                {copiedRss ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedRss ? 'Tersalin' : 'Salin URL'}</span>
              </button>
            </div>

            <pre className="max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0B0D11] p-4 font-mono text-[11px] text-slate-700 dark:text-slate-300 leading-relaxed">
              {rssXml || 'Memuat XML RSS...'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
