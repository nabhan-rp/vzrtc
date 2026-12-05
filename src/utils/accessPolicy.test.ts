import test from 'node:test';
import assert from 'node:assert/strict';
import {
  doesLinkRequireAuth,
  evaluateLinkAccess,
  filterPublicDirectoryItems,
  parseAllowlistEmails,
} from './accessPolicy';

test('VZ Talk always requires Auth0 SSO login for both caller and callee (Duo model)', () => {
  const talkUnlisted = {
    service: 'talk' as const,
    visibility: 'unlisted' as const,
    accessMode: 'open' as const,
    hasPin: false,
    waitingRoomEnabled: false,
    allowedEmails: [],
    isActive: true,
    expiresAt: null,
  };
  assert.equal(doesLinkRequireAuth(talkUnlisted), true);
  assert.equal(evaluateLinkAccess(talkUnlisted, { isAuthenticated: false }).status, 'require_auth');
  assert.equal(
    evaluateLinkAccess(talkUnlisted, { isAuthenticated: true, userEmail: 'user@vz.gay' }).status,
    'allowed'
  );
});

test('VZ Room public/unlisted allows guests with Nickname, rejects empty nickname', () => {
  const publicRoom = {
    service: 'room' as const,
    visibility: 'public' as const,
    accessMode: 'open' as const,
    hasPin: false,
    waitingRoomEnabled: false,
    allowedEmails: [],
    isActive: true,
    expiresAt: null,
  };
  assert.equal(doesLinkRequireAuth(publicRoom), false);
  assert.equal(
    evaluateLinkAccess(publicRoom, { isAuthenticated: false, guestNickname: '' }).status,
    'require_nickname'
  );
  assert.equal(
    evaluateLinkAccess(publicRoom, { isAuthenticated: false, guestNickname: 'Budi' }).status,
    'allowed'
  );
});

test('VZ Room private with PIN allows guest with Nickname + valid PIN (Zoom hybrid)', () => {
  const pinRoom = {
    service: 'room' as const,
    visibility: 'private' as const,
    accessMode: 'pin' as const,
    hasPin: true,
    waitingRoomEnabled: false,
    allowedEmails: [],
    isActive: true,
    expiresAt: null,
  };
  assert.equal(doesLinkRequireAuth(pinRoom), false);
  assert.equal(
    evaluateLinkAccess(pinRoom, { isAuthenticated: false, guestNickname: 'Sinta', pinValid: false }).status,
    'invalid_pin'
  );
  assert.equal(
    evaluateLinkAccess(pinRoom, { isAuthenticated: false, guestNickname: 'Sinta', pinValid: true }).status,
    'allowed'
  );
});

test('VZ Room private with Waiting Room routes guest to waiting_room for host approval', () => {
  const waitRoom = {
    service: 'room' as const,
    visibility: 'private' as const,
    accessMode: 'waiting_room' as const,
    hasPin: false,
    waitingRoomEnabled: true,
    allowedEmails: [],
    isActive: true,
    expiresAt: null,
  };
  assert.equal(doesLinkRequireAuth(waitRoom), false);
  assert.equal(
    evaluateLinkAccess(waitRoom, { isAuthenticated: false, guestNickname: 'Raka' }).status,
    'waiting_room'
  );
});

test('VZ Room private with Email Allowlist strictly requires Auth0 login and matching email', () => {
  const allowlistRoom = {
    service: 'room' as const,
    visibility: 'private' as const,
    accessMode: 'allowlist' as const,
    hasPin: false,
    waitingRoomEnabled: false,
    allowedEmails: ['alya@vz.gay', 'owner@vz.gay'],
    isActive: true,
    expiresAt: null,
  };
  assert.equal(doesLinkRequireAuth(allowlistRoom), true);
  assert.equal(evaluateLinkAccess(allowlistRoom, { isAuthenticated: false }).status, 'require_auth');
  assert.equal(
    evaluateLinkAccess(allowlistRoom, { isAuthenticated: true, userEmail: 'other@gmail.com' }).status,
    'not_in_allowlist'
  );
  assert.equal(
    evaluateLinkAccess(allowlistRoom, { isAuthenticated: true, userEmail: 'ALYA@vz.gay' }).status,
    'allowed'
  );
});

test('Public directory filter excludes unlisted and private items and parses allowlists cleanly', () => {
  const filtered = filterPublicDirectoryItems([
    { id: '1', visibility: 'public' as const },
    { id: '2', visibility: 'unlisted' as const },
    { id: '3', visibility: 'private' as const },
  ]);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].id, '1');

  assert.deepEqual(parseAllowlistEmails('Alya@vz.gay, invalid, owner@vz.gay\nalya@vz.gay'), [
    'alya@vz.gay',
    'owner@vz.gay',
  ]);
});

test('Tombstone revoked links return status revoked and quota-limited ?key= enforces usage limits', () => {
  const revokedLink = {
    service: 'room' as const,
    visibility: 'unlisted' as const,
    accessMode: 'open' as const,
    hasPin: false,
    waitingRoomEnabled: false,
    allowedEmails: [],
    isActive: false,
    isRevoked: true,
    expiresAt: null,
  };
  assert.equal(evaluateLinkAccess(revokedLink, { isAuthenticated: false, guestNickname: 'Budi' }).status, 'revoked');

  const keyProtectedRoom = {
    service: 'room' as const,
    visibility: 'private' as const,
    accessMode: 'pin' as const,
    hasPin: true,
    waitingRoomEnabled: false,
    allowedEmails: [],
    isActive: true,
    isRevoked: false,
    expiresAt: null,
    requireKey: true,
    accessKeys: [
      {
        key: 'pk_ValidOneTime',
        label: 'Tamu #1',
        maxUses: 1,
        usedCount: 0,
        isRevoked: false,
        createdAt: '2026-12-05T00:00:00Z',
        lastUsedAt: null,
      },
      {
        key: 'pk_ExhaustedKey',
        label: 'Tamu #2',
        maxUses: 2,
        usedCount: 2,
        isRevoked: false,
        createdAt: '2026-12-05T00:00:00Z',
        lastUsedAt: '2026-12-05T01:00:00Z',
      },
    ],
  };

  assert.equal(
    evaluateLinkAccess(keyProtectedRoom, { isAuthenticated: false, guestNickname: 'Budi' }).status,
    'require_key'
  );
  assert.equal(
    evaluateLinkAccess(keyProtectedRoom, {
      isAuthenticated: false,
      guestNickname: 'Budi',
      accessKey: 'pk_UnknownKey',
    }).status,
    'invalid_key'
  );
  assert.equal(
    evaluateLinkAccess(keyProtectedRoom, {
      isAuthenticated: false,
      guestNickname: 'Budi',
      accessKey: 'pk_ExhaustedKey',
    }).status,
    'key_exhausted'
  );
  // Valid unexhausted ?key= grants entry and satisfies PIN gate
  assert.equal(
    evaluateLinkAccess(keyProtectedRoom, {
      isAuthenticated: false,
      guestNickname: 'Budi',
      accessKey: 'pk_ValidOneTime',
    }).status,
    'allowed'
  );
});

