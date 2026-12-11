/**
 * Pure OIDC PKCE (S256), identity fallback matching, and internal summary helpers
 * for Akun VZ (https://accounts.vz.gay) integration across browser, Node, and Cloudflare Workers.
 */

export const VZ_ACCOUNTS_DEFAULT_ISSUER = 'https://accounts.vz.gay';
export const VZ_ACCOUNTS_DEFAULT_CLIENT_ID = 'vzrtc';
export const VZ_MYACCOUNT_URL = 'https://myaccount.vz.gay';
export const VZ_OIDC_DEFAULT_SCOPE = 'openid profile email';

export interface VerifiedVzIdentity {
  sub: string;
  legacyAuth0Sub?: string | null;
  email?: string | null;
  vzMail?: string | null;
  name?: string | null;
  preferredUsername?: string | null;
  picture?: string | null;
}

export interface IdentityCandidates {
  subs: string[];
  emails: string[];
}

export interface OwnershipRecordLike {
  ownerSub?: string | null;
  owner_sub?: string | null;
  ownerEmail?: string | null;
  owner_email?: string | null;
  legacyOwnerSub?: string | null;
  legacy_owner_sub?: string | null;
}

export interface RtcInternalSummaryCounts {
  linksCount: number;
  talkIdsCount: number;
  roomLinksCount: number;
  castChannelsCount: number;
  castEpisodesCount: number;
  castLiveSpacesCount: number;
  recordingsCount: number;
  recentLinkTitle?: string | null;
  recentTalkId?: string | null;
  recentChannelName?: string | null;
  lastActivityAt?: number | null;
  requestedServiceId?: string | null;
  requestedDomain?: string | null;
}

export interface RtcInternalSummaryHighlight {
  label: string;
  labelId: string;
  labelEn: string;
  value: string;
}

export interface RtcInternalUserSummaryResponse {
  ok: true;
  serviceId: string;
  status: 'active';
  connected: true;
  hasActivity: boolean;
  headline: string;
  summaryId: string;
  summaryEn: string;
  itemCount: number;
  lastActivityAt: string | null;
  highlights: RtcInternalSummaryHighlight[];
}

export function normalizeIssuerUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim().replace(/\/+$/, '');
  if (!trimmed) return VZ_ACCOUNTS_DEFAULT_ISSUER;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return VZ_ACCOUNTS_DEFAULT_ISSUER;
    }
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
  } catch {
    return VZ_ACCOUNTS_DEFAULT_ISSUER;
  }
}

export function normalizeEmailLower(raw?: string | null): string {
  return String(raw || '').trim().toLowerCase();
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = typeof btoa === 'function'
    ? btoa(binary)
    : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlDecodeToString(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(input.length / 4) * 4, '=');
  if (typeof atob === 'function') {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, 'base64').toString('utf8');
}

export function generateRandomUrlSafeString(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncodeBytes(bytes);
}

export function generatePkceVerifier(): string {
  // RFC 7636: 43-128 chars from [A-Z / a-z / 0-9 / - / . / _ / ~]. 48 random bytes -> 64 base64url chars.
  return generateRandomUrlSafeString(48);
}

export async function derivePkceChallengeS256(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return base64UrlEncodeBytes(new Uint8Array(digest));
}

export interface BuildAuthorizeUrlParams {
  issuer?: string;
  clientId?: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  scope?: string;
  mode?: 'login' | 'signup';
  loginHint?: string;
}

