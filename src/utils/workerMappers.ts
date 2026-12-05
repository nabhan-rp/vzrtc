import type {
  AccessMode,
  CastEpisode,
  CastLiveSpace,
  LinkPublicDescriptor,
  LinkVisibility,
  ManagedLink,
  ServiceType,
} from '../types/rtc';

export interface WorkerLinkDbRow {
  id: string;
  slug: string;
  title: string;
  description?: string | null;
  visibility: LinkVisibility;
  access_mode: AccessMode;
  pin_hash?: string | null;
  waiting_room_enabled?: number | null;
  allowed_emails_json?: string | null;
  owner_sub: string;
  owner_name: string;
  owner_email: string;
  is_active: number;
  expires_at?: string | null;
  visit_count?: number | null;
  created_at: string;
}

export interface WorkerCastEpisodeRow {
  episode_id: string;
  slug: string;
  show_name: string;
  title: string;
  host_name: string;
  owner_sub: string;
  description: string;
  category: string;
  visibility: LinkVisibility;
  r2_object_key: string;
  cover_object_key?: string | null;
  audio_format: string;
  file_size_bytes: number;
  duration_sec: number;
  play_count: number;
  published_at: string;
}

export interface WorkerCastSpaceRow {
  space_id: string;
  slug: string;
  title: string;
  topic: string;
  host_name: string;
  owner_sub: string;
  visibility: LinkVisibility;
  is_recording_r2: number;
  status: string;
  started_at: string;
}

const DEFAULT_COVERS = ['/covers/cover-1.jpg', '/covers/cover-2.jpg', '/covers/cover-3.jpg'];

export function normalizeWorkerSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

export function parseAllowedEmailsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .filter((item): item is string => typeof item === 'string')
          .map((email) => email.trim().toLowerCase())
          .filter((email) => email.includes('@') && email.includes('.'))
      )
    );
  } catch {
    return [];
  }
}

export function parseAllowedEmailsInput(input: unknown): string[] {
  const raw = Array.isArray(input)
    ? input.filter((v): v is string => typeof v === 'string').join(',')
    : typeof input === 'string'
      ? input
      : '';
  return Array.from(
    new Set(
      raw
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => e.includes('@') && e.includes('.'))
    )
  );
}

export function resolveAccessMode(
  visibility: LinkVisibility,
  hasPin: boolean,
  waitingRoomEnabled: boolean,
  allowedEmails: string[]
): AccessMode {
  if (visibility !== 'private') return 'open';
  if (allowedEmails.length > 0) return 'allowlist';
  if (hasPin) return 'pin';
  if (waitingRoomEnabled) return 'waiting_room';
  return 'sso_only';
}

export function mapDbRowToManagedLink(service: ServiceType, row: WorkerLinkDbRow): ManagedLink {
  const allowedEmails = parseAllowedEmailsJson(row.allowed_emails_json);
  return {
    id: row.id,
    service,
    slug: row.slug,
    title: row.title,
    description: row.description || '',
    visibility: row.visibility,
    accessMode: row.access_mode,
    hasPin: Boolean(row.pin_hash),
    waitingRoomEnabled: Boolean(row.waiting_room_enabled),
    allowedEmails,
    ownerSub: row.owner_sub,
    ownerName: row.owner_name,
    ownerEmail: row.owner_email,
    isActive: row.is_active === 1,
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
    visitCount: Number(row.visit_count ?? 0),
  };
}

/**
 * Produces a safe public descriptor for RTC_LINKS_KV & public responses.
 * Strictly strips pin_hash, raw allowed_emails_json, owner_sub, and owner_email.
 */
export function mapDbRowToSafeDescriptor(
  service: ServiceType,
  row: WorkerLinkDbRow,
  nowMs = Date.now()
): LinkPublicDescriptor {
  const allowedEmails = parseAllowedEmailsJson(row.allowed_emails_json);
  const hasPin = Boolean(row.pin_hash);
  const waitingRoomEnabled = Boolean(row.waiting_room_enabled);
  const allowlistEnabled = allowedEmails.length > 0 || row.access_mode === 'allowlist';
  const isExpired = Boolean(row.expires_at && nowMs > Date.parse(row.expires_at));
  const requiresAuth =
    service === 'talk' ||
    (row.visibility === 'private' &&
      (row.access_mode === 'sso_only' ||
        row.access_mode === 'allowlist' ||
        allowlistEnabled ||
        (!hasPin && !waitingRoomEnabled)));

  return {
    id: row.id,
    service,
    slug: row.slug,
    title: row.title,
    description: row.description || '',
    visibility: row.visibility,
    accessMode: row.access_mode,
    hasPin,
    waitingRoomEnabled,
    allowlistEnabled,
    ownerName: row.owner_name,
    isActive: row.is_active === 1,
    isExpired,
    requiresAuth,
    guestAllowed: !requiresAuth,
  };
}

export function buildAdHocDescriptor(service: ServiceType, slug: string): LinkPublicDescriptor {
  return {
    id: `adhoc-${service}-${slug}`,
    service,
    slug,
    title: service === 'talk' ? `Panggilan ${slug}` : `Ruang ${slug}`,
    description: '',
    visibility: 'unlisted',
    accessMode: 'open',
    hasPin: false,
    waitingRoomEnabled: false,
    allowlistEnabled: false,
    ownerName: 'Sesi Instan',
    isActive: true,
    isExpired: false,
    requiresAuth: service === 'talk',
    guestAllowed: service !== 'talk',
  };
}

export function mapDbRowToCastEpisode(
  row: WorkerCastEpisodeRow,
  r2BaseUrl: string,
  index = 0
): CastEpisode {
  const cleanBase = r2BaseUrl.replace(/\/+$/, '');
  const coverUrl = row.cover_object_key
    ? `${cleanBase}/${row.cover_object_key.replace(/^\/+/, '')}`
    : DEFAULT_COVERS[index % DEFAULT_COVERS.length];
  const format: 'OPUS' | 'M4A' | 'MP3' =
    row.audio_format === 'M4A' || row.audio_format === 'MP3' || row.audio_format === 'OPUS'
      ? row.audio_format
      : 'OPUS';

  return {
    id: row.episode_id,
    slug: row.slug,
    title: row.title,
    showName: row.show_name,
    hostName: row.host_name,
    ownerSub: row.owner_sub,
    description: row.description,
    category: row.category || 'Produk & Desain',
    visibility: row.visibility,
    accessMode: row.visibility === 'private' ? 'sso_only' : 'open',
    publishedAt: row.published_at.slice(0, 10),
    durationSec: Number(row.duration_sec || 0),
    fileSizeMb: Number(((row.file_size_bytes || 0) / (1024 * 1024)).toFixed(1)),
    format,
    coverUrl,
    plays: Number(row.play_count || 0),
    synthSeed: index % 4,
  };
}

export function mapDbRowToCastLiveSpace(row: WorkerCastSpaceRow): CastLiveSpace {
  return {
    id: row.space_id,
    slug: row.slug,
    title: row.title,
    topic: row.topic,
    hostName: row.host_name,
    ownerSub: row.owner_sub,
    visibility: row.visibility,
    accessMode: row.visibility === 'private' ? 'sso_only' : 'open',
    startedAt: row.started_at,
    isRecording: row.is_recording_r2 === 1,
    listenersCount: 1,
    speakers: [
      {
        id: `sp-${row.space_id}`,
        name: row.host_name,
        role: 'host',
        micOn: false,
        isSpeaking: false,
        handRaised: false,
        accentColor: '#2563EB',
      },
    ],
  };
}
