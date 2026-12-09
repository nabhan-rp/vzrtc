import { useState, type FormEvent } from 'react';
import {
  ArrowUpRight,
  Layers,
  Loader2,
  Radio,
  RefreshCw,
  Search,
  Sparkles,
  Video,
} from 'lucide-react';
import {
  DEFAULT_RTC_AI_MODEL,
  RTC_AI_MODELS,
  type DirectoryRecommendationItem,
} from '../utils/rtcAiCatalog';

interface DirectorySearchResult {
  text: string;
  model: string;
  requestedModel: string;
  provider: string;
  cached: boolean;
  cacheTtlSec: number;
  latencyMs: number;
  fallbackUsed?: boolean;
  fallbackNotice?: string | null;
  recommendations: DirectoryRecommendationItem[];
}

interface RtcAiDirectorySearchBarProps {
  contextLabel?: string;
  channels?: Array<{
    slug: string;
    name: string;
    creatorAlias?: string;
    category?: string;
    description?: string;
    episodeCount?: number;
    activeLiveCount?: number;
  }>;
  episodes?: Array<{
    slug: string;
    title: string;
    showName?: string;
    channelSlug?: string | null;
    category?: string;
    description?: string;
    hostName?: string;
  }>;
  rooms?: Array<{
    slug: string;
    title: string;
    ownerName?: string;
    description?: string;
    service?: string;
  }>;
  onSelectChannel?: (slug: string) => void;
  onSelectEpisode?: (slug: string) => void;
  onSelectRoom?: (slug: string) => void;
}

const QUICK_PROMPTS = [
  'Rekomendasi channel dan episode podcast yang cocok hari ini',
  'Channel mana yang membahas produk, privasi, atau kreator audio?',
  'Ringkas topik utama dari direktori publik VZ RTC',
];

const CF_MODELS = RTC_AI_MODELS.filter((m) => m.provider === 'workers-ai');
const GEMINI_MODELS = RTC_AI_MODELS.filter((m) => m.provider === 'gemini-server');

