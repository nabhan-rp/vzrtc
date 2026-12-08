import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  ExternalLink,
  Globe,
  KeyRound,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  EmbedDeveloperPolicySummary,
  EmbedDomainPolicy,
  EmbedSiteToken,
  EmbedStageConfig,
  EmbedTargetType,
} from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import {
  buildEmbedIframeSnippet,
  buildEmbedUrl,
  buildFrameAncestorsCspHeader,
  parseAllowedDomainsInput,
} from '../utils/embedIntegration';
import { isProductionVzHost } from '../utils/routing';

export interface EmbedCodeGeneratorPanelProps {
  targetType: EmbedTargetType;
  slug: string;
  title: string;
  compactHeader?: boolean;
}

const TARGET_LABEL_MAP: Record<EmbedTargetType, string> = {
  room: 'Siaran OBS Studio & VZ Room Live',
  cast_live: 'VZ Cast Live Space',
  cast_episode: 'Episode Podcast VZ Cast',
  recording: 'Rekaman Cloud 7 Hari VZ Room',
};

export const EmbedCodeGeneratorPanel: React.FC<EmbedCodeGeneratorPanelProps> = ({
  targetType,
  slug,
  title,
  compactHeader = false,
}) => {
  const { authFetch, isAuthenticated } = useAuth0Vz();
  const [config, setConfig] = useState<EmbedStageConfig | null>(null);
  const [devPolicy, setDevPolicy] = useState<EmbedDeveloperPolicySummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creatingToken, setCreatingToken] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Security & policy form state
  const [enabled, setEnabled] = useState(true);
  const [domainPolicy, setDomainPolicy] = useState<EmbedDomainPolicy>('any');
  const [allowedDomainsText, setAllowedDomainsText] = useState('');
  const [requireEmbedKey, setRequireEmbedKey] = useState(false);
  const [allowGuestInteraction, setAllowGuestInteraction] = useState(true);

  // Snippet appearance options
  const supportsInteractivePanels = targetType === 'room' || targetType === 'cast_live';
  const [showChat, setShowChat] = useState(supportsInteractivePanels);
  const [showPolls, setShowPolls] = useState(targetType === 'room');
  const [showQa, setShowQa] = useState(targetType === 'room');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [responsive, setResponsive] = useState(true);
  const [fixedWidth, setFixedWidth] = useState(960);
  const [fixedHeight, setFixedHeight] = useState(540);
  const [selectedTokenId, setSelectedTokenId] = useState<string>('');

  // New per-site token creation form
  const [newTokenLabel, setNewTokenLabel] = useState('');
  const [newTokenDomain, setNewTokenDomain] = useState('');
  const [newTokenQuotaMode, setNewTokenQuotaMode] = useState<'unlimited' | '1' | '5' | '10' | 'custom'>('unlimited');
  const [newTokenCustomQuota, setNewTokenCustomQuota] = useState('25');

  const embedAuthFetch = useCallback(
    (url: string, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      if (
        !isAuthenticated &&
        typeof window !== 'undefined' &&
        !isProductionVzHost(window.location.hostname)
      ) {
        headers.set('x-vz-dev-sub', 'local-obs-host');
        headers.set('x-vz-dev-name', 'Host Lokal VZ RTC');
      }
      return authFetch(url, { ...init, headers });
    },
    [authFetch, isAuthenticated]
  );

  const hydrateFromConfig = useCallback((cfg: EmbedStageConfig) => {
    setConfig(cfg);
    setEnabled(cfg.enabled);
    setDomainPolicy(cfg.domainPolicy);
    setAllowedDomainsText((cfg.allowedDomains || []).join('\n'));
    setRequireEmbedKey(cfg.requireEmbedKey);
    setAllowGuestInteraction(cfg.allowGuestInteraction);
    setShowChat(cfg.defaultShowChat);
    setShowPolls(cfg.defaultShowPolls);
    setShowQa(cfg.defaultShowQa);
    const firstActive = (cfg.tokens || []).find((t) => !t.revokedAt);
    setSelectedTokenId((prev) => {
      if (prev && (cfg.tokens || []).some((t) => t.id === prev && !t.revokedAt)) {
        return prev;
      }
      return firstActive?.id || '';
    });
  }, []);

  const loadConfig = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setError(null);
    try {
      const res = await embedAuthFetch(
        `/api/embed/config/${encodeURIComponent(targetType)}/${encodeURIComponent(slug)}`
      );
      const data = (await res.json().catch(() => ({}))) as {
        config?: EmbedStageConfig;
        devPolicy?: EmbedDeveloperPolicySummary;
        error?: string;
      };
      if (!res.ok || !data.config) {
        setError(data.error || 'Gagal memuat konfigurasi penyematan web.');
        return;
      }
      if (data.devPolicy) setDevPolicy(data.devPolicy);
      hydrateFromConfig(data.config);
    } catch {
      setError('Tidak dapat terhubung ke server konfigurasi embed.');
    } finally {
      setLoading(false);
    }
  }, [embedAuthFetch, hydrateFromConfig, slug, targetType]);

  useEffect(() => {
    loadConfig();
  }, [loadConfig]);

  const handleSavePolicy = async () => {
    setSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const parsedDomains = parseAllowedDomainsInput(allowedDomainsText);
      const res = await embedAuthFetch(
        `/api/embed/config/${encodeURIComponent(targetType)}/${encodeURIComponent(slug)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            enabled,
            domainPolicy,
            allowedDomains: parsedDomains,
            requireEmbedKey,
            allowGuestInteraction,
            defaultShowChat: showChat,
            defaultShowPolls: showPolls,
            defaultShowQa: showQa,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        config?: EmbedStageConfig;
        devPolicy?: EmbedDeveloperPolicySummary;
        error?: string;
      };
      if (!res.ok || !data.config) {
        setError(data.error || 'Gagal menyimpan kebijakan penyematan.');
        return;
      }
      if (data.devPolicy) setDevPolicy(data.devPolicy);
      hydrateFromConfig(data.config);
      setFeedback('Kebijakan penyematan & header keamanan domain berhasil disimpan.');
    } catch {
      setError('Gagal menghubungi server saat menyimpan kebijakan embed.');
    } finally {
      setSaving(false);
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreatingToken(true);
    setError(null);
    setFeedback(null);
    try {
      const maxUses =
        newTokenQuotaMode === 'unlimited'
          ? null
          : newTokenQuotaMode === 'custom'
            ? Math.max(1, Number(newTokenCustomQuota) || 1)
            : Number(newTokenQuotaMode);

      const res = await embedAuthFetch(
        `/api/embed/config/${encodeURIComponent(targetType)}/${encodeURIComponent(slug)}/tokens`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            label: newTokenLabel.trim() || 'Situs Partner',
            allowedDomain: newTokenDomain.trim(),
            maxUses,
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        token?: EmbedSiteToken;
        config?: EmbedStageConfig;
        error?: string;
      };
      if (!res.ok || !data.config || !data.token) {
        setError(data.error || 'Gagal menerbitkan token embed baru.');
        return;
      }
      setConfig(data.config);
      setSelectedTokenId(data.token.id);
      setNewTokenLabel('');
      setNewTokenDomain('');
      setFeedback(`Token embed "${data.token.label}" berhasil diterbitkan dan langsung dipilih untuk kode iframe.`);
    } catch {
      setError('Gagal menghubungi server saat menerbitkan token embed.');
    } finally {
      setCreatingToken(false);
    }
  };

  const handleRevokeToken = async (tokenId: string) => {
    setRevokingId(tokenId);
    setError(null);
    setFeedback(null);
    try {
      const res = await embedAuthFetch(
        `/api/embed/config/${encodeURIComponent(targetType)}/${encodeURIComponent(slug)}/tokens/${encodeURIComponent(tokenId)}`,
        { method: 'DELETE' }
      );
      const data = (await res.json().catch(() => ({}))) as {
        config?: EmbedStageConfig;
        error?: string;
      };
      if (!res.ok || !data.config) {
        setError(data.error || 'Gagal mencabut token embed.');
        return;
      }
      setConfig(data.config);
      setSelectedTokenId((prev) =>
        prev === tokenId ? (data.config?.tokens || []).find((t) => !t.revokedAt)?.id || '' : prev
      );
      setFeedback('Token embed telah dicabut. Situs yang memakai token tersebut tidak lagi dapat memuat pemutar.');
    } catch {
      setError('Gagal menghubungi server saat mencabut token.');
    } finally {
      setRevokingId(null);
    }
  };

  const activeTokens = useMemo(
    () => (config?.tokens || []).filter((t) => !t.revokedAt),
    [config]
  );
  const revokedTokens = useMemo(
    () => (config?.tokens || []).filter((t) => Boolean(t.revokedAt)),
    [config]
  );
  const selectedToken = useMemo(
    () => activeTokens.find((t) => t.id === selectedTokenId) || null,
    [activeTokens, selectedTokenId]
  );

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://room.vz.gay';
  const hostname = typeof window !== 'undefined' ? window.location.hostname : 'room.vz.gay';

  const embedUrl = useMemo(
    () =>
      buildEmbedUrl({
        origin,
        hostname,
        targetType,
        slug,
        embedKey: selectedToken?.token || undefined,
        showChat: supportsInteractivePanels ? showChat : false,
        showPolls: targetType === 'room' ? showPolls : false,
        showQa: targetType === 'room' ? showQa : false,
        theme,
      }),
    [
      hostname,
      origin,
      selectedToken?.token,
      showChat,
      showPolls,
      showQa,
      slug,
      supportsInteractivePanels,
      targetType,
      theme,
    ]
  );

  const iframeSnippet = useMemo(
    () =>
      buildEmbedIframeSnippet({
        embedUrl,
        title: title || TARGET_LABEL_MAP[targetType],
        responsive,
        width: fixedWidth,
        height: fixedHeight,
      }),
    [embedUrl, fixedHeight, fixedWidth, responsive, targetType, title]
  );

  const previewCspHeader = useMemo(
    () =>
      buildFrameAncestorsCspHeader(
        {
          domainPolicy,
          allowedDomains: parseAllowedDomainsInput(allowedDomainsText),
          tokens: config?.tokens || [],
        },
        devPolicy
          ? {
              allowedDomains: devPolicy.globalAllowedDomains,
              disallowedDomains: [],
            }
          : null
      ),
    [allowedDomainsText, config?.tokens, devPolicy, domainPolicy]
  );

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2000);
    } catch {
      setError('Gagal menyalin ke clipboard browser.');
    }
  };

  return (
    <div className="space-y-5 text-slate-900 dark:text-slate-100">
      {!compactHeader && (
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              <Code2 className="h-4 w-4" />
              <span>Universal Web Embed ({TARGET_LABEL_MAP[targetType]})</span>
            </div>
            <h3 className="mt-1 text-base font-semibold text-slate-900 dark:text-white">
              Sematkan ke Situs Web Eksternal (&lt;iframe&gt;)
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Tempel pemutar siaran langsung OBS, VZ Room, VZ Cast, atau rekaman ini ke blog, portal kampus, atau situs komunitas Anda dengan kontrol keamanan domain dan token per situs.
            </p>
          </div>
          <button
            type="button"
            onClick={loadConfig}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Muat Ulang
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200">
          {error}
        </div>
      )}
      {feedback && (
        <div className="rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 px-3.5 py-2.5 text-xs text-emerald-800 dark:text-emerald-200">
          {feedback}
        </div>
      )}

      {/* 1. Security Policy: Domain Allowlist & Per-Site Token Gate */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              1. Kebijakan Keamanan Domain &amp; Token Embed
            </h4>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Aktifkan Penyematan Web
          </label>
        </div>

        {/* Developer Global Domain Allowlist / Disallowlist Notice */}
        <div
          data-testid="embed-dev-policy-banner"
          className="rounded-lg border border-indigo-200/80 dark:border-indigo-900/60 bg-indigo-50/60 dark:bg-indigo-950/30 px-3.5 py-2.5 text-[11px] text-slate-700 dark:text-slate-300 space-y-1"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-indigo-800 dark:text-indigo-300">
              Kebijakan Domain Global Developer (Cloudflare Workers Secrets / Vars)
            </span>
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              EMBED_ALLOWED_DOMAINS · EMBED_DISALLOWED_DOMAINS
            </span>
          </div>
          {devPolicy && (devPolicy.hasGlobalAllowlist || devPolicy.hasGlobalDisallowlist) ? (
            <div className="space-y-1">
              {devPolicy.hasGlobalAllowlist && (
                <p>
                  <strong>Allowlist Global Aktif:</strong> Hanya domain{' '}
                  <code className="font-mono text-[10px] px-1 py-0.5 rounded bg-white/80 dark:bg-slate-900">
                    {devPolicy.globalAllowedDomains.join(', ')}
                  </code>{' '}
                  yang diizinkan oleh developer untuk menyematkan konten ini.
                </p>
              )}
              {devPolicy.hasGlobalDisallowlist && (
                <p>
                  <strong>Disallowlist Global Aktif:</strong> {devPolicy.globalDisallowedCount} pola domain diblokir
                  secara global oleh administrator/developer melalui Cloudflare Workers Secret (tidak dapat dibuka oleh
                  pengaturan tautan individu).
                </p>
              )}
            </div>
          ) : (
            <p className="text-slate-600 dark:text-slate-400">
              Belum ada pembatasan domain global di server. Developer dapat mengaturnya kapan saja melalui Cloudflare
              Workers Secrets (<code className="font-mono text-[10px]">EMBED_ALLOWED_DOMAINS</code> /{' '}
              <code className="font-mono text-[10px]">EMBED_DISALLOWED_DOMAINS</code>), sedangkan Anda tetap bebas
              mengatur allowlist per tautan dan token <code className="font-mono text-[10px]">?embed_key=</code> di bawah.
            </p>
          )}
        </div>

        {/* Domain Policy Selector */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setDomainPolicy('any')}
            className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
              domainPolicy === 'any'
                ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <Globe className="h-4 w-4 mt-0.5 shrink-0 text-indigo-600 dark:text-indigo-400" />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Semua Situs Web (*)
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                Bebas disematkan di blog, portal, atau CMS mana pun.
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => setDomainPolicy('allowlist')}
            className={`flex items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
              domainPolicy === 'allowlist'
                ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 hover:border-slate-300 dark:hover:border-slate-700'
            }`}
          >
            <Lock className="h-4 w-4 mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Daftar Domain Diizinkan (Allowlist)
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                Hanya domain tertentu yang diizinkan memuat iframe (CSP frame-ancestors).
              </div>
            </div>
          </button>
        </div>

        {domainPolicy === 'allowlist' && (
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Daftar Domain Diizinkan (pisahkan koma atau baris baru, dukung wildcard <code className="font-mono text-[11px]">*.domain.id</code>)
            </label>
            <textarea
              rows={3}
              value={allowedDomainsText}
              onChange={(e) => setAllowedDomainsText(e.target.value)}
              placeholder={'portal.kampus.ac.id\n*.komunitas.id\nlocalhost:3000'}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>
        )}

        {/* Require Per-Site Embed Token & Guest Interaction toggles */}
        <div
          className={`grid grid-cols-1 ${
            supportsInteractivePanels ? 'sm:grid-cols-2' : ''
          } gap-3 pt-1`}
        >
          <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 p-3 cursor-pointer">
            <input
              type="checkbox"
              data-testid="embed-require-key-toggle"
              checked={requireEmbedKey}
              onChange={(e) => setRequireEmbedKey(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            <div>
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                Wajibkan Token Embed per Situs (?embed_key=)
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                Setiap situs web wajib memakai kunci khusus yang Anda terbitkan (mendukung kuota 1x/Nx pakai &amp; pencabutan per situs).
              </div>
            </div>
          </label>

          {supportsInteractivePanels && (
            <label className="flex items-start gap-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50 p-3 cursor-pointer">
              <input
                type="checkbox"
                checked={allowGuestInteraction}
                onChange={(e) => setAllowGuestInteraction(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
              />
              <div>
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Izinkan Interaksi Penonton Embed
                </div>
                <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                  Penonton dapat mengirim obrolan publik, reaksi emoji, suara polling, dan pertanyaan Q&amp;A tanpa membuka kamera/mikrofon.
                </div>
              </div>
            </label>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800">
          <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate max-w-full">
            CSP Aktif: <span className="text-slate-800 dark:text-slate-200">{previewCspHeader}</span>
          </div>
          <button
            type="button"
            onClick={handleSavePolicy}
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 px-3.5 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-50"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {saving ? 'Menyimpan...' : 'Simpan Kebijakan Embed'}
          </button>
        </div>
      </section>

      {/* 2. Per-Site Embed Token Management (?embed_key=) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
              2. Token Embed Khusus per Situs Web (?embed_key=)
            </h4>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-slate-600 dark:text-slate-400">
            {activeTokens.length} aktif · {revokedTokens.length} dicabut
          </span>
        </div>

        <form onSubmit={handleCreateToken} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-4 space-y-1">
            <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Label Situs / Mitra
            </label>
            <input
              type="text"
              value={newTokenLabel}
              onChange={(e) => setNewTokenLabel(e.target.value)}
              placeholder="Mis. Portal Kampus / Blog Komunitas"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="md:col-span-3 space-y-1">
            <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Domain Terikat (Opsional)
            </label>
            <input
              type="text"
              value={newTokenDomain}
              onChange={(e) => setNewTokenDomain(e.target.value)}
              placeholder="portal.kampus.ac.id"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <div className="md:col-span-3 space-y-1">
            <label className="block text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Kuota Pemakaian
            </label>
            <div className="flex gap-1.5">
              <select
                value={newTokenQuotaMode}
                onChange={(e) =>
                  setNewTokenQuotaMode(e.target.value as 'unlimited' | '1' | '5' | '10' | 'custom')
                }
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:border-indigo-500 focus:outline-none"
              >
                <option value="unlimited">Tak Terbatas</option>
                <option value="1">Sekali Pakai (1x)</option>
                <option value="5">5x Pakai</option>
                <option value="10">10x Pakai</option>
                <option value="custom">Kustom...</option>
              </select>
              {newTokenQuotaMode === 'custom' && (
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={newTokenCustomQuota}
                  onChange={(e) => setNewTokenCustomQuota(e.target.value)}
                  className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                />
              )}
            </div>
          </div>

          <div className="md:col-span-2">
            <button
              type="submit"
              data-testid="embed-create-token-btn"
              disabled={creatingToken}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              {creatingToken ? 'Membuat...' : 'Terbitkan'}
            </button>
          </div>
        </form>

        {activeTokens.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3.5 py-3 text-xs text-slate-600 dark:text-slate-400">
            Belum ada token embed aktif.{' '}
            {requireEmbedKey
              ? 'Terbitkan minimal satu token di atas agar kode iframe memiliki ?embed_key= yang sah.'
              : 'Anda dapat menerbitkan token kapan saja untuk membatasi penyematan per situs mitra.'}
          </div>
        ) : (
          <div className="space-y-2">
            {activeTokens.map((tok) => {
              const isSelected = selectedTokenId === tok.id;
              const isExhausted = tok.maxUses !== null && tok.usedCount >= tok.maxUses;
              return (
                <div
                  key={tok.id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs ${
                    isSelected
                      ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/35'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/50'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900 dark:text-white">{tok.label}</span>
                      {tok.allowedDomain && (
                        <span className="font-mono text-[11px] text-amber-700 dark:text-amber-300">
                          [{tok.allowedDomain}]
                        </span>
                      )}
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isExhausted
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Dipakai: {tok.usedCount} / {tok.maxUses === null ? '∞' : `${tok.maxUses}x`}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {tok.token}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => setSelectedTokenId(isSelected ? '' : tok.id)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {isSelected ? 'Dipakai di Snippet' : 'Pilih untuk Snippet'}
                    </button>
                    <button
                      type="button"
                      onClick={() => copyText(`tok-${tok.id}`, tok.token)}
                      className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
                      title="Salin nilai token"
                    >
                      {copiedId === `tok-${tok.id}` ? (
                        <Check className="h-3.5 w-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={revokingId === tok.id}
                      onClick={() => handleRevokeToken(tok.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2 py-1 text-[11px] font-medium text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 disabled:opacity-50"
                    >
                      <Trash2 className="h-3 w-3" />
                      Cabut
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 3. Player Layout Options & Generated <iframe> HTML Code */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-4 space-y-3.5">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          <h4 className="text-sm font-semibold text-slate-900 dark:text-white">
            3. Opsi Panel &amp; Kode HTML &lt;iframe&gt; Siap Tempel
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          {supportsInteractivePanels && (
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showChat}
                onChange={(e) => setShowChat(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
              />
              <span>Panel Obrolan Publik</span>
            </label>
          )}
          {targetType === 'room' && (
            <>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showPolls}
                  onChange={(e) => setShowPolls(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                />
                <span>Polling &amp; Kuis</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showQa}
                  onChange={(e) => setShowQa(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                />
                <span>Panel Q&amp;A</span>
              </label>
            </>
          )}
          <div className="flex items-center gap-1.5">
            <span className="text-slate-600 dark:text-slate-400">Tema:</span>
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value === 'light' ? 'light' : 'dark')}
              className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs"
            >
              <option value="dark">Gelap</option>
              <option value="light">Terang</option>
            </select>
          </div>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={responsive}
              onChange={(e) => setResponsive(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
            />
            <span>Responsif 16:9</span>
          </label>
          {!responsive && (
            <div className="flex items-center gap-1.5 font-mono text-[11px]">
              <input
                type="number"
                min={320}
                max={1920}
                value={fixedWidth}
                onChange={(e) => setFixedWidth(Number(e.target.value) || 960)}
                className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-0.5"
              />
              <span>x</span>
              <input
                type="number"
                min={200}
                max={1080}
                value={fixedHeight}
                onChange={(e) => setFixedHeight(Number(e.target.value) || 540)}
                className="w-16 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-1.5 py-0.5"
              />
            </div>
          )}
        </div>

        {requireEmbedKey && !selectedToken && (
          <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            Mode wajib token aktif, tetapi belum ada token yang dipilih. Terbitkan atau pilih salah satu token di langkah 2 agar kode iframe menyertakan parameter <code className="font-mono">embed_key</code>.
          </div>
        )}

        <div className="space-y-1.5">
          <textarea
            readOnly
            rows={4}
            data-testid="embed-iframe-snippet"
            value={iframeSnippet}
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-950 px-3 py-2.5 font-mono text-[11px] leading-relaxed text-emerald-300 focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => copyText('snippet', iframeSnippet)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-white px-3.5 py-1.5 text-xs font-semibold text-white dark:text-slate-950 hover:opacity-90"
              >
                {copiedId === 'snippet' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400 dark:text-emerald-600" />
                    Kode HTML Disalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Salin Kode &lt;iframe&gt;
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => copyText('embed-url', embedUrl)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {copiedId === 'embed-url' ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    URL Disalin
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Salin URL Pemutar
                  </>
                )}
              </button>
            </div>

            <a
              href={embedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/40 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 dark:hover:bg-indigo-900/50"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Pratinjau Pemutar Embed
            </a>
          </div>
        </div>
      </section>
    </div>
  );
};
