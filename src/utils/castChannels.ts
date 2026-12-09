import type { CastChannel, CastEpisode, CastLiveSpace } from '../types/rtc';

/**
 * Reserved channel handles aligned with VZ Menfess (`nabhan-rp/vzmenfess`)
 * plus VZ Cast & VZ RTC system route prefixes.
 */
export const RESERVED_CHANNEL_HANDLES = new Set<string>([
  'admin',
  'administrator',
  'system',
  'root',
  'support',
  'moderator',
  'moderasi',
  'official',
  'vz',
  'vzgay',
  'vzmenfess',
  'menfess',
  'vzcast',
  'vzrtc',
  'rtc',
  'cast',
  'room',
  'talk',
  'live',
  'rss',
  'channel',
  'channels',
  'episode',
  'episodes',
  'space',
  'spaces',
  'media',
  'embed',
  'obs',
  'guide',
  'panduan',
  'docs',
  'dashboard',
  'kelola',
  'changelog',
  'pembaruan',
  'beranda',
  'home',
  'rec',
  'anonim',
  'anonymous',
  'guest',
  'null',
  'undefined',
  'api',
  'legal',
  'abuse',
  'privacy',
  'terms',
]);

export const CAST_CHANNEL_ACCENTS = [
  { hex: '#2563EB', label: 'Biru Studio' },
  { hex: '#10B981', label: 'Zamrud' },
  { hex: '#8B5CF6', label: 'Violet' },
  { hex: '#F59E0B', label: 'Amber' },
  { hex: '#F43F5E', label: 'Mawar' },
  { hex: '#06B6D4', label: 'Sian' },
] as const;

export const CAST_CHANNEL_CATEGORIES = [
  'Umum',
  'Teknologi & Web',
  'Produk & Desain',
  'Komunitas',
  'Infrastruktur',
  'Budaya & Cerita',
  'Edukasi',
  'Berita & Opini',
] as const;

/**
 * Sanitizes a VZ Cast channel handle using the exact VZ Menfess convention:
 * - Strips leading `@`
 * - Lowercases
 * - 2 to 32 characters, allowed `[a-z0-9._-]`, must include at least one alphanumeric char
 */
export function sanitizeChannelHandle(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^@+/, '').toLowerCase();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 32) return null;
  if (!/^[a-z0-9._-]+$/.test(cleaned)) return null;
  if (!/[a-z0-9]/.test(cleaned)) return null;
  return cleaned;
}

export function isReservedChannelHandle(handle: string): boolean {
  return RESERVED_CHANNEL_HANDLES.has(handle.trim().replace(/^@+/, '').toLowerCase());
}

export function validateChannelHandleInput(raw: unknown):
  | { ok: true; handle: string }
  | { ok: false; code: 'INVALID_HANDLE' | 'RESERVED_HANDLE'; message: string } {
  const handle = sanitizeChannelHandle(raw);
  if (!handle) {
    return {
      ok: false,
      code: 'INVALID_HANDLE',
      message:
        'Handle channel wajib 2–32 karakter (huruf kecil, angka, titik, garis bawah, atau tanda hubung). Contoh: @suara-ekosistem',
    };
  }
  if (isReservedChannelHandle(handle)) {
    return {
      ok: false,
      code: 'RESERVED_HANDLE',
      message: `Handle @${handle} dicadangkan oleh sistem VZ Cast. Pilih handle unik lainnya.`,
    };
  }
  return { ok: true, handle };
}

/**
 * Generates a clean VZ Menfess-style channel handle suggestion from a Channel Name.
 */
export function suggestChannelHandleFromName(name: string): string {
  const base = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 32);
  if (base.length < 2) return '';
  if (isReservedChannelHandle(base)) {
    return `${base}-cast`.slice(0, 32);
  }
  return base;
}

export function sanitizeChannelAccentColor(raw: unknown): string {
  if (typeof raw === 'string' && /^#[0-9a-fA-F]{6}$/.test(raw.trim())) {
    return raw.trim().toUpperCase();
  }
  return CAST_CHANNEL_ACCENTS[0].hex;
}

