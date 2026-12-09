import type {
  AccessMode,
  CastChannel,
  CastEpisode,
  CastLiveSpace,
  LinkAccessKey,
  LinkPublicDescriptor,
  LinkVisibility,
  ManagedLink,
  RevocationReason,
  RoomRecording,
  ServiceType,
} from '../types/rtc';
import { computeRoomRecordingExpiry, formatRemainingRetention } from './recordingAndCastPolicy';
import { generateRandomSlug } from './routing';
import { parseUnifiedAllowlistEntries } from './talkIdPolicy';

export const NEUTRAL_SLUG_CONFLICT_MESSAGE =
  'Slug sudah digunakan atau tidak tersedia. Gunakan slug lain atau biarkan kosong untuk kode acak 8 karakter.';

export const NEUTRAL_SLUG_NOT_FOUND_MESSAGE =
  'Tautan atau ruang yang Anda cari tidak ditemukan (404).';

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
  is_revoked?: number | null;
  revoked_at?: string | null;
  revocation_reason?: string | null;
  replaced_by_slug?: string | null;
  require_key?: number | null;
  access_keys_json?: string | null;
  recording_enabled?: number | null;
  e2ee_enabled?: number | null;
  export_policy?: string | null;
  expires_at?: string | null;
  visit_count?: number | null;
  created_at: string;
}

export interface WorkerRoomRecordingRow {
  recording_id: string;
  room_slug: string;
  session_id?: string | null;
  owner_sub: string;
  owner_name?: string | null;
  title: string;
  visibility: LinkVisibility;
  pin_hash?: string | null;
  r2_object_key: string;
  mime_type?: string | null;
  file_size_bytes: number;
  duration_sec: number;
  created_at: string;
  expires_at?: string | null;
}

export interface WorkerCastChannelRow {
  channel_id: string;
  slug: string;
  name: string;
  creator_alias?: string | null;
  description?: string | null;
  category?: string | null;
  accent_color?: string | null;
  visibility?: string | null;
  owner_sub: string;
  created_at: string;
  updated_at?: string | null;
}

export interface WorkerCastEpisodeRow {
  episode_id: string;
  slug: string;
  show_name: string;
  title: string;
  host_name: string;
  owner_sub: string;
  channel_id?: string | null;
  channel_slug?: string | null;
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
  channel_id?: string | null;
  channel_slug?: string | null;
  channel_name?: string | null;
  visibility: LinkVisibility;
  is_recording_r2: number;
  status: string;
  started_at: string;
}

const DEFAULT_COVERS = ['/covers/cover-1.jpg', '/covers/cover-2.jpg', '/covers/cover-3.jpg'];

/**
 * Normalizes a slug while preserving case-sensitivity (A-Z, a-z, 0-9, -, _)
 * so 8-character case-sensitive random alphanumeric codes maintain full entropy.
 */
export function normalizeWorkerSlug(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 64);
}

export function generateCaseSensitiveWorkerSlug(length = 8): string {
  return generateRandomSlug(length);
}

export function normalizeRevocationReason(raw?: string | null): RevocationReason {
  if (
    raw === 'owner_rotated' ||
    raw === 'admin_takedown' ||
    raw === 'anonymous_locked' ||
    raw === 'owner_revoked'
  ) {
    return raw;
  }
  return 'owner_revoked';
}

/**
 * Determines whether a verified Auth0 SSO user is permitted to reclaim a tombstone slug.
 * Rules (matching VZ Links anti-reuse specification):
 * 1. The row must be a revoked tombstone (`isRevoked === true`).
 * 2. Moderation takedowns (`admin_takedown`) and anonymous creations (`anonymous_locked` or empty/anon owner_sub)
 *    are permanently locked for everyone and CANNOT be reclaimed.
 * 3. Only the verified original owner (matching `sub` or verified `email` from server-verified JWT) can reclaim.
 */
export function canOwnerReclaimTombstone(
  target: {
    isRevoked: boolean;
    ownerSub?: string | null;
    ownerEmail?: string | null;
    revocationReason?: string | null;
  },
  verifiedUser: { sub: string; email: string } | null | undefined
): boolean {
  if (!verifiedUser || !verifiedUser.sub) return false;
  if (!target.isRevoked) return false;

  const reason = normalizeRevocationReason(target.revocationReason);
  if (reason === 'admin_takedown' || reason === 'anonymous_locked') {
    return false;
  }

  const ownerSub = (target.ownerSub || '').trim();
  const ownerEmail = (target.ownerEmail || '').trim().toLowerCase();
  if (!ownerSub || ownerSub === 'anon' || ownerSub.startsWith('anon:') || ownerSub.startsWith('guest:')) {
    return false;
  }

  const userSub = verifiedUser.sub.trim();
  const userEmail = (verifiedUser.email || '').trim().toLowerCase();

  return ownerSub === userSub || Boolean(ownerEmail && userEmail && ownerEmail === userEmail);
}

