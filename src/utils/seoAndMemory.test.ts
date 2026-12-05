import assert from 'node:assert/strict';
import test from 'node:test';
import type { CastEpisode } from '../types/rtc';
import {
  AdaptiveLruCache,
  BrowserResourceCollector,
  detectDeviceMemoryProfile,
} from './memoryManager';
import {
  buildSubdomainWebManifest,
  renderAppIconSvg,
  renderOgCardSvg,
  resolveRtcAppIdentity,
} from './ogSvgGenerator';
import {
  buildLlmsDiscoveryText,
  buildMultiSubdomainSitemapXml,
  buildRobotsTxt,
  computeRtcSeoMetadata,
  injectSsrSeoIntoHtml,
} from './seoManager';
import { normalizeSsoEmail, sanitizeSsoReturnTo } from './ssoSecurity';

test('resolveRtcAppIdentity maps subdomains and service keys accurately', () => {
  assert.equal(resolveRtcAppIdentity(null, 'talk.vz.gay'), 'talk');
  assert.equal(resolveRtcAppIdentity(null, 'room.vz.gay'), 'room');
  assert.equal(resolveRtcAppIdentity(null, 'cast.vz.gay'), 'cast');
  assert.equal(resolveRtcAppIdentity(null, 'rtc.vz.gay'), 'hub');
  assert.equal(resolveRtcAppIdentity(null, 'localhost'), 'hub');
  assert.equal(resolveRtcAppIdentity('cast'), 'cast');
});

test('renderAppIconSvg renders authentic vector icon paths over subdomain gradients', () => {
  const talkSvg = renderAppIconSvg('talk', { hostname: 'talk.vz.gay' });
  assert.ok(talkSvg.includes('#2563EB'));
  assert.ok(talkSvg.includes('M22 16.92v3a2 2 0 0 1-2.18 2')); // Lucide PhoneCall path

  const roomSvg = renderAppIconSvg('room', { maskable: true, hostname: 'room.vz.gay' });
  assert.ok(roomSvg.includes('#4F46E5'));
  assert.ok(roomSvg.includes('m16 13 5.223 3.482')); // Lucide Video path
  assert.ok(roomSvg.includes('scale(1.48)')); // Maskable safe-zone scale

  const castSvg = renderAppIconSvg(null, { hostname: 'cast.vz.gay' });
  assert.ok(castSvg.includes('#059669'));
  assert.ok(castSvg.includes('M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5')); // Lucide Radio path

  const hubSvg = renderAppIconSvg('hub');
  assert.ok(hubSvg.includes('#1E3A8A'));
});

test('renderOgCardSvg generates 1200x630 social preview card with escaped title & vector glyph', () => {
  const og = renderOgCardSvg({
    hostname: 'cast.vz.gay',
    title: 'Suara Ekosistem <VZ> & Live',
    subtitle: 'cast.vz.gay · Direktori Podcast',
  });
  assert.ok(og.includes('viewBox="0 0 1200 630"'));
  assert.ok(og.includes('Suara Ekosistem &lt;VZ&gt; &amp; Live'));
  assert.ok(og.includes('cast.vz.gay'));
});

test('buildSubdomainWebManifest produces valid per-subdomain PWA manifest', () => {
  const manifest = buildSubdomainWebManifest('room.vz.gay') as {
    short_name: string;
    theme_color: string;
    icons: Array<{ src: string; purpose: string }>;
  };
  assert.equal(manifest.short_name, 'VZ Room');
  assert.equal(manifest.theme_color, '#4F46E5');
  assert.ok(manifest.icons.some((i) => i.src.includes('app=room') && i.purpose === 'maskable'));
});

