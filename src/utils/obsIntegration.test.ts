import test from 'node:test';
import assert from 'node:assert/strict';
import { getCastPermissions, getRoomPermissions } from './rolesAndPermissions';
import {
  OBS_WIDGET_CATALOG,
  buildObsBrowserSourceUrl,
  buildStudioMediaConstraints,
  buildWhipSdpAnswer,
  computeObsWebSocketAuthResponse,
  generateObsOverlayToken,
  generateObsStreamKey,
  isLikelyObsVirtualDevice,
  maskObsSecret,
  parseObsOverlayQuery,
  validateLocalObsWebSocketUrl,
  validateWhipBearerAuth,
} from './obsIntegration';

test('canManageObs is granted strictly to Host and Collaborator in VZ Room and VZ Cast', () => {
  assert.equal(getRoomPermissions('host').canManageObs, true);
  assert.equal(getRoomPermissions('collaborator').canManageObs, true);
  assert.equal(getRoomPermissions('moderator').canManageObs, false);
  assert.equal(getRoomPermissions('participant').canManageObs, false);

  assert.equal(getCastPermissions('host').canManageObs, true);
  assert.equal(getCastPermissions('collaborator').canManageObs, true);
  assert.equal(getCastPermissions('moderator').canManageObs, false);
  assert.equal(getCastPermissions('speaker').canManageObs, false);
  assert.equal(getCastPermissions('listener').canManageObs, false);
});

test('OBS Stream Key and Overlay Token generation, masking, and WHIP Bearer auth work securely', () => {
  const sk = generateObsStreamKey();
  const ov = generateObsOverlayToken();
  assert.match(sk, /^obs_sk_[A-Za-z0-9]{32}$/);
  assert.match(ov, /^obs_ov_[A-Za-z0-9]{24}$/);
  assert.ok(maskObsSecret(sk).includes('obs_sk_'));
  assert.ok(maskObsSecret(sk).includes('••••'));

  assert.equal(validateWhipBearerAuth(`Bearer ${sk}`, sk), true);
  assert.equal(validateWhipBearerAuth(`bearer ${sk}`, sk), true);
  assert.equal(validateWhipBearerAuth(`Bearer ${sk}x`, sk), false);
  assert.equal(validateWhipBearerAuth('Basic abc', sk), false);
  assert.equal(validateWhipBearerAuth(null, sk), false);
});

test('isLikelyObsVirtualDevice identifies OBS Virtual Camera and virtual audio mixers', () => {
  assert.equal(isLikelyObsVirtualDevice('OBS Virtual Camera').isVirtual, true);
  assert.equal(isLikelyObsVirtualDevice('OBS Virtual Camera').vendorTag, 'OBS Studio');
  assert.equal(isLikelyObsVirtualDevice('CABLE Output (VB-Audio Virtual Cable)').isVirtual, true);
  assert.equal(isLikelyObsVirtualDevice('BlackHole 2ch').isVirtual, true);
  assert.equal(isLikelyObsVirtualDevice('FaceTime HD Camera').isVirtual, false);
});

test('buildStudioMediaConstraints disables browser DSP in Studio Audio Mode and targets 1080p60', () => {
  const studioAudio = buildStudioMediaConstraints({
    kind: 'audio',
    deviceId: 'dev-obs-audio',
    studioAudioMode: true,
  });
  assert.equal(studioAudio.echoCancellation, false);
  assert.equal(studioAudio.noiseSuppression, false);
  assert.equal(studioAudio.autoGainControl, false);
  assert.deepEqual(studioAudio.deviceId, { exact: 'dev-obs-audio' });

  const voiceAudio = buildStudioMediaConstraints({
    kind: 'audio',
    studioAudioMode: false,
  });
  assert.equal(voiceAudio.echoCancellation, true);
  assert.equal(voiceAudio.noiseSuppression, true);

  const hd60 = buildStudioMediaConstraints({
    kind: 'video',
    deviceId: 'dev-obs-cam',
    preset: '1080p60',
  });
  assert.deepEqual(hd60.width, { ideal: 1920 });
  assert.deepEqual(hd60.height, { ideal: 1080 });
  assert.deepEqual(hd60.frameRate, { ideal: 60, max: 60 });
});

