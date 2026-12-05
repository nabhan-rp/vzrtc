/*
 * VZ RTC Lightweight Service Worker (talk.vz.gay · room.vz.gay · cast.vz.gay · rtc.vz.gay)
 * - Satisfies Chromium / Android / Desktop PWA installability without breaking WebRTC,
 *   WebSocket signaling, Auth0 SSO callbacks, or live D1 API responses.
 * - Keeps browser storage lean with a capped static asset cache (max 40 entries).
 */

const CACHE_NAME = 'vz-rtc-static-v1';
const MAX_CACHE_ENTRIES = 40;

const STATIC_PREFIXES = ['/assets/', '/pwa-icons/', '/covers/'];
const STATIC_EXACT = new Set([
  '/manifest.webmanifest',
  '/icon.svg',
  '/api/app-icon.svg',
]);

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function trimCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length > MAX_CACHE_ENTRIES) {
      const overflow = keys.slice(0, keys.length - MAX_CACHE_ENTRIES);
      await Promise.all(overflow.map((req) => cache.delete(req)));
    }
  } catch {
    // Non-fatal
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept WebSockets, Auth0 OAuth callbacks, or live API endpoints
  if (
    url.pathname.startsWith('/ws/') ||
    (url.pathname.startsWith('/api/') && url.pathname !== '/api/app-icon.svg') ||
    url.searchParams.has('code') ||
    url.searchParams.has('state')
  ) {
    return;
  }

  const isSameOrigin = url.origin === self.location.origin;
  const isGoogleFont =
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com';

  if (!isSameOrigin && !isGoogleFont) {
    return;
  }

  // Navigation requests: Network-First so SSR SEO & Auth0 sessions are always fresh,
  // with a graceful offline fallback to the last cached shell
  if (request.mode === 'navigate' && isSameOrigin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.status === 200) {
            const copy = response.clone();
            void caches.open(CACHE_NAME).then((cache) => cache.put('/', copy));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match('/');
          return (
            cached ||
            new Response(
              '<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline — VZ RTC</title><style>body{font-family:system-ui,sans-serif;background:#0b0d11;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;text-align:center}.card{max-width:420px;border:1px solid #232732;border-radius:16px;padding:24px;background:#11141b}button{margin-top:16px;padding:10px 18px;border-radius:8px;border:none;background:#2563eb;color:#fff;font-weight:600;cursor:pointer}</style></head><body><div class="card"><h2>Anda sedang offline</h2><p>Periksa koneksi internet Anda lalu muat ulang untuk melanjutkan sesi VZ Talk, Room, atau Cast.</p><button onclick="location.reload()">Muat Ulang</button></div></body></html>',
              { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            )
          );
        })
    );
    return;
  }

  const isStaticAsset =
    isGoogleFont ||
    STATIC_EXACT.has(url.pathname) ||
    STATIC_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));

  if (!isStaticAsset) {
    return;
  }

  // Stale-while-revalidate for static assets & icons
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(request);
      const networkPromise = fetch(request)
        .then((response) => {
          if (response && response.ok && (response.status === 200 || response.type === 'opaque')) {
            void cache.put(request, response.clone()).then(() => trimCache(cache));
          }
          return response;
        })
        .catch(() => undefined);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }
      const networkResp = await networkPromise;
      return networkResp || new Response('', { status: 504 });
    })
  );
});
