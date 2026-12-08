import type {
  EmbedDeveloperDomainPolicy,
  EmbedDeveloperPolicySummary,
  EmbedDomainPolicy,
  EmbedSiteToken,
  EmbedStageConfig,
  EmbedTargetType,
} from '../types/rtc';
import { constantTimeTokenEqual } from './obsIntegration';
import { isProductionVzHost, normalizeRoomCode } from './routing';

const URL_SAFE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function randomTokenPart(length: number): string {
  const bytes = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += URL_SAFE_ALPHABET[bytes[i] % URL_SAFE_ALPHABET.length];
  }
  return out;
}

export function generateEmbedSiteToken(): string {
  return `emb_${randomTokenPart(24)}`;
}

export function isValidEmbedTargetType(raw: string | null | undefined): raw is EmbedTargetType {
  return raw === 'room' || raw === 'cast_live' || raw === 'cast_episode' || raw === 'recording';
}

/**
 * Sanitizes and normalizes a domain allowlist entry (e.g. "https://blog.kampus.id/path" -> "blog.kampus.id",
 * "*.komunitas.id" -> "*.komunitas.id", "localhost:3000" -> "localhost:3000").
 * Strictly rejects spaces, semicolons, quotes, or invalid characters to prevent CSP header injection.
 */
export function normalizeEmbedDomainPattern(raw: string): string | null {
  let cleaned = (raw || '').trim().toLowerCase();
  if (!cleaned) return null;

  // Strip protocol if user pasted full URL
  cleaned = cleaned.replace(/^https?:\/\//, '');
  // Strip path/query/hash
  cleaned = cleaned.split('/')[0].split('?')[0].split('#')[0].trim();
  if (!cleaned || cleaned.length > 180) return null;

  // Reject unsafe CSP/header characters
  if (/[\s;'"<>\\]/.test(cleaned)) return null;

  // Allow optional wildcard prefix "*." + valid domain/localhost + optional :port
  const wildcard = cleaned.startsWith('*.');
  const hostAndPort = wildcard ? cleaned.slice(2) : cleaned;
  const parts = hostAndPort.split(':');
  if (parts.length > 2) return null;

  const hostname = parts[0];
  const port = parts[1];
  if (port !== undefined && !/^\d{1,5}$/.test(port)) return null;
  if (port !== undefined && (Number(port) < 1 || Number(port) > 65535)) return null;

  const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
  const validDomain = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
    hostname
  );
  if (!isLocal && !validDomain) return null;
  if (wildcard && isLocal) return null;

  return `${wildcard ? '*.' : ''}${hostname}${port ? `:${port}` : ''}`;
}

export function parseAllowedDomainsInput(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const piece of (raw || '').split(/[\n,;]+/)) {
    const norm = normalizeEmbedDomainPattern(piece);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      result.push(norm);
    }
  }
  return result.slice(0, 50);
}

/**
 * Extracts normalized host + hostname from an Origin or Referer URL header.
 */
export function extractHostFromOriginOrReferer(raw: string | null | undefined): {
  hostname: string;
  host: string;
} | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    return {
      hostname: parsed.hostname.toLowerCase(),
      host: parsed.host.toLowerCase(),
    };
  } catch {
    return null;
  }
}

export function matchSingleDomainPattern(
  originOrReferer: string | null | undefined,
  rawPattern: string
): boolean {
  const pattern = normalizeEmbedDomainPattern(rawPattern);
  if (!pattern) return false;
  const extracted = extractHostFromOriginOrReferer(originOrReferer);
  if (!extracted) return false;

  if (pattern.startsWith('*.')) {
    const suffix = pattern.slice(2);
    const [suffixHost, suffixPort] = suffix.split(':');
    if (suffixPort) {
      return extracted.host.endsWith(`.${suffixHost}:${suffixPort}`);
    }
    return (
      extracted.hostname.endsWith(`.${suffixHost}`) &&
      extracted.hostname.length > suffixHost.length + 1
    );
  }

  if (pattern.includes(':')) {
    return extracted.host === pattern;
  }
  return extracted.hostname === pattern;
}

export function matchAllowedEmbedDomain(
  originOrReferer: string | null | undefined,
  patterns: string[]
): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((p) => matchSingleDomainPattern(originOrReferer, p));
}

/**
 * Parses developer-configured global embed domain policies from Cloudflare Workers Secrets / [vars]
 * or Node process.env (`EMBED_ALLOWED_DOMAINS` and `EMBED_DISALLOWED_DOMAINS`).
 */
export function parseDeveloperEmbedPolicy(
  rawAllowed?: string | null,
  rawDisallowed?: string | null
): EmbedDeveloperDomainPolicy {
  return {
    allowedDomains: parseAllowedDomainsInput(rawAllowed || ''),
    disallowedDomains: parseAllowedDomainsInput(rawDisallowed || ''),
  };
}

