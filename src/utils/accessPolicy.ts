import type { AccessMode, LinkAccessKey, LinkVisibility, ServiceType } from '../types/rtc';
import { matchesUnifiedAllowlist, parseUnifiedAllowlistEntries } from './talkIdPolicy';

export interface AccessPolicySpec {
  service: ServiceType;
  visibility: LinkVisibility;
  accessMode: AccessMode;
  hasPin: boolean;
  waitingRoomEnabled: boolean;
  allowedEmails: string[];
  isActive: boolean;
  isRevoked?: boolean;
  requireKey?: boolean;
  accessKeys?: LinkAccessKey[];
  expiresAt: string | null;
}

export interface AccessEvaluationInput {
  isAuthenticated: boolean;
  userEmail?: string | null;
  userActiveTalkIds?: string[];
  guestNickname?: string;
  pinValid?: boolean;
  accessKey?: string;
  now?: Date;
}

export type AccessDecisionStatus =
  | 'allowed'
  | 'waiting_room'
  | 'require_auth'
  | 'require_nickname'
  | 'require_pin'
  | 'invalid_pin'
  | 'require_key'
  | 'invalid_key'
  | 'key_exhausted'
  | 'not_in_allowlist'
  | 'revoked'
  | 'inactive'
  | 'expired';

export interface AccessDecision {
  status: AccessDecisionStatus;
  allowed: boolean;
  reason: string;
  matchedAccessKey?: string;
  matchedAllowlistBy?: 'email' | 'talk_id';
  matchedAllowlistValue?: string;
}

/**
 * Determines whether a given link requires Auth0 SSO login before entry.
 * Rules confirmed with product owner:
 * 1. VZ Talk (1:1): ALWAYS requires Auth0 login for both caller & callee (Google Duo model).
 * 2. VZ Room & VZ Cast:
 *    - Public & Unlisted: Guests allowed (with Nickname for Room).
 *    - Private with PIN or Waiting Room (and no Allowlist): Guests allowed (Zoom/Meet/Teams hybrid).
 *    - Private with SSO-Only or Email/Talk-ID Allowlist: Auth0 login strictly required.
 */
export function doesLinkRequireAuth(
  spec: Pick<
    AccessPolicySpec,
    'service' | 'visibility' | 'accessMode' | 'hasPin' | 'waitingRoomEnabled' | 'allowedEmails'
  >
): boolean {
  if (spec.service === 'talk') {
    return true;
  }
  if (spec.visibility !== 'private') {
    return false;
  }
  if (spec.accessMode === 'allowlist' || spec.allowedEmails.length > 0) {
    return true;
  }
  if (spec.accessMode === 'sso_only') {
    return true;
  }
  // Private link protected by PIN or Waiting Room allows guests (Zoom / Meet / Teams hybrid)
  if (
    spec.accessMode === 'pin' ||
    spec.accessMode === 'waiting_room' ||
    spec.hasPin ||
    spec.waitingRoomEnabled
  ) {
    return false;
  }
  return true;
}

/**
 * Evaluates whether a caller/visitor may enter a managed link, wait in Waiting Room,
 * or must authenticate / provide a PIN / provide a Nickname / provide a One-Time Key (?key=...).
 */
