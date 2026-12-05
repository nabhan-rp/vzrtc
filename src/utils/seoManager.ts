import type { CastEpisode, LinkVisibility, ServiceType, ServiceView } from '../types/rtc';
import { getRtcAppVisualMeta, resolveRtcAppIdentity, type RtcAppIdentity } from './ogSvgGenerator';
import { resolveRobotsMeta, resolveSubdomainMode } from './routing';

export interface SeoMetadataPayload {
  appIdentity: RtcAppIdentity;
  title: string;
  description: string;
  keywords: string;
  canonicalUrl: string;
  robots: string;
  themeColor: string;
  faviconUrl: string;
  appleTouchIconUrl: string;
  manifestUrl: string;
  ogType: 'website' | 'article';
  ogSiteName: string;
  ogImageUrl: string;
  hreflangs: Array<{ hreflang: string; href: string }>;
  jsonLd: Array<Record<string, unknown>>;
}

const SERVICE_KEYWORDS: Record<RtcAppIdentity, string> = {
  talk: 'vz talk, talk.vz.gay, panggilan 1:1 privat, telepon suara video webrtc, auth0 sso, komunikasi terenkripsi vz.gay',
  room: 'vz room, room.vz.gay, konferensi video 100 peserta, rapat daring, ruang tunggu host, pin rapat, ekran berbagi layar, vz.gay',
  cast: 'vz cast, cast.vz.gay, podcast live indonesia, direktori podcast publik, rss 2.0 podcast, siaran audio interaktif, vz.gay',
  hub: 'vz rtc, vz talk, vz room, vz cast, talk.vz.gay, room.vz.gay, cast.vz.gay, komunikasi real-time webrtc, ekosistem vz.gay',
};

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function resolveCanonicalOrigin(hostname: string, view: ServiceView): string {
  const mode = resolveSubdomainMode(hostname);
  if (mode === 'talk' || (mode === 'hub' && view === 'talk' && hostname.endsWith('.vz.gay'))) {
    return 'https://talk.vz.gay';
  }
  if (mode === 'room' || (mode === 'hub' && view === 'room' && hostname.endsWith('.vz.gay'))) {
    return 'https://room.vz.gay';
  }
  if (mode === 'cast' || (mode === 'hub' && view === 'cast' && hostname.endsWith('.vz.gay'))) {
    return 'https://cast.vz.gay';
  }
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.endsWith('.run.app')) {
    return `https://${hostname}`;
  }
  return `https://${hostname || 'room.vz.gay'}`;
}