export function parseAccessKeysJson(raw: string | null | undefined): LinkAccessKey[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const result: LinkAccessKey[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const key = typeof obj.key === 'string' ? obj.key.trim() : '';
      if (!key) continue;
      result.push({
        key,
        label: typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 60) : 'Undangan',
        maxUses: Math.max(1, Math.min(1000, Math.round(Number(obj.maxUses) || 1))),
        usedCount: Math.max(0, Math.round(Number(obj.usedCount) || 0)),
        isRevoked: Boolean(obj.isRevoked),
        createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
        lastUsedAt: typeof obj.lastUsedAt === 'string' ? obj.lastUsedAt : null,
      });
    }
    return result;
  } catch {
    return [];
  }
}

/**
 * Generates 1..50 personal invite keys (`pk_<12_case_sensitive_chars>`) with configurable usage quota
 * modeled after VZ Forms (`generatePersonalLinkKeys` in github.com/nabhan-rp/vzdesk).
 */
export function generatePersonalAccessKeys(
  count: number,
  existingKeys: LinkAccessKey[],
  labelPrefix = 'Undangan',
  maxUses = 1
): LinkAccessKey[] {
  const safeCount = Math.max(1, Math.min(50, Math.round(count || 1)));
  const safeMaxUses = Math.max(1, Math.min(1000, Math.round(maxUses || 1)));
  const seen = new Set(existingKeys.map((k) => k.key));
  const generated: LinkAccessKey[] = [];
  const nowIso = new Date().toISOString();
  const baseIdx = existingKeys.length;
  const cleanPrefix = labelPrefix.trim().slice(0, 40) || 'Undangan';

  for (let i = 0; i < safeCount; i += 1) {
    let key = '';
    do {
      key = `pk_${generateRandomSlug(12)}`;
    } while (seen.has(key));
    seen.add(key);
    generated.push({
      key,
      label: `${cleanPrefix} #${baseIdx + i + 1}`,
      maxUses: safeMaxUses,
      usedCount: 0,
      isRevoked: false,
      createdAt: nowIso,
      lastUsedAt: null,
    });
  }

  return [...existingKeys, ...generated];
}

export function parseAllowedEmailsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parseUnifiedAllowlistEntries(
      parsed.filter((item): item is string => typeof item === 'string').join(',')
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
  return parseUnifiedAllowlistEntries(raw);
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

export function mapDbRowToManagedLink(
  service: ServiceType,
  row: WorkerLinkDbRow,
  verifiedUser?: { sub: string; email: string } | null
): ManagedLink {
  const allowedEmails = parseAllowedEmailsJson(row.allowed_emails_json);
  const accessKeys = parseAccessKeysJson(row.access_keys_json);
  const isRevoked = row.is_revoked === 1;
  const revocationReason = isRevoked ? normalizeRevocationReason(row.revocation_reason) : null;
  const canReclaim = isRevoked
    ? canOwnerReclaimTombstone(
        {
          isRevoked,
          ownerSub: row.owner_sub,
          ownerEmail: row.owner_email,
          revocationReason,
        },
        verifiedUser ?? { sub: row.owner_sub, email: row.owner_email }
      )
    : false;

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
    isActive: row.is_active === 1 && !isRevoked,
    isRevoked,
    revokedAt: row.revoked_at ?? null,
    revocationReason,
    replacedBySlug: row.replaced_by_slug ?? null,
    canReclaim,
    requireKey: row.require_key === 1,
    accessKeys,
    recordingEnabled: row.recording_enabled === 1,
    e2eeEnabled: row.e2ee_enabled === 1,
    exportPolicy:
      row.export_policy === 'everyone' || row.export_policy === 'admins_only'
        ? row.export_policy
        : 'host_only',
    expiresAt: row.expires_at ?? null,
    createdAt: row.created_at,
    visitCount: Number(row.visit_count ?? 0),
  };
}