export function evaluateLinkAccess(
  spec: AccessPolicySpec,
  input: AccessEvaluationInput
): AccessDecision {
  if (spec.isRevoked) {
    return {
      status: 'revoked',
      allowed: false,
      reason:
        'Tautan ini telah dicabut secara permanen (revoked) oleh penyelenggara dan diganti dengan tautan baru.',
    };
  }

  if (!spec.isActive) {
    return {
      status: 'inactive',
      allowed: false,
      reason: 'Tautan ini telah dinonaktifkan oleh pemiliknya.',
    };
  }

  if (spec.expiresAt) {
    const nowMs = (input.now ?? new Date()).getTime();
    const expMs = Date.parse(spec.expiresAt);
    if (!Number.isNaN(expMs) && nowMs > expMs) {
      return {
        status: 'expired',
        allowed: false,
        reason: 'Masa berlaku tautan ini telah berakhir.',
      };
    }
  }

  // Evaluate One-Time / Quota-Limited Link Access Key (?key=pk_...)
  const submittedKey = (input.accessKey || '').trim();
  const configuredKeys = Array.isArray(spec.accessKeys) ? spec.accessKeys : [];
  let matchedKeyRecord: LinkAccessKey | undefined;

  if (submittedKey) {
    matchedKeyRecord = configuredKeys.find((k) => k.key === submittedKey);
    if (!matchedKeyRecord || matchedKeyRecord.isRevoked) {
      return {
        status: 'invalid_key',
        allowed: false,
        reason: 'Kunci akses tautan (?key=) tidak valid atau telah dicabut oleh penyelenggara.',
      };
    }
    if (matchedKeyRecord.expiresAt) {
      const keyExpMs = Date.parse(matchedKeyRecord.expiresAt);
      const nowMs = (input.now ?? new Date()).getTime();
      if (!Number.isNaN(keyExpMs) && nowMs > keyExpMs) {
        return {
          status: 'invalid_key',
          allowed: false,
          reason: 'Masa berlaku kunci akses undangan (?key=) ini telah berakhir.',
        };
      }
    }
    if (matchedKeyRecord.usedCount >= matchedKeyRecord.maxUses) {
      return {
        status: 'key_exhausted',
        allowed: false,
        reason: `Kunci akses undangan ini sudah mencapai batas kuota pemakaian (${matchedKeyRecord.usedCount}/${matchedKeyRecord.maxUses} kali) dan telah hangus.`,
      };
    }
  } else if (spec.requireKey) {
    return {
      status: 'require_key',
      allowed: false,
      reason:
        'Ruang ini mewajibkan Kunci Tautan Undangan (?key=). Buka melalui tautan undangan khusus yang diberikan penyelenggara.',
    };
  }

  const requiresAuth = doesLinkRequireAuth(spec);
  if (requiresAuth && !input.isAuthenticated) {
    return {
      status: 'require_auth',
      allowed: false,
      reason:
        spec.service === 'talk'
          ? 'Panggilan 1:1 VZ Talk mewajibkan login akun vz.gay (Auth0 SSO) untuk kedua pihak.'
          : 'Tautan pribadi ini mewajibkan login akun vz.gay (Auth0 SSO).',
    };
  }

  // Unified Allowlist check: matches EITHER SSO email OR any active VZ Talk ID owned by this Auth0 account!
  let matchedAllowlistBy: 'email' | 'talk_id' | undefined;
  let matchedAllowlistValue: string | undefined;
  if (spec.visibility === 'private' && (spec.accessMode === 'allowlist' || spec.allowedEmails.length > 0)) {
    const match = matchesUnifiedAllowlist(spec.allowedEmails, input.userEmail, input.userActiveTalkIds);
    if (!match.matched) {
      return {
        status: 'not_in_allowlist',
        allowed: false,
        reason:
          'Email SSO maupun VZ Talk ID aktif akun Anda belum terdaftar dalam daftar undangan (Allowlist) ruang ini.',
      };
    }
    matchedAllowlistBy = match.matchedBy;
    matchedAllowlistValue = match.matchedValue;
  }

  // Guest nickname requirement for VZ Room
  if (spec.service === 'room' && !input.isAuthenticated) {
    const nick = (input.guestNickname || '').trim();
    if (nick.length < 2) {
      return {
        status: 'require_nickname',
        allowed: false,
        reason: 'Masukkan nama panggilan (minimal 2 karakter) untuk bergabung sebagai tamu.',
      };
    }
  }

  // PIN verification for PIN-protected private links (a valid unexhausted personal ?key= also satisfies PIN gate)
  if (spec.visibility === 'private' && (spec.accessMode === 'pin' || spec.hasPin) && !matchedKeyRecord) {
    if (input.pinValid === undefined) {
      return {
        status: 'require_pin',
        allowed: false,
        reason: 'Masukkan kode PIN akses yang diberikan oleh penyelenggara.',
      };
    }
    if (!input.pinValid) {
      return {
        status: 'invalid_pin',
        allowed: false,
        reason: 'Kode PIN tidak sesuai. Periksa kembali kode dari penyelenggara.',
      };
    }
  }

  // Waiting Room check (host/moderator approval required before entering active stage)
  if (
    spec.service === 'room' &&
    spec.visibility === 'private' &&
    (spec.accessMode === 'waiting_room' || spec.waitingRoomEnabled)
  ) {
    return {
      status: 'waiting_room',
      allowed: false,
      reason: 'Menunggu persetujuan Host/Moderator di Ruang Tunggu.',
      matchedAccessKey: matchedKeyRecord?.key,
      matchedAllowlistBy,
      matchedAllowlistValue,
    };
  }

  return {
    status: 'allowed',
    allowed: true,
    reason: 'Akses disetujui.',
    matchedAccessKey: matchedKeyRecord?.key,
    matchedAllowlistBy,
    matchedAllowlistValue,
  };
}

/**
 * Only items explicitly marked as 'public' appear in Public Directories and Podcast 2.0 RSS feeds.
 */
export function filterPublicDirectoryItems<T extends { visibility: LinkVisibility }>(items: T[]): T[] {
  return items.filter((item) => item.visibility === 'public');
}

/**
 * Normalizes comma/newline separated allowlist entries into deduplicated lowercase emails AND canonical VZ Talk IDs.
 */
export function parseAllowlistEmails(raw: string): string[] {
  return parseUnifiedAllowlistEntries(raw);
}