export function RtcAiDirectorySearchBar({
  contextLabel = 'Hub & Direktori Publik VZ RTC',
  channels = [],
  episodes = [],
  rooms = [],
  onSelectChannel,
  onSelectEpisode,
  onSelectRoom,
}: RtcAiDirectorySearchBarProps) {
  const [query, setQuery] = useState('');
  const [model, setModel] = useState<string>(DEFAULT_RTC_AI_MODEL);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<DirectorySearchResult | null>(null);

  const runSearch = async (promptText: string, bypassCache = false) => {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/rtc/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task: 'directory_search',
          model,
          prompt: trimmed,
          bypassCache,
          context: {
            channels: channels.slice(0, 15).map((ch) => ({
              slug: ch.slug,
              name: ch.name,
              creatorAlias: ch.creatorAlias || ch.name,
              category: ch.category || 'Umum',
              description: ch.description || '',
              episodeCount: ch.episodeCount || 0,
              activeLiveCount: ch.activeLiveCount || 0,
            })),
            episodes: episodes.slice(0, 15).map((ep) => ({
              slug: ep.slug,
              title: ep.title,
              showName: ep.showName || 'VZ Cast',
              channelSlug: ep.channelSlug || null,
              hostName: ep.hostName || 'Penyiar',
              description: ep.description || ep.category || '',
            })),
            publicRooms: rooms.slice(0, 15).map((r) => ({
              slug: r.slug,
              title: r.title,
              description: r.description || (r.ownerName ? `Host: ${r.ownerName}` : 'Ruang Publik VZ RTC'),
            })),
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || 'Gagal menjalankan penelusuran AI.');
        return;
      }
      setResult({
        text: data.answer || data.text || '',
        model: data.modelId || data.model || model,
        requestedModel: data.requestedModelId || data.requestedModel || model,
        provider: data.provider || 'workers-ai',
        cached: Boolean(data.cached),
        cacheTtlSec: Number(data.cacheTtlSec || 600),
        latencyMs: Number(data.latencyMs || 0),
        fallbackUsed: Boolean(data.fallbackUsed),
        fallbackNotice: data.fallbackNotice || null,
        recommendations: Array.isArray(data.recommendations) ? data.recommendations : [],
      });
    } catch {
      setError('Tidak dapat terhubung ke layanan Asisten AI VZ RTC.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runSearch(query, false);
  };

  return (
    <section
      data-testid="rtc-ai-directory-search"
      className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs font-semibold text-blue-600 dark:text-blue-400">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>Tanya &amp; Telusuri Direktori dengan AI</span>
            </span>
            <span className="hidden sm:inline text-slate-400 dark:text-slate-600" aria-hidden="true">·</span>
            <span className="text-slate-500 dark:text-slate-400 font-normal">{contextLabel}</span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Temukan episode podcast atau ruang publik secara instan menggunakan model cepat dengan Cache RTC_AI_KV 10 menit.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <label htmlFor="ai-dir-model-select" className="sr-only">
            Pilih Model AI Cepat
          </label>
          <select
            id="ai-dir-model-select"
            data-testid="rtc-ai-directory-model-select"
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#0D1017] text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500 max-w-[230px]"
          >
            <optgroup label="Cloudflare Workers AI (Cepat & Hemat)">
              {CF_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Google Gemini / Gemma Lite">
              {GEMINI_MODELS.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </optgroup>
          </select>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            data-testid="rtc-ai-directory-input"
            placeholder="Tanyakan rekomendasi episode podcast, topik siaran, atau ruang rapat publik..."
            aria-label="Pertanyaan penelusuran direktori AI"
            className="w-full pl-10 pr-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="submit"
            disabled={loading || !query.trim()}
            data-testid="rtc-ai-directory-submit"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            <span>{loading ? 'Mencari...' : 'Tanya AI'}</span>
          </button>
          {result && (
            <button
              type="button"
              disabled={loading || !query.trim()}
              onClick={() => void runSearch(query, true)}
              data-testid="rtc-ai-directory-bypass-btn"
              title="Muat ulang inferensi tanpa Cache KV"
              className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-[#2A3040] text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#191E2A] disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Segarkan</span>
            </button>
          )}
        </div>
      </form>

      {/* Quick suggestion prompts */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs">
        <span className="text-slate-500 dark:text-slate-400">Contoh cepat:</span>
        {QUICK_PROMPTS.map((preset) => (
          <button
            key={preset}
            type="button"
            disabled={loading}
            onClick={() => {
              setQuery(preset);
              void runSearch(preset, false);
            }}
            className="text-left text-blue-600 dark:text-blue-400 hover:underline underline-offset-4 cursor-pointer disabled:opacity-50"
          >
            {preset}
          </button>
        ))}
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-700 dark:text-rose-300"
        >
          {error}
        </div>
      )}

      {result && (
        <div
          data-testid="rtc-ai-directory-result"
          className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-4 space-y-3.5"
        >
          {/* Zero-pill crisp tabular metadata line */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-[#232732] pb-2">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-slate-800 dark:text-slate-200 font-semibold">{result.model}</span>
              <span aria-hidden="true">·</span>
              <span>{result.provider === 'workers-ai' ? 'Cloudflare Workers AI' : 'Google Gemini Server'}</span>
              <span aria-hidden="true">·</span>
              <span>{result.latencyMs} ms</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  result.cached
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : 'text-blue-600 dark:text-blue-400'
                }
              >
                {result.cached ? 'Cache RTC_AI_KV (0 Neuron)' : `Inferensi Langsung · TTL ${result.cacheTtlSec} dtk`}
              </span>
            </div>
          </div>

          {result.fallbackUsed && result.fallbackNotice && (
            <p className="text-[11px] text-amber-700 dark:text-amber-300">{result.fallbackNotice}</p>
          )}

          <div className="text-xs sm:text-sm text-slate-800 dark:text-slate-200 whitespace-pre-line leading-relaxed">
            {result.text.split(/(\*\*[^*]+\*\*)/g).map((part, idx) =>
              part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
                <strong key={idx} className="font-semibold text-slate-950 dark:text-white">
                  {part.slice(2, -2)}
                </strong>
              ) : (
                <span key={idx}>{part}</span>
              )
            )}
          </div>

          {result.recommendations.length > 0 && (
            <div className="pt-2 border-t border-slate-200 dark:border-[#232732] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Rujukan Direktori Publik ({result.recommendations.length})
              </p>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {result.recommendations.map((rec) => (
                  <button
                    key={`${rec.kind}-${rec.slug}`}
                    type="button"
                    data-testid={`rtc-ai-rec-${rec.kind}-${rec.slug}`}
                    onClick={() => {
                      if (rec.kind === 'channel') {
                        onSelectChannel?.(rec.slug);
                      } else if (rec.kind === 'episode') {
                        onSelectEpisode?.(rec.slug);
                      } else {
                        onSelectRoom?.(rec.slug);
                      }
                    }}
                    className="text-left rounded-lg border border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] hover:border-blue-500 p-3 flex items-start justify-between gap-2 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                        {rec.kind === 'channel' ? (
                          <Layers className="w-3.5 h-3.5 shrink-0" />
                        ) : rec.kind === 'episode' ? (
                          <Radio className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Video className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <span>
                          {rec.kind === 'channel'
                            ? 'Buka Channel'
                            : rec.kind === 'episode'
                              ? 'Putar Episode'
                              : 'Masuk Ruang'}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">{rec.title}</p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {rec.subtitle} · <span className="font-mono">{rec.kind === 'channel' ? `@${rec.slug}` : rec.slug}</span>
                      </p>
                    </div>
                    <ArrowUpRight className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
