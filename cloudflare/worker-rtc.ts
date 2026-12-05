/**
 * Cloudflare Worker Entry Point for VZ Talk, Room & Cast (3-in-1 on Zone vz.gay)
 * Handles subdomain routing (talk.vz.gay, room.vz.gay, cast.vz.gay),
 * Auth0 token verification via accounts.vz.gay/userinfo, D1 Managed Links & Cast queries,
 * Cloudflare Realtime SFU/TURN proxying, R2 audio streaming, and Durable Objects WebSockets.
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
  DB: D1DatabaseBinding;
  TALK_SIGNALING: DurableObjectNamespaceBinding;
  ROOM_CONFERENCE: DurableObjectNamespaceBinding;
  CAST_STAGE: DurableObjectNamespaceBinding;
  CAST_MEDIA: R2BucketBinding;
  AUTH0_DOMAIN: string;
  AUTH0_CLIENT_ID: string;
  AUTH0_AUDIENCE: string;
  CALLS_APP_ID: string;
  CALLS_APP_SECRET: string;
  TURN_SERVICE_ID: string;
  TURN_SERVICE_TOKEN: string;
  CAST_R2_PUBLIC_URL: string;
}

async function verifyAuth0Bearer(request: Request, domain: string): Promise<{ sub: string; email: string; name: string } | null> {
  const header = request.headers.get('Authorization') || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  try {
    const res = await fetch(`https://${domain}/userinfo`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { sub?: string; email?: string; name?: string; nickname?: string };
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

    // 2. Runtime Public Config
    if (url.pathname === '/api/config') {
      return Response.json({
        domain: auth0Domain,
        clientId: env.AUTH0_CLIENT_ID || 'PqjsixbM2v5m1x9BWakveyXx8GuXj0Im',
        audience: env.AUTH0_AUDIENCE || '',
        talkDomain: 'talk.vz.gay',
        roomDomain: 'room.vz.gay',
        castDomain: 'cast.vz.gay',
        portalUrl: 'https://vz.gay/services',
      });
    }

    // 3. Managed Links D1 Listing (Owner-Scoped)
    if (url.pathname === '/api/links/mine' && request.method === 'GET' && env.DB) {
      const user = await verifyAuth0Bearer(request, auth0Domain);
      if (!user) return Response.json({ error: 'Unauthorized' }, { status: 401 });
      const { results } = await env.DB.prepare(
        `SELECT id, service, slug, title, description, visibility, access_mode,
                CASE WHEN pin_hash IS NOT NULL THEN 1 ELSE 0 END AS has_pin,
                waiting_room_enabled, allowed_emails_json, owner_sub, owner_name, owner_email,
                is_active, expires_at, created_at, visit_count
         FROM managed_links
         WHERE owner_sub = ? OR owner_email = ?
         ORDER BY created_at DESC`
      )
        .bind(user.sub, user.email)
        .all();
      return Response.json({ links: results });
    }

    // 4. Cloudflare Realtime TURN Ephemeral ICE Credentials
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

    // 5. Cloudflare Realtime SFU Proxy (room.vz.gay & cast.vz.gay Live Spaces)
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

    // 6. Cloudflare R2 Audio Streaming
    if (url.pathname.startsWith('/r2/')) {
      const objectKey = url.pathname.replace(/^\/r2\//, '');
      const obj = await env.CAST_MEDIA.get(objectKey);
      if (!obj) return new Response('Audio not found', { status: 404 });
      return new Response(obj.body, {
        headers: {
          'Content-Type': obj.httpMetadata?.contentType || 'audio/ogg',
          'Cache-Control': 'public, max-age=31536000, immutable',
        },
      });
    }

    // 7. Serve React SPA Assets
    return env.ASSETS.fetch(request);
  },
};
