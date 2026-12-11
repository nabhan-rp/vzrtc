import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import {
  ALLOWED_RTC_AI_MODEL_IDS,
  buildRtcAiCacheKey,
  buildRtcAiMessages,
  DEFAULT_RTC_AI_MODEL,
  isValidRtcAiTaskType,
  matchDirectoryRecommendations,
  parseCastShowNotesFromAi,
  parseRoomPollDraftFromAi,
  resolveAllowedRtcAiModel,
  RTC_AI_CACHE_TTL_SEC,
  RTC_AI_MODELS,
  type RtcAiRequestPayload,
} from './src/utils/rtcAiCatalog';
import {
  mergeGuestAndCloudThreads,
  sanitizeThreadForStorage,
  sortRtcAiThreads,
  type RtcAiChatThread,
  type RtcAiServiceScope,
} from './src/utils/rtcAiMemory';
import {
  classifyUsAqi,
  estimateVirtualMeetingCarbonSavings,
  INDONESIAN_GRID_REGIONS,
  resolveGridRegionById,
  type CommuteTransportMode,
} from './src/utils/pwaEcoTelemetry';
import {
  doesLinkRequireAuth,
  evaluateLinkAccess,
  filterPublicDirectoryItems,
  parseAllowlistEmails,
} from './src/utils/accessPolicy';
import {
  buildSubdomainWebManifest,
  renderAppIconSvg,
  renderOgCardSvg,
  resolveRtcAppIdentity,
} from './src/utils/ogSvgGenerator';
import {
  generateRandomSlug,
  normalizeRoomCode,
  resolveAppRoute,
} from './src/utils/routing';
import {
  buildLlmsDiscoveryText,
  buildMultiSubdomainSitemapXml,
  buildRobotsTxt,
  computeRtcSeoMetadata,
  injectSsrSeoIntoHtml,
} from './src/utils/seoManager';
import {
  canOwnerReclaimTombstone,
  generatePersonalAccessKeys,
  NEUTRAL_SLUG_CONFLICT_MESSAGE,
  NEUTRAL_SLUG_NOT_FOUND_MESSAGE,
  normalizeRevocationReason,
} from './src/utils/workerMappers';
import {
  canExposeInPublicSsrMeta,
  computeRoomRecordingExpiry,
  evaluateDirectCastAccess,
  evaluateSharedRecordingAccess,
  filterSynchronizedPublicCastItems,
  formatRemainingRetention,
  isRecordingExpired,
  validateMediaUploadMeta,
  type CompanionCastLinkState,
} from './src/utils/recordingAndCastPolicy';
import { PinRateLimiter } from './src/utils/pinRateLimit';
import {
  BB_PIN_COMBINATIONS,
  buildTalkIdCallRoomSlug,
  evaluateTalkIdCreation,
  evaluateTalkIdReuse,
  generateTalkIdCode,
  MAX_ACTIVE_TALK_IDS_PER_ACCOUNT,
  MAX_LIFETIME_TALK_IDS_PER_ACCOUNT,
  normalizeTalkIdCode,
  ZANGI_NUMBER_COMBINATIONS,
} from './src/utils/talkIdPolicy';
import {
  MAX_EPHEMERAL_CHAT_FILE_BYTES,
  parseSafeVzDeskShortcutUrl,
  sanitizeDownloadFilename,
  validateChatUploadFile,
} from './src/utils/vzDeskCatalog';
import {
  buildWhipSdpAnswer,
  constantTimeTokenEqual,
  generateObsOverlayToken,
  generateObsStreamKey,
  validateWhipBearerAuth,
} from './src/utils/obsIntegration';
import {
  buildFrameAncestorsCspHeader,
  createDefaultEmbedConfig,
  evaluateEmbedAccess,
  generateEmbedSiteToken,
  isValidEmbedTargetType,
  normalizeEmbedDomainPattern,
  normalizeEmbedDomainPolicy,
  parseAllowedDomainsInput,
  parseDeveloperEmbedPolicy,
  summarizeDeveloperEmbedPolicy,
} from './src/utils/embedIntegration';
import {
  buildCastRssXml,
  deriveCastChannelCatalog,
  filterEpisodesByChannel,
  sanitizeChannelAccentColor,
  sanitizeChannelHandle,
  validateChannelHandleInput,
} from './src/utils/castChannels';
import type {
  AccessMode,
  CastChannel,
  CastEpisode,
  CastLiveSpace,
  ChatExportPolicy,
  EmbedSiteToken,
  EmbedStageConfig,
  EmbedTargetType,
  LinkAccessKey,
  LinkPublicDescriptor,
  LinkVisibility,
  ManagedLink,
  ObsServiceScope,
  ObsStageConfig,
  RevocationReason,
  RoomPoll,
  RoomQaItem,
  RoomRecording,
  ServiceType,
  TalkIdRecord,
  TalkIdStyle,
} from './src/types/rtc';
import {
  VZ_ACCOUNTS_DEFAULT_CLIENT_ID,
  VZ_ACCOUNTS_DEFAULT_ISSUER,
  VZ_MYACCOUNT_URL,
  buildIdentityCandidates,
  buildRtcInternalUserSummaryPayload,
  constantTimeEqualString,
  decodeJwtPayloadUnsafe,
  matchesAllowlistIdentity,
  matchesUserIdentity,
  normalizeEmailLower,
  normalizeIssuerUrl,
} from './src/utils/vzAccountsAuth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const VZ_ACCOUNTS_ISSUER = normalizeIssuerUrl(
  process.env.VZ_ACCOUNTS_ISSUER ||
    process.env.VITE_VZ_ACCOUNTS_ISSUER ||
    VZ_ACCOUNTS_DEFAULT_ISSUER
);
const AUTH0_DOMAIN = new URL(VZ_ACCOUNTS_ISSUER).host;
const AUTH0_CLIENT_ID = (
  process.env.VZ_ACCOUNTS_CLIENT_ID ||
  process.env.VITE_VZ_ACCOUNTS_CLIENT_ID ||
  VZ_ACCOUNTS_DEFAULT_CLIENT_ID
).trim();
const MYACCOUNT_URL = (
  process.env.MYACCOUNT_URL ||
  process.env.VITE_MYACCOUNT_URL ||
  VZ_MYACCOUNT_URL
).trim();

// ==============================================================================
// Server-side scrypt PIN hashing (never exposes plaintext or hash to clients)
// ==============================================================================
function hashPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin.trim(), salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPinHash(pin: string, storedHash: string | null): boolean {
  if (!storedHash || !pin) return false;
  const [salt, expectedHex] = storedHash.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(pin.trim(), salt, 32);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// ==============================================================================
// Verified Akun VZ Identity Resolution (caches valid /oauth/userinfo & ES256 JWKS briefly)
// ==============================================================================
interface VerifiedAuth0User {
  sub: string;
  legacyAuth0Sub?: string | null;
  email: string;
  vzMail?: string | null;
  name: string;
  preferredUsername?: string;
  picture?: string;
  cachedUntil: number;
}

const tokenCache = new Map<string, VerifiedAuth0User>();
const pinRateLimiter = new PinRateLimiter(5, 60_000);

function hashTokenKey(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim()) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'local';
}

interface LocalJwksKey {
  kid?: string;
  kty?: string;
  crv?: string;
  x?: string;
  y?: string;
}

let localJwksCache: { keys: LocalJwksKey[]; expiresAt: number } | null = null;

async function verifyLocalEs256Jwt(token: string): Promise<Record<string, unknown> | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'ES256') return null;
    const payload = decodeJwtPayloadUnsafe(token);
    if (!payload || typeof payload.sub !== 'string' || !payload.sub) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof payload.exp === 'number' && payload.exp < nowSec - 15) return null;
    if (typeof payload.iss === 'string' && normalizeIssuerUrl(payload.iss) !== VZ_ACCOUNTS_ISSUER) {
      return null;
    }

    let keys: LocalJwksKey[] = [];
    if (localJwksCache && localJwksCache.expiresAt > Date.now()) {
      keys = localJwksCache.keys;
    } else {
      const jwksRes = await fetch(`${VZ_ACCOUNTS_ISSUER}/.well-known/jwks.json`);
      if (!jwksRes.ok) return null;
      const jwksJson = (await jwksRes.json()) as { keys?: LocalJwksKey[] };
      keys = Array.isArray(jwksJson.keys) ? jwksJson.keys : [];
      localJwksCache = { keys, expiresAt: Date.now() + 10 * 60 * 1000 };
    }

    const candidates = keys.filter(
      (k) => k.kty === 'EC' && k.crv === 'P-256' && (!header.kid || !k.kid || k.kid === header.kid)
    );
    const dataBytes = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sigBytes = Uint8Array.from(Buffer.from(sigB64, 'base64url'));

    for (const jwk of candidates) {
      try {
        const key = await crypto.webcrypto.subtle.importKey(
          'jwk',
          jwk as JsonWebKey,
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['verify']
        );
        const ok = await crypto.webcrypto.subtle.verify(
          { name: 'ECDSA', hash: 'SHA-256' },
          key,
          sigBytes,
          dataBytes
        );
        if (ok) return payload;
      } catch {
        // try next key
      }
    }
    return null;
  } catch {
    return null;
  }
}

async function verifyVzAccessTokenLocal(rawToken: string): Promise<VerifiedAuth0User | null> {
  const token = rawToken.trim();
  if (!token || token.length < 16) return null;

  const cacheKey = `rtc:vzacct:${hashTokenKey(token)}`;
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.cachedUntil > Date.now()) {
    return cached;
  }

  let verified: VerifiedAuth0User | null = null;
  try {
    const res = await fetch(`${VZ_ACCOUNTS_ISSUER}/oauth/userinfo`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const profile = (await res.json()) as {
        sub?: string;
        legacy_auth0_sub?: string;
        email?: string;
        vz_mail?: string;
        name?: string;
        preferred_username?: string;
        nickname?: string;
        picture?: string;
      };
      if (profile.sub) {
        const cleanEmail = normalizeEmailLower(profile.email);
        const cleanVzMail = normalizeEmailLower(profile.vz_mail);
        verified = {
          sub: profile.sub.trim(),
          legacyAuth0Sub:
            typeof profile.legacy_auth0_sub === 'string' ? profile.legacy_auth0_sub.trim() : null,
          email: cleanEmail || cleanVzMail,
          vzMail: cleanVzMail || null,
          name: (
            profile.name ||
            profile.preferred_username ||
            profile.nickname ||
            cleanEmail ||
            cleanVzMail ||
            'Pengguna Akun VZ'
          ).trim(),
          preferredUsername:
            typeof profile.preferred_username === 'string' ? profile.preferred_username.trim() : undefined,
          picture: typeof profile.picture === 'string' ? profile.picture : undefined,
          cachedUntil: Date.now() + 5 * 60 * 1000,
        };
      }
    }
  } catch {
    // Fall through to JWKS verification
  }

  if (!verified) {
    const claims = await verifyLocalEs256Jwt(token);
    if (claims && typeof claims.sub === 'string') {
      const cleanEmail = normalizeEmailLower(typeof claims.email === 'string' ? claims.email : '');
      const cleanVzMail = normalizeEmailLower(typeof claims.vz_mail === 'string' ? claims.vz_mail : '');
      const preferredUsername =
        typeof claims.preferred_username === 'string' ? claims.preferred_username.trim() : undefined;
      verified = {
        sub: claims.sub.trim(),
        legacyAuth0Sub:
          typeof claims.legacy_auth0_sub === 'string' ? claims.legacy_auth0_sub.trim() : null,
        email: cleanEmail || cleanVzMail,
        vzMail: cleanVzMail || null,
        name:
          (typeof claims.name === 'string' && claims.name.trim()) ||
          preferredUsername ||
          cleanEmail ||
          cleanVzMail ||
          'Pengguna Akun VZ',
        preferredUsername,
        picture: typeof claims.picture === 'string' ? claims.picture : undefined,
        cachedUntil: Date.now() + 5 * 60 * 1000,
      };
    }
  }

  if (verified) {
    tokenCache.set(cacheKey, verified);
  }
  return verified;
}

async function resolveVerifiedAuth0User(req: Request): Promise<VerifiedAuth0User | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  return verifyVzAccessTokenLocal(authHeader.slice(7).trim());
}

function buildLocalOidcCallbackHtml(): string {
  return `<!doctype html>
<html lang="id">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="robots" content="noindex,nofollow" />
  <title>Menyelesaikan Masuk Akun VZ...</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #0f172a; color: #f8fafc; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; }
    .card { padding: 24px 28px; border-radius: 16px; background: #1e293b; border: 1px solid #334155; text-align: center; max-width: 360px; }
    p { margin: 8px 0 0; font-size: 14px; color: #94a3b8; }
  </style>
</head>
<body>
  <div class="card">
    <strong>Menyelesaikan otorisasi Akun VZ...</strong>
    <p>Jendela ini akan tertutup otomatis.</p>
  </div>
  <script>
    (function() {
      var params = new URLSearchParams(window.location.search);
      var code = params.get('code') || '';
      var state = params.get('state') || '';
      var error = params.get('error') || '';
      var errorDescription = params.get('error_description') || '';
      if (window.opener && window.opener !== window) {
        try {
          window.opener.postMessage({
            type: 'VZ_OIDC_CALLBACK',
            code: code,
            state: state,
            error: error,
            errorDescription: errorDescription
          }, window.location.origin);
          window.close();
          return;
        } catch (e) {}
      }
      var target = new URL('/', window.location.origin);
      if (code) target.searchParams.set('code', code);
      if (state) target.searchParams.set('state', state);
      if (error) target.searchParams.set('error', error);
      if (errorDescription) target.searchParams.set('error_description', errorDescription);
      window.location.replace(target.toString());
    })();
  </script>
</body>
</html>`;
}

// ==============================================================================
// In-Memory Authoritative Stores (Mirror of Cloudflare D1 tables in schema-*.sql)
// ==============================================================================
interface ManagedLinkInternal extends ManagedLink {
  pinHash: string | null;
  isRevoked: boolean;
  revokedAt: string | null;
  revocationReason?: RevocationReason | null;
  replacedBySlug: string | null;
  requireKey: boolean;
  accessKeys: LinkAccessKey[];
  recordingEnabled: boolean;
}

interface StoredMediaBlob {
  buffer: Buffer;
  mimeType: string;
}

interface LocalRoomRecordingInternal {
  id: string;
  roomSlug: string;
  ownerSub: string;
  ownerName: string;
  title: string;
  visibility: 'private' | 'unlisted';
  pinHash: string | null;
  mimeType: string;
  fileSizeBytes: number;
  durationSec: number;
  r2ObjectKey: string;
  createdAt: string;
  expiresAt: string;
}

const localMediaBlobs = new Map<string, StoredMediaBlob>();
const LOCAL_GRANT_SECRET = `${AUTH0_CLIENT_ID}:local-vz-rtc-grant`;

function issueLocalCastGrant(slug: string, ttlSec = 7200): string {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = crypto.createHmac('sha256', LOCAL_GRANT_SECRET).update(`${slug}:${exp}`).digest('hex');
  return `${exp}.${sig}`;
}

function verifyLocalCastGrant(slug: string, rawGrant: string | null | undefined): boolean {
  if (!rawGrant || !slug) return false;
  const dotIdx = rawGrant.indexOf('.');
  if (dotIdx <= 0) return false;
  const exp = Number(rawGrant.slice(0, dotIdx));
  const sigHex = rawGrant.slice(dotIdx + 1);
  if (!Number.isFinite(exp) || Math.floor(Date.now() / 1000) > exp) return false;
  const expected = crypto.createHmac('sha256', LOCAL_GRANT_SECRET).update(`${slug}:${exp}`).digest('hex');
  if (sigHex.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expected, 'hex'));
  } catch {
    return false;
  }
}

function issueLocalRecordingGrant(recordingId: string, ttlSec = 7200): string {
  return issueLocalCastGrant(`rec:${recordingId}`, ttlSec);
}

function verifyLocalRecordingGrant(recordingId: string, rawGrant: string | null | undefined): boolean {
  return verifyLocalCastGrant(`rec:${recordingId}`, rawGrant);
}

// Create a small valid WAV tone buffer for local dev recording streaming/download testing
function createSampleWavBuffer(durationSec = 2): Buffer {
  const sampleRate = 8000;
  const numSamples = sampleRate * durationSec;
  const buf = Buffer.alloc(44 + numSamples);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + numSamples, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate, 28);
  buf.writeUInt16LE(1, 32);
  buf.writeUInt16LE(8, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(numSamples, 40);
  for (let i = 0; i < numSamples; i += 1) {
    const val = Math.round(128 + 40 * Math.sin((2 * Math.PI * 440 * i) / sampleRate));
    buf[44 + i] = Math.max(0, Math.min(255, val));
  }
  return buf;
}

const sampleRecBuffer = createSampleWavBuffer(3);
localMediaBlobs.set('room/recordings/local/rec-shared-pin-2026.webm', {
  buffer: sampleRecBuffer,
  mimeType: 'audio/wav',
});
localMediaBlobs.set('room/recordings/local/rec-shared-open.webm', {
  buffer: sampleRecBuffer,
  mimeType: 'audio/wav',
});
localMediaBlobs.set('room/recordings/local/rec-private-owner.webm', {
  buffer: sampleRecBuffer,
  mimeType: 'audio/wav',
});
localMediaBlobs.set('room/recordings/local/rec-expired-7d.webm', {
  buffer: sampleRecBuffer,
  mimeType: 'audio/wav',
});

const nowBaseIso = new Date().toISOString();
const localRoomRecordings: LocalRoomRecordingInternal[] = [
  {
    id: 'rec-shared-pin-2026',
    roomSlug: 'rapat-pin-tim',
    ownerSub: 'auth0|vz-official',
    ownerName: 'Nabhan Rafli',
    title: 'Rekaman Rapat Sinkronisasi Produk (Tautan Berbagi 7 Hari · PIN 2026)',
    visibility: 'unlisted',
    pinHash: hashPin('2026'),
    mimeType: 'audio/wav',
    fileSizeBytes: 2_450_000,
    durationSec: 185,
    r2ObjectKey: 'room/recordings/local/rec-shared-pin-2026.webm',
    createdAt: nowBaseIso,
    expiresAt: computeRoomRecordingExpiry(nowBaseIso),
  },
  {
    id: 'rec-shared-open',
    roomSlug: 'diskusi-komunitas-vz',
    ownerSub: 'auth0|vz-official',
    ownerName: 'Tim vz.gay',
    title: 'Rekaman Diskusi Komunitas vz.gay (Tautan Berbagi 7 Hari Tanpa PIN)',
    visibility: 'unlisted',
    pinHash: null,
    mimeType: 'audio/wav',
    fileSizeBytes: 1_840_000,
    durationSec: 140,
    r2ObjectKey: 'room/recordings/local/rec-shared-open.webm',
    createdAt: nowBaseIso,
    expiresAt: computeRoomRecordingExpiry(nowBaseIso),
  },
  {
    id: 'rec-private-owner',
    roomSlug: 'rapat-pin-tim',
    ownerSub: 'auth0|vz-official',
    ownerName: 'Nabhan Rafli',
    title: 'Rekaman Internal Pribadi (Hanya Pemilik)',
    visibility: 'private',
    pinHash: null,
    mimeType: 'audio/wav',
    fileSizeBytes: 3_120_000,
    durationSec: 210,
    r2ObjectKey: 'room/recordings/local/rec-private-owner.webm',
    createdAt: nowBaseIso,
    expiresAt: computeRoomRecordingExpiry(nowBaseIso),
  },
  {
    id: 'rec-expired-7d',
    roomSlug: 'rapat-pin-tim',
    ownerSub: 'auth0|vz-official',
    ownerName: 'Nabhan Rafli',
    title: 'Rekaman Lama > 7 Hari (Otomatis 404)',
    visibility: 'unlisted',
    pinHash: null,
    mimeType: 'audio/wav',
    fileSizeBytes: 1_500_000,
    durationSec: 95,
    r2ObjectKey: 'room/recordings/local/rec-expired-7d.webm',
    createdAt: new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString(),
    expiresAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
  },
];

const COVER_EDGE = '/covers/cover-1.jpg';
const COVER_MIC = '/covers/cover-2.jpg';
const COVER_WAVE = '/covers/cover-3.jpg';

const managedLinksStore: ManagedLinkInternal[] = [
  {
    id: 'lnk-room-terbuka',
    service: 'room',
    slug: 'diskusi-komunitas-vz',
    title: 'Ruang Diskusi Komunitas vz.gay',
    description: 'Ruang rapat publik terbuka untuk sesi tanya jawab dan kolaborasi komunitas.',
    visibility: 'public',
    accessMode: 'open',
    hasPin: false,
    pinHash: null,
    waitingRoomEnabled: false,
    allowedEmails: [],
    ownerSub: 'auth0|vz-official',
    ownerName: 'Tim vz.gay',
    ownerEmail: 'admin@vz.gay',
    isActive: true,
    isRevoked: false,
    revokedAt: null,
    replacedBySlug: null,
    requireKey: false,
    accessKeys: [],
    recordingEnabled: false,
    expiresAt: null,
    createdAt: '2026-12-01T08:00:00Z',
    visitCount: 142,
  },
  {
    id: 'lnk-room-pin',
    service: 'room',
    slug: 'rapat-pin-tim',
    title: 'Rapat Sinkronisasi Produk (Akses PIN)',
    description: 'Tamu dapat bergabung cukup dengan nama panggilan dan PIN ruang dari penyelenggara.',
    visibility: 'private',
    accessMode: 'pin',
    hasPin: true,
    pinHash: hashPin('2026'),
    waitingRoomEnabled: false,
    allowedEmails: [],
    ownerSub: 'auth0|vz-official',
    ownerName: 'Nabhan Rafli',
    ownerEmail: 'owner@vz.gay',
    isActive: true,
    isRevoked: false,
    revokedAt: null,
    replacedBySlug: null,
    requireKey: false,
    accessKeys: [],
    recordingEnabled: true,
    expiresAt: null,
    createdAt: '2026-12-02T09:30:00Z',
    visitCount: 38,
  },
  {
    id: 'lnk-room-wait',
    service: 'room',
    slug: 'wawancara-kandidat',
    title: 'Ruang Wawancara & Konsultasi (Ruang Tunggu)',
    description: 'Tamu menunggu persetujuan Host sebelum bergabung ke ruang panggilan.',
    visibility: 'private',
    accessMode: 'waiting_room',
    hasPin: false,
    pinHash: null,
    waitingRoomEnabled: true,
    allowedEmails: [],
    ownerSub: 'auth0|vz-official',
    ownerName: 'Alya Kusuma',
    ownerEmail: 'alya@vz.gay',
    isActive: true,
    isRevoked: false,
    revokedAt: null,
    replacedBySlug: null,
    requireKey: false,
    accessKeys: [],
    recordingEnabled: false,
    expiresAt: null,
    createdAt: '2026-12-03T04:15:00Z',
    visitCount: 19,
  },
  {
    id: 'lnk-room-allowlist',
    service: 'room',
    slug: 'rapat-internal-inti',
    title: 'Rapat Internal Tim Inti (Allowlist SSO)',
    description: 'Khusus akun vz.gay yang emailnya terdaftar pada daftar undangan resmi.',
    visibility: 'private',
    accessMode: 'allowlist',
    hasPin: false,
    pinHash: null,
    waitingRoomEnabled: false,
    allowedEmails: ['owner@vz.gay', 'alya@vz.gay', 'nabhanraflipratama.publik@gmail.com'],
    ownerSub: 'auth0|vz-official',
    ownerName: 'Nabhan Rafli',
    ownerEmail: 'owner@vz.gay',
    isActive: true,
    isRevoked: false,
    revokedAt: null,
    replacedBySlug: null,
    requireKey: false,
    accessKeys: [],
    recordingEnabled: false,
    expiresAt: null,
    createdAt: '2026-12-03T10:00:00Z',
    visitCount: 12,
  },
  {
    id: 'lnk-talk-privat',
    service: 'talk',
    slug: 'konsultasi-cepat',
    title: 'Panggilan 1:1 Konsultasi Cepat',
    description: 'Tautan telepon suara & video 1 lawan 1 khusus pengguna yang masuk dengan akun vz.gay.',
    visibility: 'unlisted',
    accessMode: 'open',
    hasPin: false,
    pinHash: null,
    waitingRoomEnabled: false,
    allowedEmails: [],
    ownerSub: 'auth0|vz-official',
    ownerName: 'Nabhan Rafli',
    ownerEmail: 'owner@vz.gay',
    isActive: true,
    isRevoked: false,
    revokedAt: null,
    replacedBySlug: null,
    requireKey: false,
    accessKeys: [],
    recordingEnabled: false,
    expiresAt: null,
    createdAt: '2026-12-03T11:20:00Z',
    visitCount: 27,
  },
  {
    id: 'lnk-cast-pub-1',
    service: 'cast',
    slug: 'suara-komunitas-vz',
    title: 'Suara Komunitas vz.gay',
    description: 'Direktori publik podcast obrolan produk, desain, dan ekosistem digital terbuka.',
    visibility: 'public',
    accessMode: 'open',
    hasPin: false,
    pinHash: null,
    waitingRoomEnabled: false,
    allowedEmails: [],
    ownerSub: 'auth0|vz-official',
    ownerName: 'Alya Kusuma',
    ownerEmail: 'alya@vz.gay',
    isActive: true,
    isRevoked: false,
    revokedAt: null,
    replacedBySlug: null,
    requireKey: false,
    accessKeys: [],
    recordingEnabled: false,
    expiresAt: null,
    createdAt: '2026-12-01T12:00:00Z',
    visitCount: 410,
  },
  {
    id: 'lnk-cast-priv-pin',
    service: 'cast',
    slug: 'episode-rahasia-pin',
    title: 'Episode Privat Tim Internal (Akses PIN)',
    description: 'Contoh episode VZ Cast yang dikunci PIN (2026) dan tersembunyi dari direktori publik.',
    visibility: 'private',
    accessMode: 'pin',
    hasPin: true,
    pinHash: hashPin('2026'),
    waitingRoomEnabled: false,
    allowedEmails: [],
    ownerSub: 'auth0|vz-official',
    ownerName: 'Nabhan Rafli',
    ownerEmail: 'owner@vz.gay',
    isActive: true,
    isRevoked: false,
    revokedAt: null,
    replacedBySlug: null,
    requireKey: false,
    accessKeys: [],
    recordingEnabled: false,
    expiresAt: null,
    createdAt: '2026-12-04T08:00:00Z',
    visitCount: 0,
  },
];

