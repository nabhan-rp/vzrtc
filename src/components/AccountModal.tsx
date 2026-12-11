import { useEffect } from 'react';
import {
  CheckCircle2,
  Download,
  ExternalLink,
  LogIn,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth0Vz } from '../context/Auth0Context';
import { usePwaInstall } from '../context/PwaInstallContext';
import type { ThemePreference } from '../types/rtc';
import type { RtcAppIdentity } from '../utils/ogSvgGenerator';

interface AccountModalProps {
  open: boolean;
  onClose: () => void;
  onOpenDashboard: () => void;
  brandKey?: RtcAppIdentity;
  brandLabel?: string;
}

export function AccountModal({
  open,
  onClose,
  onOpenDashboard,
  brandKey = 'hub',
  brandLabel = 'VZ RTC',
}: AccountModalProps) {
  const {
    user,
    isAuthenticated,
    isLoading,
    authError,
    config,
    theme,
    lang,
    setTheme,
    setLang,
    login,
    signup,
    logout,
  } = useAuth0Vz();
  const { isInstalled, triggerInstall } = usePwaInstall();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const themes: { id: ThemePreference; label: string; icon: typeof Moon }[] = [
    { id: 'dark', label: lang === 'id' ? 'Gelap' : 'Dark', icon: Moon },
    { id: 'light', label: lang === 'id' ? 'Terang' : 'Light', icon: Sun },
    { id: 'system', label: lang === 'id' ? 'Sistem' : 'System', icon: Monitor },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="account-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] text-slate-900 dark:text-slate-100 overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200 dark:border-[#232732]">
          <div>
            <h2 id="account-modal-title" className="font-display text-base font-semibold">
              Akun VZ · Ekosistem vz.gay
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono">
              {config.domain}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup jendela akun"
            className="w-9 h-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1A1E28] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {/* Akun VZ Identity Card */}
          {isLoading ? (
            <div className="py-4 text-sm text-slate-500 dark:text-slate-400">
              Memeriksa sesi masuk...
            </div>
          ) : isAuthenticated && user ? (
            <div className="space-y-4 pb-5 border-b border-slate-200 dark:border-[#232732]">
              <div className="flex items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  {user.picture ? (
                    <img
                      src={user.picture}
                      alt={user.name}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-lg object-cover border border-slate-200 dark:border-[#2A303E] shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-lg bg-blue-600/15 border border-blue-500/30 text-blue-600 dark:text-blue-400 font-display font-semibold flex items-center justify-center shrink-0">
                      {user.avatarInitials}
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="font-medium text-slate-900 dark:text-white truncate">{user.name}</p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 truncate font-mono">
                      {user.email}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-[#2A303E] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A1E28] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Keluar</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenDashboard();
                  }}
                  className="w-full py-2 px-3.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                >
                  Kelola Tautan & Akses
                </button>
                <a
                  href={config.myAccountUrl || 'https://myaccount.vz.gay'}
                  target="_blank"
                  rel="noreferrer"
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-[#2A303E] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A1E28] transition-colors"
                >
                  <span>Kelola Akun VZ</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          ) : (
            <div className="space-y-4 pb-5 border-b border-slate-200 dark:border-[#232732]">
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Masuk dengan Akun Terpadu vz.gay
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Diperlukan untuk panggilan 1:1 VZ Talk, membuat tautan rapat & podcast, serta mengatur akses khusus (PIN, Ruang Tunggu, dan Allowlist Email).
                </p>
              </div>

              {authError && (
                <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded-lg px-3 py-2">
                  {authError}
                </p>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void login()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  <span>Masuk</span>
                </button>
                <button
                  type="button"
                  onClick={() => void signup()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-slate-300 dark:border-[#2A303E] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1A1E28] transition-colors cursor-pointer"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Daftar Baru</span>
                </button>
              </div>
            </div>
          )}

          {/* Appearance & Language */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                {lang === 'id' ? 'Tema Tampilan' : 'Appearance'}
              </p>
              <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0D11] border border-slate-200 dark:border-[#232732]">
                {themes.map((t) => {
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      className={`inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer min-w-0 ${
                        theme === t.id
                          ? 'bg-white dark:bg-[#1A1E28] text-slate-900 dark:text-white'
                          : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-3 h-3 shrink-0" />
                      <span className="truncate">{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-600 dark:text-slate-400">
                {lang === 'id' ? 'Bahasa Antarmuka' : 'Language'}
              </p>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-[#0B0D11] border border-slate-200 dark:border-[#232732]">
                <button
                  type="button"
                  onClick={() => setLang('id')}
                  className={`flex-1 py-1.5 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    lang === 'id'
                      ? 'bg-white dark:bg-[#1A1E28] text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Indonesia
                </button>
                <button
                  type="button"
                  onClick={() => setLang('en')}
                  className={`flex-1 py-1.5 px-2 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                    lang === 'en'
                      ? 'bg-white dark:bg-[#1A1E28] text-slate-900 dark:text-white'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  English
                </button>
              </div>
            </div>
          </div>

          {/* PWA Device App Installation */}
          <div className="pt-4 border-t border-slate-200 dark:border-[#232732] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <img
                src={`/api/app-icon.svg?app=${brandKey}&v=2`}
                alt=""
                aria-hidden="true"
                className="w-8 h-8 rounded-lg shrink-0"
              />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                  {lang === 'id' ? `Aplikasi ${brandLabel} (PWA)` : `${brandLabel} App (PWA)`}
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isInstalled
                    ? lang === 'id'
                      ? 'Terpasang dan berjalan dalam mode aplikasi'
                      : 'Installed and running in standalone mode'
                    : lang === 'id'
                      ? 'Akses cepat dari desktop atau layar utama HP'
                      : 'Quick access from desktop or mobile home screen'}
                </p>
              </div>
            </div>

            {isInstalled ? (
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400 whitespace-nowrap shrink-0">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{lang === 'id' ? 'Terpasang' : 'Installed'}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  void triggerInstall(brandLabel, brandKey);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-blue-500/35 bg-blue-600/10 text-blue-600 dark:text-blue-400 hover:bg-blue-600/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 shrink-0" />
                <span>{lang === 'id' ? `Pasang ${brandLabel}` : `Install ${brandLabel}`}</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-between pt-4 border-t border-slate-200 dark:border-[#232732] text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-blue-500" />
              <span>Akun VZ Terpadu</span>
            </span>
            <div className="flex items-center gap-3">
              <a
                href={config.myAccountUrl || 'https://myaccount.vz.gay'}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 font-medium"
              >
                <span>Kelola Akun VZ</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
              <a
                href="https://vz.gay/services"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:underline whitespace-nowrap shrink-0"
              >
                <span>Portal vz.gay</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
