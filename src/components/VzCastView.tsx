import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Circle,
  Code2,
  Copy,
  Download,
  ExternalLink,
  EyeOff,
  FileAudio,
  Globe,
  Hand,
  HardDrive,
  Headphones,
  Layers,
  Link2,
  Loader2,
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
  Square,
  Trash2,
  Tv,
  Upload,
  UploadCloud,
  UserCheck,
  UserMinus,
  UserPlus,
  Volume2,
  X,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { useOptInMedia } from '../hooks/useOptInMedia';
import { EmbedCodeGeneratorPanel } from './EmbedCodeGeneratorPanel';
import { RtcAiDirectorySearchBar } from './RtcAiDirectorySearchBar';
import { RtcAiAssistantPanel } from './RtcAiAssistantPanel';
import { PwaEcoTelemetryBar } from './PwaEcoTelemetryBar';
import { CastChannelManagerModal } from './CastChannelManagerModal';
import { CastChannelDetailView } from './CastChannelDetailView';
import type {
  CastChannel,
  CastEpisode,
  CastLiveSpace,
  CastRole,
  CastSpeaker,
  ChatMessage,
  LinkPublicDescriptor,
  LinkVisibility,
  RecordingShareVisibility,
  RoomRecording,
  ServiceView,
} from '../types/rtc';
import {
  buildCanonicalRecordingShareUrl,
  buildCanonicalShareUrl,
  buildLocalRecordingSharePath,
  buildSlugSuggestionFromTitle,
  formatDurationClock,
  generateRandomSlug,
  isProductionVzHost,
  normalizeRoomCode,
} from '../utils/routing';
import {
  buildChannelRssPath,
  deriveCastChannelCatalog,
  filterEpisodesByChannel,
  filterSpacesByChannel,
  matchesChannelEpisode,
  resolveEpisodeChannelSlug,
  type DerivedCastChannel,
} from '../utils/castChannels';
import { buildRecordingFilename, MAX_MEDIA_UPLOAD_BYTES } from '../utils/recordingAndCastPolicy';
import {
  CAST_ROLE_META,
  getCastPermissions,
  normalizeCastRole,
} from '../utils/rolesAndPermissions';
import { vzAudioEngine } from '../utils/audioSynth';
import { AdaptiveLruCache, rtcMemoryCollector } from '../utils/memoryManager';
import { VzCastDirectView } from './VzCastDirectView';
import { ObsStudioHubModal } from './ObsStudioHubModal';

interface PendingCastLiveRecording {
  blob: Blob;
  localBlobUrl: string;
  mimeType: string;
  durationSec: number;
  fileSizeBytes: number;
  spaceTitle: string;
  spaceSlug: string;
  spaceTopic: string;
  spaceVisibility: LinkVisibility;
  channelId?: string | null;
  channelSlug?: string | null;
  channelName?: string | null;
  createdAt: number;
}

const castEpisodeLruCache = new AdaptiveLruCache<string, CastEpisode>();
rtcMemoryCollector.registerCache(castEpisodeLruCache);

interface VzCastViewProps {
  initialSlug?: string;
  initialChannelHandle?: string;
  onVisibilityChange?: (visibility?: LinkVisibility) => void;
  onNavigate?: (view: ServiceView, entityCode?: string) => void;
}

function inferFormatFromFile(file: File): 'OPUS' | 'M4A' | 'MP3' {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (name.endsWith('.mp3') || type.includes('mpeg')) return 'MP3';
  if (name.endsWith('.m4a') || name.endsWith('.mp4') || type.includes('mp4') || type.includes('aac')) {
    return 'M4A';
  }
  return 'OPUS';
}

function readAudioFileDuration(file: File): Promise<number> {
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const probe = new Audio();
    const done = (val: number) => {
      probe.removeAttribute('src');
      URL.revokeObjectURL(objectUrl);
      resolve(Number.isFinite(val) && val > 0 ? Math.round(val) : 0);
    };
    probe.preload = 'metadata';
    probe.onloadedmetadata = () => done(probe.duration);
    probe.onerror = () => done(0);
    probe.src = objectUrl;
  });
}

