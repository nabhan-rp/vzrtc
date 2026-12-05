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

import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { Buffer } from 'node:buffer';
import type { LinkPublicDescriptor, LinkVisibility, ManagedLink, ServiceType } from '../src/types/rtc';
import {
  buildAdHocDescriptor,
  canOwnerReclaimTombstone,
  generateCaseSensitiveWorkerSlug,
  generatePersonalAccessKeys,
  mapDbRowToCastEpisode,
  mapDbRowToCastLiveSpace,
  mapDbRowToManagedLink,
  mapDbRowToSafeDescriptor,
  NEUTRAL_SLUG_CONFLICT_MESSAGE,
  NEUTRAL_SLUG_NOT_FOUND_MESSAGE,
  normalizeWorkerSlug,
  parseAccessKeysJson,
  parseAllowedEmailsInput,
  parseAllowedEmailsJson,
  resolveAccessMode,
  type WorkerCastEpisodeRow,
  type WorkerCastSpaceRow,
  type WorkerLinkDbRow,
} from '../src/utils/workerMappers';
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

export { TalkSignalingDO, ConferenceRoomDO, CastStageDO } from './durable-objects';

interface DurableObjectNamespaceBinding {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(req: Request): Promise<Response> };
}

interface R2BucketBinding {
  get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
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

export interface Env {
  ASSETS: AssetsBinding;
  DB_MASTER: D1DatabaseBinding;
  DB_TALK: D1DatabaseBinding;
  DB_ROOM: D1DatabaseBinding;
  DB_CAST: D1DatabaseBinding;
  RTC_LINKS_KV?: KVNamespaceBinding;
  RTC_CACHE_KV?: KVNamespaceBinding;
  TALK_SIGNALING: DurableObjectNamespaceBinding;
  ROOM_CONFERENCE: DurableObjectNamespaceBinding;
  CAST_STAGE: DurableObjectNamespaceBinding;
  RTC_MEDIA: R2BucketBinding;
  AUTH0_DOMAIN: string;
  AUTH0_CLIENT_ID: string;
  AUTH0_AUDIENCE: string;
  CALLS_APP_ID: string;
  CALLS_APP_SECRET: string;
  TURN_SERVICE_ID: string;
  TURN_SERVICE_TOKEN: string;
  RTC_R2_PUBLIC_URL: string;
  CAST_R2_PUBLIC_URL?: string;
}

interface VerifiedAuth0Profile {
  sub: string;
  email: string;
  name: string;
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
  for (const stmt of alterStatements) {
    try {
      await db.prepare(stmt).run();
    } catch {
      // Column already exists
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

async function verifyAuth0Bearer(
  request: Request,
  domain: string,
  cacheKv?: KVNamespaceBinding
): Promise<VerifiedAuth0Profile | null> {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token || token.length < 16) return null;

  let kvKey: string | null = null;
  if (cacheKv) {
    try {
      const tokenHash = await sha256Hex(token);
      kvKey = `rtc:auth0:${tokenHash}`;
      const cached = (await cacheKv.get(kvKey, 'json')) as VerifiedAuth0Profile | null;
      if (cached && cached.sub) {
        return cached;
      }
    } catch {
      // Fall through to live /userinfo check
    }
  }

  try {
    const res = await fetch(`https://${domain}/userinfo`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      sub?: string;
      email?: string;
      name?: string;
      nickname?: string;
      picture?: string;
    };
    if (!data.sub) return null;
    const profile: VerifiedAuth0Profile = {
      sub: data.sub,
      email: (data.email || '').toLowerCase(),
      name: data.name || data.nickname || data.email || 'Pengguna vz.gay',
      picture: typeof data.picture === 'string' ? data.picture : undefined,
    };

    if (cacheKv && kvKey) {
      try {
        await cacheKv.put(kvKey, JSON.stringify(profile), {
          expirationTtl: KV_AUTH0_TTL_SEC,
        });
      } catch {
        // Non-fatal cache write failure
      }
    }

    return profile;
  } catch {
    return null;
  }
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
    const auth0Domain = env.AUTH0_DOMAIN || 'accounts.vz.gay';

    // 1. WebSocket Signaling & Room State Upgrades -> Durable Objects (Rejects Tombstone Revoked Slugs with Neutral 404)
    const wsMatch = url.pathname.match(/^\/ws\/(talk|room|cast)\/([a-zA-Z0-9_-]{2,64})$/);
    if (wsMatch) {
      const [, serviceRaw, channelId] = wsMatch;
      const service = serviceRaw as ServiceType;
      const { db, table } = getServiceDb(env, service);
      if (db) {
        await ensureLinkTableColumns(db, table);
        const existingRow = await db
          .prepare(`SELECT is_revoked FROM ${table} WHERE slug = ? LIMIT 1`)
          .bind(normalizeWorkerSlug(channelId))
          .first<{ is_revoked?: number }>();
        if (existingRow && existingRow.is_revoked === 1) {
          return new Response(NEUTRAL_SLUG_NOT_FOUND_MESSAGE, { status: 404 });
        }
      }
      const binding =
        service === 'talk'
          ? env.TALK_SIGNALING
          : service === 'room'
            ? env.ROOM_CONFERENCE
            : env.CAST_STAGE;
      const stub = binding.get(binding.idFromName(channelId));
      return stub.fetch(request);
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
          const { results } = await env.DB_CAST.prepare(
            `SELECT slug, published_at FROM cast_episodes WHERE visibility = 'public' ORDER BY published_at DESC LIMIT 200`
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
          const { results } = await env.DB_CAST.prepare(
            `SELECT slug, title, show_name, host_name, description
             FROM cast_episodes
             WHERE visibility = 'public'
             ORDER BY published_at DESC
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
        domain: auth0Domain,
        clientId: env.AUTH0_CLIENT_ID || 'PqjsixbM2v5m1x9BWakveyXx8GuXj0Im',
        audience: env.AUTH0_AUDIENCE || '',
        talkDomain: 'talk.vz.gay',
        roomDomain: 'room.vz.gay',
        castDomain: 'cast.vz.gay',
        portalUrl: 'https://vz.gay/services',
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
      const user = await verifyAuth0Bearer(request, auth0Domain, env.RTC_CACHE_KV);
      if (!user) {
        return Response.json(
          { error: 'Silakan masuk dengan akun vz.gay (Auth0 SSO) untuk mengelola tautan.' },
          { status: 401 }
        );
      }

      const queryOwned = async (
        db: D1DatabaseBinding | undefined,
        service: ServiceType,
        table: string,
        revokedFlag: 0 | 1
      ) => {
        if (!db) return [] as ManagedLink[];
        await ensureLinkTableColumns(db, table);
        const orderCol = revokedFlag === 1 ? 'COALESCE(revoked_at, created_at)' : 'created_at';
        const { results } = await db
          .prepare(
            `SELECT * FROM ${table}
             WHERE owner_sub = ? AND is_revoked = ?
             ORDER BY ${orderCol} DESC`
          )
          .bind(user.sub, revokedFlag)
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
               require_key, access_keys_json, expires_at, visit_count, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, '[]', ?, 0, ?)`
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
      if (found.row.owner_sub !== user.sub && found.row.owner_email.toLowerCase() !== user.email) {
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
      if (found.row.owner_sub !== user.sub && found.row.owner_email.toLowerCase() !== user.email) {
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
      if (found.row.owner_sub !== user.sub && found.row.owner_email.toLowerCase() !== user.email) {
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
                 require_key = ?, is_active = ?, expires_at = ?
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
        syncMasterUserAndAudit(env, user, found.service, 'link.update', linkId, {
          previousSlug: oldSlug,
          slug: nextSlug,
          visibility: nextVisibility,
          accessMode: nextAccessMode,
          isActive: nextIsActive === 1,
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
          (verifiedUser.sub === row.owner_sub || verifiedUser.email === row.owner_email.toLowerCase())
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
              reason: 'Silakan masuk menggunakan akun vz.gay (Auth0 SSO) terlebih dahulu.',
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
        if (!isHost && !allowlist.includes(userEmail)) {
          return Response.json(
            {
              decision: {
                status: 'forbidden_allowlist',
                allowed: false,
                reason: 'Alamat email akun Anda tidak terdaftar pada daftar undangan ruang ini.',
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

      return Response.json({
        decision: { status: 'allowed', allowed: true, reason: 'Akses disetujui.' },
        descriptor,
        isHost,
      });
    }

    // 9. VZ Cast — Public Episodes Directory & Authenticated Episode Publishing (DB_CAST)
    if (url.pathname === '/api/cast/episodes' && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ episodes: [] });
      const r2Base = resolveR2BaseUrl(env);
      const { results } = await env.DB_CAST.prepare(
        `SELECT * FROM cast_episodes
         WHERE visibility = 'public'
         ORDER BY published_at DESC
         LIMIT 100`
      ).all<WorkerCastEpisodeRow>();
      return Response.json({
        episodes: results.map((row, idx) => mapDbRowToCastEpisode(row, r2Base, idx)),
      });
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
      await ensureLinkTableColumns(env.DB_CAST, 'cast_links');

      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        slug?: string;
        showName?: string;
        description?: string;
        category?: string;
        durationSec?: number;
        format?: string;
        fileSizeMb?: number;
        visibility?: LinkVisibility;
      };

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 160) : '';
      if (title.length < 3) {
        return Response.json({ error: 'Judul episode minimal 3 karakter.' }, { status: 400 });
      }

      const customSlug = typeof body.slug === 'string' ? body.slug.trim() : '';
      let slug = '';
      if (customSlug) {
        slug = normalizeWorkerSlug(customSlug);
        const existingEp = await env.DB_CAST.prepare(`SELECT episode_id FROM cast_episodes WHERE slug = ? LIMIT 1`)
          .bind(slug)
          .first();
        if (existingEp) {
          return Response.json({ error: `Slug "${slug}" sudah dipakai oleh episode lain.` }, { status: 409 });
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

      const showName =
        typeof body.showName === 'string' && body.showName.trim()
          ? body.showName.trim().slice(0, 100)
          : 'Studio VZ Cast';
      const description =
        typeof body.description === 'string' && body.description.trim()
          ? body.description.trim().slice(0, 500)
          : 'Episode audio yang diterbitkan melalui VZ Cast.';
      const category =
        typeof body.category === 'string' && body.category.trim()
          ? body.category.trim().slice(0, 60)
          : 'Produk & Desain';
      const durationSec = Number.isFinite(Number(body.durationSec))
        ? Math.max(60, Math.round(Number(body.durationSec)))
        : 1200;
      const fileSizeMb = Number.isFinite(Number(body.fileSizeMb)) ? Math.max(1, Number(body.fileSizeMb)) : 14.5;
      const fileSizeBytes = Math.round(fileSizeMb * 1024 * 1024);
      const r2ObjectKey = `cast/episodes/${slug}.${format.toLowerCase()}`;
      const episodeId = createId('ep');
      const publishedAt = new Date().toISOString();

      await env.DB_CAST.prepare(
        `INSERT INTO cast_episodes
          (episode_id, slug, show_name, title, host_name, owner_sub, description, category,
           visibility, r2_object_key, cover_object_key, audio_format, file_size_bytes,
           duration_sec, play_count, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, 1, ?)`
      )
        .bind(
          episodeId,
          slug,
          showName,
          title,
          user.name,
          user.sub,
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

      // Register companion entry in cast_links so owner can manage visibility/access/keys from Dashboard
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

      await Promise.all([
        visibility === 'public' ? purgeCastRssCache(env) : Promise.resolve(),
        purgeLinkDescriptorCache(env, 'cast', slug),
        syncMasterUserAndAudit(env, user, 'cast', 'episode.publish', episodeId, { slug, visibility, format }),
      ]);

      const inserted = await env.DB_CAST.prepare(`SELECT * FROM cast_episodes WHERE episode_id = ? LIMIT 1`)
        .bind(episodeId)
        .first<WorkerCastEpisodeRow>();
      return Response.json(
        { episode: inserted ? mapDbRowToCastEpisode(inserted, resolveR2BaseUrl(env), 0) : null },
        { status: 201 }
      );
    }

    // 10. VZ Cast — Increment Episode Play Count
    const epPlayMatch = url.pathname.match(/^\/api\/cast\/episodes\/([a-zA-Z0-9_-]{2,80})\/play$/);
    if (epPlayMatch && request.method === 'POST') {
      const epId = epPlayMatch[1];
      if (!env.DB_CAST) return Response.json({ error: 'Database VZ Cast belum terhubung.' }, { status: 503 });

      await env.DB_CAST.prepare(
        `UPDATE cast_episodes SET play_count = play_count + 1 WHERE episode_id = ? OR slug = ?`
      )
        .bind(epId, epId)
        .run();

      const row = await env.DB_CAST.prepare(
        `SELECT episode_id, play_count FROM cast_episodes WHERE episode_id = ? OR slug = ? LIMIT 1`
      )
        .bind(epId, epId)
        .first<{ episode_id: string; play_count: number }>();

      if (!row) return Response.json({ error: 'Episode tidak ditemukan.' }, { status: 404 });
      return Response.json({ id: row.episode_id, plays: row.play_count });
    }

    // 11. VZ Cast — Direct Episode Lookup by Slug or ID (Supports Unlisted Direct Links)
    const epSlugMatch = url.pathname.match(/^\/api\/cast\/episodes\/([a-zA-Z0-9_-]{2,80})$/);
    if (epSlugMatch && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ error: 'Episode tidak ditemukan.' }, { status: 404 });
      const rawKey = epSlugMatch[1];
      const normalized = normalizeWorkerSlug(rawKey);
      const row = await env.DB_CAST.prepare(
        `SELECT * FROM cast_episodes WHERE slug = ? OR episode_id = ? LIMIT 1`
      )
        .bind(normalized, rawKey)
        .first<WorkerCastEpisodeRow>();
      if (!row) return Response.json({ error: 'Episode tidak ditemukan.' }, { status: 404 });
      return Response.json({ episode: mapDbRowToCastEpisode(row, resolveR2BaseUrl(env), 0) });
    }

    // 12. VZ Cast — Public Live Spaces & Authenticated Live Broadcast Start (DB_CAST)
    if (url.pathname === '/api/cast/spaces' && request.method === 'GET') {
      if (!env.DB_CAST) return Response.json({ spaces: [] });
      const { results } = await env.DB_CAST.prepare(
        `SELECT * FROM cast_live_spaces
         WHERE visibility = 'public' AND status = 'live'
         ORDER BY started_at DESC
         LIMIT 50`
      ).all<WorkerCastSpaceRow>();
      return Response.json({ spaces: results.map(mapDbRowToCastLiveSpace) });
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

      const body = (await request.json().catch(() => ({}))) as {
        title?: string;
        slug?: string;
        topic?: string;
        isRecording?: boolean;
        visibility?: LinkVisibility;
      };

      const title = typeof body.title === 'string' ? body.title.trim().slice(0, 140) : '';
      if (title.length < 3) {
        return Response.json({ error: 'Judul ruang siaran minimal 3 karakter.' }, { status: 400 });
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
          `SELECT space_id FROM cast_live_spaces WHERE slug = ? LIMIT 1`
        )
          .bind(slug)
          .first();
        if (existingSpace) {
          return Response.json({ error: `Slug "${slug}" sudah dipakai oleh siaran live lain.` }, { status: 409 });
        }
      } else {
        slug = await generateUniqueCaseSensitiveSlug(env.DB_CAST, 'cast_live_spaces', 'space_id');
      }

      const spaceId = createId('space');
      const startedAt = new Date().toISOString();
      const isRecording = Boolean(body.isRecording);

      await env.DB_CAST.prepare(
        `INSERT INTO cast_live_spaces
          (space_id, slug, title, topic, host_name, owner_sub, visibility,
           is_recording_r2, status, started_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'live', ?)`
      )
        .bind(
          spaceId,
          slug,
          title,
          topic,
          user.name,
          user.sub,
          visibility,
          isRecording ? 1 : 0,
          startedAt
        )
        .run();

      await syncMasterUserAndAudit(env, user, 'cast', 'space.create', spaceId, {
        slug,
        visibility,
        isRecording,
      });

      const inserted = await env.DB_CAST.prepare(`SELECT * FROM cast_live_spaces WHERE space_id = ? LIMIT 1`)
        .bind(spaceId)
        .first<WorkerCastSpaceRow>();
      return Response.json(
        { space: inserted ? mapDbRowToCastLiveSpace(inserted) : null },
        { status: 201 }
      );
    }

    // 13. VZ Cast Public RSS 2.0 Feed (RTC_CACHE_KV Edge Cache -> DB_CAST Fallback -> R2 Custom Domain CDN)
    if (url.pathname === '/api/cast/rss.xml' && request.method === 'GET' && env.DB_CAST) {
      if (env.RTC_CACHE_KV) {
        try {
          const cachedXml = (await env.RTC_CACHE_KV.get(KV_CAST_RSS_KEY, 'text')) as string | null;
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

      const r2Base = resolveR2BaseUrl(env);
      const { results } = await env.DB_CAST.prepare(
        `SELECT episode_id, slug, title, description, host_name, duration_sec,
                file_size_bytes, audio_format, r2_object_key, published_at
         FROM cast_episodes
         WHERE visibility = 'public'
         ORDER BY published_at DESC
         LIMIT 100`
      ).all<{
        episode_id: string;
        slug: string;
        title: string;
        description: string;
        host_name: string;
        duration_sec: number;
        file_size_bytes: number;
        audio_format: string;
        r2_object_key: string;
        published_at: string;
      }>();

      const itemsXml = results
        .map((ep) => {
          const objectPath = ep.r2_object_key.replace(/^\/+/, '');
          const mime =
            ep.audio_format === 'OPUS'
              ? 'audio/ogg'
              : ep.audio_format === 'M4A'
                ? 'audio/mp4'
                : 'audio/mpeg';
          return `    <item>
      <title>${escapeXml(ep.title)}</title>
      <link>https://cast.vz.gay/e/${escapeXml(ep.slug)}</link>
      <guid isPermaLink="false">${escapeXml(ep.episode_id)}</guid>
      <pubDate>${new Date(ep.published_at).toUTCString()}</pubDate>
      <description>${escapeXml(ep.description)}</description>
      <itunes:author>${escapeXml(ep.host_name)}</itunes:author>
      <itunes:duration>${ep.duration_sec}</itunes:duration>
      <enclosure url="${escapeXml(`${r2Base}/${objectPath}`)}" length="${ep.file_size_bytes}" type="${mime}" />
    </item>`;
        })
        .join('\n');

      const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd">
  <channel>
    <title>VZ Cast — Direktori Podcast Ekosistem vz.gay</title>
    <link>https://cast.vz.gay</link>
    <language>id-ID</language>
    <description>Katalog publik episode audio dan arsip siaran interaktif dari cast.vz.gay.</description>
    <itunes:author>PT Galeri Langkah Bahagia Yuwana (galbay)</itunes:author>
${itemsXml}
  </channel>
</rss>`;

      if (env.RTC_CACHE_KV) {
        try {
          await env.RTC_CACHE_KV.put(KV_CAST_RSS_KEY, xml, {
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

    // 16. Cloudflare R2 Media Streaming Proxy (Unified Bucket: vz-rtc-media)
    if (url.pathname.startsWith('/r2/')) {
      const objectKey = url.pathname.replace(/^\/r2\//, '');
      if (!objectKey || objectKey.includes('..') || objectKey.startsWith('/')) {
        return new Response('Invalid media key', { status: 400 });
      }
      const obj = await env.RTC_MEDIA.get(objectKey);
      if (!obj) return new Response('Media not found', { status: 404 });
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    // 17. Clean JSON 404 for Unknown /api/* Endpoints (Prevents SPA HTML Fallback on API Misses)
    if (url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'Endpoint API tidak ditemukan.' }, { status: 404 });
    }

    // 18. Serve React SPA Assets with SSR Per-Subdomain SEO Head, Vector Icons, JSON-LD & X-Robots-Tag Guard
    const assetRes = await env.ASSETS.fetch(request);
    const contentType = assetRes.headers.get('content-type') || '';
    if (request.method === 'GET' && contentType.includes('text/html')) {
      try {
        const route = resolveAppRoute(url.hostname, url.pathname);
        let episodeForSeo = null;
        let activeVisibility: LinkVisibility | undefined;

        if (route.view === 'cast' && route.entityCode && env.DB_CAST) {
          try {
            const epRow = await env.DB_CAST.prepare(
              `SELECT * FROM cast_episodes WHERE slug = ? OR episode_id = ? LIMIT 1`
            )
              .bind(normalizeWorkerSlug(route.entityCode), route.entityCode)
              .first<WorkerCastEpisodeRow>();
            if (epRow) {
              episodeForSeo = mapDbRowToCastEpisode(epRow, resolveR2BaseUrl(env), 0);
              activeVisibility = episodeForSeo.visibility;
            }
          } catch {
            // ignore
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
        headers.set('X-Robots-Tag', seo.robots);
        headers.set('Vary', 'Host');
        return new Response(injectedHtml, {
          status: assetRes.status,
          headers,
        });
      } catch {
        return assetRes;
      }
    }
    return assetRes;
  },
};
