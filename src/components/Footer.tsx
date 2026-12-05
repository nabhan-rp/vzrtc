import type { MouseEvent } from 'react';
import type { ServiceView } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { resolveServiceNavigationAction } from '../utils/routing';

interface FooterProps {
  onNavigate: (view: ServiceView) => void;
}

export function Footer({ onNavigate }: FooterProps) {
  const { lang } = useAuth0Vz();
  const currentHost = typeof window !== 'undefined' ? window.location.hostname : 'localhost';

  const getHref = (view: ServiceView): string => {
    const action = resolveServiceNavigationAction(currentHost, view);
    return action.mode === 'redirect' ? action.href : action.path;
  };

  const handleClick = (e: MouseEvent<HTMLAnchorElement>, view: ServiceView) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    onNavigate(view);
  };

  return (
    <footer className="border-t border-slate-200 dark:border-[#232732] bg-white dark:bg-[#101319] mt-auto">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-8 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display font-bold text-slate-900 dark:text-white">VZ RTC</span>
            <span aria-hidden="true">·</span>
            <span>PT Galeri Langkah Bahagia Yuwana (galbay)</span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-500">
            {lang === 'id'
              ? 'Layanan komunikasi suara, video, dan podcast terpadu: talk.vz.gay · room.vz.gay · cast.vz.gay'
              : 'Unified voice, video, and podcast communication suite: talk.vz.gay · room.vz.gay · cast.vz.gay'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <a
            href={getHref('hub')}
            onClick={(e) => handleClick(e, 'hub')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            rtc.vz.gay
          </a>
          <a
            href={getHref('talk')}
            onClick={(e) => handleClick(e, 'talk')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            talk.vz.gay
          </a>
          <a
            href={getHref('room')}
            onClick={(e) => handleClick(e, 'room')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            room.vz.gay
          </a>
          <a
            href={getHref('cast')}
            onClick={(e) => handleClick(e, 'cast')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            cast.vz.gay
          </a>
          <a
            href={getHref('guide')}
            onClick={(e) => handleClick(e, 'guide')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            {lang === 'id' ? 'Panduan' : 'User Guide'}
          </a>
          <a
            href={getHref('changelog')}
            onClick={(e) => handleClick(e, 'changelog')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors font-mono text-xs cursor-pointer"
          >
            v0.3.0-dev
          </a>
          <a
            href="https://vz.gay/services"
            target="_blank"
            rel="noreferrer"
            className="hover:text-slate-900 dark:hover:text-white transition-colors"
          >
            vz.gay/services
          </a>
        </div>
      </div>
    </footer>
  );
}