/**
 * Returns safe metadata about active developer-level domain rules for the owner UI
 * without leaking confidential blocklist entries stored in Cloudflare Workers Secrets.
 */
export function summarizeDeveloperEmbedPolicy(
  devPolicy?: EmbedDeveloperDomainPolicy | null
): EmbedDeveloperPolicySummary {
  const allowed = devPolicy?.allowedDomains || [];
  const disallowed = devPolicy?.disallowedDomains || [];
  return {
    hasGlobalAllowlist: allowed.length > 0,
    globalAllowedDomains: allowed,
    hasGlobalDisallowlist: disallowed.length > 0,
    globalDisallowedCount: disallowed.length,
  };
}

function isPatternBlockedByDisallowlist(pattern: string, disallowed: string[]): boolean {
  if (!disallowed || disallowed.length === 0) return false;
  const norm = normalizeEmbedDomainPattern(pattern);
  if (!norm) return false;
  // Exact match (including wildcard-to-wildcard like *.evil.com)
  if (disallowed.includes(norm)) return true;
  // Check whether a concrete domain or subdomain pattern falls under a disallowed rule
  const sampleHost = norm.startsWith('*.') ? `sub.${norm.slice(2)}` : norm;
  return matchAllowedEmbedDomain(`https://${sampleHost}`, disallowed);
}

function isPatternAllowedByGlobalAllowlist(pattern: string, globalAllowed: string[]): boolean {
  if (!globalAllowed || globalAllowed.length === 0) return true;
  const norm = normalizeEmbedDomainPattern(pattern);
  if (!norm) return false;
  if (globalAllowed.includes(norm)) return true;
  const sampleHost = norm.startsWith('*.') ? `sub.${norm.slice(2)}` : norm;
  return matchAllowedEmbedDomain(`https://${sampleHost}`, globalAllowed);
}

/**
 * Builds a safe Content-Security-Policy frame-ancestors directive for ?embed=1 responses,
 * combining both Developer Global Policy (`EMBED_ALLOWED_DOMAINS` / `EMBED_DISALLOWED_DOMAINS`)
 * and Per-Link Owner Policy.
 */
export function buildFrameAncestorsCspHeader(
  config: Pick<EmbedStageConfig, 'domainPolicy' | 'allowedDomains' | 'tokens'>,
  devPolicy?: EmbedDeveloperDomainPolicy | null
): string {
  const devAllowed = devPolicy?.allowedDomains || [];
  const devDisallowed = devPolicy?.disallowedDomains || [];
  const hasGlobalAllowlist = devAllowed.length > 0;

  if (config.domainPolicy === 'any' && !hasGlobalAllowlist) {
    return 'frame-ancestors *';
  }

  const sources = new Set<string>(["'self'"]);
  const addSource = (rawPattern: string) => {
    const norm = normalizeEmbedDomainPattern(rawPattern);
    if (!norm) return;
    if (isPatternBlockedByDisallowlist(norm, devDisallowed)) return;
    if (hasGlobalAllowlist && !isPatternAllowedByGlobalAllowlist(norm, devAllowed)) return;
    if (norm.startsWith('localhost') || norm.startsWith('127.0.0.1')) {
      sources.add(`http://${norm}`);
      sources.add(`https://${norm}`);
    } else {
      sources.add(`https://${norm}`);
    }
  };

  if (config.domainPolicy === 'any' && hasGlobalAllowlist) {
    for (const d of devAllowed) {
      addSource(d);
    }
  } else {
    for (const d of config.allowedDomains || []) {
      addSource(d);
    }
    for (const t of config.tokens || []) {
      if (!t.revokedAt && t.allowedDomain) {
        addSource(t.allowedDomain);
      }
    }
  }

  return `frame-ancestors ${Array.from(sources).join(' ')}`;
}

export function createDefaultEmbedConfig(
  targetType: EmbedTargetType,
  rawSlug: string
): EmbedStageConfig {
  return {
    targetType,
    slug: normalizeRoomCode(rawSlug),
    enabled: true,
    domainPolicy: 'any',
    allowedDomains: [],
    requireEmbedKey: false,
    allowGuestInteraction: true,
    defaultShowChat: targetType === 'room' || targetType === 'cast_live',
    defaultShowPolls: targetType === 'room',
    defaultShowQa: targetType === 'room',
    tokens: [],
    updatedAt: new Date().toISOString(),
  };
}

export interface EmbedAccessEvaluation {
  allowed: boolean;
  statusCode: number;
  reason?: string;
  matchedTokenId?: string;
  matchedTokenLabel?: string;
  remainingUses?: number | null;
}

