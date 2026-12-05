import type { LinkVisibility } from '../types/rtc';

export const ROOM_RECORDING_RETENTION_DAYS = 7;
export const ROOM_RECORDING_RETENTION_MS = ROOM_RECORDING_RETENTION_DAYS * 24 * 60 * 60 * 1000;
export const MAX_MEDIA_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB safe single-request Worker/R2 cap

export interface MediaUploadValidationResult {
  valid: boolean;
  reason?: string;
  normalizedMime: string;
  extension: string;
  castFormat: 'OPUS' | 'M4A' | 'MP3';
}

export interface CompanionCastLinkState {
  visibility: LinkVisibility;
  isActive: boolean;
  isRevoked?: boolean;
  expiresAt?: string | null;
  ownerSub?: string | null;
  ownerEmail?: string | null;
  hasPin?: boolean;
  requireKey?: boolean;
  allowedEmails?: string[];
  accessMode?: string;
}

export interface DirectCastAccessDecision {
  status: 'allowed' | 'requires_gate' | 'disabled' | 'expired' | 'not_found';
  allowed: boolean;
  isOwner: boolean;
  httpStatus: 200 | 403 | 404 | 410;
  reason?: string;
}

/**
 * Computes the exact 7-day automatic deletion timestamp (ISO 8601) for a VZ Room recording.
 */
export function computeRoomRecordingExpiry(createdAtIso: string): string {
  const createdMs = Date.parse(createdAtIso);
  const baseMs = Number.isFinite(createdMs) ? createdMs : Date.now();
  return new Date(baseMs + ROOM_RECORDING_RETENTION_MS).toISOString();
}

/**
 * Checks whether a temporary VZ Room recording has passed its 7-day retention window.
 */
export function isRecordingExpired(
  expiresAtIso: string | null | undefined,
  nowMs = Date.now()
): boolean {
  if (!expiresAtIso) return false;
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) return false;
  return nowMs >= expMs;
}

/**
 * Formats a concise human-readable Indonesian countdown for a 7-day Room recording.
 */
export function formatRemainingRetention(
  expiresAtIso: string | null | undefined,
  nowMs = Date.now()
): string {
  if (!expiresAtIso) return 'Maks. 7 hari';
  const expMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expMs)) return 'Maks. 7 hari';
  const diffMs = expMs - nowMs;
  if (diffMs <= 0) return 'Kedaluwarsa';

  const totalHours = Math.floor(diffMs / (60 * 60 * 1000));
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;

  if (days >= 1) {
    return hours > 0 ? `Sisa ${days} hari ${hours} jam` : `Sisa ${days} hari`;
  }
  if (hours >= 1) {
    return `Sisa ${hours} jam`;
  }
  const mins = Math.max(1, Math.floor(diffMs / (60 * 1000)));
  return `Sisa ${mins} menit`;
}

/**
 * Validates audio/video media uploads for VZ Cast (episodes & live recordings) and VZ Room (7-day recordings).
 */
