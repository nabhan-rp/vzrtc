import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_MEDIA_UPLOAD_BYTES,
  ROOM_RECORDING_RETENTION_DAYS,
  buildRecordingFilename,
  canExposeInPublicSsrMeta,
  computeRoomRecordingExpiry,
  evaluateDirectCastAccess,
  evaluateSharedRecordingAccess,
  filterSynchronizedPublicCastItems,
  formatRemainingRetention,
  isRecordingExpired,
  validateMediaUploadMeta,
  type CompanionCastLinkState,
} from './recordingAndCastPolicy';

test('filterSynchronizedPublicCastItems hides items when companion cast_links flips public -> private/unlisted/inactive/revoked', () => {
  const items = [
    { slug: 'ep-public', visibility: 'public' as const },
    { slug: 'ep-flipped-private', visibility: 'public' as const },
    { slug: 'ep-flipped-unlisted', visibility: 'public' as const },
    { slug: 'ep-deactivated', visibility: 'public' as const },
    { slug: 'ep-revoked', visibility: 'public' as const },
    { slug: 'ep-own-private', visibility: 'private' as const },
  ];

  const links = new Map<string, CompanionCastLinkState>([
    ['ep-public', { visibility: 'public', isActive: true, isRevoked: false }],
    ['ep-flipped-private', { visibility: 'private', isActive: true, isRevoked: false }],
    ['ep-flipped-unlisted', { visibility: 'unlisted', isActive: true, isRevoked: false }],
    ['ep-deactivated', { visibility: 'public', isActive: false, isRevoked: false }],
    ['ep-revoked', { visibility: 'public', isActive: true, isRevoked: true }],
  ]);

  const result = filterSynchronizedPublicCastItems(items, links);
  assert.deepEqual(
    result.map((r) => r.slug),
    ['ep-public']
  );
});

test('evaluateDirectCastAccess blocks unauthorized visitors from private/PIN/revoked/disabled Cast episodes', () => {
  const privateItem = { visibility: 'private' as const, ownerSub: 'auth0|owner-1' };
  const pinLink: CompanionCastLinkState = {
    visibility: 'private',
    isActive: true,
    isRevoked: false,
    ownerSub: 'auth0|owner-1',
    hasPin: true,
  };

  // Anonymous visitor without grant -> blocked with 403 requires_gate
  const anonDecision = evaluateDirectCastAccess(privateItem, pinLink, null);
  assert.equal(anonDecision.allowed, false);
  assert.equal(anonDecision.httpStatus, 403);
  assert.equal(anonDecision.status, 'requires_gate');

  // Authenticated non-owner without grant -> still blocked by PIN gate
  const otherUserDecision = evaluateDirectCastAccess(privateItem, pinLink, {
    sub: 'auth0|other-2',
    email: 'other@vz.gay',
  });
  assert.equal(otherUserDecision.allowed, false);
  assert.equal(otherUserDecision.httpStatus, 403);

  // Valid signed gate grant (after PIN verification) -> allowed
  const grantedDecision = evaluateDirectCastAccess(privateItem, pinLink, null, {
    hasValidGateGrant: true,
  });
  assert.equal(grantedDecision.allowed, true);
  assert.equal(grantedDecision.httpStatus, 200);

  // Verified Auth0 owner -> allowed
  const ownerDecision = evaluateDirectCastAccess(privateItem, pinLink, {
    sub: 'auth0|owner-1',
    email: 'owner@vz.gay',
  });
  assert.equal(ownerDecision.allowed, true);
  assert.equal(ownerDecision.isOwner, true);

  // Revoked tombstone -> neutral 404 even with grant
  const revokedDecision = evaluateDirectCastAccess(
    privateItem,
    { ...pinLink, isRevoked: true },
    { sub: 'auth0|owner-1' },
    { hasValidGateGrant: true }
  );
  assert.equal(revokedDecision.allowed, false);
  assert.equal(revokedDecision.httpStatus, 404);
  assert.equal(revokedDecision.status, 'not_found');

  // Disabled link -> 403 for visitor, 200 for owner
  const disabledVisitor = evaluateDirectCastAccess(privateItem, { ...pinLink, isActive: false }, null);
  assert.equal(disabledVisitor.allowed, false);
  assert.equal(disabledVisitor.httpStatus, 403);
  assert.equal(disabledVisitor.status, 'disabled');
});

test('canExposeInPublicSsrMeta prevents title/OG metadata leaks on private, unlisted, inactive, or revoked links', () => {
  assert.equal(canExposeInPublicSsrMeta('public', { visibility: 'public', isActive: true, isRevoked: false }), true);
  assert.equal(canExposeInPublicSsrMeta('private', { visibility: 'private', isActive: true }), false);
  assert.equal(canExposeInPublicSsrMeta('unlisted', { visibility: 'unlisted', isActive: true }), false);
  assert.equal(canExposeInPublicSsrMeta('public', { visibility: 'private', isActive: true }), false);
  assert.equal(canExposeInPublicSsrMeta('public', { visibility: 'public', isActive: false }), false);
  assert.equal(canExposeInPublicSsrMeta('public', { visibility: 'public', isActive: true, isRevoked: true }), false);
});