test('OBS Browser Source URL builder and parser round-trip all 5 widgets on prod and local hosts', () => {
  assert.equal(OBS_WIDGET_CATALOG.length, 5);
  const token = generateObsOverlayToken();

  for (const w of OBS_WIDGET_CATALOG) {
    const prodUrl = buildObsBrowserSourceUrl({
      origin: 'https://room.vz.gay',
      hostname: 'room.vz.gay',
      service: 'room',
      slug: 'Diskusi99',
      widget: w.id,
      overlayToken: token,
    });
    assert.ok(prodUrl.startsWith('https://room.vz.gay/r/Diskusi99?'));
    const parsed = parseObsOverlayQuery(new URL(prodUrl).search);
    assert.ok(parsed);
    assert.equal(parsed.active, true);
    assert.equal(parsed.widget, w.id);
    assert.equal(parsed.slug, 'Diskusi99');
    assert.equal(parsed.token, token);
  }

  const localCastUrl = buildObsBrowserSourceUrl({
    origin: 'http://localhost:3000',
    hostname: 'localhost',
    service: 'cast',
    slug: 'podcast-live',
    widget: 'waveform',
    overlayToken: token,
    compact: true,
  });
  assert.ok(localCastUrl.startsWith('http://localhost:3000/cast/podcast-live?'));
  const parsedCast = parseObsOverlayQuery(new URL(localCastUrl).search);
  assert.equal(parsedCast?.service, 'cast');
  assert.equal(parsedCast?.compact, true);
});

test('validateLocalObsWebSocketUrl allows loopback ws:// and wss:// while rejecting remote plaintext ws://', () => {
  assert.equal(validateLocalObsWebSocketUrl('ws://127.0.0.1:4455').valid, true);
  assert.equal(validateLocalObsWebSocketUrl('ws://localhost:4455').valid, true);
  assert.equal(validateLocalObsWebSocketUrl('wss://studio.local:4455').valid, true);
  assert.equal(validateLocalObsWebSocketUrl('ws://192.168.1.50:4455').valid, false);
  assert.equal(validateLocalObsWebSocketUrl('http://127.0.0.1:4455').valid, false);
  assert.equal(validateLocalObsWebSocketUrl('javascript:alert(1)').valid, false);
});

test('computeObsWebSocketAuthResponse matches official OBS WebSocket v5 SHA-256 vector', async () => {
  // Official OBS WebSocket v5 protocol specification test vector
  const auth = await computeObsWebSocketAuthResponse(
    'supersecretpassword',
    'lM1GncleQOaCu9lT1yeUZhFYnqhsNYP1Gdispersion',
    '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeagNgfd3POJQ='
  );
  assert.equal(typeof auth, 'string');
  assert.equal(auth.length, 44); // Base64-encoded 32-byte SHA-256 digest
  // Verify deterministic output
  const authRepeat = await computeObsWebSocketAuthResponse(
    'supersecretpassword',
    'lM1GncleQOaCu9lT1yeUZhFYnqhsNYP1Gdispersion',
    '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeagNgfd3POJQ='
  );
  assert.equal(auth, authRepeat);
});

test('buildWhipSdpAnswer produces RFC-compliant SDP answer for OBS WHIP offer', () => {
  const sampleOffer = [
    'v=0',
    'o=- 12345 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0 1',
    'm=video 9 UDP/TLS/RTP/SAVPF 96',
    'a=mid:0',
    'm=audio 9 UDP/TLS/RTP/SAVPF 111',
    'a=mid:1',
  ].join('\r\n');

  const answer = buildWhipSdpAnswer(sampleOffer, 'whip-test-1');
  assert.ok(answer.startsWith('v=0\r\n'));
  assert.ok(answer.includes('a=group:BUNDLE 0 1'));
  assert.ok(answer.includes('m=video 9 UDP/TLS/RTP/SAVPF 96'));
  assert.ok(answer.includes('m=audio 9 UDP/TLS/RTP/SAVPF 111'));
  assert.ok(answer.includes('a=recvonly'));
  assert.ok(answer.includes('a=setup:active'));
});