export function computeRtcSeoMetadata(params: {
  hostname: string;
  pathname: string;
  view: ServiceView;
  entityCode?: string;
  activeVisibility?: LinkVisibility;
  episode?: CastEpisode | null;
}): SeoMetadataPayload {
  const { hostname, pathname, view, entityCode, activeVisibility, episode } = params;
  const subMode = resolveSubdomainMode(hostname);
  const effectiveService: RtcAppIdentity =
    subMode !== 'hub'
      ? subMode
      : view === 'talk' || view === 'room' || view === 'cast'
        ? view
        : resolveRtcAppIdentity(null, hostname);

  const meta = getRtcAppVisualMeta(effectiveService, hostname);
  const origin = resolveCanonicalOrigin(hostname, view);
  const rawPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const cleanPath =
    view === 'hub' && (rawPath === '/beranda' || rawPath === '/home') ? '/' : rawPath;
  const canonicalUrl = cleanPath === '/' ? `${origin}/` : `${origin}${cleanPath}`;

  let title = `${meta.label} — ${meta.tagline} | vz.gay`;
  let description =
    'Grup layanan komunikasi suara, video, dan podcast terpadu ekosistem vz.gay: panggilan 1:1 privat (talk.vz.gay), konferensi video 100+ peserta (room.vz.gay), serta siaran podcast live & direktori episode (cast.vz.gay).';
  let ogType: 'website' | 'article' = 'website';

  if (view === 'talk') {
    title = entityCode
      ? `Panggilan 1:1 (${entityCode}) — VZ Talk | talk.vz.gay`
      : 'VZ Talk — Panggilan Suara & Video 1:1 Privat | talk.vz.gay';
    description =
      'Panggilan telepon suara dan video 1 lawan 1 privat di talk.vz.gay dengan verifikasi dua arah Auth0 SSO serta kamera dan mikrofon opt-in.';
  } else if (view === 'room') {
    title = entityCode
      ? `Ruang Rapat ${entityCode} — VZ Room | room.vz.gay`
      : 'VZ Room — Konferensi Video Grup 100+ Peserta | room.vz.gay';
    description =
      'Ruang konferensi video grup hingga 100+ peserta di room.vz.gay dengan dukungan nama panggilan tamu, kode PIN, Ruang Tunggu Host, Allowlist Email SSO, dan berbagi layar.';
  } else if (view === 'cast') {
    if (episode) {
      title = `${episode.title} — ${episode.showName} | VZ Cast (cast.vz.gay)`;
      description = episode.description.slice(0, 160);
      ogType = 'article';
    } else if (entityCode) {
      title = `${entityCode} — VZ Cast Podcast & Siaran Audio | cast.vz.gay`;
      description =
        'Dengarkan episode podcast on-demand dan ikuti panggung diskusi audio live interaktif di cast.vz.gay.';
    } else {
      title = 'VZ Cast — Direktori Podcast Publik & Siaran Audio Live | cast.vz.gay';
      description =
        'Direktori publik episode podcast on-demand, feed RSS 2.0 terbuka, dan panggung siaran audio live interaktif di cast.vz.gay.';
    }
  } else if (view === 'dashboard') {
    title = `Dashboard Kelola Tautan & Kontrol Akses — ${meta.label} | vz.gay`;
    description =
      'Kelola visibilitas tautan Publik, Tidak Publik (Unlisted), dan Pribadi, rotasi slug anti-reuse (tombstone), serta kunci undangan sekali-pakai (?key=).';
  } else if (view === 'guide') {
    title = `Panduan Penggunaan & Privasi — ${meta.label} | vz.gay`;
    description =
      'Dokumentasi lengkap cara menggunakan VZ Talk (talk.vz.gay), VZ Room (room.vz.gay), dan VZ Cast (cast.vz.gay) beserta pengaturan izin perangkat opt-in dan kontrol akses.';
  } else if (view === 'changelog') {
    title = `Catatan Rilis & Pembaruan — ${meta.label} | vz.gay`;
    description =
      'Riwayat pembaruan fitur, keamanan slug tombstone anti-reuse, pertahanan Auth0 SSO, dan optimasi performa VZ Talk, Room & Cast.';
  }

  const robots = resolveRobotsMeta(view, episode ? episode.visibility : activeVisibility);
  const faviconUrl = `/api/app-icon.svg?app=${meta.key}&v=2`;
  const appleTouchIconUrl = `/pwa-icons/${meta.key}-180.png`;
  const manifestUrl = `/manifest.webmanifest?app=${meta.key}`;
  const ogImageUrl = `${origin}/api/og-card.svg?app=${encodeURIComponent(meta.key)}&title=${encodeURIComponent(
    title.replace(/\s*\|\s*.*$/, '')
  )}&subtitle=${encodeURIComponent(`${meta.label} · ${meta.domain}`)}`;

  const hreflangs = [
    { hreflang: 'id-ID', href: canonicalUrl },
    { hreflang: 'en-US', href: canonicalUrl },
    { hreflang: 'x-default', href: canonicalUrl },
  ];

  // Rich Schema.org JSON-LD (SoftwareApplication + BreadcrumbList + optional PodcastSeries/PodcastEpisode)
  const softwareAppLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'SoftwareApplication',
    name: meta.label,
    alternateName: `${meta.label} (${meta.domain})`,
    url: `https://${meta.domain}/`,
    applicationCategory: 'CommunicationApplication',
    operatingSystem: 'Web, Android, iOS, Windows, macOS, Linux',
    inLanguage: ['id-ID', 'en-US'],
    isAccessibleForFree: true,
    description,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'IDR',
    },
    publisher: {
      '@type': 'Organization',
      name: 'PT Galeri Langkah Bahagia Yuwana (galbay)',
      url: 'https://vz.gay',
    },
  };

  const breadcrumbItems: Array<Record<string, unknown>> = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Ekosistem vz.gay',
      item: 'https://vz.gay/services',
    },
    {
      '@type': 'ListItem',
      position: 2,
      name: meta.label,
      item: `https://${meta.domain}/`,
    },
  ];

  if (view === 'guide' || view === 'changelog' || (view === 'cast' && (episode || entityCode))) {
    breadcrumbItems.push({
      '@type': 'ListItem',
      position: 3,
      name: episode ? episode.title : view === 'guide' ? 'Panduan Penggunaan' : view === 'changelog' ? 'Changelog' : entityCode,
      item: canonicalUrl,
    });
  }

  const breadcrumbLd: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: breadcrumbItems,
  };

  const jsonLd: Array<Record<string, unknown>> = [softwareAppLd, breadcrumbLd];

  if (view === 'cast') {
    const podcastSeriesLd: Record<string, unknown> = {
      '@context': 'https://schema.org',
      '@type': 'PodcastSeries',
      name: 'VZ Cast — Direktori Podcast Ekosistem vz.gay',
      url: 'https://cast.vz.gay/',
      webFeed: 'https://cast.vz.gay/api/cast/rss.xml',
      inLanguage: 'id-ID',
      description: 'Katalog publik episode audio on-demand dan arsip diskusi siaran interaktif dari cast.vz.gay.',
    };
    jsonLd.push(podcastSeriesLd);

    if (episode && episode.visibility === 'public') {
      jsonLd.push({
        '@context': 'https://schema.org',
        '@type': 'PodcastEpisode',
        name: episode.title,
        description: episode.description,
        datePublished: episode.publishedAt,
        timeRequired: `PT${Math.max(1, Math.round(episode.durationSec / 60))}M`,
        url: `https://cast.vz.gay/e/${encodeURIComponent(episode.slug)}`,
        partOfSeries: {
          '@type': 'PodcastSeries',
          name: episode.showName,
          url: 'https://cast.vz.gay/',
        },
      });
    }
  }

  return {
    appIdentity: meta.key,
    title,
    description,
    keywords: SERVICE_KEYWORDS[meta.key],
    canonicalUrl,
    robots,
    themeColor: meta.color,
    faviconUrl,
    appleTouchIconUrl,
    manifestUrl,
    ogType,
    ogSiteName: `${meta.label} (${meta.domain})`,
    ogImageUrl,
    hreflangs,
    jsonLd,
  };
}

