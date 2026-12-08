import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Leaf,
  Monitor,
  PlusSquare,
  Radio,
  Share,
  Smartphone,
  Wind,
  X,
  Zap,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { usePwaInstall } from '../context/PwaInstallContext';

type OsGuideTab = 'windows_linux' | 'macos' | 'android' | 'ios';

export function PwaInstallGuideModal() {
  const { lang } = useAuth0Vz();
  const {
    guideOpen,
    closeGuide,
    guideAppKey,
    guideAppLabel,
    env,
    canPromptNative,
    isInstalled,
    isPwaActive,
    pwaVerifiedMode,
    setPwaVerifiedMode,
    triggerInstall,
  } = usePwaInstall();

  const [copiedUrl, setCopiedUrl] = useState(false);
  const [activeOsTab, setActiveOsTab] = useState<OsGuideTab>(() => {
    if (env.platform === 'ios') return 'ios';
    if (env.platform === 'android') return 'android';
    if (typeof navigator !== 'undefined' && /mac/i.test(navigator.userAgent)) return 'macos';
    return 'windows_linux';
  });

  useEffect(() => {
    if (!guideOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeGuide();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [guideOpen, closeGuide]);

  if (!guideOpen) return null;

  const isId = lang === 'id';
  const currentUrl = typeof window !== 'undefined' ? window.location.origin : 'https://room.vz.gay';

  const handleCopyUrl = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(currentUrl).catch(() => {});
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    }
  };

  const title = isId ? `Pasang ${guideAppLabel} sebagai Aplikasi PWA` : `Install ${guideAppLabel} as PWA App`;

  const pwaBenefits = [
    {
      icon: Leaf,
      title: isId ? 'Telemetri Hijau VZ Green Eksklusif' : 'Exclusive VZ Green Eco-Telemetry',
      desc: isId
        ? 'Hitung otomatis penghematan emisi perjalanan (kg CO₂e) dan jejak energi rapat virtual langsung di VZ Room & VZ Cast.'
        : 'Automatically calculate avoided commute emissions (kg CO₂e) and virtual meeting footprint in VZ Room & VZ Cast.',
    },
    {
      icon: Wind,
      title: isId ? 'Grid Listrik PLN & Kualitas Udara Open-Meteo' : 'PLN Grid Carbon & Open-Meteo Air Quality',
      desc: isId
        ? 'Pantau intensitas karbon grid listrik Indonesia (JAMALI, Sumatera, Kalimantan, dll.) beserta CO₂ ppm & US AQI lokal.'
        : 'Track Indonesian grid carbon intensity alongside live Open-Meteo local CO₂ ppm and US AQI.',
    },
    {
      icon: Radio,
      title: isId ? 'Diagnostik Codec & Pita Lebar WebRTC' : 'WebRTC Codec & Bandwidth Diagnostics',
      desc: isId
        ? 'Pantau efisiensi audio Opus/VP9 dan penghematan bandwidth saat mengaktifkan mode hemat audio.'
        : 'Monitor Opus/VP9 codec efficiency and bandwidth savings when switching to audio-only mode.',
    },
    {
      icon: Zap,
      title: isId ? 'Jendela Mandiri & Cepat Tanpa Bilah Browser' : 'Fast Standalone Window',
      desc: isId
        ? 'Luncurkan VZ Talk, VZ Room, dan VZ Cast langsung dari layar beranda atau Dock dengan ikon subdomain resmi.'
        : 'Launch VZ Talk, VZ Room, and VZ Cast directly from your home screen or Dock with official subdomain icons.',
    },
  ];

  const osTabs: Array<{ id: OsGuideTab; label: string }> = [
    { id: 'windows_linux', label: 'Windows & Linux' },
    { id: 'macos', label: 'macOS' },
    { id: 'android', label: 'Android' },
    { id: 'ios', label: 'iOS / iPadOS' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-guide-modal-title"
      data-testid="pwa-install-guide-modal"
      onClick={closeGuide}
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] text-slate-900 dark:text-slate-100 overflow-hidden shadow-2xl my-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#232732]">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={`/api/app-icon.svg?app=${guideAppKey}&v=2`}
              alt={`Ikon ${guideAppLabel}`}
              className="w-10 h-10 rounded-xl shrink-0"
            />
            <div className="min-w-0">
              <h2 id="pwa-guide-modal-title" className="font-display text-base font-bold truncate">
                {title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {isId
                  ? 'Buka Telemetri Hijau VZ Green & Diagnostik WebRTC eksklusif mode aplikasi terpasang'
                  : 'Unlock VZ Green Eco-Telemetry & WebRTC Diagnostics exclusively in installed PWA mode'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeGuide}
            aria-label={isId ? 'Tutup panduan pasang' : 'Close install guide'}
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1A1E28] transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5 text-sm max-h-[82vh] overflow-y-auto">
          {/* 4 Exclusive PWA Benefits */}
          <div className="space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              {isId ? '4 Benefit Eksklusif Mode Aplikasi PWA' : '4 Exclusive PWA Mode Benefits'}
            </div>
            <div className="grid sm:grid-cols-2 gap-2.5">
              {pwaBenefits.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-3 space-y-1"
                  >
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                      <Icon className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>{item.title}</span>
                    </div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">{item.desc}</p>
                  </div>
                );
              })}
            </div>
          </div>

          {canPromptNative && !isInstalled && (
            <button
              type="button"
              onClick={() => void triggerInstall(guideAppLabel, guideAppKey)}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>{isId ? `Pasang ${guideAppLabel} Sekarang (1-Klik)` : `Install ${guideAppLabel} Now (1-Click)`}</span>
            </button>
          )}

          {env.isInIframe && (
            <div className="rounded-lg border border-blue-500/25 bg-blue-600/8 px-3.5 py-3 text-xs text-slate-700 dark:text-slate-300 space-y-2">
              <p className="leading-relaxed">
                {isId
                  ? 'Browser menonaktifkan prompt instalasi otomatis di dalam iframe pratinjau. Buka URL ini di tab browser penuh untuk instalasi 1 klik, atau aktifkan pratinjau Mode PWA di bawah.'
                  : 'Browsers block native install prompts inside preview iframes. Open this URL in a full browser tab, or enable PWA mode verification below.'}
              </p>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-blue-500/30 bg-white dark:bg-[#0D1017] text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-[#161B26] transition-colors cursor-pointer"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? (isId ? 'Tautan Tersalin' : 'URL Copied') : (isId ? 'Salin Tautan Situs' : 'Copy App URL')}</span>
              </button>
            </div>
          )}

          {/* 4-OS Tabbed Manual Install Guide */}
          <div className="space-y-3">
            <div
              role="tablist"
              aria-label="Panduan pemasangan berdasarkan sistem operasi"
              className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#232732]"
            >
              {osTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeOsTab === tab.id}
                  data-testid={`pwa-os-tab-${tab.id}`}
                  onClick={() => setActiveOsTab(tab.id)}
                  className={`px-2 py-1.5 rounded-md text-[11px] font-semibold transition-colors cursor-pointer ${
                    activeOsTab === tab.id
                      ? 'bg-white dark:bg-[#1E2330] text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activeOsTab === 'ios' && (
              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <Share className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Buka <strong>Safari</strong> di iPhone / iPad, lalu ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <PlusSquare className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Ketuk <strong>Tambah</strong>, lalu buka aplikasi {guideAppLabel} dari Layar Utama untuk mengaktifkan Telemetri Hijau VZ Green.
                  </span>
                </li>
              </ol>
            )}

            {activeOsTab === 'android' && (
              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <Smartphone className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Buka di <strong>Chrome / Edge / Samsung Internet</strong>, lalu ketuk ikon menu titik tiga <strong>⋮</strong> di kanan atas.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Download className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Pilih <strong>Instal aplikasi</strong> atau <strong>Tambahkan ke layar utama</strong>, lalu konfirmasi <strong>Instal</strong>.
                  </span>
                </li>
              </ol>
            )}

            {activeOsTab === 'macos' && (
              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <Monitor className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Di <strong>Safari (macOS Sonoma+)</strong>: klik menu <strong>File → Add to Dock…</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Download className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Di <strong>Chrome / Edge / Brave</strong>: klik ikon <strong>Instal</strong> di ujung kanan bilah alamat lalu klik <strong>Instal</strong>.
                  </span>
                </li>
              </ol>
            )}

            {activeOsTab === 'windows_linux' && (
              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-300">
                <li className="flex items-start gap-2.5">
                  <Monitor className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Di <strong>Chrome / Edge / Brave</strong>: klik ikon <strong>Pasang Aplikasi (Install)</strong> di sisi kanan bilah alamat, atau menu <strong>⋮ → Simpan dan bagikan → Instal {guideAppLabel}</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <Download className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                  <span>
                    Konfirmasi <strong>Instal</strong>. Aplikasi terbuka mandiri dengan ikon subdomain resmi &amp; fitur eksklusif PWA otomatis aktif.
                  </span>
                </li>
              </ol>
            )}
          </div>

          {/* Interactive PWA Mode Verification Toggle (for users who installed or want to unlock/verify telemetry immediately) */}
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/6 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                {isPwaActive
                  ? 'Mode Eksklusif PWA Aktif'
                  : 'Sudah Terpasang atau Ingin Menguji Mode PWA?'}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                {isInstalled
                  ? 'Terdeteksi otomatis sebagai aplikasi PWA mandiri (standalone).'
                  : 'Aktifkan verifikasi Mode PWA untuk membuka bilah Telemetri Hijau VZ Green di VZ Room & VZ Cast.'}
              </p>
            </div>
            {!isInstalled && (
              <button
                type="button"
                data-testid="pwa-verify-mode-toggle"
                onClick={() => setPwaVerifiedMode(!pwaVerifiedMode)}
                className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  pwaVerifiedMode
                    ? 'border border-emerald-500/40 bg-white dark:bg-[#11141B] text-emerald-700 dark:text-emerald-300'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white'
                }`}
              >
                {pwaVerifiedMode ? 'Nonaktifkan Mode PWA' : 'Aktifkan Mode PWA'}
              </button>
            )}
          </div>

          <div className="pt-1 flex justify-end">
            <button
              type="button"
              onClick={closeGuide}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              {isId ? 'Tutup' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