export function validateMediaUploadMeta(
  kind: 'cast_audio' | 'room_recording',
  rawMimeType: string,
  sizeBytes: number
): MediaUploadValidationResult {
  const normalizedMime = (rawMimeType || '').split(';')[0].trim().toLowerCase();

  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return {
      valid: false,
      reason: 'Berkas media kosong atau tidak terbaca.',
      normalizedMime,
      extension: 'webm',
      castFormat: 'OPUS',
    };
  }

  if (sizeBytes > MAX_MEDIA_UPLOAD_BYTES) {
    return {
      valid: false,
      reason: 'Ukuran berkas melebihi batas unggahan maksimum 100 MB.',
      normalizedMime,
      extension: 'webm',
      castFormat: 'OPUS',
    };
  }

  if (kind === 'cast_audio') {
    if (normalizedMime === 'audio/mpeg' || normalizedMime === 'audio/mp3') {
      return { valid: true, normalizedMime: 'audio/mpeg', extension: 'mp3', castFormat: 'MP3' };
    }
    if (
      normalizedMime === 'audio/mp4' ||
      normalizedMime === 'audio/x-m4a' ||
      normalizedMime === 'audio/aac'
    ) {
      return { valid: true, normalizedMime: 'audio/mp4', extension: 'm4a', castFormat: 'M4A' };
    }
    if (normalizedMime === 'audio/ogg' || normalizedMime === 'audio/opus') {
      return { valid: true, normalizedMime: 'audio/ogg', extension: 'ogg', castFormat: 'OPUS' };
    }
    if (normalizedMime === 'audio/webm' || normalizedMime === 'video/webm') {
      return { valid: true, normalizedMime: 'audio/webm', extension: 'webm', castFormat: 'OPUS' };
    }
    if (normalizedMime === 'audio/wav' || normalizedMime === 'audio/x-wav') {
      return { valid: true, normalizedMime: 'audio/wav', extension: 'wav', castFormat: 'MP3' };
    }
    return {
      valid: false,
      reason: 'Format audio belum didukung. Gunakan MP3, M4A, OGG/OPUS, WEBM, atau WAV.',
      normalizedMime,
      extension: 'webm',
      castFormat: 'OPUS',
    };
  }

  // kind === 'room_recording'
  if (normalizedMime === 'video/webm' || normalizedMime === 'audio/webm') {
    return { valid: true, normalizedMime, extension: 'webm', castFormat: 'OPUS' };
  }
  if (normalizedMime === 'video/mp4' || normalizedMime === 'audio/mp4') {
    return { valid: true, normalizedMime, extension: 'mp4', castFormat: 'M4A' };
  }
  if (normalizedMime === 'audio/ogg') {
    return { valid: true, normalizedMime: 'audio/ogg', extension: 'ogg', castFormat: 'OPUS' };
  }

  return {
    valid: false,
    reason: 'Format rekaman rapat tidak didukung. Gunakan WebM atau MP4.',
    normalizedMime,
    extension: 'webm',
    castFormat: 'OPUS',
  };
}

/**
 * Filters public VZ Cast directory items (episodes, live spaces, RSS 2.0) by cross-checking BOTH
 * the item's own visibility AND its companion `cast_links` record (if present).
 * Guarantees that changing a link from `public` -> `private`/`unlisted`, deactivating, or revoking
 * immediately removes the item from public listings and feeds.
 */
export function filterSynchronizedPublicCastItems<
  T extends { slug: string; visibility: LinkVisibility },
>(items: T[], companionLinksBySlug: Map<string, CompanionCastLinkState>): T[] {
  return items.filter((item) => {
    if (item.visibility !== 'public') return false;
    const link = companionLinksBySlug.get(item.slug);
    if (!link) return true;
    if (link.isRevoked) return false;
    if (!link.isActive) return false;
    if (link.visibility !== 'public') return false;
    if (link.expiresAt && isRecordingExpired(link.expiresAt)) return false;
    return true;
  });
}

/**
 * Authoritative access-control evaluator for direct VZ Cast episode/space/media requests.
 * Enforces Auth0 owner identity, tombstone 404, disabled 403, expiry 410, and private gate protection.
 */