/**
 * Synchronizes browser DOM `<head>` tags in real time on route / subdomain / entity changes:
 * - `<title>`, `<meta name="description">`, `<meta name="keywords">`, `<meta name="robots">`
 * - Dynamic vector favicon (`<link rel="icon" type="image/svg+xml">`), `<link rel="shortcut icon">`, `<link rel="apple-touch-icon">`
 * - Dynamic per-subdomain `<link rel="manifest">`
 * - `<link rel="canonical">` and `<link rel="alternate" hreflang="...">`
 * - OpenGraph & Twitter card meta tags + Schema.org JSON-LD `<script type="application/ld+json">`
 */
export function applyClientSeoMetadata(seo: SeoMetadataPayload): void {
  if (typeof document === 'undefined') return;

  document.title = seo.title;

  const upsertMeta = (attr: 'name' | 'property', key: string, content: string) => {
    let el = document.head.querySelector(`meta[${attr}="${key}"]`) as HTMLMetaElement | null;
    if (!el) {
      el = document.createElement('meta');
      el.setAttribute(attr, key);
      document.head.appendChild(el);
    }
    el.setAttribute('content', content);
  };

  const upsertLink = (rel: string, attrs: Record<string, string>, selectorSuffix: string = '') => {
    let el = document.head.querySelector(`link[rel="${rel}"]${selectorSuffix}`) as HTMLLinkElement | null;
    if (!el) {
      el = document.createElement('link');
      el.setAttribute('rel', rel);
      document.head.appendChild(el);
    }
    for (const [k, v] of Object.entries(attrs)) {
      el.setAttribute(k, v);
    }
  };

  upsertMeta('name', 'description', seo.description);
  upsertMeta('name', 'keywords', seo.keywords);
  upsertMeta('name', 'robots', seo.robots);
  upsertMeta('name', 'apple-mobile-web-app-title', seo.ogSiteName.split(' ')[0] + ' ' + (seo.ogSiteName.split(' ')[1] || ''));

  upsertMeta('property', 'og:type', seo.ogType);
  upsertMeta('property', 'og:site_name', seo.ogSiteName);
  upsertMeta('property', 'og:title', seo.title);
  upsertMeta('property', 'og:description', seo.description);
  upsertMeta('property', 'og:url', seo.canonicalUrl);
  upsertMeta('property', 'og:image', seo.ogImageUrl);

  upsertMeta('name', 'twitter:card', 'summary_large_image');
  upsertMeta('name', 'twitter:title', seo.title);
  upsertMeta('name', 'twitter:description', seo.description);
  upsertMeta('name', 'twitter:image', seo.ogImageUrl);

  upsertLink('icon', { type: 'image/svg+xml', href: seo.faviconUrl });
  upsertLink('apple-touch-icon', { href: seo.appleTouchIconUrl });
  upsertLink('manifest', { href: seo.manifestUrl });
  upsertLink('canonical', { href: seo.canonicalUrl });

  for (const hl of seo.hreflangs) {
    upsertLink('alternate', { hreflang: hl.hreflang, href: hl.href }, `[hreflang="${hl.hreflang}"]`);
  }

  let ldScript = document.head.querySelector('script#vz-rtc-jsonld') as HTMLScriptElement | null;
  if (!ldScript) {
    ldScript = document.createElement('script');
    ldScript.id = 'vz-rtc-jsonld';
    ldScript.type = 'application/ld+json';
    document.head.appendChild(ldScript);
  }
  ldScript.textContent = JSON.stringify(seo.jsonLd);
}

