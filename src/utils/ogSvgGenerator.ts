/**
 * Dynamic, XSS-safe SVG generator for bespoke per-subdomain vector favicons,
 * mobile tab icons, PWA icons, and 1200x630 OpenGraph preview cards across
 * all 4 VZ RTC identities:
 * - talk.vz.gay (VZ Talk — 1:1 Private Voice & Video Call)
 * - room.vz.gay (VZ Room — 100+ Participant Group Video Conferencing)
 * - cast.vz.gay (VZ Cast — Live Audio Podcast Stage & Public Episode Directory)
 * - rtc.vz.gay / Hub (VZ RTC — 3-in-1 Unified Real-Time Communication Suite)
 *
 * Uses authentic Lucide-matched vector icon paths (24x24 coordinate space) over each
 * service's signature gradient squircle — replacing plain text letters in browser tabs.
 */

export type RtcAppIdentity = 'talk' | 'room' | 'cast' | 'hub';

export interface RtcAppVisualMeta {
  key: RtcAppIdentity;
  label: string;
  shortName: string;
  domain: string;
  tagline: string;
  color: string;
  bg2: string;
  accentLight: string;
  /** Inner SVG vector primitives in a 24x24 coordinate space (rendered with white stroke) */
  iconPaths: string;
}

export const RTC_APP_VISUAL_META: Record<RtcAppIdentity, RtcAppVisualMeta> = {
  talk: {
    key: 'talk',
    label: 'VZ Talk',
    shortName: 'VZ Talk',
    domain: 'talk.vz.gay',
    tagline: 'Panggilan Suara & Video 1:1 Privat · Auth0 SSO',
    color: '#2563EB',
    bg2: '#1D4ED8',
    accentLight: '#60A5FA',
    // Authentic Lucide PhoneCall vector path (handset + dual signal arcs)
    iconPaths:
      '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />' +
      '<path d="M14.05 2a9 9 0 0 1 8 7.94" />' +
      '<path d="M14.05 6A5 5 0 0 1 18 10" />',
  },
  room: {
    key: 'room',
    label: 'VZ Room',
    shortName: 'VZ Room',
    domain: 'room.vz.gay',
    tagline: 'Konferensi Video Grup 100+ Peserta · PIN, Ruang Tunggu & Allowlist',
    color: '#4F46E5',
    bg2: '#0284C7',
    accentLight: '#818CF8',
    // Authentic Lucide Video camera vector path (lens polygon + camera body rect)
    iconPaths:
      '<path d="m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" />' +
      '<rect x="2" y="6" width="14" height="12" rx="2.5" />',
  },
  cast: {
    key: 'cast',
    label: 'VZ Cast',
    shortName: 'VZ Cast',
    domain: 'cast.vz.gay',
    tagline: 'Panggung Siaran Audio Live & Direktori Podcast Publik RSS 2.0',
    color: '#059669',
    bg2: '#0D9488',
    accentLight: '#34D399',
    // Authentic Lucide Radio broadcast waves + center beacon
    iconPaths:
      '<path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9" />' +
      '<path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5" />' +
      '<circle cx="12" cy="12" r="2" />' +
      '<path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5" />' +
      '<path d="M19.1 4.9C23 8.8 23 15.1 19.1 19" />',
  },
  hub: {
    key: 'hub',
    label: 'VZ RTC',
    shortName: 'VZ RTC',
    domain: 'rtc.vz.gay',
    tagline: 'Komunikasi Real-Time 3-in-1 Ekosistem vz.gay · Talk, Room & Cast',
    color: '#2563EB',
    bg2: '#1E3A8A',
    accentLight: '#60A5FA',
    // 4-quadrant communication grid with live wave node
    iconPaths:
      '<rect x="3" y="3" width="7" height="7" rx="1.75" />' +
      '<rect x="14" y="3" width="7" height="7" rx="1.75" />' +
      '<rect x="3" y="14" width="7" height="7" rx="1.75" />' +
      '<circle cx="17.5" cy="17.5" r="3.5" />',
  },
};

