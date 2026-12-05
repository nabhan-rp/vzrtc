import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalShareUrl,
  formatDurationClock,
  normalizeRoomCode,
  resolveAppRoute,
  resolveRobotsMeta,
} from './routing';

test('resolveAppRoute handles 3-in-1 subdomains, short invite paths, dashboard, guide, and changelog', () => {
  assert.deepEqual(resolveAppRoute('talk.vz.gay', '/'), { view: 'talk', subdomainMode: 'talk' });
  assert.deepEqual(resolveAppRoute('talk.vz.gay', '/c/panggilan-tim'), {
    view: 'talk',
    entityCode: 'panggilan-tim',
    subdomainMode: 'talk',
  });
  assert.deepEqual(resolveAppRoute('room.vz.gay', '/r/rapat-desain'), {
    view: 'room',
    entityCode: 'rapat-desain',
    subdomainMode: 'room',
  });
  assert.deepEqual(resolveAppRoute('cast.vz.gay', '/e/episode-satu'), {
    view: 'cast',
    entityCode: 'episode-satu',
    subdomainMode: 'cast',
  });
  assert.deepEqual(resolveAppRoute('localhost', '/dashboard'), {
    view: 'dashboard',
    subdomainMode: 'hub',
  });
  assert.deepEqual(resolveAppRoute('localhost', '/panduan'), {
    view: 'guide',
    subdomainMode: 'hub',
  });
  assert.deepEqual(resolveAppRoute('localhost', '/changelog'), {
    view: 'changelog',
    subdomainMode: 'hub',
  });
});

test('buildCanonicalShareUrl generates proper subdomain invite URLs', () => {
  assert.equal(buildCanonicalShareUrl('talk', 'konsultasi-01'), 'https://talk.vz.gay/c/konsultasi-01');
  assert.equal(buildCanonicalShareUrl('room', 'rapat-pin-tim'), 'https://room.vz.gay/r/rapat-pin-tim');
  assert.equal(buildCanonicalShareUrl('cast', 'suara-komunitas'), 'https://cast.vz.gay/e/suara-komunitas');
});

test('resolveRobotsMeta marks unlisted, private, talk, and dashboard pages as noindex', () => {
  assert.equal(resolveRobotsMeta('cast', 'public'), 'index, follow');
  assert.equal(resolveRobotsMeta('cast', 'unlisted'), 'noindex, nofollow');
  assert.equal(resolveRobotsMeta('room', 'private'), 'noindex, nofollow');
  assert.equal(resolveRobotsMeta('dashboard'), 'noindex, nofollow');
  assert.equal(resolveRobotsMeta('talk'), 'noindex, nofollow');
});

test('normalizeRoomCode and formatDurationClock sanitize values cleanly', () => {
  assert.equal(normalizeRoomCode('https://room.vz.gay/r/Rapat Tim 2026!'), 'rapat-tim-2026');
  assert.equal(formatDurationClock(3661), '1:01:01');
});