export function buildCanonicalChannelUrl(slug: string): string {
  const clean = sanitizeChannelHandle(slug) || slug.trim().toLowerCase();
  return `https://cast.vz.gay/@${clean}`;
}

export function buildChannelRssPath(slug?: string | null): string {
  const clean = slug ? sanitizeChannelHandle(slug) : null;
  return clean ? `/api/cast/rss.xml?channel=${encodeURIComponent(clean)}` : '/api/cast/rss.xml';
}

export function buildCanonicalChannelRssUrl(slug?: string | null): string {
  return `https://cast.vz.gay${buildChannelRssPath(slug)}`;
}

export interface DerivedCastChannel extends CastChannel {
  episodeCount: number;
  activeLiveCount: number;
  totalPlays: number;
  latestActivityAt: string;
}

/**
 * Resolves the effective channel handle for an episode (explicit channelSlug or auto-grouped showName).
 */
export function resolveEpisodeChannelSlug(ep: CastEpisode): string {
  if (ep.channelSlug) {
    const clean = sanitizeChannelHandle(ep.channelSlug);
    if (clean) return clean;
  }
  const fromShow = suggestChannelHandleFromName(ep.showName || '');
  if (fromShow) return fromShow;
  const fromHost = suggestChannelHandleFromName(ep.hostName || '');
  return fromHost || 'vz-cast-umum';
}

/**
 * Resolves the effective channel handle for a Live Space if assigned (explicit channelSlug or channelName).
 */
export function resolveSpaceChannelSlug(sp: CastLiveSpace): string | null {
  if (sp.channelSlug) {
    const clean = sanitizeChannelHandle(sp.channelSlug);
    if (clean) return clean;
  }
  if (sp.channelName) {
    const fromName = suggestChannelHandleFromName(sp.channelName);
    if (fromName) return fromName;
  }
  return null;
}

export function matchesChannelEpisode(channel: Pick<CastChannel, 'id' | 'slug' | 'name'>, ep: CastEpisode): boolean {
  if (ep.channelId && ep.channelId === channel.id) return true;
  if (ep.channelSlug && sanitizeChannelHandle(ep.channelSlug) === channel.slug) return true;
  const derivedSlug = resolveEpisodeChannelSlug(ep);
  if (derivedSlug === channel.slug) return true;
  if (ep.showName.trim().toLowerCase() === channel.name.trim().toLowerCase()) return true;
  return false;
}

export function matchesChannelSpace(channel: Pick<CastChannel, 'id' | 'slug' | 'name'>, sp: CastLiveSpace): boolean {
  if (sp.channelId && sp.channelId === channel.id) return true;
  if (sp.channelSlug && sanitizeChannelHandle(sp.channelSlug) === channel.slug) return true;
  if (sp.channelName && sp.channelName.trim().toLowerCase() === channel.name.trim().toLowerCase()) return true;
  return false;
}

export function filterEpisodesByChannel(
  channel: Pick<CastChannel, 'id' | 'slug' | 'name'>,
  episodes: CastEpisode[]
): CastEpisode[] {
  return episodes.filter((ep) => matchesChannelEpisode(channel, ep));
}

export function filterSpacesByChannel(
  channel: Pick<CastChannel, 'id' | 'slug' | 'name'>,
  spaces: CastLiveSpace[]
): CastLiveSpace[] {
  return spaces.filter((sp) => matchesChannelSpace(channel, sp));
}

/**
 * Merges explicit D1 channels with auto-grouped legacy `showName` episodes & live spaces
 * so 100% of episodes and channel-linked live broadcasts are organized under a Channel.
 */
