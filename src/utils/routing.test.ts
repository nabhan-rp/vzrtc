import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalShareUrl,
  formatDurationClock,
  normalizeRoomCode,
  resolveAppRoute,
  resolveCrossSubdomainRedirect,
  resolveRobotsMeta,
  resolveServiceNavigationAction,
} from './routing';

test('resolveAppRoute locks dedicated subdomains to their own service and supports shared utility pages', () => {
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
  // Even if /talk is hit on cast.vz.gay before redirect finishes, it never renders VZ Talk on cast.vz.gay
  assert.deepEqual(resolveAppRoute('cast.vz.gay', '/talk'), {
    view: 'cast',
    subdomainMode: 'cast',
  });
  assert.deepEqual(resolveAppRoute('cast.vz.gay', '/dashboard'), {
    view: 'dashboard',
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

test('resolveServiceNavigationAction redirects across dedicated subdomains on *.vz.gay and switches locally on localhost', () => {
  // On cast.vz.gay clicking VZ Talk -> full origin redirect to https://talk.vz.gay/
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'talk'), {
    mode: 'redirect',
    href: 'https://talk.vz.gay/',
  });
  // On cast.vz.gay opening a Room link -> full origin redirect to https://room.vz.gay/r/rapat-tim
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'room', 'rapat-tim'), {
    mode: 'redirect',
    href: 'https://room.vz.gay/r/rapat-tim',
  });
  // On cast.vz.gay clicking Cast home -> stays on same origin at `/` (never `/cast`)
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'cast'), {
    mode: 'local_switch',
    path: '/',
    view: 'cast',
    entityCode: undefined,
  });
  // On cast.vz.gay opening a Cast episode -> stays on same origin at `/e/suara-vz`
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'cast', 'suara-vz'), {
    mode: 'local_switch',
    path: '/e/suara-vz',
    view: 'cast',
    entityCode: 'suara-vz',
  });
  // On localhost clicking VZ Talk -> in-place SPA switch to `/talk`
  assert.deepEqual(resolveServiceNavigationAction('localhost', 'talk'), {
    mode: 'local_switch',
    path: '/talk',
    view: 'talk',
    entityCode: undefined,
  });
});

test('resolveCrossSubdomainRedirect catches manual cross-service sub-slash URLs on *.vz.gay', () => {
  assert.equal(resolveCrossSubdomainRedirect('cast.vz.gay', '/talk'), 'https://talk.vz.gay/');
  assert.equal(
    resolveCrossSubdomainRedirect('cast.vz.gay', '/room/rapat-inti'),
    'https://room.vz.gay/r/rapat-inti'
  );
  assert.equal(
    resolveCrossSubdomainRedirect('room.vz.gay', '/cast/suara-vz'),
    'https://cast.vz.gay/e/suara-vz'
  );
  assert.equal(
    resolveCrossSubdomainRedirect('talk.vz.gay', '/talk/konsultasi'),
    'https://talk.vz.gay/c/konsultasi'
  );
  assert.equal(
    resolveCrossSubdomainRedirect('cast.vz.gay', '/r/rapat-salah-host'),
    'https://room.vz.gay/r/rapat-salah-host'
  );
  // Valid same-subdomain paths return null (no redirect)
  assert.equal(resolveCrossSubdomainRedirect('cast.vz.gay', '/'), null);
  assert.equal(resolveCrossSubdomainRedirect('cast.vz.gay', '/e/episode-01'), null);
  assert.equal(resolveCrossSubdomainRedirect('cast.vz.gay', '/dashboard'), null);
  // Localhost never redirects to production
  assert.equal(resolveCrossSubdomainRedirect('localhost', '/talk'), null);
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
