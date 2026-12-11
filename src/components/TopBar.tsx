import { useEffect, useRef, useState, type MouseEvent } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  Download,
  LayoutGrid,
  Link2,
  Menu,
  PhoneCall,
  Radio,
  UserCircle2,
  Video,
  X,
} from 'lucide-react';
import type { ServiceType, ServiceView } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { usePwaInstall } from '../context/PwaInstallContext';
import type { RtcAppIdentity } from '../utils/ogSvgGenerator';
import { resolveServiceNavigationAction } from '../utils/routing';

interface TopBarProps {
  activeView: ServiceView;
  subdomainMode: 'hub' | ServiceType;
  onNavigate: (view: ServiceView) => void;
  onOpenAccount: () => void;
}

export function TopBar({ activeView, subdomainMode, onNavigate, onOpenAccount }: TopBarProps) {
  const { lang, user, isAuthenticated, config } = useAuth0Vz();
  const { isInstalled, triggerInstall } = usePwaInstall();
  const myAccountHref = config.myAccountUrl || 'https://myaccount.vz.gay';
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: globalThis.MouseEvent) => {
      if (switcherRef.current && !switcherRef.current.contains(e.target as Node)) {
        setSwitcherOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSwitcherOpen(false);
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  const activeBrandKey: RtcAppIdentity =
    subdomainMode === 'talk' || subdomainMode === 'room' || subdomainMode === 'cast'
      ? subdomainMode
      : activeView === 'talk' || activeView === 'room' || activeView === 'cast'
        ? activeView
        : 'hub';

  // On dedicated production subdomains (talk.vz.gay, room.vz.gay, cast.vz.gay),
  // lock the top-left brand wordmark to that subdomain's identity so it never flips
  // to another service on the wrong origin. On Hub/localhost, reflect active service view.
  const brandLabel =
    activeBrandKey === 'talk'
      ? 'VZ Talk'
      : activeBrandKey === 'room'
        ? 'VZ Room'
        : activeBrandKey === 'cast'
          ? 'VZ Cast'
          : 'VZ RTC';

  // Focused navigation items per subdomain (uses `/` root on dedicated subdomains instead of `/cast` or `/talk`)
  const navItems: { view: ServiceView; href: string; label: string }[] =
    subdomainMode === 'hub'
      ? [
          { view: 'hub', href: '/', label: lang === 'id' ? 'Beranda' : 'Home' },
          { view: 'talk', href: '/talk', label: 'Talk' },
          { view: 'room', href: '/room', label: 'Room' },
          { view: 'cast', href: '/cast', label: 'Cast' },
          { view: 'dashboard', href: '/dashboard', label: lang === 'id' ? 'Kelola' : 'Manage' },
        ]
      : [
          {
            view: subdomainMode,
            href: '/',
            label:
              subdomainMode === 'talk'
                ? 'VZ Talk'
                : subdomainMode === 'room'
                  ? 'VZ Room'
                  : 'Direktori Cast',
          },
          { view: 'dashboard', href: '/dashboard', label: lang === 'id' ? 'Kelola Tautan' : 'Manage Links' },
          { view: 'guide', href: '/guide', label: lang === 'id' ? 'Panduan' : 'Guide' },
          { view: 'changelog', href: '/changelog', label: 'Changelog' },
        ];

  const appSwitcherItems: {
    view: ServiceView;
    title: string;
    domain: string;
    desc: string;
    icon: typeof PhoneCall;
    vectorKey?: RtcAppIdentity;
  }[] = [
    {
      view: 'hub',
      title: 'VZ RTC',
      domain: 'rtc.vz.gay',
      desc: 'Beranda ekosistem',
      icon: LayoutGrid,
      vectorKey: 'hub',
    },
    {
      view: 'talk',
      title: 'VZ Talk',
      domain: 'talk.vz.gay',
      desc: 'Panggilan 1:1 privat',
      icon: PhoneCall,
      vectorKey: 'talk',
    },
    {
      view: 'room',
      title: 'VZ Room',
      domain: 'room.vz.gay',
      desc: 'Konferensi video 100+',
      icon: Video,
      vectorKey: 'room',
    },
    {
      view: 'cast',
      title: 'VZ Cast',
      domain: 'cast.vz.gay',
      desc: 'Podcast live & direktori',
      icon: Radio,
      vectorKey: 'cast',
    },
    {
      view: 'dashboard',
      title: 'Kelola Tautan',
      domain: 'Dashboard Akses',
      desc: 'Publik, Unlisted & Pribadi',
      icon: Link2,
    },
    {
      view: 'guide',
      title: 'Panduan',
      domain: 'Dokumentasi Pengguna',
      desc: 'Cara pakai & kebijakan akses',
      icon: BookOpen,
    },
  ];

  const resolveItemHref = (view: ServiceView): string => {
    const action = resolveServiceNavigationAction(currentHost, view);
    return action.mode === 'redirect' ? action.href : action.path;
  };

  const handleLink = (e: MouseEvent<HTMLAnchorElement>, view: ServiceView) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    setMobileMenuOpen(false);
    setSwitcherOpen(false);
    onNavigate(view);
  };

  const handleInstallPwa = async () => {
    setSwitcherOpen(false);
    setMobileMenuOpen(false);
    await triggerInstall(brandLabel, activeBrandKey);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-[#232732] bg-white/95 dark:bg-[#0B0D11]/95 backdrop-blur-md">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        {/* Zone 1: Focused Brand Wordmark + Per-Subdomain Vector Icon + Fast App Switcher */}
        <div className="flex items-center gap-3 shrink-0" ref={switcherRef}>
          <div className="relative">
            <button
              type="button"
              onClick={() => setSwitcherOpen((o) => !o)}
              aria-label="Buka pengalih layanan VZ Talk, Room & Cast"
              aria-expanded={switcherOpen}
              className="w-9 h-9 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-[#232732] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#161A23] transition-colors cursor-pointer"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>

            {switcherOpen && (
              <div
                role="menu"
                aria-label="Pengalih Layanan VZ"
                className="absolute left-0 mt-2 w-72 rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] shadow-xl p-2 z-50 space-y-1"
              >
                {appSwitcherItems.map((app) => {
                  const Icon = app.icon;
                  const isServiceItem = app.view === 'talk' || app.view === 'room' || app.view === 'cast';
                  const active =
                    subdomainMode !== 'hub' && isServiceItem
                      ? subdomainMode === app.view && activeView === app.view
                      : activeView === app.view;
                  const targetHref = resolveItemHref(app.view);

                  return (
                    <a
                      key={app.view}
                      href={targetHref}
                      role="menuitem"
                      onClick={(e) => handleLink(e, app.view)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                          : 'text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#181C26]'
                      }`}
                    >
                      {app.vectorKey ? (
                        <img
                          src={`/api/app-icon.svg?app=${app.vectorKey}&v=2`}
                          alt=""
                          aria-hidden="true"
                          className="w-8 h-8 rounded-lg shrink-0"
                        />
                      ) : (
                        <span className="w-8 h-8 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] flex items-center justify-center shrink-0">
                          <Icon className="w-4 h-4" />
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold truncate">{app.title}</span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {app.domain} · {app.desc}
                        </span>
                      </span>
                    </a>
                  );
                })}
                {!isInstalled && (
                  <button
                    type="button"
                    onClick={() => void handleInstallPwa()}
                    className="w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-600/10 transition-colors cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {lang === 'id' ? `Pasang ${brandLabel} (PWA)` : `Install ${brandLabel} (PWA)`}
                    </span>
                  </button>
                )}
                <div className="pt-1.5 mt-1 border-t border-slate-200 dark:border-[#232732] space-y-1">
                  <a
                    href={myAccountHref}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-600/10 transition-colors"
                  >
                    <span>{lang === 'id' ? 'Kelola Akun VZ' : 'Manage VZ Account'}</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                  <a
                    href="https://vz.gay/services"
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between px-3 py-2 rounded-lg text-xs text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#181C26] transition-colors"
                  >
                    <span>Semua Layanan vz.gay</span>
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </a>
                </div>
              </div>
            )}
          </div>

          <a
            href="/"
            onClick={(e) => handleLink(e, subdomainMode === 'hub' ? 'hub' : subdomainMode)}
            className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0"
          >
            <img
              src={`/api/app-icon.svg?app=${activeBrandKey}&v=2`}
              alt={`Ikon ${brandLabel}`}
              className="w-7 h-7 rounded-lg shrink-0"
            />
            <span>{brandLabel}</span>
          </a>
        </div>

        {/* Zone 2: Clean Single-Line Navigation Links */}
        <nav
          aria-label="Navigasi utama"
          className="hidden md:flex items-center gap-7 text-sm font-medium"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.view;
            return (
              <a
                key={item.view}
                href={resolveItemHref(item.view)}
                onClick={(e) => handleLink(e, item.view)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative py-1 whitespace-nowrap shrink-0 transition-colors duration-150 ${
                  isActive
                    ? 'text-blue-600 dark:text-blue-400'
                    : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {item.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 -bottom-[21px] h-[2px] bg-blue-600 dark:bg-blue-500"
                  />
                )}
              </a>
            );
          })}
        </nav>

        {/* Zone 3: Install PWA Utility + Kelola Akun VZ + Akun VZ Button + Mobile Drawer Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          {!isInstalled && (
            <button
              type="button"
              onClick={() => void handleInstallPwa()}
              aria-label={
                lang === 'id' ? `Pasang aplikasi ${brandLabel}` : `Install ${brandLabel} app`
              }
              title={lang === 'id' ? `Pasang ${brandLabel} sebagai aplikasi` : `Install ${brandLabel}`}
              className="inline-flex items-center justify-center gap-1.5 h-10 px-2.5 sm:px-3 text-xs sm:text-sm font-medium rounded-lg border border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] hover:text-slate-900 dark:hover:text-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
              <span className="hidden lg:inline">{lang === 'id' ? 'Pasang' : 'Install'}</span>
            </button>
          )}

          <a
            href={myAccountHref}
            target="_blank"
            rel="noreferrer"
            className="hidden sm:inline-flex items-center gap-1.5 h-10 px-3 text-xs sm:text-sm font-medium rounded-lg border border-slate-200 dark:border-[#262B38] bg-white dark:bg-[#11141B] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] hover:text-slate-900 dark:hover:text-white transition-colors duration-150 whitespace-nowrap shrink-0"
          >
            <span>{lang === 'id' ? 'Kelola Akun VZ' : 'Manage VZ Account'}</span>
            <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-blue-600 dark:text-blue-400" aria-hidden="true" />
          </a>

          <button
            type="button"
            onClick={onOpenAccount}
            aria-label={
              isAuthenticated && user
                ? `Akun VZ (${user.name})`
                : lang === 'id'
                  ? 'Masuk dengan Akun VZ'
                  : 'Sign in with VZ Account'
            }
            className="inline-flex items-center gap-2 h-10 px-3.5 sm:px-4 text-sm font-medium rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              {isAuthenticated && user
                ? user.avatarInitials
                : lang === 'id'
                  ? 'Masuk'
                  : 'Sign in'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-label={mobileMenuOpen ? 'Tutup menu navigasi' : 'Buka menu navigasi'}
            aria-expanded={mobileMenuOpen}
            className="md:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-200 dark:border-[#232732] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#161A23] transition-colors cursor-pointer"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <nav
          aria-label="Navigasi seluler"
          className="md:hidden border-t border-slate-200 dark:border-[#232732] bg-white dark:bg-[#101319] px-4 py-3 space-y-1"
        >
          {navItems.map((item) => {
            const isActive = activeView === item.view;
            return (
              <a
                key={item.view}
                href={resolveItemHref(item.view)}
                onClick={(e) => handleLink(e, item.view)}
                className={`block px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-blue-600/10 text-blue-600 dark:text-blue-400'
                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161A23]'
                }`}
              >
                {item.label}
              </a>
            );
          })}
          {subdomainMode === 'hub' && (
            <>
              <a
                href="/guide"
                onClick={(e) => handleLink(e, 'guide')}
                className="block px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161A23]"
              >
                Panduan Penggunaan
              </a>
              <a
                href="/changelog"
                onClick={(e) => handleLink(e, 'changelog')}
                className="block px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#161A23]"
              >
                Changelog (v0.3.0-dev)
              </a>
            </>
          )}
          <div className="pt-2 mt-1 border-t border-slate-200 dark:border-[#232732] space-y-2">
            <a
              href={myAccountHref}
              target="_blank"
              rel="noreferrer"
              className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#151923] text-sm font-medium text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-[#1C2230] transition-colors"
            >
              <span>{lang === 'id' ? 'Kelola Akun VZ' : 'Manage VZ Account'}</span>
              <ArrowUpRight className="w-4 h-4 shrink-0 text-blue-600 dark:text-blue-400" />
            </a>
            {!isInstalled && (
              <button
                type="button"
                onClick={() => void handleInstallPwa()}
                className="w-full flex items-center justify-center gap-2 px-3 py-2.5 rounded-lg border border-blue-500/35 bg-blue-600/10 text-sm font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-600/15 transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>
                  {lang === 'id' ? `Pasang Aplikasi ${brandLabel}` : `Install ${brandLabel} App`}
                </span>
              </button>
            )}
          </div>
        </nav>
      )}
    </header>
  );
}