export function deriveCastChannelCatalog(
  explicitChannels: CastChannel[],
  episodes: CastEpisode[],
  spaces: CastLiveSpace[]
): DerivedCastChannel[] {
  const bySlug = new Map<string, DerivedCastChannel>();
  const byId = new Map<string, DerivedCastChannel>();
  const byLowerName = new Map<string, DerivedCastChannel>();

  for (const ch of explicitChannels) {
    const slug = sanitizeChannelHandle(ch.slug) || suggestChannelHandleFromName(ch.name) || ch.id;
    const item: DerivedCastChannel = {
      ...ch,
      slug,
      creatorAlias: ch.creatorAlias?.trim() || ch.name,
      accentColor: sanitizeChannelAccentColor(ch.accentColor),
      isAutoGrouped: Boolean(ch.isAutoGrouped),
      episodeCount: 0,
      activeLiveCount: 0,
      totalPlays: 0,
      latestActivityAt: ch.updatedAt || ch.createdAt || '',
    };
    bySlug.set(slug, item);
    byId.set(ch.id, item);
    byLowerName.set(ch.name.trim().toLowerCase(), item);
  }

  let autoAccentIndex = 0;

  // Group every episode into either an existing explicit channel or an auto-grouped showName channel
  for (const ep of episodes) {
    const slug = resolveEpisodeChannelSlug(ep);
    let target =
      (ep.channelId ? byId.get(ep.channelId) : undefined) ||
      bySlug.get(slug) ||
      byLowerName.get(ep.showName.trim().toLowerCase());

    if (!target) {
      const displayName = ep.showName.trim() || 'Channel VZ Cast';
      const accent = CAST_CHANNEL_ACCENTS[autoAccentIndex % CAST_CHANNEL_ACCENTS.length].hex;
      autoAccentIndex += 1;
      target = {
        id: `auto-${slug}`,
        slug,
        name: displayName,
        creatorAlias: ep.hostName.trim() || displayName,
        description: `Arsip episode otomatis dari acara ${displayName} di direktori VZ Cast.`,
        category: ep.category || 'Umum',
        accentColor: accent,
        visibility: 'public',
        ownerSub: ep.ownerSub || '',
        createdAt: ep.publishedAt || new Date().toISOString().slice(0, 10),
        isAutoGrouped: true,
        episodeCount: 0,
        activeLiveCount: 0,
        totalPlays: 0,
        latestActivityAt: ep.publishedAt || '',
      };
      bySlug.set(slug, target);
      byId.set(target.id, target);
      byLowerName.set(displayName.toLowerCase(), target);
    }

    target.episodeCount += 1;
    target.totalPlays += Number(ep.plays || 0);
    if (ep.publishedAt && ep.publishedAt > target.latestActivityAt) {
      target.latestActivityAt = ep.publishedAt;
    }
  }

  // Group live spaces linked to a channel
  for (const sp of spaces) {
    const slug = resolveSpaceChannelSlug(sp);
    let target =
      (sp.channelId ? byId.get(sp.channelId) : undefined) ||
      (slug ? bySlug.get(slug) : undefined) ||
      (sp.channelName ? byLowerName.get(sp.channelName.trim().toLowerCase()) : undefined);

    if (!target && slug && sp.channelName) {
      const accent = CAST_CHANNEL_ACCENTS[autoAccentIndex % CAST_CHANNEL_ACCENTS.length].hex;
      autoAccentIndex += 1;
      target = {
        id: `auto-${slug}`,
        slug,
        name: sp.channelName.trim(),
        creatorAlias: sp.hostName.trim() || sp.channelName.trim(),
        description: sp.topic || `Channel siaran langsung ${sp.channelName.trim()} di VZ Cast.`,
        category: 'Komunitas',
        accentColor: accent,
        visibility: 'public',
        ownerSub: sp.ownerSub || '',
        createdAt: sp.startedAt || new Date().toISOString(),
        isAutoGrouped: true,
        episodeCount: 0,
        activeLiveCount: 0,
        totalPlays: 0,
        latestActivityAt: sp.startedAt || '',
      };
      bySlug.set(slug, target);
      byId.set(target.id, target);
      byLowerName.set(sp.channelName.trim().toLowerCase(), target);
    }

    if (target) {
      target.activeLiveCount += 1;
      if (sp.startedAt && sp.startedAt > target.latestActivityAt) {
        target.latestActivityAt = sp.startedAt;
      }
    }
  }

  return Array.from(bySlug.values()).sort((a, b) => {
    // Active Live channels float to the top
    if (a.activeLiveCount !== b.activeLiveCount) return b.activeLiveCount - a.activeLiveCount;
    // Explicit channels with content before auto-grouped empty ones
    if (a.episodeCount !== b.episodeCount) return b.episodeCount - a.episodeCount;
    if (Boolean(a.isAutoGrouped) !== Boolean(b.isAutoGrouped)) {
      return a.isAutoGrouped ? 1 : -1;
    }
    return b.latestActivityAt.localeCompare(a.latestActivityAt);
  });
}

