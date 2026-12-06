/**
 * Zoom-Style End-to-End Encryption (E2EE) Engine using standard Web Crypto API:
 * - ECDH P-256 ephemeral session key exchange
 * - HKDF-SHA256 -> AES-256-GCM key derivation
 * - Deterministic 40-digit Zoom-style Security Code (8 blocks x 5 digits) + 4 SAS verification emojis
 * - Authenticated AES-256-GCM encryption with random 96-bit IV per message / attachment
 * - Feature detection for WebRTC Encoded Transform / Insertable Streams media-frame E2EE
 */

const SAS_SYMBOLS = [
  '🛡️',
  '🔑',
  '🧭',
  '💎',
  '🌿',
  '⚓',
  '🦉',
  '🏔️',
  '☀️',
  '🌙',
  '⭐',
  '🔔',
  '🎯',
  '🧩',
  '🛰️',
  '🔒',
] as const;

export interface E2eeSecurityFingerprint {
  digitsBlocks: string[]; // 8 blocks of 5 digits (40 digits total, Zoom style)
  formattedCode: string;
  sasSymbols: string[]; // 4 symbols for fast visual/spoken comparison
}

function getSubtle(): SubtleCrypto {
  if (typeof globalThis.crypto === 'undefined' || !globalThis.crypto.subtle) {
    throw new Error('Web Crypto API tidak tersedia di lingkungan ini.');
  }
  return globalThis.crypto.subtle;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function toStrictUint8(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(new ArrayBuffer(bytes.byteLength));
  copy.set(bytes);
  return copy;
}

export function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    const out = new Uint8Array(new ArrayBuffer(buf.length));
    out.set(buf);
    return out;
  }
  const binary = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function generateEcdhSessionKeyPair(): Promise<{
  keyPair: CryptoKeyPair;
  publicJwk: JsonWebKey;
}> {
  const subtle = getSubtle();
  const keyPair = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const publicJwk = await subtle.exportKey('jwk', keyPair.publicKey);
  return { keyPair, publicJwk };
}

export async function deriveSharedAesGcmKey(
  localPrivateKey: CryptoKey,
  remotePublicJwk: JsonWebKey,
  sessionContext: string
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const remotePub = await subtle.importKey(
    'jwk',
    remotePublicJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  );
  const sharedBits = await subtle.deriveBits(
    { name: 'ECDH', public: remotePub },
    localPrivateKey,
    256
  );
  const hkdfKey = await subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey']);
  const enc = new TextEncoder();
  return subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode(`vz-rtc-e2ee-v1:${sessionContext}`),
      info: enc.encode('aes-256-gcm-session-key'),
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
}

export async function generateRoomAesGcmKey(): Promise<{
  key: CryptoKey;
  rawBase64: string;
}> {
  const subtle = getSubtle();
  const key = await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
  const raw = new Uint8Array(await subtle.exportKey('raw', key));
  return { key, rawBase64: bytesToBase64(raw) };
}

export async function importRoomAesGcmKey(rawBase64: string): Promise<CryptoKey> {
  const subtle = getSubtle();
  const raw = base64ToBytes(rawBase64);
  return subtle.importKey('raw', raw, { name: 'AES-GCM', length: 256 }, true, [
    'encrypt',
    'decrypt',
  ]);
}

function canonicalJwkKeyString(jwk: JsonWebKey): string {
  return `${jwk.kty || ''}:${jwk.crv || ''}:${jwk.x || ''}:${jwk.y || ''}`;
}

async function digestToFingerprint(material: Uint8Array): Promise<E2eeSecurityFingerprint> {
  const subtle = getSubtle();
  const h1 = new Uint8Array(await subtle.digest('SHA-256', toStrictUint8(material)));
  const combined = new Uint8Array(new ArrayBuffer(h1.length + 4));
  combined.set(h1, 0);
  combined.set([0x56, 0x5a, 0x45, 0x32], h1.length); // "VZE2"
  const h2 = new Uint8Array(await subtle.digest('SHA-256', combined));

  // Build 8 blocks of 5 digits (40 digits total)
  const blocks: string[] = [];
  const pool = new Uint8Array(h1.length + h2.length);
  pool.set(h1, 0);
  pool.set(h2, h1.length);

  for (let b = 0; b < 8; b++) {
    const offset = b * 4;
    const val =
      ((pool[offset] << 24) |
        (pool[offset + 1] << 16) |
        (pool[offset + 2] << 8) |
        pool[offset + 3]) >>>
      0;
    blocks.push(String(val % 100000).padStart(5, '0'));
  }

  const sasSymbols = [
    SAS_SYMBOLS[h2[0] & 15],
    SAS_SYMBOLS[h2[1] & 15],
    SAS_SYMBOLS[h2[2] & 15],
    SAS_SYMBOLS[h2[3] & 15],
  ];

  return {
    digitsBlocks: blocks,
    formattedCode: blocks.join(' '),
    sasSymbols,
  };
}