export function evaluateDirectCastAccess(
  item: {
    visibility: LinkVisibility;
    ownerSub?: string | null;
  },
  companionLink: CompanionCastLinkState | null | undefined,
  verifiedUser: { sub: string; email?: string | null } | null | undefined,
  options?: {
    hasValidGateGrant?: boolean;
    nowMs?: number;
  }
): DirectCastAccessDecision {
  const nowMs = options?.nowMs ?? Date.now();
  const userSub = (verifiedUser?.sub || '').trim();
  const userEmail = (verifiedUser?.email || '').trim().toLowerCase();

  const itemOwnerSub = (item.ownerSub || '').trim();
  const linkOwnerSub = (companionLink?.ownerSub || '').trim();
  const linkOwnerEmail = (companionLink?.ownerEmail || '').trim().toLowerCase();

  const isOwner = Boolean(
    userSub &&
      ((itemOwnerSub && userSub === itemOwnerSub) ||
        (linkOwnerSub && userSub === linkOwnerSub) ||
        (linkOwnerEmail && userEmail && userEmail === linkOwnerEmail))
  );

  if (companionLink?.isRevoked) {
    return {
      status: 'not_found',
      allowed: false,
      isOwner,
      httpStatus: 404,
      reason: 'Tautan atau episode yang Anda cari tidak ditemukan (404).',
    };
  }

  if (companionLink && !companionLink.isActive) {
    if (isOwner) {
      return { status: 'allowed', allowed: true, isOwner: true, httpStatus: 200 };
    }
    return {
      status: 'disabled',
      allowed: false,
      isOwner: false,
      httpStatus: 403,
      reason: 'Tautan episode ini sedang dinonaktifkan sementara oleh pemiliknya.',
    };
  }

  if (companionLink?.expiresAt && isRecordingExpired(companionLink.expiresAt, nowMs)) {
    if (isOwner) {
      return { status: 'allowed', allowed: true, isOwner: true, httpStatus: 200 };
    }
    return {
      status: 'expired',
      allowed: false,
      isOwner: false,
      httpStatus: 410,
      reason: 'Masa berlaku tautan episode ini telah berakhir.',
    };
  }

  const effectiveVisibility: LinkVisibility = companionLink?.visibility ?? item.visibility;
  const requiresGate =
    effectiveVisibility === 'private' ||
    Boolean(companionLink?.requireKey) ||
    Boolean(companionLink?.hasPin);

  if (!requiresGate) {
    return {
      status: 'allowed',
      allowed: true,
      isOwner,
      httpStatus: 200,
    };
  }

  if (isOwner || options?.hasValidGateGrant) {
    return {
      status: 'allowed',
      allowed: true,
      isOwner,
      httpStatus: 200,
    };
  }

  // Allowlist email check for verified Auth0 users without needing extra gate submission
  if (
    userEmail &&
    companionLink?.allowedEmails &&
    companionLink.allowedEmails.length > 0 &&
    !companionLink.requireKey &&
    !companionLink.hasPin &&
    companionLink.allowedEmails.includes(userEmail)
  ) {
    return {
      status: 'allowed',
      allowed: true,
      isOwner: false,
      httpStatus: 200,
    };
  }

  // Private SSO-only (no PIN, no key, no allowlist) -> any verified Auth0 user is allowed
  if (
    userSub &&
    effectiveVisibility === 'private' &&
    companionLink?.accessMode === 'sso_only' &&
    !companionLink.requireKey &&
    !companionLink.hasPin &&
    (!companionLink.allowedEmails || companionLink.allowedEmails.length === 0)
  ) {
    return {
      status: 'allowed',
      allowed: true,
      isOwner: false,
      httpStatus: 200,
    };
  }

  return {
    status: 'requires_gate',
    allowed: false,
    isOwner: false,
    httpStatus: 403,
    reason: 'Episode ini bersifat pribadi. Verifikasi akun, PIN, atau kunci undangan Anda terlebih dahulu.',
  };
}

/**
 * Checks whether an episode/space can safely expose its title/description in public SSR HTML metadata.
 * Private or revoked items MUST NEVER leak titles or descriptions to crawlers / OG cards.
 */
export function canExposeInPublicSsrMeta(
  visibility: LinkVisibility | null | undefined,
  companionLink?: { visibility?: LinkVisibility; isActive?: boolean; isRevoked?: boolean } | null
): boolean {
  if (visibility !== 'public') return false;
  if (!companionLink) return true;
  if (companionLink.isRevoked) return false;
  if (companionLink.isActive === false) return false;
  if (companionLink.visibility && companionLink.visibility !== 'public') return false;
  return true;
}