function generateUniqueLocalSlug(service: ServiceType): string {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const candidate = generateRandomSlug(8);
    if (!managedLinksStore.some((l) => l.service === service && l.slug === candidate)) {
      return candidate;
    }
  }
  return generateRandomSlug(10);
}

const castChannelsStore: CastChannel[] = [
  {
    id: 'ch-suara-ekosistem',
    slug: 'suara-ekosistem-vz',
    name: 'Suara Ekosistem VZ',
    creatorAlias: 'Tim Ekosistem VZ',
    description:
      'Kanal resmi diskusi produk, arsitektur privasi, dan etika komunikasi modern di ekosistem vz.gay.',
    category: 'Produk & Desain',
    accentColor: '#2563EB',
    visibility: 'public',
    ownerSub: 'auth0|vz-official',
    createdAt: '2026-11-10',
    updatedAt: '2026-12-01',
    isAutoGrouped: false,
  },
  {
    id: 'ch-studio-kreator',
    slug: 'studio-kreator-vz',
    name: 'Studio Kreator VZ',
    creatorAlias: 'Alya & Kolektif Audio',
    description:
      'Ruang berbagi praktik terbaik produksi audio, siaran Live Space interaktif, dan distribusi podcast RSS.',
    category: 'Kreator Audio',
    accentColor: '#10B981',
    visibility: 'public',
    ownerSub: 'auth0|vz-official',
    createdAt: '2026-11-12',
    updatedAt: '2026-11-15',
    isAutoGrouped: false,
  },
];

const episodesStore: CastEpisode[] = [
  {
    id: 'ep-desain-produk-01',
    slug: 'merancang-komunikasi-ringan-dan-privat',
    title: 'Merancang Pengalaman Komunikasi Video yang Ringan dan Menghormati Privasi',
    showName: 'Suara Ekosistem VZ',
    hostName: 'Tim Ekosistem VZ',
    ownerSub: 'auth0|vz-official',
    channelId: 'ch-suara-ekosistem',
    channelSlug: 'suara-ekosistem-vz',
    description:
      'Bagaimana merancang ruang rapat video agar tetap mulus pada ratusan peserta sekaligus memastikan izin kamera dan mikrofon selalu berada penuh di tangan pengguna.',
    category: 'Produk & Desain',
    visibility: 'public',
    accessMode: 'open',
    publishedAt: '2026-12-01',
    durationSec: 2340,
    fileSizeMb: 28.4,
    format: 'OPUS',
    coverUrl: COVER_EDGE,
    plays: 1420,
    synthSeed: 0,
  },
  {
    id: 'ep-kolaborasi-02',
    slug: 'etika-rapat-daring-dan-ruang-tunggu',
    title: 'Etika Rapat Daring Modern: Dari Tautan Sekali Klik hingga Ruang Tunggu Host',
    showName: 'Suara Ekosistem VZ',
    hostName: 'Raka Pratama & Nadya Putri',
    ownerSub: 'auth0|vz-official',
    channelId: 'ch-suara-ekosistem',
    channelSlug: 'suara-ekosistem-vz',
    description:
      'Membahas keseimbangan antara kemudahan tamu bergabung dengan nama panggilan dan keamanan ruang rapat pribadi menggunakan kode PIN serta daftar undangan.',
    category: 'Kolaborasi',
    visibility: 'public',
    accessMode: 'open',
    publishedAt: '2026-11-24',
    durationSec: 1860,
    fileSizeMb: 21.8,
    format: 'M4A',
    coverUrl: COVER_MIC,
    plays: 985,
    synthSeed: 1,
  },
  {
    id: 'ep-kreator-audio-03',
    slug: 'membangun-komunitas-melalui-podcast-live',
    title: 'Membangun Komunitas Interaktif Lewat Siaran Audio Live & Arsip RSS',
    showName: 'Studio Kreator VZ',
    hostName: 'Alya & Kolektif Audio',
    ownerSub: 'auth0|vz-official',
    channelId: 'ch-studio-kreator',
    channelSlug: 'studio-kreator-vz',
    description:
      'Tips mengelola panggung diskusi suara interaktif agar pendengar aktif bertanya serta mendistribusikan ulang rekaman ke berbagai pemutar podcast via RSS 2.0.',
    category: 'Kreator Audio',
    visibility: 'public',
    accessMode: 'open',
    publishedAt: '2026-11-15',
    durationSec: 2710,
    fileSizeMb: 34.2,
    format: 'OPUS',
    coverUrl: COVER_WAVE,
    plays: 1190,
    synthSeed: 2,
  },
  {
    id: 'ep-unlisted-04',
    slug: 'rekaman-internal-review-desember',
    title: 'Rekaman Review Roadmap Desember (Tautan Tidak Publik)',
    showName: 'Arsip Internal VZ',
    hostName: 'Nabhan Rafli',
    ownerSub: 'auth0|vz-official',
    description:
      'Episode berstatus Tidak Publik — tersembunyi dari direktori publik dan feed RSS, hanya dapat dibuka melalui tautan langsung.',
    category: 'Internal',
    visibility: 'unlisted',
    accessMode: 'open',
    publishedAt: '2026-12-03',
    durationSec: 1420,
    fileSizeMb: 17.5,
    format: 'M4A',
    coverUrl: COVER_EDGE,
    plays: 44,
    synthSeed: 3,
  },
  {
    id: 'ep-priv-pin-05',
    slug: 'episode-rahasia-pin',
    title: 'Episode Privat Tim Internal (Akses PIN)',
    showName: 'Arsip Privat VZ',
    hostName: 'Nabhan Rafli',
    ownerSub: 'auth0|vz-official',
    description:
      'Episode khusus pribadi yang dikunci PIN (2026) — tidak boleh tampil di direktori publik atau diakses tanpa verifikasi.',
    category: 'Internal',
    visibility: 'private',
    accessMode: 'pin',
    hasPin: true,
    publishedAt: '2026-12-04',
    durationSec: 640,
    fileSizeMb: 8.2,
    format: 'OPUS',
    coverUrl: COVER_MIC,
    plays: 3,
    synthSeed: 1,
  },
];

const episodeObjectKeyById = new Map<string, string>();

function buildLocalCastLinkMap(): Map<string, CompanionCastLinkState> {
  const map = new Map<string, CompanionCastLinkState>();
  for (const link of managedLinksStore) {
    if (link.service !== 'cast') continue;
    map.set(link.slug, {
      visibility: link.visibility,
      isActive: link.isActive,
      isRevoked: link.isRevoked,
      expiresAt: link.expiresAt,
      ownerSub: link.ownerSub,
      ownerEmail: link.ownerEmail,
      hasPin: link.hasPin,
      requireKey: link.requireKey,
      allowedEmails: link.allowedEmails,
      accessMode: link.accessMode,
    });
  }
  return map;
}

function syncLocalCastCompanions(opts: {
  oldSlug: string;
  nextSlug?: string;
  nextTitle?: string;
  nextDescription?: string;
  nextVisibility?: LinkVisibility;
  nextIsActive?: boolean;
  isRevoked?: boolean;
}): void {
  const nextSlug = opts.nextSlug || opts.oldSlug;
  const effectiveVisibility: LinkVisibility =
    opts.isRevoked || opts.nextIsActive === false
      ? 'private'
      : opts.nextVisibility || 'private';

  for (const ep of episodesStore) {
    if (ep.slug === opts.oldSlug) {
      if (!opts.isRevoked) {
        ep.slug = nextSlug;
        if (opts.nextTitle) ep.title = opts.nextTitle;
        if (opts.nextDescription !== undefined) ep.description = opts.nextDescription;
      }
      ep.visibility = effectiveVisibility;
      if (ep.hasAudioFile) {
        ep.audioUrl = `/api/cast/media/${encodeURIComponent(ep.slug)}`;
      }
    }
  }
  for (let i = liveSpacesStore.length - 1; i >= 0; i -= 1) {
    const sp = liveSpacesStore[i];
    if (sp.slug === opts.oldSlug) {
      if (opts.isRevoked) {
        liveSpacesStore.splice(i, 1);
      } else {
        sp.slug = nextSlug;
        if (opts.nextTitle) sp.title = opts.nextTitle;
        sp.visibility = effectiveVisibility;
      }
    }
  }
}

const liveSpacesStore: CastLiveSpace[] = [
  {
    id: 'space-komunitas-vz',
    slug: 'ngobrol-produk-ekosistem-vz',
    title: 'Ngobrol Produk & Rilis Dev VZ Talk, Room & Cast',
    topic: 'Tanya Jawab Terbuka · Komunitas vz.gay',
    hostName: 'Tim Ekosistem VZ',
    ownerSub: 'auth0|vz-official',
    channelId: 'ch-suara-ekosistem',
    channelSlug: 'suara-ekosistem-vz',
    channelName: 'Suara Ekosistem VZ',
    visibility: 'public',
    accessMode: 'open',
    startedAt: new Date(Date.now() - 28 * 60 * 1000).toISOString(),
    isRecording: true,
    listenersCount: 64,
    speakers: [
      {
        id: 'sp-nabhan',
        name: 'Nabhan Rafli',
        role: 'host',
        micOn: true,
        isSpeaking: true,
        handRaised: false,
        accentColor: '#2563EB',
      },
      {
        id: 'sp-alya',
        name: 'Alya Kusuma',
        role: 'collaborator',
        micOn: true,
        isSpeaking: false,
        handRaised: false,
        accentColor: '#4F46E5',
      },
      {
        id: 'sp-dimas',
        name: 'Dimas Setiawan',
        role: 'speaker',
        micOn: false,
        isSpeaking: false,
        handRaised: false,
        accentColor: '#059669',
      },
    ],
  },
  {
    id: 'space-kreator-malam',
    slug: 'bincang-kreator-audio-indie',
    title: 'Bincang Santai Kreator Audio & Komunitas Independen',
    topic: 'Diskusi Terbuka · Studio Kreator',
    hostName: 'Raka Pratama',
    ownerSub: 'auth0|vz-official',
    visibility: 'public',
    accessMode: 'open',
    startedAt: new Date(Date.now() - 52 * 60 * 1000).toISOString(),
    isRecording: true,
    listenersCount: 41,
    speakers: [
      {
        id: 'sp-raka',
        name: 'Raka Pratama',
        role: 'host',
        micOn: true,
        isSpeaking: true,
        handRaised: false,
        accentColor: '#0284C7',
      },
      {
        id: 'sp-nadya',
        name: 'Nadya Putri',
        role: 'speaker',
        micOn: true,
        isSpeaking: false,
        handRaised: false,
        accentColor: '#D97706',
      },
    ],
  },
];

function toPublicLink(link: ManagedLinkInternal, verifiedUser?: { sub: string; email: string } | null): ManagedLink {
  const { pinHash: _ignored, ...safe } = link;
  const revocationReason = link.isRevoked ? normalizeRevocationReason(link.revocationReason) : null;
  return {
    ...safe,
    revocationReason,
    canReclaim: canOwnerReclaimTombstone(
      {
        isRevoked: link.isRevoked,
        ownerSub: link.ownerSub,
        ownerEmail: link.ownerEmail,
        revocationReason,
      },
      verifiedUser
    ),
  };
}