/**
 * Evaluates whether an incoming ?embed=1 player request is permitted under:
 * 1) Global embed enabled flag
 * 2) Domain allowlist policy (when external refererOrigin is present)
 * 3) Per-site embed token (?embed_key=emb_...) with optional domain binding & 1x / Nx usage quota
 */
export function evaluateEmbedAccess(params: {
  config: EmbedStageConfig;
  submittedKey?: string | null;
  refererOrigin?: string | null;
  selfHost?: string | null;
  consumeUse?: boolean;
  devPolicy?: EmbedDeveloperDomainPolicy | null;
}): EmbedAccessEvaluation {
  const { config, submittedKey, refererOrigin, selfHost, consumeUse = false, devPolicy } = params;

  if (!config.enabled) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Penyematan (embed) untuk konten ini sedang dinonaktifkan oleh pemilik.',
    };
  }

  const refExtracted = extractHostFromOriginOrReferer(refererOrigin);
  const selfExtracted = extractHostFromOriginOrReferer(selfHost);
  const isSameOriginPreview =
    !refExtracted ||
    (Boolean(selfExtracted) &&
      (refExtracted.host === selfExtracted!.host || refExtracted.hostname === selfExtracted!.hostname));

  // Layer 0 (Highest precedence): Developer Global Disallowlist (Cloudflare Workers Secret / Env)
  if (!isSameOriginPreview && devPolicy?.disallowedDomains && devPolicy.disallowedDomains.length > 0) {
    if (matchAllowedEmbedDomain(refererOrigin, devPolicy.disallowedDomains)) {
      return {
        allowed: false,
        statusCode: 403,
        reason: `Domain situs (${refExtracted?.host || 'tidak dikenal'}) diblokir oleh kebijakan keamanan global administrator/developer.`,
      };
    }
  }

  // Layer 1: Developer Global Allowlist (Cloudflare Workers Secret / Env)
  if (!isSameOriginPreview && devPolicy?.allowedDomains && devPolicy.allowedDomains.length > 0) {
    if (!matchAllowedEmbedDomain(refererOrigin, devPolicy.allowedDomains)) {
      return {
        allowed: false,
        statusCode: 403,
        reason: `Domain situs (${refExtracted?.host || 'tidak dikenal'}) tidak termasuk dalam daftar allowlist domain global yang ditetapkan developer.`,
      };
    }
  }

  // Layer 2: Per-Link Owner Domain Allowlist (applies when embedded on an external website)
  if (config.domainPolicy === 'allowlist' && !isSameOriginPreview) {
    const activeTokenDomains = (config.tokens || [])
      .filter((t) => !t.revokedAt && t.allowedDomain)
      .map((t) => t.allowedDomain);
    const combinedDomains = [...(config.allowedDomains || []), ...activeTokenDomains];
    if (!matchAllowedEmbedDomain(refererOrigin, combinedDomains)) {
      return {
        allowed: false,
        statusCode: 403,
        reason: `Domain situs (${refExtracted?.host || 'tidak dikenal'}) tidak termasuk dalam daftar domain yang diizinkan oleh pemilik tautan.`,
      };
    }
  }

  const cleanKey = (submittedKey || '').trim();
  if (config.requireEmbedKey || cleanKey) {
    if (!cleanKey) {
      return {
        allowed: false,
        statusCode: 401,
        reason: 'Sematkan konten ini mewajibkan Token Embed khusus (?embed_key=...) yang diterbitkan pemilik tautan.',
      };
    }

    const matched: EmbedSiteToken | undefined = (config.tokens || []).find((t) =>
      constantTimeTokenEqual(cleanKey, t.token)
    );
    if (!matched) {
      return {
        allowed: false,
        statusCode: 401,
        reason: 'Token Embed (?embed_key) tidak valid atau tidak ditemukan.',
      };
    }
    if (matched.revokedAt) {
      return {
        allowed: false,
        statusCode: 403,
        reason: 'Token Embed untuk situs ini telah dicabut oleh pemilik tautan.',
      };
    }
    if (matched.allowedDomain && !isSameOriginPreview) {
      if (!matchSingleDomainPattern(refererOrigin, matched.allowedDomain)) {
        return {
          allowed: false,
          statusCode: 403,
          reason: `Token Embed "${matched.label}" hanya berlaku untuk domain ${matched.allowedDomain}.`,
        };
      }
    }
    if (matched.maxUses !== null && matched.usedCount >= matched.maxUses) {
      return {
        allowed: false,
        statusCode: 403,
        reason: `Kuota pemakaian Token Embed "${matched.label}" (${matched.maxUses}x pakai) telah habis.`,
      };
    }

    if (consumeUse) {
      matched.usedCount += 1;
      matched.lastUsedAt = new Date().toISOString();
    }

    const remainingUses =
      matched.maxUses === null ? null : Math.max(0, matched.maxUses - matched.usedCount);

    return {
      allowed: true,
      statusCode: 200,
      matchedTokenId: matched.id,
      matchedTokenLabel: matched.label,
      remainingUses,
    };
  }

  return { allowed: true, statusCode: 200 };
}