/**
 * Injects SSR SEO metadata, vector favicons, hreflang links, OpenGraph tags,
 * and Schema.org JSON-LD into raw HTML (`index.html`) before sending from Cloudflare Worker or Express.
 */
export function injectSsrSeoIntoHtml(html: string, seo: SeoMetadataPayload): string {
  const safeTitle = escapeHtmlAttr(seo.title);
  const safeDesc = escapeHtmlAttr(seo.description);
  const safeKeywords = escapeHtmlAttr(seo.keywords);
  const safeRobots = escapeHtmlAttr(seo.robots);
  const safeCanonical = escapeHtmlAttr(seo.canonicalUrl);
  const safeFavicon = escapeHtmlAttr(seo.faviconUrl);
  const safeAppleIcon = escapeHtmlAttr(seo.appleTouchIconUrl);
  const safeManifest = escapeHtmlAttr(seo.manifestUrl);
  const safeOgImage = escapeHtmlAttr(seo.ogImageUrl);
  const safeSiteName = escapeHtmlAttr(seo.ogSiteName);

  const hreflangTags = seo.hreflangs
    .map((h) => `    <link rel="alternate" hreflang="${escapeHtmlAttr(h.hreflang)}" href="${escapeHtmlAttr(h.href)}" />`)
    .join('\n');

  const jsonLdScript = `<script id="vz-rtc-jsonld" type="application/ld+json">${JSON.stringify(seo.jsonLd).replace(
    /</g,
    '\\u003c'
  )}</script>`;

  let out = html
    .replace(/<title>[\s\S]*?<\/title>/i, `<title>${safeTitle}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      `<meta name="description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:title"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:title" content="${safeTitle}" />`
    )
    .replace(
      /<meta\s+property="og:description"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:description" content="${safeDesc}" />`
    )
    .replace(
      /<meta\s+property="og:site_name"\s+content="[^"]*"\s*\/?>/i,
      `<meta property="og:site_name" content="${safeSiteName}" />`
    );

  // Strip any existing static icon/manifest links in index.html to avoid duplicates
  out = out
    .replace(/<link\s+rel="(?:icon|apple-touch-icon|manifest|canonical)"[^>]*>\s*/gi, '');

  const injectedBlock = [
    `    <meta name="keywords" content="${safeKeywords}" />`,
    `    <meta name="robots" content="${safeRobots}" />`,
    `    <link rel="icon" type="image/svg+xml" href="${safeFavicon}" />`,
    `    <link rel="apple-touch-icon" href="${safeAppleIcon}" />`,
    `    <link rel="manifest" href="${safeManifest}" />`,
    `    <link rel="canonical" href="${safeCanonical}" />`,
    hreflangTags,
    `    <meta property="og:url" content="${safeCanonical}" />`,
    `    <meta property="og:image" content="${safeOgImage}" />`,
    `    <meta name="twitter:title" content="${safeTitle}" />`,
    `    <meta name="twitter:description" content="${safeDesc}" />`,
    `    <meta name="twitter:image" content="${safeOgImage}" />`,
    `    ${jsonLdScript}`,
  ].join('\n');

  return out.replace('</head>', `${injectedBlock}\n  </head>`);
}