test('7-day temporary Room recording expiry & countdown helpers enforce exact 7-day retention', () => {
  assert.equal(ROOM_RECORDING_RETENTION_DAYS, 7);
  const created = '2026-06-01T00:00:00.000Z';
  const expires = computeRoomRecordingExpiry(created);
  assert.equal(expires, '2026-06-08T00:00:00.000Z');

  // 1 ms before expiry -> still valid
  const justBefore = Date.parse(expires) - 1;
  assert.equal(isRecordingExpired(expires, justBefore), false);

  // Exact expiry -> expired
  assert.equal(isRecordingExpired(expires, Date.parse(expires)), true);

  // Countdown label formatting
  const twoDaysLeft = Date.parse(expires) - (2 * 24 + 5) * 60 * 60 * 1000;
  assert.equal(formatRemainingRetention(expires, twoDaysLeft), 'Sisa 2 hari 5 jam');
  assert.equal(formatRemainingRetention(expires, Date.parse(expires) + 1000), 'Kedaluwarsa');
});

test('validateMediaUploadMeta accepts valid audio/video MIME types and rejects empty, oversized, or disallowed files', () => {
  const mp3Ok = validateMediaUploadMeta('cast_audio', 'audio/mpeg', 4_500_000);
  assert.equal(mp3Ok.valid, true);
  assert.equal(mp3Ok.castFormat, 'MP3');
  assert.equal(mp3Ok.extension, 'mp3');

  const opusOk = validateMediaUploadMeta('cast_audio', 'audio/webm;codecs=opus', 1_200_000);
  assert.equal(opusOk.valid, true);
  assert.equal(opusOk.castFormat, 'OPUS');

  const roomRecOk = validateMediaUploadMeta('room_recording', 'video/webm;codecs=vp8,opus', 15_000_000);
  assert.equal(roomRecOk.valid, true);
  assert.equal(roomRecOk.extension, 'webm');

  assert.equal(validateMediaUploadMeta('cast_audio', 'audio/mpeg', 0).valid, false);
  assert.equal(validateMediaUploadMeta('cast_audio', 'audio/mpeg', MAX_MEDIA_UPLOAD_BYTES + 1).valid, false);
  assert.equal(validateMediaUploadMeta('cast_audio', 'application/javascript', 500).valid, false);
  assert.equal(validateMediaUploadMeta('room_recording', 'text/html', 500).valid, false);
});

test('evaluateSharedRecordingAccess enforces private 404, unlisted PIN gate, noindex/nofollow, and automatic 404 after 7 days', () => {
  const created = '2026-06-01T00:00:00.000Z';
  const expiresAt = computeRoomRecordingExpiry(created);
  const validNow = Date.parse('2026-06-04T00:00:00.000Z');
  const expiredNow = Date.parse('2026-06-08T00:00:01.000Z');

  // 1. Private recording -> 404 for anonymous/other users, 200 for owner
  const privateRec = {
    ownerSub: 'auth0|owner-1',
    visibility: 'private' as const,
    hasPin: false,
    expiresAt,
  };
  const anonOnPrivate = evaluateSharedRecordingAccess(privateRec, null, { nowMs: validNow });
  assert.equal(anonOnPrivate.httpStatus, 404);
  assert.equal(anonOnPrivate.status, 'not_found');
  assert.equal(anonOnPrivate.robotsHeader, 'noindex, nofollow');

  const ownerOnPrivate = evaluateSharedRecordingAccess(privateRec, 'auth0|owner-1', { nowMs: validNow });
  assert.equal(ownerOnPrivate.httpStatus, 200);
  assert.equal(ownerOnPrivate.allowed, true);
  assert.equal(ownerOnPrivate.isOwner, true);

  // 2. Shared (unlisted) recording without PIN -> 200 for anyone within 7 days, always noindex, nofollow
  const sharedNoPin = {
    ownerSub: 'auth0|owner-1',
    visibility: 'unlisted' as const,
    hasPin: false,
    expiresAt,
  };
  const visitorNoPin = evaluateSharedRecordingAccess(sharedNoPin, null, { nowMs: validNow });
  assert.equal(visitorNoPin.httpStatus, 200);
  assert.equal(visitorNoPin.allowed, true);
  assert.equal(visitorNoPin.robotsHeader, 'noindex, nofollow');

  // 3. Shared (unlisted) recording with PIN -> 403 requires_pin until grant verified
  const sharedWithPin = {
    ownerSub: 'auth0|owner-1',
    visibility: 'unlisted' as const,
    hasPin: true,
    expiresAt,
  };
  const visitorNeedPin = evaluateSharedRecordingAccess(sharedWithPin, null, { nowMs: validNow });
  assert.equal(visitorNeedPin.httpStatus, 403);
  assert.equal(visitorNeedPin.status, 'requires_pin');

  const visitorUnlockedPin = evaluateSharedRecordingAccess(sharedWithPin, null, {
    nowMs: validNow,
    hasValidPinGrant: true,
  });
  assert.equal(visitorUnlockedPin.httpStatus, 200);
  assert.equal(visitorUnlockedPin.allowed, true);

  // 4. After 7 days -> ALWAYS 404 File Not Found even for owner or unlocked grant
  const expiredDecision = evaluateSharedRecordingAccess(sharedWithPin, 'auth0|owner-1', {
    nowMs: expiredNow,
    hasValidPinGrant: true,
  });
  assert.equal(expiredDecision.httpStatus, 404);
  assert.equal(expiredDecision.status, 'not_found');
  assert.equal(expiredDecision.isExpired, true);

  assert.equal(
    buildRecordingFilename('Rapat Tim Produk', 'video/webm;codecs=vp8,opus', 'screen_video'),
    'rapat-tim-produk-rekaman-layar.webm'
  );
  assert.equal(
    buildRecordingFilename('diskusi-cast', 'audio/mp4', 'audio_only'),
    'diskusi-cast-rekaman-audio.mp4'
  );
});