export interface BuildEmbedUrlParams {
  origin: string;
  hostname: string;
  targetType: EmbedTargetType;
  slug: string;
  embedKey?: string;
  showChat?: boolean;
  showPolls?: boolean;
  showQa?: boolean;
  theme?: 'dark' | 'light';
  compact?: boolean;
}

export function buildEmbedUrl(params: BuildEmbedUrlParams): string {
  const cleanSlug = normalizeRoomCode(params.slug);
  const qs = new URLSearchParams({ embed: '1', type: params.targetType, slug: cleanSlug });
  if (params.showChat) qs.set('chat', '1');
  if (params.showPolls) qs.set('polls', '1');
  if (params.showQa) qs.set('qa', '1');
  if (params.theme === 'light') qs.set('theme', 'light');
  if (params.compact) qs.set('compact', '1');
  if (params.embedKey && params.embedKey.trim()) {
    qs.set('embed_key', params.embedKey.trim());
  }

  if (isProductionVzHost(params.hostname)) {
    const base =
      params.targetType === 'room'
        ? `https://room.vz.gay/r/${cleanSlug}`
        : params.targetType === 'recording'
        ? `https://room.vz.gay/rec/${cleanSlug}`
        : params.targetType === 'cast_live'
        ? `https://cast.vz.gay/live/${cleanSlug}`
        : `https://cast.vz.gay/e/${cleanSlug}`;
    return `${base}?${qs.toString()}`;
  }

  const basePath =
    params.targetType === 'room'
      ? `/room/${cleanSlug}`
      : params.targetType === 'recording'
      ? `/room/rec/${cleanSlug}`
      : `/cast/${cleanSlug}`;
  const cleanOrigin = params.origin.replace(/\/+$/, '');
  return `${cleanOrigin}${basePath}?${qs.toString()}`;
}

export interface ParsedEmbedQuery {
  active: boolean;
  targetType: EmbedTargetType;
  slug: string;
  embedKey: string;
  showChat: boolean;
  showPolls: boolean;
  showQa: boolean;
  theme: 'dark' | 'light';
  compact: boolean;
}

export function parseEmbedQuery(
  search: string,
  fallbackTargetType: EmbedTargetType = 'room',
  fallbackSlug = ''
): ParsedEmbedQuery | null {
  const qs = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  if (qs.get('embed') !== '1') return null;

  const rawType = qs.get('type');
  const rawMode = (qs.get('mode') || '').trim().toLowerCase();
  const modeFallbackType: EmbedTargetType =
    rawMode === 'live'
      ? 'cast_live'
      : rawMode === 'episode'
        ? 'cast_episode'
        : fallbackTargetType;
  const targetType: EmbedTargetType = isValidEmbedTargetType(rawType) ? rawType : modeFallbackType;
  const slug = normalizeRoomCode(qs.get('slug') || fallbackSlug || '');
  if (!slug) return null;

  return {
    active: true,
    targetType,
    slug,
    embedKey: (qs.get('embed_key') || qs.get('key') || '').trim(),
    showChat: qs.get('chat') === '1',
    showPolls: qs.get('polls') === '1',
    showQa: qs.get('qa') === '1',
    theme: qs.get('theme') === 'light' ? 'light' : 'dark',
    compact: qs.get('compact') === '1',
  };
}

function escapeHtmlAttr(val: string): string {
  return val
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildEmbedIframeSnippet(params: {
  embedUrl: string;
  title: string;
  responsive?: boolean;
  width?: number;
  height?: number;
}): string {
  const safeSrc = escapeHtmlAttr(params.embedUrl);
  const safeTitle = escapeHtmlAttr(params.title || 'VZ RTC Embed Player');

  if (params.responsive !== false) {
    return `<div style="position:relative;width:100%;aspect-ratio:16/9;min-height:420px;border-radius:12px;overflow:hidden;"><iframe src="${safeSrc}" title="${safeTitle}" style="position:absolute;inset:0;width:100%;height:100%;border:0;" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>`;
  }

  const w = Math.max(320, Math.min(1920, Math.round(params.width || 960)));
  const h = Math.max(200, Math.min(1080, Math.round(params.height || 540)));
  return `<iframe src="${safeSrc}" title="${safeTitle}" width="${w}" height="${h}" style="border:0;border-radius:12px;overflow:hidden;" allow="autoplay; fullscreen; picture-in-picture" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe>`;
}

export function normalizeEmbedDomainPolicy(raw: unknown): EmbedDomainPolicy {
  return raw === 'allowlist' ? 'allowlist' : 'any';
}
