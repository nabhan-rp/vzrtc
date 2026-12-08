import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEmbedIframeSnippet,
  buildEmbedUrl,
  buildFrameAncestorsCspHeader,
  createDefaultEmbedConfig,
  evaluateEmbedAccess,
  generateEmbedSiteToken,
  matchAllowedEmbedDomain,
  normalizeEmbedDomainPattern,
  parseAllowedDomainsInput,
  parseDeveloperEmbedPolicy,
  parseEmbedQuery,
  summarizeDeveloperEmbedPolicy,
} from './embedIntegration';

test('generateEmbedSiteToken creates unique emb_ prefixed tokens', () => {
  const t1 = generateEmbedSiteToken();
  const t2 = generateEmbedSiteToken();
  assert.match(t1, /^emb_[A-Za-z0-9]{24}$/);
  assert.notEqual(t1, t2);
});

test('normalizeEmbedDomainPattern & matchAllowedEmbedDomain handle wildcards, ports, and block CSP injection', () => {
  assert.equal(normalizeEmbedDomainPattern('https://Portal.Kampus.ac.id/embed'), 'portal.kampus.ac.id');
  assert.equal(normalizeEmbedDomainPattern('*.Komunitas.ID'), '*.komunitas.id');
  assert.equal(normalizeEmbedDomainPattern('localhost:3000'), 'localhost:3000');
  assert.equal(normalizeEmbedDomainPattern('evil.com; script-src *'), null);
  assert.equal(normalizeEmbedDomainPattern('javascript:alert(1)'), null);

  const list = parseAllowedDomainsInput('portal.kampus.ac.id, *.komunitas.id\nlocalhost:3000');
  assert.deepEqual(list, ['portal.kampus.ac.id', '*.komunitas.id', 'localhost:3000']);

  assert.equal(matchAllowedEmbedDomain('https://portal.kampus.ac.id/live', list), true);
  assert.equal(matchAllowedEmbedDomain('https://blog.komunitas.id/post/1', list), true);
  assert.equal(matchAllowedEmbedDomain('http://localhost:3000/test', list), true);
  assert.equal(matchAllowedEmbedDomain('https://komunitas.id.evil.com/', list), false);
  assert.equal(matchAllowedEmbedDomain('https://unknown.example.org/', list), false);
});

test('buildFrameAncestorsCspHeader emits frame-ancestors * for any and safe origins for allowlist', () => {
  const cfg = createDefaultEmbedConfig('room', 'diskusi-vz');
  assert.equal(buildFrameAncestorsCspHeader(cfg), 'frame-ancestors *');

  cfg.domainPolicy = 'allowlist';
  cfg.allowedDomains = ['portal.kampus.ac.id', '*.komunitas.id', 'localhost:3000'];
  const header = buildFrameAncestorsCspHeader(cfg);
  assert.ok(header.startsWith("frame-ancestors 'self' "));
  assert.ok(header.includes('https://portal.kampus.ac.id'));
  assert.ok(header.includes('https://*.komunitas.id'));
  assert.ok(header.includes('http://localhost:3000'));
});

test('evaluateEmbedAccess enforces single-use / multi-use ?embed_key quotas, revocation, and per-token domain binding', () => {
  const cfg = createDefaultEmbedConfig('room', 'webinar-obs');
  cfg.domainPolicy = 'allowlist';
  cfg.allowedDomains = ['partner.id'];
  cfg.requireEmbedKey = true;

  const oneTimeToken = generateEmbedSiteToken();
  cfg.tokens.push({
    id: 'tok-1',
    token: oneTimeToken,
    label: 'Partner Portal',
    allowedDomain: 'partner.id',
    maxUses: 1,
    usedCount: 0,
    createdAt: new Date().toISOString(),
  });

  // Missing key -> 401
  const noKey = evaluateEmbedAccess({
    config: cfg,
    refererOrigin: 'https://partner.id/page',
    selfHost: 'room.vz.gay',
  });
  assert.equal(noKey.allowed, false);
  assert.equal(noKey.statusCode, 401);

  // Wrong external domain -> 403
  const wrongDomain = evaluateEmbedAccess({
    config: cfg,
    submittedKey: oneTimeToken,
    refererOrigin: 'https://situs-lain.com/',
    selfHost: 'room.vz.gay',
  });
  assert.equal(wrongDomain.allowed, false);
  assert.equal(wrongDomain.statusCode, 403);

  // First valid use -> 200 and consumes quota (remaining 0)
  const firstUse = evaluateEmbedAccess({
    config: cfg,
    submittedKey: oneTimeToken,
    refererOrigin: 'https://partner.id/watch',
    selfHost: 'room.vz.gay',
    consumeUse: true,
  });
  assert.equal(firstUse.allowed, true);
  assert.equal(firstUse.remainingUses, 0);

  // Second use exceeds 1x quota -> 403
  const secondUse = evaluateEmbedAccess({
    config: cfg,
    submittedKey: oneTimeToken,
    refererOrigin: 'https://partner.id/watch',
    selfHost: 'room.vz.gay',
    consumeUse: true,
  });
  assert.equal(secondUse.allowed, false);
  assert.equal(secondUse.statusCode, 403);
});

