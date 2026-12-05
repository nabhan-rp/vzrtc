import type { LinkVisibility, ServiceType, ServiceView } from '../types/rtc';

export interface ParsedAppRoute {
  view: ServiceView;
  entityCode?: string;
  subdomainMode: 'hub' | ServiceType;
}

/**
 * Resolves active view from Cloudflare production subdomains
 * (talk.vz.gay, room.vz.gay, cast.vz.gay) and SPA path routes.
 * On dedicated subdomains, short invite paths (/c/:slug, /r/:slug, /e/:slug, /live/:slug)
 * also map directly to the corresponding service entity.
 */
export function resolveAppRoute(hostname: string, pathname: string): ParsedAppRoute {
  const host = hostname.toLowerCase();
  const cleanPath = pathname.replace(/\/+$/, '') || '/';
  const segments = cleanPath.split('/').filter(Boolean);

  let subdomainMode: ParsedAppRoute['subdomainMode'] = 'hub';
  if (host.startsWith('talk.')) subdomainMode = 'talk';
  else if (host.startsWith('room.')) subdomainMode = 'room';
  else if (host.startsWith('cast.')) subdomainMode = 'cast';

  if (segments[0] === 'talk' || (subdomainMode === 'talk' && segments[0] === 'c')) {
    return { view: 'talk', entityCode: segments[1], subdomainMode };
  }
  if (segments[0] === 'room' || (subdomainMode === 'room' && segments[0] === 'r')) {
    return { view: 'room', entityCode: segments[1], subdomainMode };
  }
  if (
    segments[0] === 'cast' ||
    (subdomainMode === 'cast' && (segments[0] === 'e' || segments[0] === 'live'))
  ) {
    return { view: 'cast', entityCode: segments[1], subdomainMode };
  }
  if (segments[0] === 'dashboard' || segments[0] === 'kelola') {
    return { view: 'dashboard', subdomainMode };
  }
  if (segments[0] === 'guide' || segments[0] === 'panduan' || segments[0] === 'docs') {
    return { view: 'guide', subdomainMode };
  }
  if (segments[0] === 'changelog' || segments[0] === 'pembaruan') {
    return { view: 'changelog', subdomainMode };
  }

  if (subdomainMode !== 'hub' && cleanPath === '/') {
    return { view: subdomainMode, subdomainMode };
  }

  return { view: 'hub', subdomainMode };
}

/**
 * Builds the canonical share URL for a managed link per dedicated subdomain.
 */
export function buildCanonicalShareUrl(service: ServiceType, slug: string): string {
  const clean = normalizeRoomCode(slug);
  switch (service) {
    case 'talk':
      return `https://talk.vz.gay/c/${clean}`;
    case 'room':
      return `https://room.vz.gay/r/${clean}`;
    case 'cast':
      return `https://cast.vz.gay/e/${clean}`;
  }
}

/**
 * Builds the local in-app path for opening a link seamlessly in dev/preview or production.
 */
export function buildLocalLinkPath(service: ServiceType, slug: string): string {
  return `/${service}/${encodeURIComponent(normalizeRoomCode(slug))}`;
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

export function normalizeRoomCode(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/[^/]+\/(talk|room|cast|c|r|e|live)\//i, '')
    .replace(/[^a-z0-9-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
}

export function generateSessionCode(prefix: 'vz' | 'rm' | 'cs'): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const pick = (n: number) =>
    Array.from({ length: n }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `${prefix}-${pick(4)}-${pick(4)}`;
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