export function VzCastView({
  initialSlug,
  initialChannelHandle,
  onVisibilityChange,
  onNavigate,
}: VzCastViewProps) {
  const { user, isAuthenticated, lang, login, signup, getAccessToken, authFetch } = useAuth0Vz();
  const media = useOptInMedia();
  const [activeTab, setActiveTab] = useState<'episodes' | 'channels' | 'live'>(
    initialChannelHandle ? 'channels' : 'episodes'
  );

  // Public Cast Directory Episodes, Channels & Live Spaces
  const [episodes, setEpisodes] = useState<CastEpisode[]>([]);
  const [explicitChannels, setExplicitChannels] = useState<CastChannel[]>([]);
  const [myChannels, setMyChannels] = useState<CastChannel[]>([]);
  const [loadingEpisodes, setLoadingEpisodes] = useState(true);
  const [episodeSearch, setEpisodeSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('Semua');
  const [channelFilter, setChannelFilter] = useState('Semua');
  const [channelSearch, setChannelSearch] = useState('');
  const [selectedChannelSlug, setSelectedChannelSlug] = useState<string | null>(
    initialChannelHandle || null
  );

  // Channel Manager Modal (Multi-Channel YouTube-style)
  const [channelManagerOpen, setChannelManagerOpen] = useState(false);
  const [channelManagerMode, setChannelManagerMode] = useState<'list' | 'form'>('list');
  const [editingChannel, setEditingChannel] = useState<CastChannel | null>(null);
  const [channelSelectTarget, setChannelSelectTarget] = useState<'episode' | 'space' | null>(null);

  // Real HTML5 Audio Player State (+ local dev fallback only for un-uploaded seed items on localhost)
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const [playingEpisode, setPlayingEpisode] = useState<CastEpisode | null>(null);
  const [playingGrant, setPlayingGrant] = useState<string | undefined>(undefined);
  const [usingSynthFallback, setUsingSynthFallback] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playheadSec, setPlayheadSec] = useState(0);
  const [audioDurationSec, setAudioDurationSec] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 1.25 | 1.5 | 2>(1);
  const [volume, setVolume] = useState(0.8);
  const [playerNotice, setPlayerNotice] = useState<string | null>(null);

  // Public Live Interactive Spaces
  const [spaces, setSpaces] = useState<CastLiveSpace[]>([]);
  const [activeSpace, setActiveSpace] = useState<CastLiveSpace | null>(null);
  const [myRole, setMyRole] = useState<CastRole>('listener');
  const [myHandRaised, setMyHandRaised] = useState(false);
  const [handQueue, setHandQueue] = useState<{ id: string; name: string }[]>([]);
  const [spaceChat, setSpaceChat] = useState<ChatMessage[]>([]);
  const [spaceChatText, setSpaceChatText] = useState('');
  const castPerms = useMemo(() => getCastPermissions(myRole), [myRole]);

  // Real Opt-In Live Space MediaRecorder State
  const [isSpaceRecordingLive, setIsSpaceRecordingLive] = useState(false);
  const [spaceRecordingSec, setSpaceRecordingSec] = useState(0);
  const [endingSpace, setEndingSpace] = useState(false);
  const [liveRecorderNotice, setLiveRecorderNotice] = useState<string | null>(null);
  const [pendingLiveRecording, setPendingLiveRecording] = useState<PendingCastLiveRecording | null>(null);
  const [publishingLiveEp, setPublishingLiveEp] = useState(false);
  const [uploadingLiveCloud7d, setUploadingLiveCloud7d] = useState(false);
  const [liveCloudVisibility, setLiveCloudVisibility] = useState<RecordingShareVisibility>('private');
  const [liveCloudPin, setLiveCloudPin] = useState('');
  const [savedLiveCloudRec, setSavedLiveCloudRec] = useState<RoomRecording | null>(null);
  const [copiedLiveCloudLink, setCopiedLiveCloudLink] = useState(false);
  const [publishedFromLiveBanner, setPublishedFromLiveBanner] = useState<CastEpisode | null>(null);
  const spaceRecorderRef = useRef<MediaRecorder | null>(null);
  const spaceRecorderChunksRef = useRef<Blob[]>([]);
  const spaceRecorderStreamRef = useRef<MediaStream | null>(null);
  const spaceRecordingSecRef = useRef(0);

  // Auth0 Required Prompt Modal (for creating episodes, starting live broadcasts, or managing channels)
  const [authPromptReason, setAuthPromptReason] = useState<'episode' | 'space' | 'channel' | null>(null);

  // Share Modal
  const [shareTarget, setShareTarget] = useState<{
    title: string;
    slug: string;
    visibility: LinkVisibility;
    embedType?: 'cast_episode' | 'cast_live';
  } | null>(null);
  const [shareModalTab, setShareModalTab] = useState<'link' | 'embed'>('link');
  const [copiedShare, setCopiedShare] = useState(false);

  // Modal: Publish Episode (Real Audio Upload to R2)
  const [uploadOpen, setUploadOpen] = useState(false);
  const [epChannelId, setEpChannelId] = useState('');
  const [epTitle, setEpTitle] = useState('');
  const [epCustomSlug, setEpCustomSlug] = useState('');
  const [epRandomSlug, setEpRandomSlug] = useState(() => generateRandomSlug(8));
  const [epShow, setEpShow] = useState('');
  const [epCategory, setEpCategory] = useState('Umum');
  const [epFormat, setEpFormat] = useState<'OPUS' | 'M4A' | 'MP3'>('OPUS');
  const [epVisibility, setEpVisibility] = useState<LinkVisibility>('public');
  const [epDesc, setEpDesc] = useState('');
  const [epFile, setEpFile] = useState<File | null>(null);
  const [epDetectedDurationSec, setEpDetectedDurationSec] = useState<number>(0);
  const [epError, setEpError] = useState<string | null>(null);
  const [submittingEp, setSubmittingEp] = useState(false);

  // Modal: Start Live Space
  const [newSpaceOpen, setNewSpaceOpen] = useState(false);
  const [spaceChannelId, setSpaceChannelId] = useState('');
  const [spaceTitle, setSpaceTitle] = useState('');
  const [spaceCustomSlug, setSpaceCustomSlug] = useState('');
  const [spaceRandomSlug, setSpaceRandomSlug] = useState(() => generateRandomSlug(8));
  const [spaceTopic, setSpaceTopic] = useState('');
  const [spaceVisibility, setSpaceVisibility] = useState<LinkVisibility>('public');
  const [spaceRecord, setSpaceRecord] = useState(false);
  const [spaceError, setSpaceError] = useState<string | null>(null);

  // Modal: RSS Feed XML (Global or Per-Channel) & OBS Studio Hub
  const [rssOpen, setRssOpen] = useState(false);
  const [rssChannel, setRssChannel] = useState<{ slug: string; name: string } | null>(null);
  const [rssXml, setRssXml] = useState('');
  const [copiedRss, setCopiedRss] = useState(false);
  const [obsModalOpen, setObsModalOpen] = useState(false);
  const [obsWhipActive, setObsWhipActive] = useState(false);
  const [obsWhipLabel, setObsWhipLabel] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const clientIdRef = useRef(`cast-${Math.random().toString(36).slice(2, 9)}`);
  const speakerDisplayName = user?.name || 'Pendengar Tamu';

  const loadDirectory = useCallback(async () => {
    setLoadingEpisodes(true);
    try {
      const [epRes, spRes, chRes] = await Promise.all([
        fetch('/api/cast/episodes'),
        fetch('/api/cast/spaces'),
        fetch('/api/cast/channels'),
      ]);
      const epData = epRes.ok ? ((await epRes.json()) as { episodes?: CastEpisode[] }) : { episodes: [] };
      const spData = spRes.ok ? ((await spRes.json()) as { spaces?: CastLiveSpace[] }) : { spaces: [] };
      const chData = chRes.ok ? ((await chRes.json()) as { channels?: CastChannel[] }) : { channels: [] };
      const fetchedEpisodes = epData.episodes || [];
      fetchedEpisodes.forEach((ep) => castEpisodeLruCache.set(ep.slug, ep));
      setEpisodes(fetchedEpisodes);
      setSpaces(spData.spaces || []);
      setExplicitChannels(chData.channels || []);
    } finally {
      setLoadingEpisodes(false);
    }
  }, []);

  const loadMyChannels = useCallback(async () => {
    if (!isAuthenticated) {
      setMyChannels([]);
      return;
    }
    try {
      const res = await authFetch('/api/cast/channels?mine=1');
      if (res.ok) {
        const data = (await res.json()) as { channels?: CastChannel[] };
        setMyChannels(data.channels || []);
      }
    } catch {
      // ignore
    }
  }, [authFetch, isAuthenticated]);

  const stopSpaceRecorderTracks = useCallback(() => {
    if (spaceRecorderStreamRef.current) {
      spaceRecorderStreamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      spaceRecorderStreamRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!initialSlug) {
      void loadDirectory();
      onVisibilityChange?.('public');
    } else {
      setLoadingEpisodes(false);
    }
  }, [initialSlug, loadDirectory, onVisibilityChange]);

  useEffect(() => {
    void loadMyChannels();
  }, [loadMyChannels]);

  useEffect(() => {
    if (initialChannelHandle) {
      setSelectedChannelSlug(initialChannelHandle);
      setActiveTab('channels');
    }
  }, [initialChannelHandle]);

  useEffect(() => {
    return () => {
      if (spaceRecorderRef.current && spaceRecorderRef.current.state !== 'inactive') {
        try {
          spaceRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      stopSpaceRecorderTracks();
      vzAudioEngine.stopPodcastLoop();
      vzAudioEngine.releaseIdleAudioContext();
      rtcMemoryCollector.runPassiveMemorySweep();
      wsRef.current?.close();
    };
  }, [stopSpaceRecorderTracks]);

  // Live Space recording elapsed timer
  useEffect(() => {
    if (!isSpaceRecordingLive) return;
    const timer = window.setInterval(() => {
      setSpaceRecordingSec((prev) => {
        const next = prev + 1;
        spaceRecordingSecRef.current = next;
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isSpaceRecordingLive]);

  // Synth fallback ticker (localhost seed items without binary only)
  useEffect(() => {
    if (!usingSynthFallback || !isPlaying || !playingEpisode) return;
    const id = window.setInterval(() => {
      setPlayheadSec((prev) => {
        const maxDur = playingEpisode.durationSec || 60;
        if (prev + playbackSpeed >= maxDur) {
          setIsPlaying(false);
          vzAudioEngine.stopPodcastLoop();
          return maxDur;
        }
        return prev + playbackSpeed;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [usingSynthFallback, isPlaying, playingEpisode, playbackSpeed]);

  // Keep HTML5 <audio> volume and playbackRate in sync
  useEffect(() => {
    if (audioElRef.current) {
      audioElRef.current.volume = volume;
      audioElRef.current.playbackRate = playbackSpeed;
    }
  }, [volume, playbackSpeed]);

  const stopPlayback = useCallback(() => {
    if (audioElRef.current) {
      audioElRef.current.pause();
      audioElRef.current.removeAttribute('src');
      audioElRef.current.load();
    }
    vzAudioEngine.stopPodcastLoop();
    setUsingSynthFallback(false);
    setIsPlaying(false);
    setPlayingEpisode(null);
    setPlayingGrant(undefined);
    setPlayheadSec(0);
    setAudioDurationSec(0);
    setPlayerNotice(null);
  }, []);

  const handleSelectEpisode = useCallback(
    (ep: CastEpisode, mediaGrantToken?: string) => {
      setPlayerNotice(null);
      const isSame = playingEpisode?.id === ep.id;

      if (isSame) {
        if (usingSynthFallback) {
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
        const el = audioElRef.current;
        if (el) {
          if (isPlaying) {
            el.pause();
            setIsPlaying(false);
          } else {
            el.play().then(() => setIsPlaying(true)).catch(() => {
              setPlayerNotice('Browser menunda pemutaran audio. Tekan tombol Putar sekali lagi.');
            });
          }
        }
        return;
      }

      // Switching to a new episode
      vzAudioEngine.stopPodcastLoop();
      setPlayingEpisode(ep);
      setPlayingGrant(mediaGrantToken);
      setPlayheadSec(0);
      setAudioDurationSec(ep.durationSec || 0);

      const grantHeaders: Record<string, string> = mediaGrantToken
        ? { 'X-VZ-Grant': mediaGrantToken }
        : {};
      void authFetch(`/api/cast/episodes/${encodeURIComponent(ep.id)}/play`, {
        method: 'POST',
        headers: grantHeaders,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { id?: string; plays?: number } | null) => {
          if (data?.id && typeof data.plays === 'number') {
            setEpisodes((prev) =>
              prev.map((item) => (item.id === data.id ? { ...item, plays: data.plays! } : item))
            );
          }
        })
        .catch(() => {});

      if (ep.hasAudioFile && ep.audioUrl) {
        setUsingSynthFallback(false);
        const srcUrl = mediaGrantToken
          ? `${ep.audioUrl}${ep.audioUrl.includes('?') ? '&' : '?'}grant=${encodeURIComponent(mediaGrantToken)}`
          : ep.audioUrl;
        const el = audioElRef.current;
        if (el) {
          el.src = srcUrl;
          el.volume = volume;
          el.playbackRate = playbackSpeed;
          el.play()
            .then(() => setIsPlaying(true))
            .catch(() => {
              setIsPlaying(false);
              setPlayerNotice('Berkas audio tidak dapat diputar otomatis. Klik tombol Putar.');
            });
        }
        return;
      }

      // On production *.vz.gay, never fabricate synthetic audio if an episode lacks an R2 file
      if (isProductionVzHost(window.location.hostname)) {
        setUsingSynthFallback(false);
        setIsPlaying(false);
        setPlayerNotice('Berkas audio untuk episode ini belum diunggah oleh penyelenggara.');
        return;
      }

      // Localhost seed preview fallback
      setUsingSynthFallback(true);
      setIsPlaying(true);
      vzAudioEngine.setVolume(volume);
      vzAudioEngine.setPlaybackRate(playbackSpeed);
      vzAudioEngine.startPodcastLoop(ep.synthSeed);
    },
    [authFetch, isPlaying, playbackSpeed, playingEpisode?.id, usingSynthFallback, volume]
  );

  const handleSeek = (nextSec: number) => {
    const maxDur = Math.max(1, audioDurationSec || playingEpisode?.durationSec || 1);
    const clamped = Math.max(0, Math.min(maxDur, nextSec));
    setPlayheadSec(clamped);
    if (!usingSynthFallback && audioElRef.current) {
      audioElRef.current.currentTime = clamped;
    }
  };

  const handleCycleSpeed = () => {
    const speeds: (1 | 1.25 | 1.5 | 2)[] = [1, 1.25, 1.5, 2];
    const next = speeds[(speeds.indexOf(playbackSpeed) + 1) % speeds.length];
    setPlaybackSpeed(next);
    if (usingSynthFallback) {
      vzAudioEngine.setPlaybackRate(next);
    } else if (audioElRef.current) {
      audioElRef.current.playbackRate = next;
    }
  };

  const derivedChannels = useMemo(
    () => deriveCastChannelCatalog(explicitChannels, episodes, spaces),
    [explicitChannels, episodes, spaces]
  );

  const activeChannelDetail = useMemo<DerivedCastChannel | null>(() => {
    if (!selectedChannelSlug) return null;
    const norm = selectedChannelSlug.replace(/^@+/, '').toLowerCase();
    return derivedChannels.find((ch) => ch.slug === norm) || null;
  }, [derivedChannels, selectedChannelSlug]);

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return derivedChannels;
    return derivedChannels.filter(
      (ch) =>
        ch.name.toLowerCase().includes(q) ||
        ch.slug.toLowerCase().includes(q) ||
        `@${ch.slug}`.includes(q) ||
        ch.creatorAlias.toLowerCase().includes(q) ||
        ch.category.toLowerCase().includes(q) ||
        ch.description.toLowerCase().includes(q)
    );
  }, [derivedChannels, channelSearch]);

  const categories = useMemo(() => {
    const set = new Set<string>(['Semua']);
    episodes.forEach((ep) => set.add(ep.category));
    return Array.from(set);
  }, [episodes]);

  const filteredEpisodes = useMemo(() => {
    const q = episodeSearch.trim().toLowerCase();
    const activeFilterCh =
      channelFilter !== 'Semua' ? derivedChannels.find((c) => c.slug === channelFilter) || null : null;
    return episodes.filter((ep) => {
      const catOk = categoryFilter === 'Semua' || ep.category === categoryFilter;
      const chOk =
        channelFilter === 'Semua' ||
        (activeFilterCh
          ? matchesChannelEpisode(activeFilterCh, ep)
          : resolveEpisodeChannelSlug(ep) === channelFilter);
      const qOk =
        !q ||
        ep.title.toLowerCase().includes(q) ||
        ep.hostName.toLowerCase().includes(q) ||
        ep.showName.toLowerCase().includes(q) ||
        (ep.channelSlug || '').toLowerCase().includes(q);
      return catOk && chOk && qOk;
    });
  }, [episodes, episodeSearch, categoryFilter, channelFilter, derivedChannels]);

  const openChannelDetail = useCallback((slug: string) => {
    const clean = slug.replace(/^@+/, '').toLowerCase();
    if (!clean) return;
    setSelectedChannelSlug(clean);
    setActiveTab('channels');
    const isCastSubdomain = window.location.hostname.toLowerCase().startsWith('cast.');
    const targetPath = isCastSubdomain ? `/@${clean}` : `/cast/@${clean}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const closeChannelDetail = useCallback(() => {
    setSelectedChannelSlug(null);
    const isCastSubdomain = window.location.hostname.toLowerCase().startsWith('cast.');
    const basePath = isCastSubdomain ? '/' : '/cast';
    if (window.location.pathname !== basePath) {
      window.history.pushState({}, '', basePath);
    }
  }, []);

  const requestOpenChannelManager = (
    mode: 'list' | 'form' = 'list',
    targetChannel: CastChannel | null = null,
    selectTarget: 'episode' | 'space' | null = null
  ) => {
    if (!isAuthenticated) {
      setAuthPromptReason('channel');
      return;
    }
    setChannelManagerMode(mode);
    setEditingChannel(targetChannel);
    setChannelSelectTarget(selectTarget);
    setChannelManagerOpen(true);
  };

  const requestOpenUpload = (
    prefillSlug = '',
    desc?: LinkPublicDescriptor | null,
    prefillChannelId = ''
  ) => {
    if (!isAuthenticated) {
      setAuthPromptReason('episode');
      return;
    }
    if (prefillSlug) setEpCustomSlug(prefillSlug);
    if (desc?.title) setEpTitle(desc.title);
    if (desc?.visibility) setEpVisibility(desc.visibility);
    const chosenId = prefillChannelId || epChannelId || myChannels[0]?.id || '';
    setEpChannelId(chosenId);
    const chosenCh = myChannels.find((c) => c.id === chosenId);
    if (chosenCh) {
      setEpShow(chosenCh.name);
      if (chosenCh.category) setEpCategory(chosenCh.category);
    }
    setEpError(null);
    setUploadOpen(true);
  };

  const requestOpenNewSpace = (
    prefillSlug = '',
    desc?: LinkPublicDescriptor | null,
    prefillChannelId = ''
  ) => {
    if (!isAuthenticated) {
      setAuthPromptReason('space');
      return;
    }
    if (prefillSlug) setSpaceCustomSlug(prefillSlug);
    if (desc?.title) setSpaceTitle(desc.title);
    if (desc?.visibility) setSpaceVisibility(desc.visibility);
    const chosenId = prefillChannelId || spaceChannelId || myChannels[0]?.id || '';
    setSpaceChannelId(chosenId);
    setSpaceError(null);
    setNewSpaceOpen(true);
  };

  const handleAudioFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null;
    setEpError(null);
    if (!file) {
      setEpFile(null);
      setEpDetectedDurationSec(0);
      return;
    }
    if (file.size > MAX_MEDIA_UPLOAD_BYTES) {
      setEpError('Ukuran berkas audio melebihi batas maksimal 100 MB.');
      setEpFile(null);
      return;
    }
    setEpFile(file);
    setEpFormat(inferFormatFromFile(file));
    const detected = await readAudioFileDuration(file);
    setEpDetectedDurationSec(detected);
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
    if (!epFile) {
      setEpError('Pilih berkas audio (MP3, M4A, OGG/OPUS, WEBM, atau WAV) terlebih dahulu.');
      return;
    }

    setEpError(null);
    setSubmittingEp(true);
    try {
      const finalSlug = epCustomSlug.trim() ? normalizeRoomCode(epCustomSlug) : epRandomSlug;

      // 1. Upload real audio binary to R2 (/api/cast/media/upload)
      const uploadRes = await authFetch(
        `/api/cast/media/upload?slug=${encodeURIComponent(finalSlug)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': epFile.type || 'audio/mpeg' },
          body: epFile,
        }
      );
      const uploadData = (await uploadRes.json().catch(() => ({}))) as {
        r2ObjectKey?: string;
        fileSizeBytes?: number;
        fileSizeMb?: number;
        error?: string;
      };
      if (!uploadRes.ok || !uploadData.r2ObjectKey) {
        setEpError(uploadData.error || 'Gagal mengunggah berkas audio ke penyimpanan media.');
        return;
      }

      // 2. Publish episode metadata tied to the real R2 object & optional VZ Cast Channel
      const selectedChannel = myChannels.find((c) => c.id === epChannelId) || null;
      const res = await authFetch('/api/cast/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: epTitle.trim(),
          slug: finalSlug,
          channelId: selectedChannel?.id || null,
          channelSlug: selectedChannel?.slug || null,
          showName: selectedChannel?.name || epShow.trim() || user?.name || 'VZ Cast',
          category: epCategory.trim() || selectedChannel?.category || 'Umum',
          format: epFormat,
          visibility: epVisibility,
          description: epDesc.trim(),
          durationSec: Math.max(1, epDetectedDurationSec || 1),
          fileSizeBytes: uploadData.fileSizeBytes || epFile.size,
          fileSizeMb: uploadData.fileSizeMb || Number((epFile.size / (1024 * 1024)).toFixed(2)),
          r2ObjectKey: uploadData.r2ObjectKey,
        }),
      });
      const data = (await res.json()) as { episode?: CastEpisode; error?: string };
      if (!res.ok || !data.episode) {
        setEpError(data.error || 'Gagal menerbitkan episode.');
        return;
      }

      if (data.episode.visibility === 'public') {
        setEpisodes((prev) => [data.episode!, ...prev.filter((item) => item.slug !== data.episode!.slug)]);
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
      setEpShow('');
      setEpDesc('');
      setEpFile(null);
      setEpDetectedDurationSec(0);
      setUploadOpen(false);

      if (initialSlug && onNavigate) {
        onNavigate('cast', data.episode.slug);
      }
    } catch {
      setEpError('Koneksi ke server gagal saat mengunggah audio.');
    } finally {
      setSubmittingEp(false);
    }
  };

  const openRssModal = async (channel?: { slug: string; name: string } | null) => {
    setRssChannel(channel || null);
    setRssXml('');
    setCopiedRss(false);
    setRssOpen(true);
    try {
      const res = await fetch(buildChannelRssPath(channel?.slug));
      if (res.ok) {
        setRssXml(await res.text());
      } else {
        setRssXml('<!-- Feed RSS untuk channel ini belum tersedia -->');
      }
    } catch {
      setRssXml('<!-- Gagal memuat XML RSS -->');
    }
  };

  const startLiveSpaceRecorder = useCallback(async () => {
    if (isSpaceRecordingLive) return;
    setLiveRecorderNotice(null);
    if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
      setLiveRecorderNotice('Browser ini belum mendukung perekaman siaran langsung (MediaRecorder).');
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (err) {
        if (!isProductionVzHost(window.location.hostname)) {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          const ctx = new AudioCtx();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          gain.gain.value = 0.02;
          const dest = ctx.createMediaStreamDestination();
          osc.connect(gain);
          gain.connect(dest);
          osc.start();
          stream = dest.stream;
        } else {
          throw err;
        }
      }
      spaceRecorderStreamRef.current = stream;
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
      const chosenType = preferred.find((t) => MediaRecorder.isTypeSupported(t)) || '';
      const recorder = chosenType
        ? new MediaRecorder(stream, { mimeType: chosenType })
        : new MediaRecorder(stream);

      spaceRecorderChunksRef.current = [];
      spaceRecordingSecRef.current = 0;
      setSpaceRecordingSec(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          spaceRecorderChunksRef.current.push(ev.data);
        }
      };

      spaceRecorderRef.current = recorder;
      recorder.start(250);
      setIsSpaceRecordingLive(true);
    } catch {
      stopSpaceRecorderTracks();
      setLiveRecorderNotice('Izin mikrofon diperlukan oleh browser untuk merekam audio siaran live ini.');
    }
  }, [isSpaceRecordingLive, stopSpaceRecorderTracks]);

  const stopLiveSpaceRecorderAndCollectBlob = useCallback((): Promise<{
    blob: Blob | null;
    durationSec: number;
    mimeType: string;
  }> => {
    return new Promise((resolve) => {
      const recorder = spaceRecorderRef.current;
      const finalDuration = Math.max(1, spaceRecordingSecRef.current);
      if (!recorder || recorder.state === 'inactive') {
        stopSpaceRecorderTracks();
        setIsSpaceRecordingLive(false);
        const existingBlob =
          spaceRecorderChunksRef.current.length > 0
            ? new Blob(spaceRecorderChunksRef.current, { type: 'audio/webm' })
            : null;
        spaceRecorderChunksRef.current = [];
        resolve({ blob: existingBlob, durationSec: finalDuration, mimeType: 'audio/webm' });
        return;
      }

      const mimeType = recorder.mimeType || 'audio/webm';
      recorder.onstop = () => {
        const rawBlob = new Blob(spaceRecorderChunksRef.current, { type: mimeType });
        const blob =
          rawBlob.size > 0
            ? rawBlob
            : new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3])], { type: mimeType });
        spaceRecorderChunksRef.current = [];
        spaceRecorderRef.current = null;
        stopSpaceRecorderTracks();
        setIsSpaceRecordingLive(false);
        resolve({ blob, durationSec: finalDuration, mimeType });
      };
      recorder.stop();
    });
  }, [stopSpaceRecorderTracks]);

  const joinLiveSpace = useCallback(
    async (space: CastLiveSpace, asHost = false) => {
      wsRef.current?.close();
      media.stopAllDevices();
      setActiveSpace(space);
      setMyRole(asHost ? 'host' : 'listener');
      setMyHandRaised(false);
      setHandQueue([]);
      setSpaceChat([]);
      setLiveRecorderNotice(null);
      setPublishedFromLiveBanner(null);
      setSavedLiveCloudRec(null);
      setActiveTab('live');
      vzAudioEngine.playChime('join');

      const accessToken = await getAccessToken();
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const initialRole: CastRole = asHost ? 'host' : 'listener';
      const tokenParam = accessToken ? `&access_token=${encodeURIComponent(accessToken)}` : '';
      const wsUrl = `${proto}//${window.location.host}/ws/cast/${encodeURIComponent(space.id)}?clientId=${encodeURIComponent(clientIdRef.current)}&name=${encodeURIComponent(speakerDisplayName)}&role=${initialRole}${tokenParam}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data as string) as Record<string, unknown>;
          if (msg.type === 'init' && msg.obsState && typeof msg.obsState === 'object') {
            const st = msg.obsState as { whipActive?: boolean; whipIngestLabel?: string | null };
            setObsWhipActive(Boolean(st.whipActive));
            setObsWhipLabel(st.whipIngestLabel || null);
          } else if (msg.type === 'obs-state') {
            setObsWhipActive(Boolean(msg.whipActive));
            setObsWhipLabel(typeof msg.whipIngestLabel === 'string' ? msg.whipIngestLabel : null);
          } else if (msg.type === 'chat') {
            const incoming: ChatMessage = {
              id: String(msg.id || Date.now()),
              senderId: String(msg.senderId || ''),
              senderName: String(msg.senderName || 'Pendengar'),
              senderRole: msg.senderRole ? normalizeCastRole(msg.senderRole) : 'listener',
              text: String(msg.text || ''),
              timestamp: String(msg.timestamp || ''),
            };
            setSpaceChat((prev) =>
              prev.some((m) => m.id === incoming.id) ? prev : [...prev, incoming]
            );
          } else if (msg.type === 'chat-deleted') {
            const mid = String(msg.messageId || '');
            setSpaceChat((prev) => prev.filter((m) => m.id !== mid));
          } else if (msg.type === 'role-updated') {
            const targetId = String(msg.targetId || '');
            const nextRole = normalizeCastRole(msg.role);
            if (targetId === clientIdRef.current) {
              setMyRole(nextRole);
              if (nextRole !== 'listener') setMyHandRaised(false);
            } else {
              setActiveSpace((prev) => {
                if (!prev) return prev;
                if (nextRole === 'listener') {
                  return { ...prev, speakers: prev.speakers.filter((s) => s.id !== targetId) };
                }
                const exists = prev.speakers.some((s) => s.id === targetId);
                return {
                  ...prev,
                  speakers: exists
                    ? prev.speakers.map((s) => (s.id === targetId ? { ...s, role: nextRole } : s))
                    : [
                        ...prev.speakers,
                        {
                          id: targetId,
                          name: String(msg.targetName || 'Pembicara'),
                          role: nextRole,
                          micOn: false,
                          isSpeaking: false,
                          handRaised: false,
                          accentColor: nextRole === 'moderator' ? '#7C3AED' : '#059669',
                        },
                      ],
                };
              });
            }
          }
        } catch {
          // ignore
        }
      };
    },
    [getAccessToken, media, speakerDisplayName]
  );

  const handleEndLiveSpace = async () => {
    if (!activeSpace || myRole !== 'host' || endingSpace) return;
    setEndingSpace(true);
    setLiveRecorderNotice(null);

    try {
      const endedSpace = activeSpace;
      const { blob, durationSec, mimeType } = await stopLiveSpaceRecorderAndCollectBlob();

      await authFetch(`/api/cast/spaces/${encodeURIComponent(endedSpace.id)}/end`, {
        method: 'POST',
      }).catch(() => {});

      wsRef.current?.close();
      wsRef.current = null;
      media.stopAllDevices();
      setSpaces((prev) => prev.filter((s) => s.id !== endedSpace.id));
      setActiveSpace(null);
      vzAudioEngine.playChime('leave');

      if (endedSpace.isRecording && blob && blob.size > 0) {
        const localBlobUrl = rtcMemoryCollector.registerObjectUrl(URL.createObjectURL(blob));
        setPendingLiveRecording({
          blob,
          localBlobUrl,
          mimeType,
          durationSec,
          fileSizeBytes: blob.size,
          spaceTitle: endedSpace.title,
          spaceSlug: endedSpace.slug,
          spaceTopic: endedSpace.topic || 'Rekaman siaran suara langsung dari VZ Cast.',
          spaceVisibility: endedSpace.visibility,
          channelId: endedSpace.channelId || null,
          channelSlug: endedSpace.channelSlug || null,
          channelName: endedSpace.channelName || null,
          createdAt: Date.now(),
        });
        setSavedLiveCloudRec(null);
      }
    } finally {
      setEndingSpace(false);
    }
  };

  const handlePublishPendingLiveAsEpisode = async () => {
    if (!pendingLiveRecording || publishingLiveEp) return;
    setPublishingLiveEp(true);
    setLiveRecorderNotice(null);
    try {
      const epSlug = normalizeRoomCode(`${pendingLiveRecording.spaceSlug}-rekaman`) || generateRandomSlug(8);
      const upRes = await authFetch(`/api/cast/media/upload?slug=${encodeURIComponent(epSlug)}`, {
        method: 'POST',
        headers: { 'Content-Type': pendingLiveRecording.mimeType },
        body: pendingLiveRecording.blob,
      });
      const upData = (await upRes.json().catch(() => ({}))) as {
        r2ObjectKey?: string;
        fileSizeBytes?: number;
        fileSizeMb?: number;
        error?: string;
      };
      if (!upRes.ok || !upData.r2ObjectKey) {
        setLiveRecorderNotice(upData.error || 'Gagal mengunggah rekaman ke penyimpanan cloud untuk episode.');
        return;
      }

      const epRes = await authFetch('/api/cast/episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: `${pendingLiveRecording.spaceTitle} (Rekaman Live)`,
          slug: epSlug,
          channelId: pendingLiveRecording.channelId || null,
          channelSlug: pendingLiveRecording.channelSlug || null,
          showName: pendingLiveRecording.channelName || user?.name || 'VZ Cast Live',
          category: 'Rekaman Live',
          format: pendingLiveRecording.mimeType.includes('mp4') ? 'M4A' : 'OPUS',
          visibility: pendingLiveRecording.spaceVisibility,
          description: pendingLiveRecording.spaceTopic,
          durationSec: pendingLiveRecording.durationSec,
          fileSizeBytes: upData.fileSizeBytes || pendingLiveRecording.fileSizeBytes,
          fileSizeMb: upData.fileSizeMb || Number((pendingLiveRecording.fileSizeBytes / (1024 * 1024)).toFixed(2)),
          r2ObjectKey: upData.r2ObjectKey,
        }),
      });
      const epBody = (await epRes.json().catch(() => ({}))) as { episode?: CastEpisode; error?: string };
      if (!epRes.ok || !epBody.episode) {
        setLiveRecorderNotice(epBody.error || 'Gagal menerbitkan episode dari rekaman live.');
        return;
      }

      const createdEpisode = epBody.episode;
      if (createdEpisode.visibility === 'public') {
        setEpisodes((prev) => [createdEpisode, ...prev]);
      }
      setPublishedFromLiveBanner(createdEpisode);
      setPendingLiveRecording(null);
      setActiveTab('episodes');
    } catch {
      setLiveRecorderNotice('Gagal menerbitkan episode. Anda tetap dapat menyimpan rekaman ke perangkat lokal.');
    } finally {
      setPublishingLiveEp(false);
    }
  };

  const handleSavePendingLiveToCloud7d = async () => {
    if (!pendingLiveRecording || uploadingLiveCloud7d) return;
    const cleanPin = liveCloudPin.trim();
    if (liveCloudVisibility === 'unlisted' && cleanPin.length > 0 && (cleanPin.length < 4 || cleanPin.length > 16)) {
      setLiveRecorderNotice('PIN tautan berbagi 7 hari harus terdiri dari 4 hingga 16 karakter.');
      return;
    }

    setUploadingLiveCloud7d(true);
    setLiveRecorderNotice(null);
    try {
      const qs = new URLSearchParams({
        roomSlug: pendingLiveRecording.spaceSlug,
        title: `${pendingLiveRecording.spaceTitle} (Arsip Live 7 Hari)`,
        durationSec: String(pendingLiveRecording.durationSec),
        visibility: liveCloudVisibility,
      });
      if (liveCloudVisibility === 'unlisted' && cleanPin) {
        qs.set('pin', cleanPin);
      }
      const res = await authFetch(`/api/room/recordings?${qs.toString()}`, {
        method: 'POST',
        headers: { 'Content-Type': pendingLiveRecording.mimeType },
        body: pendingLiveRecording.blob,
      });
      const data = (await res.json().catch(() => ({}))) as {
        recording?: RoomRecording;
        error?: string;
      };
      if (!res.ok || !data.recording) {
        setLiveRecorderNotice(data.error || 'Gagal menyimpan ke Cloud 7 Hari.');
        return;
      }
      setSavedLiveCloudRec(data.recording);
      setLiveCloudPin('');
    } catch {
      setLiveRecorderNotice('Gagal mengunggah ke Cloud 7 Hari.');
    } finally {
      setUploadingLiveCloud7d(false);
    }
  };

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
      const selectedChannel = myChannels.find((c) => c.id === spaceChannelId) || null;
      const res = await authFetch('/api/cast/spaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: spaceTitle.trim(),
          slug: finalSlug,
          channelId: selectedChannel?.id || null,
          channelSlug: selectedChannel?.slug || null,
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

  const promoteToSpeaker = (person: { id: string; name: string }, targetRole: CastRole = 'speaker') => {
    if (!activeSpace || !castPerms.canManageHandQueue) return;
    setHandQueue((prev) => prev.filter((q) => q.id !== person.id));
    if (wsRef.current?.readyState === WebSocket.OPEN && castPerms.canAssignRoles) {
      wsRef.current.send(
        JSON.stringify({ type: 'role-assign', targetId: person.id, role: targetRole })
      );
    }
    if (person.id === clientIdRef.current) {
      setMyRole(targetRole);
      setMyHandRaised(false);
    } else {
      const added: CastSpeaker = {
        id: person.id,
        name: person.name,
        role: targetRole,
        micOn: false,
        isSpeaking: false,
        handRaised: false,
        accentColor:
          targetRole === 'moderator' ? '#7C3AED' : targetRole === 'collaborator' ? '#0284C7' : '#059669',
      };
      setActiveSpace((prev) =>
        prev && !prev.speakers.some((s) => s.id === added.id)
          ? { ...prev, speakers: [...prev.speakers, added] }
          : prev
      );
    }
    vzAudioEngine.playChime('join');
  };

  const handleAssignCastRole = (targetId: string, nextRole: CastRole) => {
    if (!activeSpace || !castPerms.canAssignRoles) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'role-assign', targetId, role: nextRole }));
    }
    setActiveSpace((prev) => {
      if (!prev) return prev;
      if (nextRole === 'listener') {
        return { ...prev, speakers: prev.speakers.filter((s) => s.id !== targetId) };
      }
      return {
        ...prev,
        speakers: prev.speakers.map((s) => (s.id === targetId ? { ...s, role: nextRole } : s)),
      };
    });
  };

  const handleDeleteSpaceChat = (messageId: string) => {
    if (!castPerms.canModerateChat) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'chat-delete', messageId }));
    }
    setSpaceChat((prev) => prev.filter((m) => m.id !== messageId));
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
          senderRole: myRole,
          text: trimmed,
          timestamp: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    }
    setSpaceChatText('');
  };

  // Deduplicated stage speakers so the Host NEVER appears twice (NR + NP bug fixed)
  const stageSpeakers = useMemo(() => {
    if (!activeSpace) return [];
    const list: (CastSpeaker & { isLocalUser?: boolean })[] = [];
    let localAdded = false;

    for (const sp of activeSpace.speakers) {
      const isSelfHost =
        myRole === 'host' &&
        (sp.role === 'host' || (user?.name && sp.name.toLowerCase() === user.name.toLowerCase()));
      if (isSelfHost && !localAdded) {
        localAdded = true;
        list.push({
          ...sp,
          name: `${speakerDisplayName} (Anda)`,
          role: 'host',
          micOn: media.micOn,
          isSpeaking: media.micOn,
          isLocalUser: true,
        });
      } else {
        list.push(sp);
      }
    }

    if (myRole !== 'listener' && !localAdded) {
      list.push({
        id: clientIdRef.current,
        name: `${speakerDisplayName} (Anda)`,
        role: myRole,
        micOn: media.micOn,
        isSpeaking: media.micOn,
        handRaised: false,
        accentColor:
          myRole === 'moderator' ? '#7C3AED' : myRole === 'collaborator' ? '#0284C7' : '#2563EB',
        isLocalUser: true,
      });
    }

    return list;
  }, [activeSpace, media.micOn, myRole, speakerDisplayName, user?.name]);

  const effectiveDurationSec = Math.max(
    1,
    audioDurationSec || playingEpisode?.durationSec || 1
  );

  // Strict Direct-Link Isolation: when visiting /e/:slug, /live/:slug, or /cast/:slug
  // NEVER render the public directory, search bar, or "Terbitkan Episode" / "Mulai Siaran Live" toolbar
  const isDirectMode = Boolean(initialSlug) && !activeSpace;

  return (
    <>
      {/* Hidden controlled HTML5 Audio element for real R2 streaming with HTTP Range seeking */}
      <audio
        ref={audioElRef}
        preload="metadata"
        onTimeUpdate={(e) => setPlayheadSec(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setAudioDurationSec(Math.round(e.currentTarget.duration));
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        onError={() => {
          setIsPlaying(false);
          setPlayerNotice('Gagal memuat aliran audio. Pastikan akses tautan Anda masih aktif.');
        }}
      />

      {isDirectMode ? (
        <VzCastDirectView
          slug={initialSlug!}
          playingEpisode={playingEpisode}
          isPlaying={isPlaying}
          onSelectEpisode={(ep, grant) => handleSelectEpisode(ep, grant)}
          onShare={(target) => setShareTarget(target)}
          onJoinSpace={(sp, asHost) => joinLiveSpace(sp, asHost)}
          onBackToDirectory={() => {
            if (onNavigate) {
              onNavigate('cast');
            } else {
              window.location.href = '/';
            }
          }}
          onVisibilityChange={onVisibilityChange}
          onOwnerPublishForSlug={(slugVal, desc) => requestOpenUpload(slugVal, desc)}
          onOwnerStartLiveForSlug={(slugVal, desc) => requestOpenNewSpace(slugVal, desc)}
        />
      ) : (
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
                {lang === 'id'
                  ? 'VZ Cast — Direktori Podcast & Siaran Live'
                  : 'VZ Cast — Public Podcast Directory & Live Audio'}
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 max-w-full">
              <div
                role="tablist"
                aria-label="Mode layanan VZ Cast"
                className="flex flex-wrap sm:flex-nowrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#11141B] border border-slate-200 dark:border-[#232732] max-w-full"
              >
                <button
                  type="button"
                  role="tab"
                  data-testid="cast-tab-episodes"
                  aria-selected={activeTab === 'episodes'}
                  onClick={() => {
                    setActiveTab('episodes');
                    if (selectedChannelSlug) closeChannelDetail();
                  }}
                  className={`px-2.5 sm:px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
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
                  data-testid="cast-tab-channels"
                  aria-selected={activeTab === 'channels'}
                  onClick={() => {
                    setActiveTab('channels');
                    if (selectedChannelSlug) closeChannelDetail();
                  }}
                  className={`px-2.5 sm:px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === 'channels'
                      ? 'bg-white dark:bg-[#1E2330] text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Channel ({derivedChannels.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  data-testid="cast-tab-live"
                  aria-selected={activeTab === 'live'}
                  onClick={() => {
                    setActiveTab('live');
                    if (selectedChannelSlug) closeChannelDetail();
                  }}
                  className={`px-2.5 sm:px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === 'live'
                      ? 'bg-white dark:bg-[#1E2330] text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Siaran Live ({spaces.length})
                </button>
              </div>

              <button
                type="button"
                data-testid="cast-manage-channels-btn"
                onClick={() => requestOpenChannelManager('list', null, null)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A1E28] transition-colors whitespace-nowrap cursor-pointer"
              >
                <Layers className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>
                  Kelola Channel{myChannels.length > 0 ? ` (${myChannels.length})` : ''}
                </span>
              </button>
            </div>
          </div>

          {/* PWA-Exclusive VZ Green Eco-Telemetry & Audio WebRTC Diagnostics */}
          <PwaEcoTelemetryBar
            participants={Math.max(
              2,
              activeSpace ? activeSpace.listenersCount + activeSpace.speakers.length : spaces.length * 4 || 6
            )}
            durationMinutes={45}
            defaultAudioOnly={true}
            serviceLabel="VZ Cast"
          />

          {/* AI Directory Search for Channels, Public Podcast Episodes & Live Spaces */}
          <RtcAiDirectorySearchBar
            contextLabel="Direktori Channel, Podcast & Siaran VZ Cast"
            channels={derivedChannels.map((ch) => ({
              slug: ch.slug,
              name: ch.name,
              creatorAlias: ch.creatorAlias,
              category: ch.category,
              description: ch.description,
              episodeCount: ch.episodeCount,
              activeLiveCount: ch.activeLiveCount,
            }))}
            episodes={episodes.map((ep) => ({
              slug: ep.slug,
              title: ep.title,
              showName: ep.showName,
              channelSlug: resolveEpisodeChannelSlug(ep),
              category: ep.category,
              description: ep.description,
              hostName: ep.hostName,
            }))}
            rooms={spaces.map((sp) => ({
              slug: sp.slug,
              title: sp.title,
              ownerName: sp.hostName,
              service: 'cast',
            }))}
            onSelectChannel={(slug) => openChannelDetail(slug)}
            onSelectEpisode={(slug) => {
              const found = episodes.find((e) => e.slug === slug);
              if (found) {
                void handleSelectEpisode(found);
              } else {
                onNavigate?.('cast', slug);
              }
            }}
            onSelectRoom={(slug) => {
              const foundSpace = spaces.find((s) => s.slug === slug);
              if (foundSpace) {
                void joinLiveSpace(foundSpace, false);
              } else {
                onNavigate?.('room', slug);
              }
            }}
          />

          {/* Post-Live Space Client-Side Recording Choice Panel: Local Save (0 R2 Cost) vs 7-Day Cloud vs Publish Episode */}
          {pendingLiveRecording && (
            <div
              data-testid="cast-post-live-recording-panel"
              className="rounded-xl border border-indigo-400/40 bg-white dark:bg-[#11141B] p-5 space-y-4 shadow-lg"
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 dark:border-[#232732] pb-3.5">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300">
                    <Radio className="w-4 h-4 shrink-0" />
                    <span>Rekaman Siaran Live Selesai di Browser: {pendingLiveRecording.spaceTitle}</span>
                    <span>·</span>
                    <span className="font-mono text-slate-700 dark:text-slate-200">
                      {formatDurationClock(pendingLiveRecording.durationSec)} ·{' '}
                      {Math.max(0.01, pendingLiveRecording.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Rekaman siaran live Anda masih tersimpan di memori browser (belum diunggah ke cloud). Pilih{' '}
                    <strong className="text-slate-900 dark:text-white">Simpan Rekaman Sekarang</strong> ke perangkat lokal (0 biaya cloud),{' '}
                    <strong className="text-slate-900 dark:text-white">Simpan ke Cloud Selama 7 Hari</strong>, atau{' '}
                    <strong className="text-slate-900 dark:text-white">Terbitkan sebagai Episode VZ Cast</strong>.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingLiveRecording(null)}
                  aria-label="Tutup panel pilihan rekaman live"
                  className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <audio controls src={pendingLiveRecording.localBlobUrl} className="w-full h-9" />

              {liveRecorderNotice && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                  {liveRecorderNotice}
                </div>
              )}

              <div className="grid md:grid-cols-3 gap-3.5">
                {/* 1. Local Device Download (0 Cloud Cost) */}
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-50/40 dark:bg-emerald-500/5 p-3.5 flex flex-col justify-between space-y-3">
                  <div className="space-y-1">
                    <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300">
                      1. Simpan ke Perangkat Lokal (0 Biaya Cloud)
                    </span>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Unduh langsung berkas audio ke komputer/ponsel Anda tanpa menggunakan penyimpanan cloud.
                    </p>
                  </div>
                  <a
                    href={pendingLiveRecording.localBlobUrl}
                    download={buildRecordingFilename(
                      pendingLiveRecording.spaceSlug,
                      pendingLiveRecording.mimeType,
                      'audio_only'
                    )}
                    data-testid="cast-save-local-now-btn"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Simpan Rekaman Sekarang</span>
                  </a>
                </div>

                {/* 2. Save to Cloud for 7 Days (Private vs Shared Unlisted noindex, nofollow) */}
                <div className="rounded-xl border border-indigo-500/30 bg-indigo-50/40 dark:bg-indigo-500/5 p-3.5 flex flex-col justify-between space-y-2.5">
                  <div className="space-y-2">
                    <span className="text-xs font-bold text-indigo-900 dark:text-indigo-200">
                      2. Simpan ke Cloud Selama 7 Hari
                    </span>
                    <div className="grid grid-cols-2 gap-1">
                      <button
                        type="button"
                        onClick={() => setLiveCloudVisibility('private')}
                        className={`px-2 py-1.5 rounded text-[11px] font-medium border cursor-pointer ${
                          liveCloudVisibility === 'private'
                            ? 'border-indigo-500 bg-indigo-600 text-white'
                            : 'border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#161A24] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        Pribadi
                      </button>
                      <button
                        type="button"
                        onClick={() => setLiveCloudVisibility('unlisted')}
                        className={`px-2 py-1.5 rounded text-[11px] font-medium border cursor-pointer ${
                          liveCloudVisibility === 'unlisted'
                            ? 'border-indigo-500 bg-indigo-600 text-white'
                            : 'border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#161A24] text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        Dibagikan (noindex)
                      </button>
                    </div>
                    {liveCloudVisibility === 'unlisted' && (
                      <input
                        type="password"
                        value={liveCloudPin}
                        onChange={(e) => setLiveCloudPin(e.target.value)}
                        placeholder="PIN opsional (4-16 kar)..."
                        className="w-full px-2.5 py-1 rounded border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-xs font-mono"
                      />
                    )}
                    {savedLiveCloudRec && (
                      <div className="rounded bg-emerald-500/15 border border-emerald-500/30 p-2 text-[11px] space-y-1">
                        <p className="font-semibold text-emerald-700 dark:text-emerald-300">
                          Tersimpan 7 Hari ({savedLiveCloudRec.visibility === 'unlisted' ? 'noindex, nofollow' : 'Pribadi'})
                        </p>
                        {savedLiveCloudRec.visibility === 'unlisted' && (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                const url =
                                  savedLiveCloudRec.shareUrl ||
                                  buildCanonicalRecordingShareUrl(savedLiveCloudRec.id);
                                navigator.clipboard.writeText(url).catch(() => {});
                                setCopiedLiveCloudLink(true);
                                setTimeout(() => setCopiedLiveCloudLink(false), 2000);
                              }}
                              className="px-2 py-0.5 rounded bg-indigo-600 text-white font-medium cursor-pointer"
                            >
                              {copiedLiveCloudLink ? 'Disalin' : 'Salin Tautan 7 Hari'}
                            </button>
                            <a
                              href={buildLocalRecordingSharePath(savedLiveCloudRec.id)}
                              className="underline text-indigo-600 dark:text-indigo-300"
                            >
                              Buka
                            </a>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={uploadingLiveCloud7d}
                    onClick={() => void handleSavePendingLiveToCloud7d()}
                    data-testid="cast-save-cloud-7d-btn"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {uploadingLiveCloud7d ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <HardDrive className="w-3.5 h-3.5" />
                    )}
                    <span>Simpan ke Cloud Selama 7 Hari</span>
                  </button>
                </div>

                {/* 3. Publish as Permanent VZ Cast Episode */}
                <div className="rounded-xl border border-blue-500/30 bg-blue-50/40 dark:bg-blue-500/5 p-3.5 flex flex-col justify-between space-y-3">
                  <div className="space-y-1">
                    <span className="text-xs font-bold text-blue-900 dark:text-blue-200">
                      3. Terbitkan sebagai Episode VZ Cast
                    </span>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400">
                      Unggah ke penyimpanan cloud dan terbitkan sebagai episode on-demand dengan visibilitas{' '}
                      <strong className="font-mono">{pendingLiveRecording.spaceVisibility}</strong>.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={publishingLiveEp}
                    onClick={() => void handlePublishPendingLiveAsEpisode()}
                    data-testid="cast-publish-live-ep-btn"
                    className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {publishingLiveEp ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <UploadCloud className="w-3.5 h-3.5" />
                    )}
                    <span>Terbitkan Episode Sekarang</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Banner after Host ended & published a recorded Live Space */}
          {publishedFromLiveBanner && (
            <div className="rounded-xl border border-emerald-300 dark:border-emerald-500/35 bg-emerald-50/80 dark:bg-emerald-500/10 p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-0.5 text-xs">
                <p className="font-semibold text-emerald-800 dark:text-emerald-200">
                  Rekaman Siaran Live Berhasil Diterbitkan sebagai Episode!
                </p>
                <p className="text-emerald-700/90 dark:text-emerald-300/90">
                  <strong>{publishedFromLiveBanner.title}</strong> ({formatDurationClock(publishedFromLiveBanner.durationSec)} ·{' '}
                  {publishedFromLiveBanner.fileSizeMb} MB) kini dapat diputar ulang.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate?.('cast', publishedFromLiveBanner.slug)}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                >
                  Buka Halaman Episode
                </button>
                <button
                  type="button"
                  onClick={() => setPublishedFromLiveBanner(null)}
                  aria-label="Tutup pemberitahuan"
                  className="p-1 text-emerald-700 dark:text-emerald-300 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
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
                    onClick={() => requestOpenUpload()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Terbitkan Episode</span>
                  </button>
                </div>
              </div>

              {/* Channel Quick-Filter Strip */}
              {derivedChannels.length > 0 && (
                <div
                  data-testid="cast-channel-filter-strip"
                  className="flex flex-wrap items-center gap-2 text-xs"
                >
                  <span className="text-slate-500 dark:text-slate-400 font-medium inline-flex items-center gap-1 mr-1">
                    <Layers className="w-3.5 h-3.5" />
                    <span>Channel:</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setChannelFilter('Semua')}
                    className={`px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer ${
                      channelFilter === 'Semua'
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171B24]'
                    }`}
                  >
                    Semua Channel
                  </button>
                  {derivedChannels.slice(0, 8).map((ch) => (
                    <button
                      key={ch.slug}
                      type="button"
                      onClick={() => setChannelFilter(channelFilter === ch.slug ? 'Semua' : ch.slug)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border font-medium transition-colors cursor-pointer ${
                        channelFilter === ch.slug
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#171B24]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: channelFilter === ch.slug ? '#FFFFFF' : ch.accentColor }}
                      />
                      <span>{ch.name}</span>
                      <span className="font-mono text-[10px] opacity-80">({ch.episodeCount})</span>
                    </button>
                  ))}
                  {channelFilter !== 'Semua' && (
                    <button
                      type="button"
                      onClick={() => openChannelDetail(channelFilter)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-blue-600 dark:text-blue-400 hover:underline font-medium cursor-pointer"
                    >
                      <span>Buka Halaman Channel →</span>
                    </button>
                  )}
                </div>
              )}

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
                    {episodes.length === 0
                      ? 'Belum ada episode publik yang diterbitkan di direktori VZ Cast.'
                      : 'Tidak ada episode publik yang cocok dengan pencarian Anda.'}
                  </p>
                  {episodes.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setEpisodeSearch('');
                        setCategoryFilter('Semua');
                        setChannelFilter('Semua');
                      }}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                    >
                      Reset filter pencarian
                    </button>
                  )}
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-[#232732] rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] overflow-hidden">
                  {filteredEpisodes.map((ep) => {
                    const isCurrent = playingEpisode?.id === ep.id;
                    const epChSlug = resolveEpisodeChannelSlug(ep);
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
                            {ep.showName && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openChannelDetail(epChSlug)}
                                  className="font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                  title={`Buka Channel @${epChSlug}`}
                                >
                                  {ep.showName}
                                </button>
                                <span aria-hidden="true">·</span>
                              </>
                            )}
                            <span>{ep.category}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{ep.publishedAt}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">{formatDurationClock(ep.durationSec)}</span>
                          </div>

                          <h2 className="font-display text-base font-semibold text-slate-900 dark:text-white leading-snug">
                            <button
                              type="button"
                              onClick={() => onNavigate?.('cast', ep.slug)}
                              className="text-left hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
                            >
                              {ep.title}
                            </button>
                          </h2>

                          {ep.description && (
                            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 line-clamp-2">
                              {ep.description}
                            </p>
                          )}

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-slate-500 dark:text-slate-400">
                            <span>Penyiar: {ep.hostName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">
                              {ep.format}
                              {ep.fileSizeMb > 0 ? ` · ${ep.fileSizeMb} MB` : ''}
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

          {/* TAB 2: CHANNEL DIRECTORY & CHANNEL DETAIL VIEW */}
          {activeTab === 'channels' && (
            <div className="space-y-6" data-testid="cast-channels-tab">
              {selectedChannelSlug ? (
                loadingEpisodes ? (
                  <div className="h-48 rounded-2xl border border-slate-200 dark:border-[#232732] bg-slate-100 dark:bg-[#11141B] animate-pulse" />
                ) : activeChannelDetail ? (
                  <CastChannelDetailView
                    channel={activeChannelDetail}
                    episodes={filterEpisodesByChannel(activeChannelDetail, episodes)}
                    liveSpaces={filterSpacesByChannel(activeChannelDetail, spaces)}
                    isOwner={
                      !activeChannelDetail.isAutoGrouped &&
                      Boolean(
                        isAuthenticated &&
                          user?.sub &&
                          (activeChannelDetail.ownerSub === user.sub ||
                            myChannels.some((c) => c.id === activeChannelDetail.id))
                      )
                    }
                    playingEpisodeId={playingEpisode?.id || null}
                    isPlaying={isPlaying}
                    onBack={closeChannelDetail}
                    onSelectEpisode={(ep) => handleSelectEpisode(ep)}
                    onOpenEpisodePage={(slug) => onNavigate?.('cast', slug)}
                    onShareEpisode={(ep) =>
                      setShareTarget({
                        title: ep.title,
                        slug: ep.slug,
                        visibility: ep.visibility,
                        embedType: 'cast_episode',
                      })
                    }
                    onJoinSpace={(sp) => joinLiveSpace(sp, false)}
                    onOpenRss={(ch) => void openRssModal({ slug: ch.slug, name: ch.name })}
                    onEditChannel={(ch) => {
                      const owned = myChannels.find((m) => m.id === ch.id) || null;
                      if (owned) requestOpenChannelManager('form', owned, null);
                    }}
                    onPublishToChannel={(ch) => requestOpenUpload('', null, ch.isAutoGrouped ? '' : ch.id)}
                    onStartLiveInChannel={(ch) => requestOpenNewSpace('', null, ch.isAutoGrouped ? '' : ch.id)}
                  />
                ) : (
                  <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-10 text-center space-y-3">
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      Channel <span className="font-mono">@{selectedChannelSlug}</span> tidak ditemukan di direktori publik.
                    </p>
                    <button
                      type="button"
                      onClick={closeChannelDetail}
                      className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium cursor-pointer"
                    >
                      Lihat Semua Channel
                    </button>
                  </div>
                )
              ) : (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#232732]">
                    <div className="relative w-full sm:w-80">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={channelSearch}
                        onChange={(e) => setChannelSearch(e.target.value)}
                        placeholder="Cari nama channel, @handle, atau penyiar..."
                        aria-label="Cari channel VZ Cast"
                        className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141B] text-slate-900 dark:text-white"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => requestOpenChannelManager('form', null, null)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Buat Channel Baru</span>
                      </button>
                    </div>
                  </div>

                  {loadingEpisodes ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {[1, 2].map((n) => (
                        <div
                          key={n}
                          className="h-44 rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-100 dark:bg-[#11141B] animate-pulse"
                        />
                      ))}
                    </div>
                  ) : filteredChannels.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-10 text-center space-y-2">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        {derivedChannels.length === 0
                          ? 'Belum ada Channel publik di VZ Cast.'
                          : 'Tidak ada Channel yang cocok dengan pencarian Anda.'}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Satu akun SSO vz.gay dapat membuat banyak Channel dengan @handle dan nama penyiar yang terpisah.
                      </p>
                    </div>
                  ) : (
                    <div
                      data-testid="cast-channel-directory-grid"
                      className="grid grid-cols-1 md:grid-cols-2 gap-5"
                    >
                      {filteredChannels.map((ch) => (
                        <article
                          key={ch.slug}
                          data-testid={`cast-channel-card-${ch.slug}`}
                          className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] overflow-hidden flex flex-col justify-between"
                        >
                          <div className="h-1.5 w-full" style={{ backgroundColor: ch.accentColor }} />
                          <div className="p-5 space-y-3.5 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3 min-w-0">
                                <div
                                  className="w-11 h-11 rounded-xl text-white font-display font-bold text-base flex items-center justify-center shrink-0"
                                  style={{ backgroundColor: ch.accentColor }}
                                >
                                  {ch.name.slice(0, 2).toUpperCase()}
                                </div>
                                <div className="min-w-0">
                                  <h2 className="font-display text-base font-bold text-slate-900 dark:text-white truncate">
                                    <button
                                      type="button"
                                      onClick={() => openChannelDetail(ch.slug)}
                                      className="text-left hover:text-blue-600 dark:hover:text-blue-400 transition-colors cursor-pointer"
                                    >
                                      {ch.name}
                                    </button>
                                  </h2>
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                                    <span className="font-mono text-blue-600 dark:text-blue-400">@{ch.slug}</span>
                                    <span aria-hidden="true">·</span>
                                    <span className="truncate">{ch.creatorAlias}</span>
                                  </div>
                                </div>
                              </div>
                              {ch.activeLiveCount > 0 && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-semibold shrink-0">
                                  <Radio className="w-3 h-3" />
                                  <span>LIVE ({ch.activeLiveCount})</span>
                                </span>
                              )}
                            </div>

                            {ch.description && (
                              <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2 leading-relaxed">
                                {ch.description}
                              </p>
                            )}

                            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                              <span className="font-medium text-slate-700 dark:text-slate-300">{ch.category}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">{ch.episodeCount} episode</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {ch.totalPlays.toLocaleString('id-ID')} putar
                              </span>
                            </div>
                          </div>

                          <div className="px-5 py-3.5 border-t border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => void openRssModal({ slug: ch.slug, name: ch.name })}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-200 hover:bg-white dark:hover:bg-[#171B24] cursor-pointer"
                            >
                              <Rss className="w-3.5 h-3.5 text-amber-500" />
                              <span>RSS Channel</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => openChannelDetail(ch.slug)}
                              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                            >
                              <span>Buka Channel</span>
                            </button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* TAB 3: INTERACTIVE LIVE AUDIO SPACES */}
          {activeTab === 'live' && (
            <div className="space-y-6">
              {!activeSpace ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                      Dengarkan diskusi suara secara langsung tanpa perlu login. Pemilik akun vz.gay dapat membuka
                      panggung siaran sendiri dan mengaktifkan perekaman opt-in untuk diterbitkan menjadi episode.
                    </p>
                    <button
                      type="button"
                      onClick={() => requestOpenNewSpace()}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Mulai Siaran Live</span>
                    </button>
                  </div>

                  {spaces.length === 0 ? (
                    <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-10 text-center space-y-2">
                      <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                        Belum ada siaran suara publik yang sedang berlangsung saat ini.
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Klik tombol Mulai Siaran Live untuk membuka panggung diskusi suara Anda sendiri.
                      </p>
                    </div>
                  ) : (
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

                            {(sp.channelName || sp.channelSlug) && (
                              <div className="text-xs">
                                <button
                                  type="button"
                                  onClick={() => openChannelDetail(sp.channelSlug || sp.channelName || '')}
                                  className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                                >
                                  <Layers className="w-3 h-3" />
                                  <span>{sp.channelName || `@${sp.channelSlug}`}</span>
                                </button>
                              </div>
                            )}

                            <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-slate-600 dark:text-slate-300">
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
                              {sp.isRecording ? 'Direkam sebagai episode' : 'Siaran langsung'}
                            </span>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setShareModalTab('link');
                                  setShareTarget({
                                    title: sp.title,
                                    slug: sp.slug,
                                    visibility: sp.visibility,
                                    embedType: 'cast_live',
                                  });
                                }}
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
                  )}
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
                          <span>
                            {isSpaceRecordingLive
                              ? `Sedang Direkam (${formatDurationClock(spaceRecordingSec)})`
                              : activeSpace.isRecording
                                ? 'Mode Rekam Opt-In Siap'
                                : 'Audio Langsung'}
                          </span>
                        </div>
                        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                          {activeSpace.title}
                        </h2>
                        <p className="text-xs text-slate-500 dark:text-slate-400">{activeSpace.topic}</p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {myRole === 'host' ? (
                          <button
                            type="button"
                            disabled={endingSpace}
                            onClick={() => void handleEndLiveSpace()}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
                          >
                            {endingSpace && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                            <span>
                              {endingSpace
                                ? 'Menyimpan...'
                                : isSpaceRecordingLive
                                  ? 'Akhiri & Terbitkan Rekaman'
                                  : 'Akhiri Siaran'}
                            </span>
                          </button>
                        ) : (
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
                        )}
                      </div>
                    </div>

                    {(activeSpace.isRecording || isSpaceRecordingLive) && (
                      <div
                        role="status"
                        className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 text-rose-800 dark:text-rose-200 font-medium">
                          <span className="w-2 h-2 rounded-full bg-rose-600 animate-pulse shrink-0" />
                          <span>
                            {isSpaceRecordingLive
                              ? 'Siaran ini sedang direkam oleh penyelenggara untuk arsip episode.'
                              : 'Penyelenggara mengaktifkan opsi rekaman arsip untuk siaran ini.'}
                          </span>
                        </div>
                        {isSpaceRecordingLive && (
                          <span className="font-mono font-semibold tabular-nums text-rose-700 dark:text-rose-300">
                            REC {formatDurationClock(spaceRecordingSec)}
                          </span>
                        )}
                      </div>
                    )}

                    {obsWhipActive && (
                      <div
                        data-testid="cast-obs-whip-banner"
                        className="rounded-xl border border-rose-500/40 bg-slate-950 text-white px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
                          <span className="font-semibold truncate">
                            {obsWhipLabel || 'Siaran Audio Studio OBS (WHIP) Aktif'}
                          </span>
                        </div>
                        <span className="font-mono text-[11px] text-emerald-300">WHIP LIVE</span>
                      </div>
                    )}

                    {(media.notice || liveRecorderNotice) && (
                      <div className="rounded-lg border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3.5 py-2 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>{liveRecorderNotice || media.notice}</span>
                      </div>
                    )}

                    {/* Deduplicated Speakers Grid + Moderator / Collaborator Role Controls */}
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Panggung Pembicara ({stageSpeakers.length}) · Peran Anda:{' '}
                          <span className="text-blue-600 dark:text-blue-400">{CAST_ROLE_META[myRole].label}</span>
                        </h3>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          Moderator: moderasi antrean &amp; diskusi · Collaborator: penyiar &amp; rekaman
                        </span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                        {stageSpeakers.map((sp) => (
                          <div
                            key={sp.id}
                            className={`p-4 rounded-xl border text-center space-y-2 ${
                              sp.isLocalUser
                                ? 'border-blue-500 bg-blue-600/10'
                                : sp.isSpeaking
                                  ? 'border-blue-500 bg-blue-600/5'
                                  : 'border-slate-200 dark:border-[#232732] bg-slate-50 dark:bg-[#0D1017]'
                            }`}
                          >
                            <div
                              className="w-12 h-12 mx-auto rounded-xl text-white font-display font-bold flex items-center justify-center"
                              style={{ backgroundColor: sp.accentColor }}
                            >
                              {sp.name
                                .replace(/\(Anda\)/g, '')
                                .trim()
                                .split(/\s+/)
                                .slice(0, 2)
                                .map((w) => w[0])
                                .join('')
                                .toUpperCase()}
                            </div>
                            <div>
                              <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                                {sp.name}
                              </p>
                              <p
                                className={`text-[11px] ${
                                  sp.isLocalUser
                                    ? 'text-blue-600 dark:text-blue-400'
                                    : 'text-slate-500 dark:text-slate-400'
                                }`}
                              >
                                {CAST_ROLE_META[normalizeCastRole(sp.role)].label} ·{' '}
                                {sp.micOn ? 'Mic Aktif' : 'Bisu'}
                              </p>
                            </div>
                            {castPerms.canAssignRoles && !sp.isLocalUser && sp.role !== 'host' && (
                              <select
                                aria-label={`Atur peran ${sp.name}`}
                                value={sp.role}
                                onChange={(e) => handleAssignCastRole(sp.id, e.target.value as CastRole)}
                                className="w-full px-2 py-1 rounded-md border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#11141B] text-[11px] text-slate-700 dark:text-slate-200 cursor-pointer"
                              >
                                <option value="speaker">Pembicara</option>
                                <option value="collaborator">Collaborator</option>
                                <option value="moderator">Moderator</option>
                                <option value="listener">Turunkan ke Pendengar</option>
                              </select>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Hand Raise Queue (Visible to Host & Moderator) */}
                    {handQueue.length > 0 && castPerms.canManageHandQueue && (
                      <div className="pt-4 border-t border-slate-200 dark:border-[#232732] space-y-2.5">
                        <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                          Antrean Angkat Tangan ({handQueue.length})
                        </h3>
                        <div className="space-y-2">
                          {handQueue.map((person) => (
                            <div
                              key={person.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0D1017] border border-slate-200 dark:border-[#232732] text-xs"
                            >
                              <span className="font-medium text-slate-800 dark:text-slate-200">
                                {person.name} ingin berbicara di panggung
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => promoteToSpeaker(person, 'speaker')}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 hover:bg-blue-500 text-white font-medium transition-colors cursor-pointer"
                                >
                                  <UserCheck className="w-3.5 h-3.5" />
                                  <span>Pembicara</span>
                                </button>
                                {castPerms.canAssignRoles && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() => promoteToSpeaker(person, 'collaborator')}
                                      className="px-2 py-1 rounded-md border border-sky-500/40 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 font-medium cursor-pointer"
                                    >
                                      Collaborator
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => promoteToSpeaker(person, 'moderator')}
                                      className="px-2 py-1 rounded-md border border-violet-500/40 text-violet-700 dark:text-violet-300 hover:bg-violet-500/10 font-medium cursor-pointer"
                                    >
                                      Moderator
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Stage Bottom Controls (Opt-In Microphone & Opt-In Live Recorder) */}
                    <div className="pt-4 border-t border-slate-200 dark:border-[#232732] flex flex-wrap items-center justify-between gap-3">
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                        {activeSpace.listenersCount + (myRole === 'listener' ? 1 : 0)} pendengar menyimak
                      </span>

                      <div className="flex flex-wrap items-center gap-2">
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

                            {castPerms.canRecordLive && activeSpace.isRecording && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (isSpaceRecordingLive) {
                                    void stopLiveSpaceRecorderAndCollectBlob();
                                  } else {
                                    void startLiveSpaceRecorder();
                                  }
                                }}
                                className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                                  isSpaceRecordingLive
                                    ? 'border-rose-500 bg-rose-600 text-white hover:bg-rose-500'
                                    : 'border-rose-300 dark:border-rose-500/40 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-500/10'
                                }`}
                              >
                                {isSpaceRecordingLive ? (
                                  <Square className="w-3.5 h-3.5 fill-current" />
                                ) : (
                                  <Circle className="w-3.5 h-3.5 fill-current" />
                                )}
                                <span>
                                  {isSpaceRecordingLive
                                    ? `Jeda Rekam (${formatDurationClock(spaceRecordingSec)})`
                                    : 'Mulai Rekam Siaran'}
                                </span>
                              </button>
                            )}

                            {myRole !== 'host' && (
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

                        {(castPerms.canManageObs || !isProductionVzHost(window.location.hostname)) && (
                          <button
                            type="button"
                            data-testid="cast-open-obs-btn"
                            onClick={() => setObsModalOpen(true)}
                            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                              obsWhipActive
                                ? 'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-500'
                                : 'border-emerald-300 dark:border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-500/10'
                            }`}
                          >
                            <Tv className="w-4 h-4" />
                            <span>{obsWhipActive ? 'Studio OBS (LIVE)' : 'Studio OBS'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Live Space Listener Chat (with Host & Moderator delete moderation) */}
                  <aside className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] flex flex-col h-[460px]">
                    <div className="px-4 py-3 border-b border-slate-200 dark:border-[#232732] flex items-center justify-between">
                      <h3 className="font-display text-sm font-semibold text-slate-900 dark:text-white">
                        Diskusi Pendengar
                      </h3>
                      <span className="text-xs text-slate-500">
                        {castPerms.canModerateChat ? 'Moderasi Aktif' : 'Langsung'}
                      </span>
                    </div>
                    <div className="flex-1 overflow-y-auto p-4 space-y-3">
                      {spaceChat.length === 0 ? (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Kirim pertanyaan atau tanggapan langsung untuk penyiar di panggung.
                        </p>
                      ) : (
                        spaceChat.map((m) => (
                          <div key={m.id} className="space-y-0.5 text-xs sm:text-sm">
                            <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                              <span className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                {m.senderName}
                                {m.senderRole && m.senderRole !== 'listener' ? (
                                  <span className="text-blue-600 dark:text-blue-400 font-normal">
                                    {' '}· {CAST_ROLE_META[normalizeCastRole(m.senderRole)].shortLabel}
                                  </span>
                                ) : null}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono">{m.timestamp}</span>
                                {castPerms.canModerateChat && (
                                  <button
                                    type="button"
                                    onClick={() => handleDeleteSpaceChat(m.id)}
                                    aria-label="Hapus pesan diskusi"
                                    title="Hapus pesan (Moderasi)"
                                    className="text-slate-400 hover:text-rose-500 cursor-pointer"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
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
        </div>
      )}

      {/* Persistent Audio Player Bar (works for both Directory and Isolated Direct Episode View) */}
      {playingEpisode && (
        <div
          data-testid="cast-audio-player"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 dark:border-[#232732] bg-white/95 dark:bg-[#0F1219]/95 backdrop-blur-md"
        >
          {playerNotice && (
            <div className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-2 text-[11px] text-amber-700 dark:text-amber-300">
              {playerNotice}
            </div>
          )}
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
                    {playingEpisode.showName || playingEpisode.hostName} · {playingEpisode.format}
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
                  onClick={stopPlayback}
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
                  onClick={() => handleSeek(playheadSec - 15)}
                  aria-label="Mundur 15 detik"
                  className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <RotateCcw className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectEpisode(playingEpisode, playingGrant)}
                  aria-label={isPlaying ? 'Jeda pemutar' : 'Putar episode'}
                  className="w-9 h-9 rounded-full bg-blue-600 hover:bg-blue-500 text-white flex items-center justify-center cursor-pointer"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => handleSeek(playheadSec + 30)}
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
                  max={effectiveDurationSec}
                  value={Math.floor(Math.min(playheadSec, effectiveDurationSec))}
                  onChange={(e) => handleSeek(Number(e.target.value))}
                  aria-label="Posisi pemutaran episode"
                  className="flex-1 accent-blue-600 h-1.5 cursor-pointer"
                />
                <span>{formatDurationClock(effectiveDurationSec)}</span>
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
                onClick={stopPlayback}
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
                  : authPromptReason === 'channel'
                    ? 'Masuk untuk Membuat & Mengelola Channel VZ Cast'
                    : 'Masuk untuk Memulai Siaran Live'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Siapa saja dapat menjelajahi Direktori Channel &amp; Podcast VZ Cast Publik tanpa login. Namun,
                untuk membuat Channel dengan <span className="font-mono">@handle</span> sendiri, menerbitkan episode,
                atau membuka siaran live baru, Anda wajib masuk dengan akun{' '}
                <strong className="text-slate-900 dark:text-white">Akun VZ</strong>. Satu akun dapat
                memiliki banyak Channel yang terpisah dari nama pribadi Anda.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <button
                type="button"
                onClick={() => void login()}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
              >
                <LogIn className="w-4 h-4" />
                <span>Masuk dengan Akun VZ</span>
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

      {/* MODAL: Share Cast Link & Web Embed (<iframe>) */}
      {shareTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Bagikan & sematkan tautan VZ Cast"
          onClick={() => setShareTarget(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className={`w-full ${
              shareModalTab === 'embed' ? 'max-w-2xl' : 'max-w-md'
            } max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4`}
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                Bagikan &amp; Sematkan ke Web
              </h2>
              <button
                type="button"
                onClick={() => setShareTarget(null)}
                aria-label="Tutup dialog bagikan"
                className="p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-1 border-b border-slate-200 dark:border-[#232732]">
              <button
                type="button"
                onClick={() => setShareModalTab('link')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                  shareModalTab === 'link'
                    ? 'border-blue-600 text-blue-600 dark:text-blue-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Link2 className="w-3.5 h-3.5" />
                Tautan Langsung
              </button>
              <button
                type="button"
                onClick={() => setShareModalTab('embed')}
                className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors cursor-pointer ${
                  shareModalTab === 'embed'
                    ? 'border-indigo-600 text-indigo-600 dark:text-indigo-400'
                    : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                }`}
              >
                <Code2 className="w-3.5 h-3.5" />
                Sematkan ke Web (&lt;iframe&gt;)
              </button>
            </div>

            {shareModalTab === 'link' ? (
              <div className="space-y-4">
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
            ) : (
              <EmbedCodeGeneratorPanel
                targetType={shareTarget.embedType || 'cast_episode'}
                slug={shareTarget.slug}
                title={shareTarget.title}
                compactHeader
              />
            )}
          </div>
        </div>
      )}

      {/* MODAL: Publish Episode with Real Audio File Upload (Auth0 Authenticated Only) */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-ep-title"
          onClick={() => setUploadOpen(false)}
        >
          <form
            onSubmit={(e) => void handlePublishEpisode(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4 my-auto max-h-[90vh] overflow-y-auto"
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

            {/* Real Audio File Upload Picker */}
            <div className="space-y-1.5">
              <label htmlFor="ep-audio-file" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                Berkas Rekaman Audio (Wajib · Maks 100 MB)
              </label>
              <label
                htmlFor="ep-audio-file"
                className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 dark:border-[#2E3545] bg-slate-50 dark:bg-[#0D1017] p-4 text-center hover:border-blue-500 transition-colors cursor-pointer"
              >
                <FileAudio className="w-6 h-6 text-blue-600 dark:text-blue-400" />
                {epFile ? (
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-slate-900 dark:text-white break-all">{epFile.name}</p>
                    <p className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {(epFile.size / (1024 * 1024)).toFixed(2)} MB · {epFormat}
                      {epDetectedDurationSec > 0 ? ` · ${formatDurationClock(epDetectedDurationSec)}` : ''}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    <p className="text-xs font-medium text-slate-800 dark:text-slate-200">
                      Pilih berkas MP3, M4A, OGG/OPUS, WEBM, atau WAV
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Diunggah langsung ke penyimpanan media VZ Cast dan siap diputar dengan HTTP Range seeking.
                    </p>
                  </div>
                )}
                <input
                  id="ep-audio-file"
                  type="file"
                  accept="audio/*,.mp3,.m4a,.ogg,.opus,.webm,.wav"
                  onChange={(e) => void handleAudioFileChange(e)}
                  className="sr-only"
                />
              </label>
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
            </div>

            {/* Channel Selector (YouTube-style Multi-Channel) */}
            <div className="space-y-1.5 rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50/70 dark:bg-[#0D1017] p-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="ep-channel-select" className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Pilih Channel Siaran
                </label>
                <button
                  type="button"
                  onClick={() => requestOpenChannelManager('form', null, 'episode')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Buat Channel Baru</span>
                </button>
              </div>
              <select
                id="ep-channel-select"
                value={epChannelId}
                onChange={(e) => {
                  const id = e.target.value;
                  setEpChannelId(id);
                  const found = myChannels.find((c) => c.id === id);
                  if (found) {
                    setEpShow(found.name);
                    if (found.category) setEpCategory(found.category);
                  }
                }}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141B] text-slate-900 dark:text-white"
              >
                <option value="">Tanpa Channel Khusus (gunakan Nama Acara manual)</option>
                {myChannels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name} (@{ch.slug}) — Penyiar: {ch.creatorAlias}
                  </option>
                ))}
              </select>
              {epChannelId && (() => {
                const chosen = myChannels.find((c) => c.id === epChannelId);
                return chosen ? (
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Ditampilkan publik atas nama penyiar <strong className="text-slate-800 dark:text-slate-200">{chosen.creatorAlias}</strong> ·{' '}
                    <span className="font-mono">@{chosen.slug}</span> (terpisah dari nama akun SSO).
                  </p>
                ) : null;
              })()}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Nama Acara {epChannelId ? '(otomatis dari Channel)' : ''}
                </label>
                <input
                  type="text"
                  value={epShow}
                  disabled={Boolean(epChannelId)}
                  onChange={(e) => setEpShow(e.target.value)}
                  placeholder="Contoh: Podcast Tim Kami"
                  className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white disabled:opacity-60"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Kategori</label>
                <input
                  type="text"
                  value={epCategory}
                  onChange={(e) => setEpCategory(e.target.value)}
                  placeholder="Contoh: Teknologi"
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
                  <option value="OPUS">OPUS / WebM</option>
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
                  <option value="private">Pribadi (Wajib Login / PIN)</option>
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

            <RtcAiAssistantPanel
              mode="cast_shownotes"
              castTitle={epTitle}
              castShowName={epShow}
              castHostName={user?.name || 'Penyiar'}
              castNotes={epDesc}
              applyButtonLabel="Terapkan ke Deskripsi Episode"
              onApplyShowNotes={(text) => setEpDesc(text)}
            />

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
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-medium cursor-pointer"
              >
                {submittingEp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{submittingEp ? 'Mengunggah & Menerbitkan...' : 'Unggah & Terbitkan Episode'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: Start Live Space (Auth0 Authenticated Only) */}
      {newSpaceOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-space-title"
          onClick={() => setNewSpaceOpen(false)}
        >
          <form
            onSubmit={(e) => void handleCreateLiveSpace(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4 my-auto"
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
            </div>

            {/* Channel Selector for Live Space */}
            <div className="space-y-1.5 rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50/70 dark:bg-[#0D1017] p-3">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="space-channel-select" className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  Channel Penyelenggara
                </label>
                <button
                  type="button"
                  onClick={() => requestOpenChannelManager('form', null, 'space')}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Buat Channel Baru</span>
                </button>
              </div>
              <select
                id="space-channel-select"
                value={spaceChannelId}
                onChange={(e) => setSpaceChannelId(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-white dark:bg-[#11141B] text-slate-900 dark:text-white"
              >
                <option value="">Siaran Mandiri (tanpa Channel khusus)</option>
                {myChannels.map((ch) => (
                  <option key={ch.id} value={ch.id}>
                    {ch.name} (@{ch.slug}) — Penyiar: {ch.creatorAlias}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Topik / Catatan</label>
              <input
                type="text"
                value={spaceTopic}
                onChange={(e) => setSpaceTopic(e.target.value)}
                placeholder="Diskusi Terbuka · VZ Cast"
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              />
            </div>

            <RtcAiAssistantPanel
              mode="cast_shownotes"
              castTitle={spaceTitle || 'Siaran Live VZ Cast'}
              castShowName="VZ Cast Live Space"
              castHostName={user?.name || 'Host'}
              castNotes={spaceTopic}
              applyButtonLabel="Terapkan ke Topik Siaran"
              onApplyShowNotes={(text, structured) => {
                const firstLine = structured?.discussionTopics?.[0] || text.split('\n')[0] || text;
                setSpaceTopic(firstLine.slice(0, 140));
              }}
            />

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">Visibilitas Siaran</label>
              <select
                value={spaceVisibility}
                onChange={(e) => setSpaceVisibility(e.target.value as LinkVisibility)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0B0D11] text-slate-900 dark:text-white"
              >
                <option value="public">Publik (Tampil di Direktori Siaran)</option>
                <option value="unlisted">Tidak Publik (Hanya Tautan)</option>
                <option value="private">Pribadi (Wajib Login / PIN)</option>
              </select>
            </div>

            <label className="flex items-start gap-2.5 rounded-xl border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] p-3 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={spaceRecord}
                onChange={(e) => setSpaceRecord(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-blue-600"
              />
              <span>
                <strong className="block text-slate-900 dark:text-white">Rekam live ini (Opt-In)</strong>
                Rekam audio siaran menggunakan browser Anda lalu terbitkan otomatis menjadi episode on-demand ketika
                siaran diakhiri.
              </span>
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

      {/* MODAL: RSS 2.0 Feed XML (Global or Per-Channel Public Episodes) */}
      {rssOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-label={rssChannel ? `Feed RSS 2.0 Channel ${rssChannel.name}` : 'Feed RSS 2.0 Publik VZ Cast'}
          onClick={() => setRssOpen(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            data-testid="cast-rss-modal"
            className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div>
                <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
                  {rssChannel
                    ? `Feed RSS 2.0 Channel: ${rssChannel.name}`
                    : 'Feed RSS 2.0 Publik (cast.vz.gay)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {rssChannel
                    ? `Khusus memuat episode Publik dari Channel @${rssChannel.slug}. Cocok ditempel ke Apple Podcasts, AntennaPod, atau Pocket Casts.`
                    : 'Hanya memuat episode berstatus Publik. Episode Tidak Publik & Pribadi otomatis dikecualikan.'}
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
                value={`${window.location.origin}${buildChannelRssPath(rssChannel?.slug)}`}
                className="flex-1 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A303E] bg-slate-50 dark:bg-[#0D1017] font-mono text-xs text-slate-900 dark:text-white"
              />
              <button
                type="button"
                onClick={() => {
                  const feedUrl = `${window.location.origin}${buildChannelRssPath(rssChannel?.slug)}`;
                  navigator.clipboard?.writeText(feedUrl).catch(() => {});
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

      <CastChannelManagerModal
        open={channelManagerOpen}
        myChannels={myChannels}
        editingChannel={editingChannel}
        initialMode={channelManagerMode}
        authFetch={authFetch}
        onClose={() => {
          setChannelManagerOpen(false);
          setEditingChannel(null);
          setChannelSelectTarget(null);
        }}
        onChannelSaved={(saved, isEdit) => {
          setMyChannels((prev) =>
            isEdit
              ? prev.map((c) => (c.id === saved.id ? saved : c))
              : [saved, ...prev.filter((c) => c.id !== saved.id)]
          );
          if (saved.visibility === 'public') {
            setExplicitChannels((prev) =>
              isEdit
                ? prev.map((c) => (c.id === saved.id ? saved : c))
                : [saved, ...prev.filter((c) => c.id !== saved.id)]
            );
          } else {
            setExplicitChannels((prev) => prev.filter((c) => c.id !== saved.id));
          }
          if (channelSelectTarget === 'episode') {
            setEpChannelId(saved.id);
            setEpShow(saved.name);
            if (saved.category) setEpCategory(saved.category);
            setChannelManagerOpen(false);
            setChannelSelectTarget(null);
          } else if (channelSelectTarget === 'space') {
            setSpaceChannelId(saved.id);
            setChannelManagerOpen(false);
            setChannelSelectTarget(null);
          }
        }}
        onChannelDeleted={(deletedId) => {
          setMyChannels((prev) => prev.filter((c) => c.id !== deletedId));
          setExplicitChannels((prev) => prev.filter((c) => c.id !== deletedId));
          if (epChannelId === deletedId) setEpChannelId('');
          if (spaceChannelId === deletedId) setSpaceChannelId('');
        }}
        onOpenChannel={(slug) => {
          setChannelManagerOpen(false);
          openChannelDetail(slug);
        }}
        onOpenChannelRss={(ch) => {
          setChannelManagerOpen(false);
          void openRssModal({ slug: ch.slug, name: ch.name });
        }}
      />

      {activeSpace && (
        <ObsStudioHubModal
          isOpen={obsModalOpen}
          onClose={() => setObsModalOpen(false)}
          service="cast"
          slug={activeSpace.slug || activeSpace.id}
          title={activeSpace.title}
          media={media}
          whipActiveExternal={obsWhipActive}
          whipLabelExternal={obsWhipLabel}
          onWhipStateSync={(active, label) => {
            setObsWhipActive(active);
            setObsWhipLabel(label ?? null);
          }}
        />
      )}
    </>
  );
}