export interface SharedRecordingAccessDecision {
  status: 'allowed' | 'requires_pin' | 'not_found';
  allowed: boolean;
  isOwner: boolean;
  isExpired: boolean;
  httpStatus: 200 | 403 | 404;
  robotsHeader: 'noindex, nofollow';
  reason?: string;
}

/**
 * Evaluates access to a 7-day temporary cloud recording (/rec/:recordingId).
 * - If expired (>= 7 days), ALWAYS returns 404 File Not Found (and triggers R2/D1 cleanup).
 * - If visibility === 'private', ONLY the authenticated owner (matching ownerSub) can access;
 *   everyone else receives 404 File Not Found so private recordings cannot be enumerated.
 * - If visibility === 'unlisted' (shared link), ALWAYS enforces `noindex, nofollow`.
 *   If hasPin is true and caller is neither owner nor holds a verified PIN grant, returns 403 `requires_pin`.
 */
export function evaluateSharedRecordingAccess(
  recording: {
    ownerSub: string;
    visibility: 'private' | 'unlisted' | 'public';
    hasPin: boolean;
    expiresAt: string | null | undefined;
  } | null | undefined,
  verifiedUserSub?: string | null,
  options?: {
    hasValidPinGrant?: boolean;
    nowMs?: number;
  }
): SharedRecordingAccessDecision {
  const robotsHeader = 'noindex, nofollow' as const;
  if (!recording) {
    return {
      status: 'not_found',
      allowed: false,
      isOwner: false,
      isExpired: false,
      httpStatus: 404,
      robotsHeader,
      reason: 'Rekaman tidak ditemukan atau telah melewati batas penyimpanan 7 hari (404).',
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  if (isRecordingExpired(recording.expiresAt, nowMs)) {
    return {
      status: 'not_found',
      allowed: false,
      isOwner: false,
      isExpired: true,
      httpStatus: 404,
      robotsHeader,
      reason: 'Rekaman ini telah melewati masa simpan 7 hari dan otomatis dihapus dari server (404).',
    };
  }

  const callerSub = (verifiedUserSub || '').trim();
  const isOwner = Boolean(callerSub && recording.ownerSub && callerSub === recording.ownerSub.trim());

  if (recording.visibility === 'private') {
    if (isOwner) {
      return {
        status: 'allowed',
        allowed: true,
        isOwner: true,
        isExpired: false,
        httpStatus: 200,
        robotsHeader,
      };
    }
    return {
      status: 'not_found',
      allowed: false,
      isOwner: false,
      isExpired: false,
      httpStatus: 404,
      robotsHeader,
      reason: 'Rekaman ini bersifat pribadi atau tidak ditemukan (404).',
    };
  }

  // visibility === 'unlisted' (shared link with noindex, nofollow)
  if (recording.hasPin && !isOwner && !options?.hasValidPinGrant) {
    return {
      status: 'requires_pin',
      allowed: false,
      isOwner: false,
      isExpired: false,
      httpStatus: 403,
      robotsHeader,
      reason: 'Masukkan Kode PIN dari penyelenggara untuk membuka atau mengunduh rekaman 7 hari ini.',
    };
  }

  return {
    status: 'allowed',
    allowed: true,
    isOwner,
    isExpired: false,
    httpStatus: 200,
    robotsHeader,
  };
}

/**
 * Builds a clean download filename for a local or 7-day cloud recording.
 */
export function buildRecordingFilename(
  slugOrTitle: string,
  mimeType: string,
  captureMode: 'audio_only' | 'screen_video' = 'audio_only'
): string {
  const safeBase =
    (slugOrTitle || 'rekaman-vz')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'rekaman-vz';
  const ext = (mimeType || '').toLowerCase().includes('mp4') ? 'mp4' : 'webm';
  const suffix = captureMode === 'screen_video' || (mimeType || '').startsWith('video/') ? 'layar' : 'audio';
  return `${safeBase}-rekaman-${suffix}.${ext}`;
}