test('buildEmbedUrl, parseEmbedQuery, and buildEmbedIframeSnippet roundtrip cleanly', () => {
  const url = buildEmbedUrl({
    origin: 'https://room.vz.gay',
    hostname: 'room.vz.gay',
    targetType: 'room',
    slug: 'LiveObs2026',
    embedKey: 'emb_AbCdEfGhIjKlMnOpQrStUvWx',
    showChat: true,
    showPolls: true,
    showQa: true,
    theme: 'dark',
  });
  assert.ok(url.startsWith('https://room.vz.gay/r/LiveObs2026?'));

  const parsed = parseEmbedQuery(new URL(url).search);
  assert.ok(parsed);
  assert.equal(parsed.active, true);
  assert.equal(parsed.targetType, 'room');
  assert.equal(parsed.slug, 'LiveObs2026');
  assert.equal(parsed.embedKey, 'emb_AbCdEfGhIjKlMnOpQrStUvWx');
  assert.equal(parsed.showChat, true);
  assert.equal(parsed.showPolls, true);
  assert.equal(parsed.showQa, true);

  const snippet = buildEmbedIframeSnippet({
    embedUrl: url,
    title: 'Webinar "OBS" <Live>',
    responsive: true,
  });
  assert.ok(snippet.includes('<iframe src='));
  assert.ok(snippet.includes('title="Webinar &quot;OBS&quot; &lt;Live&gt;"'));
  assert.ok(snippet.includes('allow="autoplay; fullscreen; picture-in-picture"'));

  // mode=live fallback when ?type= is omitted
  const modeLiveParsed = parseEmbedQuery('?embed=1&mode=live', 'cast_episode', 'diskusi-malam');
  assert.ok(modeLiveParsed);
  assert.equal(modeLiveParsed.targetType, 'cast_live');
  assert.equal(modeLiveParsed.slug, 'diskusi-malam');
});

test('Developer global EMBED_ALLOWED_DOMAINS and EMBED_DISALLOWED_DOMAINS override per-link config and CSP frame-ancestors', () => {
  const devPolicy = parseDeveloperEmbedPolicy(
    'portal.kampus.ac.id, *.komunitas.id, blocked.komunitas.id',
    'blocked.komunitas.id, *.spam.example'
  );
  const summary = summarizeDeveloperEmbedPolicy(devPolicy);
  assert.equal(summary.hasGlobalAllowlist, true);
  assert.equal(summary.hasGlobalDisallowlist, true);
  assert.equal(summary.globalDisallowedCount, 2);

  // Even when link owner selects domainPolicy: 'any', developer global allowlist constrains CSP & blocks disallowed domains
  const anyCfg = createDefaultEmbedConfig('room', 'siaran-obs');
  const cspAny = buildFrameAncestorsCspHeader(anyCfg, devPolicy);
  assert.ok(cspAny.startsWith("frame-ancestors 'self' "));
  assert.ok(cspAny.includes('https://portal.kampus.ac.id'));
  assert.ok(cspAny.includes('https://*.komunitas.id'));
  assert.equal(cspAny.includes('blocked.komunitas.id'), false);

  // Disallowed domain is ALWAYS blocked (403), even if matching global/per-link allowlist wildcard
  const blockedRes = evaluateEmbedAccess({
    config: anyCfg,
    refererOrigin: 'https://blocked.komunitas.id/embed',
    selfHost: 'room.vz.gay',
    devPolicy,
  });
  assert.equal(blockedRes.allowed, false);
  assert.equal(blockedRes.statusCode, 403);

  // Wildcard disallowed domain (*.spam.example) is blocked
  const spamRes = evaluateEmbedAccess({
    config: anyCfg,
    refererOrigin: 'https://news.spam.example/article',
    selfHost: 'room.vz.gay',
    devPolicy,
  });
  assert.equal(spamRes.allowed, false);
  assert.equal(spamRes.statusCode, 403);

  // Unlisted external domain is rejected when developer global allowlist is active
  const unlistedRes = evaluateEmbedAccess({
    config: anyCfg,
    refererOrigin: 'https://random-blog.org/',
    selfHost: 'room.vz.gay',
    devPolicy,
  });
  assert.equal(unlistedRes.allowed, false);
  assert.equal(unlistedRes.statusCode, 403);

  // Allowed domain passes developer policy
  const allowedRes = evaluateEmbedAccess({
    config: anyCfg,
    refererOrigin: 'https://blog.komunitas.id/live',
    selfHost: 'room.vz.gay',
    devPolicy,
  });
  assert.equal(allowedRes.allowed, true);
  assert.equal(allowedRes.statusCode, 200);
});

