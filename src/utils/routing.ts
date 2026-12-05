import type { LinkVisibility, ServiceType, ServiceView } from '../types/rtc';

export interface ParsedAppRoute {
  view: ServiceView;
  entityCode?: string;
  subdomainMode: 'hub' | ServiceType;
}

export const SERVICE_SUBDOMAINS: Record<ServiceType, string> = {
  talk: 'talk.vz.gay',
  room: 'room.vz.gay',
  cast: 'cast.vz.gay',
};

export function detectSubdomainMode(hostname: string): 'hub' | ServiceType {
  const host = hostname.toLowerCase().trim().split(':')[0];
  if (host === 'talk.vz.gay' || host.startsWith('talk.')) return 'talk';
  if (host === 'room.vz.gay' || host.startsWith('room.')) return 'room';
  if (host === 'cast.vz.gay' || host.startsWith('cast.')) return 'cast';
  return 'hub';
}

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
    return second ? `https://room.vz.gay/r/${second}` : 'https://room.vz.gay/';
  }
  if (first === 'cast') {
    return second ? `https://cast.vz.gay/e/${second}` : 'https://cast.vz.gay/';
  }

  // 2. Short invite prefixes (/c/, /r/, /e/, /live/) opened on the wrong dedicated subdomain
  if (first === 'c' && second && subdomainMode !== 'talk') {
    return `https://talk.vz.gay/c/${second}`;
  }
  if (first === 'r' && second && subdomainMode !== 'room') {
    return `https://room.vz.gay/r/${second}`;
  }
  if ((first === 'e' || first === 'live') && second && subdomainMode !== 'cast') {
    return `https://cast.vz.gay/${first}/${second}`;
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
    if (subdomainMode === 'room' && (first === 'r' || first === 'room')) {
      return { view: 'room', entityCode: segments[1], subdomainMode };
    }
    if (subdomainMode === 'cast' && (first === 'e' || first === 'live' || first === 'cast')) {
      return { view: 'cast', entityCode: segments[1], subdomainMode };
    }
    return { view: subdomainMode, subdomainMode };
  }

  // Hub / localhost / preview mode
  if (first === 'talk' || first === 'c') {
    return { view: 'talk', entityCode: segments[1], subdomainMode: 'hub' };
  }
  if (first === 'room' || first === 'r') {
    return { view: 'room', entityCode: segments[1], subdomainMode: 'hub' };
  }
  if (first === 'cast' || first === 'e' || first === 'live') {
    return { view: 'cast', entityCode: segments[1], subdomainMode: 'hub' };
  }

  return { view: 'hub', subdomainMode: 'hub' };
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
