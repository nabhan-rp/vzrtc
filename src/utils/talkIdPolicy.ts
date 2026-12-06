import type { TalkIdRecord, TalkIdStyle } from '../types/rtc';

/**
 * VZ Talk ID Combinatorial Math & Anti-Exhaustion Policy:
 * - Up to 5 concurrent active Talk IDs per Auth0 SSO account (e.g., Family, Public VZ Room, Close Friends).
 * - Revoked IDs become permanent Tombstones bound to owner_sub so no other user can ever hijack them.
 * - BB PIN style (VZ-XXXX-XXXX): 32 unambiguous symbols (no 0/O/1/I), 8 chars = 32^8 = 1,099,511,627,776 combinations.
 * - Zangi Number style (XXX-XXX-XXXX): 10 decimal digits starting with 2..9 = 8 * 10^9 = 8,000,000,000 combinations.
 * - Lifetime account cap (25 total active + tombstone records) prevents single-account keyspace griefing.
 */
export const MAX_ACTIVE_TALK_IDS_PER_ACCOUNT = 5;
export const MAX_LIFETIME_TALK_IDS_PER_ACCOUNT = 25;

export const BB_PIN_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ'; // 32 symbols
export const BB_PIN_COMBINATIONS = Math.pow(BB_PIN_ALPHABET.length, 8); // 1,099,511,627,776
export const ZANGI_NUMBER_COMBINATIONS = 8_000_000_000; // 8 * 10^9

const BB_PIN_REGEX = /^VZ-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;
const ZANGI_REGEX = /^[2-9]\d{2}-\d{3}-\d{4}$/;

function fillRandomBytes(length: number): Uint8Array {
  const buf = new Uint8Array(length);
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < length; i++) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return buf;
}

/**
 * Generates a cryptographically uniform VZ Talk ID in either BlackBerry PIN or Zangi 10-digit format.
 */
