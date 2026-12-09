import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCanonicalChannelRssUrl,
  buildCanonicalChannelUrl,
  buildCastRssXml,
  deriveCastChannelCatalog,
  filterEpisodesByChannel,
  filterSpacesByChannel,
  isReservedChannelHandle,
  sanitizeChannelHandle,
  suggestChannelHandleFromName,
  validateChannelHandleInput,
} from './castChannels';
import type { CastChannel, CastEpisode, CastLiveSpace } from '../types/rtc';

test('sanitizeChannelHandle follows VZ Menfess rules (strips @, lowercase, 2-32 chars, [a-z0-9._-])', () => {
  assert.equal(sanitizeChannelHandle('@Suara.VZ_Cast-01'), 'suara.vz_cast-01');
  assert.equal(sanitizeChannelHandle('  @@TechTalk  '), 'techtalk');
  assert.equal(sanitizeChannelHandle('a'), null);
  assert.equal(sanitizeChannelHandle('___'), null);
  assert.equal(sanitizeChannelHandle('has space'), null);
  assert.equal(sanitizeChannelHandle('a'.repeat(33)), null);
});

test('validateChannelHandleInput rejects reserved VZ Menfess & VZ Cast handles', () => {
  assert.equal(isReservedChannelHandle('admin'), true);
  assert.equal(isReservedChannelHandle('@vzcast'), true);
  assert.equal(isReservedChannelHandle('@rss'), true);
  assert.equal(isReservedChannelHandle('@suara-ekosistem'), false);

  const reservedRes = validateChannelHandleInput('@admin');
  assert.equal(reservedRes.ok, false);
  if (!reservedRes.ok) assert.equal(reservedRes.code, 'RESERVED_HANDLE');

  const invalidRes = validateChannelHandleInput('!');
  assert.equal(invalidRes.ok, false);
  if (!invalidRes.ok) assert.equal(invalidRes.code, 'INVALID_HANDLE');

  const okRes = validateChannelHandleInput('@podcast_malam.id');
  assert.equal(okRes.ok, true);
  if (okRes.ok) assert.equal(okRes.handle, 'podcast_malam.id');
});

test('suggestChannelHandleFromName creates valid handles and avoids reserved collisions', () => {
  assert.equal(suggestChannelHandleFromName('Suara Ekosistem VZ'), 'suara-ekosistem-vz');
  assert.equal(suggestChannelHandleFromName('Admin'), 'admin-cast');
  assert.equal(suggestChannelHandleFromName(''), '');
});

