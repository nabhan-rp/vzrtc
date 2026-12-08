import type { ObsCapturePreset, ObsServiceScope, ObsWidgetType } from '../types/rtc';
import { isProductionVzHost, normalizeRoomCode } from './routing';

export interface ObsWidgetDescriptor {
  id: ObsWidgetType;
  title: string;
  shortTitle: string;
  description: string;
  recommendedWidth: number;
  recommendedHeight: number;
  services: ObsServiceScope[];
}

export const OBS_WIDGET_CATALOG: ReadonlyArray<ObsWidgetDescriptor> = [
  {
    id: 'stage',
    title: 'Panggung Bersih (Clean Feed)',
    shortTitle: 'Panggung',
    description:
      'Menampilkan peserta aktif VZ Room atau panggung pembicara VZ Cast Live tanpa bilah kontrol, navigasi, atau footer — siap tempel penuh di kanvas OBS.',
    recommendedWidth: 1920,
    recommendedHeight: 1080,
    services: ['room', 'cast'],
  },
  {
    id: 'chat',
    title: 'Overlay Obrolan & Reaksi Emoji',
    shortTitle: 'Chat & Reaksi',
    description:
      'Aliran pesan obrolan publik (Semua Orang) dan semburan 12 reaksi emoji dengan latar transparan. Pesan internal Admin & DM otomatis disembunyikan.',
    recommendedWidth: 420,
    recommendedHeight: 640,
    services: ['room', 'cast'],
  },
  {
    id: 'poll',
    title: 'Overlay Polling & Kuis Real-Time',
    shortTitle: 'Polling & Kuis',
    description:
      'Menampilkan kartu jajak pendapat dan kuis aktif dengan batang persentase suara langsung serta tanda jawaban benar.',
    recommendedWidth: 560,
    recommendedHeight: 360,
    services: ['room'],
  },
  {
    id: 'qa',
    title: 'Overlay Sorotan Pertanyaan Q&A',
    shortTitle: 'Sorotan Q&A',
    description:
      'Menampilkan pertanyaan Q&A yang disorot (Pin ke OBS) oleh Host/Collaborator atau pertanyaan teratas dengan dukungan suara terbanyak.',
    recommendedWidth: 640,
    recommendedHeight: 260,
    services: ['room'],
  },
  {
    id: 'waveform',
    title: 'Overlay Gelombang Suara (Waveform)',
    shortTitle: 'Waveform',
    description:
      'Visualizer spektrum audio dinamis beserta indikator pembicara yang sedang aktif berbicara — cocok untuk siaran podcast live & webinar.',
    recommendedWidth: 560,
    recommendedHeight: 160,
    services: ['room', 'cast'],
  },
];

const URL_SAFE_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

function randomUrlSafeString(length: number): string {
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

export function generateObsStreamKey(): string {
  return `obs_sk_${randomUrlSafeString(32)}`;
}

export function generateObsOverlayToken(): string {
  return `obs_ov_${randomUrlSafeString(24)}`;
}

export function maskObsSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 12) return '••••••••';
  const prefix = trimmed.slice(0, 7);
  const tail = trimmed.slice(-4);
  return `${prefix}••••••••••••${tail}`;
}

/**
 * Constant-time string comparison for WHIP Bearer Stream Keys & OBS Overlay Tokens.
 */
