import test from 'node:test';
import assert from 'node:assert/strict';
import {
  VZ_ACCOUNTS_DEFAULT_CLIENT_ID,
  VZ_ACCOUNTS_DEFAULT_ISSUER,
  buildIdentityCandidates,
  buildRtcInternalUserSummaryPayload,
  buildVzAuthorizeUrl,
  constantTimeEqualString,
  decodeJwtPayloadUnsafe,
  derivePkceChallengeS256,
  generatePkceVerifier,
  matchesAllowlistIdentity,
  matchesUserIdentity,
} from './vzAccountsAuth';

test('PKCE S256 verifier and challenge follow RFC 7636 test vector', async () => {
  // RFC 7636 Appendix B test vector
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const expectedChallenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
  const actualChallenge = await derivePkceChallengeS256(verifier);
  assert.equal(actualChallenge, expectedChallenge);

  const generated = generatePkceVerifier();
  assert.ok(generated.length >= 43 && generated.length <= 128);
  assert.match(generated, /^[A-Za-z0-9_-]+$/);
});

test('buildVzAuthorizeUrl builds valid OIDC S256 authorize URL for accounts.vz.gay', () => {
  const url = buildVzAuthorizeUrl({
    redirectUri: 'https://rtc.vz.gay/auth/callback',
    state: 'state-123',
    nonce: 'nonce-456',
    codeChallenge: 'challenge-789',
    mode: 'signup',
  });
  const parsed = new URL(url);
  assert.equal(parsed.origin, VZ_ACCOUNTS_DEFAULT_ISSUER);
  assert.equal(parsed.pathname, '/oauth/authorize');
  assert.equal(parsed.searchParams.get('response_type'), 'code');
  assert.equal(parsed.searchParams.get('client_id'), VZ_ACCOUNTS_DEFAULT_CLIENT_ID);
  assert.equal(parsed.searchParams.get('redirect_uri'), 'https://rtc.vz.gay/auth/callback');
  assert.equal(parsed.searchParams.get('code_challenge'), 'challenge-789');
  assert.equal(parsed.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(parsed.searchParams.get('state'), 'state-123');
  assert.equal(parsed.searchParams.get('nonce'), 'nonce-456');
  assert.equal(parsed.searchParams.get('screen_hint'), 'signup');
  assert.equal(parsed.searchParams.get('mode'), 'register');
});

test('constantTimeEqualString compares secrets strictly without false positives', () => {
  assert.equal(constantTimeEqualString('super-secret-value-1', 'super-secret-value-1'), true);
  assert.equal(constantTimeEqualString('super-secret-value-1', 'super-secret-value-2'), false);
  assert.equal(constantTimeEqualString('short', 'short-longer'), false);
  assert.equal(constantTimeEqualString('', ''), false);
  assert.equal(constantTimeEqualString(null, 'abc'), false);
  assert.equal(constantTimeEqualString('abc', undefined), false);
});

test('buildIdentityCandidates and matchesUserIdentity support vzSub, legacyAuth0Sub, email, and vzMail fallback', () => {
  const identity = {
    vzSub: 'vz_user_9001',
    legacyAuth0Sub: 'auth0|legacy-42',
    email: 'Creator@Example.com',
    vzMail: 'creator@vz.gay',
  };

  const candidates = buildIdentityCandidates(identity);
  assert.deepEqual(candidates.subs, ['vz_user_9001', 'auth0|legacy-42']);
  assert.deepEqual(candidates.emails, ['creator@example.com', 'creator@vz.gay']);

  // Direct new Akun VZ sub match
  assert.equal(matchesUserIdentity({ ownerSub: 'vz_user_9001' }, identity), true);
  // Legacy Auth0 sub match (pre-migration room/contact/channel)
  assert.equal(matchesUserIdentity({ owner_sub: 'auth0|legacy-42' }, identity), true);
  // Primary email fallback match (case-insensitive)
  assert.equal(matchesUserIdentity({ ownerEmail: 'creator@example.com' }, identity), true);
  // VZ Mail fallback match
  assert.equal(matchesUserIdentity({ owner_email: 'CREATOR@VZ.GAY' }, identity), true);
  // Unrelated user does not match
  assert.equal(matchesUserIdentity({ ownerSub: 'vz_other', ownerEmail: 'other@example.com' }, identity), false);

  // Allowlist matches either primary email or vzMail
  assert.equal(matchesAllowlistIdentity(['team@vz.gay', 'creator@vz.gay'], identity), true);
  assert.equal(matchesAllowlistIdentity(['creator@example.com'], identity), true);
  assert.equal(matchesAllowlistIdentity(['stranger@vz.gay'], identity), false);
});

test('decodeJwtPayloadUnsafe parses valid JWT payloads and rejects malformed tokens', () => {
  const header = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'vz_1', email: 'a@vz.gay' })).toString('base64url');
  const parsed = decodeJwtPayloadUnsafe(`${header}.${payload}.sig`);
  assert.equal(parsed?.sub, 'vz_1');
  assert.equal(parsed?.email, 'a@vz.gay');
  assert.equal(decodeJwtPayloadUnsafe('not-a-jwt'), null);
});

test('buildRtcInternalUserSummaryPayload returns dual-compatible summary for active and empty users', () => {
  const empty = buildRtcInternalUserSummaryPayload({
    linksCount: 0,
    talkIdsCount: 0,
    roomLinksCount: 0,
    castChannelsCount: 0,
    castEpisodesCount: 0,
    castLiveSpacesCount: 0,
    recordingsCount: 0,
  });
  assert.equal(empty.ok, true);
  assert.equal(empty.serviceId, 'vzrtc');
  assert.equal(empty.status, 'active');
  assert.equal(empty.connected, true);
  assert.equal(empty.hasActivity, false);
  assert.equal(empty.itemCount, 0);
  assert.equal(empty.lastActivityAt, null);
  assert.ok(empty.highlights.length >= 1);

  const active = buildRtcInternalUserSummaryPayload({
    linksCount: 3,
    talkIdsCount: 1,
    roomLinksCount: 2,
    castChannelsCount: 2,
    castEpisodesCount: 5,
    castLiveSpacesCount: 1,
    recordingsCount: 2,
    recentLinkTitle: 'Standup Mingguan',
    recentTalkId: 'VZ-8812',
    recentChannelName: 'Podcast VZ',
    lastActivityAt: 1760000000000,
    requestedServiceId: 'vzrtc',
  });
  assert.equal(active.ok, true);
  assert.equal(active.hasActivity, true);
  assert.equal(active.itemCount, 14);
  assert.equal(active.lastActivityAt, new Date(1760000000000).toISOString());
  assert.ok(active.headline.includes('3 tautan ruang'));
  assert.ok(active.summaryEn.includes('3 room links'));
  assert.equal(active.highlights.length, 4);
  assert.ok(active.highlights.every((h) => h.label && h.labelId && h.labelEn && h.value));
});