test('deriveCastChannelCatalog supports multiple channels per SSO owner, decoupled creatorAlias, and auto-groups legacy showName episodes', () => {
  const explicitChannels: CastChannel[] = [
    {
      id: 'ch-dev',
      slug: 'kode.malam',
      name: 'Kode Malam Studio',
      creatorAlias: 'Tim Kode Malam', // decoupled from personal SSO name
      description: 'Bincang arsitektur edge & web modern.',
      category: 'Teknologi & Web',
      accentColor: '#2563EB',
      visibility: 'public',
      ownerSub: 'auth0|user-1',
      createdAt: '2026-12-01',
    },
    {
      id: 'ch-cerita',
      slug: 'cerita-senja',
      name: 'Cerita Senja',
      creatorAlias: 'Suara Senja', // second channel on same SSO ownerSub!
      description: 'Monolog ringan setiap akhir pekan.',
      category: 'Budaya & Cerita',
      accentColor: '#F43F5E',
      visibility: 'public',
      ownerSub: 'auth0|user-1',
      createdAt: '2026-12-02',
    },
  ];

  const episodes: CastEpisode[] = [
    {
      id: 'ep-1',
      slug: 'edge-d1',
      title: 'Mengenal D1 Multi-Database',
      showName: 'Kode Malam Studio',
      hostName: 'Tim Kode Malam',
      ownerSub: 'auth0|user-1',
      channelId: 'ch-dev',
      channelSlug: 'kode.malam',
      description: 'Membahas arsitektur D1.',
      category: 'Teknologi & Web',
      visibility: 'public',
      accessMode: 'open',
      publishedAt: '2026-12-05',
      durationSec: 900,
      fileSizeMb: 12,
      format: 'OPUS',
      coverUrl: '/covers/cover-1.jpg',
      plays: 42,
      synthSeed: 1,
    },
    {
      id: 'ep-legacy',
      slug: 'legacy-show-ep',
      title: 'Episode Lama Tanpa channelId',
      showName: 'Diskusi Desain Klasik',
      hostName: 'Kreator Lama',
      ownerSub: 'auth0|user-2',
      description: 'Tetap terkelompok otomatis.',
      category: 'Produk & Desain',
      visibility: 'public',
      accessMode: 'open',
      publishedAt: '2026-12-04',
      durationSec: 600,
      fileSizeMb: 8,
      format: 'MP3',
      coverUrl: '/covers/cover-2.jpg',
      plays: 15,
      synthSeed: 2,
    },
  ];

  const spaces: CastLiveSpace[] = [
    {
      id: 'sp-1',
      slug: 'live-kode',
      title: 'Bedah Live Cloudflare Workers',
      topic: 'Live Coding Audio',
      hostName: 'Tim Kode Malam',
      ownerSub: 'auth0|user-1',
      channelId: 'ch-dev',
      channelSlug: 'kode.malam',
      channelName: 'Kode Malam Studio',
      visibility: 'public',
      accessMode: 'open',
      startedAt: '2026-12-08T10:00:00Z',
      isRecording: true,
      listenersCount: 20,
      speakers: [],
    },
  ];

  const catalog = deriveCastChannelCatalog(explicitChannels, episodes, spaces);
  assert.equal(catalog.length, 3);
  // Active live channel floats first
  assert.equal(catalog[0].slug, 'kode.malam');
  assert.equal(catalog[0].episodeCount, 1);
  assert.equal(catalog[0].activeLiveCount, 1);
  assert.equal(catalog[0].totalPlays, 42);
  assert.equal(catalog[0].creatorAlias, 'Tim Kode Malam');

  // Legacy episode auto-grouped into a clean channel
  const legacyCh = catalog.find((c) => c.slug === 'diskusi-desain-klasik');
  assert.ok(legacyCh);
  assert.equal(legacyCh.isAutoGrouped, true);
  assert.equal(legacyCh.episodeCount, 1);

  // Second channel under same SSO owner exists even with 0 episodes
  const secondCh = catalog.find((c) => c.slug === 'cerita-senja');
  assert.ok(secondCh);
  assert.equal(secondCh.ownerSub, 'auth0|user-1');
  assert.equal(secondCh.episodeCount, 0);

  // Filtering helpers isolate content strictly per channel
  assert.equal(filterEpisodesByChannel(catalog[0], episodes).length, 1);
  assert.equal(filterSpacesByChannel(catalog[0], spaces).length, 1);
  assert.equal(filterEpisodesByChannel(secondCh, episodes).length, 0);
});

test('buildCastRssXml generates valid Channel-scoped RSS 2.0 XML with decoupled creatorAlias', () => {
  const xml = buildCastRssXml({
    channel: {
      slug: 'kode.malam',
      name: 'Kode Malam Studio',
      creatorAlias: 'Tim Kode Malam',
      description: 'Podcast teknologi & arsitektur.',
      category: 'Teknologi & Web',
    },
    episodes: [
      {
        id: 'ep-1',
        slug: 'edge-d1',
        title: 'Episode 1: Edge & D1',
        description: 'Ringkasan <praktis> & aman.',
        hostName: 'Tim Kode Malam',
        publishedAt: '2026-12-08',
        durationSec: 1200,
        fileSizeBytes: 12000000,
        format: 'OPUS',
      },
    ],
  });

  assert.ok(xml.includes('<title>Kode Malam Studio (@kode.malam) — VZ Cast</title>'));
  assert.ok(xml.includes(`<link>${buildCanonicalChannelUrl('kode.malam')}</link>`));
  assert.ok(xml.includes(buildCanonicalChannelRssUrl('kode.malam')));
  assert.ok(xml.includes('<itunes:author>Tim Kode Malam</itunes:author>'));
  assert.ok(xml.includes('Ringkasan &lt;praktis&gt; &amp; aman.'));
  assert.ok(xml.includes('type="audio/ogg"'));
});