/**
 * Generates `/robots.txt` tailored for Search Engines & AI Crawlers (GPTBot, ClaudeBot,
 * PerplexityBot, Google-Extended, Applebot-Extended) while strictly disallowing private/unlisted
 * call and meeting paths (`/dashboard`, `/c/`, `/r/`, and `?key=`).
 */
export function buildRobotsTxt(hostname: string): string {
  const cleanHost = (hostname || 'cast.vz.gay').trim().toLowerCase();
  const primaryOrigin = cleanHost.endsWith('.vz.gay') ? `https://${cleanHost}` : 'https://cast.vz.gay';

  return [
    '# VZ Talk, Room & Cast — Search Engine & AI Crawler Policy (vz.gay)',
    'User-agent: *',
    'Allow: /',
    'Allow: /guide',
    'Allow: /changelog',
    'Allow: /e/',
    'Allow: /api/cast/rss.xml',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Allow: /llvm.txt',
    'Allow: /llvm-full.txt',
    'Disallow: /dashboard',
    'Disallow: /c/',
    'Disallow: /r/',
    'Disallow: /rec/',
    'Disallow: /room/rec/',
    'Disallow: /*?key=*',
    'Disallow: /*&key=*',
    'Disallow: /api/links/',
    'Disallow: /ws/',
    '',
    '# AI Search & Answer Engine Crawlers (Explicitly Allowed on Public Pages & Cast Directory)',
    'User-agent: GPTBot',
    'Allow: /',
    'Allow: /e/',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Disallow: /dashboard',
    'Disallow: /c/',
    'Disallow: /r/',
    '',
    'User-agent: OAI-SearchBot',
    'Allow: /',
    'Allow: /e/',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Disallow: /dashboard',
    'Disallow: /c/',
    'Disallow: /r/',
    '',
    'User-agent: ClaudeBot',
    'Allow: /',
    'Allow: /e/',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Disallow: /dashboard',
    'Disallow: /c/',
    'Disallow: /r/',
    '',
    'User-agent: PerplexityBot',
    'Allow: /',
    'Allow: /e/',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Disallow: /dashboard',
    'Disallow: /c/',
    'Disallow: /r/',
    '',
    'User-agent: Google-Extended',
    'Allow: /',
    'Allow: /e/',
    'Allow: /llms.txt',
    'Allow: /llms-full.txt',
    'Disallow: /dashboard',
    'Disallow: /c/',
    'Disallow: /r/',
    '',
    'User-agent: Applebot-Extended',
    'Allow: /',
    'Allow: /e/',
    'Disallow: /dashboard',
    'Disallow: /c/',
    'Disallow: /r/',
    '',
    `Sitemap: ${primaryOrigin}/sitemap.xml`,
    'Sitemap: https://rtc.vz.gay/sitemap.xml',
    'Sitemap: https://talk.vz.gay/sitemap.xml',
    'Sitemap: https://room.vz.gay/sitemap.xml',
    'Sitemap: https://cast.vz.gay/sitemap.xml',
    '',
  ].join('\n');
}

/**
 * Generates multi-subdomain `/sitemap.xml` covering public landing pages, guide, changelog,
 * RSS feed, and all `visibility === 'public'` episodes on `cast.vz.gay`.
 */