function escapeRssXml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface RssEpisodeInput {
  id: string;
  slug: string;
  title: string;
  description: string;
  hostName: string;
  publishedAt: string;
  durationSec: number;
  fileSizeBytes: number;
  format: 'OPUS' | 'M4A' | 'MP3';
}

/**
 * Generates Podcast 2.0 compatible RSS XML either for the global VZ Cast directory
 * or scoped strictly to a specific VZ Cast Channel (`?channel=<slug>`).
 */
export function buildCastRssXml(opts: {
  episodes: RssEpisodeInput[];
  channel?: {
    slug: string;
    name: string;
    creatorAlias?: string;
    description?: string;
    category?: string;
  } | null;
}): string {
  const ch = opts.channel || null;
  const feedTitle = ch
    ? `${ch.name} (@${ch.slug}) — VZ Cast`
    : 'VZ Cast — Direktori Podcast Ekosistem vz.gay';
  const feedLink = ch ? buildCanonicalChannelUrl(ch.slug) : 'https://cast.vz.gay';
  const feedDesc = ch
    ? ch.description?.trim() || `Umpan RSS resmi channel ${ch.name} (@${ch.slug}) di cast.vz.gay.`
    : 'Katalog publik episode audio dan arsip siaran interaktif dari cast.vz.gay.';
  const feedAuthor = ch
    ? ch.creatorAlias?.trim() || ch.name
    : 'PT Galeri Langkah Bahagia Yuwana (galbay)';
  const feedSelfUrl = buildCanonicalChannelRssUrl(ch?.slug || null);

  const itemsXml = opts.episodes
    .map((ep) => {
      const mime =
        ep.format === 'OPUS' ? 'audio/ogg' : ep.format === 'M4A' ? 'audio/mp4' : 'audio/mpeg';
      const pubTime = Number.isFinite(Date.parse(ep.publishedAt))
        ? new Date(ep.publishedAt).toUTCString()
        : new Date().toUTCString();
      return `    <item>
      <title>${escapeRssXml(ep.title)}</title>
      <link>https://cast.vz.gay/e/${escapeRssXml(ep.slug)}</link>
      <guid isPermaLink="false">${escapeRssXml(ep.id)}</guid>
      <pubDate>${pubTime}</pubDate>
      <description>${escapeRssXml(ep.description)}</description>
      <itunes:author>${escapeRssXml(ep.hostName)}</itunes:author>
      <itunes:duration>${Math.max(0, Math.round(ep.durationSec || 0))}</itunes:duration>
      <enclosure url="${escapeRssXml(`https://cast.vz.gay/api/cast/media/${encodeURIComponent(ep.slug)}`)}" length="${Math.max(0, Math.round(ep.fileSizeBytes || 0))}" type="${mime}" />
    </item>`;
    })
    .join('\n');

  const categoryTag = ch?.category
    ? `\n    <itunes:category text="${escapeRssXml(ch.category)}" />`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeRssXml(feedTitle)}</title>
    <link>${escapeRssXml(feedLink)}</link>
    <atom:link href="${escapeRssXml(feedSelfUrl)}" rel="self" type="application/rss+xml" />
    <language>id-ID</language>
    <description>${escapeRssXml(feedDesc)}</description>
    <itunes:author>${escapeRssXml(feedAuthor)}</itunes:author>${categoryTag}
${itemsXml}
  </channel>
</rss>`;
}