export function buildVzAuthorizeUrl(params: BuildAuthorizeUrlParams): string {
  const issuer = normalizeIssuerUrl(params.issuer);
  const clientId = String(params.clientId || VZ_ACCOUNTS_DEFAULT_CLIENT_ID).trim() || VZ_ACCOUNTS_DEFAULT_CLIENT_ID;
  const scope = String(params.scope || VZ_OIDC_DEFAULT_SCOPE).trim() || VZ_OIDC_DEFAULT_SCOPE;
  const url = new URL(`${issuer}/oauth/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('scope', scope);
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  if (params.mode === 'signup') {
    url.searchParams.set('screen_hint', 'signup');
    url.searchParams.set('mode', 'register');
  }
  if (params.loginHint) {
    url.searchParams.set('login_hint', params.loginHint.trim());
  }
  return url.toString();
}

export function buildVzLogoutUrl(params: {
  issuer?: string;
  clientId?: string;
  postLogoutRedirectUri?: string;
  idTokenHint?: string;
}): string {
  const issuer = normalizeIssuerUrl(params.issuer);
  const url = new URL(`${issuer}/oauth/logout`);
  if (params.clientId) {
    url.searchParams.set('client_id', params.clientId);
  }
  if (params.postLogoutRedirectUri) {
    url.searchParams.set('post_logout_redirect_uri', params.postLogoutRedirectUri);
  }
  if (params.idTokenHint) {
    url.searchParams.set('id_token_hint', params.idTokenHint);
  }
  return url.toString();
}

export function decodeJwtPayloadUnsafe(jwt?: string | null): Record<string, unknown> | null {
  if (!jwt || typeof jwt !== 'string') return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const json = base64UrlDecodeToString(parts[1]);
    const parsed = JSON.parse(json);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Constant-time UTF-8 string comparison for internal shared secrets (X-VZ-Internal-Secret).
 * Always compares equal-length padded buffers so timing does not leak length or prefix matches.
 */
export function constantTimeEqualString(a: string | null | undefined, b: string | null | undefined): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!a || !b) return false;
  const encoder = new TextEncoder();
  const bufA = encoder.encode(a);
  const bufB = encoder.encode(b);
  const maxLen = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < maxLen; i += 1) {
    const byteA = i < bufA.length ? bufA[i] : 0;
    const byteB = i < bufB.length ? bufB[i] : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

/**
 * Builds deduplicated sub and email candidate arrays for backward-compatible
 * identity resolution across Akun VZ (vzSub), legacy Auth0 sub (legacyAuth0Sub),
 * primary email, and VZ Mail (@vz.gay).
 */
export function buildIdentityCandidates(input: {
  vzSub?: string | null;
  sub?: string | null;
  legacyAuth0Sub?: string | null;
  email?: string | null;
  vzMail?: string | null;
}): IdentityCandidates {
  const subsSet = new Set<string>();
  const emailsSet = new Set<string>();

  for (const candidate of [input.vzSub, input.sub, input.legacyAuth0Sub]) {
    const trimmed = String(candidate || '').trim();
    if (trimmed) subsSet.add(trimmed);
  }
  for (const candidate of [input.email, input.vzMail]) {
    const normalized = normalizeEmailLower(candidate);
    if (normalized && normalized.includes('@')) emailsSet.add(normalized);
  }

  return {
    subs: Array.from(subsSet),
    emails: Array.from(emailsSet),
  };
}

export function matchesUserIdentity(
  record: OwnershipRecordLike | null | undefined,
  identity: {
    vzSub?: string | null;
    sub?: string | null;
    legacyAuth0Sub?: string | null;
    email?: string | null;
    vzMail?: string | null;
  } | null | undefined
): boolean {
  if (!record || !identity) return false;
  const candidates = buildIdentityCandidates(identity);

  const recordSubs = [record.ownerSub, record.owner_sub, record.legacyOwnerSub, record.legacy_owner_sub]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  for (const recSub of recordSubs) {
    if (candidates.subs.includes(recSub)) return true;
  }

  const recordEmails = [record.ownerEmail, record.owner_email]
    .map((v) => normalizeEmailLower(v))
    .filter((v) => v.includes('@'));
  for (const recEmail of recordEmails) {
    if (candidates.emails.includes(recEmail)) return true;
  }

  return false;
}

export function matchesAllowlistIdentity(
  allowlistEmails: string[] | null | undefined,
  identity: {
    email?: string | null;
    vzMail?: string | null;
  } | null | undefined
): boolean {
  if (!Array.isArray(allowlistEmails) || allowlistEmails.length === 0 || !identity) return false;
  const userEmails = new Set<string>();
  const primary = normalizeEmailLower(identity.email);
  const vzMail = normalizeEmailLower(identity.vzMail);
  if (primary) userEmails.add(primary);
  if (vzMail) userEmails.add(vzMail);
  if (userEmails.size === 0) return false;

  for (const entry of allowlistEmails) {
    const normalized = normalizeEmailLower(entry);
    if (normalized && userEmails.has(normalized)) return true;
  }
  return false;
}

function toIsoOrNull(timestampMs: number | null | undefined): string | null {
  if (!timestampMs || !Number.isFinite(timestampMs) || timestampMs <= 0) return null;
  try {
    return new Date(timestampMs).toISOString();
  } catch {
    return null;
  }
}

export function buildRtcInternalUserSummaryPayload(
  counts: RtcInternalSummaryCounts
): RtcInternalUserSummaryResponse {
  const linksCount = Math.max(0, Math.floor(counts.linksCount || 0));
  const talkIdsCount = Math.max(0, Math.floor(counts.talkIdsCount || 0));
  const roomLinksCount = Math.max(0, Math.floor(counts.roomLinksCount || 0));
  const castChannelsCount = Math.max(0, Math.floor(counts.castChannelsCount || 0));
  const castEpisodesCount = Math.max(0, Math.floor(counts.castEpisodesCount || 0));
  const castLiveSpacesCount = Math.max(0, Math.floor(counts.castLiveSpacesCount || 0));
  const recordingsCount = Math.max(0, Math.floor(counts.recordingsCount || 0));

  const itemCount = linksCount + talkIdsCount + castChannelsCount + castEpisodesCount + castLiveSpacesCount + recordingsCount;
  const hasActivity = itemCount > 0;
  const lastActivityAt = toIsoOrNull(counts.lastActivityAt);

  const requested = String(counts.requestedServiceId || '').trim().toLowerCase();
  const serviceId = requested || 'vzrtc';

  const highlights: RtcInternalSummaryHighlight[] = [];
  if (roomLinksCount > 0 || linksCount > 0) {
    const count = roomLinksCount || linksCount;
    highlights.push({
      label: 'Ruang & Tautan',
      labelId: 'Ruang & Tautan',
      labelEn: 'Rooms & Links',
      value: `${count} ruang${counts.recentLinkTitle ? ` · ${counts.recentLinkTitle}` : ''}`,
    });
  }
  if (talkIdsCount > 0) {
    highlights.push({
      label: 'Kontak VZ Talk',
      labelId: 'Kontak VZ Talk',
      labelEn: 'VZ Talk IDs',
      value: counts.recentTalkId ? `${talkIdsCount} ID · ${counts.recentTalkId}` : `${talkIdsCount} ID aktif`,
    });
  }
  if (castChannelsCount > 0 || castEpisodesCount > 0 || castLiveSpacesCount > 0) {
    const parts: string[] = [];
    if (castChannelsCount > 0) parts.push(`${castChannelsCount} channel`);
    if (castEpisodesCount > 0) parts.push(`${castEpisodesCount} episode`);
    if (castLiveSpacesCount > 0) parts.push(`${castLiveSpacesCount} live`);
    highlights.push({
      label: 'Siaran VZ Cast',
      labelId: 'Siaran VZ Cast',
      labelEn: 'VZ Cast Activity',
      value: parts.join(' · ') + (counts.recentChannelName ? ` (${counts.recentChannelName})` : ''),
    });
  }
  if (recordingsCount > 0) {
    highlights.push({
      label: 'Rekaman Rapat',
      labelId: 'Rekaman Rapat',
      labelEn: 'Saved Recordings',
      value: `${recordingsCount} rekaman`,
    });
  }

  let headline: string;
  let summaryId: string;
  let summaryEn: string;

  if (!hasActivity) {
    headline = 'Belum ada ruang, siaran, atau ID VZ Talk terdaftar.';
    summaryId = 'Akun VZ Anda siap digunakan di VZ Talk, VZ Room, dan VZ Cast. Belum ada ruang atau siaran tersimpan.';
    summaryEn = 'Your VZ Account is ready for VZ Talk, VZ Room, and VZ Cast. No rooms or broadcasts saved yet.';
    highlights.push({
      label: 'Status Layanan',
      labelId: 'Status Layanan',
      labelEn: 'Service Status',
      value: 'Terhubung · Siap digunakan',
    });
  } else {
    const segmentsId: string[] = [];
    const segmentsEn: string[] = [];
    if (linksCount > 0) {
      segmentsId.push(`${linksCount} tautan ruang`);
      segmentsEn.push(`${linksCount} room link${linksCount > 1 ? 's' : ''}`);
    }
    if (talkIdsCount > 0) {
      segmentsId.push(`${talkIdsCount} ID Talk`);
      segmentsEn.push(`${talkIdsCount} Talk ID${talkIdsCount > 1 ? 's' : ''}`);
    }
    if (castChannelsCount > 0 || castEpisodesCount > 0 || castLiveSpacesCount > 0) {
      const castTotal = castChannelsCount + castEpisodesCount + castLiveSpacesCount;
      segmentsId.push(`${castTotal} aset Cast`);
      segmentsEn.push(`${castTotal} Cast asset${castTotal > 1 ? 's' : ''}`);
    }
    if (recordingsCount > 0) {
      segmentsId.push(`${recordingsCount} rekaman`);
      segmentsEn.push(`${recordingsCount} recording${recordingsCount > 1 ? 's' : ''}`);
    }

    headline = `Aktif: ${segmentsId.join(', ')}.`;
    summaryId = `Tercatat ${segmentsId.join(', ')} yang tertaut dengan Akun VZ Anda di ekosistem VZ RTC.`;
    summaryEn = `Active across VZ RTC with ${segmentsEn.join(', ')} linked to your VZ Account.`;
  }

  return {
    ok: true,
    serviceId,
    status: 'active',
    connected: true,
    hasActivity,
    headline,
    summaryId,
    summaryEn,
    itemCount,
    lastActivityAt,
    highlights: highlights.slice(0, 4),
  };
}