export function buildMultiSubdomainSitemapXml(publicEpisodeSlugs: Array<{ slug: string; publishedAt?: string }>): string {
  const today = new Date().toISOString().slice(0, 10);
  const coreUrls: Array<{ loc: string; priority: string; changefreq: string; lastmod: string }> = [
    { loc: 'https://rtc.vz.gay/', priority: '1.0', changefreq: 'daily', lastmod: today },
    { loc: 'https://rtc.vz.gay/guide', priority: '0.8', changefreq: 'weekly', lastmod: today },
    { loc: 'https://rtc.vz.gay/changelog', priority: '0.7', changefreq: 'weekly', lastmod: today },
    { loc: 'https://talk.vz.gay/', priority: '1.0', changefreq: 'daily', lastmod: today },
    { loc: 'https://talk.vz.gay/guide', priority: '0.8', changefreq: 'weekly', lastmod: today },
    { loc: 'https://talk.vz.gay/changelog', priority: '0.7', changefreq: 'weekly', lastmod: today },
    { loc: 'https://room.vz.gay/', priority: '1.0', changefreq: 'daily', lastmod: today },
    { loc: 'https://room.vz.gay/guide', priority: '0.8', changefreq: 'weekly', lastmod: today },
    { loc: 'https://room.vz.gay/changelog', priority: '0.7', changefreq: 'weekly', lastmod: today },
    { loc: 'https://cast.vz.gay/', priority: '1.0', changefreq: 'hourly', lastmod: today },
    { loc: 'https://cast.vz.gay/guide', priority: '0.8', changefreq: 'weekly', lastmod: today },
    { loc: 'https://cast.vz.gay/changelog', priority: '0.7', changefreq: 'weekly', lastmod: today },
    { loc: 'https://cast.vz.gay/api/cast/rss.xml', priority: '0.9', changefreq: 'hourly', lastmod: today },
  ];

  for (const ep of publicEpisodeSlugs) {
    if (!ep.slug) continue;
    coreUrls.push({
      loc: `https://cast.vz.gay/e/${encodeURIComponent(ep.slug)}`,
      priority: '0.85',
      changefreq: 'weekly',
      lastmod: (ep.publishedAt || today).slice(0, 10),
    });
  }

  const itemsXml = coreUrls
    .map(
      (u) => `  <url>
    <loc>${escapeHtmlAttr(u.loc)}</loc>
    <lastmod>${escapeHtmlAttr(u.lastmod)}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`
    )
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${itemsXml}
</urlset>`;
}

/**
 * Generates `/llms.txt`, `/llms-full.txt`, `/llvm.txt`, and `/llvm-full.txt`
 * for AI crawler & LLM indexing (matching the VZ Desk / llmstxt.org specification).
 */
export function buildLlmsDiscoveryText(
  mode: 'concise' | 'full',
  publicEpisodes: Array<{ slug: string; title: string; showName: string; hostName: string; description: string }> = []
): string {
  const header = [
    '# VZ RTC (VZ Talk, VZ Room & VZ Cast) — Ekosistem Komunikasi Real-Time vz.gay',
    '',
    '> VZ RTC adalah paket komunikasi real-time 3-in-1 dari PT Galeri Langkah Bahagia Yuwana (galbay) di ekosistem vz.gay yang terdiri atas panggilan 1:1 privat (https://talk.vz.gay), konferensi video grup 100+ peserta (https://room.vz.gay), serta panggung siaran audio live dan direktori podcast publik RSS 2.0 (https://cast.vz.gay).',
    '',
    '## Subdomain Resmi & Layanan Inti',
    '- [VZ RTC — Beranda Ekosistem Terpadu](https://rtc.vz.gay/): Portal ringkasan ekosistem komunikasi real-time (Talk, Room, Cast) dan formulir gabung cepat.',
    '- [VZ Talk — Panggilan 1:1 Privat](https://talk.vz.gay/): Telepon suara & video 1 lawan 1 berlatensi rendah (WebRTC P2P + TURN relay) dengan verifikasi dua arah wajib Auth0 SSO (`accounts.vz.gay`).',
    '- [VZ Room — Konferensi Video 100+ Peserta](https://room.vz.gay/): Ruang rapat video grup berbasis SFU simulcast dengan dukungan nama panggilan tamu (Meet/Zoom hybrid), kode PIN rapat, Ruang Tunggu Host (Waiting Room), Allowlist Email SSO, serta kunci tautan sekali-pakai (`?key=pk_...`).',
    '- [VZ Cast — Direktori Podcast & Live Audio](https://cast.vz.gay/): Panggung diskusi audio interaktif (angkat tangan, giliran bicara Host/Co-Host/Speaker) dan katalog episode podcast on-demand dengan sindikasi terbuka [Podcast RSS 2.0](https://cast.vz.gay/api/cast/rss.xml).',
    '- [Panduan Penggunaan & Privasi](https://room.vz.gay/guide): Dokumentasi kontrol akses 3 tingkat (Publik, Tidak Publik/Unlisted, Pribadi) dan jaminan izin kamera/mikrofon opt-in.',
    '- [Catatan Rilis (Changelog)](https://room.vz.gay/changelog): Riwayat pembaruan produksi VZ Talk, Room & Cast.',
    '',
  ];

  if (mode === 'concise') {
    const episodeLines =
      publicEpisodes.length > 0
        ? [
            '## Episode Podcast Publik Terbaru (VZ Cast)',
            ...publicEpisodes
              .slice(0, 12)
              .map(
                (ep) =>
                  `- [${ep.title}](https://cast.vz.gay/e/${ep.slug}): ${ep.showName} oleh ${ep.hostName} — ${ep.description}`
              ),
            '',
          ]
        : [];
    return [...header, ...episodeLines].join('\n');
  }

  return [
    ...header,
    '## Arsitektur Keamanan, Privasi & Anti-Reuse Slug',
    '- **Izin Kamera & Mikrofon Opt-In 100%**: Browser tidak pernah meminta `getUserMedia` otomatis saat membuka halaman. Kamera dan mikrofon selalu mulai dalam kondisi nonaktif hingga pengguna menekan tombol aktifkan.',
    '- **Slug Acak 8 Karakter Case-Sensitive (`A-Z, a-z, 0-9`)**: Ruang kombinasi 62^8 (218,34 triliun) mencegah serangan tebak tautan (enumeration).',
    '- **Proteksi Anti-Reuse Permanen (Tombstone) & Pemulihan Khusus Pemilik Asli**: Setiap slug yang dicabut atau dirotasi disimpan sebagai tombstone permanen di Cloudflare D1 sehingga pengguna lain atau generator acak memiliki 0% peluang memakainya ulang. Pengunjung yang membuka slug bekas hanya melihat halaman 404 netral tanpa kebocoran riwayat tautan, sementara pemilik akun asli (terverifikasi via Auth0 SSO) dapat memulihkan custom slug miliknya.',
    '- **Kunci Undangan Berkuota (`?key=pk_...`)**: Penyelenggara dapat menerbitkan kunci akses sekali-pakai (1x) atau berkuota tertentu yang otomatis hangus saat kuota terpenuhi.',
    '- **Isolasi Sesi SSO Per Subdomain**: Setiap subdomain (`talk.vz.gay`, `room.vz.gay`, `cast.vz.gay`) menjaga isolasi sesi Auth0 masing-masing dengan sanitasi redirect satu-origin.',
    '',
    '## Direktori Episode Podcast Publik (cast.vz.gay)',
    ...(publicEpisodes.length > 0
      ? publicEpisodes.map(
          (ep) =>
            `- [${ep.title}](https://cast.vz.gay/e/${ep.slug}) (${ep.showName} · Host: ${ep.hostName}): ${ep.description}`
        )
      : ['- Katalog episode publik tersedia langsung di https://cast.vz.gay/ dan https://cast.vz.gay/api/cast/rss.xml']),
    '',
    '## Endpoint Penemuan & Integrasi Terbuka',
    '- Feed Podcast RSS 2.0: https://cast.vz.gay/api/cast/rss.xml',
    '- Peta Situs XML: https://cast.vz.gay/sitemap.xml',
    '- Dokumentasi AI Ringkas: https://cast.vz.gay/llms.txt (alias: https://cast.vz.gay/llvm.txt)',
    '- Dokumentasi AI Lengkap: https://cast.vz.gay/llms-full.txt (alias: https://cast.vz.gay/llvm-full.txt)',
    '',
  ].join('\n');
}
