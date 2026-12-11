/**
 * Cloudflare Worker Entry Point for VZ Talk, Room & Cast ("vzrtc" on Zone vz.gay)
 * Serves 3 independent subdomains (talk.vz.gay, room.vz.gay, cast.vz.gay) from 1 Worker Paid:
 * - 4 Dedicated D1 Databases (4 × 10 GB = 40 GB, starts clean with zero demo data):
 *     DB_MASTER (vz_rtc_db)  -> Global config, Auth0 user profiles, shard registry, audit logs
 *     DB_TALK   (vz_talk_db) -> talk.vz.gay links & 1:1 sessions
 *     DB_ROOM   (vz_room_db) -> room.vz.gay links, sessions & recording metadata
 *     DB_CAST   (vz_cast_db) -> cast.vz.gay links, public/private episodes & live spaces
 * - 2 Dedicated Workers KV Namespaces (isolated from vzmail / links.vz.gay):
 *     RTC_LINKS_KV (vzrtc-links-kv) -> Safe public shortlink descriptor cache (TTL 300s)
 *     RTC_CACHE_KV (vzrtc-cache-kv) -> SHA-256 Auth0 /userinfo cache (TTL 300s),
 *                                      Public RSS 2.0 XML cache (TTL 120s),
 *                                      PIN brute-force rate limiting (5 fails / 60s -> HTTP 429)
 * - 1 Unified APAC R2 Bucket:
 *     RTC_MEDIA (vz-rtc-media) -> Custom Domain https://rtc.vz.cdn.jajanserver.biz.id
 *       Prefixes: cast/episodes/*, cast/covers/*, room/recordings/*
 */

import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { LinkPublicDescriptor, LinkVisibility, ManagedLink, ServiceType } from '../src/types/rtc';
import {
  buildAdHocDescriptor,
  canOwnerReclaimTombstone,
  generateCaseSensitiveWorkerSlug,
  generatePersonalAccessKeys,
  mapDbRowToCastChannel,
  mapDbRowToCastEpisode,
  mapDbRowToCastLiveSpace,
  mapDbRowToManagedLink,
  mapDbRowToRoomRecording,
  mapDbRowToSafeDescriptor,
  NEUTRAL_SLUG_CONFLICT_MESSAGE,
  NEUTRAL_SLUG_NOT_FOUND_MESSAGE,
  normalizeWorkerSlug,
  parseAccessKeysJson,
  parseAllowedEmailsInput,
  parseAllowedEmailsJson,
  resolveAccessMode,
  type WorkerCastChannelRow,
  type WorkerCastEpisodeRow,
  type WorkerCastSpaceRow,
  type WorkerLinkDbRow,
  type WorkerRoomRecordingRow,
} from '../src/utils/workerMappers';
import {
  buildCastRssXml,
  deriveCastChannelCatalog,
  filterEpisodesByChannel,
  sanitizeChannelAccentColor,
  sanitizeChannelHandle,
  validateChannelHandleInput,
} from '../src/utils/castChannels';
import {
  canExposeInPublicSsrMeta,
  computeRoomRecordingExpiry,
  evaluateDirectCastAccess,
  evaluateSharedRecordingAccess,
  formatRemainingRetention,
  isRecordingExpired,
  validateMediaUploadMeta,
} from '../src/utils/recordingAndCastPolicy';
import {
  resolveAppRoute,
  resolveCrossSubdomainRedirect,
} from '../src/utils/routing';
import {
  buildSubdomainWebManifest,
  renderAppIconSvg,
  renderOgCardSvg,
  resolveRtcAppIdentity,
} from '../src/utils/ogSvgGenerator';
import {
  buildLlmsDiscoveryText,
  buildMultiSubdomainSitemapXml,
  buildRobotsTxt,
  computeRtcSeoMetadata,
  injectSsrSeoIntoHtml,
} from '../src/utils/seoManager';
import {
  BB_PIN_COMBINATIONS,
  buildTalkIdCallRoomSlug,
  evaluateTalkIdCreation,
  evaluateTalkIdReuse,
  generateTalkIdCode,
  MAX_ACTIVE_TALK_IDS_PER_ACCOUNT,
  MAX_LIFETIME_TALK_IDS_PER_ACCOUNT,
  matchesUnifiedAllowlist,
  normalizeTalkIdCode,
  ZANGI_NUMBER_COMBINATIONS,
} from '../src/utils/talkIdPolicy';
import {
  MAX_EPHEMERAL_CHAT_FILE_BYTES,
  parseSafeVzDeskShortcutUrl,
  sanitizeDownloadFilename,
  validateChatUploadFile,
} from '../src/utils/vzDeskCatalog';
import {
  buildWhipSdpAnswer,
  constantTimeTokenEqual,
  generateObsOverlayToken,
  generateObsStreamKey,
  validateWhipBearerAuth,
} from '../src/utils/obsIntegration';
import {
  buildFrameAncestorsCspHeader,
  createDefaultEmbedConfig,
  evaluateEmbedAccess,
  generateEmbedSiteToken,
  isValidEmbedTargetType,
  normalizeEmbedDomainPattern,
  normalizeEmbedDomainPolicy,
  parseAllowedDomainsInput,
  parseDeveloperEmbedPolicy,
  summarizeDeveloperEmbedPolicy,
} from '../src/utils/embedIntegration';
import {
  ALLOWED_RTC_AI_MODEL_IDS,
  buildRtcAiCacheKey,
  buildRtcAiMessages,
  DEFAULT_RTC_AI_MODEL,
  isValidRtcAiTaskType,
  matchDirectoryRecommendations,
  parseCastShowNotesFromAi,
  parseRoomPollDraftFromAi,
  resolveAllowedRtcAiModel,
  RTC_AI_CACHE_TTL_SEC,
  RTC_AI_MODELS,
  type RtcAiRequestPayload,
} from '../src/utils/rtcAiCatalog';
import {
  classifyUsAqi,
  estimateVirtualMeetingCarbonSavings,
  INDONESIAN_GRID_REGIONS,
  resolveGridRegionById,
  type CommuteTransportMode,
} from '../src/utils/pwaEcoTelemetry';
import {
  clearAllAiThreadsInD1,
  deleteAiThreadFromD1,
  listAiThreadsFromD1,
  patchAiThreadMetaInD1,
  syncGuestThreadsToD1,
  upsertAiThreadInD1,
} from './aiStore';
import type { RtcAiChatThread, RtcAiServiceScope } from '../src/utils/rtcAiMemory';
import type {
  EmbedSiteToken,
  EmbedStageConfig,
  EmbedTargetType,
  ObsServiceScope,
  ObsStageConfig,
  TalkIdRecord,
  TalkIdStyle,
} from '../src/types/rtc';
import {
  VZ_ACCOUNTS_DEFAULT_CLIENT_ID,
  VZ_ACCOUNTS_DEFAULT_ISSUER,
  VZ_MYACCOUNT_URL,
  buildIdentityCandidates,
  buildRtcInternalUserSummaryPayload,
  constantTimeEqualString,
  decodeJwtPayloadUnsafe,
  matchesAllowlistIdentity,
  matchesUserIdentity,
  normalizeEmailLower,
  normalizeIssuerUrl,
} from '../src/utils/vzAccountsAuth';

export { TalkSignalingDO, ConferenceRoomDO, CastStageDO } from './durable-objects';

interface DurableObjectNamespaceBinding {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(req: Request): Promise<Response> };
}

interface R2ObjectBodyLike {
  body: ReadableStream;
  size: number;
  httpMetadata?: { contentType?: string; contentDisposition?: string };
  range?: { offset: number; length: number };
}

interface R2BucketBinding {
  get(
    key: string,
    options?: { range?: { offset: number; length?: number } }
  ): Promise<R2ObjectBodyLike | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream | string,
    options?: { httpMetadata?: { contentType?: string; contentDisposition?: string } }
  ): Promise<unknown>;
  delete(key: string): Promise<void>;
}

interface KVNamespaceBinding {
  get(key: string, type?: 'text' | 'json'): Promise<unknown>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success: boolean }>;
}

interface D1DatabaseBinding {
  prepare(query: string): D1PreparedStatement;
}

interface AssetsBinding {
  fetch(req: Request): Promise<Response>;
}

interface WorkersAiBinding {
  run(
    model: string,
    input: {
      messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
      max_tokens?: number;
    }
  ): Promise<{ response?: string; choices?: Array<{ message?: { content?: string } }> }>;
}

export interface Env {
  ASSETS: AssetsBinding;
  AI?: WorkersAiBinding;
  VZACCOUNTS?: { fetch(req: Request): Promise<Response> };
  DB_MASTER: D1DatabaseBinding;
  DB_TALK: D1DatabaseBinding;
  DB_ROOM: D1DatabaseBinding;
  DB_CAST: D1DatabaseBinding;
  DB_AI?: D1DatabaseBinding;
  RTC_LINKS_KV?: KVNamespaceBinding;
  RTC_CACHE_KV?: KVNamespaceBinding;
  RTC_AI_KV?: KVNamespaceBinding;
  TALK_SIGNALING: DurableObjectNamespaceBinding;
  ROOM_CONFERENCE: DurableObjectNamespaceBinding;
  CAST_STAGE: DurableObjectNamespaceBinding;
  RTC_MEDIA: R2BucketBinding;
  VZ_ACCOUNTS_ISSUER?: string;
  VZ_ACCOUNTS_CLIENT_ID?: string;
  MYACCOUNT_URL?: string;
  INTERNAL_RPC_SECRET?: string;
  AUTH0_DOMAIN?: string;
  AUTH0_CLIENT_ID?: string;
  AUTH0_AUDIENCE?: string;
  CALLS_APP_ID: string;
  CALLS_APP_SECRET: string;
  TURN_SERVICE_ID: string;
  TURN_SERVICE_TOKEN: string;
  RTC_R2_PUBLIC_URL: string;
  CAST_R2_PUBLIC_URL?: string;
  GEMINI_API_KEY?: string;
  EMBED_ALLOWED_DOMAINS?: string;
  EMBED_DISALLOWED_DOMAINS?: string;
}

interface VerifiedAuth0Profile {
  sub: string;
  legacyAuth0Sub?: string | null;
  email: string;
  vzMail?: string | null;
  name: string;
  preferredUsername?: string;
  picture?: string;
}

interface PinRateLimitRecord {
  count: number;
  resetAt: number;
}

const KV_LINK_TTL_SEC = 300;
const KV_AUTH0_TTL_SEC = 300;
const KV_RSS_TTL_SEC = 120;
const KV_PIN_RL_TTL_SEC = 60;
const KV_USER_SYNC_TTL_SEC = 3600;
const KV_MAINTENANCE_TTL_SEC = 60;
const PIN_RATE_LIMIT_MAX_ATTEMPTS = 5;
const KV_CAST_RSS_KEY = 'rtc:cast:rss:v1';
const KV_MAINTENANCE_KEY = 'rtc:cfg:maintenance';

const migratedLinkTables = new Set<string>();

/**
 * Idempotently ensures tombstone soft-revoke & access-key columns exist on existing D1 tables.
 * Runs at most once per Worker isolate per table.
 */
async function ensureLinkTableColumns(db: D1DatabaseBinding | undefined, table: string): Promise<void> {
  if (!db || migratedLinkTables.has(table)) return;
  migratedLinkTables.add(table);
  const alterStatements = [
    `ALTER TABLE ${table} ADD COLUMN is_revoked INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE ${table} ADD COLUMN revoked_at TEXT`,
    `ALTER TABLE ${table} ADD COLUMN revocation_reason TEXT DEFAULT 'owner_revoked'`,
    `ALTER TABLE ${table} ADD COLUMN replaced_by_slug TEXT`,
    `ALTER TABLE ${table} ADD COLUMN require_key INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE ${table} ADD COLUMN access_keys_json TEXT NOT NULL DEFAULT '[]'`,
  ];
  if (table === 'room_links') {
    alterStatements.push(`ALTER TABLE room_links ADD COLUMN recording_enabled INTEGER NOT NULL DEFAULT 0`);
    alterStatements.push(`ALTER TABLE room_links ADD COLUMN e2ee_enabled INTEGER NOT NULL DEFAULT 0`);
    alterStatements.push(`ALTER TABLE room_links ADD COLUMN export_policy TEXT NOT NULL DEFAULT 'host_only'`);
  }
  for (const stmt of alterStatements) {
    try {
      await db.prepare(stmt).run();
    } catch {
      // Column already exists
    }
  }
}

async function ensureTalkIdsTable(db: D1DatabaseBinding | undefined): Promise<void> {
  if (!db || migratedLinkTables.has('talk_ids')) return;
  migratedLinkTables.add('talk_ids');
  const statements = [
    `CREATE TABLE IF NOT EXISTS talk_ids (
      id TEXT PRIMARY KEY,
      talk_code TEXT NOT NULL UNIQUE,
      normalized_code TEXT NOT NULL UNIQUE,
      style TEXT NOT NULL DEFAULT 'bb_pin',
      label TEXT NOT NULL DEFAULT 'Utama',
      owner_sub TEXT NOT NULL,
      display_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      revoked_at TEXT,
      replaced_by_code TEXT,
      require_key INTEGER NOT NULL DEFAULT 0,
      access_keys_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_talk_ids_owner_active ON talk_ids(owner_sub, created_at DESC) WHERE status = 'active'`,
    `CREATE INDEX IF NOT EXISTS idx_talk_ids_owner_revoked ON talk_ids(owner_sub, revoked_at DESC) WHERE status = 'revoked'`,
  ];
  for (const stmt of statements) {
    try {
      await db.prepare(stmt).run();
    } catch {
      // Already exists
    }
  }
}

interface WorkerTalkIdRow {
  id: string;
  talk_code: string;
  normalized_code: string;
  style: TalkIdStyle;
  label: string;
  owner_sub: string;
  display_name: string;
  status: 'active' | 'revoked';
  revoked_at?: string | null;
  replaced_by_code?: string | null;
  require_key?: number | null;
  access_keys_json?: string | null;
  created_at: string;
}

function mapTalkIdRow(row: WorkerTalkIdRow): TalkIdRecord {
  return {
    id: row.id,
    talkCode: row.talk_code,
    normalizedCode: row.normalized_code,
    style: row.style === 'zangi_number' ? 'zangi_number' : 'bb_pin',
    label: row.label || 'Utama',
    ownerSub: row.owner_sub,
    displayName: row.display_name || 'Pengguna vz.gay',
    status: row.status === 'revoked' ? 'revoked' : 'active',
    revokedAt: row.revoked_at ?? null,
    replacedByCode: row.replaced_by_code ?? null,
    requireKey: row.require_key === 1,
    accessKeys: parseAccessKeysJson(row.access_keys_json),
    createdAt: row.created_at,
  };
}

async function getActiveTalkIdsForOwner(
  env: Env,
  ownerOrIdentity: string | { sub: string; legacyAuth0Sub?: string | null }
): Promise<string[]> {
  if (!env.DB_TALK || !ownerOrIdentity) return [];
  const subs =
    typeof ownerOrIdentity === 'string'
      ? [ownerOrIdentity]
      : buildIdentityCandidates({
          vzSub: ownerOrIdentity.sub,
          legacyAuth0Sub: ownerOrIdentity.legacyAuth0Sub,
        }).subs;
  if (subs.length === 0) return [];
  try {
    await ensureTalkIdsTable(env.DB_TALK);
    const placeholders = subs.map(() => '?').join(', ');
    const { results } = await env.DB_TALK.prepare(
      `SELECT normalized_code FROM talk_ids WHERE owner_sub IN (${placeholders}) AND status = 'active'`
    )
      .bind(...subs)
      .all<{ normalized_code: string }>();
    return results.map((r) => r.normalized_code).filter(Boolean);
  } catch {
    return [];
  }
}

async function ensureRoomRecordingsColumns(db: D1DatabaseBinding | undefined): Promise<void> {
  if (!db || migratedLinkTables.has('room_recordings')) return;
  migratedLinkTables.add('room_recordings');
  const alterStatements = [
    `ALTER TABLE room_recordings ADD COLUMN mime_type TEXT NOT NULL DEFAULT 'video/webm'`,
    `ALTER TABLE room_recordings ADD COLUMN expires_at TEXT`,
    `ALTER TABLE room_recordings ADD COLUMN owner_name TEXT NOT NULL DEFAULT 'Penyelenggara vz.gay'`,
    `ALTER TABLE room_recordings ADD COLUMN pin_hash TEXT`,
  ];
  for (const stmt of alterStatements) {
    try {
      await db.prepare(stmt).run();
    } catch {
      // Column already exists
    }
  }
}

async function ensureCastChannelsSchema(db: D1DatabaseBinding | undefined): Promise<void> {
  if (!db || migratedLinkTables.has('cast_channels')) return;
  migratedLinkTables.add('cast_channels');
  const statements = [
    `CREATE TABLE IF NOT EXISTS cast_channels (
      channel_id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      creator_alias TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'Umum',
      accent_color TEXT NOT NULL DEFAULT '#2563EB',
      visibility TEXT NOT NULL DEFAULT 'public',
      owner_sub TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )`,
    `CREATE INDEX IF NOT EXISTS idx_cast_channels_owner ON cast_channels(owner_sub, created_at DESC)`,
    `CREATE INDEX IF NOT EXISTS idx_cast_channels_public ON cast_channels(created_at DESC) WHERE visibility = 'public'`,
    `ALTER TABLE cast_episodes ADD COLUMN channel_id TEXT`,
    `ALTER TABLE cast_episodes ADD COLUMN channel_slug TEXT`,
    `ALTER TABLE cast_live_spaces ADD COLUMN channel_id TEXT`,
    `ALTER TABLE cast_live_spaces ADD COLUMN channel_slug TEXT`,
    `ALTER TABLE cast_live_spaces ADD COLUMN channel_name TEXT`,
  ];
  for (const stmt of statements) {
    try {
      await db.prepare(stmt).run();
    } catch {
      // Table/column already exists
    }
  }
}

/**
 * Generates an 8-character case-sensitive random alphanumeric slug guaranteed not to exist
 * in the target table (including tombstone revoked rows, ensuring 0% reuse).
 */
async function generateUniqueCaseSensitiveSlug(
  db: D1DatabaseBinding,
  table: string,
  idColumn = 'id'
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const candidate = generateCaseSensitiveWorkerSlug(8);
    const conflict = await db
      .prepare(`SELECT ${idColumn} FROM ${table} WHERE slug = ? LIMIT 1`)
      .bind(candidate)
      .first();
    if (!conflict) {
      return candidate;
    }
  }
  return generateCaseSensitiveWorkerSlug(10);
}

function buildLinkKvKey(service: ServiceType, slug: string): string {
  return `rtc:link:${service}:${slug}`;
}

function buildPinRateLimitKvKey(clientIp: string, service: ServiceType, slug: string): string {
  return `rtc:pinrl:${clientIp}:${service}:${slug}`;
}

function getServiceDb(env: Env, service: ServiceType): { db: D1DatabaseBinding | undefined; table: string } {
  if (service === 'talk') return { db: env.DB_TALK, table: 'talk_links' };
  if (service === 'room') return { db: env.DB_ROOM, table: 'room_links' };
  return { db: env.DB_CAST, table: 'cast_links' };
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = request.headers.get('X-Forwarded-For');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim();
    if (first) return first;
  }
  return 'unknown';
}