export function resolveRtcAppIdentity(rawInput?: string | null, hostname?: string | null): RtcAppIdentity {
  const cleaned = (rawInput || '').trim().toLowerCase();
  if (cleaned === 'talk' || cleaned === 'room' || cleaned === 'cast' || cleaned === 'hub') {
    return cleaned;
  }
  const host = (hostname || '').trim().toLowerCase();
  if (host === 'talk.vz.gay' || host.startsWith('talk.')) return 'talk';
  if (host === 'room.vz.gay' || host.startsWith('room.')) return 'room';
  if (host === 'cast.vz.gay' || host.startsWith('cast.')) return 'cast';
  return 'hub';
}

export function getRtcAppVisualMeta(appKeyRaw?: string | null, hostname?: string | null): RtcAppVisualMeta {
  const key = resolveRtcAppIdentity(appKeyRaw, hostname);
  return RTC_APP_VISUAL_META[key];
}

function escapeXmlText(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(input: string, maxLen: number): string {
  const clean = String(input || '').trim().replace(/\s+/g, ' ');
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
}

/**
 * Generates a crisp 64x64 vector SVG favicon / mobile tab icon / PWA icon
 * with the subdomain's authentic vector symbol rendered over its gradient squircle.
 * When `maskable` is true, adds 14% safe-zone padding around the inner icon for Android maskable icons.
 */
export function renderAppIconSvg(appKeyRaw?: string | null, options?: { maskable?: boolean; hostname?: string }): string {
  const meta = getRtcAppVisualMeta(appKeyRaw, options?.hostname);
  const isMaskable = Boolean(options?.maskable);
  const rx = isMaskable ? 0 : 15;
  const scale = isMaskable ? 1.48 : 1.75;
  const offset = isMaskable ? 14.2 : 11;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="512" height="512" role="img" aria-label="${escapeXmlText(meta.label)}">
  <defs>
    <linearGradient id="vzRtcGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${meta.color}" />
      <stop offset="100%" stop-color="${meta.bg2}" />
    </linearGradient>
    <linearGradient id="vzRtcSheen" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.22" />
      <stop offset="60%" stop-color="#FFFFFF" stop-opacity="0" />
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="64" height="64" rx="${rx}" fill="url(#vzRtcGrad)" />
  <rect x="1" y="1" width="62" height="62" rx="${Math.max(0, rx - 1)}" fill="url(#vzRtcSheen)" stroke="#FFFFFF" stroke-opacity="0.16" stroke-width="1.25" />
  <g transform="translate(${offset} ${offset}) scale(${scale})" fill="none" stroke="#FFFFFF" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round">
    ${meta.iconPaths}
  </g>
</svg>`;
}

/**
 * Generates a rich 1200x630 OpenGraph & Twitter Summary Large Image SVG card
 * featuring the subdomain's vector badge, title, subtitle, and ecosystem footer.
 */
export function renderOgCardSvg(params: {
  app?: string | null;
  hostname?: string | null;
  title?: string | null;
  subtitle?: string | null;
}): string {
  const meta = getRtcAppVisualMeta(params.app, params.hostname);
  const rawTitle = truncateText(params.title || `${meta.label} — ${meta.domain}`, 76);
  const rawSub = truncateText(params.subtitle || meta.tagline, 110);

  // Split title into at most 2 balanced lines (~38 chars per line)
  const words = rawTitle.split(' ');
  let line1 = '';
  let line2 = '';
  for (const w of words) {
    if ((line1 + ' ' + w).trim().length <= 38 || !line1) {
      line1 = (line1 + ' ' + w).trim();
    } else {
      line2 = (line2 + ' ' + w).trim();
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630" width="1200" height="630" role="img" aria-label="${escapeXmlText(rawTitle)}">
  <defs>
    <linearGradient id="ogBg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0B0D11" />
      <stop offset="60%" stop-color="#111520" />
      <stop offset="100%" stop-color="#0D1119" />
    </linearGradient>
    <linearGradient id="badgeGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${meta.color}" />
      <stop offset="100%" stop-color="${meta.bg2}" />
    </linearGradient>
    <radialGradient id="glowGrad" cx="85%" cy="18%" r="55%">
      <stop offset="0%" stop-color="${meta.color}" stop-opacity="0.28" />
      <stop offset="100%" stop-color="${meta.color}" stop-opacity="0" />
    </radialGradient>
  </defs>

  <rect width="1200" height="630" fill="url(#ogBg)" />
  <rect width="1200" height="630" fill="url(#glowGrad)" />
  <rect x="44" y="44" width="1112" height="542" rx="28" fill="#11141B" fill-opacity="0.72" stroke="#232732" stroke-width="2" />

  <!-- Subdomain Vector Icon Badge -->
  <g transform="translate(88, 92)">
    <rect x="0" y="0" width="84" height="84" rx="22" fill="url(#badgeGrad)" />
    <g transform="translate(15, 15) scale(2.25)" fill="none" stroke="#FFFFFF" stroke-width="2.15" stroke-linecap="round" stroke-linejoin="round">
      ${meta.iconPaths}
    </g>
    <text x="108" y="38" fill="#F8FAFC" font-family="Plus Jakarta Sans, DM Sans, system-ui, sans-serif" font-size="30" font-weight="700">${escapeXmlText(meta.label)}</text>
    <text x="108" y="68" fill="${meta.accentLight}" font-family="JetBrains Mono, monospace" font-size="20" font-weight="600">${escapeXmlText(meta.domain)} · ekosistem vz.gay</text>
  </g>

  <!-- Main Title (1 or 2 lines) -->
  <text x="88" y="${line2 ? '275' : '305'}" fill="#FFFFFF" font-family="Plus Jakarta Sans, DM Sans, system-ui, sans-serif" font-size="52" font-weight="700" letter-spacing="-0.02em">${escapeXmlText(line1)}</text>
  ${
    line2
      ? `<text x="88" y="340" fill="#FFFFFF" font-family="Plus Jakarta Sans, DM Sans, system-ui, sans-serif" font-size="52" font-weight="700" letter-spacing="-0.02em">${escapeXmlText(line2)}</text>`
      : ''
  }

  <!-- Subtitle -->
  <text x="88" y="${line2 ? '408' : '378'}" fill="#94A3B8" font-family="DM Sans, system-ui, sans-serif" font-size="25" font-weight="500">${escapeXmlText(rawSub)}</text>

  <!-- Bottom Ecosystem Bar -->
  <line x1="88" y1="496" x2="1112" y2="496" stroke="#232732" stroke-width="2" />
  <text x="88" y="542" fill="#CBD5E1" font-family="DM Sans, system-ui, sans-serif" font-size="20" font-weight="600">VZ Talk, Room &amp; Cast — PT Galeri Langkah Bahagia Yuwana (galbay)</text>
  <text x="1112" y="542" text-anchor="end" fill="${meta.accentLight}" font-family="JetBrains Mono, monospace" font-size="19" font-weight="600">talk.vz.gay · room.vz.gay · cast.vz.gay</text>
</svg>`;
}

/**
 * Generates a per-subdomain Web App Manifest (`/manifest.webmanifest`) so installing
 * `talk.vz.gay`, `room.vz.gay`, or `cast.vz.gay` installs that specific service with its vector icon.
 */
export function buildSubdomainWebManifest(hostname?: string | null, appOverride?: string | null): Record<string, unknown> {
  const meta = getRtcAppVisualMeta(appOverride, hostname);
  const iconQuery = `app=${meta.key}&v=2`;

  return {
    id: '/',
    name: `${meta.label} — ${meta.tagline}`,
    short_name: meta.shortName,
    description: `${meta.label} (${meta.domain}): ${meta.tagline}. Bagian dari paket komunikasi real-time ekosistem vz.gay.`,
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    theme_color: meta.color,
    background_color: '#0B0D11',
    lang: 'id-ID',
    dir: 'ltr',
    categories: ['communication', 'productivity', 'social', 'audio'],
    icons: [
      {
        src: `/pwa-icons/${meta.key}-192.png`,
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `/pwa-icons/${meta.key}-512.png`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: `/pwa-icons/${meta.key}-maskable-512.png`,
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: `/api/app-icon.svg?${iconQuery}`,
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
    shortcuts: [
      {
        name: 'VZ Talk (1:1 Call)',
        short_name: 'VZ Talk',
        url: 'https://talk.vz.gay/',
        icons: [{ src: '/pwa-icons/talk-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'VZ Room (Video 100+)',
        short_name: 'VZ Room',
        url: 'https://room.vz.gay/',
        icons: [{ src: '/pwa-icons/room-192.png', sizes: '192x192', type: 'image/png' }],
      },
      {
        name: 'VZ Cast (Podcast & Live)',
        short_name: 'VZ Cast',
        url: 'https://cast.vz.gay/',
        icons: [{ src: '/pwa-icons/cast-192.png', sizes: '192x192', type: 'image/png' }],
      },
    ],
  };
}
