/**
 * Cloudflare Worker Entry Point for VZ Talk, Room & Cast ("vzrtc" on Zone vz.gay)
 * Serves 3 independent subdomains (talk.vz.gay, room.vz.gay, cast.vz.gay) from 1 Worker Paid:
 * - 4 Dedicated D1 Databases (4 × 10 GB = 40 GB):
 *     DB_MASTER (vz_rtc_db)  -> Global config, Auth0 user profiles, shard registry, audit logs
 *     DB_TALK   (vz_talk_db) -> talk.vz.gay links & 1:1 sessions
 *     DB_ROOM   (vz_room_db) -> room.vz.gay links, sessions & recording metadata
 *     DB_CAST   (vz_cast_db) -> cast.vz.gay links, public/private episodes & live spaces
 * - 1 Unified APAC R2 Bucket:
 *     RTC_MEDIA (vz-rtc-media) -> Custom Domain https://rtc.vz.cdn.jajanserver.biz.id
 *       Prefixes: cast/episodes/*, cast/covers/*, room/recordings/*
 */

export { TalkSignalingDO, ConferenceRoomDO, CastStageDO } from './durable-objects';

interface DurableObjectNamespaceBinding {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(req: Request): Promise<Response> };
}

interface R2BucketBinding {
  get(key: string): Promise<{ body: ReadableStream; httpMetadata?: { contentType?: string } } | null>;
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
  domain: string
): Promise<{ sub: string; email: string; name: string } | null> {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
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
    };
    if (!data.sub) return null;
    return {
      sub: data.sub,
      email: (data.email || '').toLowerCase(),
      name: data.name || data.nickname || data.email || 'Pengguna vz.gay',
    };
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const auth0Domain = env.AUTH0_DOMAIN || 'accounts.vz.gay';

    // 1. WebSocket Signaling & Room State Upgrades -> Durable Objects
    const wsMatch = url.pathname.match(/^\/ws\/(talk|room|cast)\/([a-zA-Z0-9_-]{2,64})$/);
    if (wsMatch) {
      const [, service, channelId] = wsMatch;
      const binding =
        service === 'talk'
          ? env.TALK_SIGNALING
          : service === 'room'
            ? env.ROOM_CONFERENCE
            : env.CAST_STAGE;
      const stub = binding.get(binding.idFromName(channelId));
      return stub.fetch(request);
    }

    // 2. Runtime Public Config (reads global overrides from DB_MASTER if available)
    if (url.pathname === '/api/config') {
      let maintenanceMode = false;
      if (env.DB_MASTER) {
        try {
          const row = await env.DB_MASTER.prepare(
            `SELECT config_value FROM global_config WHERE config_key = 'maintenance_mode'`
          ).first<{ config_value: string }>();
          maintenanceMode = row?.config_value === 'true';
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

    // 3. Managed Links — Parallel Cross-Service Aggregation across DB_TALK, DB_ROOM, DB_CAST
    if (url.pathname === '/api/links/mine' && request.method === 'GET') {
      const user = await verifyAuth0Bearer(request, auth0Domain);
      if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });

      const queryServiceLinks = async (
        db: D1DatabaseBinding | undefined,
        service: 'talk' | 'room' | 'cast',
        table: string,
        hasPinCol: boolean,
        hasWaitingCol: boolean
      ) => {
        if (!db) return [] as Array<Record<string, unknown>>;
        const pinExpr = hasPinCol ? 'CASE WHEN pin_hash IS NOT NULL THEN 1 ELSE 0 END AS has_pin' : '0 AS has_pin';
        const waitExpr = hasWaitingCol ? 'waiting_room_enabled' : '0 AS waiting_room_enabled';
        const { results } = await db
          .prepare(
            `SELECT id, '${service}' AS service, slug, title, description, visibility, access_mode,
                    ${pinExpr}, ${waitExpr}, allowed_emails_json, owner_sub, owner_name, owner_email,
                    is_active, expires_at, created_at, visit_count
             FROM ${table}
             WHERE owner_sub = ? OR owner_email = ?
             ORDER BY created_at DESC`
          )
          .bind(user.sub, user.email)
          .all();
        return results;
      };

      const [talkRows, roomRows, castRows] = await Promise.all([
        queryServiceLinks(env.DB_TALK, 'talk', 'talk_links', false, false),
        queryServiceLinks(env.DB_ROOM, 'room', 'room_links', true, true),
        queryServiceLinks(env.DB_CAST, 'cast', 'cast_links', true, false),
      ]);

      const merged = [...talkRows, ...roomRows, ...castRows].sort((a, b) =>
        String(b.created_at || '').localeCompare(String(a.created_at || ''))
      );
      return Response.json({ links: merged });
    }

    // 4. Managed Links — Service-Scoped Resolver (Direct 1-DB Lookup)
    const resolveMatch = url.pathname.match(/^\/api\/links\/resolve\/(talk|room|cast)\/([a-zA-Z0-9_-]{2,64})$/);
    if (resolveMatch && request.method === 'GET') {
      const [, service, slug] = resolveMatch;
      const db = service === 'talk' ? env.DB_TALK : service === 'room' ? env.DB_ROOM : env.DB_CAST;
      const table = service === 'talk' ? 'talk_links' : service === 'room' ? 'room_links' : 'cast_links';
      if (db) {
        const row = await db.prepare(`SELECT * FROM ${table} WHERE slug = ? LIMIT 1`).bind(slug).first();
        if (row) {
          return Response.json({ found: true, service, row });
        }
      }
      return Response.json({ found: false, service, slug });
    }

    // 5. VZ Cast Public RSS 2.0 Feed (Queries DB_CAST public episodes -> R2 Custom Domain CDN)
    if (url.pathname === '/api/cast/rss.xml' && env.DB_CAST) {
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
      return new Response(xml, {
        headers: { 'Content-Type': 'application/rss+xml; charset=utf-8' },
      });
    }

    // 6. Cloudflare Realtime TURN Ephemeral ICE Credentials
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

    // 7. Cloudflare Realtime SFU Proxy (room.vz.gay & cast.vz.gay Live Spaces)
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

    // 8. Cloudflare R2 Media Streaming Proxy (Unified Bucket: vz-rtc-media)
    if (url.pathname.startsWith('/r2/')) {
      const objectKey = url.pathname.replace(/^\/r2\//, '');
      const obj = await env.RTC_MEDIA.get(objectKey);
      if (!obj) return new Response('Media not found', { status: 404 });
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'application/octet-stream',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    // 9. Serve React SPA Assets
    return env.ASSETS.fetch(request);
  },
};