/**
 * Produces a safe public descriptor for RTC_LINKS_KV & public responses.
 * Strictly strips pin_hash, raw allowed_emails_json, raw access_keys_json, owner_sub, and owner_email.
 */
export function mapDbRowToSafeDescriptor(
  service: ServiceType,
  row: WorkerLinkDbRow,
  nowMs = Date.now()
): LinkPublicDescriptor {
  const allowedEmails = parseAllowedEmailsJson(row.allowed_emails_json);
  const accessKeys = parseAccessKeysJson(row.access_keys_json);
  const activeKeysCount = accessKeys.filter((k) => !k.isRevoked && k.usedCount < k.maxUses).length;
  const hasPin = Boolean(row.pin_hash);
  const waitingRoomEnabled = Boolean(row.waiting_room_enabled);
  const allowlistEnabled = allowedEmails.length > 0 || row.access_mode === 'allowlist';
  const isExpired = Boolean(row.expires_at && nowMs > Date.parse(row.expires_at));
  const isRevoked = row.is_revoked === 1;
  const requireKey = row.require_key === 1;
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
    isActive: row.is_active === 1 && !isRevoked,
    isRevoked,
    requireKey,
    recordingEnabled: row.recording_enabled === 1,
    e2eeEnabled: row.e2ee_enabled === 1,
    exportPolicy:
      row.export_policy === 'everyone' || row.export_policy === 'admins_only'
        ? row.export_policy
        : 'host_only',
    activeKeysCount,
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
    isRevoked: false,
    requireKey: false,
    activeKeysCount: 0,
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

  const hasAudioFile = Boolean(
    row.r2_object_key && row.r2_object_key.trim().length > 0 && Number(row.file_size_bytes || 0) > 0
  );

  return {
    id: row.episode_id,
    slug: row.slug,
    title: row.title,
    showName: row.show_name,
    hostName: row.host_name,
    ownerSub: row.owner_sub,
    channelId: row.channel_id ?? null,
    channelSlug: row.channel_slug ?? null,
    description: row.description,
    category: row.category || 'Produk & Desain',
    visibility: row.visibility,
    accessMode: row.visibility === 'private' ? 'sso_only' : 'open',
    publishedAt: row.published_at.slice(0, 10),
    durationSec: Number(row.duration_sec || 0),
    fileSizeMb: Number(((row.file_size_bytes || 0) / (1024 * 1024)).toFixed(2)),
    format,
    coverUrl,
    audioUrl: hasAudioFile ? `/api/cast/media/${encodeURIComponent(row.slug)}` : null,
    hasAudioFile,
    plays: Number(row.play_count || 0),
    synthSeed: index % 4,
  };
}

export function mapDbRowToCastChannel(row: WorkerCastChannelRow): CastChannel {
  return {
    id: row.channel_id,
    slug: row.slug,
    name: row.name,
    creatorAlias: (row.creator_alias || '').trim() || row.name,
    description: row.description || '',
    category: row.category || 'Umum',
    accentColor: row.accent_color || '#2563EB',
    visibility: row.visibility === 'unlisted' ? 'unlisted' : 'public',
    ownerSub: row.owner_sub,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
    isAutoGrouped: false,
  };
}

export function mapDbRowToRoomRecording(
  row: WorkerRoomRecordingRow,
  nowMs = Date.now()
): RoomRecording {
  const expiresAt = row.expires_at || computeRoomRecordingExpiry(row.created_at);
  const visibility: 'private' | 'unlisted' = row.visibility === 'unlisted' ? 'unlisted' : 'private';
  return {
    id: row.recording_id,
    roomSlug: row.room_slug,
    ownerSub: row.owner_sub,
    ownerName: row.owner_name || 'Penyelenggara vz.gay',
    title: row.title,
    visibility,
    hasPin: Boolean(row.pin_hash),
    mimeType: row.mime_type || 'video/webm',
    fileSizeBytes: Number(row.file_size_bytes || 0),
    durationSec: Number(row.duration_sec || 0),
    downloadUrl: `/api/room/recordings/${encodeURIComponent(row.recording_id)}/download`,
    shareUrl:
      visibility === 'unlisted' ? `https://room.vz.gay/rec/${encodeURIComponent(row.recording_id)}` : undefined,
    createdAt: row.created_at,
    expiresAt,
    remainingLabel: formatRemainingRetention(expiresAt, nowMs),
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
    channelId: row.channel_id ?? null,
    channelSlug: row.channel_slug ?? null,
    channelName: row.channel_name ?? null,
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
