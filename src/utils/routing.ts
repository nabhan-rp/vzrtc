import type { LinkVisibility, ServiceType, ServiceView } from '../types/rtc';

export interface ParsedAppRoute {
  view: ServiceView;
  entityCode?: string;
  channelHandle?: string;
  recordingId?: string;
  subdomainMode: 'hub' | ServiceType;
}

export const HUB_SUBDOMAIN = 'rtc.vz.gay';

export const SERVICE_SUBDOMAINS: Record<ServiceType, string> = {
  talk: 'talk.vz.gay',
  room: 'room.vz.gay',
  cast: 'cast.vz.gay',
};

const CASE_SENSITIVE_ALPHABET =
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const DIGITS = '0123456789';
const UPPERCASE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWERCASE = 'abcdefghijklmnopqrstuvwxyz';

function fillRandomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytes;
}

/**
 * Generates an 8-character case-sensitive random alphanumeric slug (A-Z, a-z, 0-9)
 * modeled after imy.li shortlinks in VZ Links (62^8 = 218.3 trillion combinations).
 * Guarantees at least 1 digit, 1 uppercase, and 1 lowercase character when length >= 3.
 */
export function generateRandomSlug(length = 8): string {
  const safeLen = Math.max(3, Math.min(32, Math.round(length)));
  const bytes = fillRandomBytes(safeLen + 6);
  const chars: string[] = new Array(safeLen);

  for (let i = 0; i < safeLen; i += 1) {
    chars[i] = CASE_SENSITIVE_ALPHABET[bytes[i] % CASE_SENSITIVE_ALPHABET.length];
  }

  // Ensure true mixed-case alphanumeric composition (digit + uppercase + lowercase)
  const posDigit = bytes[safeLen] % safeLen;
  const posUpper = (posDigit + 1 + (bytes[safeLen + 1] % (safeLen - 1))) % safeLen;
  let posLower = (posUpper + 1) % safeLen;
  if (posLower === posDigit) {
    posLower = (posLower + 1) % safeLen;
  }

  if (!/[0-9]/.test(chars.join(''))) {
    chars[posDigit] = DIGITS[bytes[safeLen + 2] % DIGITS.length];
  }
  if (!/[A-Z]/.test(chars.join(''))) {
    chars[posUpper] = UPPERCASE[bytes[safeLen + 3] % UPPERCASE.length];
  }
  if (!/[a-z]/.test(chars.join(''))) {
    chars[posLower] = LOWERCASE[bytes[safeLen + 4] % LOWERCASE.length];
  }

  return chars.join('');
}

/**
 * Builds a lowercase hyphenated slug suggestion from a title (replacing spaces " " with "-").
 * Shown as an optional clickable blue chip in the UI rather than forced as the default slug.
 */