test('computeRtcSeoMetadata and injectSsrSeoIntoHtml populate title, vector icon, OG card, and JSON-LD', () => {
  const sampleEpisode: CastEpisode = {
    id: 'ep-01',
    slug: 'arsitektur-edge-rtc',
    title: 'Arsitektur Edge RTC di Cloudflare',
    showName: 'Suara Ekosistem VZ',
    hostName: 'Raka Pratama',
    ownerSub: 'auth0|raka',
    category: 'Teknologi',
    visibility: 'public',
    accessMode: 'open',
    durationSec: 1540,
    publishedAt: '2026-12-01',
    description: 'Membahas WebRTC SFU dan D1.',
    format: 'OPUS',
    fileSizeMb: 18.2,
    plays: 42,
    coverUrl: '/covers/cast-default.svg',
    synthSeed: 7,
  };

  const seo = computeRtcSeoMetadata({
    hostname: 'cast.vz.gay',
    pathname: '/e/arsitektur-edge-rtc',
    view: 'cast',
    entityCode: 'arsitektur-edge-rtc',
    activeVisibility: 'public',
    episode: sampleEpisode,
  });

  assert.equal(seo.appIdentity, 'cast');
  assert.equal(seo.robots, 'index, follow');
  assert.ok(seo.faviconUrl.includes('/api/app-icon.svg?app=cast&v=2'));
  assert.ok(seo.jsonLd.some((node: Record<string, unknown>) => node['@type'] === 'PodcastEpisode'));

  const template = '<!doctype html><html><head><title>Old</title></head><body><div id="root"></div></body></html>';
  const injected = injectSsrSeoIntoHtml(template, seo);
  assert.ok(injected.includes('Arsitektur Edge RTC di Cloudflare'));
  assert.ok(injected.includes('application/ld+json'));
  assert.ok(injected.includes('hreflang="id-ID"'));
  assert.ok(injected.includes('/api/og-card.svg?app=cast'));
});

test('buildRobotsTxt, buildMultiSubdomainSitemapXml, and buildLlmsDiscoveryText expose AI crawler rules', () => {
  const robots = buildRobotsTxt('cast.vz.gay');
  assert.ok(robots.includes('User-agent: GPTBot'));
  assert.ok(robots.includes('User-agent: ClaudeBot'));
  assert.ok(robots.includes('Disallow: /dashboard'));
  assert.ok(robots.includes('Disallow: /*?key=*'));

  const sitemap = buildMultiSubdomainSitemapXml([
    { slug: 'ep-01', publishedAt: '2026-12-01' },
  ]);
  assert.ok(sitemap.includes('https://talk.vz.gay/'));
  assert.ok(sitemap.includes('https://room.vz.gay/'));
  assert.ok(sitemap.includes('https://cast.vz.gay/e/ep-01'));

  const llmsConcise = buildLlmsDiscoveryText('concise', []);
  assert.ok(llmsConcise.includes('VZ RTC'));
  const llmsFull = buildLlmsDiscoveryText('full', [
    {
      slug: 'ep-01',
      title: 'Episode Perdana',
      showName: 'Suara VZ',
      hostName: 'Alya',
      description: 'Ringkasan episode.',
    },
  ]);
  assert.ok(llmsFull.includes('https://cast.vz.gay/e/ep-01'));
  assert.ok(llmsFull.includes('/llvm-full.txt'));
});

test('detectDeviceMemoryProfile and AdaptiveLruCache bound items between 2 and 10 and trim on passive sweep', () => {
  const lowProfile = detectDeviceMemoryProfile(2, 2);
  assert.equal(lowProfile.tier, 'low');
  assert.equal(lowProfile.maxLruItems, 2);

  const highProfile = detectDeviceMemoryProfile(16, 12);
  assert.equal(highProfile.tier, 'high');
  assert.equal(highProfile.maxLruItems, 10);

  const cache = new AdaptiveLruCache<string, number>(4);
  cache.set('a', 1);
  cache.set('b', 2);
  cache.set('c', 3);
  cache.set('d', 4);
  // Access 'a' so 'b' becomes oldest
  assert.equal(cache.get('a'), 1);
  cache.set('e', 5);
  assert.equal(cache.size, 4);
  assert.equal(cache.get('b'), undefined);

  const collector = new BrowserResourceCollector();
  collector.registerCache(cache);
  const sweepResult = collector.runPassiveMemorySweep();
  assert.equal(cache.size, 2);
  assert.equal(sweepResult.trimmedCaches, 1);
});

test('sanitizeSsoReturnTo blocks open redirects and dangerous schemes while preserving internal paths', () => {
  assert.equal(sanitizeSsoReturnTo('/dashboard?tab=recycle'), '/dashboard?tab=recycle');
  assert.equal(sanitizeSsoReturnTo('/r/8kLm2Xq9'), '/r/8kLm2Xq9');
  assert.equal(sanitizeSsoReturnTo('https://evil.example.com/phish'), '/');
  assert.equal(sanitizeSsoReturnTo('//evil.example.com/phish'), '/');
  assert.equal(sanitizeSsoReturnTo('/\\evil.example.com'), '/');
  assert.equal(sanitizeSsoReturnTo('javascript:alert(1)'), '/');
  assert.equal(normalizeSsoEmail('  Admin@VZ.GAY '), 'admin@vz.gay');
  assert.equal(normalizeSsoEmail('not-an-email'), '');
});
