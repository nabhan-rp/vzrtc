import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildAdHocDescriptor,
  mapDbRowToCastEpisode,
  mapDbRowToCastLiveSpace,
  mapDbRowToManagedLink,
  mapDbRowToSafeDescriptor,
  normalizeWorkerSlug,
  parseAllowedEmailsInput,
  resolveAccessMode,
} from './workerMappers';

test('mapDbRowToSafeDescriptor strips pin_hash and raw allowlist emails while keeping safe flags', () => {
  const desc = mapDbRowToSafeDescriptor('room', {
    id: 'lnk-1',
    slug: 'rapat-inti',
    title: 'Rapat Inti',
    description: 'Diskusi rahasia',
    visibility: 'private',
    access_mode: 'allowlist',
    pin_hash: 'salt:secret_hash',
    waiting_room_enabled: 0,
    allowed_emails_json: '["rahasia@vz.gay"]',
    owner_sub: 'auth0|123',
    owner_name: 'Nabhan',
    owner_email: 'owner@vz.gay',
    is_active: 1,
    expires_at: null,
    created_at: '2026-12-05T00:00:00Z',
  });

  assert.equal(desc.hasPin, true);
  assert.equal(desc.allowlistEnabled, true);
  assert.equal(desc.requiresAuth, true);
  assert.equal(desc.guestAllowed, false);
  assert.equal('pin_hash' in desc, false);
  assert.equal('allowedEmails' in desc, false);
  assert.equal('ownerEmail' in desc, false);
});

test('mapDbRowToManagedLink maps snake_case D1 columns to camelCase ManagedLink without exposing pin_hash', () => {
  const link = mapDbRowToManagedLink('room', {
    id: 'lnk-2',
    slug: 'rapat-pin',
    title: 'Rapat PIN',
    description: 'Pakai PIN',
    visibility: 'private',
    access_mode: 'pin',
    pin_hash: 'salt:derived',
    waiting_room_enabled: 1,
    allowed_emails_json: '[]',
    owner_sub: 'auth0|owner',
    owner_name: 'Nabhan',
    owner_email: 'owner@vz.gay',
    is_active: 1,
    expires_at: null,
    visit_count: 9,
    created_at: '2026-12-05T01:00:00Z',
  });

  assert.equal(link.accessMode, 'pin');
  assert.equal(link.hasPin, true);
  assert.equal(link.waitingRoomEnabled, true);
  assert.equal(link.visitCount, 9);
  assert.equal('pinHash' in link, false);
  assert.equal('pin_hash' in link, false);
});

test('buildAdHocDescriptor enforces Auth0 on Talk and allows guests on Room', () => {
  const talkDesc = buildAdHocDescriptor('talk', 'halo-tim');
  const roomDesc = buildAdHocDescriptor('room', 'rapat-kilat');

  assert.equal(talkDesc.requiresAuth, true);
  assert.equal(talkDesc.guestAllowed, false);
  assert.equal(roomDesc.requiresAuth, false);
  assert.equal(roomDesc.guestAllowed, true);
});

test('mapDbRowToCastEpisode resolves R2 custom domain cover and fallback cover cleanly', () => {
  const epWithR2 = mapDbRowToCastEpisode(
    {
      episode_id: 'ep-1',
      slug: 'episode-pertama',
      show_name: 'Studio VZ',
      title: 'Episode Pertama',
      host_name: 'Nabhan',
      owner_sub: 'auth0|1',
      description: 'Deskripsi',
      category: 'Produk & Desain',
      visibility: 'public',
      r2_object_key: 'cast/episodes/episode-pertama.opus',
      cover_object_key: 'cast/covers/episode-pertama.jpg',
      audio_format: 'OPUS',
      file_size_bytes: 15 * 1024 * 1024,
      duration_sec: 1200,
      play_count: 12,
      published_at: '2026-12-05T08:00:00Z',
    },
    'https://rtc.vz.cdn.jajanserver.biz.id/',
    0
  );
  assert.equal(epWithR2.coverUrl, 'https://rtc.vz.cdn.jajanserver.biz.id/cast/covers/episode-pertama.jpg');
  assert.equal(epWithR2.fileSizeMb, 15);
  assert.equal(epWithR2.plays, 12);

  const epFallback = mapDbRowToCastEpisode(
    {
      ...epWithR2,
      episode_id: 'ep-2',
      show_name: 'Studio VZ',
      host_name: 'Nabhan',
      owner_sub: 'auth0|1',
      r2_object_key: 'cast/episodes/ep-2.mp3',
      cover_object_key: null,
      audio_format: 'MP3',
      file_size_bytes: 5 * 1024 * 1024,
      duration_sec: 600,
      play_count: 1,
      published_at: '2026-12-05T08:00:00Z',
    },
    'https://rtc.vz.cdn.jajanserver.biz.id',
    1
  );
  assert.equal(epFallback.coverUrl, '/covers/cover-2.jpg');
  assert.equal(epFallback.format, 'MP3');
});

test('mapDbRowToCastLiveSpace and slug/email/accessMode helpers behave deterministically', () => {
  assert.equal(normalizeWorkerSlug('  Rapat Besar #1 / Tim!!  '), 'rapat-besar-1-tim');
  assert.deepEqual(parseAllowedEmailsInput('A@vz.gay, invalid, a@vz.gay; B@vz.gay'), [
    'a@vz.gay',
    'b@vz.gay',
  ]);
  assert.equal(resolveAccessMode('private', true, false, []), 'pin');
  assert.equal(resolveAccessMode('private', false, true, []), 'waiting_room');
  assert.equal(resolveAccessMode('private', false, false, ['x@vz.gay']), 'allowlist');
  assert.equal(resolveAccessMode('private', false, false, []), 'sso_only');
  assert.equal(resolveAccessMode('public', true, true, ['x@vz.gay']), 'open');

  const space = mapDbRowToCastLiveSpace({
    space_id: 'space-1',
    slug: 'obrolan-live',
    title: 'Obrolan Live',
    topic: 'Komunitas',
    host_name: 'Nabhan',
    owner_sub: 'auth0|1',
    visibility: 'public',
    is_recording_r2: 1,
    status: 'live',
    started_at: '2026-12-05T08:00:00Z',
  });
  assert.equal(space.isRecording, true);
  assert.equal(space.speakers[0]?.micOn, false);
});