export function buildSlugSuggestionFromTitle(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

/**
 * Extracts ?key=... from an invite URL or raw string if present.
 */
export function extractInviteKeyFromInput(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = trimmed.match(/[?&](?:key|token)=([a-zA-Z0-9_-]{4,64})/);
  return match ? match[1] : undefined;
}

export function detectSubdomainMode(hostname: string): 'hub' | ServiceType {
  const host = hostname.toLowerCase().trim().split(':')[0];
  if (host === 'talk.vz.gay' || host.startsWith('talk.')) return 'talk';
  if (host === 'room.vz.gay' || host.startsWith('room.')) return 'room';
  if (host === 'cast.vz.gay' || host.startsWith('cast.')) return 'cast';
  return 'hub';
}

export const resolveSubdomainMode = detectSubdomainMode;

export function isProductionVzHost(hostname: string): boolean {
  const host = hostname.toLowerCase().trim().split(':')[0];
  return (
    host === 'talk.vz.gay' ||
    host === 'room.vz.gay' ||
    host === 'cast.vz.gay' ||
    host === 'vz.gay' ||
    host.endsWith('.vz.gay')
  );
}

/**
 * Detects whether a request on a production *.vz.gay subdomain is using a legacy
 * or cross-service sub-slash path (e.g. https://cast.vz.gay/talk or https://room.vz.gay/cast/ep-1
 * or https://talk.vz.gay/talk/halo) and returns the canonical target subdomain URL for HTTP 302
 * or client-side redirect. Returns null when no cross-subdomain redirect is needed.
 */
export function resolveCrossSubdomainRedirect(hostname: string, pathname: string): string | null {
  if (!isProductionVzHost(hostname)) return null;

  const subdomainMode = detectSubdomainMode(hostname);
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const segments = cleanPath.split('/').filter(Boolean);
  const first = (segments[0] || '').toLowerCase();
  const second = segments[1] ? normalizeRoomCode(segments[1]) : '';

  // 1. Legacy/cross-service "/talk", "/room", "/cast" paths on production *.vz.gay hosts
  //    Always redirect to the canonical subdomain root or short invite path (/c/, /r/, /e/)
  if (first === 'talk') {
    return second ? `https://talk.vz.gay/c/${second}` : 'https://talk.vz.gay/';
  }
  if (first === 'room') {
    if ((segments[1] || '').toLowerCase() === 'rec' && segments[2]) {
      return `https://room.vz.gay/rec/${normalizeRoomCode(segments[2])}`;
    }
    return second ? `https://room.vz.gay/r/${second}` : 'https://room.vz.gay/';
  }
  if (first === 'cast') {
    if (segments[1]?.startsWith('@')) {
      return `https://cast.vz.gay/@${segments[1].slice(1).toLowerCase()}`;
    }
    return second ? `https://cast.vz.gay/e/${second}` : 'https://cast.vz.gay/';
  }

  // 2. Short invite prefixes (/c/, /r/, /rec/, /e/, /live/, /@handle) opened on the wrong dedicated subdomain
  if (first === 'c' && second && subdomainMode !== 'talk') {
    return `https://talk.vz.gay/c/${second}`;
  }
  if (first === 'r' && second && subdomainMode !== 'room') {
    return `https://room.vz.gay/r/${second}`;
  }
  if (first === 'rec' && second && subdomainMode !== 'room') {
    return `https://room.vz.gay/rec/${second}`;
  }
  if ((first === 'e' || first === 'live') && second && subdomainMode !== 'cast') {
    return `https://cast.vz.gay/${first}/${second}`;
  }
  if (first.startsWith('@') && first.length > 2 && subdomainMode !== 'cast') {
    return `https://cast.vz.gay/${first}`;
  }

  return null;
}

export type ServiceNavigationAction =
  | { mode: 'redirect'; href: string }
  | { mode: 'local_switch'; path: string; view: ServiceView; entityCode?: string };

/**
 * Mirrors nabhan-rp/vzmail and nabhan-rp/vzbuilder dedicated-subdomain navigation:
 * - On live production *.vz.gay hosts, switching to another service (talk, room, cast)
 *   performs a full cross-subdomain redirect (https://talk.vz.gay, https://room.vz.gay,
 *   https://cast.vz.gay) so each service runs on its own origin & isolated Auth0 session.
 * - Navigating to the CURRENT subdomain's service uses clean root `/` (or `/c/:slug`, `/r/:slug`, `/e/:slug`),
 *   NEVER `/talk`, `/room`, or `/cast`.
 * - On localhost / preview hosts (.run.app), switches views in-place using SPA paths.
 */
export function resolveServiceNavigationAction(
  currentHostname: string,
  targetView: ServiceView,
  entityCode?: string
): ServiceNavigationAction {
  const subdomainMode = detectSubdomainMode(currentHostname);
  const isProdVz = isProductionVzHost(currentHostname);
  const cleanEntity = entityCode ? normalizeRoomCode(entityCode) : undefined;

  if (targetView === 'talk' || targetView === 'room' || targetView === 'cast') {
    const targetDomain = SERVICE_SUBDOMAINS[targetView];
    const shortPrefix = targetView === 'talk' ? 'c' : targetView === 'room' ? 'r' : 'e';

    // On production *.vz.gay, if target service differs from active dedicated subdomain -> full origin redirect
    if (isProdVz && subdomainMode !== targetView) {
      const href = cleanEntity
        ? `https://${targetDomain}/${shortPrefix}/${cleanEntity}`
        : `https://${targetDomain}/`;
      return { mode: 'redirect', href };
    }

    // Same dedicated subdomain in production -> use clean root `/` or short invite path `/<c|r|e>/:slug`
    if (subdomainMode === targetView) {
      const path = cleanEntity ? `/${shortPrefix}/${cleanEntity}` : '/';
      return { mode: 'local_switch', path, view: targetView, entityCode: cleanEntity };
    }

    // Localhost / AI Studio preview hub -> in-place SPA route
    const devPath = cleanEntity ? `/${targetView}/${cleanEntity}` : `/${targetView}`;
    return { mode: 'local_switch', path: devPath, view: targetView, entityCode: cleanEntity };
  }

  if (targetView === 'hub') {
    if (isProdVz && subdomainMode !== 'hub') {
      return { mode: 'redirect', href: `https://${HUB_SUBDOMAIN}/` };
    }
    if (subdomainMode !== 'hub') {
      return { mode: 'local_switch', path: '/', view: subdomainMode };
    }
    return { mode: 'local_switch', path: '/', view: 'hub' };
  }

  // Shared utility views on the current origin (/dashboard, /guide, /changelog)
  return {
    mode: 'local_switch',
    path: `/${targetView}`,
    view: targetView,
  };
}

/**
 * Resolves active view from Cloudflare production subdomains
 * (talk.vz.gay, room.vz.gay, cast.vz.gay) and SPA path routes.
 * On dedicated subdomains, never renders another subdomain's service view.
 */
export function resolveAppRoute(hostname: string, pathname: string): ParsedAppRoute {
  const subdomainMode = detectSubdomainMode(hostname);
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const segments = cleanPath.split('/').filter(Boolean);
  const first = (segments[0] || '').toLowerCase();

  if (first === 'dashboard' || first === 'kelola') {
    return { view: 'dashboard', subdomainMode };
  }
  if (first === 'guide' || first === 'panduan' || first === 'docs') {
    return { view: 'guide', subdomainMode };
  }
  if (first === 'changelog' || first === 'pembaruan') {
    return { view: 'changelog', subdomainMode };
  }

  // Dedicated subdomain mode (talk.vz.gay, room.vz.gay, cast.vz.gay):
  // strictly locked to its own service view (never mixes another service inside the wrong subdomain)
  if (subdomainMode !== 'hub') {
    if (subdomainMode === 'talk' && (first === 'c' || first === 'talk')) {
      return { view: 'talk', entityCode: segments[1], subdomainMode };
    }
    if (subdomainMode === 'room') {
      if (first === 'rec' && segments[1]) {
        return { view: 'room', recordingId: normalizeRoomCode(segments[1]), subdomainMode };
      }
      if (first === 'room' && (segments[1] || '').toLowerCase() === 'rec' && segments[2]) {
        return { view: 'room', recordingId: normalizeRoomCode(segments[2]), subdomainMode };
      }
      if (first === 'r' || first === 'room') {
        return { view: 'room', entityCode: segments[1], subdomainMode };
      }
    }
    if (subdomainMode === 'cast') {
      if (first.startsWith('@') && first.length > 2) {
        return { view: 'cast', channelHandle: first.slice(1).toLowerCase(), subdomainMode };
      }
      if (first === 'channel' && segments[1]) {
        return { view: 'cast', channelHandle: segments[1].replace(/^@+/, '').toLowerCase(), subdomainMode };
      }
      if (first === 'e' || first === 'live' || first === 'cast') {
        return { view: 'cast', entityCode: segments[1], subdomainMode };
      }
    }
    return { view: subdomainMode, subdomainMode };
  }

  // Hub / rtc.vz.gay / localhost / preview mode
  if (first === 'beranda' || first === 'home') {
    return { view: 'hub', subdomainMode: 'hub' };
  }
  if (first === 'rec' && segments[1]) {
    return { view: 'room', recordingId: normalizeRoomCode(segments[1]), subdomainMode: 'hub' };
  }
  if (first === 'talk' || first === 'c') {
    const code = first === 'talk' && segments[1] === 'c' && segments[2] ? segments[2] : segments[1];
    return { view: 'talk', entityCode: code, subdomainMode: 'hub' };
  }
  if (first === 'room' || first === 'r') {
    if (first === 'room' && (segments[1] || '').toLowerCase() === 'rec' && segments[2]) {
      return { view: 'room', recordingId: normalizeRoomCode(segments[2]), subdomainMode: 'hub' };
    }
    const code = first === 'room' && segments[1] === 'r' && segments[2] ? segments[2] : segments[1];
    return { view: 'room', entityCode: code, subdomainMode: 'hub' };
  }
  if (first.startsWith('@') && first.length > 2) {
    return { view: 'cast', channelHandle: first.slice(1).toLowerCase(), subdomainMode: 'hub' };
  }
  if (first === 'cast' || first === 'e' || first === 'live') {
    if (first === 'cast' && segments[1]?.startsWith('@') && segments[1].length > 2) {
      return { view: 'cast', channelHandle: segments[1].slice(1).toLowerCase(), subdomainMode: 'hub' };
    }
    if (first === 'cast' && segments[1]?.toLowerCase() === 'channel' && segments[2]) {
      return { view: 'cast', channelHandle: segments[2].replace(/^@+/, '').toLowerCase(), subdomainMode: 'hub' };
    }
    const code =
      first === 'cast' && (segments[1] === 'e' || segments[1] === 'live') && segments[2]
        ? segments[2]
        : segments[1];
    return { view: 'cast', entityCode: code, subdomainMode: 'hub' };
  }

  return { view: 'hub', subdomainMode: 'hub' };
}

/**
 * Builds the canonical share URL for a managed link per dedicated subdomain.
 * Optionally appends ?key=... for one-time / quota-limited invite keys.
 */
export function buildCanonicalShareUrl(service: ServiceType, slug: string, accessKey?: string): string {
  const clean = normalizeRoomCode(slug);
  const base =
    service === 'talk'
      ? `https://talk.vz.gay/c/${clean}`
      : service === 'room'
        ? `https://room.vz.gay/r/${clean}`
        : `https://cast.vz.gay/e/${clean}`;
  if (accessKey && accessKey.trim()) {
    return `${base}?key=${encodeURIComponent(accessKey.trim())}`;
  }
  return base;
}

/**
 * Builds the canonical 7-day temporary recording share URL (always noindex, nofollow & auto-404 after 7d).
 */
export function buildCanonicalRecordingShareUrl(recordingId: string): string {
  const clean = normalizeRoomCode(recordingId);
  return `https://room.vz.gay/rec/${clean}`;
}

/**
 * Builds the in-app path or production URL for opening a 7-day shared recording.
 */
export function buildLocalRecordingSharePath(
  recordingId: string,
  currentHostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost'
): string {
  const clean = normalizeRoomCode(recordingId);
  const subdomainMode = detectSubdomainMode(currentHostname);
  if (isProductionVzHost(currentHostname) && subdomainMode !== 'room') {
    return `https://room.vz.gay/rec/${clean}`;
  }
  if (subdomainMode === 'room') {
    return `/rec/${clean}`;
  }
  return `/room/rec/${clean}`;
}

/**
 * Builds the local in-app path for opening a link on localhost/preview or same-subdomain.
 */
export function buildLocalLinkPath(
  service: ServiceType,
  slug: string,
  currentHostname = typeof window !== 'undefined' ? window.location.hostname : 'localhost'
): string {
  const action = resolveServiceNavigationAction(currentHostname, service, slug);
  return action.mode === 'redirect' ? action.href : action.path;
}

/**
 * Returns the dynamic meta robots directive based on view & link visibility.
 * Unlisted and Private links always receive 'noindex, nofollow'.
 */
export function resolveRobotsMeta(view: ServiceView, linkVisibility?: LinkVisibility): string {
  if (linkVisibility === 'unlisted' || linkVisibility === 'private') {
    return 'noindex, nofollow';
  }
  if (view === 'dashboard' || view === 'talk') {
    return 'noindex, nofollow';
  }
  return 'index, follow';
}

/**
 * Normalizes a room/link code while preserving case-sensitivity (A-Z, a-z, 0-9, -, _)
 * so 8-character case-sensitive random slugs retain full 62^8 entropy.
 */
export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/[^/]+\/(talk|room|cast|c|r|e|live)\//i, '')
    .replace(/[?#].*$/, '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function generateSessionCode(_prefix?: 'vz' | 'rm' | 'cs'): string {
  return generateRandomSlug(8);
}

export function formatDurationClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}