function toLinkDescriptor(link: ManagedLinkInternal): LinkPublicDescriptor {
  const isExpired = Boolean(link.expiresAt && Date.now() > Date.parse(link.expiresAt));
  const requiresAuth = doesLinkRequireAuth(link);
  const activeKeysCount = (link.accessKeys || []).filter((k) => !k.isRevoked && k.usedCount < k.maxUses).length;
  return {
    id: link.id,
    service: link.service,
    slug: link.slug,
    title: link.title,
    description: link.description,
    visibility: link.visibility,
    accessMode: link.accessMode,
    hasPin: link.hasPin,
    waitingRoomEnabled: link.waitingRoomEnabled,
    allowlistEnabled: link.allowedEmails.length > 0 || link.accessMode === 'allowlist',
    ownerName: link.ownerName,
    isActive: link.isActive && !link.isRevoked,
    isRevoked: link.isRevoked,
    requireKey: link.requireKey,
    recordingEnabled: Boolean(link.recordingEnabled),
    activeKeysCount,
    isExpired,
    requiresAuth,
    guestAllowed: !requiresAuth,
  };
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

// ==============================================================================
// Local VZ Talk ID Store (Max 5 active per SSO account + permanent Tombstones)
// & Ephemeral Room Chat File Store (auto-cleared on session end / last leave)
// ==============================================================================
const localTalkIds: TalkIdRecord[] = [
  {
    id: 'tid-demo-bb',
    talkCode: 'VZ-8A4F-9C2E',
    normalizedCode: 'VZ-8A4F-9C2E',
    style: 'bb_pin',
    label: 'Keluarga',
    ownerSub: 'auth0|vz-official',
    displayName: 'Nabhan Rafli (VZ)',
    status: 'active',
    revokedAt: null,
    replacedByCode: null,
    requireKey: false,
    accessKeys: [
      {
        key: 'pk_TalkDemoKey1',
        label: 'Keluarga #1',
        maxUses: 3,
        usedCount: 0,
        isRevoked: false,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      },
    ],
    createdAt: new Date().toISOString(),
  },
  {
    id: 'tid-demo-zangi',
    talkCode: '748-291-6034',
    normalizedCode: '748-291-6034',
    style: 'zangi_number',
    label: 'Publik VZ Room',
    ownerSub: 'auth0|vz-official',
    displayName: 'Nabhan Rafli (VZ)',
    status: 'active',
    revokedAt: null,
    replacedByCode: null,
    requireKey: true,
    accessKeys: [
      {
        key: 'pk_ZangiOneTime',
        label: 'Sekali Pakai #1',
        maxUses: 1,
        usedCount: 0,
        isRevoked: false,
        createdAt: new Date().toISOString(),
        lastUsedAt: null,
      },
    ],
    createdAt: new Date().toISOString(),
  },
];

interface EphemeralRoomFile {
  id: string;
  roomSlug: string;
  fileName: string;
  extension: string;
  mimeType: string;
  buffer: Buffer;
  encrypted: boolean;
}

const ephemeralRoomFiles = new Map<string, EphemeralRoomFile>();

function purgeLocalEphemeralFilesForRoom(roomSlug: string): number {
  let removed = 0;
  for (const [k, item] of ephemeralRoomFiles.entries()) {
    if (item.roomSlug === roomSlug) {
      ephemeralRoomFiles.delete(k);
      removed += 1;
    }
  }
  return removed;
}

// ==============================================================================
// Real WebSocket Signaling, Room Presence, Roles, Polls/Quiz/Q&A & E2EE Hub
// ==============================================================================
type ServerPeerRole =
  | 'host'
  | 'moderator'
  | 'collaborator'
  | 'participant'
  | 'speaker'
  | 'listener'
  | 'waiting'
  | 'obs_overlay'
  | 'embed_viewer';

interface SocketClient {
  ws: WebSocket;
  clientId: string;
  name: string;
  role: ServerPeerRole;
  embedInteractive?: boolean;
  talkIdBadge?: string;
  e2eePublicKeyJwk?: Record<string, unknown>;
  channelType: ServiceType;
  channelId: string;
  meta: Record<string, unknown>;
}

interface ChannelSessionState {
  isRecording: boolean;
  startedBy: string | null;
  exportPolicy: ChatExportPolicy;
  e2eeEnabled: boolean;
  polls: RoomPoll[];
  qaItems: RoomQaItem[];
  publicChatHistory: Array<Record<string, unknown>>;
  obsState: {
    whipActive: boolean;
    whipSessionId: string | null;
    whipIngestLabel: string;
    whipStartedAt: string | null;
    pinnedQaId: string | null;
  };
}

const channels = new Map<string, Map<string, SocketClient>>();
const channelSessions = new Map<string, ChannelSessionState>();
const localObsConfigs = new Map<string, ObsStageConfig>();
const localEmbedConfigs = new Map<string, EmbedStageConfig>();

function getOrCreateLocalEmbedConfig(targetType: EmbedTargetType, rawSlug: string): EmbedStageConfig {
  const slug = normalizeRoomCode(rawSlug);
  const key = `${targetType}:${slug}`;
  const existing = localEmbedConfigs.get(key);
  if (existing) return existing;
  const created = createDefaultEmbedConfig(targetType, slug);
  localEmbedConfigs.set(key, created);
  return created;
}

function getOrCreateChannelSession(channelKey: string): ChannelSessionState {
  let state = channelSessions.get(channelKey);
  if (!state) {
    const existingObs = localObsConfigs.get(channelKey);
    state = {
      isRecording: false,
      startedBy: null,
      exportPolicy: 'host_only',
      e2eeEnabled: false,
      polls: [],
      qaItems: [],
      publicChatHistory: [],
      obsState: {
        whipActive: Boolean(existingObs?.whipActive),
        whipSessionId: existingObs?.whipSessionId ?? null,
        whipIngestLabel: existingObs?.whipIngestLabel || 'Siaran Studio OBS (WHIP)',
        whipStartedAt: existingObs?.whipStartedAt ?? null,
        pinnedQaId: existingObs?.pinnedQaId ?? null,
      },
    };
    channelSessions.set(channelKey, state);
  }
  return state;
}

function getOrCreateLocalObsConfig(
  service: ObsServiceScope,
  rawSlug: string,
  originBase: string
): ObsStageConfig {
  const slug = normalizeRoomCode(rawSlug);
  const key = `${service}:${slug}`;
  const existing = localObsConfigs.get(key);
  const whipEndpointUrl = `${originBase.replace(/\/+$/, '')}/api/obs/whip/${service}/${encodeURIComponent(slug)}`;
  if (existing) {
    existing.whipEndpointUrl = whipEndpointUrl;
    return existing;
  }
  const created: ObsStageConfig = {
    service,
    slug,
    whipEndpointUrl,
    streamKey: generateObsStreamKey(),
    overlayToken: generateObsOverlayToken(),
    whipActive: false,
    whipSessionId: null,
    whipIngestLabel: 'Siaran Studio OBS (WHIP)',
    whipStartedAt: null,
    pinnedQaId: null,
    updatedAt: new Date().toISOString(),
  };
  localObsConfigs.set(key, created);
  return created;
}

function getChannelKey(type: ServiceType, id: string): string {
  return `${type}:${id}`;
}

function isServerAdminRole(role: ServerPeerRole): boolean {
  return role === 'host' || role === 'moderator' || role === 'collaborator';
}

function isServerModOrHost(role: ServerPeerRole): boolean {
  return role === 'host' || role === 'moderator';
}

function isServerCollabOrHost(role: ServerPeerRole): boolean {
  return role === 'host' || role === 'collaborator';
}

const ACTIVE_ROLES: ServerPeerRole[] = [
  'host',
  'moderator',
  'collaborator',
  'participant',
  'speaker',
  'listener',
  'obs_overlay',
  'embed_viewer',
];

function broadcastToChannel(
  channelKey: string,
  payload: Record<string, unknown>,
  excludeClientId?: string,
  onlyRoles?: ServerPeerRole[]
): void {
  const members = channels.get(channelKey);
  if (!members) return;
  const serialized = JSON.stringify(payload);
  for (const [cid, client] of members.entries()) {
    if (excludeClientId && cid === excludeClientId) continue;
    if (onlyRoles && !onlyRoles.includes(client.role)) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(serialized);
    }
  }
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // 0. Internal Read-Only User Summary for Service Binding from vzdashboard (myaccount.vz.gay)
  app.get('/internal/v1/user-summary', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const configuredSecret = (process.env.INTERNAL_RPC_SECRET || '').trim();
    if (!configuredSecret) {
      return res.status(503).json({
        ok: false,
        error: 'INTERNAL_RPC_SECRET belum dikonfigurasi pada server.',
      });
    }
    const providedSecret = String(req.header('X-VZ-Internal-Secret') || '');
    if (!constantTimeEqualString(providedSecret, configuredSecret)) {
      return res.status(401).json({
        ok: false,
        error: 'Unauthorized internal service request.',
      });
    }

    const vzSub = String(req.header('X-VZ-User-Sub') || '').trim();
    const legacySub = String(req.header('X-VZ-Legacy-Sub') || '').trim();
    const userEmail = normalizeEmailLower(req.header('X-VZ-User-Email'));
    const vzMail = normalizeEmailLower(
      req.header('X-VZ-User-VzMail') || req.header('X-VZ-Mail')
    );

    const identity = {
      vzSub: vzSub || null,
      legacyAuth0Sub: legacySub || null,
      email: userEmail || null,
      vzMail: vzMail || null,
    };
    const candidates = buildIdentityCandidates(identity);
    if (candidates.subs.length === 0 && candidates.emails.length === 0) {
      return res.status(400).json({ ok: false, error: 'Missing user identity headers.' });
    }

    const matchedLinks = managedLinksStore.filter(
      (l) => !l.isRevoked && matchesUserIdentity({ ownerSub: l.ownerSub, ownerEmail: l.ownerEmail }, identity)
    );
    const matchedRoomLinks = matchedLinks.filter((l) => l.service === 'room');
    const matchedTalkIds = localTalkIds.filter(
      (t) => t.status === 'active' && matchesUserIdentity({ ownerSub: t.ownerSub }, identity)
    );
    const matchedChannels = castChannelsStore.filter((c) =>
      matchesUserIdentity({ ownerSub: c.ownerSub }, identity)
    );
    const matchedEpisodes = episodesStore.filter((e) =>
      matchesUserIdentity({ ownerSub: e.ownerSub }, identity)
    );
    const matchedLiveSpaces = liveSpacesStore.filter((s) =>
      matchesUserIdentity({ ownerSub: s.ownerSub }, identity)
    );
    const matchedRecordings = localRoomRecordings.filter((r) =>
      matchesUserIdentity({ ownerSub: r.ownerSub }, identity)
    );

    const timestamps = [
      ...matchedLinks.map((l) => Date.parse(l.createdAt || '')),
      ...matchedTalkIds.map((t) => Date.parse(t.createdAt || '')),
      ...matchedChannels.map((c) => Date.parse(c.updatedAt || c.createdAt || '')),
      ...matchedEpisodes.map((e) => Date.parse(e.publishedAt || '')),
      ...matchedLiveSpaces.map((s) => Date.parse(s.startedAt || '')),
      ...matchedRecordings.map((r) => Date.parse(r.createdAt || '')),
    ].filter((n) => Number.isFinite(n) && n > 0);

    const payload = buildRtcInternalUserSummaryPayload({
      linksCount: matchedLinks.length,
      talkIdsCount: matchedTalkIds.length,
      roomLinksCount: matchedRoomLinks.length,
      castChannelsCount: matchedChannels.length,
      castEpisodesCount: matchedEpisodes.length,
      castLiveSpacesCount: matchedLiveSpaces.length,
      recordingsCount: matchedRecordings.length,
      recentLinkTitle: matchedRoomLinks[0]?.title || matchedLinks[0]?.title || null,
      recentTalkId: matchedTalkIds[0]?.talkCode || null,
      recentChannelName: matchedChannels[0]?.name || null,
      lastActivityAt: timestamps.length > 0 ? Math.max(...timestamps) : null,
      requestedServiceId: typeof req.query.serviceId === 'string' ? req.query.serviceId : null,
      requestedDomain: typeof req.query.domain === 'string' ? req.query.domain : null,
    });

    return res.status(200).json(payload);
  });

  // 0b. OIDC PKCE Callback Pages (/auth/callback & /auth/callback/)
  app.get(['/auth/callback', '/auth/callback/'], (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return res.status(200).send(buildLocalOidcCallbackHtml());
  });

  // 0c. OIDC PKCE Token Exchange, Userinfo & Revocation Proxy (/api/auth/*)
  app.post('/api/auth/token', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = (req.body || {}) as {
      code?: string;
      code_verifier?: string;
      redirect_uri?: string;
      client_id?: string;
    };
    const code = String(body.code || '').trim();
    const codeVerifier = String(body.code_verifier || '').trim();
    const redirectUri = String(body.redirect_uri || '').trim();
    const clientId = String(body.client_id || AUTH0_CLIENT_ID).trim() || AUTH0_CLIENT_ID;
    if (!code || !codeVerifier || !redirectUri) {
      return res.status(400).json({
        error: 'invalid_request',
        error_description: 'Parameter code, code_verifier, dan redirect_uri wajib diisi.',
      });
    }
    try {
      const tokenRes = await fetch(`${VZ_ACCOUNTS_ISSUER}/oauth/token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          client_id: clientId,
          code,
          redirect_uri: redirectUri,
          code_verifier: codeVerifier,
        }).toString(),
      });
      const tokenJson = (await tokenRes.json().catch(() => null)) as {
        access_token?: string;
        id_token?: string;
        expires_in?: number;
        token_type?: string;
        scope?: string;
        error?: string;
        error_description?: string;
      } | null;
      if (!tokenRes.ok || !tokenJson?.access_token) {
        return res.status(tokenRes.status || 400).json({
          error: tokenJson?.error || 'token_exchange_failed',
          error_description: tokenJson?.error_description || 'Penukaran token Akun VZ gagal.',
        });
      }
      const verifiedUser = await verifyVzAccessTokenLocal(tokenJson.access_token);
      return res.status(200).json({
        access_token: tokenJson.access_token,
        id_token: tokenJson.id_token,
        expires_in: tokenJson.expires_in || 3600,
        token_type: tokenJson.token_type || 'Bearer',
        scope: tokenJson.scope || 'openid profile email',
        user: verifiedUser
          ? {
              sub: verifiedUser.sub,
              legacy_auth0_sub: verifiedUser.legacyAuth0Sub || null,
              email: verifiedUser.email,
              vz_mail: verifiedUser.vzMail || null,
              name: verifiedUser.name,
              preferred_username: verifiedUser.preferredUsername,
              picture: verifiedUser.picture,
              email_verified: true,
            }
          : undefined,
      });
    } catch {
      return res.status(502).json({
        error: 'upstream_unavailable',
        error_description: 'Server Akun VZ sedang tidak dapat dijangkau.',
      });
    }
  });

  app.get('/api/auth/userinfo', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const user = await resolveVerifiedAuth0User(req);
    if (!user) {
      return res.status(401).json({ error: 'Token Akun VZ tidak valid.' });
    }
    return res.status(200).json({
      sub: user.sub,
      legacy_auth0_sub: user.legacyAuth0Sub || null,
      email: user.email,
      vz_mail: user.vzMail || null,
      name: user.name,
      preferred_username: user.preferredUsername,
      picture: user.picture,
      email_verified: true,
    });
  });

  app.post('/api/auth/revoke', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = String((req.body as { token?: string } | undefined)?.token || '').trim();
    if (token) {
      tokenCache.delete(`rtc:vzacct:${hashTokenKey(token)}`);
      fetch(`${VZ_ACCOUNTS_ISSUER}/oauth/revoke`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token, client_id: AUTH0_CLIENT_ID }).toString(),
      }).catch(() => {});
    }
    return res.status(200).json({ ok: true });
  });

  // 1. Ecosystem Public Runtime Config
  app.get('/api/config', (_req, res) => {
    res.json({
      issuer: VZ_ACCOUNTS_ISSUER,
      domain: AUTH0_DOMAIN,
      clientId: AUTH0_CLIENT_ID,
      audience: '',
      talkDomain: process.env.VITE_TALK_DOMAIN || 'talk.vz.gay',
      roomDomain: process.env.VITE_ROOM_DOMAIN || 'room.vz.gay',
      castDomain: process.env.VITE_CAST_DOMAIN || 'cast.vz.gay',
      portalUrl: 'https://vz.gay/services',
      myAccountUrl: MYACCOUNT_URL,
    });
  });

  // 2. ICE Credentials Endpoint (called ONLY on explicit media / call start)
  app.post('/api/rtc/turn-credentials', async (_req, res) => {
    const turnId = process.env.TURN_SERVICE_ID;
    const turnToken = process.env.TURN_SERVICE_TOKEN;

    if (turnId && turnToken) {
      try {
        const cfRes = await fetch(
          `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(turnId)}/credentials/generate-ice-servers`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${turnToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ ttl: 86400 }),
          }
        );
        if (cfRes.ok) {
          const data = (await cfRes.json()) as { iceServers?: unknown };
          return res.json({
            iceServers: data.iceServers ?? [{ urls: 'stun:stun.cloudflare.com:3478' }],
          });
        }
      } catch {
        // Fallback to STUN below
      }
    }

    return res.json({
      iceServers: [
        { urls: 'stun:stun.cloudflare.com:3478' },
        { urls: 'stun:stun.l.google.com:19302' },
      ],
    });
  });

  // 3. Managed Links — Public Directory & Safe Resolver
  app.get('/api/links/public', (req, res) => {
    const service = req.query.service;
    const publicLinks = filterPublicDirectoryItems(managedLinksStore)
      .filter((l) => l.isActive && !l.isRevoked)
      .filter((l) => !service || l.service === service)
      .map(toLinkDescriptor);
    res.json({ links: publicLinks });
  });

  app.get('/api/links/resolve/:service/:slug', (req, res) => {
    const service = req.params.service as ServiceType;
    const slug = normalizeRoomCode(req.params.slug);
    const found = managedLinksStore.find((l) => l.service === service && l.slug === slug);
    if (!found) {
      return res.json({
        found: false,
        descriptor: {
          id: `adhoc-${service}-${slug}`,
          service,
          slug,
          title: service === 'talk' ? `Panggilan ${slug}` : `Ruang ${slug}`,
          description: '',
          visibility: 'unlisted',
          accessMode: 'open',
          hasPin: false,
          waitingRoomEnabled: false,
          allowlistEnabled: false,
          ownerName: 'Sesi Instan',
          isActive: true,
          isRevoked: false,
          requireKey: false,
          activeKeysCount: 0,
          isExpired: false,
          requiresAuth: service === 'talk',
          guestAllowed: service !== 'talk',
        } satisfies LinkPublicDescriptor,
      });
    }
    if (found.isRevoked) {
      return res.status(404).json({
        found: false,
        notFound: true,
        error: NEUTRAL_SLUG_NOT_FOUND_MESSAGE,
      });
    }
    res.json({ found: true, descriptor: toLinkDescriptor(found) });
  });

  // 4. Managed Links — Server-Side Hybrid Access Verification (supports ?key=pk_... & tombstone checks)
  app.post('/api/links/verify/:service/:slug', async (req: Request, res: Response) => {
    const service = req.params.service as ServiceType;
    const slug = normalizeRoomCode(req.params.slug);
    const { pin, guestNickname, key, accessKey } = (req.body ?? {}) as {
      pin?: string;
      guestNickname?: string;
      key?: string;
      accessKey?: string;
    };

    const verifiedUser = await resolveVerifiedAuth0User(req);
    const found = managedLinksStore.find((l) => l.service === service && l.slug === slug);

    if (!found) {
      const decision = evaluateLinkAccess(
        {
          service,
          visibility: 'unlisted',
          accessMode: 'open',
          hasPin: false,
          waitingRoomEnabled: false,
          allowedEmails: [],
          isActive: true,
          expiresAt: null,
        },
        {
          isAuthenticated: Boolean(verifiedUser),
          userEmail: verifiedUser?.email,
          guestNickname,
        }
      );
      return res.status(decision.allowed ? 200 : 403).json({
        decision,
        verifiedUser: verifiedUser ? { name: verifiedUser.name, email: verifiedUser.email } : null,
      });
    }

    const isHost = Boolean(
      verifiedUser &&
        matchesUserIdentity(
          { ownerSub: found.ownerSub, ownerEmail: found.ownerEmail },
          {
            vzSub: verifiedUser.sub,
            legacyAuth0Sub: verifiedUser.legacyAuth0Sub,
            email: verifiedUser.email,
            vzMail: verifiedUser.vzMail,
          }
        )
    );

    if (found.isRevoked) {
      return res.status(404).json({
        notFound: true,
        decision: {
          status: 'not_found',
          allowed: false,
          reason: NEUTRAL_SLUG_NOT_FOUND_MESSAGE,
        },
      });
    }

    const submittedKey = (
      typeof key === 'string'
        ? key
        : typeof accessKey === 'string'
          ? accessKey
          : typeof req.query.key === 'string'
            ? req.query.key
            : ''
    ).trim();

    const rlKey = `rtc:pinrl:${getClientIp(req)}:${service}:${slug}`;

    if (found.hasPin && !isHost && !submittedKey) {
      const rl = pinRateLimiter.check(rlKey);
      if (rl.blocked) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({
          decision: {
            status: 'rate_limited',
            allowed: false,
            reason: `Terlalu banyak percobaan PIN salah. Silakan tunggu ${rl.retryAfterSec} detik sebelum mencoba lagi.`,
          },
          descriptor: toLinkDescriptor(found),
          isHost: false,
        });
      }
    }

    const pinSubmitted = typeof pin === 'string' && pin.trim().length > 0;
    const pinValid = found.hasPin
      ? pinSubmitted
        ? verifyPinHash(pin, found.pinHash)
        : undefined
      : undefined;

    if (found.hasPin && !isHost && pinSubmitted) {
      if (pinValid) {
        pinRateLimiter.clear(rlKey);
      } else {
        pinRateLimiter.recordFailure(rlKey);
      }
    }

    const userActiveTalkIds = verifiedUser
      ? localTalkIds
          .filter((t) => t.status === 'active' && matchesUserIdentity({ ownerSub: t.ownerSub }, verifiedUser))
          .map((t) => t.normalizedCode)
      : [];

    const decision = evaluateLinkAccess(found, {
      isAuthenticated: Boolean(verifiedUser),
      userEmail: verifiedUser?.email,
      userActiveTalkIds,
      guestNickname,
      pinValid,
      accessKey: isHost ? undefined : submittedKey,
    });

    if ((decision.allowed || decision.status === 'waiting_room') && decision.matchedAccessKey) {
      found.accessKeys = (found.accessKeys || []).map((k) =>
        k.key === decision.matchedAccessKey
          ? { ...k, usedCount: k.usedCount + 1, lastUsedAt: new Date().toISOString() }
          : k
      );
    }

    if (decision.allowed) {
      found.visitCount += 1;
    }

    const statusCode =
      decision.allowed || decision.status === 'waiting_room'
        ? 200
        : decision.status === 'require_auth'
          ? 401
          : decision.status === 'revoked'
            ? 410
            : 403;

    const mediaGrant = decision.allowed && service === 'cast' ? issueLocalCastGrant(slug) : undefined;
    return res.status(statusCode).json({
      decision,
      descriptor: toLinkDescriptor(found),
      isHost,
      mediaGrant,
    });
  });

  // 5. Managed Links — Authenticated Dashboard CRUD (Requires Verified Akun VZ)
  app.get('/api/links/mine', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Silakan masuk dengan Akun VZ untuk mengelola tautan.' });
    }
    const isMine = (l: ManagedLinkInternal) =>
      matchesUserIdentity({ ownerSub: l.ownerSub, ownerEmail: l.ownerEmail }, verifiedUser);
    const mine = managedLinksStore
      .filter((l) => !l.isRevoked && isMine(l))
      .map((l) => toPublicLink(l, verifiedUser));
    const revokedLinks = managedLinksStore
      .filter((l) => l.isRevoked && isMine(l))
      .sort((a, b) => Date.parse(b.revokedAt || b.createdAt) - Date.parse(a.revokedAt || a.createdAt))
      .map((l) => toPublicLink(l, verifiedUser));
    return res.json({ links: mine, revokedLinks });
  });

  app.post('/api/links', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib masuk Akun VZ untuk membuat tautan baru.' });
    }

    const body = (req.body ?? {}) as {
      service?: ServiceType;
      slug?: string;
      title?: string;
      description?: string;
      visibility?: LinkVisibility;
      accessMode?: AccessMode;
      pin?: string;
      waitingRoomEnabled?: boolean;
      allowedEmails?: string | string[];
      requireKey?: boolean;
      recordingEnabled?: boolean;
      expiresAt?: string | null;
    };

    const service: ServiceType =
      body.service === 'talk' || body.service === 'room' || body.service === 'cast'
        ? body.service
        : 'room';
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (title.length < 3) {
      return res.status(400).json({ error: 'Judul tautan minimal 3 karakter.' });
    }

    const customSlug = typeof body.slug === 'string' ? body.slug.trim() : '';
    let slug = '';
    let reclaimedFromTombstone = false;
    if (customSlug) {
      slug = normalizeRoomCode(customSlug);
      if (slug.length < 3) {
        return res.status(400).json({ error: 'Slug kustom minimal 3 karakter huruf/angka.' });
      }
      const existingIndex = managedLinksStore.findIndex((l) => l.service === service && l.slug === slug);
      if (existingIndex !== -1) {
        const existing = managedLinksStore[existingIndex];
        const canReclaim = canOwnerReclaimTombstone(
          {
            isRevoked: existing.isRevoked,
            ownerSub: existing.ownerSub,
            ownerEmail: existing.ownerEmail,
            revocationReason: existing.revocationReason,
          },
          verifiedUser
        );
        if (!canReclaim) {
          return res.status(409).json({ error: NEUTRAL_SLUG_CONFLICT_MESSAGE });
        }
        managedLinksStore.splice(existingIndex, 1);
        reclaimedFromTombstone = true;
      }
    } else {
      slug = generateUniqueLocalSlug(service);
    }

    // Talk 1:1 cannot be publicly indexed (always unlisted or private)
    let visibility: LinkVisibility =
      body.visibility === 'public' || body.visibility === 'unlisted' || body.visibility === 'private'
        ? body.visibility
        : 'unlisted';
    if (service === 'talk' && visibility === 'public') {
      visibility = 'unlisted';
    }

    const allowedEmails = Array.isArray(body.allowedEmails)
      ? parseAllowlistEmails(body.allowedEmails.join(','))
      : typeof body.allowedEmails === 'string'
        ? parseAllowlistEmails(body.allowedEmails)
        : [];

    const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (rawPin && (rawPin.length < 4 || rawPin.length > 16)) {
      return res.status(400).json({ error: 'PIN harus terdiri dari 4 hingga 16 karakter.' });
    }

    const waitingRoomEnabled = Boolean(body.waitingRoomEnabled && service === 'room');
    let accessMode: AccessMode = 'open';
    if (visibility === 'private') {
      if (allowedEmails.length > 0) accessMode = 'allowlist';
      else if (rawPin) accessMode = 'pin';
      else if (waitingRoomEnabled) accessMode = 'waiting_room';
      else accessMode = 'sso_only';
    }

    const created: ManagedLinkInternal = {
      id: `lnk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      service,
      slug,
      title,
      description: typeof body.description === 'string' ? body.description.trim().slice(0, 280) : '',
      visibility,
      accessMode,
      hasPin: Boolean(rawPin && visibility === 'private'),
      pinHash: rawPin && visibility === 'private' ? hashPin(rawPin) : null,
      waitingRoomEnabled: visibility === 'private' && waitingRoomEnabled,
      allowedEmails: visibility === 'private' ? allowedEmails : [],
      ownerSub: verifiedUser.sub,
      ownerName: verifiedUser.name,
      ownerEmail: verifiedUser.email,
      isActive: true,
      isRevoked: false,
      revokedAt: null,
      revocationReason: null,
      replacedBySlug: null,
      requireKey: Boolean(body.requireKey),
      accessKeys: [],
      recordingEnabled: Boolean(service === 'room' && body.recordingEnabled),
      expiresAt: typeof body.expiresAt === 'string' && body.expiresAt.trim() ? body.expiresAt : null,
      createdAt: new Date().toISOString(),
      visitCount: 0,
    };

    managedLinksStore.unshift(created);
    return res.status(201).json({ link: toPublicLink(created, verifiedUser), reclaimedFromTombstone });
  });

  // 5b. Tombstone Soft-Revoke & Rotate Slug (`POST /api/links/:id/rotate`)
  app.post('/api/links/:id/rotate', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengganti tautan.' });
    }
    const target = managedLinksStore.find((l) => l.id === req.params.id && !l.isRevoked);
    if (!target) return res.status(404).json({ error: 'Tautan tidak ditemukan.' });
    if (target.ownerSub !== verifiedUser.sub && target.ownerEmail !== verifiedUser.email) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin merotasi tautan ini.' });
    }

    const oldSlug = target.slug;
    const newSlug = generateUniqueLocalSlug(target.service);
    const nowIso = new Date().toISOString();

    // Insert permanent tombstone entry for oldSlug (0% reuse guarantee for others; owner can reclaim)
    managedLinksStore.push({
      id: `tmb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      service: target.service,
      slug: oldSlug,
      title: target.title,
      description: 'Tombstone tautan yang telah dicabut',
      visibility: 'private',
      accessMode: 'sso_only',
      hasPin: false,
      pinHash: null,
      waitingRoomEnabled: false,
      allowedEmails: [],
      ownerSub: target.ownerSub,
      ownerName: target.ownerName,
      ownerEmail: target.ownerEmail,
      isActive: false,
      isRevoked: true,
      revokedAt: nowIso,
      revocationReason: 'owner_rotated',
      replacedBySlug: newSlug,
      requireKey: false,
      accessKeys: [],
      recordingEnabled: false,
      expiresAt: null,
      createdAt: nowIso,
      visitCount: 0,
    });

    target.slug = newSlug;
    if (target.service === 'cast') {
      syncLocalCastCompanions({
        oldSlug,
        nextSlug: newSlug,
        nextVisibility: target.visibility,
        nextIsActive: target.isActive,
      });
    }
    return res.json({
      link: toPublicLink(target, verifiedUser),
      previousSlug: oldSlug,
      newSlug,
    });
  });

  // 5b-2. Verified Original Owner Reclaim Tombstone Slug (`POST /api/links/:id/reclaim`)
  app.post('/api/links/:id/reclaim', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk memulihkan slug milik Anda.' });
    }
    const target = managedLinksStore.find((l) => l.id === req.params.id && l.isRevoked);
    if (!target) return res.status(404).json({ error: 'Riwayat slug tidak ditemukan.' });

    const canReclaim = canOwnerReclaimTombstone(
      {
        isRevoked: target.isRevoked,
        ownerSub: target.ownerSub,
        ownerEmail: target.ownerEmail,
        revocationReason: target.revocationReason,
      },
      verifiedUser
    );
    if (!canReclaim) {
      return res.status(403).json({
        error: 'Slug ini dikunci secara permanen dan tidak dapat dipulihkan.',
      });
    }

    target.isActive = true;
    target.isRevoked = false;
    target.revokedAt = null;
    target.revocationReason = null;
    target.replacedBySlug = null;

    if (target.service === 'cast') {
      syncLocalCastCompanions({
        oldSlug: target.slug,
        nextVisibility: target.visibility,
        nextIsActive: true,
      });
    }

    return res.json({
      link: toPublicLink(target, verifiedUser),
      reclaimed: true,
    });
  });

  // 5c. Manage One-Time / Quota-Limited Personal Access Keys (`POST /api/links/:id/keys`)
  app.post('/api/links/:id/keys', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengelola kunci akses tautan.' });
    }
    const target = managedLinksStore.find((l) => l.id === req.params.id && !l.isRevoked);
    if (!target) return res.status(404).json({ error: 'Tautan tidak ditemukan.' });
    if (target.ownerSub !== verifiedUser.sub && target.ownerEmail !== verifiedUser.email) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengelola kunci tautan ini.' });
    }

    const body = (req.body ?? {}) as {
      action?: 'generate' | 'revoke_key' | 'delete_key' | 'toggle_require';
      count?: number;
      labelPrefix?: string;
      maxUses?: number;
      key?: string;
      requireKey?: boolean;
    };

    if (body.action === 'generate') {
      target.accessKeys = generatePersonalAccessKeys(
        Number(body.count) || 1,
        target.accessKeys || [],
        typeof body.labelPrefix === 'string' ? body.labelPrefix : 'Undangan',
        Number(body.maxUses) || 1
      );
      if (typeof body.requireKey === 'boolean') {
        target.requireKey = body.requireKey;
      }
    } else if (body.action === 'revoke_key' && typeof body.key === 'string') {
      target.accessKeys = (target.accessKeys || []).map((k) =>
        k.key === body.key ? { ...k, isRevoked: true } : k
      );
    } else if (body.action === 'delete_key' && typeof body.key === 'string') {
      target.accessKeys = (target.accessKeys || []).filter((k) => k.key !== body.key);
    } else if (body.action === 'toggle_require' && typeof body.requireKey === 'boolean') {
      target.requireKey = body.requireKey;
    }

    return res.json({ link: toPublicLink(target, verifiedUser) });
  });

  app.patch('/api/links/:id', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengubah tautan.' });
    }
    const target = managedLinksStore.find((l) => l.id === req.params.id && !l.isRevoked);
    if (!target) return res.status(404).json({ error: 'Tautan tidak ditemukan.' });
    if (target.ownerSub !== verifiedUser.sub && target.ownerEmail !== verifiedUser.email) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengubah tautan ini.' });
    }

    const body = (req.body ?? {}) as {
      slug?: string;
      title?: string;
      description?: string;
      visibility?: LinkVisibility;
      pin?: string;
      clearPin?: boolean;
      waitingRoomEnabled?: boolean;
      allowedEmails?: string | string[];
      requireKey?: boolean;
      recordingEnabled?: boolean;
      isActive?: boolean;
      expiresAt?: string | null;
    };

    const previousSlug = target.slug;
    if (typeof body.slug === 'string' && body.slug.trim()) {
      const requestedSlug = normalizeRoomCode(body.slug.trim());
      if (requestedSlug.length < 3) {
        return res.status(400).json({ error: 'Slug kustom minimal 3 karakter huruf/angka.' });
      }
      if (requestedSlug !== target.slug) {
        const conflictIndex = managedLinksStore.findIndex(
          (l) => l.service === target.service && l.slug === requestedSlug && l.id !== target.id
        );
        if (conflictIndex !== -1) {
          const conflict = managedLinksStore[conflictIndex];
          const canReclaim = canOwnerReclaimTombstone(
            {
              isRevoked: conflict.isRevoked,
              ownerSub: conflict.ownerSub,
              ownerEmail: conflict.ownerEmail,
              revocationReason: conflict.revocationReason,
            },
            verifiedUser
          );
          if (!canReclaim) {
            return res.status(409).json({ error: NEUTRAL_SLUG_CONFLICT_MESSAGE });
          }
          managedLinksStore.splice(conflictIndex, 1);
        }

        const oldSlug = target.slug;
        const nowIso = new Date().toISOString();
        managedLinksStore.push({
          id: `tmb-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          service: target.service,
          slug: oldSlug,
          title: target.title,
          description: 'Tombstone tautan yang telah diganti slug-nya',
          visibility: 'private',
          accessMode: 'sso_only',
          hasPin: false,
          pinHash: null,
          waitingRoomEnabled: false,
          allowedEmails: [],
          ownerSub: target.ownerSub,
          ownerName: target.ownerName,
          ownerEmail: target.ownerEmail,
          isActive: false,
          isRevoked: true,
          revokedAt: nowIso,
          revocationReason: 'owner_rotated',
          replacedBySlug: requestedSlug,
          requireKey: false,
          accessKeys: [],
          recordingEnabled: false,
          expiresAt: null,
          createdAt: nowIso,
          visitCount: 0,
        });
        target.slug = requestedSlug;
      }
    }

    if (typeof body.title === 'string' && body.title.trim().length >= 3) {
      target.title = body.title.trim();
    }
    if (typeof body.description === 'string') {
      target.description = body.description.trim().slice(0, 280);
    }
    if (typeof body.isActive === 'boolean') {
      target.isActive = body.isActive;
    }
    if (typeof body.requireKey === 'boolean') {
      target.requireKey = body.requireKey;
    }
    if (typeof body.recordingEnabled === 'boolean' && target.service === 'room') {
      target.recordingEnabled = body.recordingEnabled;
    }
    if (body.visibility === 'public' || body.visibility === 'unlisted' || body.visibility === 'private') {
      target.visibility = target.service === 'talk' && body.visibility === 'public' ? 'unlisted' : body.visibility;
    }
    if (body.clearPin) {
      target.hasPin = false;
      target.pinHash = null;
    } else if (typeof body.pin === 'string' && body.pin.trim()) {
      const p = body.pin.trim();
      if (p.length < 4 || p.length > 16) {
        return res.status(400).json({ error: 'PIN harus 4–16 karakter.' });
      }
      target.hasPin = true;
      target.pinHash = hashPin(p);
    }
    if (typeof body.waitingRoomEnabled === 'boolean' && target.service === 'room') {
      target.waitingRoomEnabled = body.waitingRoomEnabled;
    }
    if (body.allowedEmails !== undefined) {
      target.allowedEmails = Array.isArray(body.allowedEmails)
        ? parseAllowlistEmails(body.allowedEmails.join(','))
        : parseAllowlistEmails(body.allowedEmails);
    }
    if (body.expiresAt !== undefined) {
      target.expiresAt = body.expiresAt && body.expiresAt.trim() ? body.expiresAt : null;
    }

    if (target.visibility !== 'private') {
      target.accessMode = 'open';
      target.hasPin = false;
      target.pinHash = null;
      target.waitingRoomEnabled = false;
      target.allowedEmails = [];
    } else if (target.allowedEmails.length > 0) {
      target.accessMode = 'allowlist';
    } else if (target.hasPin) {
      target.accessMode = 'pin';
    } else if (target.waitingRoomEnabled) {
      target.accessMode = 'waiting_room';
    } else {
      target.accessMode = 'sso_only';
    }

    if (target.service === 'cast') {
      syncLocalCastCompanions({
        oldSlug: previousSlug,
        nextSlug: target.slug,
        nextTitle: target.title,
        nextDescription: target.description,
        nextVisibility: target.visibility,
        nextIsActive: target.isActive,
      });
    }

    return res.json({ link: toPublicLink(target, verifiedUser) });
  });

  app.delete('/api/links/:id', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mencabut tautan.' });
    }
    const target = managedLinksStore.find((l) => l.id === req.params.id && !l.isRevoked);
    if (!target) return res.status(404).json({ error: 'Tautan tidak ditemukan.' });
    if (target.ownerSub !== verifiedUser.sub && target.ownerEmail !== verifiedUser.email) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mencabut tautan ini.' });
    }
    // Tombstone soft-revoke: keep slug in store so it can never be reused by others (owner can reclaim)
    target.isActive = false;
    target.isRevoked = true;
    target.revokedAt = new Date().toISOString();
    target.revocationReason = 'owner_revoked';
    target.pinHash = null;
    target.allowedEmails = [];
    target.accessKeys = [];
    if (target.service === 'cast') {
      syncLocalCastCompanions({ oldSlug: target.slug, isRevoked: true });
    }
    return res.json({ deleted: true, revoked: true, id: target.id });
  });

  // 6. VZ Cast Media Upload, Gate-Protected Audio Streaming, Public Directory & Direct Lookup
  app.post(
    '/api/cast/media/upload',
    express.raw({ type: ['audio/*', 'video/webm', 'application/octet-stream'], limit: '100mb' }),
    async (req: Request, res: Response) => {
      const verifiedUser = await resolveVerifiedAuth0User(req);
      if (!verifiedUser) {
        return res
          .status(401)
          .json({ error: 'Wajib masuk dengan akun vz.gay (Auth0 SSO) untuk mengunggah berkas audio.' });
      }
      const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const rawMime = String(req.headers['content-type'] || 'audio/webm');
      const validation = validateMediaUploadMeta('cast_audio', rawMime, rawBuf.byteLength);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.reason || 'Berkas audio tidak valid.' });
      }
      const rawSlug = typeof req.query.slug === 'string' ? req.query.slug : '';
      const safeSlug = rawSlug.trim() ? normalizeRoomCode(rawSlug) : generateUniqueLocalSlug('cast');
      const r2ObjectKey = `cast/episodes/${safeSlug}-${crypto.randomBytes(4).toString('hex')}.${validation.extension}`;
      localMediaBlobs.set(r2ObjectKey, { buffer: rawBuf, mimeType: validation.normalizedMime });
      return res.status(201).json({
        r2ObjectKey,
        slug: safeSlug,
        mimeType: validation.normalizedMime,
        format: validation.castFormat,
        fileSizeBytes: rawBuf.byteLength,
        fileSizeMb: Number((rawBuf.byteLength / (1024 * 1024)).toFixed(2)),
      });
    }
  );

  app.get('/api/cast/media/:slug', async (req: Request, res: Response) => {
    const slug = normalizeRoomCode(req.params.slug);
    const ep = episodesStore.find((item) => item.slug === slug || item.id === req.params.slug);
    if (!ep) return res.status(404).json({ error: 'Episode tidak ditemukan.' });
    const objectKey = episodeObjectKeyById.get(ep.id);
    const blob = objectKey ? localMediaBlobs.get(objectKey) : undefined;
    if (!blob) return res.status(404).json({ error: 'Berkas audio belum tersedia.' });

    const companion = buildLocalCastLinkMap().get(ep.slug) || null;
    const verifiedUser = await resolveVerifiedAuth0User(req);
    const rawGrant =
      typeof req.headers['x-vz-grant'] === 'string'
        ? req.headers['x-vz-grant']
        : typeof req.query.grant === 'string'
          ? req.query.grant
          : null;
    const decision = evaluateDirectCastAccess(
      { visibility: ep.visibility, ownerSub: ep.ownerSub },
      companion,
      verifiedUser,
      { hasValidGateGrant: verifyLocalCastGrant(ep.slug, rawGrant) }
    );
    if (!decision.allowed) {
      return res.status(decision.httpStatus).json({ error: decision.reason || 'Akses audio ditolak.' });
    }

    const total = blob.buffer.byteLength;
    const rangeHeader = req.headers.range;
    res.setHeader('Content-Type', blob.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', ep.visibility === 'public' ? 'public, max-age=3600' : 'private, no-store');
    if (rangeHeader) {
      const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (start < total && start <= end) {
          const chunk = blob.buffer.subarray(start, end + 1);
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(chunk.byteLength));
          return res.send(chunk);
        }
      }
    }
    res.setHeader('Content-Length', String(total));
    return res.send(blob.buffer);
  });

  // 6b. VZ Cast Channels — YouTube-style Multi-Channel per SSO Account (decoupled from personal SSO name)
  app.get('/api/cast/channels', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    const publicChannels = castChannelsStore.filter((c) => c.visibility === 'public');
    const myChannels = verifiedUser
      ? castChannelsStore.filter((c) => c.ownerSub === verifiedUser.sub)
      : [];
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ channels: publicChannels, myChannels });
  });

  app.post('/api/cast/channels', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res
        .status(401)
        .json({ error: 'Hanya pengguna yang masuk dengan Auth0 SSO yang dapat membuat Channel VZ Cast.' });
    }
    const { name, slug: rawSlug, creatorAlias, description, category, accentColor, visibility } = req.body ?? {};
    const cleanName = typeof name === 'string' ? name.trim().slice(0, 80) : '';
    if (cleanName.length < 2) {
      return res.status(400).json({ error: 'Nama channel minimal 2 karakter.' });
    }
    const handleCheck = validateChannelHandleInput(rawSlug || cleanName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-'));
    if (!handleCheck.ok) {
      return res.status(400).json({ error: handleCheck.message, code: handleCheck.code });
    }
    const handle = handleCheck.handle;
    if (castChannelsStore.some((c) => c.slug === handle)) {
      return res.status(409).json({ error: `Handle @${handle} sudah digunakan oleh channel lain.` });
    }
    const cleanAlias =
      typeof creatorAlias === 'string' && creatorAlias.trim()
        ? creatorAlias.trim().slice(0, 64)
        : cleanName;
    const nowIso = new Date().toISOString();
    const created: CastChannel = {
      id: `ch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      slug: handle,
      name: cleanName,
      creatorAlias: cleanAlias,
      description: typeof description === 'string' ? description.trim().slice(0, 320) : '',
      category: typeof category === 'string' && category.trim() ? category.trim().slice(0, 60) : 'Umum',
      accentColor: sanitizeChannelAccentColor(accentColor),
      visibility: visibility === 'unlisted' ? 'unlisted' : 'public',
      ownerSub: verifiedUser.sub,
      createdAt: nowIso,
      updatedAt: nowIso,
      isAutoGrouped: false,
    };
    castChannelsStore.unshift(created);
    return res.status(201).json({ channel: created });
  });

  app.patch('/api/cast/channels/:id', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengubah Channel.' });
    }
    const target = castChannelsStore.find(
      (c) => c.id === req.params.id || c.slug === sanitizeChannelHandle(req.params.id)
    );
    if (!target) return res.status(404).json({ error: 'Channel tidak ditemukan.' });
    if (target.ownerSub !== verifiedUser.sub) {
      return res.status(403).json({ error: 'Hanya pemilik Channel yang dapat mengubah pengaturan ini.' });
    }
    const { name, slug: rawSlug, creatorAlias, description, category, accentColor, visibility } = req.body ?? {};
    const prevSlug = target.slug;
    if (typeof name === 'string' && name.trim().length >= 2) {
      target.name = name.trim().slice(0, 80);
    }
    if (rawSlug !== undefined) {
      const handleCheck = validateChannelHandleInput(rawSlug);
      if (!handleCheck.ok) {
        return res.status(400).json({ error: handleCheck.message, code: handleCheck.code });
      }
      if (castChannelsStore.some((c) => c.slug === handleCheck.handle && c.id !== target.id)) {
        return res.status(409).json({ error: `Handle @${handleCheck.handle} sudah digunakan.` });
      }
      target.slug = handleCheck.handle;
    }
    if (typeof creatorAlias === 'string') {
      target.creatorAlias = creatorAlias.trim().slice(0, 64) || target.name;
    }
    if (typeof description === 'string') {
      target.description = description.trim().slice(0, 320);
    }
    if (typeof category === 'string' && category.trim()) {
      target.category = category.trim().slice(0, 60);
    }
    if (accentColor !== undefined) {
      target.accentColor = sanitizeChannelAccentColor(accentColor);
    }
    if (visibility === 'public' || visibility === 'unlisted') {
      target.visibility = visibility;
    }
    target.updatedAt = new Date().toISOString();

    // Keep linked episodes & live spaces in sync with updated channel slug/name
    for (const ep of episodesStore) {
      if (ep.channelId === target.id || ep.channelSlug === prevSlug) {
        ep.channelId = target.id;
        ep.channelSlug = target.slug;
        ep.showName = target.name;
      }
    }
    for (const sp of liveSpacesStore) {
      if (sp.channelId === target.id || sp.channelSlug === prevSlug) {
        sp.channelId = target.id;
        sp.channelSlug = target.slug;
        sp.channelName = target.name;
      }
    }
    return res.json({ channel: target });
  });

  app.delete('/api/cast/channels/:id', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk menghapus Channel.' });
    }
    const idx = castChannelsStore.findIndex(
      (c) => c.id === req.params.id || c.slug === sanitizeChannelHandle(req.params.id)
    );
    if (idx === -1) return res.status(404).json({ error: 'Channel tidak ditemukan.' });
    if (castChannelsStore[idx].ownerSub !== verifiedUser.sub) {
      return res.status(403).json({ error: 'Hanya pemilik Channel yang dapat menghapus Channel ini.' });
    }
    const [removed] = castChannelsStore.splice(idx, 1);
    return res.json({ deleted: true, id: removed.id, slug: removed.slug });
  });

  app.get('/api/cast/episodes', (_req, res) => {
    const linkMap = buildLocalCastLinkMap();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ episodes: filterSynchronizedPublicCastItems(episodesStore, linkMap) });
  });

  app.get('/api/cast/episodes/:slug', async (req: Request, res: Response) => {
    const slug = normalizeRoomCode(req.params.slug);
    const ep = episodesStore.find((item) => item.slug === slug || item.id === req.params.slug);
    if (!ep) return res.status(404).json({ error: 'Episode tidak ditemukan.' });

    const companion = buildLocalCastLinkMap().get(ep.slug) || null;
    const verifiedUser = await resolveVerifiedAuth0User(req);
    const rawGrant =
      typeof req.headers['x-vz-grant'] === 'string'
        ? req.headers['x-vz-grant']
        : typeof req.query.grant === 'string'
          ? req.query.grant
          : null;
    const hasValidGateGrant = verifyLocalCastGrant(ep.slug, rawGrant);

    const decision = evaluateDirectCastAccess(
      { visibility: ep.visibility, ownerSub: ep.ownerSub },
      companion,
      verifiedUser,
      { hasValidGateGrant }
    );
    if (!decision.allowed) {
      const linkObj = managedLinksStore.find((l) => l.service === 'cast' && l.slug === ep.slug);
      return res.status(decision.httpStatus).json({
        requiresGate: decision.status === 'requires_gate',
        status: decision.status,
        error: decision.reason || 'Episode tidak dapat diakses.',
        descriptor: decision.status !== 'not_found' && linkObj ? toLinkDescriptor(linkObj) : undefined,
      });
    }

    const mediaGrant =
      ep.visibility === 'private' || companion?.requireKey || companion?.hasPin
        ? rawGrant && hasValidGateGrant
          ? rawGrant
          : issueLocalCastGrant(ep.slug)
        : undefined;
    return res.json({ episode: ep, isOwner: decision.isOwner, mediaGrant });
  });

  app.post('/api/cast/episodes', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res
        .status(401)
        .json({ error: 'Hanya pengguna yang masuk dengan Auth0 SSO yang dapat menerbitkan episode podcast.' });
    }

    const {
      title,
      slug: rawCustomSlug,
      showName,
      hostName: rawHostName,
      channelId: rawChannelId,
      channelSlug: rawChannelSlug,
      description,
      category,
      durationSec,
      format,
      fileSizeMb,
      fileSizeBytes,
      r2ObjectKey,
      visibility,
    } = req.body ?? {};
    if (typeof title !== 'string' || title.trim().length < 3) {
      return res.status(400).json({ error: 'Judul episode minimal 3 karakter.' });
    }

    const ownedChannel =
      (typeof rawChannelId === 'string' && rawChannelId
        ? castChannelsStore.find((c) => c.id === rawChannelId && c.ownerSub === verifiedUser.sub)
        : undefined) ||
      (typeof rawChannelSlug === 'string' && rawChannelSlug
        ? castChannelsStore.find(
            (c) => c.slug === sanitizeChannelHandle(rawChannelSlug) && c.ownerSub === verifiedUser.sub
          )
        : undefined);

    const covers = [COVER_EDGE, COVER_MIC, COVER_WAVE];
    const customSlug = typeof rawCustomSlug === 'string' && rawCustomSlug.trim() ? normalizeRoomCode(rawCustomSlug) : '';
    const slug = customSlug || generateUniqueLocalSlug('cast');
    const fmt: 'OPUS' | 'M4A' | 'MP3' =
      format === 'M4A' || format === 'MP3' || format === 'OPUS' ? format : 'OPUS';
    const vis: LinkVisibility =
      visibility === 'public' || visibility === 'unlisted' || visibility === 'private'
        ? visibility
        : 'public';

    const hasRealObject =
      typeof r2ObjectKey === 'string' && r2ObjectKey.startsWith('cast/episodes/') && localMediaBlobs.has(r2ObjectKey);
    const bytes = Number.isFinite(Number(fileSizeBytes))
      ? Number(fileSizeBytes)
      : Number.isFinite(Number(fileSizeMb))
        ? Math.round(Number(fileSizeMb) * 1024 * 1024)
        : 0;
    if (!hasRealObject || bytes <= 0) {
      return res.status(400).json({ error: 'Silakan unggah berkas audio terlebih dahulu sebelum menerbitkan episode.' });
    }

    const episodeId = `ep-${Date.now().toString(36)}`;
    episodeObjectKeyById.set(episodeId, r2ObjectKey);

    const effectiveShowName = ownedChannel
      ? ownedChannel.name
      : typeof showName === 'string' && showName.trim()
        ? showName.trim()
        : verifiedUser.name;
    const effectiveHostName = ownedChannel
      ? ownedChannel.creatorAlias || ownedChannel.name
      : typeof rawHostName === 'string' && rawHostName.trim()
        ? rawHostName.trim().slice(0, 64)
        : verifiedUser.name;

    const newEpisode: CastEpisode = {
      id: episodeId,
      slug,
      title: title.trim(),
      showName: effectiveShowName,
      hostName: effectiveHostName,
      ownerSub: verifiedUser.sub,
      channelId: ownedChannel?.id ?? null,
      channelSlug: ownedChannel?.slug ?? null,
      description:
        typeof description === 'string' && description.trim()
          ? description.trim()
          : 'Episode audio yang diterbitkan melalui VZ Cast.',
      category:
        typeof category === 'string' && category.trim()
          ? category.trim()
          : ownedChannel?.category || 'Umum',
      visibility: vis,
      accessMode: vis === 'private' ? 'sso_only' : 'open',
      publishedAt: new Date().toISOString().slice(0, 10),
      durationSec: Number.isFinite(Number(durationSec)) ? Math.max(1, Math.round(Number(durationSec))) : 0,
      fileSizeMb: Number((bytes / (1024 * 1024)).toFixed(2)),
      format: fmt,
      coverUrl: covers[episodesStore.length % covers.length],
      audioUrl: `/api/cast/media/${encodeURIComponent(slug)}`,
      hasAudioFile: true,
      plays: 0,
      synthSeed: episodesStore.length,
    };

    episodesStore.unshift(newEpisode);

    const existingOwnedLink = managedLinksStore.find(
      (l) =>
        l.service === 'cast' &&
        l.slug === slug &&
        (l.ownerSub === verifiedUser.sub || l.ownerEmail === verifiedUser.email)
    );
    if (existingOwnedLink) {
      existingOwnedLink.title = newEpisode.title;
      existingOwnedLink.description = newEpisode.description;
      existingOwnedLink.visibility = vis;
      existingOwnedLink.isActive = true;
      existingOwnedLink.isRevoked = false;
    } else {
      managedLinksStore.unshift({
        id: `lnk-${newEpisode.id}`,
        service: 'cast',
        slug: newEpisode.slug,
        title: newEpisode.title,
        description: newEpisode.description,
        visibility: vis,
        accessMode: vis === 'private' ? 'sso_only' : 'open',
        hasPin: false,
        pinHash: null,
        waitingRoomEnabled: false,
        allowedEmails: [],
        ownerSub: verifiedUser.sub,
        ownerName: verifiedUser.name,
        ownerEmail: verifiedUser.email,
        isActive: true,
        isRevoked: false,
        revokedAt: null,
        replacedBySlug: null,
        requireKey: false,
        accessKeys: [],
        recordingEnabled: false,
        expiresAt: null,
        createdAt: new Date().toISOString(),
        visitCount: 0,
      });
    }

    return res.status(201).json({ episode: newEpisode });
  });

  app.post('/api/cast/episodes/:id/play', async (req: Request, res: Response) => {
    const ep = episodesStore.find((item) => item.id === req.params.id || item.slug === normalizeRoomCode(req.params.id));
    if (!ep) return res.status(404).json({ error: 'Episode tidak ditemukan.' });
    const companion = buildLocalCastLinkMap().get(ep.slug) || null;
    const verifiedUser = await resolveVerifiedAuth0User(req);
    const rawGrant =
      typeof req.headers['x-vz-grant'] === 'string'
        ? req.headers['x-vz-grant']
        : typeof req.query.grant === 'string'
          ? req.query.grant
          : null;
    const decision = evaluateDirectCastAccess(
      { visibility: ep.visibility, ownerSub: ep.ownerSub },
      companion,
      verifiedUser,
      { hasValidGateGrant: verifyLocalCastGrant(ep.slug, rawGrant) }
    );
    if (!decision.allowed) {
      return res.status(decision.httpStatus).json({ error: decision.reason || 'Akses ditolak.' });
    }
    ep.plays += 1;
    return res.json({ id: ep.id, plays: ep.plays });
  });

  // 7. VZ Cast Podcast 2.0 RSS XML Feed (Global or Per-Channel `?channel=<slug>`)
  app.get('/api/cast/rss.xml', (req, res) => {
    const linkMap = buildLocalCastLinkMap();
    const publicEpisodes = filterSynchronizedPublicCastItems(episodesStore, linkMap);
    const publicSpaces = filterSynchronizedPublicCastItems(liveSpacesStore, linkMap);
    const rawChannelParam = typeof req.query.channel === 'string' ? req.query.channel : '';
    const requestedHandle = rawChannelParam ? sanitizeChannelHandle(rawChannelParam) : null;

    let selectedChannel:
      | { slug: string; name: string; creatorAlias?: string; description?: string; category?: string }
      | null = null;
    let scopedEpisodes = publicEpisodes;

    if (requestedHandle) {
      const catalog = deriveCastChannelCatalog(castChannelsStore, publicEpisodes, publicSpaces);
      const found = catalog.find((c) => c.slug === requestedHandle || c.id === rawChannelParam);
      if (found) {
        selectedChannel = {
          slug: found.slug,
          name: found.name,
          creatorAlias: found.creatorAlias,
          description: found.description,
          category: found.category,
        };
        scopedEpisodes = filterEpisodesByChannel(found, publicEpisodes);
      } else {
        selectedChannel = {
          slug: requestedHandle,
          name: `@${requestedHandle}`,
          creatorAlias: `@${requestedHandle}`,
          description: `Umpan RSS channel @${requestedHandle} di cast.vz.gay.`,
        };
        scopedEpisodes = [];
      }
    }

    const xml = buildCastRssXml({
      channel: selectedChannel,
      episodes: scopedEpisodes.map((ep) => ({
        id: ep.id,
        slug: ep.slug,
        title: ep.title,
        description: ep.description,
        hostName: ep.hostName,
        publishedAt: ep.publishedAt,
        durationSec: ep.durationSec,
        fileSizeBytes: Math.round((ep.fileSizeMb || 0) * 1024 * 1024),
        format: ep.format,
      })),
    });

    res.setHeader('Content-Type', 'application/rss+xml; charset=utf-8');
    res.send(xml);
  });

  // 8. VZ Cast Public Live Spaces, Direct Lookup, Start & End
  app.get('/api/cast/spaces', (_req, res) => {
    const linkMap = buildLocalCastLinkMap();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ spaces: filterSynchronizedPublicCastItems(liveSpacesStore, linkMap) });
  });

  app.get('/api/cast/spaces/:slug', async (req: Request, res: Response) => {
    const slug = normalizeRoomCode(req.params.slug);
    const sp = liveSpacesStore.find((item) => item.slug === slug || item.id === req.params.slug);
    if (!sp) return res.status(404).json({ error: 'Siaran live tidak ditemukan.' });
    const companion = buildLocalCastLinkMap().get(sp.slug) || null;
    const verifiedUser = await resolveVerifiedAuth0User(req);
    const rawGrant =
      typeof req.headers['x-vz-grant'] === 'string'
        ? req.headers['x-vz-grant']
        : typeof req.query.grant === 'string'
          ? req.query.grant
          : null;
    const decision = evaluateDirectCastAccess(
      { visibility: sp.visibility, ownerSub: sp.ownerSub },
      companion,
      verifiedUser,
      { hasValidGateGrant: verifyLocalCastGrant(sp.slug, rawGrant) }
    );
    if (!decision.allowed) {
      return res.status(decision.httpStatus).json({
        requiresGate: decision.status === 'requires_gate',
        status: decision.status,
        error: decision.reason || 'Siaran tidak dapat diakses.',
      });
    }
    return res.json({ space: sp, isOwner: decision.isOwner });
  });

  app.post('/api/cast/spaces/:id/end', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengakhiri siaran live.' });
    }
    const idx = liveSpacesStore.findIndex(
      (s) => s.id === req.params.id || s.slug === normalizeRoomCode(req.params.id)
    );
    if (idx === -1) return res.status(404).json({ error: 'Siaran live tidak ditemukan.' });
    if (liveSpacesStore[idx].ownerSub !== verifiedUser.sub) {
      return res.status(403).json({ error: 'Hanya Host penyelenggara yang dapat mengakhiri siaran ini.' });
    }
    const [removed] = liveSpacesStore.splice(idx, 1);
    return res.json({ ended: true, spaceId: removed.id, slug: removed.slug });
  });

  app.post('/api/cast/spaces', async (req, res) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res
        .status(401)
        .json({ error: 'Hanya pengguna yang masuk dengan Auth0 SSO yang dapat memulai siaran podcast live.' });
    }

    const {
      title,
      slug: rawCustomSlug,
      topic,
      isRecording,
      visibility,
      channelId: rawChannelId,
      channelSlug: rawChannelSlug,
    } = req.body ?? {};
    if (typeof title !== 'string' || title.trim().length < 3) {
      return res.status(400).json({ error: 'Judul ruang siaran minimal 3 karakter.' });
    }
    const ownedChannel =
      (typeof rawChannelId === 'string' && rawChannelId
        ? castChannelsStore.find((c) => c.id === rawChannelId && c.ownerSub === verifiedUser.sub)
        : undefined) ||
      (typeof rawChannelSlug === 'string' && rawChannelSlug
        ? castChannelsStore.find(
            (c) => c.slug === sanitizeChannelHandle(rawChannelSlug) && c.ownerSub === verifiedUser.sub
          )
        : undefined);
    const vis: LinkVisibility =
      visibility === 'public' || visibility === 'unlisted' || visibility === 'private'
        ? visibility
        : 'public';
    const customSlug = typeof rawCustomSlug === 'string' && rawCustomSlug.trim() ? normalizeRoomCode(rawCustomSlug) : '';
    const slug = customSlug || generateUniqueLocalSlug('cast');
    const effectiveHostName = ownedChannel ? ownedChannel.creatorAlias || ownedChannel.name : verifiedUser.name;

    const created: CastLiveSpace = {
      id: `space-${Date.now().toString(36)}`,
      slug,
      title: title.trim(),
      topic: typeof topic === 'string' && topic.trim() ? topic.trim() : 'Diskusi Terbuka · VZ Cast',
      hostName: effectiveHostName,
      ownerSub: verifiedUser.sub,
      channelId: ownedChannel?.id ?? null,
      channelSlug: ownedChannel?.slug ?? null,
      channelName: ownedChannel?.name ?? null,
      visibility: vis,
      accessMode: vis === 'private' ? 'sso_only' : 'open',
      startedAt: new Date().toISOString(),
      isRecording: Boolean(isRecording),
      listenersCount: 1,
      speakers: [
        {
          id: `sp-${Date.now().toString(36)}`,
          name: effectiveHostName,
          role: 'host',
          micOn: false, // Opt-in mic starts OFF
          isSpeaking: false,
          handRaised: false,
          accentColor: ownedChannel?.accentColor || '#2563EB',
        },
      ],
    };

    liveSpacesStore.unshift(created);
    if (!managedLinksStore.some((l) => l.service === 'cast' && l.slug === slug)) {
      managedLinksStore.unshift({
        id: `lnk-${created.id}`,
        service: 'cast',
        slug: created.slug,
        title: created.title,
        description: created.topic,
        visibility: vis,
        accessMode: vis === 'private' ? 'sso_only' : 'open',
        hasPin: false,
        pinHash: null,
        waitingRoomEnabled: false,
        allowedEmails: [],
        ownerSub: verifiedUser.sub,
        ownerName: verifiedUser.name,
        ownerEmail: verifiedUser.email,
        isActive: true,
        isRevoked: false,
        revokedAt: null,
        replacedBySlug: null,
        requireKey: false,
        accessKeys: [],
        recordingEnabled: false,
        expiresAt: null,
        createdAt: created.startedAt,
        visitCount: 0,
      });
    }
    return res.status(201).json({ space: created });
  });

  // 8b. VZ Room — Temporary 7-Day Recordings API (Local parity with Cloudflare Worker R2)
  function purgeExpiredLocalRoomRecordings(): void {
    const nowMs = Date.now();
    for (let i = localRoomRecordings.length - 1; i >= 0; i -= 1) {
      if (isRecordingExpired(localRoomRecordings[i].expiresAt, nowMs)) {
        localMediaBlobs.delete(localRoomRecordings[i].r2ObjectKey);
        localRoomRecordings.splice(i, 1);
      }
    }
  }

  function toPublicRoomRecording(rec: LocalRoomRecordingInternal): RoomRecording {
    return {
      id: rec.id,
      roomSlug: rec.roomSlug,
      ownerSub: rec.ownerSub,
      ownerName: rec.ownerName,
      title: rec.title,
      visibility: rec.visibility,
      hasPin: Boolean(rec.pinHash),
      mimeType: rec.mimeType,
      fileSizeBytes: rec.fileSizeBytes,
      durationSec: rec.durationSec,
      downloadUrl: `/api/room/recordings/${encodeURIComponent(rec.id)}/download`,
      shareUrl:
        rec.visibility === 'unlisted' ? `https://room.vz.gay/rec/${encodeURIComponent(rec.id)}` : undefined,
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      remainingLabel: formatRemainingRetention(rec.expiresAt),
    };
  }

  app.get('/api/room/recordings', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk melihat rekaman rapat.' });
    }
    purgeExpiredLocalRoomRecordings();
    const mine = localRoomRecordings
      .filter((r) => r.ownerSub === verifiedUser.sub)
      .map(toPublicRoomRecording);
    return res.json({ recordings: mine });
  });

  app.post(
    '/api/room/recordings',
    express.raw({ type: ['video/*', 'audio/*', 'application/octet-stream'], limit: '100mb' }),
    async (req: Request, res: Response) => {
      const verifiedUser = await resolveVerifiedAuth0User(req);
      if (!verifiedUser) {
        return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk menyimpan rekaman rapat ke Cloud 7 Hari.' });
      }
      const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const rawMime = String(req.headers['content-type'] || 'video/webm');
      const validation = validateMediaUploadMeta('room_recording', rawMime, rawBuf.byteLength);
      if (!validation.valid) {
        return res.status(400).json({ error: validation.reason || 'Format rekaman tidak valid.' });
      }
      const roomSlug = normalizeRoomCode(String(req.query.roomSlug || 'rapat')) || 'rapat';
      const title = String(req.query.title || '').trim().slice(0, 140) || `Rekaman Rapat ${roomSlug}`;
      const durationSec = Math.max(0, Math.round(Number(req.query.durationSec || 0)));
      const rawVis = String(req.query.visibility || 'private').trim();
      const visibility: 'private' | 'unlisted' = rawVis === 'unlisted' ? 'unlisted' : 'private';
      const rawPin = String(req.query.pin || req.headers['x-vz-recording-pin'] || '').trim();
      if (visibility === 'unlisted' && rawPin && (rawPin.length < 4 || rawPin.length > 16)) {
        return res.status(400).json({ error: 'Kode PIN tautan berbagi rekaman harus 4 hingga 16 karakter.' });
      }
      const pinHash = visibility === 'unlisted' && rawPin ? hashPin(rawPin) : null;

      const id = `rec-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      const r2ObjectKey = `room/recordings/local/${id}.${validation.extension}`;
      const createdAt = new Date().toISOString();
      const expiresAt = computeRoomRecordingExpiry(createdAt);

      localMediaBlobs.set(r2ObjectKey, { buffer: rawBuf, mimeType: validation.normalizedMime });
      const rec: LocalRoomRecordingInternal = {
        id,
        roomSlug,
        ownerSub: verifiedUser.sub,
        ownerName: verifiedUser.name,
        title,
        visibility,
        pinHash,
        mimeType: validation.normalizedMime,
        fileSizeBytes: rawBuf.byteLength,
        durationSec,
        r2ObjectKey,
        createdAt,
        expiresAt,
      };
      localRoomRecordings.unshift(rec);
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.status(201).json({ recording: toPublicRoomRecording(rec) });
    }
  );

  // Resolve 7-day shared recording (/api/room/recordings/:id/resolve) — Auto 404 on expiry or private non-owner
  app.get('/api/room/recordings/:id/resolve', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');

    const idx = localRoomRecordings.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({
        notFound: true,
        error: 'Rekaman tidak ditemukan atau telah kedaluwarsa setelah 7 hari (404).',
      });
    }
    const rec = localRoomRecordings[idx];
    if (isRecordingExpired(rec.expiresAt)) {
      localMediaBlobs.delete(rec.r2ObjectKey);
      localRoomRecordings.splice(idx, 1);
      return res.status(404).json({
        notFound: true,
        isExpired: true,
        error: 'Tautan rekaman ini telah melewati masa simpan 7 hari dan berkas telah dihapus otomatis (404).',
      });
    }

    const verifiedUser = await resolveVerifiedAuth0User(req);
    const rawGrant =
      typeof req.headers['x-vz-grant'] === 'string'
        ? req.headers['x-vz-grant']
        : typeof req.query.grant === 'string'
          ? req.query.grant
          : null;
    const hasValidPinGrant = verifyLocalRecordingGrant(rec.id, rawGrant);

    const decision = evaluateSharedRecordingAccess(
      {
        ownerSub: rec.ownerSub,
        visibility: rec.visibility,
        hasPin: Boolean(rec.pinHash),
        expiresAt: rec.expiresAt,
      },
      verifiedUser?.sub,
      { hasValidPinGrant }
    );

    if (decision.status === 'not_found') {
      return res.status(404).json({
        notFound: true,
        error: decision.reason || 'Rekaman tidak ditemukan (404).',
      });
    }

    const effectiveGrant =
      decision.allowed && (rec.pinHash || rec.visibility === 'private')
        ? rawGrant && hasValidPinGrant
          ? rawGrant
          : issueLocalRecordingGrant(rec.id)
        : undefined;
    const grantQuery = effectiveGrant ? `?grant=${encodeURIComponent(effectiveGrant)}` : '';

    return res.status(decision.httpStatus).json({
      status: decision.status,
      allowed: decision.allowed,
      isOwner: decision.isOwner,
      mediaGrant: effectiveGrant,
      recording: {
        id: rec.id,
        roomSlug: rec.roomSlug,
        ownerName: rec.ownerName,
        title: rec.title,
        visibility: rec.visibility,
        hasPin: Boolean(rec.pinHash),
        mimeType: rec.mimeType,
        fileSizeBytes: rec.fileSizeBytes,
        durationSec: rec.durationSec,
        createdAt: rec.createdAt,
        expiresAt: rec.expiresAt,
        remainingLabel: formatRemainingRetention(rec.expiresAt),
        isExpired: false,
        requiresPin: decision.status === 'requires_pin',
        streamUrl: decision.allowed
          ? `/api/room/recordings/${encodeURIComponent(rec.id)}/stream${grantQuery}`
          : undefined,
        downloadUrl: decision.allowed
          ? `/api/room/recordings/${encodeURIComponent(rec.id)}/download${grantQuery}`
          : undefined,
      },
    });
  });

  // Verify PIN for 7-day shared recording (/api/room/recordings/:id/verify)
  app.post('/api/room/recordings/:id/verify', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');

    const idx = localRoomRecordings.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ notFound: true, error: 'Rekaman tidak ditemukan (404).' });
    }
    const rec = localRoomRecordings[idx];
    if (isRecordingExpired(rec.expiresAt)) {
      localMediaBlobs.delete(rec.r2ObjectKey);
      localRoomRecordings.splice(idx, 1);
      return res.status(404).json({
        notFound: true,
        isExpired: true,
        error: 'Rekaman telah melewati masa simpan 7 hari (404).',
      });
    }

    const verifiedUser = await resolveVerifiedAuth0User(req);
    const isOwner = Boolean(verifiedUser && verifiedUser.sub === rec.ownerSub);
    if (rec.visibility === 'private' && !isOwner) {
      return res.status(404).json({ notFound: true, error: 'Rekaman tidak ditemukan (404).' });
    }

    const rawPin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    if (rec.pinHash && !isOwner) {
      const rlKey = `rtc:pinrl:${getClientIp(req)}:room:rec-${rec.id}`;
      const rl = pinRateLimiter.check(rlKey);
      if (rl.blocked) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return res.status(429).json({
          error: `Terlalu banyak percobaan PIN salah. Tunggu ${rl.retryAfterSec} detik.`,
        });
      }
      if (!verifyPinHash(rawPin, rec.pinHash)) {
        pinRateLimiter.recordFailure(rlKey);
        return res.status(403).json({
          error: 'Kode PIN rekaman tidak sesuai. Periksa kembali PIN dari penyelenggara.',
        });
      }
      pinRateLimiter.clear(rlKey);
    }

    const mediaGrant = issueLocalRecordingGrant(rec.id);
    const grantQuery = `?grant=${encodeURIComponent(mediaGrant)}`;
    return res.json({
      allowed: true,
      mediaGrant,
      streamUrl: `/api/room/recordings/${encodeURIComponent(rec.id)}/stream${grantQuery}`,
      downloadUrl: `/api/room/recordings/${encodeURIComponent(rec.id)}/download${grantQuery}`,
    });
  });

  // Stream & Download 7-day recording with HTTP Range support & strict 404 expiry
  app.get('/api/room/recordings/:id/:mode(stream|download)', async (req: Request, res: Response) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'private, no-store, max-age=0');

    const mode = req.params.mode === 'stream' ? 'stream' : 'download';
    const idx = localRoomRecordings.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ notFound: true, error: 'Rekaman rapat tidak ditemukan (404).' });
    const rec = localRoomRecordings[idx];
    if (isRecordingExpired(rec.expiresAt)) {
      localMediaBlobs.delete(rec.r2ObjectKey);
      localRoomRecordings.splice(idx, 1);
      return res.status(404).json({
        notFound: true,
        isExpired: true,
        error: 'Masa simpan 7 hari telah berakhir dan rekaman telah dihapus otomatis (404).',
      });
    }

    const verifiedUser = await resolveVerifiedAuth0User(req);
    const rawGrant =
      typeof req.headers['x-vz-grant'] === 'string'
        ? req.headers['x-vz-grant']
        : typeof req.query.grant === 'string'
          ? req.query.grant
          : null;
    const hasValidPinGrant = verifyLocalRecordingGrant(rec.id, rawGrant);

    const decision = evaluateSharedRecordingAccess(
      {
        ownerSub: rec.ownerSub,
        visibility: rec.visibility,
        hasPin: Boolean(rec.pinHash),
        expiresAt: rec.expiresAt,
      },
      verifiedUser?.sub,
      { hasValidPinGrant }
    );

    if (!decision.allowed) {
      return res.status(decision.httpStatus).json({ error: decision.reason || 'Akses rekaman ditolak.' });
    }

    const blob = localMediaBlobs.get(rec.r2ObjectKey);
    if (!blob) return res.status(404).json({ notFound: true, error: 'Berkas rekaman tidak ditemukan (404).' });
    const ext = rec.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const total = blob.buffer.byteLength;

    res.setHeader('Content-Type', rec.mimeType);
    res.setHeader('Accept-Ranges', 'bytes');
    if (mode === 'download') {
      res.setHeader('Content-Disposition', `attachment; filename="${rec.roomSlug}-${rec.id}.${ext}"`);
    }

    const rangeHeader = req.headers.range;
    if (mode === 'stream' && rangeHeader) {
      const m = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
      if (m) {
        const start = Number(m[1]);
        const end = m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
        if (start < total && start <= end) {
          const chunk = blob.buffer.subarray(start, end + 1);
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(chunk.byteLength));
          return res.send(chunk);
        }
      }
    }

    res.setHeader('Content-Length', String(total));
    return res.send(blob.buffer);
  });

  app.patch('/api/room/recordings/:id', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengubah pengaturan rekaman.' });
    }
    const idx = localRoomRecordings.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Rekaman tidak ditemukan (404).' });
    const rec = localRoomRecordings[idx];
    if (rec.ownerSub !== verifiedUser.sub) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin mengubah rekaman ini.' });
    }
    if (isRecordingExpired(rec.expiresAt)) {
      localMediaBlobs.delete(rec.r2ObjectKey);
      localRoomRecordings.splice(idx, 1);
      return res.status(404).json({ error: 'Rekaman telah melewati masa simpan 7 hari (404).' });
    }

    const body = (req.body ?? {}) as {
      visibility?: 'private' | 'unlisted';
      pin?: string | null;
      clearPin?: boolean;
    };
    if (body.visibility === 'unlisted' || body.visibility === 'private') {
      rec.visibility = body.visibility;
    }
    if (rec.visibility === 'private' || body.clearPin) {
      rec.pinHash = null;
    } else if (typeof body.pin === 'string' && body.pin.trim()) {
      const trimmedPin = body.pin.trim();
      if (trimmedPin.length < 4 || trimmedPin.length > 16) {
        return res.status(400).json({ error: 'Kode PIN rekaman harus 4 hingga 16 karakter.' });
      }
      rec.pinHash = hashPin(trimmedPin);
    }
    return res.json({ recording: toPublicRoomRecording(rec) });
  });

  app.delete('/api/room/recordings/:id', async (req: Request, res: Response) => {
    const verifiedUser = await resolveVerifiedAuth0User(req);
    if (!verifiedUser) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk menghapus rekaman rapat.' });
    }
    const idx = localRoomRecordings.findIndex((r) => r.id === req.params.id);
    if (idx === -1) return res.status(404).json({ error: 'Rekaman tidak ditemukan.' });
    if (localRoomRecordings[idx].ownerSub !== verifiedUser.sub) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin menghapus rekaman ini.' });
    }
    localMediaBlobs.delete(localRoomRecordings[idx].r2ObjectKey);
    localRoomRecordings.splice(idx, 1);
    return res.json({ deleted: true, id: req.params.id });
  });

  // ============================================================================
  // VZ Talk ID Management (Max 5 Concurrent Active IDs / SSO, Tombstone, ?key=)
  // ============================================================================
  const resolveDevOrAuthUser = async (req: Request): Promise<VerifiedAuth0User | null> => {
    const verified = await resolveVerifiedAuth0User(req);
    if (verified) return verified;
    // Allow local dev testing via explicit dev header ONLY on localhost
    const host = (req.hostname || '').toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1';
    const devSub = req.headers['x-vz-dev-sub'];
    if (isLocal && typeof devSub === 'string' && devSub.trim()) {
      return {
        sub: devSub.trim(),
        email: String(req.headers['x-vz-dev-email'] || 'dev@vz.gay').toLowerCase(),
        name: String(req.headers['x-vz-dev-name'] || 'Pengguna Lokal vz.gay'),
        cachedUntil: Date.now() + 60_000,
      };
    }
    return null;
  };

  app.get(['/api/talk/ids', '/api/talk/ids/mine'], async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengelola VZ Talk ID.' });
    }
    const owned = localTalkIds.filter((t) => t.ownerSub === user.sub);
    return res.json({
      activeIds: owned.filter((t) => t.status === 'active'),
      revokedIds: owned.filter((t) => t.status === 'revoked'),
      limits: {
        maxActive: MAX_ACTIVE_TALK_IDS_PER_ACCOUNT,
        maxLifetime: MAX_LIFETIME_TALK_IDS_PER_ACCOUNT,
        bbPinCombinations: BB_PIN_COMBINATIONS,
        zangiCombinations: ZANGI_NUMBER_COMBINATIONS,
      },
    });
  });

  app.post('/api/talk/ids', async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    }
    const body = (req.body || {}) as {
      style?: TalkIdStyle;
      label?: string;
      displayName?: string;
      requireKey?: boolean;
    };
    const style: TalkIdStyle = body.style === 'zangi_number' ? 'zangi_number' : 'bb_pin';
    const label = (typeof body.label === 'string' ? body.label.trim() : '').slice(0, 40) || 'Utama';
    const displayName =
      (typeof body.displayName === 'string' ? body.displayName.trim() : '').slice(0, 60) || user.name;
    const requireKey = Boolean(body.requireKey);

    const owned = localTalkIds.filter((t) => t.ownerSub === user.sub);
    const decision = evaluateTalkIdCreation(owned);
    if (!decision.allowed) {
      return res.status(400).json({ error: decision.reason });
    }

    let code = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = generateTalkIdCode(style);
      if (!localTalkIds.some((t) => t.normalizedCode === candidate)) {
        code = candidate;
        break;
      }
    }
    if (!code) {
      return res.status(503).json({ error: 'Gagal membuat VZ Talk ID unik.' });
    }

    const created: TalkIdRecord = {
      id: `tid-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      talkCode: code,
      normalizedCode: code,
      style,
      label,
      ownerSub: user.sub,
      displayName,
      status: 'active',
      revokedAt: null,
      replacedByCode: null,
      requireKey,
      accessKeys: requireKey ? generatePersonalAccessKeys(1, [], label, 1) : [],
      createdAt: new Date().toISOString(),
    };
    localTalkIds.unshift(created);
    return res.status(201).json({ talkId: created });
  });

  app.patch('/api/talk/ids/:id', async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    const rec = localTalkIds.find((t) => t.id === req.params.id);
    if (!rec) return res.status(404).json({ error: 'VZ Talk ID tidak ditemukan.' });
    if (rec.ownerSub !== user.sub) return res.status(403).json({ error: 'Akses ditolak.' });
    const body = (req.body || {}) as { label?: string; displayName?: string; requireKey?: boolean };
    if (typeof body.label === 'string' && body.label.trim()) rec.label = body.label.trim().slice(0, 40);
    if (typeof body.displayName === 'string' && body.displayName.trim()) {
      rec.displayName = body.displayName.trim().slice(0, 60);
    }
    if (typeof body.requireKey === 'boolean') rec.requireKey = body.requireKey;
    return res.json({ talkId: rec });
  });

  app.post('/api/talk/ids/:id/revoke', async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    const rec = localTalkIds.find((t) => t.id === req.params.id);
    if (!rec) return res.status(404).json({ error: 'VZ Talk ID tidak ditemukan.' });
    if (rec.ownerSub !== user.sub) return res.status(403).json({ error: 'Akses ditolak.' });
    rec.status = 'revoked';
    rec.revokedAt = new Date().toISOString();
    return res.json({ talkId: rec });
  });

  app.post('/api/talk/ids/:id/reuse', async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    const rec = localTalkIds.find((t) => t.id === req.params.id);
    if (!rec) return res.status(404).json({ error: 'VZ Talk ID tidak ditemukan.' });
    if (rec.ownerSub !== user.sub) {
      return res.status(403).json({
        error: 'VZ Talk ID ini milik akun lain dan terkunci oleh Tombstone pemilik aslinya.',
      });
    }
    const activeCount = localTalkIds.filter((t) => t.ownerSub === user.sub && t.status === 'active').length;
    const decision = evaluateTalkIdReuse(rec, user.sub, activeCount);
    if (!decision.allowed) return res.status(400).json({ error: decision.reason });
    rec.status = 'active';
    rec.revokedAt = null;
    return res.json({ talkId: rec });
  });

  app.post('/api/talk/ids/:id/rotate', async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    const rec = localTalkIds.find((t) => t.id === req.params.id);
    if (!rec) return res.status(404).json({ error: 'VZ Talk ID tidak ditemukan.' });
    if (rec.ownerSub !== user.sub) return res.status(403).json({ error: 'Akses ditolak.' });
    const ownedCount = localTalkIds.filter((t) => t.ownerSub === user.sub).length;
    if (ownedCount >= MAX_LIFETIME_TALK_IDS_PER_ACCOUNT) {
      return res.status(400).json({ error: 'Kuota tombstone tercapai. Gunakan Reuse pada ID lama Anda.' });
    }
    const body = (req.body || {}) as { style?: TalkIdStyle };
    const nextStyle: TalkIdStyle =
      body.style === 'zangi_number' || body.style === 'bb_pin' ? body.style : rec.style;
    let newCode = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = generateTalkIdCode(nextStyle);
      if (!localTalkIds.some((t) => t.normalizedCode === candidate)) {
        newCode = candidate;
        break;
      }
    }
    const nowIso = new Date().toISOString();
    rec.status = 'revoked';
    rec.revokedAt = nowIso;
    rec.replacedByCode = newCode;

    const created: TalkIdRecord = {
      id: `tid-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      talkCode: newCode,
      normalizedCode: newCode,
      style: nextStyle,
      label: rec.label,
      ownerSub: user.sub,
      displayName: rec.displayName,
      status: 'active',
      revokedAt: null,
      replacedByCode: null,
      requireKey: rec.requireKey,
      accessKeys: [...rec.accessKeys],
      createdAt: nowIso,
    };
    localTalkIds.unshift(created);
    return res.json({ talkId: created, previousCode: rec.talkCode });
  });

  app.post('/api/talk/ids/:id/keys', async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    const rec = localTalkIds.find((t) => t.id === req.params.id);
    if (!rec) return res.status(404).json({ error: 'VZ Talk ID tidak ditemukan.' });
    if (rec.ownerSub !== user.sub) return res.status(403).json({ error: 'Akses ditolak.' });
    const body = (req.body || {}) as {
      action?: 'generate' | 'revoke_key' | 'toggle_require';
      key?: string;
      count?: number;
      maxUses?: number;
      labelPrefix?: string;
      requireKey?: boolean;
    };
    if (body.action === 'revoke_key' && typeof body.key === 'string') {
      rec.accessKeys = rec.accessKeys.map((k) =>
        k.key === body.key ? { ...k, isRevoked: true } : k
      );
      return res.json({ talkId: rec });
    }
    if (body.action === 'toggle_require' && typeof body.requireKey === 'boolean') {
      rec.requireKey = body.requireKey;
      return res.json({ talkId: rec });
    }
    rec.accessKeys = generatePersonalAccessKeys(
      Math.max(1, Math.min(20, Number(body.count) || 1)),
      rec.accessKeys,
      typeof body.labelPrefix === 'string' ? body.labelPrefix : rec.label,
      Math.max(1, Math.min(500, Number(body.maxUses) || 1))
    );
    if (typeof body.requireKey === 'boolean') rec.requireKey = body.requireKey;
    else rec.requireKey = true;
    return res.status(201).json({ talkId: rec });
  });

  app.delete('/api/talk/ids/:id/keys/:key', async (req: Request, res: Response) => {
    const user = await resolveDevOrAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    const rec = localTalkIds.find((t) => t.id === req.params.id);
    if (!rec) return res.status(404).json({ error: 'VZ Talk ID tidak ditemukan.' });
    if (rec.ownerSub !== user.sub) return res.status(403).json({ error: 'Akses ditolak.' });
    rec.accessKeys = rec.accessKeys.map((k) =>
      k.key === req.params.key ? { ...k, isRevoked: true } : k
    );
    return res.json({ talkId: rec });
  });

  app.get('/api/talk/ids/resolve/:code', (req: Request, res: Response) => {
    const normalized = normalizeTalkIdCode(req.params.code || '');
    if (!normalized) return res.status(404).json({ found: false, error: 'Format VZ Talk ID tidak valid.' });
    const rec = localTalkIds.find((t) => t.normalizedCode === normalized);
    if (!rec || rec.status === 'revoked') {
      return res.status(404).json({
        found: false,
        isRevoked: rec?.status === 'revoked',
        error: 'VZ Talk ID tidak ditemukan atau telah dicabut pemiliknya.',
      });
    }
    return res.json({
      found: true,
      talkCode: rec.talkCode,
      style: rec.style,
      label: rec.label,
      displayName: rec.displayName,
      requireKey: rec.requireKey,
      isActive: true,
      callRoomSlug: buildTalkIdCallRoomSlug(rec.normalizedCode),
    });
  });

  app.post('/api/talk/ids/verify/:code', async (req: Request, res: Response) => {
    const caller = await resolveDevOrAuthUser(req);
    if (!caller) {
      return res.status(401).json({ allowed: false, error: 'Wajib login Auth0 SSO untuk menghubungi VZ Talk ID.' });
    }
    const normalized = normalizeTalkIdCode(req.params.code || '');
    if (!normalized) return res.status(404).json({ allowed: false, error: 'Format VZ Talk ID tidak valid.' });
    const rec = localTalkIds.find((t) => t.normalizedCode === normalized);
    if (!rec || rec.status === 'revoked') {
      return res.status(404).json({ allowed: false, error: 'VZ Talk ID tidak ditemukan atau telah dicabut.' });
    }
    const body = (req.body || {}) as { key?: string };
    const submittedKey = typeof body.key === 'string' ? body.key.trim() : '';
    const isOwner = caller.sub === rec.ownerSub;
    if (!isOwner && (rec.requireKey || submittedKey)) {
      if (!submittedKey) {
        return res.status(403).json({
          allowed: false,
          requireKey: true,
          error: 'VZ Talk ID ini mewajibkan Kunci Undangan (?key=) sekali atau beberapa pakai.',
        });
      }
      const idx = rec.accessKeys.findIndex((k) => k.key === submittedKey);
      if (idx === -1 || rec.accessKeys[idx].isRevoked) {
        return res.status(403).json({ allowed: false, error: 'Kunci undangan (?key=) tidak valid atau dicabut.' });
      }
      if (rec.accessKeys[idx].usedCount >= rec.accessKeys[idx].maxUses) {
        return res.status(403).json({ allowed: false, error: 'Kuota kunci undangan (?key=) sudah habis.' });
      }
      rec.accessKeys[idx] = {
        ...rec.accessKeys[idx],
        usedCount: rec.accessKeys[idx].usedCount + 1,
        lastUsedAt: new Date().toISOString(),
      };
    }
    return res.json({
      allowed: true,
      talkCode: rec.talkCode,
      displayName: rec.displayName,
      label: rec.label,
      callRoomSlug: buildTalkIdCallRoomSlug(rec.normalizedCode),
      isOwner,
    });
  });

  // ============================================================================
  // VZ Room Ephemeral Chat Media & VZ Desk File Upload / Download / Cleanup
  // ============================================================================
  app.post(
    '/api/room/:slug/chat-files',
    express.raw({ type: '*/*', limit: '26mb' }),
    (req: Request, res: Response) => {
      const roomSlug = normalizeRoomCode(req.params.slug);
      const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const rawFileName =
        typeof req.query.fileName === 'string'
          ? req.query.fileName
          : String(req.headers['x-vz-filename'] || 'berkas-sesi.bin');
      const declaredMime =
        typeof req.query.mimeType === 'string'
          ? req.query.mimeType
          : String(req.headers['content-type'] || 'application/octet-stream');
      const encrypted = req.query.encrypted === '1' || req.headers['x-vz-encrypted'] === '1';
      const ivBase64 =
        typeof req.query.ivBase64 === 'string'
          ? req.query.ivBase64
          : String(req.headers['x-vz-iv'] || '');
      const scope = typeof req.query.scope === 'string' ? req.query.scope : 'everyone';
      const targetId = typeof req.query.targetId === 'string' ? req.query.targetId : '';
      const uploadedBy =
        typeof req.query.uploadedBy === 'string' ? req.query.uploadedBy.slice(0, 60) : 'Peserta';

      const validation = validateChatUploadFile(
        rawFileName,
        rawBuf.byteLength,
        declaredMime,
        MAX_EPHEMERAL_CHAT_FILE_BYTES
      );
      if (!validation.valid) {
        return res.status(400).json({ error: validation.reason || 'Berkas tidak diizinkan.' });
      }

      let vzDeskShortcutUrl = '';
      if (!encrypted && validation.extension === '.vzdesk' && rawBuf.byteLength <= 64 * 1024) {
        vzDeskShortcutUrl = parseSafeVzDeskShortcutUrl(rawBuf.toString('utf-8')) || '';
      }

      const fileId = `cf-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      const safeName = sanitizeDownloadFilename(validation.sanitizedName);
      ephemeralRoomFiles.set(`${roomSlug}:${fileId}`, {
        id: fileId,
        roomSlug,
        fileName: safeName,
        extension: validation.extension,
        mimeType: encrypted ? 'application/octet-stream' : validation.effectiveMimeType,
        buffer: rawBuf,
        encrypted,
      });

      const downloadUrl = `/api/room/${encodeURIComponent(roomSlug)}/chat-files/${encodeURIComponent(fileId)}?name=${encodeURIComponent(safeName)}`;
      return res.status(201).json({
        attachment: {
          id: fileId,
          fileName: safeName,
          extension: validation.extension,
          mimeType: validation.effectiveMimeType,
          sizeBytes: rawBuf.byteLength,
          downloadUrl,
          isImage: validation.isImage,
          isMedia: validation.isMedia,
          vzDeskAppName: validation.vzDeskApp?.appName,
          vzDeskSubdomain: validation.vzDeskApp?.subdomain,
          vzDeskCategory: validation.vzDeskApp?.category,
          vzDeskShortcutUrl: vzDeskShortcutUrl || undefined,
          encrypted,
          ivBase64: ivBase64 || undefined,
          uploadedBy,
          uploadedAt: new Date().toISOString(),
          scope: scope === 'admins' || scope === 'dm' ? scope : 'everyone',
          targetId: targetId || undefined,
        },
      });
    }
  );

  app.get('/api/room/:slug/chat-files/:fileId', (req: Request, res: Response) => {
    const roomSlug = normalizeRoomCode(req.params.slug);
    const entry = ephemeralRoomFiles.get(`${roomSlug}:${req.params.fileId}`);
    if (!entry) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.status(404).send('Berkas sementara tidak ditemukan atau sesi telah berakhir (404).');
    }
    res.setHeader('Content-Type', entry.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${entry.fileName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    return res.send(entry.buffer);
  });

  app.delete('/api/room/:slug/chat-files', (req: Request, res: Response) => {
    const roomSlug = normalizeRoomCode(req.params.slug);
    const deleted = purgeLocalEphemeralFilesForRoom(roomSlug);
    return res.json({ ok: true, deleted });
  });

  // ============================================================================
  // OBS Studio Integration APIs: WHIP Ingest (OBS 30+), Stream Key, Overlay Token
  // ============================================================================
  const resolveOriginForReq = (req: Request): string => {
    const proto = req.headers['x-forwarded-proto'] ? String(req.headers['x-forwarded-proto']).split(',')[0] : req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] ? String(req.headers['x-forwarded-host']).split(',')[0] : req.get('host') || 'localhost:3000';
    return `${proto}://${host}`;
  };

  app.get('/api/obs/config/:service/:slug', async (req: Request, res: Response) => {
    const svc = req.params.service;
    if (svc !== 'room' && svc !== 'cast') {
      return res.status(400).json({ error: 'Integrasi OBS Studio hanya tersedia untuk VZ Room dan VZ Cast Live.' });
    }
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO sebagai Host atau Collaborator untuk membuka konfigurasi OBS Studio.' });
    }
    const cfg = getOrCreateLocalObsConfig(svc, req.params.slug, resolveOriginForReq(req));
    return res.json({ config: cfg });
  });

  app.post('/api/obs/config/:service/:slug/rotate', async (req: Request, res: Response) => {
    const svc = req.params.service;
    if (svc !== 'room' && svc !== 'cast') {
      return res.status(400).json({ error: 'Layanan tidak didukung untuk OBS Studio.' });
    }
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk memutar ulang kunci OBS Studio.' });
    }
    const body = (req.body || {}) as { target?: 'stream_key' | 'overlay_token' | 'both' };
    const target = body.target || 'stream_key';
    const cfg = getOrCreateLocalObsConfig(svc, req.params.slug, resolveOriginForReq(req));
    if (target === 'stream_key' || target === 'both') {
      cfg.streamKey = generateObsStreamKey();
      cfg.whipActive = false;
      cfg.whipSessionId = null;
      cfg.whipStartedAt = null;
      const channelKey = getChannelKey(svc, cfg.slug);
      const sessionState = getOrCreateChannelSession(channelKey);
      sessionState.obsState.whipActive = false;
      sessionState.obsState.whipSessionId = null;
      sessionState.obsState.whipStartedAt = null;
      broadcastToChannel(channelKey, { type: 'obs-state', ...sessionState.obsState }, undefined, ACTIVE_ROLES);
    }
    if (target === 'overlay_token' || target === 'both') {
      cfg.overlayToken = generateObsOverlayToken();
    }
    cfg.updatedAt = new Date().toISOString();
    return res.json({ config: cfg });
  });

  app.post('/api/obs/config/:service/:slug/pin-qa', async (req: Request, res: Response) => {
    const svc = req.params.service;
    if (svc !== 'room' && svc !== 'cast') {
      return res.status(400).json({ error: 'Layanan tidak didukung.' });
    }
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO.' });
    }
    const cfg = getOrCreateLocalObsConfig(svc, req.params.slug, resolveOriginForReq(req));
    const body = (req.body || {}) as { qaId?: string | null };
    cfg.pinnedQaId = typeof body.qaId === 'string' && body.qaId.trim() ? body.qaId.trim() : null;
    cfg.updatedAt = new Date().toISOString();
    const channelKey = getChannelKey(svc, cfg.slug);
    const sessionState = getOrCreateChannelSession(channelKey);
    sessionState.obsState.pinnedQaId = cfg.pinnedQaId;
    broadcastToChannel(channelKey, { type: 'obs-state', ...sessionState.obsState }, undefined, ACTIVE_ROLES);
    return res.json({ config: cfg });
  });

  app.options(['/api/obs/whip/:service/:slug', '/api/obs/whip/:service/:slug/:sessionId'], (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-OBS-Ingest-Label');
    res.setHeader('Access-Control-Expose-Headers', 'Location, ETag, Link');
    return res.status(204).end();
  });

  app.post(
    '/api/obs/whip/:service/:slug',
    express.text({ type: ['application/sdp', 'text/plain'], limit: '256kb' }),
    (req: Request, res: Response) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Location, ETag, Link');
      const svc = req.params.service;
      if (svc !== 'room' && svc !== 'cast') {
        return res.status(400).json({ error: 'WHIP Ingest hanya mendukung VZ Room dan VZ Cast Live.' });
      }
      const cfg = getOrCreateLocalObsConfig(svc, req.params.slug, resolveOriginForReq(req));
      if (!validateWhipBearerAuth(req.headers.authorization, cfg.streamKey)) {
        return res.status(401).json({ error: 'Stream Key WHIP tidak valid atau telah dicabut.' });
      }

      const ct = (req.headers['content-type'] || '').toLowerCase();
      const channelKey = getChannelKey(svc, cfg.slug);
      const sessionState = getOrCreateChannelSession(channelKey);

      if (ct.includes('application/json')) {
        const body = (req.body || {}) as { action?: string; label?: string };
        if (body.action === 'simulate_stop') {
          cfg.whipActive = false;
          cfg.whipSessionId = null;
          cfg.whipStartedAt = null;
          cfg.updatedAt = new Date().toISOString();
          sessionState.obsState = { ...sessionState.obsState, whipActive: false, whipSessionId: null, whipStartedAt: null };
          broadcastToChannel(channelKey, { type: 'obs-state', ...sessionState.obsState }, undefined, ACTIVE_ROLES);
          return res.json({ ok: true, config: cfg });
        }
        const sid = `whip-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
        const label =
          typeof body.label === 'string' && body.label.trim()
            ? body.label.trim().slice(0, 60)
            : 'Siaran Studio OBS (WHIP)';
        const nowIso = new Date().toISOString();
        cfg.whipActive = true;
        cfg.whipSessionId = sid;
        cfg.whipIngestLabel = label;
        cfg.whipStartedAt = nowIso;
        cfg.updatedAt = nowIso;
        sessionState.obsState = {
          ...sessionState.obsState,
          whipActive: true,
          whipSessionId: sid,
          whipIngestLabel: label,
          whipStartedAt: nowIso,
        };
        broadcastToChannel(channelKey, { type: 'obs-state', ...sessionState.obsState }, undefined, ACTIVE_ROLES);
        return res.status(201).json({ ok: true, sessionId: sid, config: cfg });
      }

      // Native RFC 9725 OBS Studio 30+ WHIP SDP Offer
      const offerSdp = typeof req.body === 'string' ? req.body : '';
      if (!offerSdp.includes('v=0')) {
        return res.status(400).send('SDP Offer WHIP tidak valid.');
      }
      const sid = `whip-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
      const nowIso = new Date().toISOString();
      cfg.whipActive = true;
      cfg.whipSessionId = sid;
      cfg.whipStartedAt = nowIso;
      cfg.updatedAt = nowIso;
      sessionState.obsState = {
        ...sessionState.obsState,
        whipActive: true,
        whipSessionId: sid,
        whipIngestLabel: cfg.whipIngestLabel,
        whipStartedAt: nowIso,
      };
      broadcastToChannel(channelKey, { type: 'obs-state', ...sessionState.obsState }, undefined, ACTIVE_ROLES);

      const answerSdp = buildWhipSdpAnswer(offerSdp, sid);
      res.setHeader('Content-Type', 'application/sdp');
      res.setHeader('Location', `/api/obs/whip/${svc}/${encodeURIComponent(cfg.slug)}/${encodeURIComponent(sid)}`);
      res.setHeader('ETag', `"${sid}"`);
      return res.status(201).send(answerSdp);
    }
  );

  app.delete(['/api/obs/whip/:service/:slug', '/api/obs/whip/:service/:slug/:sessionId'], async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const svc = req.params.service;
    if (svc !== 'room' && svc !== 'cast') {
      return res.status(400).json({ error: 'Layanan tidak valid.' });
    }
    const cfg = getOrCreateLocalObsConfig(svc, req.params.slug, resolveOriginForReq(req));
    const bearerOk = validateWhipBearerAuth(req.headers.authorization, cfg.streamKey);
    const authUser = bearerOk ? null : await resolveDevOrAuthUser(req);
    if (!bearerOk && !authUser) {
      return res.status(401).json({ error: 'Autentikasi WHIP atau Host diperlukan untuk menghentikan stream.' });
    }
    cfg.whipActive = false;
    cfg.whipSessionId = null;
    cfg.whipStartedAt = null;
    cfg.updatedAt = new Date().toISOString();
    const channelKey = getChannelKey(svc, cfg.slug);
    const sessionState = getOrCreateChannelSession(channelKey);
    sessionState.obsState = { ...sessionState.obsState, whipActive: false, whipSessionId: null, whipStartedAt: null };
    broadcastToChannel(channelKey, { type: 'obs-state', ...sessionState.obsState }, undefined, ACTIVE_ROLES);
    return res.json({ ok: true, config: cfg });
  });

  app.get('/api/obs/overlay/:service/:slug/snapshot', (req: Request, res: Response) => {
    const svc = req.params.service;
    if (svc !== 'room' && svc !== 'cast') {
      return res.status(400).json({ error: 'Layanan tidak valid.' });
    }
    const cfg = getOrCreateLocalObsConfig(svc, req.params.slug, resolveOriginForReq(req));
    const submittedToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!constantTimeTokenEqual(submittedToken, cfg.overlayToken)) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      return res.status(401).json({ error: 'Token OBS Browser Source tidak valid atau telah dirotasi oleh Host.' });
    }

    const channelKey = getChannelKey(svc, cfg.slug);
    const sessionState = getOrCreateChannelSession(channelKey);
    const members = channels.get(channelKey);
    const peers = members
      ? Array.from(members.values())
          .filter((m) => m.role !== 'waiting' && m.role !== 'obs_overlay')
          .map((m) => ({
            clientId: m.clientId,
            name: m.name,
            role: m.role,
            meta: m.meta,
          }))
      : [];

    const linkObj = managedLinksStore.find((l) => l.service === svc && l.slug === cfg.slug);
    const castSpace = svc === 'cast' ? liveSpacesStore.find((s) => s.slug === cfg.slug) : undefined;
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    return res.json({
      service: svc,
      slug: cfg.slug,
      title: linkObj?.title || castSpace?.title || (svc === 'cast' ? `VZ Cast Live · ${cfg.slug}` : `VZ Room · ${cfg.slug}`),
      peers,
      castSpeakers: castSpace?.speakers || [],
      polls: sessionState.polls,
      qaItems: sessionState.qaItems,
      publicChat: sessionState.publicChatHistory,
      obsState: {
        whipActive: cfg.whipActive,
        whipSessionId: cfg.whipSessionId,
        whipIngestLabel: cfg.whipIngestLabel,
        whipStartedAt: cfg.whipStartedAt,
        pinnedQaId: cfg.pinnedQaId || sessionState.obsState.pinnedQaId,
      },
    });
  });

  // ============================================================================
  // Universal Web Embed (<iframe>) Configuration, Domain Allowlist & Per-Site Tokens
  // ============================================================================
  const getServerDeveloperEmbedPolicy = () =>
    parseDeveloperEmbedPolicy(
      process.env.EMBED_ALLOWED_DOMAINS,
      process.env.EMBED_DISALLOWED_DOMAINS
    );

  app.get('/api/embed/config/:targetType/:slug', async (req: Request, res: Response) => {
    const rawType = req.params.targetType;
    if (!isValidEmbedTargetType(rawType)) {
      return res.status(400).json({ error: 'Tipe konten embed tidak valid.' });
    }
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mengelola pengaturan sematan (embed).' });
    }
    const cfg = getOrCreateLocalEmbedConfig(rawType, req.params.slug);
    const devPolicy = getServerDeveloperEmbedPolicy();
    return res.json({
      config: cfg,
      cspHeader: buildFrameAncestorsCspHeader(cfg, devPolicy),
      devPolicy: summarizeDeveloperEmbedPolicy(devPolicy),
    });
  });

  app.post('/api/embed/config/:targetType/:slug', async (req: Request, res: Response) => {
    const rawType = req.params.targetType;
    if (!isValidEmbedTargetType(rawType)) {
      return res.status(400).json({ error: 'Tipe konten embed tidak valid.' });
    }
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk memperbarui pengaturan sematan (embed).' });
    }
    const cfg = getOrCreateLocalEmbedConfig(rawType, req.params.slug);
    const body = (req.body || {}) as {
      enabled?: boolean;
      domainPolicy?: string;
      allowedDomains?: string[] | string;
      requireEmbedKey?: boolean;
      allowGuestInteraction?: boolean;
      defaultShowChat?: boolean;
      defaultShowPolls?: boolean;
      defaultShowQa?: boolean;
    };
    if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
    if (body.domainPolicy !== undefined) cfg.domainPolicy = normalizeEmbedDomainPolicy(body.domainPolicy);
    if (Array.isArray(body.allowedDomains)) {
      cfg.allowedDomains = parseAllowedDomainsInput(body.allowedDomains.join('\n'));
    } else if (typeof body.allowedDomains === 'string') {
      cfg.allowedDomains = parseAllowedDomainsInput(body.allowedDomains);
    }
    if (typeof body.requireEmbedKey === 'boolean') cfg.requireEmbedKey = body.requireEmbedKey;
    if (typeof body.allowGuestInteraction === 'boolean') cfg.allowGuestInteraction = body.allowGuestInteraction;
    if (typeof body.defaultShowChat === 'boolean') cfg.defaultShowChat = body.defaultShowChat;
    if (typeof body.defaultShowPolls === 'boolean') cfg.defaultShowPolls = body.defaultShowPolls;
    if (typeof body.defaultShowQa === 'boolean') cfg.defaultShowQa = body.defaultShowQa;
    cfg.updatedAt = new Date().toISOString();
    const devPolicy = getServerDeveloperEmbedPolicy();
    return res.json({
      config: cfg,
      cspHeader: buildFrameAncestorsCspHeader(cfg, devPolicy),
      devPolicy: summarizeDeveloperEmbedPolicy(devPolicy),
    });
  });

  app.post('/api/embed/config/:targetType/:slug/tokens', async (req: Request, res: Response) => {
    const rawType = req.params.targetType;
    if (!isValidEmbedTargetType(rawType)) {
      return res.status(400).json({ error: 'Tipe konten embed tidak valid.' });
    }
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk menerbitkan Token Embed situs.' });
    }
    const cfg = getOrCreateLocalEmbedConfig(rawType, req.params.slug);
    const body = (req.body || {}) as {
      label?: string;
      allowedDomain?: string;
      maxUses?: number | null;
    };
    const label = (typeof body.label === 'string' ? body.label.trim() : '').slice(0, 60) || 'Situs Eksternal';
    const rawDomain = typeof body.allowedDomain === 'string' ? body.allowedDomain.trim() : '';
    const normalizedDomain = rawDomain ? normalizeEmbedDomainPattern(rawDomain) : '';
    if (rawDomain && !normalizedDomain) {
      return res.status(400).json({ error: 'Format domain terikat tidak valid. Contoh: portal.kampus.ac.id atau *.komunitas.id' });
    }
    let maxUses: number | null = null;
    if (body.maxUses !== null && body.maxUses !== undefined && String(body.maxUses).trim() !== '') {
      const parsed = Math.floor(Number(body.maxUses));
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 100000) {
        return res.status(400).json({ error: 'Kuota pemakaian token harus berupa angka 1 hingga 100.000 atau kosong (tak terbatas).' });
      }
      maxUses = parsed;
    }

    const activeCount = cfg.tokens.filter((t) => !t.revokedAt).length;
    if (activeCount >= 50) {
      return res.status(400).json({ error: 'Maksimal 50 token embed aktif per konten. Cabut token lama terlebih dahulu.' });
    }

    const tokenObj: EmbedSiteToken = {
      id: `embtok-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`,
      token: generateEmbedSiteToken(),
      label,
      allowedDomain: normalizedDomain || '',
      maxUses,
      usedCount: 0,
      createdAt: new Date().toISOString(),
      revokedAt: null,
      lastUsedAt: null,
    };
    cfg.tokens.unshift(tokenObj);
    cfg.updatedAt = new Date().toISOString();
    const devPolicy = getServerDeveloperEmbedPolicy();
    return res.status(201).json({
      token: tokenObj,
      config: cfg,
      cspHeader: buildFrameAncestorsCspHeader(cfg, devPolicy),
      devPolicy: summarizeDeveloperEmbedPolicy(devPolicy),
    });
  });

  app.delete('/api/embed/config/:targetType/:slug/tokens/:tokenId', async (req: Request, res: Response) => {
    const rawType = req.params.targetType;
    if (!isValidEmbedTargetType(rawType)) {
      return res.status(400).json({ error: 'Tipe konten embed tidak valid.' });
    }
    const user = await resolveDevOrAuthUser(req);
    if (!user) {
      return res.status(401).json({ error: 'Wajib login Auth0 SSO untuk mencabut Token Embed.' });
    }
    const cfg = getOrCreateLocalEmbedConfig(rawType, req.params.slug);
    const target = cfg.tokens.find((t) => t.id === req.params.tokenId);
    if (!target) {
      return res.status(404).json({ error: 'Token Embed tidak ditemukan.' });
    }
    target.revokedAt = new Date().toISOString();
    cfg.updatedAt = new Date().toISOString();
    const devPolicy = getServerDeveloperEmbedPolicy();
    return res.json({
      ok: true,
      config: cfg,
      cspHeader: buildFrameAncestorsCspHeader(cfg, devPolicy),
      devPolicy: summarizeDeveloperEmbedPolicy(devPolicy),
    });
  });

  app.post('/api/embed/verify/:targetType/:slug', (req: Request, res: Response) => {
    const rawType = req.params.targetType;
    if (!isValidEmbedTargetType(rawType)) {
      return res.status(400).json({ allowed: false, error: 'Tipe konten embed tidak valid.' });
    }
    const cleanSlug = normalizeRoomCode(req.params.slug);
    const cfg = getOrCreateLocalEmbedConfig(rawType, cleanSlug);
    const devPolicy = getServerDeveloperEmbedPolicy();
    const body = (req.body || {}) as { embedKey?: string; refererOrigin?: string; pin?: string };
    const submittedKey = typeof body.embedKey === 'string' ? body.embedKey : '';
    const refererOrigin =
      (typeof body.refererOrigin === 'string' && body.refererOrigin.trim()) ||
      (typeof req.headers.origin === 'string' ? req.headers.origin : '') ||
      (typeof req.headers.referer === 'string' ? req.headers.referer : '') ||
      null;

    // For recording embeds, validate existence & PIN BEFORE consuming a 1x/Nx embed token quota
    let verifiedRecording: (typeof localRoomRecordings)[number] | null = null;
    let recordingGrantQuery = '';
    if (rawType === 'recording') {
      const preCheck = evaluateEmbedAccess({
        config: cfg,
        submittedKey,
        refererOrigin,
        selfHost: req.get('host') || 'localhost:3000',
        consumeUse: false,
        devPolicy,
      });
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Cache-Control', 'no-store');
      if (!preCheck.allowed) {
        return res.status(preCheck.statusCode).json({
          allowed: false,
          error: preCheck.reason || 'Akses penyematan ditolak.',
        });
      }
      const rec = localRoomRecordings.find((r) => r.id === cleanSlug);
      if (!rec || isRecordingExpired(rec.expiresAt) || rec.visibility === 'private') {
        return res.status(404).json({
          allowed: false,
          error: 'Rekaman VZ Room tidak ditemukan, bersifat privat, atau sudah melewati retensi 7 hari.',
        });
      }
      if (rec.pinHash) {
        const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';
        if (!rawPin) {
          return res.status(401).json({
            allowed: false,
            pinRequired: true,
            title: rec.title,
            error: 'Rekaman ini dilindungi PIN oleh penyelenggara. Masukkan PIN untuk memutar.',
          });
        }
        const rlKey = `rtc:pinrl:${getClientIp(req)}:room:rec-${rec.id}`;
        const rl = pinRateLimiter.check(rlKey);
        if (rl.blocked) {
          res.setHeader('Retry-After', String(rl.retryAfterSec));
          return res.status(429).json({
            allowed: false,
            pinRequired: true,
            title: rec.title,
            error: `Terlalu banyak percobaan PIN salah. Tunggu ${rl.retryAfterSec} detik.`,
          });
        }
        if (!verifyPinHash(rawPin, rec.pinHash)) {
          pinRateLimiter.recordFailure(rlKey);
          return res.status(403).json({
            allowed: false,
            pinRequired: true,
            title: rec.title,
            error: 'Kode PIN rekaman tidak sesuai. Periksa kembali PIN dari penyelenggara.',
          });
        }
        pinRateLimiter.clear(rlKey);
        const mediaGrant = issueLocalRecordingGrant(rec.id);
        recordingGrantQuery = `?grant=${encodeURIComponent(mediaGrant)}`;
      }
      verifiedRecording = rec;
    }

    const evalRes = evaluateEmbedAccess({
      config: cfg,
      submittedKey,
      refererOrigin,
      selfHost: req.get('host') || 'localhost:3000',
      consumeUse: true,
      devPolicy,
    });

    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    if (!evalRes.allowed) {
      return res.status(evalRes.statusCode).json({
        allowed: false,
        error: evalRes.reason || 'Akses penyematan ditolak.',
      });
    }

    if (rawType === 'room' || rawType === 'cast_live') {
      const svc: ObsServiceScope = rawType === 'room' ? 'room' : 'cast';
      const channelKey = getChannelKey(svc, cleanSlug);
      const sessionState = getOrCreateChannelSession(channelKey);
      const obsCfg = getOrCreateLocalObsConfig(svc, cleanSlug, resolveOriginForReq(req));
      const members = channels.get(channelKey);
      const peers = members
        ? Array.from(members.values())
            .filter((m) => m.role !== 'waiting' && m.role !== 'obs_overlay' && m.role !== 'embed_viewer')
            .map((m) => ({
              clientId: m.clientId,
              name: m.name,
              role: m.role,
              meta: m.meta,
            }))
        : [];
      const linkObj = managedLinksStore.find((l) => l.service === svc && l.slug === cleanSlug);
      const castSpace = svc === 'cast' ? liveSpacesStore.find((s) => s.slug === cleanSlug) : undefined;
      return res.json({
        allowed: true,
        targetType: rawType,
        slug: cleanSlug,
        title:
          linkObj?.title ||
          castSpace?.title ||
          (rawType === 'cast_live' ? `VZ Cast Live · ${cleanSlug}` : `VZ Room · ${cleanSlug}`),
        description: linkObj?.description || castSpace?.topic || '',
        allowGuestInteraction: cfg.allowGuestInteraction,
        domainPolicy: cfg.domainPolicy,
        matchedTokenLabel: evalRes.matchedTokenLabel || null,
        remainingUses: evalRes.remainingUses ?? null,
        peers,
        castSpeakers: castSpace?.speakers || [],
        polls: sessionState.polls,
        qaItems: sessionState.qaItems,
        publicChat: sessionState.publicChatHistory,
        obsState: {
          whipActive: obsCfg.whipActive,
          whipSessionId: obsCfg.whipSessionId,
          whipIngestLabel: obsCfg.whipIngestLabel,
          whipStartedAt: obsCfg.whipStartedAt,
          pinnedQaId: obsCfg.pinnedQaId || sessionState.obsState.pinnedQaId,
        },
      });
    }

    if (rawType === 'cast_episode') {
      const ep = episodesStore.find((e) => e.slug === cleanSlug || e.id === cleanSlug);
      if (!ep) {
        return res.status(404).json({ allowed: false, error: 'Episode VZ Cast tidak ditemukan.' });
      }
      const grant = issueLocalCastGrant(ep.slug);
      return res.json({
        allowed: true,
        targetType: rawType,
        slug: ep.slug,
        title: ep.title,
        description: ep.description,
        allowGuestInteraction: false,
        domainPolicy: cfg.domainPolicy,
        matchedTokenLabel: evalRes.matchedTokenLabel || null,
        remainingUses: evalRes.remainingUses ?? null,
        episode: {
          id: ep.id,
          slug: ep.slug,
          title: ep.title,
          showName: ep.showName,
          hostName: ep.hostName,
          description: ep.description,
          durationSec: ep.durationSec,
          publishedAt: ep.publishedAt,
          coverUrl: ep.coverUrl,
          audioUrl: ep.audioUrl ? `${ep.audioUrl}${ep.audioUrl.includes('?') ? '&' : '?'}grant=${encodeURIComponent(grant)}` : null,
          format: ep.format,
        },
      });
    }

    // recording
    if (!verifiedRecording) {
      return res.status(404).json({ allowed: false, error: 'Rekaman VZ Room tidak ditemukan atau sudah melewati retensi 7 hari.' });
    }
    return res.json({
      allowed: true,
      targetType: rawType,
      slug: verifiedRecording.id,
      title: verifiedRecording.title,
      description: `Rekaman sesi VZ Room oleh ${verifiedRecording.ownerName}`,
      allowGuestInteraction: false,
      domainPolicy: cfg.domainPolicy,
      matchedTokenLabel: evalRes.matchedTokenLabel || null,
      remainingUses: evalRes.remainingUses ?? null,
      recording: {
        id: verifiedRecording.id,
        roomSlug: verifiedRecording.roomSlug,
        title: verifiedRecording.title,
        ownerName: verifiedRecording.ownerName,
        mimeType: verifiedRecording.mimeType,
        fileSizeBytes: verifiedRecording.fileSizeBytes,
        durationSec: verifiedRecording.durationSec,
        createdAt: verifiedRecording.createdAt,
        expiresAt: verifiedRecording.expiresAt,
        hasPin: Boolean(verifiedRecording.pinHash),
        remainingLabel: formatRemainingRetention(verifiedRecording.expiresAt),
        mediaUrl: `/api/room/recordings/${encodeURIComponent(verifiedRecording.id)}/stream${recordingGrantQuery}`,
      },
    });
  });

  // ============================================================================
  // Fast Multi-Model AI Assistant (/api/rtc/ai) & PWA VZ Green Eco-Telemetry
  // ============================================================================
  const localRtcAiCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();
  const localEcoTelemetryCache = new Map<string, { expiresAt: number; payload: Record<string, unknown> }>();
  const localAiRateWindow = new Map<string, { count: number; resetAt: number }>();
  // Isolated in-memory mirror of DB_AI (vz_rtc_ai_db) keyed by owner_sub
  const localAiThreadsByOwner = new Map<string, RtcAiChatThread[]>();

  const geminiServerClient = process.env.GEMINI_API_KEY
    ? new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      })
    : null;

  app.get('/api/rtc/ai/models', (_req: Request, res: Response) => {
    return res.json({
      defaultModelId: DEFAULT_RTC_AI_MODEL,
      cacheTtlSec: RTC_AI_CACHE_TTL_SEC,
      models: RTC_AI_MODELS,
      storage: {
        dbAiBound: true,
        aiKvNamespace: 'RTC_AI_KV',
      },
      providers: {
        workersAiConfigured: Boolean(process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN),
        geminiServerConfigured: Boolean(process.env.GEMINI_API_KEY),
      },
    });
  });

  app.get('/api/rtc/ai/threads', async (req: Request, res: Response) => {
    const user = await resolveVerifiedAuth0User(req);
    if (!user) {
      return res.status(401).json({
        error: 'Masuk akun SSO vz.gay untuk sinkronisasi riwayat AI lintas perangkat.',
        threads: [],
        dbBound: true,
      });
    }
    const rawScope = typeof req.query.scope === 'string' ? req.query.scope : null;
    const scope: RtcAiServiceScope | null =
      rawScope === 'room' || rawScope === 'cast_shownotes' || rawScope === 'recording' ? rawScope : null;
    const contextKey = typeof req.query.contextKey === 'string' ? req.query.contextKey.trim() : '';
    let list = localAiThreadsByOwner.get(user.sub) || [];
    if (scope) list = list.filter((t) => t.serviceScope === scope);
    if (contextKey) list = list.filter((t) => t.contextKey === contextKey);
    return res.json({ ok: true, dbBound: true, fallbackToLocal: false, threads: sortRtcAiThreads(list) });
  });

  app.post('/api/rtc/ai/threads', async (req: Request, res: Response) => {
    const user = await resolveVerifiedAuth0User(req);
    if (!user) {
      return res.status(401).json({ error: 'Autentikasi SSO diperlukan.' });
    }
    const body = (req.body || {}) as { thread?: Partial<RtcAiChatThread> } & Partial<RtcAiChatThread>;
    const clean = sanitizeThreadForStorage({ ...(body.thread || body), syncStatus: 'synced' });
    if (!clean) {
      return res.status(400).json({ error: 'Format utas percakapan AI tidak valid.' });
    }
    const existing = localAiThreadsByOwner.get(user.sub) || [];
    const next = sortRtcAiThreads([clean, ...existing.filter((t) => t.id !== clean.id)]).slice(0, 50);
    localAiThreadsByOwner.set(user.sub, next);
    return res.json({ ok: true, dbBound: true, fallbackToLocal: false, thread: clean });
  });

  app.post('/api/rtc/ai/threads/sync', async (req: Request, res: Response) => {
    const user = await resolveVerifiedAuth0User(req);
    if (!user) {
      return res.status(401).json({ error: 'Autentikasi SSO diperlukan untuk sinkronisasi.' });
    }
    const body = (req.body || {}) as { threads?: Partial<RtcAiChatThread>[] };
    const incoming = (Array.isArray(body.threads) ? body.threads : [])
      .map((t) => sanitizeThreadForStorage(t))
      .filter((t): t is RtcAiChatThread => Boolean(t));
    const existing = localAiThreadsByOwner.get(user.sub) || [];
    const merged = mergeGuestAndCloudThreads(incoming, existing);
    localAiThreadsByOwner.set(user.sub, merged);
    return res.json({
      ok: true,
      dbBound: true,
      fallbackToLocal: false,
      syncedCount: incoming.length,
      threads: merged,
    });
  });

  app.patch('/api/rtc/ai/threads/:id', async (req: Request, res: Response) => {
    const user = await resolveVerifiedAuth0User(req);
    if (!user) {
      return res.status(401).json({ error: 'Autentikasi SSO diperlukan.' });
    }
    const threadId = String(req.params.id || '');
    const existing = localAiThreadsByOwner.get(user.sub) || [];
    const target = existing.find((t) => t.id === threadId);
    if (!target) {
      return res.status(404).json({ error: 'Utas percakapan tidak ditemukan.' });
    }
    const body = (req.body || {}) as { title?: string; pinned?: boolean };
    const updated: RtcAiChatThread = {
      ...target,
      title: typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 80) : target.title,
      pinned: typeof body.pinned === 'boolean' ? body.pinned : target.pinned,
      updatedAt: new Date().toISOString(),
    };
    const next = sortRtcAiThreads([updated, ...existing.filter((t) => t.id !== threadId)]);
    localAiThreadsByOwner.set(user.sub, next);
    return res.json({
      ok: true,
      dbBound: true,
      fallbackToLocal: false,
      thread: { id: updated.id, title: updated.title, pinned: updated.pinned, updatedAt: updated.updatedAt },
    });
  });

  app.delete('/api/rtc/ai/threads/:id', async (req: Request, res: Response) => {
    const user = await resolveVerifiedAuth0User(req);
    if (!user) {
      return res.status(401).json({ error: 'Autentikasi SSO diperlukan.' });
    }
    const threadId = String(req.params.id || '');
    const existing = localAiThreadsByOwner.get(user.sub) || [];
    const filtered = existing.filter((t) => t.id !== threadId);
    localAiThreadsByOwner.set(user.sub, filtered);
    return res.json({ ok: true, dbBound: true, fallbackToLocal: false, deleted: filtered.length < existing.length });
  });

  app.delete('/api/rtc/ai/threads', async (req: Request, res: Response) => {
    const user = await resolveVerifiedAuth0User(req);
    if (!user) {
      return res.status(401).json({ error: 'Autentikasi SSO diperlukan.' });
    }
    const rawScope = typeof req.query.scope === 'string' ? req.query.scope : null;
    const scope: RtcAiServiceScope | null =
      rawScope === 'room' || rawScope === 'cast_shownotes' || rawScope === 'recording' ? rawScope : null;
    if (scope) {
      const existing = localAiThreadsByOwner.get(user.sub) || [];
      localAiThreadsByOwner.set(
        user.sub,
        existing.filter((t) => t.serviceScope !== scope)
      );
    } else {
      localAiThreadsByOwner.delete(user.sub);
    }
    return res.json({ ok: true, dbBound: true, fallbackToLocal: false, cleared: true });
  });

  app.post('/api/rtc/ai', async (req: Request, res: Response) => {
    const body = (req.body || {}) as RtcAiRequestPayload;
    if (!isValidRtcAiTaskType(body.task)) {
      return res.status(400).json({ error: 'Jenis tugas AI VZ RTC tidak valid.' });
    }
    if (body.model && !ALLOWED_RTC_AI_MODEL_IDS.has(String(body.model).trim())) {
      return res.status(400).json({
        error: 'Model AI tidak termasuk dalam daftar allowlist model cepat VZ RTC.',
      });
    }

    // Lightweight per-IP rate limit (30 req / 5 min)
    const ip = getClientIp(req);
    const now = Date.now();
    const rlEntry = localAiRateWindow.get(ip);
    if (rlEntry && rlEntry.resetAt > now) {
      if (rlEntry.count >= 30) {
        return res.status(429).json({
          error: 'Terlalu banyak permintaan AI dalam waktu singkat. Coba lagi beberapa saat lagi.',
        });
      }
      rlEntry.count += 1;
    } else {
      localAiRateWindow.set(ip, { count: 1, resetAt: now + 5 * 60 * 1000 });
    }

    const requestedModel = resolveAllowedRtcAiModel(body.model);

    // Enrich directory_search context with live public channels, episodes & public rooms from server stores
    const publicEpisodesForAi = filterPublicDirectoryItems(episodesStore);
    const publicSpacesForAi = filterPublicDirectoryItems(liveSpacesStore);
    const derivedChannelsForAi = deriveCastChannelCatalog(
      castChannelsStore.filter((c) => c.visibility === 'public'),
      publicEpisodesForAi,
      publicSpacesForAi
    );
    const enrichedPayload: RtcAiRequestPayload = {
      ...body,
      context: {
        ...(body.context || {}),
        channels:
          body.task === 'directory_search'
            ? (body.context?.channels && body.context.channels.length > 0
                ? body.context.channels
                : derivedChannelsForAi.map((c) => ({
                    slug: c.slug,
                    name: c.name,
                    creatorAlias: c.creatorAlias,
                    category: c.category,
                    description: c.description,
                    episodeCount: c.episodeCount,
                    activeLiveCount: c.activeLiveCount,
                  })))
            : body.context?.channels,
        episodes:
          body.task === 'directory_search'
            ? (body.context?.episodes && body.context.episodes.length > 0
                ? body.context.episodes
                : publicEpisodesForAi.map((ep) => ({
                    id: ep.id,
                    slug: ep.slug,
                    title: ep.title,
                    showName: ep.showName,
                    channelSlug: ep.channelSlug,
                    hostName: ep.hostName,
                    description: ep.description,
                    durationSec: ep.durationSec,
                  })))
            : body.context?.episodes,
        publicRooms:
          body.task === 'directory_search'
            ? (body.context?.publicRooms && body.context.publicRooms.length > 0
                ? body.context.publicRooms
                : managedLinksStore
                    .filter((l) => l.service === 'room' && l.visibility === 'public' && l.isActive && !l.isRevoked)
                    .map((l) => ({
                      slug: l.slug,
                      title: l.title,
                      description: l.description,
                    })))
            : body.context?.publicRooms,
      },
    };

    const cacheKey = buildRtcAiCacheKey(enrichedPayload, requestedModel.id);
    if (!body.bypassCache) {
      const cached = localRtcAiCache.get(cacheKey);
      if (cached && cached.expiresAt > now) {
        return res.json({
          ...cached.payload,
          cached: true,
          cacheKey,
          cacheTtlSec: Math.max(1, Math.round((cached.expiresAt - now) / 1000)),
        });
      }
    }

    const { systemInstruction, userPrompt } = buildRtcAiMessages(enrichedPayload);
    const startedAt = Date.now();
    let answerText = '';
    let actualModelId = requestedModel.id;
    let actualProvider = requestedModel.provider;
    let fallbackUsed = false;
    let fallbackNotice: string | null = null;

    const invokeWorkersAiRest = async (modelId: string): Promise<string> => {
      const accountId = (process.env.CF_ACCOUNT_ID || '').trim();
      const apiToken = (process.env.CF_API_TOKEN || '').trim();
      if (!accountId || !apiToken) {
        throw new Error('WORKERS_AI_UNAVAILABLE_LOCAL');
      }
      const cfRes = await fetch(
        `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${modelId}`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            messages: [
              { role: 'system', content: systemInstruction },
              { role: 'user', content: userPrompt },
            ],
            max_tokens: 720,
          }),
        }
      );
      if (!cfRes.ok) {
        throw new Error(`Workers AI HTTP ${cfRes.status}`);
      }
      const cfJson = (await cfRes.json()) as {
        result?: { response?: string; choices?: Array<{ message?: { content?: string } }> };
      };
      const out =
        cfJson.result?.response || cfJson.result?.choices?.[0]?.message?.content || '';
      if (!out.trim()) throw new Error('Workers AI empty response');
      return out.trim();
    };

    const invokeGeminiSdk = async (modelId: string): Promise<string> => {
      if (!geminiServerClient) {
        throw new Error('GEMINI_API_KEY_MISSING');
      }
      const isGemma = modelId.startsWith('gemma-');
      let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          geminiServerClient.models.generateContent({
            model: modelId,
            contents: isGemma ? `${systemInstruction}\n\n${userPrompt}` : userPrompt,
            ...(isGemma ? {} : { config: { systemInstruction } }),
          }),
          new Promise<never>((_, reject) => {
            timeoutHandle = setTimeout(() => reject(new Error(`Gemini timeout (${modelId})`)), 15000);
          }),
        ]);
        const out = (response.text || '').trim();
        if (!out) throw new Error('Gemini API empty response');
        return out;
      } finally {
        if (timeoutHandle) clearTimeout(timeoutHandle);
      }
    };

    const GEMINI_FALLBACK_CHAIN = [
      'gemini-3.5-flash-lite',
      'gemini-3.1-flash-lite',
      'gemini-3.5-flash',
      'gemma-3-12b-it',
      'gemini-4-hydrogen',
    ];

    const runGeminiFallbackChain = async (excludeId?: string): Promise<{ text: string; modelId: string }> => {
      let lastErr: unknown = new Error('No Gemini fallback available');
      for (const candidate of GEMINI_FALLBACK_CHAIN) {
        if (candidate === excludeId) continue;
        try {
          const text = await invokeGeminiSdk(candidate);
          return { text, modelId: candidate };
        } catch (err) {
          lastErr = err;
        }
      }
      throw lastErr;
    };

    try {
      if (requestedModel.provider === 'workers-ai') {
        try {
          answerText = await invokeWorkersAiRest(requestedModel.id);
        } catch {
          // Transparent cross-provider auto-fallback to fast Gemini/Gemma Lite when running outside Cloudflare Edge
          const fb = await runGeminiFallbackChain();
          answerText = fb.text;
          actualModelId = fb.modelId;
          actualProvider = 'gemini-server';
          fallbackUsed = true;
          fallbackNotice = `Workers AI berjalan otomatis di Edge Cloudflare; pratinjau lokal beralih otomatis ke ${fb.modelId}.`;
        }
      } else {
        try {
          answerText = await invokeGeminiSdk(requestedModel.id);
        } catch {
          try {
            answerText = await invokeWorkersAiRest(DEFAULT_RTC_AI_MODEL);
            actualModelId = DEFAULT_RTC_AI_MODEL;
            actualProvider = 'workers-ai';
            fallbackUsed = true;
            fallbackNotice = `Beralih otomatis ke Cloudflare Workers AI (${DEFAULT_RTC_AI_MODEL}).`;
          } catch {
            const fb = await runGeminiFallbackChain(requestedModel.id);
            answerText = fb.text;
            actualModelId = fb.modelId;
            actualProvider = 'gemini-server';
            fallbackUsed = true;
            fallbackNotice = `Model ${requestedModel.id} sedang sibuk; beralih otomatis ke ${fb.modelId}.`;
          }
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal menghubungi layanan AI.';
      return res.status(503).json({
        error: `Layanan AI belum tersedia (${msg}). Pastikan binding Cloudflare Workers AI atau kunci server GEMINI_API_KEY aktif.`,
      });
    }

    const latencyMs = Math.max(1, Date.now() - startedAt);
    const pollDraft =
      enrichedPayload.task === 'room_poll_draft'
        ? parseRoomPollDraftFromAi(answerText, enrichedPayload.prompt)
        : undefined;
    const showNotes =
      enrichedPayload.task === 'cast_shownotes'
        ? parseCastShowNotesFromAi(answerText, enrichedPayload.context?.episodeTitle)
        : undefined;
    const recommendations =
      enrichedPayload.task === 'directory_search'
        ? matchDirectoryRecommendations(
            enrichedPayload.prompt || '',
            enrichedPayload.context?.episodes || [],
            enrichedPayload.context?.publicRooms || [],
            enrichedPayload.context?.channels || []
          )
        : undefined;

    const resultPayload: Record<string, unknown> = {
      ok: true,
      task: enrichedPayload.task,
      answer: showNotes ? showNotes.description : answerText,
      rawText: answerText,
      requestedModelId: requestedModel.id,
      modelId: actualModelId,
      provider: actualProvider,
      fallbackUsed,
      fallbackNotice,
      latencyMs,
      cached: false,
      cacheKey,
      cacheNamespace: 'RTC_AI_KV',
      cacheTtlSec: RTC_AI_CACHE_TTL_SEC,
      pollDraft,
      showNotes,
      recommendations,
    };

    localRtcAiCache.set(cacheKey, {
      expiresAt: Date.now() + RTC_AI_CACHE_TTL_SEC * 1000,
      payload: resultPayload,
    });
    return res.json(resultPayload);
  });

  app.get('/api/rtc/eco-telemetry', async (req: Request, res: Response) => {
    const region = resolveGridRegionById(typeof req.query.region === 'string' ? req.query.region : 'jamali');
    const participants = Math.max(1, Math.min(500, Number(req.query.participants || 6)));
    const durationMinutes = Math.max(5, Math.min(600, Number(req.query.durationMinutes || 45)));
    const avgCommuteKm = Math.max(1, Math.min(300, Number(req.query.avgCommuteKm || 14)));
    const rawTransport = typeof req.query.transport === 'string' ? req.query.transport : 'car';
    const transportMode: CommuteTransportMode =
      rawTransport === 'motorcycle' || rawTransport === 'bus' || rawTransport === 'train'
        ? rawTransport
        : 'car';
    const audioOnly = req.query.audioOnly === '1';

    const savings = estimateVirtualMeetingCarbonSavings({
      participants,
      durationMinutes,
      avgCommuteKm,
      gridIntensityGPerKwh: region.gCo2PerKwh,
      transportMode,
      audioOnly,
    });

    const envCacheKey = `rtc_eco:v1:${region.id}`;
    let airWeather: Record<string, unknown> | null = null;
    let cachedEnv = false;
    const cachedItem = localEcoTelemetryCache.get(envCacheKey);
    if (cachedItem && cachedItem.expiresAt > Date.now()) {
      airWeather = cachedItem.payload;
      cachedEnv = true;
    } else {
      try {
        const [wRes, aRes] = await Promise.all([
          fetch(
            `https://api.open-meteo.com/v1/forecast?latitude=${region.lat}&longitude=${region.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m`
          ),
          fetch(
            `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${region.lat}&longitude=${region.lon}&current=us_aqi,pm2_5,carbon_dioxide`
          ),
        ]);
        const wJson = wRes.ok ? ((await wRes.json()) as { current?: Record<string, number> }) : {};
        const aJson = aRes.ok ? ((await aRes.json()) as { current?: Record<string, number> }) : {};
        const usAqi = typeof aJson.current?.us_aqi === 'number' ? Math.round(aJson.current.us_aqi) : null;
        airWeather = {
          temperatureC:
            typeof wJson.current?.temperature_2m === 'number' ? Number(wJson.current.temperature_2m.toFixed(1)) : null,
          humidityPct:
            typeof wJson.current?.relative_humidity_2m === 'number'
              ? Math.round(wJson.current.relative_humidity_2m)
              : null,
          windKmh:
            typeof wJson.current?.wind_speed_10m === 'number' ? Number(wJson.current.wind_speed_10m.toFixed(1)) : null,
          usAqi,
          aqiStatus: classifyUsAqi(usAqi),
          pm25: typeof aJson.current?.pm2_5 === 'number' ? Number(aJson.current.pm2_5.toFixed(1)) : null,
          co2Ppm:
            typeof aJson.current?.carbon_dioxide === 'number' ? Math.round(aJson.current.carbon_dioxide) : null,
          source: 'Open-Meteo Real-Time (Gratis)',
        };
        localEcoTelemetryCache.set(envCacheKey, {
          expiresAt: Date.now() + RTC_AI_CACHE_TTL_SEC * 1000,
          payload: airWeather,
        });
      } catch {
        airWeather = {
          temperatureC: null,
          humidityPct: null,
          windKmh: null,
          usAqi: null,
          aqiStatus: classifyUsAqi(null),
          pm25: null,
          co2Ppm: null,
          source: 'Open-Meteo (Offline Fallback)',
        };
      }
    }

    return res.json({
      ok: true,
      region,
      regions: INDONESIAN_GRID_REGIONS,
      virtualMeetingSavings: savings,
      environment: airWeather,
      cached: cachedEnv,
      updatedAt: new Date().toISOString(),
    });
  });

  // ============================================================================
  // Vector Brand Icons, PNG Apple Touch Icon, Service Worker, OG Card & SEO
  // ============================================================================
  app.get('/sw.js', (_req: Request, res: Response) => {
    const swPath = path.resolve(__dirname, 'public', 'sw.js');
    if (fs.existsSync(swPath)) {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
      return res.sendFile(swPath);
    }
    return res.status(404).end();
  });

  app.get('/apple-touch-icon.png', (req: Request, res: Response) => {
    const requestedApp = typeof req.query.app === 'string' ? req.query.app : null;
    const identity = resolveRtcAppIdentity(requestedApp, req.hostname);
    const pngPath = path.resolve(__dirname, 'public', 'pwa-icons', `${identity}-180.png`);
    if (fs.existsSync(pngPath)) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.sendFile(pngPath);
    }
    return res.status(404).end();
  });

  app.get(
    ['/api/app-icon.svg', '/icon.svg', '/favicon.svg', '/favicon.ico'],
    (req: Request, res: Response) => {
      const requestedApp = typeof req.query.app === 'string' ? req.query.app : null;
      const maskable = req.query.maskable === '1';
      const svg = renderAppIconSvg(requestedApp, { maskable, hostname: req.hostname });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.status(200).send(svg);
    }
  );

  app.get('/api/og-card.svg', (req: Request, res: Response) => {
    const requestedApp = typeof req.query.app === 'string' ? req.query.app : null;
    const title = typeof req.query.title === 'string' ? req.query.title : undefined;
    const subtitle = typeof req.query.subtitle === 'string' ? req.query.subtitle : undefined;
    const svg = renderOgCardSvg({
      app: requestedApp,
      hostname: req.hostname,
      title,
      subtitle,
    });
    res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(svg);
  });

  app.get(['/manifest.webmanifest', '/manifest.json'], (req: Request, res: Response) => {
    const requestedApp = typeof req.query.app === 'string' ? req.query.app : null;
    const manifestObj = buildSubdomainWebManifest(req.hostname, requestedApp);
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(JSON.stringify(manifestObj, null, 2));
  });

  app.get('/robots.txt', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(buildRobotsTxt(req.hostname));
  });

  app.get('/sitemap.xml', (_req: Request, res: Response) => {
    const publicEps = filterPublicDirectoryItems(episodesStore).map((ep) => ({
      slug: ep.slug,
      publishedAt: ep.publishedAt,
    }));
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    return res.status(200).send(buildMultiSubdomainSitemapXml(publicEps));
  });

  app.get(['/llms.txt', '/llms-full.txt', '/llvm.txt', '/llvm-full.txt'], (req: Request, res: Response) => {
    const isFull = req.path === '/llms-full.txt' || req.path === '/llvm-full.txt';
    const publicEps = filterPublicDirectoryItems(episodesStore).map((ep) => ({
      slug: ep.slug,
      title: ep.title,
      showName: ep.showName,
      hostName: ep.hostName,
      description: ep.description,
    }));
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=1800');
    return res.status(200).send(buildLlmsDiscoveryText(isFull ? 'full' : 'concise', publicEps));
  });

  // Dynamic CSP frame-ancestors header for ?embed=1 HTML responses (works in both Dev & Prod)
  const applyEmbedCspHeaderIfNeeded = (req: Request, res: Response) => {
    if (req.query.embed !== '1') return;
    const devPolicy = getServerDeveloperEmbedPolicy();
    const route = resolveAppRoute(req.hostname, req.path);
    const rawType = typeof req.query.type === 'string' ? req.query.type : '';
    const rawMode = typeof req.query.mode === 'string' ? req.query.mode.toLowerCase() : '';
    const resolvedType: EmbedTargetType = isValidEmbedTargetType(rawType)
      ? rawType
      : route.recordingId
        ? 'recording'
        : route.view === 'cast' || route.subdomainMode === 'cast'
          ? rawMode === 'live'
            ? 'cast_live'
            : 'cast_episode'
          : 'room';
    const rawSlug =
      (typeof req.query.slug === 'string' && req.query.slug.trim()) ||
      route.recordingId ||
      route.entityCode ||
      '';
    if (rawSlug) {
      const cfg = getOrCreateLocalEmbedConfig(resolvedType, rawSlug);
      res.setHeader('Content-Security-Policy', buildFrameAncestorsCspHeader(cfg, devPolicy));
    } else {
      res.setHeader(
        'Content-Security-Policy',
        buildFrameAncestorsCspHeader({ domainPolicy: 'any', allowedDomains: [], tokens: [] }, devPolicy)
      );
    }
    res.removeHeader('X-Frame-Options');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  };

  // Mount Vite dev middleware or production static assets
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    app.use((req: Request, res: Response, next) => {
      if (req.method === 'GET' && req.query.embed === '1') {
        applyEmbedCspHeaderIfNeeded(req, res);
      }
      next();
    });
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    const rawIndexHtml = fs.existsSync(indexHtmlPath) ? fs.readFileSync(indexHtmlPath, 'utf-8') : '';
    app.use(express.static(distDir, { index: false }));
    app.get('*', (req: Request, res: Response) => {
      applyEmbedCspHeaderIfNeeded(req, res);
      if (!rawIndexHtml) {
        return res.sendFile(indexHtmlPath);
      }
      const route = resolveAppRoute(req.hostname, req.path);
      let episodeMeta: CastEpisode | null = null;
      let activeVisibility: LinkVisibility | undefined;
      if (route.view === 'cast' && route.entityCode) {
        const cleanSlug = normalizeRoomCode(route.entityCode);
        const foundEp = episodesStore.find((ep) => ep.slug === cleanSlug || ep.id === cleanSlug) || null;
        const linkObj = managedLinksStore.find((l) => l.service === 'cast' && l.slug === (foundEp?.slug || cleanSlug));
        if (foundEp && canExposeInPublicSsrMeta(foundEp.visibility, linkObj)) {
          episodeMeta = foundEp;
          activeVisibility = 'public';
        } else {
          activeVisibility = linkObj?.isRevoked ? 'private' : linkObj?.visibility || foundEp?.visibility || 'private';
        }
      }
      const seo = computeRtcSeoMetadata({
        hostname: req.hostname,
        pathname: req.path,
        view: route.view,
        entityCode: route.entityCode,
        activeVisibility,
        episode: episodeMeta,
      });
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (req.query.embed !== '1') {
        res.setHeader('X-Robots-Tag', seo.robots);
      }
      return res.status(200).send(injectSsrSeoIntoHtml(rawIndexHtml, seo));
    });
  }

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', async (request, socket, head) => {
    const reqUrl = new URL(request.url || '/', 'http://localhost:3000');
    const match = reqUrl.pathname.match(/^\/ws\/(talk|room|cast)\/([a-zA-Z0-9_-]{2,64})$/);
    if (!match) {
      socket.destroy();
      return;
    }

    const channelType = match[1] as ServiceType;
    const channelId = normalizeRoomCode(match[2]);
    const managedLink = managedLinksStore.find((l) => l.service === channelType && l.slug === channelId);
    // Block ad-hoc WebSocket sessions on revoked tombstone slugs (neutral 404)
    if (managedLink?.isRevoked) {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const clientId = reqUrl.searchParams.get('clientId') || `u-${Math.random().toString(36).slice(2, 8)}`;
    const requestedName = (reqUrl.searchParams.get('name') || '').trim();
    const talkIdBadge = reqUrl.searchParams.get('talkId') || undefined;
    const rawRole = reqUrl.searchParams.get('role');
    const obsTokenParam = (reqUrl.searchParams.get('obsToken') || '').trim();
    let embedInteractive = false;
    if (rawRole === 'obs_overlay') {
      if (channelType !== 'room' && channelType !== 'cast') {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const cfg = getOrCreateLocalObsConfig(channelType, channelId, 'http://localhost:3000');
      if (!constantTimeTokenEqual(obsTokenParam, cfg.overlayToken)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }
    if (rawRole === 'embed_viewer') {
      if (channelType !== 'room' && channelType !== 'cast') {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      const embedTarget: EmbedTargetType = channelType === 'room' ? 'room' : 'cast_live';
      const embedCfg = getOrCreateLocalEmbedConfig(embedTarget, channelId);
      const embedKeyParam = (reqUrl.searchParams.get('embedKey') || '').trim();
      const wsEval = evaluateEmbedAccess({
        config: embedCfg,
        submittedKey: embedKeyParam,
        refererOrigin:
          (typeof request.headers.origin === 'string' ? request.headers.origin : '') ||
          (typeof request.headers.referer === 'string' ? request.headers.referer : '') ||
          null,
        selfHost: request.headers.host || 'localhost:3000',
        consumeUse: false,
        devPolicy: getServerDeveloperEmbedPolicy(),
      });
      if (!wsEval.allowed) {
        const statusText = wsEval.statusCode === 401 ? '401 Unauthorized' : '403 Forbidden';
        socket.write(`HTTP/1.1 ${statusText}\r\nConnection: close\r\n\r\n`);
        socket.destroy();
        return;
      }
      embedInteractive = Boolean(embedCfg.allowGuestInteraction);
    }

    // Verify Akun VZ access token BEFORE upgrading WebSocket (never trust raw client identity)
    const rawAuthHeader = typeof request.headers.authorization === 'string' ? request.headers.authorization : '';
    const bearerToken = rawAuthHeader.startsWith('Bearer ') ? rawAuthHeader.slice(7).trim() : '';
    const queryToken = (reqUrl.searchParams.get('access_token') || '').trim();
    const wsToken = bearerToken || queryToken;

    let verifiedWsUser: VerifiedAuth0User | null = null;
    if (wsToken && rawRole !== 'obs_overlay' && rawRole !== 'embed_viewer') {
      verifiedWsUser = await verifyVzAccessTokenLocal(wsToken);
      if (!verifiedWsUser) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
    }

    if (channelType === 'talk' && !verifiedWsUser) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    let isVerifiedOwner = false;
    if (managedLink && rawRole !== 'obs_overlay' && rawRole !== 'embed_viewer') {
      isVerifiedOwner = Boolean(
        verifiedWsUser &&
          matchesUserIdentity({ ownerSub: managedLink.ownerSub, ownerEmail: managedLink.ownerEmail }, verifiedWsUser)
      );
      const desc = toLinkDescriptor(managedLink);
      if (!desc.isActive || desc.isExpired) {
        socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (desc.requiresAuth && !verifiedWsUser) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      if (desc.allowlistEnabled && !isVerifiedOwner) {
        if (!verifiedWsUser || !matchesAllowlistIdentity(managedLink.allowedEmails, verifiedWsUser)) {
          socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
      }
    }

    const name = (verifiedWsUser?.name || requestedName || 'Peserta').slice(0, 80);
    const defaultJoinRole: ServerPeerRole = channelType === 'cast' ? 'listener' : 'participant';
    let role: ServerPeerRole = defaultJoinRole;
    if (rawRole === 'obs_overlay' || rawRole === 'embed_viewer') {
      role = rawRole;
    } else if (isVerifiedOwner) {
      role =
        rawRole === 'host' ||
        rawRole === 'moderator' ||
        rawRole === 'collaborator' ||
        rawRole === 'speaker'
          ? rawRole
          : 'host';
    } else if (!managedLink && verifiedWsUser && (rawRole === 'host' || rawRole === 'speaker')) {
      role = rawRole;
    } else if (rawRole === 'waiting') {
      role = 'waiting';
    } else if (managedLink?.waitingRoomEnabled && !isVerifiedOwner) {
      role = 'waiting';
    } else if (channelType === 'cast' && rawRole === 'speaker' && !managedLink) {
      role = 'speaker';
    } else {
      role = defaultJoinRole;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      const channelKey = getChannelKey(channelType, channelId);
      if (!channels.has(channelKey)) {
        channels.set(channelKey, new Map());
      }
      const members = channels.get(channelKey)!;
      const client: SocketClient = {
        ws,
        clientId,
        name,
        role,
        embedInteractive: role === 'embed_viewer' ? embedInteractive : undefined,
        talkIdBadge,
        channelType,
        channelId,
        meta: { micOn: false, camOn: false, handRaised: false },
      };
      members.set(clientId, client);

      const sessionState = getOrCreateChannelSession(channelKey);
      if (role === 'waiting') {
        if (sessionState.isRecording) {
          ws.send(
            JSON.stringify({
              type: 'recording-state',
              isRecording: true,
              startedBy: sessionState.startedBy || 'Penyelenggara',
            })
          );
        }
        broadcastToChannel(
          channelKey,
          {
            type: 'waiting-knock',
            clientId,
            name,
            talkIdBadge,
            requestedAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
          },
          clientId,
          ['host', 'moderator']
        );
      } else {
        const activePeers = Array.from(members.values())
          .filter((m) => m.role !== 'waiting' && m.role !== 'obs_overlay' && m.role !== 'embed_viewer')
          .map((m) => ({
            clientId: m.clientId,
            name: m.name,
            role: m.role,
            talkIdBadge: m.talkIdBadge,
            e2eePublicKeyJwk: m.e2eePublicKeyJwk,
            meta: m.meta,
          }));
        const waitingList = isServerModOrHost(role)
          ? Array.from(members.values())
              .filter((m) => m.role === 'waiting')
              .map((m) => ({
                clientId: m.clientId,
                name: m.name,
                talkIdBadge: m.talkIdBadge,
                requestedAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
              }))
          : [];

        ws.send(
          JSON.stringify({
            type: 'init',
            channelType,
            channelId,
            clientId,
            role,
            peers: activePeers,
            waitingList,
            isRecording: sessionState.isRecording,
            recordingStartedBy: sessionState.startedBy,
            exportPolicy: sessionState.exportPolicy,
            e2eeEnabled: sessionState.e2eeEnabled,
            polls: sessionState.polls,
            qaItems: sessionState.qaItems,
            publicChat: sessionState.publicChatHistory,
            obsState: sessionState.obsState,
          })
        );

        if (role !== 'obs_overlay' && role !== 'embed_viewer') {
          broadcastToChannel(
            channelKey,
            { type: 'peer-joined', clientId, name, role, talkIdBadge, meta: client.meta },
            clientId,
            ACTIVE_ROLES
          );
        }
      }

      ws.on('message', (raw) => {
        try {
          if (client.role === 'obs_overlay') return;
          const msg = JSON.parse(raw.toString()) as Record<string, unknown>;
          const msgType = typeof msg.type === 'string' ? msg.type : '';

          if (client.role === 'embed_viewer') {
            if (!client.embedInteractive) return;
            const allowedForEmbed =
              msgType === 'chat' ||
              msgType === 'reaction' ||
              msgType === 'poll-vote' ||
              msgType === 'qa-submit' ||
              msgType === 'qa-upvote';
            if (!allowedForEmbed) return;
            if (msgType === 'chat' && msg.scope && msg.scope !== 'everyone') return;
            if (typeof msg.senderName === 'string' && msg.senderName.trim()) {
              client.name = msg.senderName.trim().slice(0, 40);
            }
          }

          if (msgType === 'obs-pin-qa') {
            if (!isServerCollabOrHost(client.role)) return;
            const nextQaId = typeof msg.qaId === 'string' && msg.qaId.trim() ? msg.qaId.trim() : null;
            sessionState.obsState.pinnedQaId = nextQaId;
            if (channelType === 'room' || channelType === 'cast') {
              const cfg = getOrCreateLocalObsConfig(channelType, channelId, 'http://localhost:3000');
              cfg.pinnedQaId = nextQaId;
            }
            broadcastToChannel(channelKey, { type: 'obs-state', ...sessionState.obsState }, undefined, ACTIVE_ROLES);
            return;
          }

          if ((msgType === 'admit-guest' || msgType === 'deny-guest') && typeof msg.targetId === 'string') {
            if (!isServerModOrHost(client.role)) return;
            const guest = members.get(msg.targetId);
            if (!guest) return;
            if (msgType === 'admit-guest') {
              guest.role = 'participant';
              if (guest.ws.readyState === WebSocket.OPEN) {
                guest.ws.send(JSON.stringify({ type: 'waiting-admitted' }));
              }
              broadcastToChannel(
                channelKey,
                {
                  type: 'peer-joined',
                  clientId: guest.clientId,
                  name: guest.name,
                  role: 'participant',
                  talkIdBadge: guest.talkIdBadge,
                  meta: guest.meta,
                },
                guest.clientId,
                ACTIVE_ROLES
              );
            } else {
              if (guest.ws.readyState === WebSocket.OPEN) {
                guest.ws.send(JSON.stringify({ type: 'waiting-denied' }));
              }
              members.delete(guest.clientId);
            }
            return;
          }

          if (client.role === 'waiting') return;

          if (msgType === 'role-assign' && typeof msg.targetId === 'string' && typeof msg.role === 'string') {
            if (client.role !== 'host') return;
            const nextRole = msg.role as ServerPeerRole;
            if (
              nextRole !== 'moderator' &&
              nextRole !== 'collaborator' &&
              nextRole !== 'participant' &&
              nextRole !== 'speaker' &&
              nextRole !== 'listener'
            ) {
              return;
            }
            const target = members.get(msg.targetId);
            if (target && target.role !== 'host') {
              target.role = nextRole;
              broadcastToChannel(
                channelKey,
                {
                  type: 'role-updated',
                  targetId: target.clientId,
                  role: nextRole,
                  assignedBy: client.name,
                },
                undefined,
                ACTIVE_ROLES
              );
            }
            return;
          }

          if ((msgType === 'mute-peer' || msgType === 'kick-peer') && typeof msg.targetId === 'string') {
            if (!isServerModOrHost(client.role)) return;
            const target = members.get(msg.targetId);
            if (target && target.role !== 'host') {
              if (msgType === 'mute-peer') {
                target.meta = { ...target.meta, micOn: false };
                if (target.ws.readyState === WebSocket.OPEN) {
                  target.ws.send(JSON.stringify({ type: 'force-muted', by: client.name }));
                }
                broadcastToChannel(
                  channelKey,
                  { type: 'state-update', clientId: target.clientId, meta: { micOn: false } },
                  undefined,
                  ACTIVE_ROLES
                );
              } else {
                if (target.ws.readyState === WebSocket.OPEN) {
                  target.ws.send(JSON.stringify({ type: 'kicked', by: client.name }));
                  target.ws.close(4004, 'Removed by moderator/host');
                }
              }
            }
            return;
          }

          if (msgType === 'chat-export-policy' && typeof msg.exportPolicy === 'string') {
            if (client.role !== 'host') return;
            if (
              msg.exportPolicy === 'host_only' ||
              msg.exportPolicy === 'admins_only' ||
              msg.exportPolicy === 'everyone'
            ) {
              sessionState.exportPolicy = msg.exportPolicy;
              broadcastToChannel(
                channelKey,
                {
                  type: 'room-policy-updated',
                  exportPolicy: sessionState.exportPolicy,
                  e2eeEnabled: sessionState.e2eeEnabled,
                },
                undefined,
                ACTIVE_ROLES
              );
            }
            return;
          }

          if (msgType === 'room-e2ee-toggle' && typeof msg.enabled === 'boolean') {
            if (client.role !== 'host') return;
            sessionState.e2eeEnabled = msg.enabled;
            broadcastToChannel(
              channelKey,
              {
                type: 'room-policy-updated',
                exportPolicy: sessionState.exportPolicy,
                e2eeEnabled: sessionState.e2eeEnabled,
              },
              undefined,
              ACTIVE_ROLES
            );
            return;
          }

          if (msgType === 'e2ee-pubkey' && msg.publicKeyJwk && typeof msg.publicKeyJwk === 'object') {
            client.e2eePublicKeyJwk = msg.publicKeyJwk as Record<string, unknown>;
            broadcastToChannel(
              channelKey,
              {
                type: 'e2ee-pubkey',
                fromId: clientId,
                fromName: client.name,
                publicKeyJwk: client.e2eePublicKeyJwk,
              },
              clientId,
              ACTIVE_ROLES
            );
            return;
          }

          if (msgType === 'e2ee-room-key' && typeof msg.targetId === 'string') {
            const target = members.get(msg.targetId);
            if (target && target.ws.readyState === WebSocket.OPEN) {
              target.ws.send(JSON.stringify({ ...msg, fromId: clientId, fromName: client.name }));
            }
            return;
          }

          if (msgType === 'recording-state' && typeof msg.isRecording === 'boolean') {
            if (!isServerCollabOrHost(client.role)) return;
            sessionState.isRecording = msg.isRecording;
            sessionState.startedBy = msg.isRecording ? client.name : null;
            broadcastToChannel(
              channelKey,
              { type: 'recording-state', isRecording: sessionState.isRecording, startedBy: sessionState.startedBy },
              undefined,
              [...ACTIVE_ROLES, 'waiting']
            );
            return;
          }

          if (msgType === 'end-session') {
            if (client.role !== 'host') return;
            purgeLocalEphemeralFilesForRoom(channelId);
            broadcastToChannel(channelKey, { type: 'session-ended', by: client.name });
            for (const m of members.values()) {
              try {
                m.ws.close(1000, 'Session ended by host');
              } catch {
                // ignore
              }
            }
            channels.delete(channelKey);
            channelSessions.delete(channelKey);
            return;
          }

          if (msgType === 'state-update' && msg.meta && typeof msg.meta === 'object') {
            client.meta = { ...client.meta, ...(msg.meta as Record<string, unknown>) };
            broadcastToChannel(
              channelKey,
              { type: 'state-update', clientId, name: client.name, meta: client.meta },
              clientId,
              ACTIVE_ROLES
            );
            return;
          }

          if (msgType === 'chat') {
            const rawScope = msg.scope === 'admins' || msg.scope === 'dm' ? msg.scope : 'everyone';
            if (rawScope === 'admins' && !isServerAdminRole(client.role)) return;
            const textStr = typeof msg.text === 'string' ? msg.text.trim().slice(0, 4000) : '';
            const hasAttach = Boolean(msg.attachment && typeof msg.attachment === 'object');
            if (!textStr && !hasAttach && !msg.ciphertextBase64) return;
            const chatPayload: Record<string, unknown> = {
              type: 'chat',
              id:
                typeof msg.id === 'string'
                  ? msg.id
                  : `msg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
              senderId: clientId,
              senderName: client.name,
              senderRole: client.role,
              text: textStr,
              timestamp:
                typeof msg.timestamp === 'string'
                  ? msg.timestamp
                  : new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
              scope: rawScope,
              targetId: typeof msg.targetId === 'string' ? msg.targetId : undefined,
              targetName: typeof msg.targetName === 'string' ? msg.targetName : undefined,
              attachment: hasAttach ? msg.attachment : undefined,
              encrypted: Boolean(msg.encrypted),
              ciphertextBase64: typeof msg.ciphertextBase64 === 'string' ? msg.ciphertextBase64 : undefined,
              ivBase64: typeof msg.ivBase64 === 'string' ? msg.ivBase64 : undefined,
            };
            if (rawScope === 'everyone') {
              sessionState.publicChatHistory.push(chatPayload);
              if (sessionState.publicChatHistory.length > 40) {
                sessionState.publicChatHistory.shift();
              }
              broadcastToChannel(channelKey, chatPayload, undefined, ACTIVE_ROLES);
            } else if (rawScope === 'admins') {
              broadcastToChannel(channelKey, chatPayload, undefined, ['host', 'moderator', 'collaborator']);
            } else if (rawScope === 'dm' && typeof msg.targetId === 'string') {
              if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(chatPayload));
              const target = members.get(msg.targetId);
              if (target && target.clientId !== clientId && target.ws.readyState === WebSocket.OPEN) {
                target.ws.send(JSON.stringify(chatPayload));
              }
            }
            return;
          }

          if (msgType === 'chat-delete' && typeof msg.messageId === 'string') {
            if (!isServerModOrHost(client.role)) return;
            broadcastToChannel(
              channelKey,
              { type: 'chat-deleted', messageId: msg.messageId, deletedBy: client.name },
              undefined,
              ACTIVE_ROLES
            );
            return;
          }

          if (msgType === 'poll-create' && msg.poll && typeof msg.poll === 'object') {
            if (!isServerCollabOrHost(client.role)) return;
            const rawPoll = msg.poll as Partial<RoomPoll>;
            if (!rawPoll.question || !Array.isArray(rawPoll.options) || rawPoll.options.length < 2) return;
            const poll: RoomPoll = {
              id: typeof rawPoll.id === 'string' ? rawPoll.id : `poll-${Date.now().toString(36)}`,
              mode: rawPoll.mode === 'quiz' ? 'quiz' : 'poll',
              question: String(rawPoll.question).slice(0, 280),
              options: rawPoll.options.slice(0, 8).map((o, idx) => ({
                id: typeof o.id === 'string' ? o.id : `opt-${idx + 1}`,
                text: String(o.text || '').slice(0, 140),
              })),
              correctOptionId: typeof rawPoll.correctOptionId === 'string' ? rawPoll.correctOptionId : null,
              allowMultiple: Boolean(rawPoll.allowMultiple && rawPoll.mode !== 'quiz'),
              anonymous: Boolean(rawPoll.anonymous),
              createdBy: clientId,
              createdByName: client.name,
              createdAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
              status: 'open',
              votes: {},
            };
            if (!sessionState.polls.some((p) => p.id === poll.id)) {
              sessionState.polls.unshift(poll);
              broadcastToChannel(channelKey, { type: 'poll-created', poll }, undefined, ACTIVE_ROLES);
            }
            return;
          }

          if (msgType === 'poll-vote' && typeof msg.pollId === 'string' && Array.isArray(msg.optionIds)) {
            const poll = sessionState.polls.find((p) => p.id === msg.pollId);
            if (!poll || poll.status !== 'open') return;
            const validIds = new Set(poll.options.map((o) => o.id));
            const chosen = msg.optionIds.filter((id): id is string => typeof id === 'string' && validIds.has(id));
            if (chosen.length === 0) return;
            poll.votes[clientId] = poll.allowMultiple ? Array.from(new Set(chosen)) : [chosen[0]];
            broadcastToChannel(channelKey, { type: 'poll-updated', poll }, undefined, ACTIVE_ROLES);
            return;
          }

          if (msgType === 'poll-close' && typeof msg.pollId === 'string') {
            if (!isServerCollabOrHost(client.role)) return;
            const poll = sessionState.polls.find((p) => p.id === msg.pollId);
            if (!poll) return;
            poll.status = 'closed';
            broadcastToChannel(channelKey, { type: 'poll-updated', poll }, undefined, ACTIVE_ROLES);
            return;
          }

          if (msgType === 'qa-submit' && typeof msg.question === 'string') {
            const text = msg.question.trim().slice(0, 400);
            if (!text) return;
            const item: RoomQaItem = {
              id: typeof msg.id === 'string' ? msg.id : `qa-${Date.now().toString(36)}`,
              question: text,
              authorId: clientId,
              authorName: msg.isAnonymous ? 'Peserta Anonim' : client.name,
              isAnonymous: Boolean(msg.isAnonymous),
              createdAt: new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
              upvoterIds: [clientId],
              status: 'open',
            };
            if (!sessionState.qaItems.some((q) => q.id === item.id)) {
              sessionState.qaItems.unshift(item);
              broadcastToChannel(channelKey, { type: 'qa-created', item }, undefined, ACTIVE_ROLES);
            }
            return;
          }

          if (msgType === 'qa-upvote' && typeof msg.qaId === 'string') {
            const item = sessionState.qaItems.find((q) => q.id === msg.qaId);
            if (!item) return;
            const idx = item.upvoterIds.indexOf(clientId);
            if (idx === -1) item.upvoterIds.push(clientId);
            else item.upvoterIds.splice(idx, 1);
            broadcastToChannel(channelKey, { type: 'qa-updated', item }, undefined, ACTIVE_ROLES);
            return;
          }

          if (msgType === 'qa-answer' && typeof msg.qaId === 'string') {
            if (!isServerAdminRole(client.role)) return;
            const item = sessionState.qaItems.find((q) => q.id === msg.qaId);
            if (!item) return;
            item.status = 'answered';
            item.answerText = typeof msg.answerText === 'string' ? msg.answerText.trim().slice(0, 600) : '';
            item.answeredBy = client.name;
            broadcastToChannel(channelKey, { type: 'qa-updated', item }, undefined, ACTIVE_ROLES);
            return;
          }

          if (msgType === 'qa-dismiss' && typeof msg.qaId === 'string') {
            if (!isServerModOrHost(client.role)) return;
            const item = sessionState.qaItems.find((q) => q.id === msg.qaId);
            if (!item) return;
            item.status = 'dismissed';
            broadcastToChannel(channelKey, { type: 'qa-updated', item }, undefined, ACTIVE_ROLES);
            return;
          }

          if (msgType === 'reaction' && typeof msg.emoji === 'string') {
            broadcastToChannel(
              channelKey,
              {
                type: 'reaction',
                id: `rx-${Date.now().toString(36)}`,
                emoji: msg.emoji.slice(0, 8),
                senderName: client.name,
              },
              undefined,
              ACTIVE_ROLES
            );
            return;
          }

          if (msgType === 'offer' || msgType === 'answer' || msgType === 'ice-candidate' || msgType === 'hangup') {
            const targetId = typeof msg.targetId === 'string' ? msg.targetId : undefined;
            if (targetId) {
              const target = members.get(targetId);
              if (target && target.ws.readyState === WebSocket.OPEN) {
                target.ws.send(JSON.stringify({ ...msg, fromId: clientId, fromName: client.name }));
              }
            } else {
              broadcastToChannel(
                channelKey,
                { ...msg, fromId: clientId, fromName: client.name },
                clientId,
                ACTIVE_ROLES
              );
            }
          }
        } catch {
          // Ignore malformed JSON frames
        }
      });

      ws.on('close', () => {
        members.delete(clientId);
        if (client.role !== 'obs_overlay' && client.role !== 'embed_viewer') {
          broadcastToChannel(
            channelKey,
            { type: client.role === 'waiting' ? 'waiting-left' : 'peer-left', clientId, name: client.name },
            undefined,
            ACTIVE_ROLES
          );
        }
        const remainingActive = Array.from(members.values()).filter(
          (m) => m.role !== 'waiting' && m.role !== 'obs_overlay' && m.role !== 'embed_viewer'
        );
        if (remainingActive.length === 0) {
          purgeLocalEphemeralFilesForRoom(channelId);
          channels.delete(channelKey);
          channelSessions.delete(channelKey);
        }
      });
    });
  });

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[VZ Talk, Room & Cast] Listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
