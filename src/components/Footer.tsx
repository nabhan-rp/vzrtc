import type { ServiceView } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';

interface FooterProps {
  onNavigate: (view: ServiceView) => void;
}

export function Footer({ onNavigate }: FooterProps) {
  const { lang } = useAuth0Vz();

  return (
    <footer className="border-t border-slate-200 dark:border-[#232732] bg-white dark:bg-[#101319] mt-auto">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-8 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-display font-bold text-slate-900 dark:text-white">vz.gay</span>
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
          <button
            type="button"
            onClick={() => onNavigate('talk')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            talk.vz.gay
          </button>
          <button
            type="button"
            onClick={() => onNavigate('room')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            room.vz.gay
          </button>
          <button
            type="button"
            onClick={() => onNavigate('cast')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            cast.vz.gay
          </button>
          <button
            type="button"
            onClick={() => onNavigate('guide')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            {lang === 'id' ? 'Panduan' : 'User Guide'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('changelog')}
            className="hover:text-slate-900 dark:hover:text-white transition-colors font-mono text-xs cursor-pointer"
          >
            v0.2.0-dev
          </button>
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