export function generateTalkIdCode(
  style: TalkIdStyle,
  randomByteProvider: (len: number) => Uint8Array = fillRandomBytes
): string {
  if (style === 'bb_pin') {
    const bytes = randomByteProvider(8);
    let chars = '';
    for (let i = 0; i < 8; i++) {
      // 256 is an exact multiple of 32 (256 / 32 = 8), so bitmasking & 31 is 100% modulo-bias free!
      chars += BB_PIN_ALPHABET[bytes[i] & 31];
    }
    return `VZ-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
  }

  // Zangi 10-digit number: first digit 2..9 (8 choices), remaining 9 digits 0..9 (rejection sampled for uniformity)
  let digits = '';
  while (digits.length < 10) {
    const chunk = randomByteProvider(16);
    for (let i = 0; i < chunk.length && digits.length < 10; i++) {
      const b = chunk[i];
      if (digits.length === 0) {
        // 8 choices (2..9): 256 % 8 === 0 -> bias-free
        digits += String(2 + (b & 7));
      } else if (b < 250) {
        // 250 is a multiple of 10 -> bias-free
        digits += String(b % 10);
      }
    }
  }
  return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6, 10)}`;
}

/**
 * Canonicalizes user input into strict VZ-XXXX-XXXX or XXX-XXX-XXXX format. Returns null if invalid.
 */
export function normalizeTalkIdCode(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  if (!trimmed) return null;

  // Try Zangi 10-digit format (strip spaces, hyphens, dots)
  const digitsOnly = trimmed.replace(/[\s.-]+/g, '');
  if (/^[2-9]\d{9}$/.test(digitsOnly)) {
    return `${digitsOnly.slice(0, 3)}-${digitsOnly.slice(3, 6)}-${digitsOnly.slice(6, 10)}`;
  }

  // Try BlackBerry PIN format (optional leading VZ / VZ-)
  let alnum = trimmed.replace(/[\s-]+/g, '');
  if (alnum.startsWith('VZ')) {
    alnum = alnum.slice(2);
  }
  if (/^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{8}$/.test(alnum)) {
    return `VZ-${alnum.slice(0, 4)}-${alnum.slice(4, 8)}`;
  }

  return null;
}

export function detectTalkIdStyle(raw: string): TalkIdStyle | null {
  const norm = normalizeTalkIdCode(raw);
  if (!norm) return null;
  if (BB_PIN_REGEX.test(norm)) return 'bb_pin';
  if (ZANGI_REGEX.test(norm)) return 'zangi_number';
  return null;
}

export function isValidTalkIdCode(raw: string): boolean {
  return detectTalkIdStyle(raw) !== null;
}

export interface TalkIdMutationDecision {
  allowed: boolean;
  reason?: string;
}

export function evaluateTalkIdCreation(
  ownerRecords: ReadonlyArray<Pick<TalkIdRecord, 'status'>>
): TalkIdMutationDecision {
  const activeCount = ownerRecords.filter((r) => r.status === 'active').length;
  if (activeCount >= MAX_ACTIVE_TALK_IDS_PER_ACCOUNT) {
    return {
      allowed: false,
      reason: `Batas maksimal ${MAX_ACTIVE_TALK_IDS_PER_ACCOUNT} VZ Talk ID aktif secara bersamaan telah tercapai. Cabut salah satu ID yang tidak terpakai terlebih dahulu.`,
    };
  }
  if (ownerRecords.length >= MAX_LIFETIME_TALK_IDS_PER_ACCOUNT) {
    return {
      allowed: false,
      reason: `Batas kuota riwayat tombstone akun (${MAX_LIFETIME_TALK_IDS_PER_ACCOUNT} ID) telah tercapai untuk menjaga ruang kombinasi global. Aktifkan kembali (Reuse) salah satu ID lama Anda.`,
    };
  }
  return { allowed: true };
}

export function evaluateTalkIdReuse(
  record: Pick<TalkIdRecord, 'ownerSub' | 'status'>,
  requesterSub: string,
  ownerActiveCount: number
): TalkIdMutationDecision {
  if (record.ownerSub !== requesterSub) {
    return {
      allowed: false,
      reason: 'VZ Talk ID ini terkunci permanen oleh Tombstone pemilik aslinya dan tidak dapat diklaim oleh akun lain.',
    };
  }
  if (record.status === 'active') {
    return {
      allowed: false,
      reason: 'VZ Talk ID ini sudah dalam status aktif.',
    };
  }
  if (ownerActiveCount >= MAX_ACTIVE_TALK_IDS_PER_ACCOUNT) {
    return {
      allowed: false,
      reason: `Anda sudah memiliki ${MAX_ACTIVE_TALK_IDS_PER_ACCOUNT} VZ Talk ID aktif. Cabut salah satu ID aktif sebelum mengaktifkan kembali ID ini.`,
    };
  }
  return { allowed: true };
}

/**
 * Parses a mixed Room/Talk/Cast Allowlist containing SSO emails AND/OR VZ Talk IDs (BB PIN or Zangi Number).
 */
export function parseUnifiedAllowlistEntries(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    // 1. Check valid email
    const lowerEmail = trimmed.toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(lowerEmail)) {
      if (!seen.has(lowerEmail)) {
        seen.add(lowerEmail);
        result.push(lowerEmail);
      }
      continue;
    }

    // 2. Check valid VZ Talk ID (BB PIN or Zangi Number)
    const normalizedTalkId = normalizeTalkIdCode(trimmed);
    if (normalizedTalkId && !seen.has(normalizedTalkId)) {
      seen.add(normalizedTalkId);
      result.push(normalizedTalkId);
    }
  }
  return result;
}

export function matchesUnifiedAllowlist(
  allowedEntries: ReadonlyArray<string>,
  userEmail?: string | null,
  userActiveTalkIds?: ReadonlyArray<string>
): { matched: boolean; matchedBy?: 'email' | 'talk_id'; matchedValue?: string } {
  if (allowedEntries.length === 0) return { matched: false };

  const allowedEmails = new Set<string>();
  const allowedTalkIds = new Set<string>();

  for (const entry of allowedEntries) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const talkId = normalizeTalkIdCode(trimmed);
    if (talkId) {
      allowedTalkIds.add(talkId);
    } else {
      allowedEmails.add(trimmed.toLowerCase());
    }
  }

  const cleanEmail = (userEmail || '').trim().toLowerCase();
  if (cleanEmail && allowedEmails.has(cleanEmail)) {
    return { matched: true, matchedBy: 'email', matchedValue: cleanEmail };
  }

  if (Array.isArray(userActiveTalkIds)) {
    for (const rawId of userActiveTalkIds) {
      const norm = normalizeTalkIdCode(rawId);
      if (norm && allowedTalkIds.has(norm)) {
        return { matched: true, matchedBy: 'talk_id', matchedValue: norm };
      }
    }
  }

  return { matched: false };
}

export function buildTalkIdCallRoomSlug(normalizedTalkCode: string): string {
  // Deterministic private Talk signaling room slug derived from the Talk ID (never exposes email)
  return `tid-${normalizedTalkCode.toLowerCase()}`;
}