export function constantTimeTokenEqual(a: string, b: string): boolean {
  if (!a || !b) return false;
  const maxLen = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < a.length ? a.charCodeAt(i) : 0;
    const cb = i < b.length ? b.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

export function validateWhipBearerAuth(authHeader: string | null | undefined, expectedStreamKey: string): boolean {
  if (!authHeader || !expectedStreamKey) return false;
  const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  return constantTimeTokenEqual(match[1].trim(), expectedStreamKey.trim());
}

/**
 * Detects whether a browser MediaDeviceInfo label belongs to OBS Virtual Camera
 * or a virtual audio mixer/cable commonly paired with OBS Studio.
 */
export function isLikelyObsVirtualDevice(label: string): { isVirtual: boolean; vendorTag?: string } {
  const lower = (label || '').toLowerCase();
  if (!lower) return { isVirtual: false };
  if (lower.includes('obs virtual') || lower.includes('obs-camera') || lower.includes('obs camera')) {
    return { isVirtual: true, vendorTag: 'OBS Studio' };
  }
  if (lower.includes('vb-audio') || lower.includes('cable output') || lower.includes('cable input') || lower.includes('voicemeeter')) {
    return { isVirtual: true, vendorTag: 'VB-Audio / Mixer' };
  }
  if (lower.includes('blackhole') || lower.includes('loopback') || lower.includes('soundflower')) {
    return { isVirtual: true, vendorTag: 'Virtual Audio Bus' };
  }
  if (lower.includes('ndi webcam') || lower.includes('virtual cam') || lower.includes('virtual audio')) {
    return { isVirtual: true, vendorTag: 'Virtual Studio' };
  }
  return { isVirtual: false };
}

export interface StudioMediaConstraintOptions {
  kind: 'audio' | 'video';
  deviceId?: string | null;
  preset?: ObsCapturePreset;
  studioAudioMode?: boolean;
}

/**
 * Builds WebRTC getUserMedia constraints supporting:
 * - OBS Virtual Camera 1080p@60fps vs Standard 720p@30fps
 * - Uncompressed Studio Audio Mode (disables browser voice DSP so OBS music/mixer passes cleanly)
 */
export function buildStudioMediaConstraints(opts: StudioMediaConstraintOptions): MediaTrackConstraints {
  const cleanDevice = opts.deviceId && opts.deviceId !== 'default' ? opts.deviceId : undefined;

  if (opts.kind === 'video') {
    const isHd60 = opts.preset === '1080p60';
    return {
      ...(cleanDevice ? { deviceId: { exact: cleanDevice } } : {}),
      width: { ideal: isHd60 ? 1920 : 1280 },
      height: { ideal: isHd60 ? 1080 : 720 },
      frameRate: { ideal: isHd60 ? 60 : 30, max: 60 },
    };
  }

  if (opts.studioAudioMode) {
    return {
      ...(cleanDevice ? { deviceId: { exact: cleanDevice } } : {}),
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: { ideal: 2 },
      sampleRate: { ideal: 48000 },
    };
  }

  return {
    ...(cleanDevice ? { deviceId: { exact: cleanDevice } } : {}),
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
}

export function isValidObsWidget(raw: string | null | undefined): raw is ObsWidgetType {
  return raw === 'stage' || raw === 'chat' || raw === 'poll' || raw === 'qa' || raw === 'waveform';
}

export function buildObsBrowserSourceUrl(params: {
  origin: string;
  hostname: string;
  service: ObsServiceScope;
  slug: string;
  widget: ObsWidgetType;
  overlayToken: string;
  compact?: boolean;
}): string {
  const cleanSlug = normalizeRoomCode(params.slug);
  const qs = new URLSearchParams({
    obs: '1',
    service: params.service,
    slug: cleanSlug,
    widget: params.widget,
    token: params.overlayToken,
  });
  if (params.compact) {
    qs.set('compact', '1');
  }

  if (isProductionVzHost(params.hostname)) {
    const base =
      params.service === 'room'
        ? `https://room.vz.gay/r/${cleanSlug}`
        : `https://cast.vz.gay/live/${cleanSlug}`;
    return `${base}?${qs.toString()}`;
  }

  const basePath = params.service === 'room' ? `/room/${cleanSlug}` : `/cast/${cleanSlug}`;
  const cleanOrigin = params.origin.replace(/\/+$/, '');
  return `${cleanOrigin}${basePath}?${qs.toString()}`;
}

export interface ParsedObsOverlayParams {
  active: boolean;
  service: ObsServiceScope;
  slug: string;
  widget: ObsWidgetType;
  token: string;
  compact: boolean;
}

export function parseObsOverlayQuery(
  search: string,
  fallbackService?: ObsServiceScope,
  fallbackSlug?: string
): ParsedObsOverlayParams | null {
  const qs = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  if (qs.get('obs') !== '1') return null;

  const rawWidget = qs.get('widget');
  const widget: ObsWidgetType = isValidObsWidget(rawWidget) ? rawWidget : 'stage';
  const rawSvc = qs.get('service');
  const service: ObsServiceScope =
    rawSvc === 'cast' || rawSvc === 'room' ? rawSvc : fallbackService || 'room';
  const slug = normalizeRoomCode(qs.get('slug') || fallbackSlug || '');
  const token = (qs.get('token') || '').trim();
  if (!slug) return null;

  return {
    active: true,
    service,
    slug,
    widget,
    token,
    compact: qs.get('compact') === '1',
  };
}

/**
 * Validates OBS WebSocket v5 endpoint URLs.
 * Allows local loopback ws:// (127.0.0.1, localhost, [::1]) or encrypted wss://.
 * Blocks plaintext ws:// to remote hosts and dangerous schemes.
 */
export function validateLocalObsWebSocketUrl(rawUrl: string): {
  valid: boolean;
  normalizedUrl?: string;
  error?: string;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Masukkan alamat server OBS WebSocket (mis. ws://127.0.0.1:4455).' };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return { valid: false, error: 'Protokol OBS WebSocket wajib menggunakan ws:// (lokal) atau wss://.' };
    }
    const host = parsed.hostname.toLowerCase();
    const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
    if (parsed.protocol === 'ws:' && !isLoopback) {
      return {
        valid: false,
        error: 'Koneksi ws:// tanpa enkripsi hanya diizinkan ke perangkat lokal (127.0.0.1 / localhost). Gunakan wss:// untuk host jarak jauh.',
      };
    }
    return { valid: true, normalizedUrl: parsed.toString().replace(/\/$/, '') };
  } catch {
    return { valid: false, error: 'Format URL OBS WebSocket tidak valid.' };
  }
}

function bytesToBase64Universal(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Official OBS WebSocket v5 SHA-256 Challenge-Response Authentication:
 * 1. secret = base64(SHA-256(password + salt))
 * 2. auth   = base64(SHA-256(secret + challenge))
 */
export async function computeObsWebSocketAuthResponse(
  password: string,
  salt: string,
  challenge: string
): Promise<string> {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API tidak tersedia untuk autentikasi OBS WebSocket v5.');
  }
  const enc = new TextEncoder();
  const step1Input = enc.encode(`${password}${salt}`);
  const step1Hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', step1Input));
  const base64Secret = bytesToBase64Universal(step1Hash);

  const step2Input = enc.encode(`${base64Secret}${challenge}`);
  const step2Hash = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', step2Input));
  return bytesToBase64Universal(step2Hash);
}

/**
 * Builds a syntactically valid RFC 9725 WHIP SDP Answer corresponding to an incoming OBS Studio 30+ SDP Offer.
 * Mirrors offered m=audio / m=video sections and MIDs cleanly so OBS Studio accepts 201 Created.
 */
export function buildWhipSdpAnswer(offerSdp: string, sessionId: string): string {
  const lines = offerSdp.replace(/\r\n/g, '\n').split('\n');
  const hasAudio = lines.some((l) => l.startsWith('m=audio '));
  const hasVideo = lines.some((l) => l.startsWith('m=video '));
  const mids: string[] = [];
  for (const line of lines) {
    const m = line.match(/^a=mid:([^\s]+)/);
    if (m) mids.push(m[1]);
  }
  if (mids.length === 0) {
    if (hasVideo) mids.push('0');
    if (hasAudio) mids.push(hasVideo ? '1' : '0');
  }

  const ufrag = randomUrlSafeString(8);
  const pwd = randomUrlSafeString(24);
  const numericSid = String(Math.floor(Date.now() / 1000)) + String(sessionId.length);
  // Deterministic 32-byte colon-separated SHA-256 style placeholder fingerprint for SDP framing
  const fpBytes = Array.from({ length: 32 }, (_, idx) =>
    ((idx * 37 + sessionId.charCodeAt(idx % Math.max(1, sessionId.length))) % 256)
      .toString(16)
      .toUpperCase()
      .padStart(2, '0')
  ).join(':');

  const out: string[] = [
    'v=0',
    `o=vz-rtc-whip ${numericSid} 2 IN IP4 127.0.0.1`,
    `s=VZ RTC OBS WHIP Ingest (${sessionId})`,
    't=0 0',
    `a=group:BUNDLE ${mids.join(' ')}`,
    'a=msid-semantic: WMS vz-obs-whip',
  ];

  let midCursor = 0;
  if (hasVideo || (!hasAudio && !hasVideo)) {
    const mid = mids[midCursor++] ?? '0';
    out.push(
      'm=video 9 UDP/TLS/RTP/SAVPF 96',
      'c=IN IP4 0.0.0.0',
      'a=rtcp:9 IN IP4 0.0.0.0',
      `a=ice-ufrag:${ufrag}`,
      `a=ice-pwd:${pwd}`,
      'a=ice-options:trickle',
      `a=fingerprint:sha-256 ${fpBytes}`,
      'a=setup:active',
      `a=mid:${mid}`,
      'a=recvonly',
      'a=rtcp-mux',
      'a=rtpmap:96 H264/90000'
    );
  }
  if (hasAudio) {
    const mid = mids[midCursor++] ?? '1';
    out.push(
      'm=audio 9 UDP/TLS/RTP/SAVPF 111',
      'c=IN IP4 0.0.0.0',
      'a=rtcp:9 IN IP4 0.0.0.0',
      `a=ice-ufrag:${ufrag}`,
      `a=ice-pwd:${pwd}`,
      'a=ice-options:trickle',
      `a=fingerprint:sha-256 ${fpBytes}`,
      'a=setup:active',
      `a=mid:${mid}`,
      'a=recvonly',
      'a=rtcp-mux',
      'a=rtpmap:111 opus/48000/2'
    );
  }

  return `${out.join('\r\n')}\r\n`;
}