async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hashPinScrypt(pin: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(pin.trim(), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPinScrypt(pin: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !pin) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = scryptSync(pin.trim(), salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
}

export async function purgeLinkDescriptorCache(
  env: Env,
  service: ServiceType,
  slug: string
): Promise<void> {
  if (!env.RTC_LINKS_KV) return;
  try {
    await env.RTC_LINKS_KV.delete(buildLinkKvKey(service, slug));
  } catch {
    // Non-fatal cache invalidation error
  }
}

export async function purgeCastRssCache(env: Env): Promise<void> {
  if (!env.RTC_CACHE_KV) return;
  try {
    await env.RTC_CACHE_KV.delete(KV_CAST_RSS_KEY);
  } catch {
    // Non-fatal cache invalidation error
  }
}

function getGrantSigningSecret(env: Env): string {
  return `${env.AUTH0_CLIENT_ID || 'vzrtc'}:${env.TURN_SERVICE_TOKEN || env.CALLS_APP_SECRET || 'vz-rtc-grant-v1'}`;
}

function issueCastAccessGrant(env: Env, slug: string, ttlSec = 7200): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const payload = `${slug}:${exp}`;
  const sig = createHmac('sha256', getGrantSigningSecret(env)).update(payload).digest('hex');
  return `${exp}.${sig}`;
}

function verifyCastAccessGrant(env: Env, slug: string, rawGrant: string | null | undefined): boolean {
  if (!rawGrant || !slug) return false;
  const dotIdx = rawGrant.indexOf('.');
  if (dotIdx <= 0) return false;
  const expStr = rawGrant.slice(0, dotIdx);
  const sigHex = rawGrant.slice(dotIdx + 1);
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) return false;
  const expected = createHmac('sha256', getGrantSigningSecret(env))
    .update(`${slug}:${exp}`)
    .digest('hex');
  if (sigHex.length !== expected.length) return false;
  try {
    return timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function issueRecordingAccessGrant(env: Env, recordingId: string, ttlSec = 7200): string {
  return issueCastAccessGrant(env, `rec:${recordingId}`, ttlSec);
}

function verifyRecordingAccessGrant(
  env: Env,
  recordingId: string,
  rawGrant: string | null | undefined
): boolean {
  return verifyCastAccessGrant(env, `rec:${recordingId}`, rawGrant);
}

/**
 * Synchronizes VZ Cast companion tables (`cast_episodes` and `cast_live_spaces`) whenever
 * a `cast_links` record changes visibility, title, description, active state, slug, or is revoked.
 * Always purges the RSS 2.0 edge cache so private/revoked items vanish immediately.
 */
async function syncCastCompanionTables(
  env: Env,
  opts: {
    oldSlug: string;
    nextSlug?: string;
    nextTitle?: string;
    nextDescription?: string;
    nextVisibility?: LinkVisibility;
    nextIsActive?: boolean;
    isRevoked?: boolean;
  }
): Promise<void> {
  if (!env.DB_CAST) return;
  const nextSlug = opts.nextSlug || opts.oldSlug;
  const effectiveVisibility: LinkVisibility =
    opts.isRevoked || opts.nextIsActive === false
      ? 'private'
      : opts.nextVisibility || 'private';

  try {
    if (opts.isRevoked) {
      await env.DB_CAST.prepare(
        `UPDATE cast_episodes SET visibility = 'private' WHERE slug = ?`
      )
        .bind(opts.oldSlug)
        .run();
      await env.DB_CAST.prepare(
        `UPDATE cast_live_spaces SET visibility = 'private', status = 'ended' WHERE slug = ?`
      )
        .bind(opts.oldSlug)
        .run();
    } else {
      await env.DB_CAST.prepare(
        `UPDATE cast_episodes
         SET slug = ?,
             visibility = ?,
             title = COALESCE(?, title),
             description = COALESCE(?, description)
         WHERE slug = ?`
      )
        .bind(
          nextSlug,
          effectiveVisibility,
          opts.nextTitle ?? null,
          opts.nextDescription ?? null,
          opts.oldSlug
        )
        .run();
      await env.DB_CAST.prepare(
        `UPDATE cast_live_spaces
         SET slug = ?,
             visibility = ?,
             title = COALESCE(?, title)
         WHERE slug = ?`
      )
        .bind(nextSlug, effectiveVisibility, opts.nextTitle ?? null, opts.oldSlug)
        .run();
    }
  } catch {
    // Non-fatal if companion row does not exist
  }

  await purgeCastRssCache(env);
}

/**
 * Parses a single HTTP Range header (`bytes=start-end`) for R2 partial-content streaming.
 */
function parseHttpRangeHeader(
  rangeHeader: string | null,
  totalSize?: number
): { offset: number; length?: number } | null {
  if (!rangeHeader) return null;
  const match = rangeHeader.trim().match(/^bytes=(\d+)-(\d*)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : undefined;
  if (!Number.isFinite(start) || start < 0) return null;
  if (end !== undefined && (!Number.isFinite(end) || end < start)) return null;
  if (totalSize !== undefined && start >= totalSize) return null;
  const clampedEnd =
    end !== undefined && totalSize !== undefined ? Math.min(end, totalSize - 1) : end;
  return {
    offset: start,
    length: clampedEnd !== undefined ? clampedEnd - start + 1 : undefined,
  };
}

/**
 * Lazily purges expired 7-day VZ Room recordings from R2 and D1 for a given owner.
 */
async function purgeExpiredRoomRecordings(env: Env, ownerSub?: string): Promise<void> {
  if (!env.DB_ROOM) return;
  try {
    await ensureRoomRecordingsColumns(env.DB_ROOM);
    const nowIso = new Date().toISOString();
    const stmt = ownerSub
      ? env.DB_ROOM.prepare(
          `SELECT recording_id, r2_object_key FROM room_recordings
           WHERE owner_sub = ? AND expires_at IS NOT NULL AND expires_at <= ?
           LIMIT 50`
        ).bind(ownerSub, nowIso)
      : env.DB_ROOM.prepare(
          `SELECT recording_id, r2_object_key FROM room_recordings
           WHERE expires_at IS NOT NULL AND expires_at <= ?
           LIMIT 50`
        ).bind(nowIso);
    const { results } = await stmt.all<{ recording_id: string; r2_object_key: string }>();
    for (const item of results) {
      if (env.RTC_MEDIA && item.r2_object_key) {
        try {
          await env.RTC_MEDIA.delete(item.r2_object_key);
        } catch {
          // Non-fatal R2 delete error
        }
      }
      await env.DB_ROOM.prepare(`DELETE FROM room_recordings WHERE recording_id = ?`)
        .bind(item.recording_id)
        .run();
    }
  } catch {
    // Non-fatal lazy sweep error
  }
}

/**
 * Syncs authenticated Auth0 user profile into DB_MASTER.users (throttled to 1x/hour per user
 * via RTC_CACHE_KV to save D1 Rows Written) and appends a structured audit log entry to
 * DB_MASTER.audit_logs on every mutation. Non-blocking if DB_MASTER isn't migrated yet.
 */
async function syncMasterUserAndAudit(
  env: Env,
  user: VerifiedAuth0Profile,
  service: 'master' | ServiceType,
  action: string,
  targetId: string,
  detail: Record<string, unknown> = {}
): Promise<void> {
  if (!env.DB_MASTER) return;
  try {
    let shouldUpsertUser = true;
    let userSyncKey: string | null = null;
    if (env.RTC_CACHE_KV) {
      try {
        userSyncKey = `rtc:usersync:${await sha256Hex(user.sub)}`;
        const synced = (await env.RTC_CACHE_KV.get(userSyncKey, 'text')) as string | null;
        if (synced === '1') {
          shouldUpsertUser = false;
        }
      } catch {
        shouldUpsertUser = true;
      }
    }

    if (shouldUpsertUser) {
      await env.DB_MASTER.prepare(
        `INSERT INTO users (auth0_sub, email, display_name, avatar_url, last_seen_at)
         VALUES (?, ?, ?, ?, datetime('now'))
         ON CONFLICT(auth0_sub) DO UPDATE SET
           email = excluded.email,
           display_name = excluded.display_name,
           avatar_url = COALESCE(excluded.avatar_url, users.avatar_url),
           last_seen_at = datetime('now')`
      )
        .bind(user.sub, user.email || `${user.sub}@users.vz.gay`, user.name, user.picture || null)
        .run();

      if (env.RTC_CACHE_KV && userSyncKey) {
        try {
          await env.RTC_CACHE_KV.put(userSyncKey, '1', { expirationTtl: KV_USER_SYNC_TTL_SEC });
        } catch {
          // Non-fatal cache write
        }
      }
    }

    await env.DB_MASTER.prepare(
      `INSERT INTO audit_logs (id, actor_sub, actor_email, service, action, target_id, detail_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        createId('aud'),
        user.sub,
        user.email,
        service,
        action,
        targetId,
        JSON.stringify(detail).slice(0, 1000)
      )
      .run();
  } catch {
    // Non-fatal if DB_MASTER schema has not been migrated yet
  }
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function resolveR2BaseUrl(env: Env): string {
  return (
    env.RTC_R2_PUBLIC_URL ||
    env.CAST_R2_PUBLIC_URL ||
    'https://rtc.vz.cdn.jajanserver.biz.id'
  ).replace(/\/+$/, '');
}

function resolveVzAccountsIssuer(env: Env): string {
  if (env.VZ_ACCOUNTS_ISSUER && env.VZ_ACCOUNTS_ISSUER.trim()) {
    return normalizeIssuerUrl(env.VZ_ACCOUNTS_ISSUER);
  }
  if (env.AUTH0_DOMAIN && env.AUTH0_DOMAIN.trim()) {
    const raw = env.AUTH0_DOMAIN.trim();
    return normalizeIssuerUrl(raw.startsWith('http') ? raw : `https://${raw}`);
  }
  return VZ_ACCOUNTS_DEFAULT_ISSUER;
}

function resolveVzAccountsClientId(env: Env): string {
  return (env.VZ_ACCOUNTS_CLIENT_ID || VZ_ACCOUNTS_DEFAULT_CLIENT_ID).trim() || VZ_ACCOUNTS_DEFAULT_CLIENT_ID;
}

async function fetchFromVzAccounts(env: Env, pathAndQuery: string, init?: RequestInit): Promise<Response> {
  const issuer = resolveVzAccountsIssuer(env);
  const targetUrl = `${issuer}${pathAndQuery.startsWith('/') ? pathAndQuery : `/${pathAndQuery}`}`;
  if (env.VZACCOUNTS) {
    return env.VZACCOUNTS.fetch(new Request(targetUrl, init));
  }
  return fetch(targetUrl, init);
}

interface JwksKeyLike {
  kid?: string;
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
  alg?: string;
  use?: string;
}

let cachedJwksMemory: { issuer: string; keys: JwksKeyLike[]; expiresAt: number } | null = null;

async function verifyEs256JwtWithJwks(token: string, env: Env): Promise<Record<string, unknown> | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'ES256') return null;
    const payload = decodeJwtPayloadUnsafe(token);
    if (!payload || typeof payload.sub !== 'string' || !payload.sub) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number' && payload.exp < nowSec - 15) return null;

    const issuer = resolveVzAccountsIssuer(env);
    if (typeof payload.iss === 'string' && normalizeIssuerUrl(payload.iss) !== issuer) return null;

    let keys: JwksKeyLike[] = [];
    if (cachedJwksMemory && cachedJwksMemory.issuer === issuer && cachedJwksMemory.expiresAt > Date.now()) {
      keys = cachedJwksMemory.keys;
    } else {
      const jwksRes = await fetchFromVzAccounts(env, '/.well-known/jwks.json', { method: 'GET' });
      if (!jwksRes.ok) return null;
      const jwksJson = (await jwksRes.json()) as { keys?: JwksKeyLike[] };
      keys = Array.isArray(jwksJson.keys) ? jwksJson.keys : [];
      cachedJwksMemory = { issuer, keys, expiresAt: Date.now() + 10 * 60 * 1000 };
    }

    const matchingKeys = keys.filter(
      (k) => k.kty === 'EC' && k.crv === 'P-256' && (!header.kid || !k.kid || k.kid === header.kid)
    );
    if (matchingKeys.length === 0) return null;

    const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sigBytes = Uint8Array.from(Buffer.from(sigB64, 'base64url'));

    for (const jwk of matchingKeys) {
      try {
        const key = await crypto.subtle.importKey(
          'jwk',
          jwk as JsonWebKey,
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['verify']
        );
        const valid = await crypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          key,
          sigBytes,
          dataBytes
        );
        if (valid) return payload;
      } catch {
        // try next key
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function verifyVzAccessToken(
  token: string,
  env: Env,
  cacheKv?: KVNamespaceBinding
): Promise<VerifiedAuth0Profile | null> {
  const cleanToken = token.trim();
  if (!cleanToken || cleanToken.length < 16) return null;
  const kv = cacheKv || env.RTC_CACHE_KV;

  let kvKey: string | null = null;
  if (kv) {
    try {
      const tokenHash = await sha256Hex(cleanToken);
      kvKey = `rtc:vzacct:${tokenHash}`;
      const cached = (await kv.get(kvKey, 'json')) as VerifiedAuth0Profile | null;
      if (cached && cached.sub) {
        return cached;
      }
    } catch {
      // Fall through to live verification
    }
  }

  let profile: VerifiedAuth0Profile | null = null;

  // 1. Primary verification via Akun VZ /oauth/userinfo (supports Service Binding or HTTPS)
  try {
    const res = await fetchFromVzAccounts(env, '/oauth/userinfo', {
      headers: { Authorization: `Bearer ${cleanToken}` },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        sub?: string;
        legacy_auth0_sub?: string;
        email?: string;
        vz_mail?: string;
        name?: string;
        preferred_username?: string;
        nickname?: string;
        picture?: string;
      };
      if (data.sub) {
        const cleanEmail = normalizeEmailLower(data.email);
        const cleanVzMail = normalizeEmailLower(data.vz_mail);
        profile = {
          sub: data.sub.trim(),
          legacyAuth0Sub: typeof data.legacy_auth0_sub === 'string' ? data.legacy_auth0_sub.trim() : null,
          email: cleanEmail || cleanVzMail,
          vzMail: cleanVzMail || null,
          name:
            (data.name || data.preferred_username || data.nickname || cleanEmail || cleanVzMail || 'Pengguna Akun VZ').trim(),
          preferredUsername:
            typeof data.preferred_username === 'string' ? data.preferred_username.trim() : undefined,
          picture: typeof data.picture === 'string' ? data.picture : undefined,
        };
      }
    }
  } catch {
    // Fall through to cryptographic JWKS verification
  }

  // 2. Cryptographic ES256 JWKS verification fallback (works even if /oauth/userinfo is transiently unavailable)
  if (!profile) {
    const verifiedClaims = await verifyEs256JwtWithJwks(cleanToken, env);
    if (verifiedClaims && typeof verifiedClaims.sub === 'string') {
      const cleanEmail = normalizeEmailLower(typeof verifiedClaims.email === 'string' ? verifiedClaims.email : '');
      const cleanVzMail = normalizeEmailLower(
        typeof verifiedClaims.vz_mail === 'string' ? verifiedClaims.vz_mail : ''
      );
      const preferredUsername =
        typeof verifiedClaims.preferred_username === 'string'
          ? verifiedClaims.preferred_username.trim()
          : undefined;
      profile = {
        sub: verifiedClaims.sub.trim(),
        legacyAuth0Sub:
          typeof verifiedClaims.legacy_auth0_sub === 'string' ? verifiedClaims.legacy_auth0_sub.trim() : null,
        email: cleanEmail || cleanVzMail,
        vzMail: cleanVzMail || null,
        name:
          (typeof verifiedClaims.name === 'string' && verifiedClaims.name.trim()) ||
          preferredUsername ||
          cleanEmail ||
          cleanVzMail ||
          'Pengguna Akun VZ',
        preferredUsername,
        picture: typeof verifiedClaims.picture === 'string' ? verifiedClaims.picture : undefined,
      };
    }
  }

  if (!profile) return null;

  if (kv && kvKey) {
    try {
      await kv.put(kvKey, JSON.stringify(profile), {
        expirationTtl: KV_AUTH0_TTL_SEC,
      });
    } catch {
      // Non-fatal cache write failure
    }
  }

  return profile;
}

async function verifyAuth0Bearer(
  request: Request,
  domainOrIssuer: string,
  cacheKv?: KVNamespaceBinding,
  env?: Env
): Promise<VerifiedAuth0Profile | null> {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token || token.length < 16) return null;

  const syntheticEnv: Env = env || ({
    VZ_ACCOUNTS_ISSUER: domainOrIssuer.startsWith('http') ? domainOrIssuer : `https://${domainOrIssuer}`,
    RTC_CACHE_KV: cacheKv,
  } as Env);
  return verifyVzAccessToken(token, syntheticEnv, cacheKv);
}

function buildOidcPopupCallbackHtml(): string {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>Menyelesaikan Masuk Akun VZ...</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { padding: 24px 28px; border-radius: 16px; background: #1e293b; border: 1px solid #334155; text-align: center; max-width: 360px; }
    p { margin: 8px 0 0; font-size: 14px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <strong>Menyelesaikan otorisasi Akun VZ...</strong>
    <p>Jendela ini akan tertutup otomatis.</p>
  </div>
  <script>
    (function() {
      var params = new URLSearchParams(window.location.search);
      var code = params.get('code') || '';
      var state = params.get('state') || '';
      var error = params.get('error') || '';
      var errorDescription = params.get('error_description') || '';
      if (window.opener && window.opener !== window) {
        try {
          window.opener.postMessage({
            type: 'VZ_OIDC_CALLBACK',
            code: code,
            state: state,
            error: error,
            errorDescription: errorDescription
          }, window.location.origin);
          window.close();
          return;
        } catch (e) {}
      }
      // Top-level navigation fallback: hand off to SPA root with code & state intact
      var target = new URL('/', window.location.origin);
      if (code) target.searchParams.set('code', code);
      if (state) target.searchParams.set('state', state);
      if (error) target.searchParams.set('error', error);
      if (errorDescription) target.searchParams.set('error_description', errorDescription);
      window.location.replace(target.toString());
    })();
  </script>
</body>
</html>`;
}

function buildSqlSubEmailFilter(
  subCol: string,
  emailCol: string | null,
  candidates: { subs: string[]; emails: string[] }
): { whereSql: string; bindings: string[] } | null {
  const parts: string[] = [];
  const bindings: string[] = [];
  if (candidates.subs.length > 0) {
    parts.push(`${subCol} IN (${candidates.subs.map(() => '?').join(', ')})`);
    bindings.push(...candidates.subs);
  }
  if (emailCol && candidates.emails.length > 0) {
    parts.push(`lower(${emailCol}) IN (${candidates.emails.map(() => '?').join(', ')})`);
    bindings.push(...candidates.emails);
  }
  if (parts.length === 0) return null;
  return { whereSql: `(${parts.join(' OR ')})`, bindings };
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

async function handleInternalUserSummary(request: Request, env: Env, url: URL): Promise<Response> {
  const configuredSecret = (env.INTERNAL_RPC_SECRET || '').trim();
  if (!configuredSecret) {
    return Response.json(
      { ok: false, error: 'INTERNAL_RPC_SECRET belum dikonfigurasi pada Worker vzrtc.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const providedSecret = request.headers.get('X-VZ-Internal-Secret') || '';
  if (!constantTimeEqualString(providedSecret, configuredSecret)) {
    return Response.json(
      { ok: false, error: 'Unauthorized internal service request.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const vzSub = (request.headers.get('X-VZ-User-Sub') || '').trim();
  const legacySub = (request.headers.get('X-VZ-Legacy-Sub') || '').trim();
  const userEmail = normalizeEmailLower(request.headers.get('X-VZ-User-Email'));
  const vzMail = normalizeEmailLower(
    request.headers.get('X-VZ-User-VzMail') || request.headers.get('X-VZ-Mail')
  );

  const candidates = buildIdentityCandidates({
    vzSub,
    legacyAuth0Sub: legacySub,
    email: userEmail,
    vzMail,
  });

  if (candidates.subs.length === 0 && candidates.emails.length === 0) {
    return Response.json(
      { ok: false, error: 'Missing user identity headers.' },
      { status: 400, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  // Strictly READ-ONLY D1 queries (never mutates DB or wakes Durable Objects)
  let talkLinksCount = 0;
  let roomLinksCount = 0;
  let castLinksCount = 0;
  let talkIdsCount = 0;
  let recordingsCount = 0;
  let castChannelsCount = 0;
  let castEpisodesCount = 0;
  let castLiveSpacesCount = 0;
  let recentLinkTitle: string | null = null;
  let recentTalkId: string | null = null;
  let recentChannelName: string | null = null;
  let lastActivityAt = 0;

  const linkFilter = buildSqlSubEmailFilter('owner_sub', 'owner_email', candidates);
  const subOnlyFilter = buildSqlSubEmailFilter('owner_sub', null, candidates);

  await Promise.all([
    // DB_ROOM: room_links + room_recordings (read-only)
    (async () => {
      if (!env.DB_ROOM) return;
      if (linkFilter) {
        try {
          const row = await env.DB_ROOM.prepare(
            `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest_at FROM room_links WHERE ${linkFilter.whereSql} AND COALESCE(is_revoked, 0) = 0`
          )
            .bind(...linkFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          roomLinksCount = Number(row?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(row?.latest_at));

          if (roomLinksCount > 0) {
            const latestLink = await env.DB_ROOM.prepare(
              `SELECT title FROM room_links WHERE ${linkFilter.whereSql} AND COALESCE(is_revoked, 0) = 0 ORDER BY created_at DESC LIMIT 1`
            )
              .bind(...linkFilter.bindings)
              .first<{ title?: string | null }>();
            if (latestLink?.title) recentLinkTitle = latestLink.title;
          }
        } catch {
          // table may not exist yet
        }
      }
      if (subOnlyFilter) {
        try {
          const recRow = await env.DB_ROOM.prepare(
            `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest_at FROM room_recordings WHERE ${subOnlyFilter.whereSql}`
          )
            .bind(...subOnlyFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          recordingsCount = Number(recRow?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(recRow?.latest_at));
        } catch {
          // ignore
        }
      }
    })(),

    // DB_TALK: talk_links + talk_ids (read-only)
    (async () => {
      if (!env.DB_TALK) return;
      if (linkFilter) {
        try {
          const row = await env.DB_TALK.prepare(
            `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest_at FROM talk_links WHERE ${linkFilter.whereSql} AND COALESCE(is_revoked, 0) = 0`
          )
            .bind(...linkFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          talkLinksCount = Number(row?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(row?.latest_at));
        } catch {
          // ignore
        }
      }
      if (subOnlyFilter) {
        try {
          const idRow = await env.DB_TALK.prepare(
            `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest_at FROM talk_ids WHERE ${subOnlyFilter.whereSql} AND status = 'active'`
          )
            .bind(...subOnlyFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          talkIdsCount = Number(idRow?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(idRow?.latest_at));
          if (talkIdsCount > 0) {
            const latestId = await env.DB_TALK.prepare(
              `SELECT talk_code FROM talk_ids WHERE ${subOnlyFilter.whereSql} AND status = 'active' ORDER BY created_at DESC LIMIT 1`
            )
              .bind(...subOnlyFilter.bindings)
              .first<{ talk_code?: string | null }>();
            if (latestId?.talk_code) recentTalkId = latestId.talk_code;
          }
        } catch {
          // ignore
        }
      }
    })(),

    // DB_CAST: cast_links + cast_channels + cast_episodes + cast_live_spaces (read-only)
    (async () => {
      if (!env.DB_CAST) return;
      if (linkFilter) {
        try {
          const row = await env.DB_CAST.prepare(
            `SELECT COUNT(*) AS cnt, MAX(created_at) AS latest_at FROM cast_links WHERE ${linkFilter.whereSql} AND COALESCE(is_revoked, 0) = 0`
          )
            .bind(...linkFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          castLinksCount = Number(row?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(row?.latest_at));
        } catch {
          // ignore
        }
      }
      if (subOnlyFilter) {
        try {
          const chRow = await env.DB_CAST.prepare(
            `SELECT COUNT(*) AS cnt, MAX(COALESCE(updated_at, created_at)) AS latest_at FROM cast_channels WHERE ${subOnlyFilter.whereSql}`
          )
            .bind(...subOnlyFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          castChannelsCount = Number(chRow?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(chRow?.latest_at));
          if (castChannelsCount > 0) {
            const latestCh = await env.DB_CAST.prepare(
              `SELECT name FROM cast_channels WHERE ${subOnlyFilter.whereSql} ORDER BY COALESCE(updated_at, created_at) DESC LIMIT 1`
            )
              .bind(...subOnlyFilter.bindings)
              .first<{ name?: string | null }>();
            if (latestCh?.name) recentChannelName = latestCh.name;
          }
        } catch {
          // ignore
        }
        try {
          const epRow = await env.DB_CAST.prepare(
            `SELECT COUNT(*) AS cnt, MAX(published_at) AS latest_at FROM cast_episodes WHERE ${subOnlyFilter.whereSql}`
          )
            .bind(...subOnlyFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          castEpisodesCount = Number(epRow?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(epRow?.latest_at));
        } catch {
          // ignore
        }
        try {
          const liveRow = await env.DB_CAST.prepare(
            `SELECT COUNT(*) AS cnt, MAX(started_at) AS latest_at FROM cast_live_spaces WHERE ${subOnlyFilter.whereSql}`
          )
            .bind(...subOnlyFilter.bindings)
            .first<{ cnt?: number; latest_at?: string | null }>();
          castLiveSpacesCount = Number(liveRow?.cnt || 0);
          lastActivityAt = Math.max(lastActivityAt, parseTimestampMs(liveRow?.latest_at));
        } catch {
          // ignore
        }
      }
    })(),
  ]);

  const payload = buildRtcInternalUserSummaryPayload({
    linksCount: talkLinksCount + roomLinksCount + castLinksCount,
    talkIdsCount,
    roomLinksCount,
    castChannelsCount,
    castEpisodesCount,
    castLiveSpacesCount,
    recordingsCount,
    recentLinkTitle,
    recentTalkId,
    recentChannelName,
    lastActivityAt: lastActivityAt > 0 ? lastActivityAt : null,
    requestedServiceId: url.searchParams.get('serviceId'),
    requestedDomain: url.searchParams.get('domain'),
  });

  return Response.json(payload, {
    status: 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}

async function checkPinRateLimit(
  cacheKv: KVNamespaceBinding | undefined,
  clientIp: string,
  service: ServiceType,
  slug: string
): Promise<{ blocked: boolean; retryAfterSec: number; currentCount: number; resetAt: number }> {
  const now = Date.now();
  if (!cacheKv) {
    return { blocked: false, retryAfterSec: 0, currentCount: 0, resetAt: now + KV_PIN_RL_TTL_SEC * 1000 };
  }
  try {
    const key = buildPinRateLimitKvKey(clientIp, service, slug);
    const existing = (await cacheKv.get(key, 'json')) as PinRateLimitRecord | null;
    if (!existing || now >= existing.resetAt) {
      return { blocked: false, retryAfterSec: 0, currentCount: 0, resetAt: now + KV_PIN_RL_TTL_SEC * 1000 };
    }
    if (existing.count >= PIN_RATE_LIMIT_MAX_ATTEMPTS) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      return { blocked: true, retryAfterSec, currentCount: existing.count, resetAt: existing.resetAt };
    }
    return { blocked: false, retryAfterSec: 0, currentCount: existing.count, resetAt: existing.resetAt };
  } catch {
    return { blocked: false, retryAfterSec: 0, currentCount: 0, resetAt: now + KV_PIN_RL_TTL_SEC * 1000 };
  }
}

async function recordFailedPinAttempt(
  cacheKv: KVNamespaceBinding | undefined,
  clientIp: string,
  service: ServiceType,
  slug: string,
  currentCount: number,
  resetAt: number
): Promise<void> {
  if (!cacheKv) return;
  try {
    const key = buildPinRateLimitKvKey(clientIp, service, slug);
    const remainingSec = Math.max(60, Math.ceil((resetAt - Date.now()) / 1000));
    await cacheKv.put(
      key,
      JSON.stringify({ count: currentCount + 1, resetAt } satisfies PinRateLimitRecord),
      { expirationTtl: remainingSec }
    );
  } catch {
    // Non-fatal
  }
}

async function clearPinRateLimit(
  cacheKv: KVNamespaceBinding | undefined,
  clientIp: string,
  service: ServiceType,
  slug: string
): Promise<void> {
  if (!cacheKv) return;
  try {
    await cacheKv.delete(buildPinRateLimitKvKey(clientIp, service, slug));
  } catch {
    // Non-fatal
  }
}

async function findLinkByIdAcrossDbs(
  env: Env,
  id: string
): Promise<{ service: ServiceType; table: string; db: D1DatabaseBinding; row: WorkerLinkDbRow } | null> {
  const candidates: Array<{ service: ServiceType; table: string; db: D1DatabaseBinding | undefined }> = [
    { service: 'room', table: 'room_links', db: env.DB_ROOM },
    { service: 'talk', table: 'talk_links', db: env.DB_TALK },
    { service: 'cast', table: 'cast_links', db: env.DB_CAST },
  ];

  const results = await Promise.all(
    candidates.map(async (c) => {
      if (!c.db) return null;
      await ensureLinkTableColumns(c.db, c.table);
      const row = await c.db.prepare(`SELECT * FROM ${c.table} WHERE id = ? LIMIT 1`).bind(id).first<WorkerLinkDbRow>();
      return row ? { service: c.service, table: c.table, db: c.db, row } : null;
    })
  );

  return results.find((item) => item !== null) ?? null;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const vzIssuer = resolveVzAccountsIssuer(env);
    const auth0Domain = new URL(vzIssuer).host;

    // 0. Internal Read-Only User Summary for Service Binding from vzdashboard (myaccount.vz.gay)
    if (url.pathname === '/internal/v1/user-summary' && request.method === 'GET') {
      return handleInternalUserSummary(request, env, url);
    }

    // 0b. OIDC Authorization Code + PKCE Callback Page (/auth/callback & /auth/callback/)
    if ((url.pathname === '/auth/callback' || url.pathname === '/auth/callback/') && request.method === 'GET') {
      return new Response(buildOidcPopupCallbackHtml(), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      });
    }

    // 0c. OIDC PKCE Token Exchange, Userinfo & Revocation Proxy (/api/auth/*)
    if (url.pathname === '/api/auth/token' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {
        code?: string;
        code_verifier?: string;
        redirect_uri?: string;
        client_id?: string;
      };
      const code = String(body.code || '').trim();
      const codeVerifier = String(body.code_verifier || '').trim();
      const redirectUri = String(body.redirect_uri || '').trim();
      const clientId = String(body.client_id || resolveVzAccountsClientId(env)).trim() || resolveVzAccountsClientId(env);
      if (!code || !codeVerifier || !redirectUri) {
        return Response.json(
          { error: 'invalid_request', error_description: 'Parameter code, code_verifier, dan redirect_uri wajib diisi.' },
          { status: 400, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const form = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code,
        redirect_uri: redirectUri,
        code_verifier: codeVerifier,
      });
      try {
        const tokenRes = await fetchFromVzAccounts(env, '/oauth/token', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: form.toString(),
        });
        const tokenJson = (await tokenRes.json().catch(() => null)) as {
          access_token?: string;
          id_token?: string;
          expires_in?: number;
          token_type?: string;
          scope?: string;
          error?: string;
          error_description?: string;
        } | null;
        if (!tokenRes.ok || !tokenJson?.access_token) {
          return Response.json(
            {
              error: tokenJson?.error || 'token_exchange_failed',
              error_description: tokenJson?.error_description || 'Penukaran token Akun VZ gagal.',
            },
            { status: tokenRes.status || 400, headers: { 'Cache-Control': 'no-store' } }
          );
        }

        const verifiedUser = await verifyVzAccessToken(tokenJson.access_token, env, env.RTC_CACHE_KV);
        return Response.json(
          {
            access_token: tokenJson.access_token,
            id_token: tokenJson.id_token,
            expires_in: tokenJson.expires_in || 3600,
            token_type: tokenJson.token_type || 'Bearer',
            scope: tokenJson.scope || 'openid profile email',
            user: verifiedUser
              ? {
                  sub: verifiedUser.sub,
                  legacy_auth0_sub: verifiedUser.legacyAuth0Sub || null,
                  email: verifiedUser.email,
                  vz_mail: verifiedUser.vzMail || null,
                  name: verifiedUser.name,
                  preferred_username: verifiedUser.preferredUsername,
                  picture: verifiedUser.picture,
                  email_verified: true,
                }
              : undefined,
          },
          { status: 200, headers: { 'Cache-Control': 'no-store' } }
        );
      } catch {
        return Response.json(
          { error: 'upstream_unavailable', error_description: 'Server Akun VZ sedang tidak dapat dijangkau.' },
          { status: 502, headers: { 'Cache-Control': 'no-store' } }
        );
      }
    }

    if (url.pathname === '/api/auth/userinfo' && request.method === 'GET') {
      const user = await verifyAuth0Bearer(request, vzIssuer, env.RTC_CACHE_KV, env);
      if (!user) {
        return Response.json({ error: 'Token Akun VZ tidak valid.' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
      }
      return Response.json(
        {
          sub: user.sub,
          legacy_auth0_sub: user.legacyAuth0Sub || null,
          email: user.email,
          vz_mail: user.vzMail || null,
          name: user.name,
          preferred_username: user.preferredUsername,
          picture: user.picture,
          email_verified: true,
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/api/auth/revoke' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as { token?: string };
      const token = String(body.token || '').trim();
      if (token) {
        if (env.RTC_CACHE_KV) {
          try {
            await env.RTC_CACHE_KV.delete(`rtc:vzacct:${await sha256Hex(token)}`);
          } catch {
            // ignore
          }
        }
        try {
          await fetchFromVzAccounts(env, '/oauth/revoke', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({ token, client_id: resolveVzAccountsClientId(env) }).toString(),
          });
        } catch {
          // non-fatal
        }
      }
      return Response.json({ ok: true }, { status: 200, headers: { 'Cache-Control': 'no-store' } });
    }

    // 1. WebSocket Signaling & Room State Upgrades -> Durable Objects
    //    Edge-verifies Akun VZ access token BEFORE upgrading WebSocket (never trusts raw client identity!)
    const wsMatch = url.pathname.match(/^\/ws\/(talk|room|cast)\/([a-zA-Z0-9_-]{2,64})$/);
    if (wsMatch) {
      const [, serviceRaw, channelId] = wsMatch;
      const service = serviceRaw as ServiceType;
      const { db, table } = getServiceDb(env, service);
      let linkRow: WorkerLinkDbRow | null = null;
      if (db) {
        await ensureLinkTableColumns(db, table);
        linkRow = await db
          .prepare(`SELECT * FROM ${table} WHERE slug = ? LIMIT 1`)
          .bind(normalizeWorkerSlug(channelId))
          .first<WorkerLinkDbRow>();
        if (linkRow && linkRow.is_revoked === 1) {
          return new Response(NEUTRAL_SLUG_NOT_FOUND_MESSAGE, { status: 404 });
        }
      }
      const binding =
        service === 'talk'
          ? env.TALK_SIGNALING
          : service === 'room'
            ? env.ROOM_CONFERENCE
            : env.CAST_STAGE;

      const requestedRole = (url.searchParams.get('role') || '').trim();

      if (requestedRole === 'obs_overlay') {
        if (service !== 'room' && service !== 'cast') {
          return new Response('OBS Overlay hanya mendukung VZ Room & VZ Cast Live.', { status: 403 });
        }
        const obsToken = (url.searchParams.get('obsToken') || '').trim();
        const obsKvKey = `obs:cfg:${service}:${normalizeWorkerSlug(channelId)}`;
        const storedRaw = env.RTC_CACHE_KV ? await env.RTC_CACHE_KV.get(obsKvKey, 'text') : null;
        const storedCfg = typeof storedRaw === 'string' ? (JSON.parse(storedRaw) as ObsStageConfig) : null;
        if (!storedCfg || !constantTimeTokenEqual(obsToken, storedCfg.overlayToken)) {
          return new Response('Token OBS Browser Source tidak valid atau telah dirotasi.', { status: 401 });
        }
        const obsHeaders = new Headers(request.headers);
        obsHeaders.delete('X-VZ-Verified-Sub');
        obsHeaders.delete('X-VZ-Verified-Legacy-Sub');
        obsHeaders.delete('X-VZ-Verified-Email');
        obsHeaders.delete('X-VZ-Verified-Name');
        obsHeaders.set('X-VZ-Verified-Role', 'obs_overlay');
        const stub = binding.get(binding.idFromName(channelId));
        return stub.fetch(new Request(request.url, { method: request.method, headers: obsHeaders }));
      }

      if (requestedRole === 'embed_viewer') {
        if (service !== 'room' && service !== 'cast') {
          return new Response('Web Embed hanya mendukung VZ Room & VZ Cast Live.', { status: 403 });
        }
        const embedTarget: EmbedTargetType = service === 'room' ? 'room' : 'cast_live';
        const embedSlug = normalizeWorkerSlug(channelId);
        const embedKvKey = `embed:cfg:${embedTarget}:${embedSlug}`;
        let embedCfg = createDefaultEmbedConfig(embedTarget, embedSlug);
        if (env.RTC_CACHE_KV) {
          const rawEmbed = await env.RTC_CACHE_KV.get(embedKvKey, 'text');
          if (typeof rawEmbed === 'string' && rawEmbed) {
            try {
              embedCfg = JSON.parse(rawEmbed) as EmbedStageConfig;
            } catch {
              // fallback default
            }
          }
        }
        const devEmbedPolicy = parseDeveloperEmbedPolicy(
          env.EMBED_ALLOWED_DOMAINS,
          env.EMBED_DISALLOWED_DOMAINS
        );
        const wsEval = evaluateEmbedAccess({
          config: embedCfg,
          submittedKey: (url.searchParams.get('embedKey') || '').trim(),
          refererOrigin:
            request.headers.get('origin') || request.headers.get('referer') || null,
          selfHost: url.host,
          consumeUse: false,
          devPolicy: devEmbedPolicy,
        });
        if (!wsEval.allowed) {
          return new Response(wsEval.reason || 'Akses Web Embed ditolak.', {
            status: wsEval.statusCode,
          });
        }
        const forwardedUrl = new URL(request.url);
        forwardedUrl.searchParams.set('embedInteractive', embedCfg.allowGuestInteraction ? '1' : '0');
        forwardedUrl.searchParams.delete('access_token');
        const embedHeaders = new Headers(request.headers);
        embedHeaders.delete('X-VZ-Verified-Sub');
        embedHeaders.delete('X-VZ-Verified-Legacy-Sub');
        embedHeaders.delete('X-VZ-Verified-Email');
        embedHeaders.delete('X-VZ-Verified-Name');
        embedHeaders.set('X-VZ-Verified-Role', 'embed_viewer');
        const stub = binding.get(binding.idFromName(channelId));
        return stub.fetch(new Request(forwardedUrl.toString(), { method: request.method, headers: embedHeaders }));
      }

      // Extract Akun VZ access token from Authorization header or ?access_token= query parameter
      const authHeader = request.headers.get('Authorization') || '';
      const bearerFromHeader = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
      const tokenFromQuery = (url.searchParams.get('access_token') || '').trim();
      const rawWsToken = bearerFromHeader || tokenFromQuery;

      let verifiedWsUser: VerifiedAuth0Profile | null = null;
      if (rawWsToken) {
        verifiedWsUser = await verifyVzAccessToken(rawWsToken, env, env.RTC_CACHE_KV);
        if (!verifiedWsUser) {
          return new Response('Token Akun VZ tidak valid atau kedaluwarsa.', { status: 401 });
        }
      }

      // VZ Talk 1:1 ALWAYS requires verified Akun VZ identity before upgrading WebSocket
      if (service === 'talk' && !verifiedWsUser) {
        return new Response('VZ Talk mewajibkan token Akun VZ yang terverifikasi.', { status: 401 });
      }

      // Enforce access policies on private Room/Cast links before WebSocket upgrade
      let isVerifiedOwner = false;
      if (linkRow) {
        isVerifiedOwner = Boolean(
          verifiedWsUser &&
            matchesUserIdentity(
              { owner_sub: linkRow.owner_sub, owner_email: linkRow.owner_email },
              {
                vzSub: verifiedWsUser.sub,
                legacyAuth0Sub: verifiedWsUser.legacyAuth0Sub,
                email: verifiedWsUser.email,
                vzMail: verifiedWsUser.vzMail,
              }
            )
        );
        const descriptor = mapDbRowToSafeDescriptor(service, linkRow);
        if (!descriptor.isActive || descriptor.isExpired) {
          return new Response('Sesi tidak aktif atau telah berakhir.', { status: 403 });
        }
        if (descriptor.requiresAuth && !verifiedWsUser) {
          return new Response('Ruang ini mewajibkan masuk Akun VZ.', { status: 401 });
        }
        if (descriptor.allowlistEnabled && !isVerifiedOwner) {
          if (!verifiedWsUser) {
            return new Response('Ruang ini terbatas untuk undangan Akun VZ.', { status: 401 });
          }
          const allowlist = parseAllowedEmailsJson(linkRow.allowed_emails_json);
          const activeTalkIds = await getActiveTalkIdsForOwner(env, verifiedWsUser);
          const emailMatch = matchesAllowlistIdentity(allowlist, verifiedWsUser);
          const unifiedMatch = matchesUnifiedAllowlist(allowlist, verifiedWsUser.email, activeTalkIds);
          if (!emailMatch && !unifiedMatch.matched) {
            return new Response('Akun VZ Anda tidak terdaftar pada daftar undangan ruang ini.', { status: 403 });
          }
        }
      }

      // Compute server-authoritative role (prevent untrusted client ?role=host spoofing)
      const defaultJoinRole = service === 'cast' ? 'listener' : 'participant';
      let authoritativeRole = defaultJoinRole;
      if (isVerifiedOwner) {
        authoritativeRole =
          requestedRole === 'host' ||
          requestedRole === 'moderator' ||
          requestedRole === 'collaborator' ||
          requestedRole === 'speaker'
            ? requestedRole
            : 'host';
      } else if (!linkRow && verifiedWsUser && (requestedRole === 'host' || requestedRole === 'speaker')) {
        // Ad-hoc unregistered room/stage started by an authenticated Akun VZ user
        authoritativeRole = requestedRole;
      } else if (requestedRole === 'waiting') {
        authoritativeRole = 'waiting';
      } else if (service === 'cast' && requestedRole === 'speaker' && !linkRow) {
        authoritativeRole = 'speaker';
      } else if (linkRow && linkRow.waiting_room_enabled === 1 && !isVerifiedOwner) {
        authoritativeRole = 'waiting';
      } else {
        authoritativeRole = defaultJoinRole;
      }

      // Strip access_token from forwarded DO URL and overwrite any client-supplied X-VZ-Verified-* headers
      const cleanForwardUrl = new URL(request.url);
      cleanForwardUrl.searchParams.delete('access_token');
      cleanForwardUrl.searchParams.set('role', authoritativeRole);

      const forwardHeaders = new Headers(request.headers);
      forwardHeaders.delete('X-VZ-Verified-Sub');
      forwardHeaders.delete('X-VZ-Verified-Legacy-Sub');
      forwardHeaders.delete('X-VZ-Verified-Email');
      forwardHeaders.delete('X-VZ-Verified-Name');
      forwardHeaders.set('X-VZ-Verified-Role', authoritativeRole);
      if (verifiedWsUser) {
        forwardHeaders.set('X-VZ-Verified-Sub', verifiedWsUser.sub);
        if (verifiedWsUser.legacyAuth0Sub) {
          forwardHeaders.set('X-VZ-Verified-Legacy-Sub', verifiedWsUser.legacyAuth0Sub);
        }
        if (verifiedWsUser.email) {
          forwardHeaders.set('X-VZ-Verified-Email', verifiedWsUser.email);
        }
        if (verifiedWsUser.name) {
          forwardHeaders.set('X-VZ-Verified-Name', verifiedWsUser.name);
        }
      }

      const stub = binding.get(binding.idFromName(channelId));
      return stub.fetch(new Request(cleanForwardUrl.toString(), { method: request.method, headers: forwardHeaders }));
    }

    // 1b. Cross-Subdomain Edge HTTP 302 Redirect Guard (e.g. cast.vz.gay/talk -> https://talk.vz.gay/)
    if (request.method === 'GET' && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/r2/')) {
      const crossRedirect = resolveCrossSubdomainRedirect(url.hostname, url.pathname);
      if (crossRedirect) {
        return Response.redirect(crossRedirect, 302);
      }
    }

    // 1c. Dynamic Vector App Icons (Favicon, Mobile Tab Icon, PWA Icon) & 1200x630 OpenGraph Card SVG
    if (url.pathname === '/sw.js' && request.method === 'GET') {
      const swAsset = await env.ASSETS.fetch(new Request(new URL('/sw.js', url.origin), { method: 'GET' }));
      if (swAsset.ok) {
        const headers = new Headers(swAsset.headers);
        headers.set('Content-Type', 'application/javascript; charset=utf-8');
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        headers.set('Service-Worker-Allowed', '/');
        return new Response(swAsset.body, { status: 200, headers });
      }
    }

    if (url.pathname === '/apple-touch-icon.png' && request.method === 'GET') {
      const identity = resolveRtcAppIdentity(url.searchParams.get('app'), url.hostname);
      const pngReq = new Request(new URL(`/pwa-icons/${identity}-180.png`, url.origin), { method: 'GET' });
      const pngRes = await env.ASSETS.fetch(pngReq);
      if (pngRes.ok) {
        const headers = new Headers(pngRes.headers);
        headers.set('Content-Type', 'image/png');
        headers.set('Cache-Control', 'public, max-age=86400');
        headers.set('Vary', 'Host');
        return new Response(pngRes.body, { status: 200, headers });
      }
    }

    if (
      (url.pathname === '/api/app-icon.svg' ||
        url.pathname === '/icon.svg' ||
        url.pathname === '/favicon.svg' ||
        url.pathname === '/favicon.ico') &&
      request.method === 'GET'
    ) {
      const appKey = url.searchParams.get('app');
      const maskable = url.searchParams.get('maskable') === '1';
      const svg = renderAppIconSvg(appKey, { maskable, hostname: url.hostname });
      return new Response(svg, {
        headers: {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          'Vary': 'Host',
        },
      });
    }

    if (url.pathname === '/api/og-card.svg' && request.method === 'GET') {
      const svg = renderOgCardSvg({
        app: url.searchParams.get('app'),
        hostname: url.hostname,
        title: url.searchParams.get('title'),
        subtitle: url.searchParams.get('subtitle'),
      });
      return new Response(svg, {
        headers: {
          'Content-Type': 'image/svg+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          'Vary': 'Host',
        },
      });
    }

    // 1d. Dynamic Per-Subdomain Web App Manifest (`/manifest.webmanifest`)
    if ((url.pathname === '/manifest.webmanifest' || url.pathname === '/manifest.json') && request.method === 'GET') {
      const manifest = buildSubdomainWebManifest(url.hostname, url.searchParams.get('app'));
      return new Response(JSON.stringify(manifest, null, 2), {
        headers: {
          'Content-Type': 'application/manifest+json; charset=utf-8',
          'Cache-Control': 'public, max-age=1800',
          'Vary': 'Host',
        },
      });
    }

    // 1e. Search Engine & AI Crawler Discovery (`/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/llvm.txt`)
    if (url.pathname === '/robots.txt' && request.method === 'GET') {
      return new Response(buildRobotsTxt(url.hostname), {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    if (url.pathname === '/sitemap.xml' && request.method === 'GET') {
      let publicEpisodeSlugs: Array<{ slug: string; publishedAt?: string }> = [];
      if (env.DB_CAST) {
        try {
          await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
          const { results } = await env.DB_CAST.prepare(
            `SELECT e.slug, e.published_at
             FROM cast_episodes e
             LEFT JOIN cast_links l ON l.slug = e.slug
             WHERE e.visibility = 'public'
               AND (l.id IS NULL OR (l.visibility = 'public' AND l.is_active = 1 AND l.is_revoked = 0))
             ORDER BY e.published_at DESC
             LIMIT 200`
          ).all<{ slug: string; published_at: string }>();
          publicEpisodeSlugs = results.map((r) => ({ slug: r.slug, publishedAt: r.published_at }));
        } catch {
          // Non-fatal if table not created yet
        }
      }
      const xml = buildMultiSubdomainSitemapXml(publicEpisodeSlugs);
      return new Response(xml, {
        headers: {
          'Content-Type': 'application/xml; charset=utf-8',
          'Cache-Control': 'public, max-age=900',
        },
      });
    }

    if (
      (url.pathname === '/llms.txt' ||
        url.pathname === '/llms-full.txt' ||
        url.pathname === '/llvm.txt' ||
        url.pathname === '/llvm-full.txt') &&
      request.method === 'GET'
    ) {
      const isFull = url.pathname.endsWith('-full.txt');
      let publicEpisodes: Array<{
        slug: string;
        title: string;
        showName: string;
        hostName: string;
        description: string;
      }> = [];
      if (env.DB_CAST) {
        try {
          await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
          const { results } = await env.DB_CAST.prepare(
            `SELECT e.slug, e.title, e.show_name, e.host_name, e.description
             FROM cast_episodes e
             LEFT JOIN cast_links l ON l.slug = e.slug
             WHERE e.visibility = 'public'
               AND (l.id IS NULL OR (l.visibility = 'public' AND l.is_active = 1 AND l.is_revoked = 0))
             ORDER BY e.published_at DESC
             LIMIT 50`
          ).all<{
            slug: string;
            title: string;
            show_name: string;
            host_name: string;
            description: string;
          }>();
          publicEpisodes = results.map((r) => ({
            slug: r.slug,
            title: r.title,
            showName: r.show_name || 'VZ Cast',
            hostName: r.host_name || 'Host vz.gay',
            description: r.description || '',
          }));
        } catch {
          // ignore
        }
      }
      const text = buildLlmsDiscoveryText(isFull ? 'full' : 'concise', publicEpisodes);
      return new Response(text, {
        headers: {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=1800',
        },
      });
    }

    // 2. Runtime Public Config (caches DB_MASTER.global_config maintenance_mode for 60s in RTC_CACHE_KV)
    if (url.pathname === '/api/config' && request.method === 'GET') {
      let maintenanceMode = false;
      let resolvedFromKv = false;
      if (env.RTC_CACHE_KV) {
        try {
          const cachedMaint = (await env.RTC_CACHE_KV.get(KV_MAINTENANCE_KEY, 'text')) as string | null;
          if (cachedMaint === 'true' || cachedMaint === 'false') {
            maintenanceMode = cachedMaint === 'true';
            resolvedFromKv = true;
          }
        } catch {
          // Fall through to DB_MASTER
        }
      }
      if (!resolvedFromKv && env.DB_MASTER) {
        try {
          const row = await env.DB_MASTER.prepare(
            `SELECT config_value FROM global_config WHERE config_key = 'maintenance_mode'`
          ).first<{ config_value: string }>();
          maintenanceMode = row?.config_value === 'true';
          if (env.RTC_CACHE_KV) {
            try {
              await env.RTC_CACHE_KV.put(KV_MAINTENANCE_KEY, maintenanceMode ? 'true' : 'false', {
                expirationTtl: KV_MAINTENANCE_TTL_SEC,
              });
            } catch {
              // Non-fatal cache write
            }
          }
        } catch {
          // ignore if schema not yet migrated
        }
      }
      return Response.json({
        issuer: vzIssuer,
        domain: auth0Domain,
        clientId: resolveVzAccountsClientId(env),
        audience: '',
        talkDomain: 'talk.vz.gay',
        roomDomain: 'room.vz.gay',
        castDomain: 'cast.vz.gay',
        portalUrl: 'https://vz.gay/services',
        myAccountUrl: (env.MYACCOUNT_URL || VZ_MYACCOUNT_URL).trim(),
        maintenanceMode,
      });
    }

    // 3. Managed Links — Public Directory (Strictly visibility = 'public' AND is_active = 1 AND is_revoked = 0)
    if (url.pathname === '/api/links/public' && request.method === 'GET') {
      const serviceParam = url.searchParams.get('service');
      const queryPublic = async (db: D1DatabaseBinding | undefined, service: 'room' | 'cast', table: string) => {
        if (!db) return [] as LinkPublicDescriptor[];
        await ensureLinkTableColumns(db, table);
        const { results } = await db
          .prepare(
            `SELECT * FROM ${table}
             WHERE visibility = 'public' AND is_active = 1 AND is_revoked = 0
             ORDER BY created_at DESC
             LIMIT 50`
          )
          .all<WorkerLinkDbRow>();
        return results
          .map((row) => mapDbRowToSafeDescriptor(service, row))
          .filter((desc) => !desc.isExpired && !desc.isRevoked);
      };

      if (serviceParam === 'talk') {
        return Response.json({ links: [] });
      }
      if (serviceParam === 'room') {
        return Response.json({ links: await queryPublic(env.DB_ROOM, 'room', 'room_links') });
      }
      if (serviceParam === 'cast') {
        return Response.json({ links: await queryPublic(env.DB_CAST, 'cast', 'cast_links') });
      }

      const [roomLinks, castLinks] = await Promise.all([
        queryPublic(env.DB_ROOM, 'room', 'room_links'),
        queryPublic(env.DB_CAST, 'cast', 'cast_links'),
      ]);
      return Response.json({ links: [...roomLinks, ...castLinks] });
    }

    // 4. Managed Links — Authenticated Owner Listing (Active Links + Reclaimable Tombstone Slug History)
    if (url.pathname === '/api/links/mine' && request.method === 'GET') {
      const user = await verifyAuth0Bearer(request, vzIssuer, env.RTC_CACHE_KV, env);
      if (!user) {
        return Response.json(
          { error: 'Silakan masuk dengan Akun VZ untuk mengelola tautan.' },
          { status: 401 }
        );
      }

      const candidates = buildIdentityCandidates({
        vzSub: user.sub,
        legacyAuth0Sub: user.legacyAuth0Sub,
        email: user.email,
        vzMail: user.vzMail,
      });
      const ownerFilter = buildSqlSubEmailFilter('owner_sub', 'owner_email', candidates);

      const queryOwned = async (
        db: D1DatabaseBinding | undefined,
        service: ServiceType,
        table: string,
        revokedFlag: 0 | 1
      ) => {
        if (!db || !ownerFilter) return [] as ManagedLink[];
        await ensureLinkTableColumns(db, table);
        const orderCol = revokedFlag === 1 ? 'COALESCE(revoked_at, created_at)' : 'created_at';
        const { results } = await db
          .prepare(
            `SELECT * FROM ${table}
             WHERE ${ownerFilter.whereSql} AND is_revoked = ?
             ORDER BY ${orderCol} DESC`
          )
          .bind(...ownerFilter.bindings, revokedFlag)
          .all<WorkerLinkDbRow>();
        return results.map((row) => mapDbRowToManagedLink(service, row, user));
      };

      const [talkLinks, roomLinks, castLinks, talkRevoked, roomRevoked, castRevoked] = await Promise.all([
        queryOwned(env.DB_TALK, 'talk', 'talk_links', 0),
        queryOwned(env.DB_ROOM, 'room', 'room_links', 0),
        queryOwned(env.DB_CAST, 'cast', 'cast_links', 0),
        queryOwned(env.DB_TALK, 'talk', 'talk_links', 1),
        queryOwned(env.DB_ROOM, 'room', 'room_links', 1),
        queryOwned(env.DB_CAST, 'cast', 'cast_links', 1),
      ]);

      const merged = [...talkLinks, ...roomLinks, ...castLinks].sort((a, b) =>
        b.createdAt.localeCompare(a.createdAt)
      );
      const mergedRevoked = [...talkRevoked, ...roomRevoked, ...castRevoked].sort((a, b) =>
        (b.revokedAt || b.createdAt).localeCompare(a.revokedAt || a.createdAt)
      );
      return Response.json({ links: merged, revokedLinks: mergedRevoked });
    }

    // 5. Managed Links — Create New Link (Default 8-char case-sensitive random slug or Verified Owner Reclaim)
    if (url.pathname === '/api/links' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk membuat tautan baru.' }, { status: 401 });
      }

      const body = (await request.json().catch(() => ({}))) as {
        service?: ServiceType;
        slug?: string;
        title?: string;
        description?: string;
        visibility?: LinkVisibility;
        pin?: string;
        waitingRoomEnabled?: boolean;
        allowedEmails?: string | string[];
        requireKey?: boolean;
        recordingEnabled?: boolean;
        expiresAt?: string | null;
      };

      const service: ServiceType =
        body.service === 'talk' || body.service === 'room' || body.service === 'cast'
          ? body.service
          : 'room';
      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : '';
      if (title.length < 3) {
        return Response.json({ error: 'Judul tautan minimal 3 karakter.' }, { status: 400 });
      }

      const { db, table } = getServiceDb(env, service);
      if (!db) {
        return Response.json({ error: 'Database layanan belum terhubung.' }, { status: 503 });
      }
      await ensureLinkTableColumns(db, table);

      const customSlugInput = typeof body.slug === 'string' ? body.slug.trim() : '';
      let slug = '';
      let reclaimedFromTombstone = false;
      if (customSlugInput) {
        slug = normalizeWorkerSlug(customSlugInput);
        if (slug.length < 3) {
          return Response.json({ error: 'Slug kustom minimal 3 karakter huruf/angka.' }, { status: 400 });
        }
        const existing = await db
          .prepare(
            `SELECT id, is_revoked, owner_sub, owner_email, revocation_reason
             FROM ${table}
             WHERE slug = ?
             LIMIT 1`
          )
          .bind(slug)
          .first<{
            id: string;
            is_revoked?: number;
            owner_sub?: string;
            owner_email?: string;
            revocation_reason?: string | null;
          }>();
        if (existing) {
          const canReclaim = canOwnerReclaimTombstone(
            {
              isRevoked: existing.is_revoked === 1,
              ownerSub: existing.owner_sub,
              ownerEmail: existing.owner_email,
              revocationReason: existing.revocation_reason,
            },
            user
          );
          if (!canReclaim) {
            // Neutral 409 response so other users cannot probe whether a slug is active or revoked
            return Response.json({ error: NEUTRAL_SLUG_CONFLICT_MESSAGE }, { status: 409 });
          }
          // Verified original owner reclaiming their own revoked custom slug
          await db
            .prepare(`DELETE FROM ${table} WHERE id = ? AND is_revoked = 1`)
            .bind(existing.id)
            .run();
          reclaimedFromTombstone = true;
        }
      } else {
        slug = await generateUniqueCaseSensitiveSlug(db, table);
      }

      let visibility: LinkVisibility =
        body.visibility === 'public' || body.visibility === 'unlisted' || body.visibility === 'private'
          ? body.visibility
          : 'unlisted';
      if (service === 'talk' && visibility === 'public') {
        visibility = 'unlisted';
      }

      const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';
      if (service !== 'talk' && visibility === 'private' && rawPin && (rawPin.length < 4 || rawPin.length > 16)) {
        return Response.json({ error: 'PIN harus terdiri dari 4 hingga 16 karakter.' }, { status: 400 });
      }

      const allowedEmails = visibility === 'private' ? parseAllowedEmailsInput(body.allowedEmails) : [];
      const hasPin = Boolean(service !== 'talk' && visibility === 'private' && rawPin);
      const pinHash = hasPin ? hashPinScrypt(rawPin) : null;
      const waitingRoomEnabled = Boolean(service === 'room' && visibility === 'private' && body.waitingRoomEnabled);
      const requireKey = Boolean(body.requireKey);
      const recordingEnabled = Boolean(service === 'room' && body.recordingEnabled);
      const accessMode = resolveAccessMode(visibility, hasPin, waitingRoomEnabled, allowedEmails);
      const description = typeof body.description === 'string' ? body.description.trim().slice(0, 280) : '';
      const expiresAt = typeof body.expiresAt === 'string' && body.expiresAt.trim() ? body.expiresAt.trim() : null;
      const id = createId('lnk');
      const createdAt = new Date().toISOString();

      if (service === 'talk') {
        await db
          .prepare(
            `INSERT INTO talk_links
              (id, slug, title, description, visibility, access_mode, allowed_emails_json,
               owner_sub, owner_name, owner_email, is_active, is_revoked, require_key, access_keys_json,
               expires_at, visit_count, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, '[]', ?, 0, ?)`
          )
          .bind(
            id,
            slug,
            title,
            description,
            visibility,
            accessMode === 'pin' || accessMode === 'waiting_room' ? 'sso_only' : accessMode,
            JSON.stringify(allowedEmails),
            user.sub,
            user.name,
            user.email,
            requireKey ? 1 : 0,
            expiresAt,
            createdAt
          )
          .run();
      } else if (service === 'room') {
        await db
          .prepare(
            `INSERT INTO room_links
              (id, slug, title, description, visibility, access_mode, pin_hash, waiting_room_enabled,
               allowed_emails_json, owner_sub, owner_name, owner_email, is_active, is_revoked,
               require_key, access_keys_json, recording_enabled, expires_at, visit_count, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, '[]', ?, ?, 0, ?)`
          )
          .bind(
            id,
            slug,
            title,
            description,
            visibility,
            accessMode,
            pinHash,
            waitingRoomEnabled ? 1 : 0,
            JSON.stringify(allowedEmails),
            user.sub,
            user.name,
            user.email,
            requireKey ? 1 : 0,
            recordingEnabled ? 1 : 0,
            expiresAt,
            createdAt
          )
          .run();
      } else {
        await db
          .prepare(
            `INSERT INTO cast_links
              (id, slug, title, description, visibility, access_mode, pin_hash,
               allowed_emails_json, owner_sub, owner_name, owner_email, is_active, is_revoked,
               require_key, access_keys_json, expires_at, visit_count, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, '[]', ?, 0, ?)`
          )
          .bind(
            id,
            slug,
            title,
            description,
            visibility,
            accessMode === 'waiting_room' ? 'sso_only' : accessMode,
            pinHash,
            JSON.stringify(allowedEmails),
            user.sub,
            user.name,
            user.email,
            requireKey ? 1 : 0,
            expiresAt,
            createdAt
          )
          .run();
      }

      await Promise.all([
        purgeLinkDescriptorCache(env, service, slug),
        syncMasterUserAndAudit(env, user, service, 'link.create', id, {
          slug,
          visibility,
          accessMode,
          reclaimedFromTombstone,
        }),
      ]);

      const inserted = await db
        .prepare(`SELECT * FROM ${table} WHERE id = ? LIMIT 1`)
        .bind(id)
        .first<WorkerLinkDbRow>();
      return Response.json(
        {
          link: inserted ? mapDbRowToManagedLink(service, inserted, user) : null,
          reclaimedFromTombstone,
        },
        { status: 201 }
      );
    }

    // 5b. Managed Links — Tombstone Soft-Revoke & Rotate Slug (`POST /api/links/:id/rotate`)
    //     Preserves old slug in D1 as a permanent tombstone (`is_revoked = 1, is_active = 0, revocation_reason = 'owner_rotated'`)
    //     so UNIQUE(slug) guarantees 0% reuse by anyone else while allowing the verified original owner to reclaim it later.
    const rotateMatch = url.pathname.match(/^\/api\/links\/([a-zA-Z0-9_-]{3,80})\/rotate$/);
    if (rotateMatch && request.method === 'POST') {
      const linkId = rotateMatch[1];
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk mengganti tautan.' }, { status: 401 });
      }

      const found = await findLinkByIdAcrossDbs(env, linkId);
      if (!found || found.row.is_revoked === 1) {
        return Response.json({ error: 'Tautan tidak ditemukan.' }, { status: 404 });
      }
      if (!matchesUserIdentity({ owner_sub: found.row.owner_sub, owner_email: found.row.owner_email }, user)) {
        return Response.json({ error: 'Anda tidak memiliki izin merotasi tautan ini.' }, { status: 403 });
      }

      const oldSlug = found.row.slug;
      const newSlug = await generateUniqueCaseSensitiveSlug(found.db, found.table);
      const nowIso = new Date().toISOString();
      const tombstoneId = createId('tmb');

      // 1. Update active link to newSlug
      await found.db
        .prepare(`UPDATE ${found.table} SET slug = ?, replaced_by_slug = NULL WHERE id = ?`)
        .bind(newSlug, linkId)
        .run();

      // 2. Insert permanent tombstone row holding `oldSlug` with revocation_reason = 'owner_rotated'
      await found.db
        .prepare(
          `INSERT OR IGNORE INTO ${found.table}
            (id, slug, title, description, visibility, access_mode, allowed_emails_json,
             owner_sub, owner_name, owner_email, is_active, is_revoked, revoked_at, revocation_reason, replaced_by_slug,
             visit_count, created_at)
           VALUES (?, ?, ?, 'Tombstone tautan yang telah dicabut', 'private', 'sso_only', '[]',
                   ?, ?, ?, 0, 1, ?, 'owner_rotated', ?, 0, ?)`
        )
        .bind(
          tombstoneId,
          oldSlug,
          found.row.title,
          found.row.owner_sub,
          found.row.owner_name,
          found.row.owner_email,
          nowIso,
          newSlug,
          nowIso
        )
        .run();

      await Promise.all([
        purgeLinkDescriptorCache(env, found.service, oldSlug),
        purgeLinkDescriptorCache(env, found.service, newSlug),
        found.service === 'cast'
          ? syncCastCompanionTables(env, {
              oldSlug,
              nextSlug: newSlug,
              nextVisibility: found.row.visibility,
              nextIsActive: found.row.is_active === 1,
            })
          : Promise.resolve(),
        syncMasterUserAndAudit(env, user, found.service, 'link.rotate_tombstone', linkId, {
          revokedSlug: oldSlug,
          newSlug,
          tombstoneId,
        }),
      ]);

      const updated = await found.db
        .prepare(`SELECT * FROM ${found.table} WHERE id = ? LIMIT 1`)
        .bind(linkId)
        .first<WorkerLinkDbRow>();
      return Response.json({
        link: updated ? mapDbRowToManagedLink(found.service, updated, user) : null,
        previousSlug: oldSlug,
        newSlug,
      });
    }

    // 5b-2. Managed Links — Verified Original Owner Reclaim Tombstone (`POST /api/links/:id/reclaim`)
    const reclaimMatch = url.pathname.match(/^\/api\/links\/([a-zA-Z0-9_-]{3,80})\/reclaim$/);
    if (reclaimMatch && request.method === 'POST') {
      const linkId = reclaimMatch[1];
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk memulihkan slug.' }, { status: 401 });
      }

      const found = await findLinkByIdAcrossDbs(env, linkId);
      if (!found || found.row.is_revoked !== 1) {
        return Response.json({ error: 'Riwayat slug tidak ditemukan.' }, { status: 404 });
      }

      const canReclaim = canOwnerReclaimTombstone(
        {
          isRevoked: found.row.is_revoked === 1,
          ownerSub: found.row.owner_sub,
          ownerEmail: found.row.owner_email,
          revocationReason: found.row.revocation_reason,
        },
        user
      );
      if (!canReclaim) {
        return Response.json(
          { error: 'Slug ini dikunci permanen dan tidak dapat dipulihkan.' },
          { status: 403 }
        );
      }

      await found.db
        .prepare(
          `UPDATE ${found.table}
           SET is_revoked = 0, is_active = 1, revoked_at = NULL,
               revocation_reason = NULL, replaced_by_slug = NULL
           WHERE id = ?`
        )
        .bind(linkId)
        .run();

      await Promise.all([
        purgeLinkDescriptorCache(env, found.service, found.row.slug),
        found.service === 'cast'
          ? syncCastCompanionTables(env, {
              oldSlug: found.row.slug,
              nextVisibility: found.row.visibility,
              nextIsActive: true,
            })
          : Promise.resolve(),
        syncMasterUserAndAudit(env, user, found.service, 'link.reclaim_tombstone', linkId, {
          reclaimedSlug: found.row.slug,
        }),
      ]);

      const restored = await found.db
        .prepare(`SELECT * FROM ${found.table} WHERE id = ? LIMIT 1`)
        .bind(linkId)
        .first<WorkerLinkDbRow>();
      return Response.json({
        link: restored ? mapDbRowToManagedLink(found.service, restored, user) : null,
        reclaimed: true,
      });
    }

    // 5c. Managed Links — Manage One-Time / Quota-Limited Personal Access Keys (`POST /api/links/:id/keys`)
    const keysMatch = url.pathname.match(/^\/api\/links\/([a-zA-Z0-9_-]{3,80})\/keys$/);
    if (keysMatch && request.method === 'POST') {
      const linkId = keysMatch[1];
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk mengelola kunci akses tautan.' }, { status: 401 });
      }

      const found = await findLinkByIdAcrossDbs(env, linkId);
      if (!found) {
        return Response.json({ error: 'Tautan tidak ditemukan.' }, { status: 404 });
      }
      if (!matchesUserIdentity({ owner_sub: found.row.owner_sub, owner_email: found.row.owner_email }, user)) {
        return Response.json({ error: 'Anda tidak memiliki izin mengelola kunci tautan ini.' }, { status: 403 });
      }

      const body = (await request.json().catch(() => ({}))) as {
        action?: 'generate' | 'revoke_key' | 'delete_key' | 'toggle_require';
        count?: number;
        labelPrefix?: string;
        maxUses?: number;
        key?: string;
        requireKey?: boolean;
      };

      const existingKeys = parseAccessKeysJson(found.row.access_keys_json);
      let nextKeys = existingKeys;
      let nextRequireKey = found.row.require_key === 1;

      if (body.action === 'generate') {
        nextKeys = generatePersonalAccessKeys(
          Number(body.count) || 1,
          existingKeys,
          typeof body.labelPrefix === 'string' ? body.labelPrefix : 'Undangan',
          Number(body.maxUses) || 1
        );
        if (typeof body.requireKey === 'boolean') {
          nextRequireKey = body.requireKey;
        }
      } else if (body.action === 'revoke_key' && typeof body.key === 'string') {
        nextKeys = existingKeys.map((k) => (k.key === body.key ? { ...k, isRevoked: true } : k));
      } else if (body.action === 'delete_key' && typeof body.key === 'string') {
        nextKeys = existingKeys.filter((k) => k.key !== body.key);
      } else if (body.action === 'toggle_require' && typeof body.requireKey === 'boolean') {
        nextRequireKey = body.requireKey;
      }

      await found.db
        .prepare(`UPDATE ${found.table} SET require_key = ?, access_keys_json = ? WHERE id = ?`)
        .bind(nextRequireKey ? 1 : 0, JSON.stringify(nextKeys), linkId)
        .run();

      await Promise.all([
        purgeLinkDescriptorCache(env, found.service, found.row.slug),
        syncMasterUserAndAudit(env, user, found.service, `link.keys.${body.action || 'update'}`, linkId, {
          slug: found.row.slug,
          requireKey: nextRequireKey,
          totalKeys: nextKeys.length,
        }),
      ]);

      const updated = await found.db
        .prepare(`SELECT * FROM ${found.table} WHERE id = ? LIMIT 1`)
        .bind(linkId)
        .first<WorkerLinkDbRow>();
      return Response.json({
        link: updated ? mapDbRowToManagedLink(found.service, updated) : null,
      });
    }

    // 6. Managed Links — Update or Soft-Revoke Delete by ID (Auth0 SSO + Strict Ownership Check + Tombstone Anti-Reuse)
    const linkIdMatch = url.pathname.match(/^\/api\/links\/([a-zA-Z0-9_-]{3,80})$/);
    if (linkIdMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const linkId = linkIdMatch[1];
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          {
            error:
              request.method === 'DELETE'
                ? 'Wajib login Auth0 SSO untuk mencabut tautan.'
                : 'Wajib login Auth0 SSO untuk mengubah tautan.',
          },
          { status: 401 }
        );
      }

      const found = await findLinkByIdAcrossDbs(env, linkId);
      if (!found) {
        return Response.json({ error: 'Tautan tidak ditemukan.' }, { status: 404 });
      }
      if (!matchesUserIdentity({ owner_sub: found.row.owner_sub, owner_email: found.row.owner_email }, user)) {
        return Response.json({ error: 'Anda tidak memiliki izin mengubah tautan ini.' }, { status: 403 });
      }

      if (request.method === 'DELETE') {
        // Tombstone Soft-Revoke: NEVER hard-delete slug from D1 so UNIQUE(slug) guarantees 0% reuse by other users
        await found.db
          .prepare(
            `UPDATE ${found.table}
             SET is_active = 0, is_revoked = 1, revoked_at = datetime('now'),
                 revocation_reason = 'owner_revoked',
                 pin_hash = NULL, allowed_emails_json = '[]', access_keys_json = '[]'
             WHERE id = ?`
          )
          .bind(linkId)
          .run();
        await Promise.all([
          purgeLinkDescriptorCache(env, found.service, found.row.slug),
          found.service === 'cast'
            ? syncCastCompanionTables(env, { oldSlug: found.row.slug, isRevoked: true })
            : Promise.resolve(),
          syncMasterUserAndAudit(env, user, found.service, 'link.revoke_tombstone', linkId, {
            slug: found.row.slug,
          }),
        ]);
        return Response.json({ deleted: true, revoked: true, id: linkId });
      }

      // PATCH (supports updating custom slug or reclaiming owner's tombstone slug while leaving old slug as tombstone)
      const body = (await request.json().catch(() => ({}))) as {
        slug?: string;
        title?: string;
        description?: string;
        visibility?: LinkVisibility;
        pin?: string;
        clearPin?: boolean;
        waitingRoomEnabled?: boolean;
        allowedEmails?: string | string[];
        requireKey?: boolean;
        recordingEnabled?: boolean;
        isActive?: boolean;
        expiresAt?: string | null;
      };

      const oldSlug = found.row.slug;
      let nextSlug = oldSlug;
      if (typeof body.slug === 'string' && body.slug.trim()) {
        const candidateSlug = normalizeWorkerSlug(body.slug);
        if (candidateSlug.length < 3) {
          return Response.json({ error: 'Slug kustom minimal 3 karakter huruf/angka.' }, { status: 400 });
        }
        if (candidateSlug !== oldSlug) {
          const conflict = await found.db
            .prepare(
              `SELECT id, is_revoked, owner_sub, owner_email, revocation_reason
               FROM ${found.table}
               WHERE slug = ?
               LIMIT 1`
            )
            .bind(candidateSlug)
            .first<{
              id: string;
              is_revoked?: number;
              owner_sub?: string;
              owner_email?: string;
              revocation_reason?: string | null;
            }>();
          if (conflict) {
            const canReclaim = canOwnerReclaimTombstone(
              {
                isRevoked: conflict.is_revoked === 1,
                ownerSub: conflict.owner_sub,
                ownerEmail: conflict.owner_email,
                revocationReason: conflict.revocation_reason,
              },
              user
            );
            if (!canReclaim) {
              return Response.json({ error: NEUTRAL_SLUG_CONFLICT_MESSAGE }, { status: 409 });
            }
            await found.db
              .prepare(`DELETE FROM ${found.table} WHERE id = ? AND is_revoked = 1`)
              .bind(conflict.id)
              .run();
          }
          nextSlug = candidateSlug;
        }
      }

      const nextTitle =
        typeof body.title === 'string' && body.title.trim().length >= 3
          ? body.title.trim().slice(0, 120)
          : found.row.title;
      const nextDescription =
        typeof body.description === 'string'
          ? body.description.trim().slice(0, 280)
          : found.row.description || '';
      const nextIsActive = typeof body.isActive === 'boolean' ? (body.isActive ? 1 : 0) : found.row.is_active;
      const nextRequireKey =
        typeof body.requireKey === 'boolean' ? (body.requireKey ? 1 : 0) : Number(found.row.require_key || 0);

      let nextVisibility: LinkVisibility =
        body.visibility === 'public' || body.visibility === 'unlisted' || body.visibility === 'private'
          ? body.visibility
          : found.row.visibility;
      if (found.service === 'talk' && nextVisibility === 'public') {
        nextVisibility = 'unlisted';
      }

      let nextPinHash: string | null = found.row.pin_hash ?? null;
      if (body.clearPin || found.service === 'talk') {
        nextPinHash = null;
      } else if (typeof body.pin === 'string' && body.pin.trim()) {
        const cleanPin = body.pin.trim();
        if (cleanPin.length < 4 || cleanPin.length > 16) {
          return Response.json({ error: 'PIN harus 4–16 karakter.' }, { status: 400 });
        }
        nextPinHash = hashPinScrypt(cleanPin);
      }

      let nextWaiting =
        found.service === 'room'
          ? typeof body.waitingRoomEnabled === 'boolean'
            ? body.waitingRoomEnabled
            : Boolean(found.row.waiting_room_enabled)
          : false;

      let nextAllowedEmails =
        body.allowedEmails !== undefined
          ? parseAllowedEmailsInput(body.allowedEmails)
          : parseAllowedEmailsJson(found.row.allowed_emails_json);

      const nextExpiresAt =
        body.expiresAt !== undefined
          ? body.expiresAt && body.expiresAt.trim()
            ? body.expiresAt.trim()
            : null
          : found.row.expires_at ?? null;

      if (nextVisibility !== 'private') {
        nextPinHash = null;
        nextWaiting = false;
        nextAllowedEmails = [];
      }

      const nextAccessMode = resolveAccessMode(
        nextVisibility,
        Boolean(nextPinHash),
        nextWaiting,
        nextAllowedEmails
      );

      const nextRecordingEnabled =
        found.service === 'room'
          ? typeof body.recordingEnabled === 'boolean'
            ? body.recordingEnabled
              ? 1
              : 0
            : Number(found.row.recording_enabled || 0)
          : 0;

      if (found.service === 'talk') {
        await found.db
          .prepare(
            `UPDATE talk_links
             SET slug = ?, title = ?, description = ?, visibility = ?, access_mode = ?,
                 allowed_emails_json = ?, require_key = ?, is_active = ?, expires_at = ?
             WHERE id = ?`
          )
          .bind(
            nextSlug,
            nextTitle,
            nextDescription,
            nextVisibility,
            nextAccessMode === 'pin' || nextAccessMode === 'waiting_room' ? 'sso_only' : nextAccessMode,
            JSON.stringify(nextAllowedEmails),
            nextRequireKey,
            nextIsActive,
            nextExpiresAt,
            linkId
          )
          .run();
      } else if (found.service === 'room') {
        await found.db
          .prepare(
            `UPDATE room_links
             SET slug = ?, title = ?, description = ?, visibility = ?, access_mode = ?,
                 pin_hash = ?, waiting_room_enabled = ?, allowed_emails_json = ?,
                 require_key = ?, recording_enabled = ?, is_active = ?, expires_at = ?
             WHERE id = ?`
          )
          .bind(
            nextSlug,
            nextTitle,
            nextDescription,
            nextVisibility,
            nextAccessMode,
            nextPinHash,
            nextWaiting ? 1 : 0,
            JSON.stringify(nextAllowedEmails),
            nextRequireKey,
            nextRecordingEnabled,
            nextIsActive,
            nextExpiresAt,
            linkId
          )
          .run();
      } else {
        await found.db
          .prepare(
            `UPDATE cast_links
             SET slug = ?, title = ?, description = ?, visibility = ?, access_mode = ?,
                 pin_hash = ?, allowed_emails_json = ?, require_key = ?, is_active = ?, expires_at = ?
             WHERE id = ?`
          )
          .bind(
            nextSlug,
            nextTitle,
            nextDescription,
            nextVisibility,
            nextAccessMode === 'waiting_room' ? 'sso_only' : nextAccessMode,
            nextPinHash,
            JSON.stringify(nextAllowedEmails),
            nextRequireKey,
            nextIsActive,
            nextExpiresAt,
            linkId
          )
          .run();
      }

      // If slug changed, store previous slug as an owner_rotated tombstone so other users can never take it
      if (nextSlug !== oldSlug) {
        const nowIso = new Date().toISOString();
        const tombstoneId = createId('tmb');
        await found.db
          .prepare(
            `INSERT OR IGNORE INTO ${found.table}
              (id, slug, title, description, visibility, access_mode, allowed_emails_json,
               owner_sub, owner_name, owner_email, is_active, is_revoked, revoked_at, revocation_reason, replaced_by_slug,
               visit_count, created_at)
             VALUES (?, ?, ?, 'Tombstone tautan yang telah diganti slug-nya', 'private', 'sso_only', '[]',
                     ?, ?, ?, 0, 1, ?, 'owner_rotated', ?, 0, ?)`
          )
          .bind(
            tombstoneId,
            oldSlug,
            nextTitle,
            found.row.owner_sub,
            found.row.owner_name,
            found.row.owner_email,
            nowIso,
            nextSlug,
            nowIso
          )
          .run();
      }

      await Promise.all([
        purgeLinkDescriptorCache(env, found.service, oldSlug),
        nextSlug !== oldSlug ? purgeLinkDescriptorCache(env, found.service, nextSlug) : Promise.resolve(),
        found.service === 'cast'
          ? syncCastCompanionTables(env, {
              oldSlug,
              nextSlug,
              nextTitle,
              nextDescription,
              nextVisibility,
              nextIsActive: nextIsActive === 1,
            })
          : Promise.resolve(),
        syncMasterUserAndAudit(env, user, found.service, 'link.update', linkId, {
          previousSlug: oldSlug,
          slug: nextSlug,
          visibility: nextVisibility,
          accessMode: nextAccessMode,
          isActive: nextIsActive === 1,
          recordingEnabled: nextRecordingEnabled === 1,
        }),
      ]);

      const updated = await found.db
        .prepare(`SELECT * FROM ${found.table} WHERE id = ? LIMIT 1`)
        .bind(linkId)
        .first<WorkerLinkDbRow>();
      return Response.json({ link: updated ? mapDbRowToManagedLink(found.service, updated, user) : null });
    }

    // 7. Managed Links — Service-Scoped Resolver (Neutral 404 on Tombstone Revoked Slugs, Blocking Ad-Hoc Instant Rooms)
    const resolveMatch = url.pathname.match(/^\/api\/links\/resolve\/(talk|room|cast)\/([a-zA-Z0-9_-]{2,64})$/);
    if (resolveMatch && request.method === 'GET') {
      const service = resolveMatch[1] as ServiceType;
      const slug = normalizeWorkerSlug(resolveMatch[2]);
      const kvKey = buildLinkKvKey(service, slug);

      if (env.RTC_LINKS_KV) {
        try {
          const cached = (await env.RTC_LINKS_KV.get(kvKey, 'json')) as LinkPublicDescriptor | null;
          if (cached && cached.slug) {
            if (cached.isRevoked) {
              return Response.json(
                { found: false, notFound: true, error: NEUTRAL_SLUG_NOT_FOUND_MESSAGE },
                { status: 404, headers: { 'X-Cache': 'HIT' } }
              );
            }
            return Response.json(
              { found: true, descriptor: cached },
              { headers: { 'X-Cache': 'HIT' } }
            );
          }
        } catch {
          // Fall back to D1
        }
      }

      const { db, table } = getServiceDb(env, service);
      if (db) {
        await ensureLinkTableColumns(db, table);
        const row = await db
          .prepare(`SELECT * FROM ${table} WHERE slug = ? LIMIT 1`)
          .bind(slug)
          .first<WorkerLinkDbRow>();
        if (row) {
          if (row.is_revoked === 1) {
            return Response.json(
              { found: false, notFound: true, error: NEUTRAL_SLUG_NOT_FOUND_MESSAGE },
              { status: 404, headers: { 'X-Cache': 'MISS' } }
            );
          }
          const descriptor = mapDbRowToSafeDescriptor(service, row);
          if (env.RTC_LINKS_KV) {
            try {
              await env.RTC_LINKS_KV.put(kvKey, JSON.stringify(descriptor), {
                expirationTtl: KV_LINK_TTL_SEC,
              });
            } catch {
              // Non-fatal KV put error
            }
          }
          return Response.json(
            { found: true, descriptor },
            { headers: { 'X-Cache': 'MISS' } }
          );
        }
      }

      return Response.json(
        { found: false, descriptor: buildAdHocDescriptor(service, slug) },
        { headers: { 'X-Cache': 'MISS' } }
      );
    }

    // 8. Managed Links — Authoritative Verification (D1 + Neutral 404 on Tombstone + ?key= Quota + PIN Rate Limiting)
    const verifyMatch = url.pathname.match(/^\/api\/links\/verify\/(talk|room|cast)\/([a-zA-Z0-9_-]{2,64})$/);
    if (verifyMatch && request.method === 'POST') {
      const service = verifyMatch[1] as ServiceType;
      const slug = normalizeWorkerSlug(verifyMatch[2]);
      const body = (await request.json().catch(() => ({}))) as {
        pin?: string;
        guestNickname?: string;
        key?: string;
        accessKey?: string;
      };
      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const { db, table } = getServiceDb(env, service);
      if (db) {
        await ensureLinkTableColumns(db, table);
      }

      const row = db
        ? await db.prepare(`SELECT * FROM ${table} WHERE slug = ? LIMIT 1`).bind(slug).first<WorkerLinkDbRow>()
        : null;

      if (!row) {
        if (service === 'talk' && !verifiedUser) {
          return Response.json(
            {
              decision: {
                status: 'require_auth',
                allowed: false,
                reason: 'VZ Talk mewajibkan login akun vz.gay (Auth0 SSO) untuk panggilan 1:1.',
              },
            },
            { status: 401 }
          );
        }
        const nick = typeof body.guestNickname === 'string' ? body.guestNickname.trim() : '';
        if (service === 'room' && !verifiedUser && nick.length < 2) {
          return Response.json(
            {
              decision: {
                status: 'require_nickname',
                allowed: false,
                reason: 'Masukkan nama panggilan minimal 2 karakter untuk bergabung sebagai tamu.',
              },
            },
            { status: 403 }
          );
        }
        return Response.json({
          decision: { status: 'allowed', allowed: true, reason: 'Sesi instan siap dibuka.' },
          descriptor: buildAdHocDescriptor(service, slug),
          isHost: false,
        });
      }

      if (row.is_revoked === 1) {
        return Response.json(
          {
            notFound: true,
            decision: {
              status: 'not_found',
              allowed: false,
              reason: NEUTRAL_SLUG_NOT_FOUND_MESSAGE,
            },
          },
          { status: 404 }
        );
      }

      const descriptor = mapDbRowToSafeDescriptor(service, row);
      const isHost = Boolean(
        verifiedUser &&
          matchesUserIdentity(
            { owner_sub: row.owner_sub, owner_email: row.owner_email },
            {
              vzSub: verifiedUser.sub,
              legacyAuth0Sub: verifiedUser.legacyAuth0Sub,
              email: verifiedUser.email,
              vzMail: verifiedUser.vzMail,
            }
          )
      );

      if (!descriptor.isActive || descriptor.isExpired) {
        return Response.json(
          {
            decision: {
              status: descriptor.isExpired ? 'expired' : 'disabled',
              allowed: false,
              reason: descriptor.isExpired
                ? 'Masa berlaku tautan ini telah berakhir.'
                : 'Tautan ini sedang dinonaktifkan oleh pemiliknya.',
            },
            descriptor,
            isHost,
          },
          { status: 403 }
        );
      }

      // Check One-Time / Quota-Limited Link Access Key (?key=pk_...)
      const submittedKey = (
        typeof body.key === 'string'
          ? body.key
          : typeof body.accessKey === 'string'
            ? body.accessKey
            : url.searchParams.get('key') || ''
      ).trim();

      const accessKeys = parseAccessKeysJson(row.access_keys_json);
      let matchedKeyIndex = -1;

      if (!isHost) {
        if (submittedKey) {
          matchedKeyIndex = accessKeys.findIndex((k) => k.key === submittedKey);
          if (matchedKeyIndex === -1 || accessKeys[matchedKeyIndex].isRevoked) {
            return Response.json(
              {
                decision: {
                  status: 'invalid_key',
                  allowed: false,
                  reason: 'Kunci akses tautan (?key=) tidak valid atau telah dicabut oleh penyelenggara.',
                },
                descriptor,
                isHost: false,
              },
              { status: 403 }
            );
          }
          const keyObj = accessKeys[matchedKeyIndex];
          if (keyObj.usedCount >= keyObj.maxUses) {
            return Response.json(
              {
                decision: {
                  status: 'key_exhausted',
                  allowed: false,
                  reason: `Kunci akses undangan ini sudah mencapai batas kuota pemakaian (${keyObj.usedCount}/${keyObj.maxUses} kali) dan telah hangus.`,
                },
                descriptor,
                isHost: false,
              },
              { status: 403 }
            );
          }
        } else if (descriptor.requireKey) {
          return Response.json(
            {
              decision: {
                status: 'require_key',
                allowed: false,
                reason:
                  'Ruang ini mewajibkan Kunci Tautan Undangan (?key=). Buka melalui tautan undangan khusus dari penyelenggara.',
              },
              descriptor,
              isHost: false,
            },
            { status: 403 }
          );
        }
      }

      if (descriptor.requiresAuth && !verifiedUser) {
        return Response.json(
          {
            decision: {
              status: 'require_auth',
              allowed: false,
              reason: 'Silakan masuk menggunakan Akun VZ terlebih dahulu.',
            },
            descriptor,
            isHost: false,
          },
          { status: 401 }
        );
      }

      if (descriptor.allowlistEnabled) {
        const allowlist = parseAllowedEmailsJson(row.allowed_emails_json);
        const userEmail = verifiedUser?.email.toLowerCase() || '';
        const activeTalkIds = verifiedUser ? await getActiveTalkIdsForOwner(env, verifiedUser) : [];
        const allowMatch = matchesUnifiedAllowlist(allowlist, userEmail, activeTalkIds);
        const vzMailMatch = verifiedUser ? matchesAllowlistIdentity(allowlist, verifiedUser) : false;
        if (!isHost && !allowMatch.matched && !vzMailMatch) {
          return Response.json(
            {
              decision: {
                status: 'forbidden_allowlist',
                allowed: false,
                reason:
                  'Email Akun VZ maupun VZ Talk ID aktif Anda tidak terdaftar pada daftar undangan ruang ini.',
              },
              descriptor,
              isHost: false,
            },
            { status: 403 }
          );
        }
      }

      // PIN check (a valid unexhausted personal ?key= also satisfies the PIN requirement)
      if (descriptor.hasPin && !isHost && matchedKeyIndex === -1) {
        const clientIp = getClientIp(request);
        const rl = await checkPinRateLimit(env.RTC_CACHE_KV, clientIp, service, slug);
        if (rl.blocked) {
          return Response.json(
            {
              decision: {
                status: 'rate_limited',
                allowed: false,
                reason: `Terlalu banyak percobaan PIN salah. Silakan tunggu ${rl.retryAfterSec} detik sebelum mencoba lagi.`,
              },
              descriptor,
              isHost: false,
            },
            {
              status: 429,
              headers: { 'Retry-After': String(rl.retryAfterSec) },
            }
          );
        }

        const submittedPin = typeof body.pin === 'string' ? body.pin.trim() : '';
        if (!submittedPin) {
          return Response.json(
            {
              decision: {
                status: 'require_pin',
                allowed: false,
                reason: 'Masukkan kode PIN akses yang diberikan oleh penyelenggara.',
              },
              descriptor,
              isHost: false,
            },
            { status: 403 }
          );
        }

        const pinOk = verifyPinScrypt(submittedPin, row.pin_hash);
        if (!pinOk) {
          await recordFailedPinAttempt(env.RTC_CACHE_KV, clientIp, service, slug, rl.currentCount, rl.resetAt);
          return Response.json(
            {
              decision: {
                status: 'invalid_pin',
                allowed: false,
                reason: 'Kode PIN yang dimasukkan tidak sesuai. Periksa kembali kode dari penyelenggara.',
              },
              descriptor,
              isHost: false,
            },
            { status: 403 }
          );
        }

        await clearPinRateLimit(env.RTC_CACHE_KV, clientIp, service, slug);
      }

      // Consume 1 quota from the matched personal key (?key=...)
      if (matchedKeyIndex !== -1 && db) {
        accessKeys[matchedKeyIndex] = {
          ...accessKeys[matchedKeyIndex],
          usedCount: accessKeys[matchedKeyIndex].usedCount + 1,
          lastUsedAt: new Date().toISOString(),
        };
        try {
          await db
            .prepare(`UPDATE ${table} SET access_keys_json = ? WHERE id = ?`)
            .bind(JSON.stringify(accessKeys), row.id)
            .run();
          await purgeLinkDescriptorCache(env, service, slug);
        } catch {
          // Non-fatal quota write
        }
      }

      if (descriptor.waitingRoomEnabled && !isHost) {
        return Response.json({
          decision: {
            status: 'waiting_room',
            allowed: false,
            reason: 'Anda masuk ke Ruang Tunggu. Menunggu persetujuan Host.',
          },
          descriptor,
          isHost: false,
        });
      }

      if (db) {
        try {
          await db.prepare(`UPDATE ${table} SET visit_count = visit_count + 1 WHERE id = ?`).bind(row.id).run();
        } catch {
          // Non-fatal counter update
        }
      }

      const mediaGrant = service === 'cast' ? issueCastAccessGrant(env, slug) : undefined;
      return Response.json({
        decision: { status: 'allowed', allowed: true, reason: 'Akses disetujui.' },
        descriptor,
        isHost,
        mediaGrant,
      });
    }

    // 9. VZ Cast — Authenticated Real Audio Upload to Cloudflare R2 (`POST /api/cast/media/upload`)
    if (url.pathname === '/api/cast/media/upload' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Wajib masuk dengan akun vz.gay (Auth0 SSO) untuk mengunggah berkas audio.' },
          { status: 401 }
        );
      }
      if (!env.RTC_MEDIA) {
        return Response.json({ error: 'Penyimpanan media R2 belum terhubung.' }, { status: 503 });
      }

      const contentTypeHeader = request.headers.get('content-type') || '';
      let audioBytes: ArrayBuffer | null = null;
      let rawMime = '';
      let rawSlug = '';

      if (contentTypeHeader.includes('multipart/form-data')) {
        const formData = await request.formData();
        const fileEntry = formData.get('file');
        const slugEntry = formData.get('slug');
        if (typeof slugEntry === 'string') rawSlug = slugEntry;
        if (fileEntry && typeof fileEntry !== 'string') {
          rawMime = fileEntry.type || 'audio/mpeg';
          audioBytes = await fileEntry.arrayBuffer();
        }
      } else {
        rawMime = contentTypeHeader || 'audio/webm';
        rawSlug = url.searchParams.get('slug') || '';
        audioBytes = await request.arrayBuffer();
      }

      if (!audioBytes) {
        return Response.json({ error: 'Berkas audio tidak ditemukan pada permintaan.' }, { status: 400 });
      }

      const validation = validateMediaUploadMeta('cast_audio', rawMime, audioBytes.byteLength);
      if (!validation.valid) {
        return Response.json({ error: validation.reason || 'Berkas audio tidak valid.' }, { status: 400 });
      }

      const safeSlug = rawSlug.trim() ? normalizeWorkerSlug(rawSlug) : generateCaseSensitiveWorkerSlug(8);
      const uniqueSuffix = randomBytes(4).toString('hex');
      const r2ObjectKey = `cast/episodes/${safeSlug}-${uniqueSuffix}.${validation.extension}`;

      await env.RTC_MEDIA.put(r2ObjectKey, audioBytes, {
        httpMetadata: {
          contentType: validation.normalizedMime,
        },
      });

      return Response.json(
        {
          r2ObjectKey,
          slug: safeSlug,
          mimeType: validation.normalizedMime,
          format: validation.castFormat,
          fileSizeBytes: audioBytes.byteLength,
          fileSizeMb: Number((audioBytes.byteLength / (1024 * 1024)).toFixed(2)),
        },
        { status: 201 }
      );
    }

    // 9b. VZ Cast — Authenticated/Gate-Protected Audio Streaming with HTTP Range Support (`GET /api/cast/media/:slug`)
    const castMediaMatch = url.pathname.match(/^\/api\/cast\/media\/([a-zA-Z0-9_-]{2,80})$/);
    if (castMediaMatch && request.method === 'GET') {
      if (!env.DB_CAST || !env.RTC_MEDIA) {
        return new Response('Media tidak tersedia', { status: 404 });
      }
      await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
      const rawKey = castMediaMatch[1];
      const normalized = normalizeWorkerSlug(rawKey);
      const epRow = await env.DB_CAST.prepare(
        `SELECT * FROM cast_episodes WHERE slug = ? OR episode_id = ? LIMIT 1`
      )
        .bind(normalized, rawKey)
        .first<WorkerCastEpisodeRow>();
      if (!epRow || !epRow.r2_object_key) {
        return new Response('Audio episode tidak ditemukan', { status: 404 });
      }

      const companionRow = await env.DB_CAST.prepare(`SELECT * FROM cast_links WHERE slug = ? LIMIT 1`)
        .bind(epRow.slug)
        .first<WorkerLinkDbRow>();
      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const rawGrant = request.headers.get('X-VZ-Grant') || url.searchParams.get('grant');
      const hasValidGateGrant = verifyCastAccessGrant(env, epRow.slug, rawGrant);

      const accessDecision = evaluateDirectCastAccess(
        { visibility: epRow.visibility, ownerSub: epRow.owner_sub },
        companionRow
          ? {
              visibility: companionRow.visibility,
              isActive: companionRow.is_active === 1,
              isRevoked: companionRow.is_revoked === 1,
              expiresAt: companionRow.expires_at,
              ownerSub: companionRow.owner_sub,
              ownerEmail: companionRow.owner_email,
              hasPin: Boolean(companionRow.pin_hash),
              requireKey: companionRow.require_key === 1,
              allowedEmails: parseAllowedEmailsJson(companionRow.allowed_emails_json),
              accessMode: companionRow.access_mode,
            }
          : null,
        verifiedUser,
        { hasValidGateGrant }
      );

      if (!accessDecision.allowed) {
        return Response.json(
          { error: accessDecision.reason || 'Akses audio ditolak.' },
          { status: accessDecision.httpStatus }
        );
      }

      const rangeReq = parseHttpRangeHeader(request.headers.get('Range'));
      const r2Obj = await env.RTC_MEDIA.get(
        epRow.r2_object_key,
        rangeReq ? { range: rangeReq } : undefined
      );
      if (!r2Obj) {
        return new Response('Berkas audio tidak ditemukan di penyimpanan R2.', { status: 404 });
      }

      const isPublicAudio =
        epRow.visibility === 'public' &&
        (!companionRow || (companionRow.visibility === 'public' && companionRow.is_active === 1 && companionRow.is_revoked !== 1));
      const headers = new Headers();
      headers.set('Content-Type', r2Obj.httpMetadata?.contentType || 'audio/webm');
      headers.set('Accept-Ranges', 'bytes');
      headers.set(
        'Cache-Control',
        isPublicAudio ? 'public, max-age=3600' : 'private, no-store, max-age=0'
      );

      if (rangeReq && r2Obj.range) {
        const start = r2Obj.range.offset;
        const length = r2Obj.range.length;
        const end = start + length - 1;
        headers.set('Content-Range', `bytes ${start}-${end}/${r2Obj.size}`);
        headers.set('Content-Length', String(length));
        return new Response(r2Obj.body, { status: 206, headers });
      }

      headers.set('Content-Length', String(r2Obj.size));
      return new Response(r2Obj.body, { status: 200, headers });
    }

    // 9b2. VZ Cast — YouTube-style Multi-Channel per SSO Account (`GET/POST /api/cast/channels`, `PATCH/DELETE /api/cast/channels/:id`)
    if (url.pathname === '/api/cast/channels' && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ channels: [], myChannels: [] });
      await ensureCastChannelsSchema(env.DB_CAST);
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const { results: pubRows } = await env.DB_CAST.prepare(
        `SELECT * FROM cast_channels WHERE visibility = 'public' ORDER BY updated_at DESC, created_at DESC LIMIT 100`
      ).all<WorkerCastChannelRow>();
      let myRows: WorkerCastChannelRow[] = [];
      if (user) {
        const subCandidates = buildIdentityCandidates({ vzSub: user.sub, legacyAuth0Sub: user.legacyAuth0Sub }).subs;
        const placeholders = subCandidates.map(() => '?').join(', ');
        const owned = await env.DB_CAST.prepare(
          `SELECT * FROM cast_channels WHERE owner_sub IN (${placeholders}) ORDER BY updated_at DESC, created_at DESC LIMIT 50`
        )
          .bind(...subCandidates)
          .all<WorkerCastChannelRow>();
        myRows = owned.results || [];
      }
      return Response.json(
        {
          channels: (pubRows || []).map(mapDbRowToCastChannel),
          myChannels: myRows.map(mapDbRowToCastChannel),
        },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/api/cast/channels' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Hanya pengguna yang masuk dengan Auth0 SSO yang dapat membuat Channel VZ Cast.' },
          { status: 401 }
        );
      }
      if (!env.DB_CAST) {
        return Response.json({ error: 'Database VZ Cast belum terhubung.' }, { status: 503 });
      }
      await ensureCastChannelsSchema(env.DB_CAST);
      const body = (await request.json().catch(() => ({}))) as {
        name?: string;
        slug?: string;
        creatorAlias?: string;
        description?: string;
        category?: string;
        accentColor?: string;
        visibility?: string;
      };
      const cleanName = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
      if (cleanName.length < 2) {
        return Response.json({ error: 'Nama channel minimal 2 karakter.' }, { status: 400 });
      }
      const handleCheck = validateChannelHandleInput(
        body.slug || cleanName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-')
      );
      if (!handleCheck.ok) {
        return Response.json({ error: handleCheck.message, code: handleCheck.code }, { status: 400 });
      }
      const existing = await env.DB_CAST.prepare(
        `SELECT channel_id FROM cast_channels WHERE slug = ? LIMIT 1`
      )
        .bind(handleCheck.handle)
        .first();
      if (existing) {
        return Response.json(
          { error: `Handle @${handleCheck.handle} sudah digunakan oleh channel lain.` },
          { status: 409 }
        );
      }
      const channelId = createId('ch');
      const creatorAlias =
        typeof body.creatorAlias === 'string' && body.creatorAlias.trim()
          ? body.creatorAlias.trim().slice(0, 64)
          : cleanName;
      const description = typeof body.description === 'string' ? body.description.trim().slice(0, 320) : '';
      const category =
        typeof body.category === 'string' && body.category.trim() ? body.category.trim().slice(0, 60) : 'Umum';
      const accentColor = sanitizeChannelAccentColor(body.accentColor);
      const visibility = body.visibility === 'unlisted' ? 'unlisted' : 'public';
      const nowIso = new Date().toISOString();

      await env.DB_CAST.prepare(
        `INSERT INTO cast_channels
          (channel_id, slug, name, creator_alias, description, category, accent_color, visibility, owner_sub, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          channelId,
          handleCheck.handle,
          cleanName,
          creatorAlias,
          description,
          category,
          accentColor,
          visibility,
          user.sub,
          nowIso,
          nowIso
        )
        .run();

      await syncMasterUserAndAudit(env, user, 'cast', 'channel.create', channelId, {
        slug: handleCheck.handle,
        visibility,
      });

      const inserted = await env.DB_CAST.prepare(`SELECT * FROM cast_channels WHERE channel_id = ? LIMIT 1`)
        .bind(channelId)
        .first<WorkerCastChannelRow>();
      return Response.json(
        { channel: inserted ? mapDbRowToCastChannel(inserted) : null },
        { status: 201 }
      );
    }

    const castChannelMatch = url.pathname.match(/^\/api\/cast\/channels\/([^/]+)$/);
    if (castChannelMatch && (request.method === 'PATCH' || request.method === 'DELETE')) {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk mengelola Channel.' }, { status: 401 });
      }
      if (!env.DB_CAST) {
        return Response.json({ error: 'Database VZ Cast belum terhubung.' }, { status: 503 });
      }
      await ensureCastChannelsSchema(env.DB_CAST);
      const rawId = decodeURIComponent(castChannelMatch[1]);
      const existing = await env.DB_CAST.prepare(
        `SELECT * FROM cast_channels WHERE channel_id = ? OR slug = ? LIMIT 1`
      )
        .bind(rawId, sanitizeChannelHandle(rawId) || rawId)
        .first<WorkerCastChannelRow>();
      if (!existing) {
        return Response.json({ error: 'Channel tidak ditemukan.' }, { status: 404 });
      }
      if (!matchesUserIdentity({ owner_sub: existing.owner_sub }, user)) {
        return Response.json(
          { error: 'Hanya pemilik Channel yang dapat mengubah atau menghapus Channel ini.' },
          { status: 403 }
        );
      }

      if (request.method === 'DELETE') {
        await env.DB_CAST.prepare(`DELETE FROM cast_channels WHERE channel_id = ?`)
          .bind(existing.channel_id)
          .run();
        if (env.RTC_CACHE_KV) {
          await env.RTC_CACHE_KV.delete(`${KV_CAST_RSS_KEY}:ch:${existing.slug}`).catch(() => {});
        }
        return Response.json({ deleted: true, id: existing.channel_id, slug: existing.slug });
      }

      const body = (await request.json().catch(() => ({}))) as {
        name?: string;
        slug?: string;
        creatorAlias?: string;
        description?: string;
        category?: string;
        accentColor?: string;
        visibility?: string;
      };
      const nextName =
        typeof body.name === 'string' && body.name.trim().length >= 2
          ? body.name.trim().slice(0, 80)
          : existing.name;
      let nextSlug = existing.slug;
      if (body.slug !== undefined) {
        const handleCheck = validateChannelHandleInput(body.slug);
        if (!handleCheck.ok) {
          return Response.json({ error: handleCheck.message, code: handleCheck.code }, { status: 400 });
        }
        if (handleCheck.handle !== existing.slug) {
          const conflict = await env.DB_CAST.prepare(
            `SELECT channel_id FROM cast_channels WHERE slug = ? AND channel_id != ? LIMIT 1`
          )
            .bind(handleCheck.handle, existing.channel_id)
            .first();
          if (conflict) {
            return Response.json(
              { error: `Handle @${handleCheck.handle} sudah digunakan.` },
              { status: 409 }
            );
          }
          nextSlug = handleCheck.handle;
        }
      }
      const nextAlias =
        typeof body.creatorAlias === 'string'
          ? body.creatorAlias.trim().slice(0, 64) || nextName
          : existing.creator_alias || nextName;
      const nextDesc =
        typeof body.description === 'string'
          ? body.description.trim().slice(0, 320)
          : existing.description || '';
      const nextCategory =
        typeof body.category === 'string' && body.category.trim()
          ? body.category.trim().slice(0, 60)
          : existing.category || 'Umum';
      const nextAccent =
        body.accentColor !== undefined
          ? sanitizeChannelAccentColor(body.accentColor)
          : existing.accent_color || '#2563EB';
      const nextVisibility =
        body.visibility === 'unlisted' || body.visibility === 'public'
          ? body.visibility
          : existing.visibility || 'public';
      const nowIso = new Date().toISOString();

      await env.DB_CAST.prepare(
        `UPDATE cast_channels
         SET slug = ?, name = ?, creator_alias = ?, description = ?, category = ?, accent_color = ?, visibility = ?, updated_at = ?
         WHERE channel_id = ?`
      )
        .bind(nextSlug, nextName, nextAlias, nextDesc, nextCategory, nextAccent, nextVisibility, nowIso, existing.channel_id)
        .run();

      await env.DB_CAST.prepare(
        `UPDATE cast_episodes SET channel_slug = ?, show_name = ? WHERE channel_id = ? OR channel_slug = ?`
      )
        .bind(nextSlug, nextName, existing.channel_id, existing.slug)
        .run()
        .catch(() => {});
      await env.DB_CAST.prepare(
        `UPDATE cast_live_spaces SET channel_slug = ?, channel_name = ? WHERE channel_id = ? OR channel_slug = ?`
      )
        .bind(nextSlug, nextName, existing.channel_id, existing.slug)
        .run()
        .catch(() => {});

      if (env.RTC_CACHE_KV) {
        await Promise.all([
          env.RTC_CACHE_KV.delete(`${KV_CAST_RSS_KEY}:ch:${existing.slug}`).catch(() => {}),
          env.RTC_CACHE_KV.delete(`${KV_CAST_RSS_KEY}:ch:${nextSlug}`).catch(() => {}),
          purgeCastRssCache(env),
        ]);
      }

      const updated = await env.DB_CAST.prepare(`SELECT * FROM cast_channels WHERE channel_id = ? LIMIT 1`)
        .bind(existing.channel_id)
        .first<WorkerCastChannelRow>();
      return Response.json({ channel: updated ? mapDbRowToCastChannel(updated) : null });
    }

    // 9c. VZ Cast — Public Episodes Directory (Synchronized with cast_links!) & Authenticated Episode Publishing (DB_CAST)
    if (url.pathname === '/api/cast/episodes' && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ episodes: [] });
      await Promise.all([
        ensureLinkTableColumns(env.DB_CAST, 'cast_links'),
        ensureCastChannelsSchema(env.DB_CAST),
      ]);
      const r2Base = resolveR2BaseUrl(env);
      const { results } = await env.DB_CAST.prepare(
        `SELECT e.*
         FROM cast_episodes e
         LEFT JOIN cast_links l ON l.slug = e.slug
         WHERE e.visibility = 'public'
           AND (l.id IS NULL OR (l.visibility = 'public' AND l.is_active = 1 AND l.is_revoked = 0))
         ORDER BY e.published_at DESC
         LIMIT 100`
      ).all<WorkerCastEpisodeRow>();
      return Response.json(
        { episodes: results.map((row, idx) => mapDbRowToCastEpisode(row, r2Base, idx)) },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/api/cast/episodes' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Hanya pengguna yang masuk dengan Auth0 SSO yang dapat menerbitkan episode podcast.' },
          { status: 401 }
        );
      }
      if (!env.DB_CAST) {
        return Response.json({ error: 'Database VZ Cast belum terhubung.' }, { status: 503 });
      }
      await Promise.all([
        ensureLinkTableColumns(env.DB_CAST, 'cast_links'),
        ensureCastChannelsSchema(env.DB_CAST),
      ]);

      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        slug?: string;
        showName?: string;
        hostName?: string;
        channelId?: string;
        channelSlug?: string;
        description?: string;
        category?: string;
        durationSec?: number;
        format?: string;
        fileSizeMb?: number;
        fileSizeBytes?: number;
        r2ObjectKey?: string;
        visibility?: LinkVisibility;
      };

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
      if (title.length < 3) {
        return Response.json({ error: 'Judul episode minimal 3 karakter.' }, { status: 400 });
      }

      let ownedChannel: WorkerCastChannelRow | null = null;
      if (typeof body.channelId === 'string' && body.channelId.trim()) {
        ownedChannel = await env.DB_CAST.prepare(
          `SELECT * FROM cast_channels WHERE channel_id = ? AND owner_sub = ? LIMIT 1`
        )
          .bind(body.channelId.trim(), user.sub)
          .first<WorkerCastChannelRow>();
      } else if (typeof body.channelSlug === 'string' && body.channelSlug.trim()) {
        const cleanChSlug = sanitizeChannelHandle(body.channelSlug);
        if (cleanChSlug) {
          ownedChannel = await env.DB_CAST.prepare(
            `SELECT * FROM cast_channels WHERE slug = ? AND owner_sub = ? LIMIT 1`
          )
            .bind(cleanChSlug, user.sub)
            .first<WorkerCastChannelRow>();
        }
      }

      const customSlug = typeof body.slug === 'string' ? body.slug.trim() : '';
      let slug = '';
      if (customSlug) {
        slug = normalizeWorkerSlug(customSlug);
        if (slug.length < 3) {
          return Response.json({ error: 'Slug episode minimal 3 karakter huruf/angka.' }, { status: 400 });
        }
        const existingEp = await env.DB_CAST.prepare(`SELECT episode_id FROM cast_episodes WHERE slug = ? LIMIT 1`)
          .bind(slug)
          .first();
        if (existingEp) {
          return Response.json({ error: `Slug "${slug}" sudah dipakai oleh episode lain.` }, { status: 409 });
        }
        const existingLink = await env.DB_CAST.prepare(
          `SELECT id, owner_sub, owner_email, is_revoked FROM cast_links WHERE slug = ? LIMIT 1`
        )
          .bind(slug)
          .first<{ id: string; owner_sub: string; owner_email: string; is_revoked?: number }>();
        if (
          existingLink &&
          existingLink.owner_sub !== user.sub &&
          existingLink.owner_email.toLowerCase() !== user.email
        ) {
          return Response.json({ error: NEUTRAL_SLUG_CONFLICT_MESSAGE }, { status: 409 });
        }
      } else {
        slug = await generateUniqueCaseSensitiveSlug(env.DB_CAST, 'cast_episodes', 'episode_id');
      }

      const format: 'OPUS' | 'M4A' | 'MP3' =
        body.format === 'M4A' || body.format === 'MP3' || body.format === 'OPUS' ? body.format : 'OPUS';
      const visibility: LinkVisibility =
        body.visibility === 'public' || body.visibility === 'unlisted' || body.visibility === 'private'
          ? body.visibility
          : 'public';

      const showName = ownedChannel
        ? ownedChannel.name
        : typeof body.showName === 'string' && body.showName.trim()
          ? body.showName.trim().slice(0, 100)
          : user.name;
      const effectiveHostName = ownedChannel
        ? (ownedChannel.creator_alias || '').trim() || ownedChannel.name
        : typeof body.hostName === 'string' && body.hostName.trim()
          ? body.hostName.trim().slice(0, 64)
          : user.name;
      const description =
        typeof body.description === 'string' && body.description.trim()
          ? body.description.trim().slice(0, 500)
          : 'Episode audio yang diterbitkan melalui VZ Cast.';
      const category =
        typeof body.category === 'string' && body.category.trim()
          ? body.category.trim().slice(0, 60)
          : ownedChannel?.category || 'Umum';
      const durationSec = Number.isFinite(Number(body.durationSec))
        ? Math.max(1, Math.round(Number(body.durationSec)))
        : 0;
      const fileSizeBytes =
        Number.isFinite(Number(body.fileSizeBytes)) && Number(body.fileSizeBytes) > 0
          ? Math.round(Number(body.fileSizeBytes))
          : Number.isFinite(Number(body.fileSizeMb)) && Number(body.fileSizeMb) > 0
            ? Math.round(Number(body.fileSizeMb) * 1024 * 1024)
            : 0;
      const r2ObjectKey =
        typeof body.r2ObjectKey === 'string' &&
        body.r2ObjectKey.startsWith('cast/episodes/') &&
        !body.r2ObjectKey.includes('..')
          ? body.r2ObjectKey
          : '';
      if (!r2ObjectKey || fileSizeBytes <= 0) {
        return Response.json(
          { error: 'Silakan unggah berkas audio terlebih dahulu sebelum menerbitkan episode.' },
          { status: 400 }
        );
      }

      const episodeId = createId('ep');
      const publishedAt = new Date().toISOString();

      await env.DB_CAST.prepare(
        `INSERT INTO cast_episodes
          (episode_id, slug, show_name, title, host_name, owner_sub, channel_id, channel_slug, description, category,
           visibility, r2_object_key, cover_object_key, audio_format, file_size_bytes,
           duration_sec, play_count, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 0, ?)`
      )
        .bind(
          episodeId,
          slug,
          showName,
          title,
          effectiveHostName,
          user.sub,
          ownedChannel?.channel_id ?? null,
          ownedChannel?.slug ?? null,
          description,
          category,
          visibility,
          r2ObjectKey,
          format,
          fileSizeBytes,
          durationSec,
          publishedAt
        )
        .run();

      if (ownedChannel && env.RTC_CACHE_KV) {
        await env.RTC_CACHE_KV.delete(`${KV_CAST_RSS_KEY}:ch:${ownedChannel.slug}`).catch(() => {});
      }

      // Upsert companion entry in cast_links so owner can manage visibility/access/keys from Dashboard
      const existingOwnedLink = await env.DB_CAST.prepare(
        `SELECT id FROM cast_links WHERE slug = ? AND (owner_sub = ? OR lower(owner_email) = ?) LIMIT 1`
      )
        .bind(slug, user.sub, user.email)
        .first<{ id: string }>();

      if (existingOwnedLink) {
        await env.DB_CAST.prepare(
          `UPDATE cast_links
           SET title = ?, description = ?, visibility = ?, is_active = 1, is_revoked = 0
           WHERE id = ?`
        )
          .bind(title, description.slice(0, 280), visibility, existingOwnedLink.id)
          .run();
      } else {
        await env.DB_CAST.prepare(
          `INSERT OR IGNORE INTO cast_links
            (id, slug, title, description, visibility, access_mode, pin_hash, allowed_emails_json,
             owner_sub, owner_name, owner_email, is_active, is_revoked, require_key, access_keys_json,
             expires_at, visit_count, created_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, '[]', ?, ?, ?, 1, 0, 0, '[]', NULL, 0, ?)`
        )
          .bind(
            `lnk-${episodeId}`,
            slug,
            title,
            description.slice(0, 280),
            visibility,
            visibility === 'private' ? 'sso_only' : 'open',
            user.sub,
            user.name,
            user.email,
            publishedAt
          )
          .run();
      }

      await Promise.all([
        purgeCastRssCache(env),
        purgeLinkDescriptorCache(env, 'cast', slug),
        syncMasterUserAndAudit(env, user, 'cast', 'episode.publish', episodeId, {
          slug,
          visibility,
          format,
          fileSizeBytes,
        }),
      ]);

      const inserted = await env.DB_CAST.prepare(`SELECT * FROM cast_episodes WHERE episode_id = ? LIMIT 1`)
        .bind(episodeId)
        .first<WorkerCastEpisodeRow>();
      return Response.json(
        { episode: inserted ? mapDbRowToCastEpisode(inserted, resolveR2BaseUrl(env), 0) : null },
        { status: 201 }
      );
    }

    // 10. VZ Cast — Increment Episode Play Count (Enforces Access Control on Private Episodes)
    const epPlayMatch = url.pathname.match(/^\/api\/cast\/episodes\/([a-zA-Z0-9_-]{2,80})\/play$/);
    if (epPlayMatch && request.method === 'POST') {
      const epId = epPlayMatch[1];
      if (!env.DB_CAST) return Response.json({ error: 'Database VZ Cast belum terhubung.' }, { status: 503 });
      await ensureLinkTableColumns(env.DB_CAST, 'cast_links');

      const epRow = await env.DB_CAST.prepare(
        `SELECT * FROM cast_episodes WHERE episode_id = ? OR slug = ? LIMIT 1`
      )
        .bind(epId, normalizeWorkerSlug(epId))
        .first<WorkerCastEpisodeRow>();
      if (!epRow) return Response.json({ error: 'Episode tidak ditemukan.' }, { status: 404 });

      const companionRow = await env.DB_CAST.prepare(`SELECT * FROM cast_links WHERE slug = ? LIMIT 1`)
        .bind(epRow.slug)
        .first<WorkerLinkDbRow>();
      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const rawGrant = request.headers.get('X-VZ-Grant') || url.searchParams.get('grant');
      const decision = evaluateDirectCastAccess(
        { visibility: epRow.visibility, ownerSub: epRow.owner_sub },
        companionRow
          ? {
              visibility: companionRow.visibility,
              isActive: companionRow.is_active === 1,
              isRevoked: companionRow.is_revoked === 1,
              expiresAt: companionRow.expires_at,
              ownerSub: companionRow.owner_sub,
              ownerEmail: companionRow.owner_email,
              hasPin: Boolean(companionRow.pin_hash),
              requireKey: companionRow.require_key === 1,
              allowedEmails: parseAllowedEmailsJson(companionRow.allowed_emails_json),
              accessMode: companionRow.access_mode,
            }
          : null,
        verifiedUser,
        { hasValidGateGrant: verifyCastAccessGrant(env, epRow.slug, rawGrant) }
      );
      if (!decision.allowed) {
        return Response.json({ error: decision.reason || 'Akses ditolak.' }, { status: decision.httpStatus });
      }

      await env.DB_CAST.prepare(`UPDATE cast_episodes SET play_count = play_count + 1 WHERE episode_id = ?`)
        .bind(epRow.episode_id)
        .run();

      return Response.json({ id: epRow.episode_id, plays: Number(epRow.play_count || 0) + 1 });
    }

    // 11. VZ Cast — Direct Episode Lookup by Slug or ID (Auth0 + AccessGate Enforced for Private/Revoked/Disabled)
    const epSlugMatch = url.pathname.match(/^\/api\/cast\/episodes\/([a-zA-Z0-9_-]{2,80})$/);
    if (epSlugMatch && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ error: 'Episode tidak ditemukan.' }, { status: 404 });
      await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
      const rawKey = epSlugMatch[1];
      const normalized = normalizeWorkerSlug(rawKey);
      const row = await env.DB_CAST.prepare(
        `SELECT * FROM cast_episodes WHERE slug = ? OR episode_id = ? LIMIT 1`
      )
        .bind(normalized, rawKey)
        .first<WorkerCastEpisodeRow>();
      if (!row) return Response.json({ error: 'Episode tidak ditemukan.' }, { status: 404 });

      const companionRow = await env.DB_CAST.prepare(`SELECT * FROM cast_links WHERE slug = ? LIMIT 1`)
        .bind(row.slug)
        .first<WorkerLinkDbRow>();
      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const rawGrant = request.headers.get('X-VZ-Grant') || url.searchParams.get('grant');
      const hasValidGateGrant = verifyCastAccessGrant(env, row.slug, rawGrant);

      const decision = evaluateDirectCastAccess(
        { visibility: row.visibility, ownerSub: row.owner_sub },
        companionRow
          ? {
              visibility: companionRow.visibility,
              isActive: companionRow.is_active === 1,
              isRevoked: companionRow.is_revoked === 1,
              expiresAt: companionRow.expires_at,
              ownerSub: companionRow.owner_sub,
              ownerEmail: companionRow.owner_email,
              hasPin: Boolean(companionRow.pin_hash),
              requireKey: companionRow.require_key === 1,
              allowedEmails: parseAllowedEmailsJson(companionRow.allowed_emails_json),
              accessMode: companionRow.access_mode,
            }
          : null,
        verifiedUser,
        { hasValidGateGrant }
      );

      if (!decision.allowed) {
        return Response.json(
          {
            requiresGate: decision.status === 'requires_gate',
            status: decision.status,
            error: decision.reason || 'Episode tidak dapat diakses.',
            descriptor:
              decision.status !== 'not_found' && companionRow
                ? mapDbRowToSafeDescriptor('cast', companionRow)
                : undefined,
          },
          { status: decision.httpStatus, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      const episode = mapDbRowToCastEpisode(row, resolveR2BaseUrl(env), 0);
      if (companionRow) {
        episode.visibility = companionRow.visibility;
        episode.accessMode = companionRow.access_mode;
        episode.hasPin = Boolean(companionRow.pin_hash);
      }
      const mediaGrant =
        episode.visibility === 'private' || companionRow?.require_key === 1 || companionRow?.pin_hash
          ? rawGrant && hasValidGateGrant
            ? rawGrant
            : issueCastAccessGrant(env, row.slug)
          : undefined;
      return Response.json(
        { episode, isOwner: decision.isOwner, mediaGrant },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    // 12. VZ Cast — Public Live Spaces (Synchronized with cast_links!), Direct Lookup, Start & End
    if (url.pathname === '/api/cast/spaces' && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ spaces: [] });
      await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
      const { results } = await env.DB_CAST.prepare(
        `SELECT s.*
         FROM cast_live_spaces s
         LEFT JOIN cast_links l ON l.slug = s.slug
         WHERE s.visibility = 'public'
           AND s.status = 'live'
           AND (l.id IS NULL OR (l.visibility = 'public' AND l.is_active = 1 AND l.is_revoked = 0))
         ORDER BY s.started_at DESC
         LIMIT 50`
      ).all<WorkerCastSpaceRow>();
      return Response.json(
        { spaces: results.map(mapDbRowToCastLiveSpace) },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const spaceEndMatch = url.pathname.match(/^\/api\/cast\/spaces\/([a-zA-Z0-9_-]{2,80})\/end$/);
    if (spaceEndMatch && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk mengakhiri siaran live.' }, { status: 401 });
      }
      if (!env.DB_CAST) return Response.json({ error: 'Database VZ Cast belum terhubung.' }, { status: 503 });

      const spaceKey = spaceEndMatch[1];
      const existing = await env.DB_CAST.prepare(
        `SELECT * FROM cast_live_spaces WHERE space_id = ? OR slug = ? LIMIT 1`
      )
        .bind(spaceKey, normalizeWorkerSlug(spaceKey))
        .first<WorkerCastSpaceRow>();
      if (!existing) return Response.json({ error: 'Siaran live tidak ditemukan.' }, { status: 404 });
      if (!matchesUserIdentity({ owner_sub: existing.owner_sub }, user)) {
        return Response.json({ error: 'Hanya Host penyelenggara yang dapat mengakhiri siaran ini.' }, { status: 403 });
      }

      await env.DB_CAST.prepare(`UPDATE cast_live_spaces SET status = 'ended' WHERE space_id = ?`)
        .bind(existing.space_id)
        .run();
      await syncMasterUserAndAudit(env, user, 'cast', 'space.end', existing.space_id, { slug: existing.slug });
      return Response.json({ ended: true, spaceId: existing.space_id, slug: existing.slug });
    }

    const spaceSlugMatch = url.pathname.match(/^\/api\/cast\/spaces\/([a-zA-Z0-9_-]{2,80})$/);
    if (spaceSlugMatch && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ error: 'Siaran tidak ditemukan.' }, { status: 404 });
      await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
      const rawKey = spaceSlugMatch[1];
      const normalized = normalizeWorkerSlug(rawKey);
      const row = await env.DB_CAST.prepare(
        `SELECT * FROM cast_live_spaces WHERE (slug = ? OR space_id = ?) AND status = 'live' LIMIT 1`
      )
        .bind(normalized, rawKey)
        .first<WorkerCastSpaceRow>();
      if (!row) return Response.json({ error: 'Siaran live tidak ditemukan.' }, { status: 404 });

      const companionRow = await env.DB_CAST.prepare(`SELECT * FROM cast_links WHERE slug = ? LIMIT 1`)
        .bind(row.slug)
        .first<WorkerLinkDbRow>();
      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const rawGrant = request.headers.get('X-VZ-Grant') || url.searchParams.get('grant');
      const decision = evaluateDirectCastAccess(
        { visibility: row.visibility, ownerSub: row.owner_sub },
        companionRow
          ? {
              visibility: companionRow.visibility,
              isActive: companionRow.is_active === 1,
              isRevoked: companionRow.is_revoked === 1,
              expiresAt: companionRow.expires_at,
              ownerSub: companionRow.owner_sub,
              ownerEmail: companionRow.owner_email,
              hasPin: Boolean(companionRow.pin_hash),
              requireKey: companionRow.require_key === 1,
              allowedEmails: parseAllowedEmailsJson(companionRow.allowed_emails_json),
              accessMode: companionRow.access_mode,
            }
          : null,
        verifiedUser,
        { hasValidGateGrant: verifyCastAccessGrant(env, row.slug, rawGrant) }
      );
      if (!decision.allowed) {
        return Response.json(
          {
            requiresGate: decision.status === 'requires_gate',
            status: decision.status,
            error: decision.reason || 'Siaran tidak dapat diakses.',
          },
          { status: decision.httpStatus, headers: { 'Cache-Control': 'no-store' } }
        );
      }
      return Response.json(
        { space: mapDbRowToCastLiveSpace(row), isOwner: decision.isOwner },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    if (url.pathname === '/api/cast/spaces' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Hanya pengguna yang masuk dengan Auth0 SSO yang dapat memulai siaran podcast live.' },
          { status: 401 }
        );
      }
      if (!env.DB_CAST) {
        return Response.json({ error: 'Database VZ Cast belum terhubung.' }, { status: 503 });
      }
      await Promise.all([
        ensureLinkTableColumns(env.DB_CAST, 'cast_links'),
        ensureCastChannelsSchema(env.DB_CAST),
      ]);

      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        slug?: string;
        topic?: string;
        isRecording?: boolean;
        visibility?: LinkVisibility;
        channelId?: string;
        channelSlug?: string;
      };

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
      if (title.length < 3) {
        return Response.json({ error: 'Judul ruang siaran minimal 3 karakter.' }, { status: 400 });
      }

      let ownedChannel: WorkerCastChannelRow | null = null;
      if (typeof body.channelId === 'string' && body.channelId.trim()) {
        ownedChannel = await env.DB_CAST.prepare(
          `SELECT * FROM cast_channels WHERE channel_id = ? AND owner_sub = ? LIMIT 1`
        )
          .bind(body.channelId.trim(), user.sub)
          .first<WorkerCastChannelRow>();
      } else if (typeof body.channelSlug === 'string' && body.channelSlug.trim()) {
        const cleanChSlug = sanitizeChannelHandle(body.channelSlug);
        if (cleanChSlug) {
          ownedChannel = await env.DB_CAST.prepare(
            `SELECT * FROM cast_channels WHERE slug = ? AND owner_sub = ? LIMIT 1`
          )
            .bind(cleanChSlug, user.sub)
            .first<WorkerCastChannelRow>();
        }
      }

      const visibility: LinkVisibility =
        body.visibility === 'public' || body.visibility === 'unlisted' || body.visibility === 'private'
          ? body.visibility
          : 'public';
      const topic =
        typeof body.topic === 'string' && body.topic.trim()
          ? body.topic.trim().slice(0, 140)
          : 'Diskusi Terbuka · VZ Cast';

      const customSlug = typeof body.slug === 'string' ? body.slug.trim() : '';
      let slug = '';
      if (customSlug) {
        slug = normalizeWorkerSlug(customSlug);
        const existingSpace = await env.DB_CAST.prepare(
          `SELECT space_id FROM cast_live_spaces WHERE slug = ? AND status = 'live' LIMIT 1`
        )
          .bind(slug)
          .first();
        if (existingSpace) {
          return Response.json({ error: `Slug "${slug}" sedang dipakai oleh siaran live aktif.` }, { status: 409 });
        }
      } else {
        slug = await generateUniqueCaseSensitiveSlug(env.DB_CAST, 'cast_live_spaces', 'space_id');
      }

      const spaceId = createId('space');
      const startedAt = new Date().toISOString();
      const isRecording = Boolean(body.isRecording);
      const effectiveHostName = ownedChannel
        ? (ownedChannel.creator_alias || '').trim() || ownedChannel.name
        : user.name;

      await env.DB_CAST.prepare(
        `INSERT INTO cast_live_spaces
          (space_id, slug, title, topic, host_name, owner_sub, channel_id, channel_slug, channel_name, visibility,
           is_recording_r2, status, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live', ?)`
      )
        .bind(
          spaceId,
          slug,
          title,
          topic,
          effectiveHostName,
          user.sub,
          ownedChannel?.channel_id ?? null,
          ownedChannel?.slug ?? null,
          ownedChannel?.name ?? null,
          visibility,
          isRecording ? 1 : 0,
          startedAt
        )
        .run();

      await env.DB_CAST.prepare(
        `INSERT OR IGNORE INTO cast_links
          (id, slug, title, description, visibility, access_mode, pin_hash, allowed_emails_json,
           owner_sub, owner_name, owner_email, is_active, is_revoked, require_key, access_keys_json,
           expires_at, visit_count, created_at)
         VALUES (?, ?, ?, ?, ?, ?, NULL, '[]', ?, ?, ?, 1, 0, 0, '[]', NULL, 0, ?)`
      )
        .bind(
          `lnk-${spaceId}`,
          slug,
          title,
          topic.slice(0, 280),
          visibility,
          visibility === 'private' ? 'sso_only' : 'open',
          user.sub,
          user.name,
          user.email,
          startedAt
        )
        .run();

      await Promise.all([
        purgeLinkDescriptorCache(env, 'cast', slug),
        syncMasterUserAndAudit(env, user, 'cast', 'space.create', spaceId, {
          slug,
          visibility,
          isRecording,
        }),
      ]);

      const inserted = await env.DB_CAST.prepare(`SELECT * FROM cast_live_spaces WHERE space_id = ? LIMIT 1`)
        .bind(spaceId)
        .first<WorkerCastSpaceRow>();
      return Response.json(
        { space: inserted ? mapDbRowToCastLiveSpace(inserted) : null },
        { status: 201 }
      );
    }

    // 12b. VZ Room — Temporary 7-Day Recordings in R2 (`GET/POST /api/room/recordings`, Resolve, Verify PIN, Stream, Download, Patch & Delete)
    if (url.pathname === '/api/room/recordings' && request.method === 'GET') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk melihat rekaman rapat Anda.' }, { status: 401 });
      }
      if (!env.DB_ROOM) return Response.json({ recordings: [] });
      await purgeExpiredRoomRecordings(env, user.sub);
      const { results } = await env.DB_ROOM.prepare(
        `SELECT * FROM room_recordings
         WHERE owner_sub = ?
         ORDER BY created_at DESC
         LIMIT 50`
      )
        .bind(user.sub)
        .all<WorkerRoomRecordingRow>();
      const nowMs = Date.now();
      const active = results
        .filter((row) => !isRecordingExpired(row.expires_at, nowMs))
        .map((row) => mapDbRowToRoomRecording(row, nowMs));
      return Response.json({ recordings: active }, { headers: { 'Cache-Control': 'no-store' } });
    }

    if (url.pathname === '/api/room/recordings' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk menyimpan rekaman rapat ke Cloud 7 Hari.' }, { status: 401 });
      }
      if (!env.DB_ROOM || !env.RTC_MEDIA) {
        return Response.json({ error: 'Layanan penyimpanan rekaman belum terhubung.' }, { status: 503 });
      }
      await ensureRoomRecordingsColumns(env.DB_ROOM);

      const contentTypeHeader = request.headers.get('content-type') || '';
      let mediaBytes: ArrayBuffer | null = null;
      let rawMime = 'video/webm';
      let roomSlug = '';
      let title = '';
      let durationSec = 0;
      let rawVisibility = 'private';
      let rawPin = '';

      if (contentTypeHeader.includes('multipart/form-data')) {
        const formData = await request.formData();
        const fileEntry = formData.get('file');
        roomSlug = normalizeWorkerSlug(String(formData.get('roomSlug') || ''));
        title = String(formData.get('title') || '').trim().slice(0, 140);
        durationSec = Math.max(0, Math.round(Number(formData.get('durationSec') || 0)));
        rawVisibility = String(formData.get('visibility') || 'private').trim();
        rawPin = String(formData.get('pin') || '').trim();
        if (fileEntry && typeof fileEntry !== 'string') {
          rawMime = fileEntry.type || 'video/webm';
          mediaBytes = await fileEntry.arrayBuffer();
        }
      } else {
        rawMime = contentTypeHeader || 'video/webm';
        roomSlug = normalizeWorkerSlug(url.searchParams.get('roomSlug') || '');
        title = (url.searchParams.get('title') || '').trim().slice(0, 140);
        durationSec = Math.max(0, Math.round(Number(url.searchParams.get('durationSec') || 0)));
        rawVisibility = (url.searchParams.get('visibility') || 'private').trim();
        rawPin = (url.searchParams.get('pin') || request.headers.get('X-VZ-Recording-Pin') || '').trim();
        mediaBytes = await request.arrayBuffer();
      }

      if (!mediaBytes) {
        return Response.json({ error: 'Berkas rekaman tidak ditemukan.' }, { status: 400 });
      }
      const validation = validateMediaUploadMeta('room_recording', rawMime, mediaBytes.byteLength);
      if (!validation.valid) {
        return Response.json({ error: validation.reason || 'Format rekaman tidak valid.' }, { status: 400 });
      }

      const visibility: 'private' | 'unlisted' = rawVisibility === 'unlisted' ? 'unlisted' : 'private';
      if (visibility === 'unlisted' && rawPin && (rawPin.length < 4 || rawPin.length > 16)) {
        return Response.json({ error: 'Kode PIN tautan berbagi rekaman harus 4 hingga 16 karakter.' }, { status: 400 });
      }
      const pinHash = visibility === 'unlisted' && rawPin ? hashPinScrypt(rawPin) : null;

      const recordingId = createId('rec');
      const ownerHash = (await sha256Hex(user.sub)).slice(0, 16);
      const safeSlug = roomSlug || 'rapat';
      const r2ObjectKey = `room/recordings/${ownerHash}/${recordingId}.${validation.extension}`;
      const createdAt = new Date().toISOString();
      const expiresAt = computeRoomRecordingExpiry(createdAt);
      const finalTitle = title || `Rekaman Rapat ${safeSlug}`;

      await env.RTC_MEDIA.put(r2ObjectKey, mediaBytes, {
        httpMetadata: {
          contentType: validation.normalizedMime,
          contentDisposition: `attachment; filename="${safeSlug}-${recordingId}.${validation.extension}"`,
        },
      });

      await env.DB_ROOM.prepare(
        `INSERT INTO room_recordings
          (recording_id, room_slug, session_id, owner_sub, owner_name, title, visibility, pin_hash,
           r2_object_key, mime_type, file_size_bytes, duration_sec, created_at, expires_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          recordingId,
          safeSlug,
          user.sub,
          user.name,
          finalTitle,
          visibility,
          pinHash,
          r2ObjectKey,
          validation.normalizedMime,
          mediaBytes.byteLength,
          durationSec,
          createdAt,
          expiresAt
        )
        .run();

      await syncMasterUserAndAudit(env, user, 'room', 'recording.create', recordingId, {
        roomSlug: safeSlug,
        visibility,
        hasPin: Boolean(pinHash),
        fileSizeBytes: mediaBytes.byteLength,
        expiresAt,
      });

      return Response.json(
        {
          recording: mapDbRowToRoomRecording({
            recording_id: recordingId,
            room_slug: safeSlug,
            owner_sub: user.sub,
            owner_name: user.name,
            title: finalTitle,
            visibility,
            pin_hash: pinHash,
            r2_object_key: r2ObjectKey,
            mime_type: validation.normalizedMime,
            file_size_bytes: mediaBytes.byteLength,
            duration_sec: durationSec,
            created_at: createdAt,
            expires_at: expiresAt,
          }),
        },
        {
          status: 201,
          headers: { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' },
        }
      );
    }

    // 12c. Shared 7-Day Recording Resolve (`GET /api/room/recordings/:id/resolve`) — Auto-404 on expiry or private non-owner
    const roomRecResolveMatch = url.pathname.match(/^\/api\/room\/recordings\/([a-zA-Z0-9_-]{3,80})\/resolve$/);
    if (roomRecResolveMatch && request.method === 'GET') {
      const noIndexHeaders = {
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'private, no-store, max-age=0',
      };
      if (!env.DB_ROOM) {
        return Response.json({ notFound: true, error: 'Rekaman tidak ditemukan (404).' }, { status: 404, headers: noIndexHeaders });
      }
      await ensureRoomRecordingsColumns(env.DB_ROOM);
      const recId = roomRecResolveMatch[1];
      const row = await env.DB_ROOM.prepare(`SELECT * FROM room_recordings WHERE recording_id = ? LIMIT 1`)
        .bind(recId)
        .first<WorkerRoomRecordingRow>();

      if (!row) {
        return Response.json(
          { notFound: true, error: 'Rekaman tidak ditemukan atau telah kedaluwarsa setelah 7 hari (404).' },
          { status: 404, headers: noIndexHeaders }
        );
      }

      const expIso = row.expires_at || computeRoomRecordingExpiry(row.created_at);
      if (isRecordingExpired(expIso)) {
        if (env.RTC_MEDIA && row.r2_object_key) {
          try {
            await env.RTC_MEDIA.delete(row.r2_object_key);
          } catch {
            // ignore
          }
        }
        await env.DB_ROOM.prepare(`DELETE FROM room_recordings WHERE recording_id = ?`).bind(recId).run();
        return Response.json(
          {
            notFound: true,
            isExpired: true,
            error: 'Tautan rekaman ini telah melewati masa simpan 7 hari dan berkas telah dihapus otomatis (404).',
          },
          { status: 404, headers: noIndexHeaders }
        );
      }

      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const rawGrant = request.headers.get('X-VZ-Grant') || url.searchParams.get('grant');
      const hasValidPinGrant = verifyRecordingAccessGrant(env, recId, rawGrant);

      const decision = evaluateSharedRecordingAccess(
        {
          ownerSub: row.owner_sub,
          visibility: row.visibility,
          hasPin: Boolean(row.pin_hash),
          expiresAt: expIso,
        },
        verifiedUser?.sub,
        { hasValidPinGrant }
      );

      if (decision.status === 'not_found') {
        return Response.json(
          { notFound: true, error: decision.reason || 'Rekaman tidak ditemukan (404).' },
          { status: 404, headers: noIndexHeaders }
        );
      }

      const effectiveGrant =
        decision.allowed && (row.pin_hash || row.visibility === 'private')
          ? rawGrant && hasValidPinGrant
            ? rawGrant
            : issueRecordingAccessGrant(env, recId)
          : undefined;
      const grantQuery = effectiveGrant ? `?grant=${encodeURIComponent(effectiveGrant)}` : '';

      return Response.json(
        {
          status: decision.status,
          allowed: decision.allowed,
          isOwner: decision.isOwner,
          mediaGrant: effectiveGrant,
          recording: {
            id: row.recording_id,
            roomSlug: row.room_slug,
            ownerName: row.owner_name || 'Penyelenggara vz.gay',
            title: row.title,
            visibility: row.visibility === 'unlisted' ? 'unlisted' : 'private',
            hasPin: Boolean(row.pin_hash),
            mimeType: row.mime_type || 'video/webm',
            fileSizeBytes: Number(row.file_size_bytes || 0),
            durationSec: Number(row.duration_sec || 0),
            createdAt: row.created_at,
            expiresAt: expIso,
            remainingLabel: formatRemainingRetention(expIso),
            isExpired: false,
            requiresPin: decision.status === 'requires_pin',
            streamUrl: decision.allowed
              ? `/api/room/recordings/${encodeURIComponent(row.recording_id)}/stream${grantQuery}`
              : undefined,
            downloadUrl: decision.allowed
              ? `/api/room/recordings/${encodeURIComponent(row.recording_id)}/download${grantQuery}`
              : undefined,
          },
        },
        { status: decision.httpStatus, headers: noIndexHeaders }
      );
    }

    // 12d. Shared 7-Day Recording Verify PIN (`POST /api/room/recordings/:id/verify`)
    const roomRecVerifyMatch = url.pathname.match(/^\/api\/room\/recordings\/([a-zA-Z0-9_-]{3,80})\/verify$/);
    if (roomRecVerifyMatch && request.method === 'POST') {
      const noIndexHeaders = {
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'private, no-store, max-age=0',
      };
      if (!env.DB_ROOM) {
        return Response.json({ notFound: true, error: 'Rekaman tidak ditemukan (404).' }, { status: 404, headers: noIndexHeaders });
      }
      await ensureRoomRecordingsColumns(env.DB_ROOM);
      const recId = roomRecVerifyMatch[1];
      const row = await env.DB_ROOM.prepare(`SELECT * FROM room_recordings WHERE recording_id = ? LIMIT 1`)
        .bind(recId)
        .first<WorkerRoomRecordingRow>();
      if (!row) {
        return Response.json({ notFound: true, error: 'Rekaman tidak ditemukan (404).' }, { status: 404, headers: noIndexHeaders });
      }

      const expIso = row.expires_at || computeRoomRecordingExpiry(row.created_at);
      if (isRecordingExpired(expIso)) {
        if (env.RTC_MEDIA && row.r2_object_key) {
          try {
            await env.RTC_MEDIA.delete(row.r2_object_key);
          } catch {
            // ignore
          }
        }
        await env.DB_ROOM.prepare(`DELETE FROM room_recordings WHERE recording_id = ?`).bind(recId).run();
        return Response.json(
          { notFound: true, isExpired: true, error: 'Rekaman telah melewati masa simpan 7 hari (404).' },
          { status: 404, headers: noIndexHeaders }
        );
      }

      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const isOwner = Boolean(verifiedUser && verifiedUser.sub === row.owner_sub);
      if (row.visibility === 'private' && !isOwner) {
        return Response.json({ notFound: true, error: 'Rekaman tidak ditemukan (404).' }, { status: 404, headers: noIndexHeaders });
      }

      const body = (await request.json().catch(() => ({}))) as { pin?: string };
      const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';

      if (row.pin_hash && !isOwner) {
        const clientIp = getClientIp(request);
        const rl = await checkPinRateLimit(env.RTC_CACHE_KV, clientIp, 'room', `rec-${recId}`);
        if (rl.blocked) {
          return Response.json(
            { error: `Terlalu banyak percobaan PIN salah. Tunggu ${rl.retryAfterSec} detik.` },
            { status: 429, headers: { ...noIndexHeaders, 'Retry-After': String(rl.retryAfterSec) } }
          );
        }
        if (!verifyPinScrypt(rawPin, row.pin_hash)) {
          await recordFailedPinAttempt(env.RTC_CACHE_KV, clientIp, 'room', `rec-${recId}`, rl.currentCount, rl.resetAt);
          return Response.json(
            { error: 'Kode PIN rekaman tidak sesuai. Periksa kembali PIN dari penyelenggara.' },
            { status: 403, headers: noIndexHeaders }
          );
        }
        await clearPinRateLimit(env.RTC_CACHE_KV, clientIp, 'room', `rec-${recId}`);
      }

      const mediaGrant = issueRecordingAccessGrant(env, recId);
      const grantQuery = `?grant=${encodeURIComponent(mediaGrant)}`;
      return Response.json(
        {
          allowed: true,
          mediaGrant,
          streamUrl: `/api/room/recordings/${encodeURIComponent(recId)}/stream${grantQuery}`,
          downloadUrl: `/api/room/recordings/${encodeURIComponent(recId)}/download${grantQuery}`,
        },
        { status: 200, headers: noIndexHeaders }
      );
    }

    // 12e. Shared/Owner 7-Day Recording Stream (`GET /api/room/recordings/:id/stream`) & Download (`GET /api/room/recordings/:id/download`)
    const roomRecMediaMatch = url.pathname.match(
      /^\/api\/room\/recordings\/([a-zA-Z0-9_-]{3,80})\/(stream|download)$/
    );
    if (roomRecMediaMatch && request.method === 'GET') {
      const noIndexHeaders: Record<string, string> = {
        'X-Robots-Tag': 'noindex, nofollow',
        'Cache-Control': 'private, no-store, max-age=0',
      };
      if (!env.DB_ROOM || !env.RTC_MEDIA) {
        return Response.json({ error: 'Penyimpanan rekaman tidak tersedia.' }, { status: 503, headers: noIndexHeaders });
      }
      await ensureRoomRecordingsColumns(env.DB_ROOM);
      const recId = roomRecMediaMatch[1];
      const mode = roomRecMediaMatch[2] as 'stream' | 'download';

      const row = await env.DB_ROOM.prepare(`SELECT * FROM room_recordings WHERE recording_id = ? LIMIT 1`)
        .bind(recId)
        .first<WorkerRoomRecordingRow>();
      if (!row) {
        return Response.json({ notFound: true, error: 'Rekaman rapat tidak ditemukan (404).' }, { status: 404, headers: noIndexHeaders });
      }

      const expIso = row.expires_at || computeRoomRecordingExpiry(row.created_at);
      if (isRecordingExpired(expIso)) {
        try {
          await env.RTC_MEDIA.delete(row.r2_object_key);
        } catch {
          // ignore
        }
        await env.DB_ROOM.prepare(`DELETE FROM room_recordings WHERE recording_id = ?`).bind(recId).run();
        return Response.json(
          {
            notFound: true,
            isExpired: true,
            error: 'Masa simpan sementara 7 hari telah berakhir dan rekaman otomatis dihapus (404).',
          },
          { status: 404, headers: noIndexHeaders }
        );
      }

      const verifiedUser = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      const rawGrant = request.headers.get('X-VZ-Grant') || url.searchParams.get('grant');
      const hasValidPinGrant = verifyRecordingAccessGrant(env, recId, rawGrant);

      const decision = evaluateSharedRecordingAccess(
        {
          ownerSub: row.owner_sub,
          visibility: row.visibility,
          hasPin: Boolean(row.pin_hash),
          expiresAt: expIso,
        },
        verifiedUser?.sub,
        { hasValidPinGrant }
      );

      if (!decision.allowed) {
        return Response.json(
          { error: decision.reason || 'Akses rekaman ditolak.' },
          { status: decision.httpStatus, headers: noIndexHeaders }
        );
      }

      const rangeReq = mode === 'stream' ? parseHttpRangeHeader(request.headers.get('Range')) : null;
      const obj = await env.RTC_MEDIA.get(
        row.r2_object_key,
        rangeReq ? { range: rangeReq } : undefined
      );
      if (!obj) {
        return Response.json(
          { notFound: true, error: 'Berkas rekaman tidak ditemukan di penyimpanan R2 (404).' },
          { status: 404, headers: noIndexHeaders }
        );
      }

      const ext = (row.mime_type || '').includes('mp4') ? 'mp4' : 'webm';
      const safeFileName = `${normalizeWorkerSlug(row.room_slug) || 'rapat'}-${recId}.${ext}`;
      const headers = new Headers(noIndexHeaders);
      headers.set('Content-Type', row.mime_type || obj.httpMetadata?.contentType || 'video/webm');
      headers.set('Accept-Ranges', 'bytes');
      if (mode === 'download') {
        headers.set('Content-Disposition', `attachment; filename="${safeFileName}"`);
      }

      if (rangeReq && obj.range) {
        const start = obj.range.offset;
        const length = obj.range.length;
        const end = start + length - 1;
        headers.set('Content-Range', `bytes ${start}-${end}/${obj.size}`);
        headers.set('Content-Length', String(length));
        return new Response(obj.body, { status: 206, headers });
      }

      headers.set('Content-Length', String(obj.size));
      return new Response(obj.body, { status: 200, headers });
    }

    // 12f. Owner Update Recording Visibility/PIN (`PATCH /api/room/recordings/:id`) & Delete (`DELETE /api/room/recordings/:id`)
    const roomRecIdMatch = url.pathname.match(/^\/api\/room\/recordings\/([a-zA-Z0-9_-]{3,80})$/);
    if (roomRecIdMatch && request.method === 'PATCH') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk mengubah pengaturan rekaman.' }, { status: 401 });
      }
      if (!env.DB_ROOM) return Response.json({ error: 'Database belum terhubung.' }, { status: 503 });
      await ensureRoomRecordingsColumns(env.DB_ROOM);
      const recId = roomRecIdMatch[1];
      const row = await env.DB_ROOM.prepare(`SELECT * FROM room_recordings WHERE recording_id = ? LIMIT 1`)
        .bind(recId)
        .first<WorkerRoomRecordingRow>();
      if (!row) return Response.json({ error: 'Rekaman tidak ditemukan (404).' }, { status: 404 });
      if (!matchesUserIdentity({ owner_sub: row.owner_sub }, user)) {
        return Response.json({ error: 'Anda tidak memiliki izin mengubah rekaman ini.' }, { status: 403 });
      }
      const expIso = row.expires_at || computeRoomRecordingExpiry(row.created_at);
      if (isRecordingExpired(expIso)) {
        if (env.RTC_MEDIA && row.r2_object_key) {
          try {
            await env.RTC_MEDIA.delete(row.r2_object_key);
          } catch {
            // ignore
          }
        }
        await env.DB_ROOM.prepare(`DELETE FROM room_recordings WHERE recording_id = ?`).bind(recId).run();
        return Response.json({ error: 'Rekaman telah melewati masa simpan 7 hari (404).' }, { status: 404 });
      }

      const body = (await request.json().catch(() => ({}))) as {
        visibility?: 'private' | 'unlisted';
        pin?: string | null;
        clearPin?: boolean;
      };
      const nextVis: 'private' | 'unlisted' =
        body.visibility === 'unlisted' || body.visibility === 'private'
          ? body.visibility
          : row.visibility === 'unlisted'
            ? 'unlisted'
            : 'private';
      let nextPinHash = row.pin_hash ?? null;
      if (nextVis === 'private' || body.clearPin) {
        nextPinHash = null;
      } else if (typeof body.pin === 'string' && body.pin.trim()) {
        const trimmedPin = body.pin.trim();
        if (trimmedPin.length < 4 || trimmedPin.length > 16) {
          return Response.json({ error: 'Kode PIN rekaman harus 4 hingga 16 karakter.' }, { status: 400 });
        }
        nextPinHash = hashPinScrypt(trimmedPin);
      }

      await env.DB_ROOM.prepare(
        `UPDATE room_recordings SET visibility = ?, pin_hash = ? WHERE recording_id = ?`
      )
        .bind(nextVis, nextPinHash, recId)
        .run();

      const updated: WorkerRoomRecordingRow = {
        ...row,
        visibility: nextVis,
        pin_hash: nextPinHash,
      };
      return Response.json({ recording: mapDbRowToRoomRecording(updated) });
    }

    if (roomRecIdMatch && request.method === 'DELETE') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk menghapus rekaman rapat.' }, { status: 401 });
      }
      if (!env.DB_ROOM) return Response.json({ error: 'Database belum terhubung.' }, { status: 503 });
      const recId = roomRecIdMatch[1];
      const row = await env.DB_ROOM.prepare(`SELECT * FROM room_recordings WHERE recording_id = ? LIMIT 1`)
        .bind(recId)
        .first<WorkerRoomRecordingRow>();
      if (!row) return Response.json({ error: 'Rekaman tidak ditemukan.' }, { status: 404 });
      if (!matchesUserIdentity({ owner_sub: row.owner_sub }, user)) {
        return Response.json({ error: 'Anda tidak memiliki izin menghapus rekaman ini.' }, { status: 403 });
      }
      if (env.RTC_MEDIA && row.r2_object_key) {
        try {
          await env.RTC_MEDIA.delete(row.r2_object_key);
        } catch {
          // ignore
        }
      }
      await env.DB_ROOM.prepare(`DELETE FROM room_recordings WHERE recording_id = ?`).bind(recId).run();
      await syncMasterUserAndAudit(env, user, 'room', 'recording.delete', recId, { roomSlug: row.room_slug });
      return Response.json({ deleted: true, id: recId });
    }

    // 13. VZ Cast Public RSS 2.0 Feed (Global or Per-Channel `?channel=<slug>` with RTC_CACHE_KV Edge Cache)
    if (url.pathname === '/api/cast/rss.xml' && request.method === 'GET' && env.DB_CAST) {
      const rawChannelParam = (url.searchParams.get('channel') || '').trim();
      const requestedHandle = rawChannelParam ? sanitizeChannelHandle(rawChannelParam) : null;
      const rssCacheKey = requestedHandle ? `${KV_CAST_RSS_KEY}:ch:${requestedHandle}` : KV_CAST_RSS_KEY;

      if (env.RTC_CACHE_KV) {
        try {
          const cachedXml = (await env.RTC_CACHE_KV.get(rssCacheKey, 'text')) as string | null;
          if (cachedXml) {
            return new Response(cachedXml, {
              headers: {
                'Content-Type': 'application/rss+xml; charset=utf-8',
                'Cache-Control': 'public, max-age=120',
                'X-Cache': 'HIT',
              },
            });
          }
        } catch {
          // Fall through to DB_CAST query
        }
      }

      await Promise.all([
        ensureLinkTableColumns(env.DB_CAST, 'cast_links'),
        ensureCastChannelsSchema(env.DB_CAST),
      ]);
      const r2Base = resolveR2BaseUrl(env);
      const { results: epRows } = await env.DB_CAST.prepare(
        `SELECT e.*
         FROM cast_episodes e
         LEFT JOIN cast_links l ON l.slug = e.slug
         WHERE e.visibility = 'public'
           AND (l.id IS NULL OR (l.visibility = 'public' AND l.is_active = 1 AND l.is_revoked = 0))
         ORDER BY e.published_at DESC
         LIMIT 100`
      ).all<WorkerCastEpisodeRow>();

      const mappedEpisodes = (epRows || []).map((row, idx) => mapDbRowToCastEpisode(row, r2Base, idx));
      let selectedChannel:
        | { slug: string; name: string; creatorAlias?: string; description?: string; category?: string }
        | null = null;
      let scopedEpisodes = mappedEpisodes;

      if (requestedHandle) {
        const { results: chRows } = await env.DB_CAST.prepare(
          `SELECT * FROM cast_channels WHERE visibility = 'public' OR slug = ? LIMIT 100`
        )
          .bind(requestedHandle)
          .all<WorkerCastChannelRow>();
        const catalog = deriveCastChannelCatalog(
          (chRows || []).map(mapDbRowToCastChannel),
          mappedEpisodes,
          []
        );
        const found = catalog.find((c) => c.slug === requestedHandle || c.id === rawChannelParam);
        if (found) {
          selectedChannel = {
            slug: found.slug,
            name: found.name,
            creatorAlias: found.creatorAlias,
            description: found.description,
            category: found.category,
          };
          scopedEpisodes = filterEpisodesByChannel(found, mappedEpisodes);
        } else {
          selectedChannel = {
            slug: requestedHandle,
            name: `@${requestedHandle}`,
            creatorAlias: `@${requestedHandle}`,
            description: `Umpan RSS channel @${requestedHandle} di cast.vz.gay.`,
          };
          scopedEpisodes = [];
        }
      }

      const xml = buildCastRssXml({
        channel: selectedChannel,
        episodes: scopedEpisodes.map((ep) => ({
          id: ep.id,
          slug: ep.slug,
          title: ep.title,
          description: ep.description,
          hostName: ep.hostName,
          publishedAt: ep.publishedAt,
          durationSec: ep.durationSec,
          fileSizeBytes: Math.round((ep.fileSizeMb || 0) * 1024 * 1024),
          format: ep.format,
        })),
      });

      if (env.RTC_CACHE_KV) {
        try {
          await env.RTC_CACHE_KV.put(rssCacheKey, xml, {
            expirationTtl: KV_RSS_TTL_SEC,
          });
        } catch {
          // Non-fatal cache write error
        }
      }

      return new Response(xml, {
        headers: {
          'Content-Type': 'application/rss+xml; charset=utf-8',
          'Cache-Control': 'public, max-age=120',
          'X-Cache': 'MISS',
        },
      });
    }

    // 14. Cloudflare Realtime TURN Ephemeral ICE Credentials
    if (url.pathname === '/api/rtc/turn-credentials' && request.method === 'POST') {
      if (env.TURN_SERVICE_ID && env.TURN_SERVICE_TOKEN) {
        const cfRes = await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_SERVICE_ID)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.TURN_SERVICE_TOKEN}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl: 86400 }),
          }
        );
        if (cfRes.ok) {
          return new Response(cfRes.body, { headers: { 'Content-Type': 'application/json' } });
        }
      }
      return Response.json({
        iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }],
      });
    }

    // 15. Cloudflare Realtime Serverless SFU Proxy (room.vz.gay & cast.vz.gay Live Spaces)
    if (url.pathname.startsWith('/api/rtc/sfu/') && env.CALLS_APP_ID && env.CALLS_APP_SECRET) {
      const sfuPath = url.pathname.replace('/api/rtc/sfu', '');
      const upstream = `https://rtc.live.cloudflare.com/v1/apps/${encodeURIComponent(env.CALLS_APP_ID)}${sfuPath}`;
      return fetch(upstream, {
        method: request.method,
        headers: {
          Authorization: `Bearer ${env.CALLS_APP_SECRET}`,
          'Content-Type': 'application/json',
        },
        body: request.method === 'GET' ? undefined : await request.text(),
      });
    }

    // 16. Cloudflare R2 Media Streaming Proxy — Strictly Blocks Private Room Recordings & Private/Revoked Cast Audio
    if (url.pathname.startsWith('/r2/')) {
      const objectKey = url.pathname.replace(/^\/r2\//, '');
      if (!objectKey || objectKey.includes('..') || objectKey.startsWith('/')) {
        return new Response('Invalid media key', { status: 400 });
      }
      if (objectKey.startsWith('room/recordings/')) {
        return new Response('Rekaman rapat bersifat pribadi. Unduh melalui akun pemilik Anda.', { status: 403 });
      }
      if (objectKey.startsWith('cast/episodes/') && env.DB_CAST) {
        await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
        const epCheck = await env.DB_CAST.prepare(
          `SELECT e.visibility AS ep_vis, l.visibility AS link_vis, l.is_active, l.is_revoked
           FROM cast_episodes e
           LEFT JOIN cast_links l ON l.slug = e.slug
           WHERE e.r2_object_key = ?
           LIMIT 1`
        )
          .bind(objectKey)
          .first<{ ep_vis: LinkVisibility; link_vis?: LinkVisibility | null; is_active?: number | null; is_revoked?: number | null }>();
        const isPublic =
          epCheck &&
          epCheck.ep_vis === 'public' &&
          (!epCheck.link_vis || (epCheck.link_vis === 'public' && epCheck.is_active === 1 && epCheck.is_revoked !== 1));
        if (!isPublic) {
          return new Response('Media bersifat pribadi. Gunakan pemutar terverifikasi di cast.vz.gay.', { status: 403 });
        }
      }
      const obj = await env.RTC_MEDIA.get(objectKey);
      if (!obj) return new Response('Media not found', { status: 404 });
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
          'Cache-Control': 'public, max-age=3600',
        },
      });
    }

    // 17. Clean JSON 404 for Unknown /api/* Endpoints (Prevents SPA HTML Fallback on API Misses)
    // ============================================================================
    // 17b. VZ Talk ID Management (Max 5 Concurrent Active IDs / SSO, Tombstone, ?key=)
    // ============================================================================
    if ((url.pathname === '/api/talk/ids' || url.pathname === '/api/talk/ids/mine') && request.method === 'GET') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO untuk mengelola VZ Talk ID.' }, { status: 401 });
      }
      if (!env.DB_TALK) {
        return Response.json({ error: 'Database VZ Talk belum terhubung.' }, { status: 503 });
      }
      await ensureTalkIdsTable(env.DB_TALK);
      const talkSubCandidates = buildIdentityCandidates({ vzSub: user.sub, legacyAuth0Sub: user.legacyAuth0Sub }).subs;
      const talkPlaceholders = talkSubCandidates.map(() => '?').join(', ');
      const { results } = await env.DB_TALK.prepare(
        `SELECT * FROM talk_ids WHERE owner_sub IN (${talkPlaceholders}) ORDER BY created_at DESC`
      )
        .bind(...talkSubCandidates)
        .all<WorkerTalkIdRow>();
      const mapped = results.map(mapTalkIdRow);
      return Response.json({
        activeIds: mapped.filter((r) => r.status === 'active'),
        revokedIds: mapped.filter((r) => r.status === 'revoked'),
        limits: {
          maxActive: MAX_ACTIVE_TALK_IDS_PER_ACCOUNT,
          maxLifetime: MAX_LIFETIME_TALK_IDS_PER_ACCOUNT,
          bbPinCombinations: BB_PIN_COMBINATIONS,
          zangiCombinations: ZANGI_NUMBER_COMBINATIONS,
        },
      });
    }

    if (url.pathname === '/api/talk/ids' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Wajib login Auth0 SSO.' }, { status: 401 });
      }
      if (!env.DB_TALK) {
        return Response.json({ error: 'Database VZ Talk belum terhubung.' }, { status: 503 });
      }
      await ensureTalkIdsTable(env.DB_TALK);

      const body = (await request.json().catch(() => ({}))) as {
        style?: TalkIdStyle;
        label?: string;
        displayName?: string;
        requireKey?: boolean;
      };
      const style: TalkIdStyle = body.style === 'zangi_number' ? 'zangi_number' : 'bb_pin';
      const label = (typeof body.label === 'string' ? body.label.trim() : '').slice(0, 40) || 'Utama';
      const displayName =
        (typeof body.displayName === 'string' ? body.displayName.trim() : '').slice(0, 60) || user.name;
      const requireKey = Boolean(body.requireKey);

      const { results: existingRows } = await env.DB_TALK.prepare(
        `SELECT status FROM talk_ids WHERE owner_sub = ?`
      )
        .bind(user.sub)
        .all<{ status: 'active' | 'revoked' }>();
      const decision = evaluateTalkIdCreation(existingRows);
      if (!decision.allowed) {
        return Response.json({ error: decision.reason }, { status: 400 });
      }

      let code = '';
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const candidate = generateTalkIdCode(style);
        const conflict = await env.DB_TALK.prepare(
          `SELECT id FROM talk_ids WHERE normalized_code = ? LIMIT 1`
        )
          .bind(candidate)
          .first();
        if (!conflict) {
          code = candidate;
          break;
        }
      }
      if (!code) {
        return Response.json({ error: 'Gagal menghasilkan VZ Talk ID unik, silakan coba lagi.' }, { status: 503 });
      }

      const id = createId('tid');
      const createdAt = new Date().toISOString();
      const initialKeys = requireKey ? generatePersonalAccessKeys(1, [], label, 1) : [];

      await env.DB_TALK.prepare(
        `INSERT INTO talk_ids
          (id, talk_code, normalized_code, style, label, owner_sub, display_name, status, require_key, access_keys_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
      )
        .bind(
          id,
          code,
          code,
          style,
          label,
          user.sub,
          displayName,
          requireKey ? 1 : 0,
          JSON.stringify(initialKeys),
          createdAt
        )
        .run();

      const row = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(id).first<WorkerTalkIdRow>();
      return Response.json({ talkId: row ? mapTalkIdRow(row) : null }, { status: 201 });
    }

    const talkIdActionMatch = url.pathname.match(/^\/api\/talk\/ids\/([a-zA-Z0-9_-]{3,80})(?:\/(revoke|rotate|reuse|keys)(?:\/([a-zA-Z0-9_-]{4,80}))?)?$/);
    if (talkIdActionMatch && env.DB_TALK) {
      const targetId = talkIdActionMatch[1];
      const action = talkIdActionMatch[2] || '';
      const subKey = talkIdActionMatch[3] || '';
      if (targetId !== 'mine' && targetId !== 'resolve' && targetId !== 'verify') {
        const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
        if (!user) {
          return Response.json({ error: 'Wajib login Auth0 SSO.' }, { status: 401 });
        }
        await ensureTalkIdsTable(env.DB_TALK);
        const row = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ? LIMIT 1`)
          .bind(targetId)
          .first<WorkerTalkIdRow>();
        if (!row) {
          return Response.json({ error: 'VZ Talk ID tidak ditemukan.' }, { status: 404 });
        }
        if (!matchesUserIdentity({ owner_sub: row.owner_sub }, user)) {
          return Response.json(
            { error: 'VZ Talk ID ini milik akun lain dan terkunci oleh Tombstone pemilik aslinya.' },
            { status: 403 }
          );
        }

        if (!action && request.method === 'PATCH') {
          const body = (await request.json().catch(() => ({}))) as {
            label?: string;
            displayName?: string;
            requireKey?: boolean;
          };
          const nextLabel =
            typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 40) : row.label;
          const nextDisplay =
            typeof body.displayName === 'string' && body.displayName.trim()
              ? body.displayName.trim().slice(0, 60)
              : row.display_name;
          const nextRequireKey =
            typeof body.requireKey === 'boolean' ? (body.requireKey ? 1 : 0) : Number(row.require_key || 0);
          await env.DB_TALK.prepare(
            `UPDATE talk_ids SET label = ?, display_name = ?, require_key = ? WHERE id = ?`
          )
            .bind(nextLabel, nextDisplay, nextRequireKey, row.id)
            .run();
          const updated = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(row.id).first<WorkerTalkIdRow>();
          return Response.json({ talkId: updated ? mapTalkIdRow(updated) : null });
        }

        if (action === 'revoke' && request.method === 'POST') {
          const nowIso = new Date().toISOString();
          await env.DB_TALK.prepare(
            `UPDATE talk_ids SET status = 'revoked', revoked_at = ? WHERE id = ?`
          )
            .bind(nowIso, row.id)
            .run();
          const updated = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(row.id).first<WorkerTalkIdRow>();
          return Response.json({ talkId: updated ? mapTalkIdRow(updated) : null });
        }

        if (action === 'reuse' && request.method === 'POST') {
          const activeCountRow = await env.DB_TALK.prepare(
            `SELECT COUNT(*) AS cnt FROM talk_ids WHERE owner_sub = ? AND status = 'active'`
          )
            .bind(user.sub)
            .first<{ cnt: number }>();
          const decision = evaluateTalkIdReuse(
            { ownerSub: row.owner_sub, status: row.status },
            user.sub,
            Number(activeCountRow?.cnt || 0)
          );
          if (!decision.allowed) {
            return Response.json({ error: decision.reason }, { status: 400 });
          }
          await env.DB_TALK.prepare(
            `UPDATE talk_ids SET status = 'active', revoked_at = NULL WHERE id = ?`
          )
            .bind(row.id)
            .run();
          const updated = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(row.id).first<WorkerTalkIdRow>();
          return Response.json({ talkId: updated ? mapTalkIdRow(updated) : null });
        }

        if (action === 'rotate' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as { style?: TalkIdStyle };
          const nextStyle: TalkIdStyle =
            body.style === 'zangi_number' || body.style === 'bb_pin' ? body.style : row.style;
          const { results: allRows } = await env.DB_TALK.prepare(
            `SELECT status FROM talk_ids WHERE owner_sub = ?`
          )
            .bind(user.sub)
            .all<{ status: 'active' | 'revoked' }>();
          if (allRows.length >= MAX_LIFETIME_TALK_IDS_PER_ACCOUNT) {
            return Response.json(
              { error: 'Kuota riwayat tombstone akun tercapai. Gunakan tombol Aktifkan Kembali (Reuse).' },
              { status: 400 }
            );
          }

          let newCode = '';
          for (let attempt = 0; attempt < 10; attempt += 1) {
            const candidate = generateTalkIdCode(nextStyle);
            const conflict = await env.DB_TALK.prepare(
              `SELECT id FROM talk_ids WHERE normalized_code = ? LIMIT 1`
            )
              .bind(candidate)
              .first();
            if (!conflict) {
              newCode = candidate;
              break;
            }
          }
          if (!newCode) {
            return Response.json({ error: 'Gagal membuat VZ Talk ID baru.' }, { status: 503 });
          }
          const nowIso = new Date().toISOString();
          await env.DB_TALK.prepare(
            `UPDATE talk_ids SET status = 'revoked', revoked_at = ?, replaced_by_code = ? WHERE id = ?`
          )
            .bind(nowIso, newCode, row.id)
            .run();

          const newId = createId('tid');
          await env.DB_TALK.prepare(
            `INSERT INTO talk_ids
              (id, talk_code, normalized_code, style, label, owner_sub, display_name, status, require_key, access_keys_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`
          )
            .bind(
              newId,
              newCode,
              newCode,
              nextStyle,
              row.label,
              user.sub,
              row.display_name,
              Number(row.require_key || 0),
              row.access_keys_json || '[]',
              nowIso
            )
            .run();
          const created = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(newId).first<WorkerTalkIdRow>();
          return Response.json({ talkId: created ? mapTalkIdRow(created) : null, previousCode: row.talk_code });
        }

        if (action === 'keys' && request.method === 'POST') {
          const body = (await request.json().catch(() => ({}))) as {
            action?: 'generate' | 'revoke_key' | 'toggle_require';
            key?: string;
            count?: number;
            maxUses?: number;
            labelPrefix?: string;
            requireKey?: boolean;
          };
          const currentKeys = parseAccessKeysJson(row.access_keys_json);
          if (body.action === 'revoke_key' && typeof body.key === 'string') {
            const nextKeys = currentKeys.map((k) =>
              k.key === body.key ? { ...k, isRevoked: true } : k
            );
            await env.DB_TALK.prepare(`UPDATE talk_ids SET access_keys_json = ? WHERE id = ?`)
              .bind(JSON.stringify(nextKeys), row.id)
              .run();
            const updated = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(row.id).first<WorkerTalkIdRow>();
            return Response.json({ talkId: updated ? mapTalkIdRow(updated) : null });
          }
          if (body.action === 'toggle_require' && typeof body.requireKey === 'boolean') {
            await env.DB_TALK.prepare(`UPDATE talk_ids SET require_key = ? WHERE id = ?`)
              .bind(body.requireKey ? 1 : 0, row.id)
              .run();
            const updated = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(row.id).first<WorkerTalkIdRow>();
            return Response.json({ talkId: updated ? mapTalkIdRow(updated) : null });
          }
          const nextKeys = generatePersonalAccessKeys(
            Math.max(1, Math.min(20, Number(body.count) || 1)),
            currentKeys,
            typeof body.labelPrefix === 'string' ? body.labelPrefix : row.label,
            Math.max(1, Math.min(500, Number(body.maxUses) || 1))
          );
          const nextRequire = typeof body.requireKey === 'boolean' ? (body.requireKey ? 1 : 0) : 1;
          await env.DB_TALK.prepare(
            `UPDATE talk_ids SET access_keys_json = ?, require_key = ? WHERE id = ?`
          )
            .bind(JSON.stringify(nextKeys), nextRequire, row.id)
            .run();
          const updated = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(row.id).first<WorkerTalkIdRow>();
          return Response.json({ talkId: updated ? mapTalkIdRow(updated) : null }, { status: 201 });
        }

        if (action === 'keys' && subKey && request.method === 'DELETE') {
          const currentKeys = parseAccessKeysJson(row.access_keys_json).map((k) =>
            k.key === subKey ? { ...k, isRevoked: true } : k
          );
          await env.DB_TALK.prepare(`UPDATE talk_ids SET access_keys_json = ? WHERE id = ?`)
            .bind(JSON.stringify(currentKeys), row.id)
            .run();
          const updated = await env.DB_TALK.prepare(`SELECT * FROM talk_ids WHERE id = ?`).bind(row.id).first<WorkerTalkIdRow>();
          return Response.json({ talkId: updated ? mapTalkIdRow(updated) : null });
        }
      }
    }

    const talkIdResolveMatch = url.pathname.match(/^\/api\/talk\/ids\/(resolve|verify)\/([^/]+)$/);
    if (talkIdResolveMatch && env.DB_TALK) {
      const mode = talkIdResolveMatch[1];
      const rawCode = decodeURIComponent(talkIdResolveMatch[2] || '');
      const normalized = normalizeTalkIdCode(rawCode);
      if (!normalized) {
        return Response.json({ found: false, error: 'Format VZ Talk ID tidak valid.' }, { status: 404 });
      }
      await ensureTalkIdsTable(env.DB_TALK);
      const row = await env.DB_TALK.prepare(
        `SELECT * FROM talk_ids WHERE normalized_code = ? LIMIT 1`
      )
        .bind(normalized)
        .first<WorkerTalkIdRow>();

      if (!row || row.status === 'revoked') {
        return Response.json(
          {
            found: false,
            isRevoked: row?.status === 'revoked',
            error: 'VZ Talk ID tidak ditemukan atau telah dicabut pemiliknya.',
          },
          { status: 404 }
        );
      }

      if (mode === 'resolve' && request.method === 'GET') {
        // Strictly NEVER exposes owner_email or owner_sub
        return Response.json({
          found: true,
          talkCode: row.talk_code,
          style: row.style,
          label: row.label,
          displayName: row.display_name,
          requireKey: row.require_key === 1,
          isActive: row.status === 'active',
          callRoomSlug: buildTalkIdCallRoomSlug(row.normalized_code),
        });
      }

      if (mode === 'verify' && request.method === 'POST') {
        const caller = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
        if (!caller) {
          return Response.json(
            { allowed: false, error: 'Wajib login akun vz.gay (Auth0 SSO) untuk menghubungi VZ Talk ID.' },
            { status: 401 }
          );
        }
        const body = (await request.json().catch(() => ({}))) as { key?: string };
        const submittedKey = typeof body.key === 'string' ? body.key.trim() : '';
        const keys = parseAccessKeysJson(row.access_keys_json);
        const isOwner = caller.sub === row.owner_sub;

        if (!isOwner && (row.require_key === 1 || submittedKey)) {
          if (!submittedKey) {
            return Response.json(
              {
                allowed: false,
                requireKey: true,
                error: 'VZ Talk ID ini mewajibkan Kunci Undangan (?key=) sekali atau beberapa pakai.',
              },
              { status: 403 }
            );
          }
          const idx = keys.findIndex((k) => k.key === submittedKey);
          if (idx === -1 || keys[idx].isRevoked) {
            return Response.json(
              { allowed: false, error: 'Kunci undangan (?key=) tidak valid atau sudah dicabut.' },
              { status: 403 }
            );
          }
          if (keys[idx].usedCount >= keys[idx].maxUses) {
            return Response.json(
              { allowed: false, error: 'Kuota pemakaian kunci undangan (?key=) ini sudah habis.' },
              { status: 403 }
            );
          }
          keys[idx] = {
            ...keys[idx],
            usedCount: keys[idx].usedCount + 1,
            lastUsedAt: new Date().toISOString(),
          };
          await env.DB_TALK.prepare(`UPDATE talk_ids SET access_keys_json = ? WHERE id = ?`)
            .bind(JSON.stringify(keys), row.id)
            .run();
        }

        return Response.json({
          allowed: true,
          talkCode: row.talk_code,
          displayName: row.display_name,
          label: row.label,
          callRoomSlug: buildTalkIdCallRoomSlug(row.normalized_code),
          isOwner,
        });
      }
    }

    // ============================================================================
    // 17c. VZ Room Ephemeral Chat Media & VZ Desk File Upload / Download / Cleanup (R2)
    // ============================================================================
    const roomChatUploadMatch = url.pathname.match(/^\/api\/room\/([a-zA-Z0-9_-]{2,80})\/chat-files$/);
    if (roomChatUploadMatch) {
      const roomSlug = normalizeWorkerSlug(roomChatUploadMatch[1]);
      if (request.method === 'POST') {
        if (!env.RTC_MEDIA) {
          return Response.json({ error: 'Penyimpanan sementara R2 belum terhubung.' }, { status: 503 });
        }
        const ct = request.headers.get('content-type') || '';
        let fileBytes: ArrayBuffer | null = null;
        let fileName = 'berkas-sesi.bin';
        let declaredMime = 'application/octet-stream';
        let encrypted = false;
        let ivBase64 = '';
        let scope = 'everyone';
        let targetId = '';
        let uploadedBy = 'Peserta';
        let vzDeskShortcutUrl = '';

        if (ct.includes('multipart/form-data')) {
          const fd = await request.formData();
          const fileEntry = fd.get('file');
          if (fileEntry && typeof fileEntry !== 'string') {
            fileName = fileEntry.name || fileName;
            declaredMime = fileEntry.type || declaredMime;
            fileBytes = await fileEntry.arrayBuffer();
          }
          if (typeof fd.get('fileName') === 'string' && String(fd.get('fileName')).trim()) {
            fileName = String(fd.get('fileName'));
          }
          encrypted = fd.get('encrypted') === '1' || fd.get('encrypted') === 'true';
          ivBase64 = typeof fd.get('ivBase64') === 'string' ? String(fd.get('ivBase64')) : '';
          scope = typeof fd.get('scope') === 'string' ? String(fd.get('scope')) : 'everyone';
          targetId = typeof fd.get('targetId') === 'string' ? String(fd.get('targetId')) : '';
          uploadedBy = typeof fd.get('uploadedBy') === 'string' ? String(fd.get('uploadedBy')).slice(0, 60) : 'Peserta';
        } else {
          fileName = url.searchParams.get('fileName') || fileName;
          declaredMime = ct || declaredMime;
          fileBytes = await request.arrayBuffer();
        }

        if (!fileBytes) {
          return Response.json({ error: 'Berkas tidak ditemukan.' }, { status: 400 });
        }

        const validation = validateChatUploadFile(
          fileName,
          fileBytes.byteLength,
          declaredMime,
          MAX_EPHEMERAL_CHAT_FILE_BYTES
        );
        if (!validation.valid) {
          return Response.json({ error: validation.reason || 'Berkas tidak diizinkan.' }, { status: 400 });
        }

        if (!encrypted && validation.extension === '.vzdesk' && fileBytes.byteLength <= 64 * 1024) {
          const text = new TextDecoder().decode(fileBytes);
          vzDeskShortcutUrl = parseSafeVzDeskShortcutUrl(text) || '';
        }

        const fileId = createId('cf');
        const safeName = sanitizeDownloadFilename(validation.sanitizedName);
        const r2Key = `room/ephemeral/${roomSlug}/${fileId}-${safeName}`;
        await env.RTC_MEDIA.put(r2Key, fileBytes, {
          httpMetadata: {
            contentType: encrypted ? 'application/octet-stream' : validation.effectiveMimeType,
            contentDisposition: `attachment; filename="${safeName.replace(/"/g, '')}"`,
          },
        });

        // Register ephemeral object key with the room's Durable Object so it gets auto-purged when session ends
        if (env.ROOM_CONFERENCE) {
          try {
            const doId = env.ROOM_CONFERENCE.idFromName(roomSlug);
            await env.ROOM_CONFERENCE.get(doId).fetch(
              new Request('https://do.internal/internal/ephemeral-file', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ r2Key }),
              })
            );
          } catch {
            // Non-fatal
          }
        }

        const downloadUrl = `/api/room/${encodeURIComponent(roomSlug)}/chat-files/${encodeURIComponent(fileId)}?name=${encodeURIComponent(safeName)}`;
        return Response.json(
          {
            attachment: {
              id: fileId,
              fileName: safeName,
              extension: validation.extension,
              mimeType: validation.effectiveMimeType,
              sizeBytes: fileBytes.byteLength,
              downloadUrl,
              isImage: validation.isImage,
              isMedia: validation.isMedia,
              vzDeskAppName: validation.vzDeskApp?.appName,
              vzDeskSubdomain: validation.vzDeskApp?.subdomain,
              vzDeskCategory: validation.vzDeskApp?.category,
              vzDeskShortcutUrl: vzDeskShortcutUrl || undefined,
              encrypted,
              ivBase64: ivBase64 || undefined,
              uploadedBy,
              uploadedAt: new Date().toISOString(),
              scope: scope === 'admins' || scope === 'dm' ? scope : 'everyone',
              targetId: targetId || undefined,
            },
          },
          { status: 201 }
        );
      }

      if (request.method === 'DELETE') {
        if (env.ROOM_CONFERENCE) {
          try {
            const doId = env.ROOM_CONFERENCE.idFromName(roomSlug);
            await env.ROOM_CONFERENCE.get(doId).fetch(
              new Request('https://do.internal/internal/ephemeral-cleanup', { method: 'POST' })
            );
          } catch {
            // ignore
          }
        }
        return Response.json({ ok: true });
      }
    }

    const roomChatDownloadMatch = url.pathname.match(
      /^\/api\/room\/([a-zA-Z0-9_-]{2,80})\/chat-files\/([a-zA-Z0-9_-]{3,80})$/
    );
    if (roomChatDownloadMatch && request.method === 'GET') {
      if (!env.RTC_MEDIA) {
        return new Response('Berkas sesi tidak tersedia (404)', { status: 404 });
      }
      const roomSlug = normalizeWorkerSlug(roomChatDownloadMatch[1]);
      const fileId = roomChatDownloadMatch[2];
      const safeName = sanitizeDownloadFilename(url.searchParams.get('name') || 'berkas-sesi.bin');
      const r2Key = `room/ephemeral/${roomSlug}/${fileId}-${safeName}`;
      const obj = await env.RTC_MEDIA.get(r2Key);
      if (!obj) {
        return new Response('Berkas sementara tidak ditemukan atau sesi telah berakhir (404).', {
          status: 404,
          headers: { 'X-Robots-Tag': 'noindex, nofollow' },
        });
      }
      const headers = new Headers();
      headers.set('Content-Type', obj.httpMetadata?.contentType || 'application/octet-stream');
      headers.set('Content-Disposition', `attachment; filename="${safeName.replace(/"/g, '')}"`);
      headers.set('X-Content-Type-Options', 'nosniff');
      headers.set('X-Robots-Tag', 'noindex, nofollow');
      headers.set('Cache-Control', 'no-store');
      return new Response(obj.body, { status: 200, headers });
    }

    // ============================================================================
    // 17d. OBS Studio Integration APIs: WHIP Ingest (OBS 30+), Stream Key, Overlay
    // ============================================================================
    const loadOrCreateWorkerObsConfig = async (
      svc: ObsServiceScope,
      rawSlug: string
    ): Promise<ObsStageConfig> => {
      const slug = normalizeWorkerSlug(rawSlug);
      const kvKey = `obs:cfg:${svc}:${slug}`;
      const whipEndpointUrl = `${url.origin}/api/obs/whip/${svc}/${encodeURIComponent(slug)}`;
      if (env.RTC_CACHE_KV) {
        const raw = await env.RTC_CACHE_KV.get(kvKey, 'text');
        if (typeof raw === 'string' && raw) {
          try {
            const parsed = JSON.parse(raw) as ObsStageConfig;
            parsed.whipEndpointUrl = whipEndpointUrl;
            return parsed;
          } catch {
            // regenerate
          }
        }
      }
      const created: ObsStageConfig = {
        service: svc,
        slug,
        whipEndpointUrl,
        streamKey: generateObsStreamKey(),
        overlayToken: generateObsOverlayToken(),
        whipActive: false,
        whipSessionId: null,
        whipIngestLabel: 'Siaran Studio OBS (WHIP)',
        whipStartedAt: null,
        pinnedQaId: null,
        updatedAt: new Date().toISOString(),
      };
      if (env.RTC_CACHE_KV) {
        await env.RTC_CACHE_KV.put(kvKey, JSON.stringify(created), { expirationTtl: 60 * 60 * 24 * 7 });
      }
      return created;
    };

    const saveAndBroadcastWorkerObsConfig = async (cfg: ObsStageConfig): Promise<void> => {
      cfg.updatedAt = new Date().toISOString();
      if (env.RTC_CACHE_KV) {
        await env.RTC_CACHE_KV.put(`obs:cfg:${cfg.service}:${cfg.slug}`, JSON.stringify(cfg), {
          expirationTtl: 60 * 60 * 24 * 7,
        });
      }
      const binding = cfg.service === 'room' ? env.ROOM_CONFERENCE : env.CAST_STAGE;
      if (binding) {
        try {
          const stub = binding.get(binding.idFromName(cfg.slug));
          await stub.fetch(
            new Request('https://do.internal/internal/obs-state', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                whipActive: cfg.whipActive,
                whipSessionId: cfg.whipSessionId,
                whipIngestLabel: cfg.whipIngestLabel,
                whipStartedAt: cfg.whipStartedAt,
                pinnedQaId: cfg.pinnedQaId,
              }),
            })
          );
        } catch {
          // Non-fatal
        }
      }
    };

    const obsConfigMatch = url.pathname.match(
      /^\/api\/obs\/config\/(room|cast)\/([a-zA-Z0-9_-]{2,80})(?:\/(rotate|pin-qa))?$/
    );
    if (obsConfigMatch) {
      const svc = obsConfigMatch[1] as ObsServiceScope;
      const slug = obsConfigMatch[2];
      const subAction = obsConfigMatch[3] || '';
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Wajib login Auth0 SSO sebagai Host atau Collaborator untuk mengelola OBS Studio.' },
          { status: 401 }
        );
      }
      const cfg = await loadOrCreateWorkerObsConfig(svc, slug);
      if (!subAction && request.method === 'GET') {
        return Response.json({ config: cfg });
      }
      if (subAction === 'rotate' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          target?: 'stream_key' | 'overlay_token' | 'both';
        };
        const target = body.target || 'stream_key';
        if (target === 'stream_key' || target === 'both') {
          cfg.streamKey = generateObsStreamKey();
          cfg.whipActive = false;
          cfg.whipSessionId = null;
          cfg.whipStartedAt = null;
        }
        if (target === 'overlay_token' || target === 'both') {
          cfg.overlayToken = generateObsOverlayToken();
        }
        await saveAndBroadcastWorkerObsConfig(cfg);
        return Response.json({ config: cfg });
      }
      if (subAction === 'pin-qa' && request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as { qaId?: string | null };
        cfg.pinnedQaId = typeof body.qaId === 'string' && body.qaId.trim() ? body.qaId.trim() : null;
        await saveAndBroadcastWorkerObsConfig(cfg);
        return Response.json({ config: cfg });
      }
    }

    const obsWhipMatch = url.pathname.match(
      /^\/api\/obs\/whip\/(room|cast)\/([a-zA-Z0-9_-]{2,80})(?:\/([a-zA-Z0-9_-]{3,80}))?$/
    );
    if (obsWhipMatch) {
      const corsHeaders = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Expose-Headers': 'Location, ETag, Link',
      };
      if (request.method === 'OPTIONS') {
        return new Response(null, { status: 204, headers: corsHeaders });
      }
      const svc = obsWhipMatch[1] as ObsServiceScope;
      const slug = obsWhipMatch[2];
      const cfg = await loadOrCreateWorkerObsConfig(svc, slug);

      if (request.method === 'POST') {
        if (!validateWhipBearerAuth(request.headers.get('authorization'), cfg.streamKey)) {
          return Response.json(
            { error: 'Stream Key WHIP tidak valid atau telah dicabut.' },
            { status: 401, headers: corsHeaders }
          );
        }
        const ct = (request.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const body = (await request.json().catch(() => ({}))) as { action?: string; label?: string };
          if (body.action === 'simulate_stop') {
            cfg.whipActive = false;
            cfg.whipSessionId = null;
            cfg.whipStartedAt = null;
            await saveAndBroadcastWorkerObsConfig(cfg);
            return Response.json({ ok: true, config: cfg }, { headers: corsHeaders });
          }
          const sid = createId('whip');
          cfg.whipActive = true;
          cfg.whipSessionId = sid;
          cfg.whipIngestLabel =
            typeof body.label === 'string' && body.label.trim()
              ? body.label.trim().slice(0, 60)
              : 'Siaran Studio OBS (WHIP)';
          cfg.whipStartedAt = new Date().toISOString();
          await saveAndBroadcastWorkerObsConfig(cfg);
          return Response.json({ ok: true, sessionId: sid, config: cfg }, { status: 201, headers: corsHeaders });
        }

        const offerSdp = await request.text();
        if (!offerSdp.includes('v=0')) {
          return new Response('SDP Offer WHIP tidak valid.', { status: 400, headers: corsHeaders });
        }
        const sid = createId('whip');
        cfg.whipActive = true;
        cfg.whipSessionId = sid;
        cfg.whipStartedAt = new Date().toISOString();
        await saveAndBroadcastWorkerObsConfig(cfg);
        const answerSdp = buildWhipSdpAnswer(offerSdp, sid);
        return new Response(answerSdp, {
          status: 201,
          headers: {
            ...corsHeaders,
            'Content-Type': 'application/sdp',
            Location: `/api/obs/whip/${svc}/${encodeURIComponent(cfg.slug)}/${encodeURIComponent(sid)}`,
            ETag: `"${sid}"`,
          },
        });
      }

      if (request.method === 'DELETE') {
        const bearerOk = validateWhipBearerAuth(request.headers.get('authorization'), cfg.streamKey);
        const user = bearerOk ? null : await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
        if (!bearerOk && !user) {
          return Response.json(
            { error: 'Autentikasi WHIP atau Host diperlukan.' },
            { status: 401, headers: corsHeaders }
          );
        }
        cfg.whipActive = false;
        cfg.whipSessionId = null;
        cfg.whipStartedAt = null;
        await saveAndBroadcastWorkerObsConfig(cfg);
        return Response.json({ ok: true, config: cfg }, { headers: corsHeaders });
      }
    }

    const obsSnapshotMatch = url.pathname.match(
      /^\/api\/obs\/overlay\/(room|cast)\/([a-zA-Z0-9_-]{2,80})\/snapshot$/
    );
    if (obsSnapshotMatch && request.method === 'GET') {
      const svc = obsSnapshotMatch[1] as ObsServiceScope;
      const slug = obsSnapshotMatch[2];
      const cfg = await loadOrCreateWorkerObsConfig(svc, slug);
      const token = (url.searchParams.get('token') || '').trim();
      if (!constantTimeTokenEqual(token, cfg.overlayToken)) {
        return Response.json(
          { error: 'Token OBS Browser Source tidak valid atau telah dirotasi oleh Host.' },
          { status: 401, headers: { 'X-Robots-Tag': 'noindex, nofollow' } }
        );
      }
      const binding = svc === 'room' ? env.ROOM_CONFERENCE : env.CAST_STAGE;
      let doSnap: Record<string, unknown> = { peers: [], polls: [], qaItems: [], publicChat: [] };
      if (binding) {
        try {
          const snapRes = await binding
            .get(binding.idFromName(cfg.slug))
            .fetch(new Request('https://do.internal/internal/obs-snapshot'));
          if (snapRes.ok) {
            doSnap = (await snapRes.json()) as Record<string, unknown>;
          }
        } catch {
          // fallback empty snapshot
        }
      }
      return Response.json(
        {
          service: svc,
          slug: cfg.slug,
          title: svc === 'cast' ? `VZ Cast Live · ${cfg.slug}` : `VZ Room · ${cfg.slug}`,
          ...doSnap,
          obsState: {
            whipActive: cfg.whipActive,
            whipSessionId: cfg.whipSessionId,
            whipIngestLabel: cfg.whipIngestLabel,
            whipStartedAt: cfg.whipStartedAt,
            pinnedQaId: cfg.pinnedQaId,
          },
        },
        { headers: { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } }
      );
    }

    // ============================================================================
    // 17e. Universal Web Embed (<iframe>) Config, Domain Allowlist & Per-Site Tokens
    // ============================================================================
    const loadOrCreateWorkerEmbedConfig = async (
      targetType: EmbedTargetType,
      rawSlug: string
    ): Promise<EmbedStageConfig> => {
      const slug = normalizeWorkerSlug(rawSlug);
      const kvKey = `embed:cfg:${targetType}:${slug}`;
      if (env.RTC_CACHE_KV) {
        const raw = await env.RTC_CACHE_KV.get(kvKey, 'text');
        if (typeof raw === 'string' && raw) {
          try {
            return JSON.parse(raw) as EmbedStageConfig;
          } catch {
            // fall through to default
          }
        }
      }
      return createDefaultEmbedConfig(targetType, slug);
    };

    const saveWorkerEmbedConfig = async (cfg: EmbedStageConfig): Promise<void> => {
      cfg.updatedAt = new Date().toISOString();
      if (env.RTC_CACHE_KV) {
        await env.RTC_CACHE_KV.put(`embed:cfg:${cfg.targetType}:${cfg.slug}`, JSON.stringify(cfg), {
          expirationTtl: 60 * 60 * 24 * 30,
        });
      }
    };

    const workerDevEmbedPolicy = parseDeveloperEmbedPolicy(
      env.EMBED_ALLOWED_DOMAINS,
      env.EMBED_DISALLOWED_DOMAINS
    );
    const workerDevEmbedSummary = summarizeDeveloperEmbedPolicy(workerDevEmbedPolicy);

    const embedTokenDeleteMatch = url.pathname.match(
      /^\/api\/embed\/config\/(room|cast_live|cast_episode|recording)\/([a-zA-Z0-9_-]{2,80})\/tokens\/([a-zA-Z0-9_-]{3,80})$/
    );
    if (embedTokenDeleteMatch && request.method === 'DELETE') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Wajib login Auth0 SSO untuk mencabut Token Embed.' },
          { status: 401 }
        );
      }
      const targetType = embedTokenDeleteMatch[1] as EmbedTargetType;
      const cfg = await loadOrCreateWorkerEmbedConfig(targetType, embedTokenDeleteMatch[2]);
      const tok = cfg.tokens.find((t) => t.id === embedTokenDeleteMatch[3]);
      if (!tok) {
        return Response.json({ error: 'Token Embed tidak ditemukan.' }, { status: 404 });
      }
      tok.revokedAt = new Date().toISOString();
      await saveWorkerEmbedConfig(cfg);
      return Response.json({
        ok: true,
        config: cfg,
        cspHeader: buildFrameAncestorsCspHeader(cfg, workerDevEmbedPolicy),
        devPolicy: workerDevEmbedSummary,
      });
    }

    const embedTokensCreateMatch = url.pathname.match(
      /^\/api\/embed\/config\/(room|cast_live|cast_episode|recording)\/([a-zA-Z0-9_-]{2,80})\/tokens$/
    );
    if (embedTokensCreateMatch && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Wajib login Auth0 SSO untuk menerbitkan Token Embed situs.' },
          { status: 401 }
        );
      }
      const targetType = embedTokensCreateMatch[1] as EmbedTargetType;
      const cfg = await loadOrCreateWorkerEmbedConfig(targetType, embedTokensCreateMatch[2]);
      const body = (await request.json().catch(() => ({}))) as {
        label?: string;
        allowedDomain?: string;
        maxUses?: number | null;
      };
      const label = (typeof body.label === 'string' ? body.label.trim() : '').slice(0, 60) || 'Situs Eksternal';
      const rawDomain = typeof body.allowedDomain === 'string' ? body.allowedDomain.trim() : '';
      const normalizedDomain = rawDomain ? normalizeEmbedDomainPattern(rawDomain) : '';
      if (rawDomain && !normalizedDomain) {
        return Response.json(
          { error: 'Format domain terikat tidak valid. Contoh: portal.kampus.ac.id atau *.komunitas.id' },
          { status: 400 }
        );
      }
      let maxUses: number | null = null;
      if (body.maxUses !== null && body.maxUses !== undefined && String(body.maxUses).trim() !== '') {
        const parsed = Math.floor(Number(body.maxUses));
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100000) {
          return Response.json(
            { error: 'Kuota pemakaian token harus berupa angka 1 hingga 100.000 atau kosong (tak terbatas).' },
            { status: 400 }
          );
        }
        maxUses = parsed;
      }
      if (cfg.tokens.filter((t) => !t.revokedAt).length >= 50) {
        return Response.json(
          { error: 'Maksimal 50 token embed aktif per konten. Cabut token lama terlebih dahulu.' },
          { status: 400 }
        );
      }
      const tokenObj: EmbedSiteToken = {
        id: createId('embtok'),
        token: generateEmbedSiteToken(),
        label,
        allowedDomain: normalizedDomain || '',
        maxUses,
        usedCount: 0,
        createdAt: new Date().toISOString(),
        revokedAt: null,
        lastUsedAt: null,
      };
      cfg.tokens.unshift(tokenObj);
      await saveWorkerEmbedConfig(cfg);
      return Response.json(
        {
          token: tokenObj,
          config: cfg,
          cspHeader: buildFrameAncestorsCspHeader(cfg, workerDevEmbedPolicy),
          devPolicy: workerDevEmbedSummary,
        },
        { status: 201 }
      );
    }

    const embedConfigMatch = url.pathname.match(
      /^\/api\/embed\/config\/(room|cast_live|cast_episode|recording)\/([a-zA-Z0-9_-]{2,80})$/
    );
    if (embedConfigMatch) {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Wajib login Auth0 SSO untuk mengelola pengaturan sematan (embed).' },
          { status: 401 }
        );
      }
      const targetType = embedConfigMatch[1] as EmbedTargetType;
      const cfg = await loadOrCreateWorkerEmbedConfig(targetType, embedConfigMatch[2]);
      if (request.method === 'GET') {
        return Response.json({
          config: cfg,
          cspHeader: buildFrameAncestorsCspHeader(cfg, workerDevEmbedPolicy),
          devPolicy: workerDevEmbedSummary,
        });
      }
      if (request.method === 'POST') {
        const body = (await request.json().catch(() => ({}))) as {
          enabled?: boolean;
          domainPolicy?: string;
          allowedDomains?: string[] | string;
          requireEmbedKey?: boolean;
          allowGuestInteraction?: boolean;
          defaultShowChat?: boolean;
          defaultShowPolls?: boolean;
          defaultShowQa?: boolean;
        };
        if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
        if (body.domainPolicy !== undefined) cfg.domainPolicy = normalizeEmbedDomainPolicy(body.domainPolicy);
        if (Array.isArray(body.allowedDomains)) {
          cfg.allowedDomains = parseAllowedDomainsInput(body.allowedDomains.join('\n'));
        } else if (typeof body.allowedDomains === 'string') {
          cfg.allowedDomains = parseAllowedDomainsInput(body.allowedDomains);
        }
        if (typeof body.requireEmbedKey === 'boolean') cfg.requireEmbedKey = body.requireEmbedKey;
        if (typeof body.allowGuestInteraction === 'boolean') cfg.allowGuestInteraction = body.allowGuestInteraction;
        if (typeof body.defaultShowChat === 'boolean') cfg.defaultShowChat = body.defaultShowChat;
        if (typeof body.defaultShowPolls === 'boolean') cfg.defaultShowPolls = body.defaultShowPolls;
        if (typeof body.defaultShowQa === 'boolean') cfg.defaultShowQa = body.defaultShowQa;
        await saveWorkerEmbedConfig(cfg);
        return Response.json({
          config: cfg,
          cspHeader: buildFrameAncestorsCspHeader(cfg, workerDevEmbedPolicy),
          devPolicy: workerDevEmbedSummary,
        });
      }
    }

    const embedVerifyMatch = url.pathname.match(
      /^\/api\/embed\/verify\/(room|cast_live|cast_episode|recording)\/([a-zA-Z0-9_-]{2,80})$/
    );
    if (embedVerifyMatch && request.method === 'POST') {
      const targetType = embedVerifyMatch[1] as EmbedTargetType;
      const cleanSlug = normalizeWorkerSlug(embedVerifyMatch[2]);
      const cfg = await loadOrCreateWorkerEmbedConfig(targetType, cleanSlug);
      const body = (await request.json().catch(() => ({}))) as {
        embedKey?: string;
        refererOrigin?: string;
        pin?: string;
      };
      const refererOrigin =
        (typeof body.refererOrigin === 'string' && body.refererOrigin.trim()) ||
        request.headers.get('origin') ||
        request.headers.get('referer') ||
        null;
      const submittedKey = typeof body.embedKey === 'string' ? body.embedKey : '';
      const noIndexHeaders = { 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' };

      // Validate recording existence & PIN BEFORE consuming a 1x/Nx embed token quota
      let verifiedRecRow: WorkerRoomRecordingRow | null = null;
      let recordingGrantQuery = '';
      if (targetType === 'recording' && env.DB_ROOM) {
        const preEval = evaluateEmbedAccess({
          config: cfg,
          submittedKey,
          refererOrigin,
          selfHost: url.host,
          consumeUse: false,
          devPolicy: workerDevEmbedPolicy,
        });
        if (!preEval.allowed) {
          return Response.json(
            { allowed: false, error: preEval.reason || 'Akses penyematan ditolak.' },
            { status: preEval.statusCode, headers: noIndexHeaders }
          );
        }
        await ensureRoomRecordingsColumns(env.DB_ROOM);
        const recRow = await env.DB_ROOM.prepare(
          `SELECT * FROM room_recordings WHERE recording_id = ? LIMIT 1`
        )
          .bind(cleanSlug)
          .first<WorkerRoomRecordingRow>();
        if (!recRow || recRow.visibility === 'private') {
          return Response.json(
            { allowed: false, error: 'Rekaman VZ Room tidak ditemukan atau bersifat privat.' },
            { status: 404, headers: noIndexHeaders }
          );
        }
        const mappedCheck = mapDbRowToRoomRecording(recRow);
        if (isRecordingExpired(mappedCheck.expiresAt)) {
          return Response.json(
            { allowed: false, error: 'Rekaman telah melewati batas retensi 7 hari.' },
            { status: 404, headers: noIndexHeaders }
          );
        }
        if (recRow.pin_hash) {
          const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';
          if (!rawPin) {
            return Response.json(
              {
                allowed: false,
                pinRequired: true,
                title: mappedCheck.title,
                error: 'Rekaman ini dilindungi PIN oleh penyelenggara. Masukkan PIN untuk memutar.',
              },
              { status: 401, headers: noIndexHeaders }
            );
          }
          const clientIp = getClientIp(request);
          const rl = await checkPinRateLimit(env.RTC_CACHE_KV, clientIp, 'room', `rec-${recRow.recording_id}`);
          if (rl.blocked) {
            return Response.json(
              {
                allowed: false,
                pinRequired: true,
                title: mappedCheck.title,
                error: `Terlalu banyak percobaan PIN salah. Tunggu ${rl.retryAfterSec} detik.`,
              },
              { status: 429, headers: { ...noIndexHeaders, 'Retry-After': String(rl.retryAfterSec) } }
            );
          }
          if (!verifyPinScrypt(rawPin, recRow.pin_hash)) {
            await recordFailedPinAttempt(
              env.RTC_CACHE_KV,
              clientIp,
              'room',
              `rec-${recRow.recording_id}`,
              rl.currentCount,
              rl.resetAt
            );
            return Response.json(
              {
                allowed: false,
                pinRequired: true,
                title: mappedCheck.title,
                error: 'Kode PIN rekaman tidak sesuai. Periksa kembali PIN dari penyelenggara.',
              },
              { status: 403, headers: noIndexHeaders }
            );
          }
          await clearPinRateLimit(env.RTC_CACHE_KV, clientIp, 'room', `rec-${recRow.recording_id}`);
          const mediaGrant = issueRecordingAccessGrant(env, recRow.recording_id);
          recordingGrantQuery = `?grant=${encodeURIComponent(mediaGrant)}`;
        }
        verifiedRecRow = recRow;
      }

      const evalRes = evaluateEmbedAccess({
        config: cfg,
        submittedKey,
        refererOrigin,
        selfHost: url.host,
        consumeUse: true,
        devPolicy: workerDevEmbedPolicy,
      });

      if (!evalRes.allowed) {
        return Response.json(
          { allowed: false, error: evalRes.reason || 'Akses penyematan ditolak.' },
          { status: evalRes.statusCode, headers: noIndexHeaders }
        );
      }
      if (evalRes.matchedTokenId) {
        await saveWorkerEmbedConfig(cfg);
      }

      if (targetType === 'room' || targetType === 'cast_live') {
        const svc: ObsServiceScope = targetType === 'room' ? 'room' : 'cast';
        const obsCfg = await loadOrCreateWorkerObsConfig(svc, cleanSlug);
        const binding = svc === 'room' ? env.ROOM_CONFERENCE : env.CAST_STAGE;
        let doSnap: Record<string, unknown> = { peers: [], polls: [], qaItems: [], publicChat: [] };
        if (binding) {
          try {
            const snapRes = await binding
              .get(binding.idFromName(cleanSlug))
              .fetch(new Request('https://do.internal/internal/obs-snapshot'));
            if (snapRes.ok) {
              doSnap = (await snapRes.json()) as Record<string, unknown>;
            }
          } catch {
            // fallback
          }
        }
        return Response.json(
          {
            allowed: true,
            targetType,
            slug: cleanSlug,
            title: targetType === 'cast_live' ? `VZ Cast Live · ${cleanSlug}` : `VZ Room · ${cleanSlug}`,
            allowGuestInteraction: cfg.allowGuestInteraction,
            domainPolicy: cfg.domainPolicy,
            matchedTokenLabel: evalRes.matchedTokenLabel || null,
            remainingUses: evalRes.remainingUses ?? null,
            ...doSnap,
            obsState: {
              whipActive: obsCfg.whipActive,
              whipSessionId: obsCfg.whipSessionId,
              whipIngestLabel: obsCfg.whipIngestLabel,
              whipStartedAt: obsCfg.whipStartedAt,
              pinnedQaId: obsCfg.pinnedQaId,
            },
          },
          { headers: noIndexHeaders }
        );
      }

      if (targetType === 'cast_episode' && env.DB_CAST) {
        const epRow = await env.DB_CAST.prepare(
          `SELECT * FROM cast_episodes WHERE slug = ? OR episode_id = ? LIMIT 1`
        )
          .bind(cleanSlug, embedVerifyMatch[2])
          .first<WorkerCastEpisodeRow>();
        if (!epRow) {
          return Response.json(
            { allowed: false, error: 'Episode VZ Cast tidak ditemukan.' },
            { status: 404, headers: noIndexHeaders }
          );
        }
        const mapped = mapDbRowToCastEpisode(epRow, resolveR2BaseUrl(env), 0);
        return Response.json(
          {
            allowed: true,
            targetType,
            slug: mapped.slug,
            title: mapped.title,
            description: mapped.description,
            allowGuestInteraction: false,
            domainPolicy: cfg.domainPolicy,
            matchedTokenLabel: evalRes.matchedTokenLabel || null,
            remainingUses: evalRes.remainingUses ?? null,
            episode: mapped,
          },
          { headers: noIndexHeaders }
        );
      }

      if (targetType === 'recording' && verifiedRecRow) {
        const mapped = mapDbRowToRoomRecording(verifiedRecRow);
        return Response.json(
          {
            allowed: true,
            targetType,
            slug: mapped.id,
            title: mapped.title,
            description: `Rekaman sesi VZ Room oleh ${mapped.ownerName}`,
            allowGuestInteraction: false,
            domainPolicy: cfg.domainPolicy,
            matchedTokenLabel: evalRes.matchedTokenLabel || null,
            remainingUses: evalRes.remainingUses ?? null,
            recording: {
              ...mapped,
              hasPin: Boolean(verifiedRecRow.pin_hash),
              remainingLabel: formatRemainingRetention(mapped.expiresAt),
              mediaUrl: `/api/room/recordings/${encodeURIComponent(mapped.id)}/stream${recordingGrantQuery}`,
            },
          },
          { headers: noIndexHeaders }
        );
      }

      return Response.json(
        { allowed: false, error: 'Konten tidak ditemukan.' },
        { status: 404, headers: noIndexHeaders }
      );
    }

    // 17b. Fast Multi-Model AI Assistant (Cloudflare Workers AI + Gemini/Gemma Lite + RTC_AI_KV + Isolated DB_AI)
    if (url.pathname === '/api/rtc/ai/models' && request.method === 'GET') {
      return Response.json({
        defaultModelId: DEFAULT_RTC_AI_MODEL,
        cacheTtlSec: RTC_AI_CACHE_TTL_SEC,
        models: RTC_AI_MODELS,
        storage: {
          dbAiBound: Boolean(env.DB_AI),
          aiKvNamespace: env.RTC_AI_KV ? 'RTC_AI_KV' : env.RTC_CACHE_KV ? 'RTC_CACHE_KV' : 'none',
        },
        providers: {
          workersAiConfigured: Boolean(env.AI),
          geminiServerConfigured: Boolean(env.GEMINI_API_KEY),
        },
      });
    }

    // Isolated 5th D1 Database (vz_rtc_ai_db / DB_AI) — Multi-Conversation AI Threads CRUD & Guest-to-SSO Sync
    if (url.pathname === '/api/rtc/ai/threads' && request.method === 'GET') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Masuk akun SSO vz.gay untuk sinkronisasi riwayat AI lintas perangkat.', threads: [], dbBound: Boolean(env.DB_AI) },
          { status: 401 }
        );
      }
      const rawScope = url.searchParams.get('scope');
      const scope: RtcAiServiceScope | null =
        rawScope === 'room' || rawScope === 'cast_shownotes' || rawScope === 'recording' ? rawScope : null;
      const contextKey = url.searchParams.get('contextKey');
      const res = await listAiThreadsFromD1(env.DB_AI, user.sub, scope, contextKey);
      return Response.json({
        ok: res.ok,
        dbBound: res.dbBound,
        fallbackToLocal: Boolean(res.fallbackToLocal),
        threads: res.data || [],
      });
    }

    if (url.pathname === '/api/rtc/ai/threads' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Autentikasi SSO diperlukan.' }, { status: 401 });
      }
      const body = (await request.json().catch(() => ({}))) as { thread?: Partial<RtcAiChatThread> } & Partial<RtcAiChatThread>;
      const incoming = body.thread || body;
      const res = await upsertAiThreadInD1(env.DB_AI, user.sub, user.email, incoming);
      if (!res.ok && !res.fallbackToLocal) {
        return Response.json({ error: res.error || 'Gagal menyimpan utas AI.' }, { status: 400 });
      }
      return Response.json({
        ok: res.ok,
        dbBound: res.dbBound,
        fallbackToLocal: Boolean(res.fallbackToLocal),
        thread: res.data || null,
      });
    }

    if (url.pathname === '/api/rtc/ai/threads/sync' && request.method === 'POST') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Autentikasi SSO diperlukan untuk sinkronisasi.' }, { status: 401 });
      }
      const body = (await request.json().catch(() => ({}))) as { threads?: Partial<RtcAiChatThread>[] };
      const res = await syncGuestThreadsToD1(env.DB_AI, user.sub, user.email, body.threads || []);
      return Response.json({
        ok: res.ok,
        dbBound: res.dbBound,
        fallbackToLocal: Boolean(res.fallbackToLocal),
        syncedCount: res.data?.syncedCount || 0,
        threads: res.data?.threads || [],
      });
    }

    if (url.pathname === '/api/rtc/ai/threads' && request.method === 'DELETE') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Autentikasi SSO diperlukan.' }, { status: 401 });
      }
      const rawScope = url.searchParams.get('scope');
      const scope: RtcAiServiceScope | null =
        rawScope === 'room' || rawScope === 'cast_shownotes' || rawScope === 'recording' ? rawScope : null;
      const res = await clearAllAiThreadsInD1(env.DB_AI, user.sub, scope);
      return Response.json({
        ok: res.ok,
        dbBound: res.dbBound,
        fallbackToLocal: Boolean(res.fallbackToLocal),
        cleared: Boolean(res.data?.cleared),
      });
    }

    const aiThreadMatch = url.pathname.match(/^\/api\/rtc\/ai\/threads\/([a-zA-Z0-9_-]{3,64})$/);
    if (aiThreadMatch && request.method === 'PATCH') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Autentikasi SSO diperlukan.' }, { status: 401 });
      }
      const threadId = aiThreadMatch[1];
      const body = (await request.json().catch(() => ({}))) as { title?: string; pinned?: boolean };
      const res = await patchAiThreadMetaInD1(env.DB_AI, user.sub, threadId, {
        title: typeof body.title === 'string' ? body.title : undefined,
        pinned: typeof body.pinned === 'boolean' ? body.pinned : undefined,
      });
      if (!res.ok && !res.fallbackToLocal) {
        return Response.json({ error: res.error || 'Utas tidak ditemukan.' }, { status: 404 });
      }
      return Response.json({
        ok: res.ok,
        dbBound: res.dbBound,
        fallbackToLocal: Boolean(res.fallbackToLocal),
        thread: res.data || null,
      });
    }

    if (aiThreadMatch && request.method === 'DELETE') {
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json({ error: 'Autentikasi SSO diperlukan.' }, { status: 401 });
      }
      const threadId = aiThreadMatch[1];
      const res = await deleteAiThreadFromD1(env.DB_AI, user.sub, threadId);
      return Response.json({
        ok: res.ok,
        dbBound: res.dbBound,
        fallbackToLocal: Boolean(res.fallbackToLocal),
        deleted: Boolean(res.data?.deleted),
      });
    }

    if (url.pathname === '/api/rtc/ai' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as RtcAiRequestPayload;
      if (!isValidRtcAiTaskType(body.task)) {
        return Response.json({ error: 'Jenis tugas AI VZ RTC tidak valid.' }, { status: 400 });
      }
      if (body.model && !ALLOWED_RTC_AI_MODEL_IDS.has(String(body.model).trim())) {
        return Response.json(
          { error: 'Model AI tidak termasuk dalam daftar allowlist model cepat VZ RTC.' },
          { status: 400 }
        );
      }

      const requestedModel = resolveAllowedRtcAiModel(body.model);

      // Enrich directory_search from D1 when client didn't provide preloaded lists
      let dirChannels = body.context?.channels || [];
      let dirEpisodes = body.context?.episodes || [];
      let dirRooms = body.context?.publicRooms || [];
      if (body.task === 'directory_search') {
        if (dirChannels.length === 0 && env.DB_CAST) {
          try {
            await ensureCastChannelsSchema(env.DB_CAST);
            const chRows = await env.DB_CAST.prepare(
              `SELECT slug, name, creator_alias, category, description FROM cast_channels WHERE visibility = 'public' ORDER BY updated_at DESC LIMIT 12`
            ).all<Record<string, unknown>>();
            dirChannels = (chRows.results || []).map((r) => ({
              slug: String(r.slug || ''),
              name: String(r.name || ''),
              creatorAlias: String(r.creator_alias || r.name || ''),
              category: String(r.category || 'Umum'),
              description: String(r.description || ''),
            }));
          } catch {
            // non-fatal
          }
        }
        if (dirEpisodes.length === 0 && env.DB_CAST) {
          try {
            const epRows = await env.DB_CAST.prepare(
              `SELECT episode_id, slug, title, show_name, channel_slug, host_name, description, duration_sec FROM cast_episodes WHERE visibility = 'public' ORDER BY published_at DESC LIMIT 12`
            ).all<Record<string, unknown>>();
            dirEpisodes = (epRows.results || []).map((r) => ({
              id: String(r.episode_id || ''),
              slug: String(r.slug || ''),
              title: String(r.title || ''),
              showName: String(r.show_name || 'VZ Cast'),
              channelSlug: r.channel_slug ? String(r.channel_slug) : null,
              hostName: String(r.host_name || 'Host'),
              description: String(r.description || ''),
              durationSec: Number(r.duration_sec || 0),
            }));
          } catch {
            // non-fatal
          }
        }
        if (dirRooms.length === 0 && env.DB_ROOM) {
          try {
            const roomRows = await env.DB_ROOM.prepare(
              `SELECT slug, title, description FROM room_links WHERE visibility = 'public' AND is_active = 1 AND is_revoked = 0 ORDER BY created_at DESC LIMIT 8`
            ).all<Record<string, unknown>>();
            dirRooms = (roomRows.results || []).map((r) => ({
              slug: String(r.slug || ''),
              title: String(r.title || ''),
              description: String(r.description || ''),
            }));
          } catch {
            // non-fatal
          }
        }
      }

      const enrichedPayload: RtcAiRequestPayload = {
        ...body,
        context: {
          ...(body.context || {}),
          channels: dirChannels,
          episodes: dirEpisodes,
          publicRooms: dirRooms,
        },
      };

      const aiKv = env.RTC_AI_KV || env.RTC_CACHE_KV;
      const aiKvNamespace = env.RTC_AI_KV ? 'RTC_AI_KV' : env.RTC_CACHE_KV ? 'RTC_CACHE_KV' : 'none';
      const cacheKey = buildRtcAiCacheKey(enrichedPayload, requestedModel.id);
      if (!body.bypassCache && aiKv) {
        const cachedRaw = await aiKv.get(cacheKey, 'text');
        if (typeof cachedRaw === 'string' && cachedRaw) {
          try {
            const cachedObj = JSON.parse(cachedRaw) as Record<string, unknown>;
            return Response.json({ ...cachedObj, cached: true, cacheKey, cacheNamespace: aiKvNamespace });
          } catch {
            // ignore corrupted cache
          }
        }
      }

      const { systemInstruction, userPrompt } = buildRtcAiMessages(enrichedPayload);
      const startedAt = Date.now();
      let answerText = '';
      let actualModelId = requestedModel.id;
      let actualProvider = requestedModel.provider;
      let fallbackUsed = false;
      let fallbackNotice: string | null = null;

      const runWorkersAi = async (modelId: string): Promise<string> => {
        if (!env.AI) throw new Error('WORKERS_AI_BINDING_MISSING');
        const out = await env.AI.run(modelId, {
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
          max_tokens: 720,
        });
        const txt = (out?.response || out?.choices?.[0]?.message?.content || '').trim();
        if (!txt) throw new Error('Workers AI empty response');
        return txt;
      };

      const runGeminiRest = async (modelId: string): Promise<string> => {
        const apiKey = (env.GEMINI_API_KEY || '').trim();
        if (!apiKey) throw new Error('GEMINI_API_KEY_MISSING');
        const isGemma = modelId.startsWith('gemma-');
        const payloadBody = isGemma
          ? { contents: [{ role: 'user', parts: [{ text: `${systemInstruction}\n\n${userPrompt}` }] }] }
          : {
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
            };
        const gRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-goog-api-key': apiKey,
              'User-Agent': 'aistudio-build',
            },
            body: JSON.stringify(payloadBody),
          }
        );
        if (!gRes.ok) throw new Error(`Gemini HTTP ${gRes.status}`);
        const gJson = (await gRes.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const txt = (
          gJson.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || ''
        ).trim();
        if (!txt) throw new Error('Gemini empty response');
        return txt;
      };

      const GEMINI_FALLBACK_CHAIN = [
        'gemini-3.5-flash-lite',
        'gemini-3.1-flash-lite',
        'gemini-3.5-flash',
        'gemma-3-12b-it',
        'gemini-4-hydrogen',
      ];

      const runGeminiFallbackChain = async (excludeId?: string): Promise<{ text: string; modelId: string }> => {
        let lastErr: unknown = new Error('No Gemini fallback available');
        for (const candidate of GEMINI_FALLBACK_CHAIN) {
          if (candidate === excludeId) continue;
          try {
            const text = await runGeminiRest(candidate);
            return { text, modelId: candidate };
          } catch (err) {
            lastErr = err;
          }
        }
        throw lastErr;
      };

      try {
        if (requestedModel.provider === 'workers-ai') {
          try {
            answerText = await runWorkersAi(requestedModel.id);
          } catch {
            const fb = await runGeminiFallbackChain();
            answerText = fb.text;
            actualModelId = fb.modelId;
            actualProvider = 'gemini-server';
            fallbackUsed = true;
            fallbackNotice = `Workers AI sedang sibuk; beralih otomatis ke ${fb.modelId}.`;
          }
        } else {
          try {
            answerText = await runGeminiRest(requestedModel.id);
          } catch {
            try {
              answerText = await runWorkersAi(DEFAULT_RTC_AI_MODEL);
              actualModelId = DEFAULT_RTC_AI_MODEL;
              actualProvider = 'workers-ai';
              fallbackUsed = true;
              fallbackNotice = `Beralih otomatis ke Cloudflare Workers AI (${DEFAULT_RTC_AI_MODEL}).`;
            } catch {
              const fb = await runGeminiFallbackChain(requestedModel.id);
              answerText = fb.text;
              actualModelId = fb.modelId;
              actualProvider = 'gemini-server';
              fallbackUsed = true;
              fallbackNotice = `Model ${requestedModel.id} sedang sibuk; beralih otomatis ke ${fb.modelId}.`;
            }
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal menghubungi layanan AI.';
        return Response.json(
          { error: `Layanan AI belum tersedia (${msg}).` },
          { status: 503 }
        );
      }

      const latencyMs = Math.max(1, Date.now() - startedAt);
      const pollDraft =
        enrichedPayload.task === 'room_poll_draft'
          ? parseRoomPollDraftFromAi(answerText, enrichedPayload.prompt)
          : undefined;
      const showNotes =
        enrichedPayload.task === 'cast_shownotes'
          ? parseCastShowNotesFromAi(answerText, enrichedPayload.context?.episodeTitle)
          : undefined;
      const recommendations =
        enrichedPayload.task === 'directory_search'
          ? matchDirectoryRecommendations(enrichedPayload.prompt || '', dirEpisodes, dirRooms, dirChannels)
          : undefined;

      const resultPayload: Record<string, unknown> = {
        ok: true,
        task: enrichedPayload.task,
        answer: showNotes ? showNotes.description : answerText,
        rawText: answerText,
        requestedModelId: requestedModel.id,
        modelId: actualModelId,
        provider: actualProvider,
        fallbackUsed,
        fallbackNotice,
        latencyMs,
        cached: false,
        cacheKey,
        cacheNamespace: aiKvNamespace,
        cacheTtlSec: RTC_AI_CACHE_TTL_SEC,
        pollDraft,
        showNotes,
        recommendations,
      };

      if (aiKv) {
        await aiKv.put(cacheKey, JSON.stringify(resultPayload), {
          expirationTtl: RTC_AI_CACHE_TTL_SEC,
        });
      }
      return Response.json(resultPayload);
    }

    // 17c. PWA-Exclusive VZ Green Virtual Meeting Eco-Telemetry & Open-Meteo Endpoint
    if (url.pathname === '/api/rtc/eco-telemetry' && request.method === 'GET') {
      const region = resolveGridRegionById(url.searchParams.get('region') || 'jamali');
      const participants = Math.max(1, Math.min(500, Number(url.searchParams.get('participants') || 6)));
      const durationMinutes = Math.max(5, Math.min(600, Number(url.searchParams.get('durationMinutes') || 45)));
      const avgCommuteKm = Math.max(1, Math.min(300, Number(url.searchParams.get('avgCommuteKm') || 14)));
      const rawTransport = url.searchParams.get('transport') || 'car';
      const transportMode: CommuteTransportMode =
        rawTransport === 'motorcycle' || rawTransport === 'bus' || rawTransport === 'train'
          ? rawTransport
          : 'car';
      const audioOnly = url.searchParams.get('audioOnly') === '1';

      const savings = estimateVirtualMeetingCarbonSavings({
        participants,
        durationMinutes,
        avgCommuteKm,
        gridIntensityGPerKwh: region.gCo2PerKwh,
        transportMode,
        audioOnly,
      });

      const envKvKey = `rtc_eco:v1:${region.id}`;
      let airWeather: Record<string, unknown> | null = null;
      let cachedEnv = false;
      if (env.RTC_CACHE_KV) {
        const cachedRaw = await env.RTC_CACHE_KV.get(envKvKey, 'text');
        if (typeof cachedRaw === 'string' && cachedRaw) {
          try {
            airWeather = JSON.parse(cachedRaw) as Record<string, unknown>;
            cachedEnv = true;
          } catch {
            // ignore
          }
        }
      }
      if (!airWeather) {
        try {
          const [wRes, aRes] = await Promise.all([
            fetch(
              `https://api.open-meteo.com/v1/forecast?latitude=${region.lat}&longitude=${region.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m`
            ),
            fetch(
              `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${region.lat}&longitude=${region.lon}&current=us_aqi,pm2_5,carbon_dioxide`
            ),
          ]);
          const wJson = wRes.ok ? ((await wRes.json()) as { current?: Record<string, number> }) : {};
          const aJson = aRes.ok ? ((await aRes.json()) as { current?: Record<string, number> }) : {};
          const usAqi = typeof aJson.current?.us_aqi === 'number' ? Math.round(aJson.current.us_aqi) : null;
          airWeather = {
            temperatureC:
              typeof wJson.current?.temperature_2m === 'number' ? Number(wJson.current.temperature_2m.toFixed(1)) : null,
            humidityPct:
              typeof wJson.current?.relative_humidity_2m === 'number'
                ? Math.round(wJson.current.relative_humidity_2m)
                : null,
            windKmh:
              typeof wJson.current?.wind_speed_10m === 'number' ? Number(wJson.current.wind_speed_10m.toFixed(1)) : null,
            usAqi,
            aqiStatus: classifyUsAqi(usAqi),
            pm25: typeof aJson.current?.pm2_5 === 'number' ? Number(aJson.current.pm2_5.toFixed(1)) : null,
            co2Ppm:
              typeof aJson.current?.carbon_dioxide === 'number' ? Math.round(aJson.current.carbon_dioxide) : null,
            source: 'Open-Meteo Real-Time (Gratis)',
          };
          if (env.RTC_CACHE_KV) {
            await env.RTC_CACHE_KV.put(envKvKey, JSON.stringify(airWeather), {
              expirationTtl: RTC_AI_CACHE_TTL_SEC,
            });
          }
        } catch {
          airWeather = {
            temperatureC: null,
            humidityPct: null,
            windKmh: null,
            usAqi: null,
            aqiStatus: classifyUsAqi(null),
            pm25: null,
            co2Ppm: null,
            source: 'Open-Meteo (Offline Fallback)',
          };
        }
      }

      return Response.json({
        ok: true,
        region,
        regions: INDONESIAN_GRID_REGIONS,
        virtualMeetingSavings: savings,
        environment: airWeather,
        cached: cachedEnv,
        updatedAt: new Date().toISOString(),
      });
    }

    if (url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'Endpoint API tidak ditemukan.' }, { status: 404 });
    }

    // 18. Serve React SPA Assets with SSR Per-Subdomain SEO Head (Strictly Never Leaks Private/Revoked Metadata)
    const assetRes = await env.ASSETS.fetch(request);
    const contentType = assetRes.headers.get('content-type') || '';
    if (request.method === 'GET' && contentType.includes('text/html')) {
      try {
        const route = resolveAppRoute(url.hostname, url.pathname);
        let episodeForSeo = null;
        let activeVisibility: LinkVisibility | undefined;

        let ssrStatus = assetRes.status;
        if (route.recordingId) {
          activeVisibility = 'unlisted'; // Always enforces noindex, nofollow on /rec/:id
          if (env.DB_ROOM) {
            try {
              await ensureRoomRecordingsColumns(env.DB_ROOM);
              const recRow = await env.DB_ROOM.prepare(
                `SELECT recording_id, visibility, r2_object_key, created_at, expires_at
                 FROM room_recordings WHERE recording_id = ? LIMIT 1`
              )
                .bind(normalizeWorkerSlug(route.recordingId))
                .first<{
                  recording_id: string;
                  visibility: LinkVisibility;
                  r2_object_key: string;
                  created_at: string;
                  expires_at?: string | null;
                }>();
              if (!recRow || recRow.visibility === 'private') {
                ssrStatus = 404;
              } else {
                const expIso = recRow.expires_at || computeRoomRecordingExpiry(recRow.created_at);
                if (isRecordingExpired(expIso)) {
                  if (env.RTC_MEDIA && recRow.r2_object_key) {
                    try {
                      await env.RTC_MEDIA.delete(recRow.r2_object_key);
                    } catch {
                      // ignore
                    }
                  }
                  await env.DB_ROOM.prepare(`DELETE FROM room_recordings WHERE recording_id = ?`)
                    .bind(recRow.recording_id)
                    .run();
                  ssrStatus = 404;
                }
              }
            } catch {
              ssrStatus = 404;
            }
          }
        } else if (route.view === 'cast' && route.entityCode && env.DB_CAST) {
          try {
            await ensureLinkTableColumns(env.DB_CAST, 'cast_links');
            const cleanCode = normalizeWorkerSlug(route.entityCode);
            const epRow = await env.DB_CAST.prepare(
              `SELECT * FROM cast_episodes WHERE slug = ? OR episode_id = ? LIMIT 1`
            )
              .bind(cleanCode, route.entityCode)
              .first<WorkerCastEpisodeRow>();
            const linkRow = await env.DB_CAST.prepare(
              `SELECT visibility, is_active, is_revoked FROM cast_links WHERE slug = ? LIMIT 1`
            )
              .bind(epRow?.slug || cleanCode)
              .first<{ visibility?: LinkVisibility; is_active?: number; is_revoked?: number }>();

            const safeToExpose =
              epRow &&
              canExposeInPublicSsrMeta(epRow.visibility, linkRow
                ? {
                    visibility: linkRow.visibility,
                    isActive: linkRow.is_active === 1,
                    isRevoked: linkRow.is_revoked === 1,
                  }
                : null);

            if (safeToExpose && epRow) {
              episodeForSeo = mapDbRowToCastEpisode(epRow, resolveR2BaseUrl(env), 0);
              activeVisibility = 'public';
            } else {
              activeVisibility = linkRow?.is_revoked === 1 ? 'private' : linkRow?.visibility || epRow?.visibility || 'private';
            }
          } catch {
            activeVisibility = 'private';
          }
        } else if ((route.view === 'room' || route.view === 'talk') && route.entityCode) {
          const { db, table } = getServiceDb(env, route.view);
          if (db) {
            try {
              await ensureLinkTableColumns(db, table);
              const linkRow = await db
                .prepare(`SELECT visibility, is_revoked FROM ${table} WHERE slug = ? LIMIT 1`)
                .bind(normalizeWorkerSlug(route.entityCode))
                .first<{ visibility?: LinkVisibility; is_revoked?: number }>();
              if (linkRow) {
                activeVisibility = linkRow.is_revoked === 1 ? 'private' : linkRow.visibility;
              } else {
                activeVisibility = 'unlisted';
              }
            } catch {
              activeVisibility = 'unlisted';
            }
          }
        }

        const seo = computeRtcSeoMetadata({
          hostname: url.hostname,
          pathname: url.pathname,
          view: route.view,
          entityCode: route.entityCode,
          activeVisibility,
          episode: episodeForSeo,
        });
        const rawHtml = await assetRes.text();
        const injectedHtml = injectSsrSeoIntoHtml(rawHtml, seo);
        const headers = new Headers(assetRes.headers);
        headers.set('Content-Type', 'text/html; charset=utf-8');
        headers.set('X-Robots-Tag', route.recordingId || url.searchParams.get('embed') === '1' ? 'noindex, nofollow' : seo.robots);
        headers.set('Vary', 'Host');
        if (url.searchParams.get('embed') === '1') {
          const rawEmbedType = url.searchParams.get('type');
          const rawMode = (url.searchParams.get('mode') || '').toLowerCase();
          const resolvedEmbedType: EmbedTargetType = isValidEmbedTargetType(rawEmbedType)
            ? rawEmbedType
            : route.recordingId
              ? 'recording'
              : route.view === 'cast' || route.subdomainMode === 'cast'
                ? rawMode === 'live'
                  ? 'cast_live'
                  : 'cast_episode'
                : 'room';
          const rawEmbedSlug = url.searchParams.get('slug') || route.recordingId || route.entityCode || '';
          if (rawEmbedSlug.trim()) {
            const embedCfg = await loadOrCreateWorkerEmbedConfig(resolvedEmbedType, rawEmbedSlug);
            headers.set(
              'Content-Security-Policy',
              buildFrameAncestorsCspHeader(embedCfg, workerDevEmbedPolicy)
            );
          } else {
            headers.set(
              'Content-Security-Policy',
              buildFrameAncestorsCspHeader(
                { domainPolicy: 'any', allowedDomains: [], tokens: [] },
                workerDevEmbedPolicy
              )
            );
          }
          headers.delete('X-Frame-Options');
        }
        return new Response(injectedHtml, {
          status: ssrStatus,
          headers,
        });
      } catch {
        return assetRes;
      }
    }
    return assetRes;
  },
};
