import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalRecordingShareUrl,
  buildCanonicalShareUrl,
  buildLocalRecordingSharePath,
  buildSlugSuggestionFromTitle,
  extractInviteKeyFromInput,
  formatDurationClock,
  generateRandomSlug,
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
  assert.deepEqual(resolveAppRoute('room.vz.gay', '/r/8kLm2Xq9'), {
    view: 'room',
    entityCode: '8kLm2Xq9',
    subdomainMode: 'room',
  });
  assert.deepEqual(resolveAppRoute('room.vz.gay', '/rec/rec-7d-xyz'), {
    view: 'room',
    recordingId: 'rec-7d-xyz',
    subdomainMode: 'room',
  });
  assert.deepEqual(resolveAppRoute('localhost', '/room/rec/rec-7d-xyz'), {
    view: 'room',
    recordingId: 'rec-7d-xyz',
    subdomainMode: 'hub',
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
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'talk'), {
    mode: 'redirect',
    href: 'https://talk.vz.gay/',
  });
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'room', '8kLm2Xq9'), {
    mode: 'redirect',
    href: 'https://room.vz.gay/r/8kLm2Xq9',
  });
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'cast'), {
    mode: 'local_switch',
    path: '/',
    view: 'cast',
    entityCode: undefined,
  });
  assert.deepEqual(resolveServiceNavigationAction('cast.vz.gay', 'cast', 'suara-vz'), {
    mode: 'local_switch',
    path: '/e/suara-vz',
    view: 'cast',
    entityCode: 'suara-vz',
  });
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
  assert.equal(
    resolveCrossSubdomainRedirect('cast.vz.gay', '/rec/rec-123'),
    'https://room.vz.gay/rec/rec-123'
  );
  assert.equal(resolveCrossSubdomainRedirect('cast.vz.gay', '/'), null);
  assert.equal(resolveCrossSubdomainRedirect('cast.vz.gay', '/e/episode-01'), null);
  assert.equal(resolveCrossSubdomainRedirect('cast.vz.gay', '/dashboard'), null);
  assert.equal(resolveCrossSubdomainRedirect('localhost', '/talk'), null);
});

test('buildCanonicalShareUrl generates proper subdomain invite URLs and concise ?key= parameter', () => {
  assert.equal(buildCanonicalShareUrl('talk', '8kLm2Xq9'), 'https://talk.vz.gay/c/8kLm2Xq9');
  assert.equal(buildCanonicalShareUrl('room', 'rapat-pin-tim'), 'https://room.vz.gay/r/rapat-pin-tim');
  assert.equal(
    buildCanonicalShareUrl('room', '8kLm2Xq9', 'pk_Abc123XYZ789'),
    'https://room.vz.gay/r/8kLm2Xq9?key=pk_Abc123XYZ789'
  );
  assert.equal(buildCanonicalShareUrl('cast', 'suara-komunitas'), 'https://cast.vz.gay/e/suara-komunitas');
  assert.equal(buildCanonicalRecordingShareUrl('rec-7d-xyz'), 'https://room.vz.gay/rec/rec-7d-xyz');
  assert.equal(buildLocalRecordingSharePath('rec-7d-xyz', 'localhost'), '/room/rec/rec-7d-xyz');
  assert.equal(buildLocalRecordingSharePath('rec-7d-xyz', 'room.vz.gay'), '/rec/rec-7d-xyz');
});

test('generateRandomSlug produces 8-char case-sensitive alphanumeric code and buildSlugSuggestionFromTitle creates hyphenated suggestion', () => {
  const slug = generateRandomSlug(8);
  assert.equal(slug.length, 8);
  assert.match(slug, /^[A-Za-z0-9]{8}$/);
  assert.match(slug, /[0-9]/);
  assert.match(slug, /[A-Z]/);
  assert.match(slug, /[a-z]/);

  assert.equal(buildSlugSuggestionFromTitle('Ngoding bareng'), 'ngoding-bareng');
  assert.equal(buildSlugSuggestionFromTitle('  Rapat Mingguan Produk 2026! '), 'rapat-mingguan-produk-2026');
});

test('resolveRobotsMeta marks unlisted, private, talk, and dashboard pages as noindex', () => {
  assert.equal(resolveRobotsMeta('cast', 'public'), 'index, follow');
  assert.equal(resolveRobotsMeta('cast', 'unlisted'), 'noindex, nofollow');
  assert.equal(resolveRobotsMeta('room', 'private'), 'noindex, nofollow');
  assert.equal(resolveRobotsMeta('dashboard'), 'noindex, nofollow');
  assert.equal(resolveRobotsMeta('talk'), 'noindex, nofollow');
});

test('normalizeRoomCode preserves case-sensitivity and extractInviteKeyFromInput extracts ?key=', () => {
  assert.equal(normalizeRoomCode('https://room.vz.gay/r/8kLm2Xq9?key=pk_Abc123XYZ789'), '8kLm2Xq9');
  assert.equal(
    extractInviteKeyFromInput('https://room.vz.gay/r/8kLm2Xq9?key=pk_Abc123XYZ789'),
    'pk_Abc123XYZ789'
  );
  assert.equal(formatDurationClock(3661), '1:01:01');
});

test('rtc.vz.gay serves hub on / and /beranda while dedicated subdomains stay locked to their single service', () => {
  assert.deepEqual(resolveAppRoute('rtc.vz.gay', '/'), { view: 'hub', subdomainMode: 'hub' });
  assert.deepEqual(resolveAppRoute('rtc.vz.gay', '/beranda'), { view: 'hub', subdomainMode: 'hub' });
  assert.deepEqual(resolveAppRoute('localhost', '/beranda'), { view: 'hub', subdomainMode: 'hub' });

  // Dedicated subdomains remain strictly isolated to their own service even if /beranda is visited
  assert.deepEqual(resolveAppRoute('talk.vz.gay', '/beranda'), { view: 'talk', subdomainMode: 'talk' });
  assert.deepEqual(resolveAppRoute('room.vz.gay', '/beranda'), { view: 'room', subdomainMode: 'room' });
  assert.deepEqual(resolveAppRoute('cast.vz.gay', '/beranda'), { view: 'cast', subdomainMode: 'cast' });

  // App switcher navigation between dedicated subdomains and rtc.vz.gay
  assert.deepEqual(resolveServiceNavigationAction('room.vz.gay', 'hub'), {
    mode: 'redirect',
    href: 'https://rtc.vz.gay/',
  });
  assert.deepEqual(resolveServiceNavigationAction('rtc.vz.gay', 'hub'), {
    mode: 'local_switch',
    path: '/',
    view: 'hub',
  });
  assert.deepEqual(resolveServiceNavigationAction('rtc.vz.gay', 'room'), {
    mode: 'redirect',
    href: 'https://room.vz.gay/',
  });

  // Cross-subdomain redirect stays null on rtc.vz.gay/ and /beranda, redirects /room/... to room.vz.gay
  assert.equal(resolveCrossSubdomainRedirect('rtc.vz.gay', '/'), null);
  assert.equal(resolveCrossSubdomainRedirect('rtc.vz.gay', '/beranda'), null);
  assert.equal(
    resolveCrossSubdomainRedirect('rtc.vz.gay', '/room/rapat-tim'),
    'https://room.vz.gay/r/rapat-tim'
  );
});