/**
 * Computes a symmetric Zoom-style 40-digit Security Code + 4 SAS emojis from both peers' ECDH public keys.
 * Order-independent: caller and callee always compute the identical fingerprint.
 */
export async function computePeerSecurityFingerprint(
  localPubJwk: JsonWebKey,
  remotePubJwk: JsonWebKey,
  sessionContext: string
): Promise<E2eeSecurityFingerprint> {
  const pair = [canonicalJwkKeyString(localPubJwk), canonicalJwkKeyString(remotePubJwk)].sort();
  const enc = new TextEncoder();
  return digestToFingerprint(enc.encode(`vz-talk-e2ee|${sessionContext}|${pair[0]}|${pair[1]}`));
}

/**
 * Computes a deterministic 40-digit Security Code for an E2EE-enabled VZ Room session key.
 */
export async function computeRoomSecurityFingerprint(
  roomKeyRawBase64: string,
  roomSlug: string
): Promise<E2eeSecurityFingerprint> {
  const enc = new TextEncoder();
  return digestToFingerprint(enc.encode(`vz-room-e2ee|${roomSlug}|${roomKeyRawBase64}`));
}

export async function encryptTextAesGcm(
  key: CryptoKey,
  plaintext: string
): Promise<{ ciphertextBase64: string; ivBase64: string }> {
  const subtle = getSubtle();
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(iv);
  const data = toStrictUint8(new TextEncoder().encode(plaintext));
  const encrypted = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  return {
    ciphertextBase64: bytesToBase64(encrypted),
    ivBase64: bytesToBase64(iv),
  };
}

export async function decryptTextAesGcm(
  key: CryptoKey,
  ciphertextBase64: string,
  ivBase64: string
): Promise<string> {
  const subtle = getSubtle();
  const iv = base64ToBytes(ivBase64);
  const cipher = base64ToBytes(ciphertextBase64);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new TextDecoder().decode(plain);
}

export async function encryptBytesAesGcm(
  key: CryptoKey,
  bytes: Uint8Array
): Promise<{ ciphertext: Uint8Array<ArrayBuffer>; ivBase64: string }> {
  const subtle = getSubtle();
  const iv = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(iv);
  const encryptedBuf = await subtle.encrypt({ name: 'AES-GCM', iv }, key, toStrictUint8(bytes));
  return { ciphertext: new Uint8Array(encryptedBuf), ivBase64: bytesToBase64(iv) };
}

export async function decryptBytesAesGcm(
  key: CryptoKey,
  ciphertext: Uint8Array,
  ivBase64: string
): Promise<Uint8Array<ArrayBuffer>> {
  const subtle = getSubtle();
  const iv = base64ToBytes(ivBase64);
  const decryptedBuf = await subtle.decrypt(
    { name: 'AES-GCM', iv },
    key,
    toStrictUint8(ciphertext)
  );
  return new Uint8Array(decryptedBuf);
}

export function detectWebRtcEncodedTransformSupport(): {
  supported: boolean;
  label: string;
} {
  if (typeof window === 'undefined') {
    return { supported: false, label: 'DTLS-SRTP + AES-256-GCM' };
  }
  const hasScriptTransform = 'RTCRtpScriptTransform' in window;
  const senderProto =
    typeof RTCRtpSender !== 'undefined' ? (RTCRtpSender.prototype as unknown as Record<string, unknown>) : null;
  const hasInsertable = Boolean(senderProto && typeof senderProto.createEncodedStreams === 'function');
  if (hasScriptTransform || hasInsertable) {
    return {
      supported: true,
      label: 'DTLS-SRTP + E2EE Frame & Pesan (AES-256-GCM)',
    };
  }
  return {
    supported: false,
    label: 'DTLS-SRTP + E2EE Pesan, Berkas & Sinyal (AES-256-GCM)',
  };
}
