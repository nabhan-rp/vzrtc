import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  Monitor,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { usePwaInstall } from '../context/PwaInstallContext';

export function PwaInstallGuideModal() {
  const { lang } = useAuth0Vz();
  const { guideOpen, closeGuide, guideAppKey, guideAppLabel, env } = usePwaInstall();
  const [copiedUrl, setCopiedUrl] = useState(false);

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

  const title = isId ? `Pasang ${guideAppLabel} ke Perangkat` : `Install ${guideAppLabel} App`;
  const subtitle =
    env.platform === 'ios'
      ? isId
        ? 'Ikuti langkah berikut di Safari iPhone / iPad'
        : 'Follow these steps in Safari on iPhone / iPad'
      : env.platform === 'android'
        ? isId
          ? 'Pasang langsung ke layar beranda Android Anda'
          : 'Install directly to your Android home screen'
        : isId
          ? 'Pasang sebagai aplikasi mandiri di desktop Anda'
          : 'Install as a standalone desktop app';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pwa-guide-modal-title"
      onClick={closeGuide}
    >
      <div
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] text-slate-900 dark:text-slate-100 overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-[#232732]">
          <div className="flex items-center gap-3 min-w-0">
            <img
              src={`/api/app-icon.svg?app=${guideAppKey}&v=2`}
              alt={`Ikon ${guideAppLabel}`}
              className="w-9 h-9 rounded-lg shrink-0"
            />
            <div className="min-w-0">
              <h2 id="pwa-guide-modal-title" className="font-display text-sm font-semibold truncate">
                {title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">{subtitle}</p>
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

        <div className="p-5 space-y-5 text-sm">
          {env.isInIframe && (
            <div className="rounded-lg border border-blue-500/25 bg-blue-600/8 px-3.5 py-3 text-xs text-slate-700 dark:text-slate-300 space-y-2">
              <p className="leading-relaxed">
                {isId
                  ? 'Browser tidak menampilkan prompt instalasi otomatis di dalam jendela pratinjau (iframe). Buka langsung situs ini di tab browser penuh untuk memasang dengan 1 klik.'
                  : 'Browsers block native install prompts inside embedded preview iframes. Open this URL directly in a full browser tab for 1-click installation.'}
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

          {env.platform === 'ios' ? (
            <ol className="space-y-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
                  <Share className="w-4 h-4" />
                </span>
                <p className="pt-0.5 leading-relaxed">
                  {isId ? (
                    <>
                      Ketuk tombol <strong>Bagikan (Share)</strong> di bilah bawah atau atas Safari.
                    </>
                  ) : (
                    <>
                      Tap the <strong>Share</strong> button in the Safari toolbar.
                    </>
                  )}
                </p>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
                  <PlusSquare className="w-4 h-4" />
                </span>
                <p className="pt-0.5 leading-relaxed">
                  {isId ? (
                    <>
                      Gulir ke bawah lalu pilih <strong>Tambahkan ke Layar Utama (Add to Home Screen)</strong>.
                    </>
                  ) : (
                    <>
                      Scroll down and tap <strong>Add to Home Screen</strong>.
                    </>
                  )}
                </p>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
                  <Smartphone className="w-4 h-4" />
                </span>
                <p className="pt-0.5 leading-relaxed">
                  {isId ? (
                    <>
                      Ketuk <strong>Tambah (Add)</strong> di pojok kanan atas. Ikon {guideAppLabel} akan muncul di layar utama Anda.
                    </>
                  ) : (
                    <>
                      Tap <strong>Add</strong> in the top-right corner to place {guideAppLabel} on your home screen.
                    </>
                  )}
                </p>
              </li>
            </ol>
          ) : env.platform === 'android' ? (
            <ol className="space-y-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0 font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">
                  1
                </span>
                <p className="pt-0.5 leading-relaxed">
                  {isId ? (
                    <>
                      Ketuk menu titik tiga <strong>⋮</strong> di pojok kanan atas browser (Chrome / Edge / Samsung Internet).
                    </>
                  ) : (
                    <>
                      Tap the three-dot menu <strong>⋮</strong> in the top-right corner of your browser.
                    </>
                  )}
                </p>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
                  <Download className="w-4 h-4" />
                </span>
                <p className="pt-0.5 leading-relaxed">
                  {isId ? (
                    <>
                      Pilih <strong>Tambahkan ke layar utama</strong> atau <strong>Instal aplikasi</strong>, lalu konfirmasi <strong>Instal</strong>.
                    </>
                  ) : (
                    <>
                      Select <strong>Add to Home screen</strong> or <strong>Install app</strong>, then tap <strong>Install</strong>.
                    </>
                  )}
                </p>
              </li>
            </ol>
          ) : (
            <ol className="space-y-3.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
                  <Monitor className="w-4 h-4" />
                </span>
                <p className="pt-0.5 leading-relaxed">
                  {env.browser === 'firefox' ? (
                    isId ? (
                      <>
                        Firefox Desktop belum mendukung instalasi PWA bawaan. Gunakan <strong>Chrome</strong>, <strong>Edge</strong>, atau <strong>Brave</strong> untuk memasang {guideAppLabel} sebagai aplikasi desktop.
                      </>
                    ) : (
                      <>
                        Firefox Desktop does not natively support PWA installation. Open {guideAppLabel} in <strong>Chrome</strong>, <strong>Edge</strong>, or <strong>Brave</strong> to install it.
                      </>
                    )
                  ) : isId ? (
                    <>
                      Klik ikon <strong>Pasang Aplikasi (Install)</strong> di sisi kanan bilah alamat browser (Chrome / Edge / Brave), atau buka menu browser → <strong>Simpan dan bagikan</strong> → <strong>Instal {guideAppLabel}</strong>.
                    </>
                  ) : (
                    <>
                      Click the <strong>Install</strong> icon on the right side of the browser address bar (Chrome / Edge / Brave), or open the browser menu → <strong>Cast, save, and share</strong> → <strong>Install {guideAppLabel}</strong>.
                    </>
                  )}
                </p>
              </li>
              <li className="flex items-start gap-3">
                <span className="w-7 h-7 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0 text-blue-600 dark:text-blue-400">
                  <Download className="w-4 h-4" />
                </span>
                <p className="pt-0.5 leading-relaxed">
                  {isId ? (
                    <>
                      Klik <strong>Instal</strong>. Aplikasi {guideAppLabel} akan terbuka di jendela terpisah dengan ikon subdomain resminya.
                    </>
                  ) : (
                    <>
                      Confirm <strong>Install</strong>. {guideAppLabel} will launch in its own standalone window with its subdomain icon.
                    </>
                  )}
                </p>
              </li>
            </ol>
          )}

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={closeGuide}
              className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              {isId ? 'Mengerti' : 'Got it'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
