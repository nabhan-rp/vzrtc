import { useEffect, useState, type FormEvent } from 'react';
import {
  ArrowRight,
  BookOpen,
  Globe,
  KeyRound,
  Link2,
  Lock,
  PhoneCall,
  Radio,
  ShieldCheck,
  Video,
} from 'lucide-react';
import type { LinkPublicDescriptor, ServiceType, ServiceView } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { isProductionVzHost, normalizeRoomCode } from '../utils/routing';

interface HubOverviewProps {
  onNavigate: (view: ServiceView, entityCode?: string) => void;
}

export function HubOverview({ onNavigate }: HubOverviewProps) {
  const { lang, isAuthenticated } = useAuth0Vz();
  const [quickTarget, setQuickTarget] = useState<'room' | 'talk'>('room');
  const [quickCode, setQuickCode] = useState('');
  const [publicRooms, setPublicRooms] = useState<LinkPublicDescriptor[]>([]);

  useEffect(() => {
    fetch('/api/links/public?service=room')
      .then((r) => (r.ok ? r.json() : { links: [] }))
      .then((data: { links?: LinkPublicDescriptor[] }) => {
        setPublicRooms(data.links ?? []);
      })
      .catch(() => {});
  }, []);

  const handleQuickJoin = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = normalizeRoomCode(quickCode);
    if (!cleaned) {
      onNavigate(quickTarget);
      return;
    }
    onNavigate(quickTarget, cleaned);
  };

  const services: {
    id: ServiceType;
    domain: string;
    title: string;
    subtitle: string;
    description: string;
    policyNote: string;
    cta: string;
    icon: typeof PhoneCall;
  }[] = [
    {
      id: 'talk',
      domain: 'talk.vz.gay',
      title: 'VZ Talk',
      subtitle: lang === 'id' ? 'Panggilan 1-lawan-1 Privat' : 'Private 1-on-1 Calls',
      description:
        lang === 'id'
          ? 'Panggilan suara dan video personal dengan latensi rendah, berbagi layar, dan obrolan instan untuk percakapan empat mata.'
          : 'Low-latency personal voice and video calls with screen sharing and instant chat for one-on-one conversations.',
      policyNote:
        lang === 'id'
          ? 'Wajib login akun vz.gay untuk penelpon dan penerima.'
          : 'Requires vz.gay account sign-in for both caller and callee.',
      cta: lang === 'id' ? 'Buka VZ Talk' : 'Open VZ Talk',
      icon: PhoneCall,
    },
    {
      id: 'room',
      domain: 'room.vz.gay',
      title: 'VZ Room',
      subtitle: lang === 'id' ? 'Konferensi Video 100+ Peserta' : '100+ Participant Video Meetings',
      description:
        lang === 'id'
          ? 'Ruang rapat video grup yang tetap ringan hingga ratusan peserta dengan tata letak adaptif, Ruang Tunggu Host, PIN tamu, dan obrolan ruang.'
          : 'Group video meetings built to stay smooth at 100+ participants with adaptive grid pagination, Host Waiting Room, PIN access, and live chat.',
      policyNote:
        lang === 'id'
          ? 'Tamu bebas gabung dengan nama panggilan pada ruang publik, tidak publik, PIN, atau Ruang Tunggu.'
          : 'Guests may join with a nickname on public, unlisted, PIN, or Waiting Room sessions.',
      cta: lang === 'id' ? 'Buka VZ Room' : 'Open VZ Room',
      icon: Video,
    },
    {
      id: 'cast',
      domain: 'cast.vz.gay',
      title: 'VZ Cast',
      subtitle: lang === 'id' ? 'Podcast Live & Direktori Publik' : 'Live Audio Spaces & Public Directory',
      description:
        lang === 'id'
          ? 'Jelajahi direktori podcast publik, dengarkan episode rekaman on-demand, ikuti siaran diskusi suara interaktif, atau berlangganan via RSS 2.0.'
          : 'Explore the public podcast directory, stream on-demand episodes, join interactive live audio stages, or subscribe via RSS 2.0.',
      policyNote:
        lang === 'id'
          ? 'Terbuka untuk semua pendengar; login vz.gay wajib untuk memulai siaran atau menerbitkan episode.'
          : 'Open to all listeners; vz.gay login required to host live spaces or publish episodes.',
      cta: lang === 'id' ? 'Jelajahi VZ Cast' : 'Explore VZ Cast',
      icon: Radio,
    },
  ];

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-14">
      {/* Hero Section */}
      <section className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        <div className="lg:col-span-7 space-y-5">
          <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400">
            <ShieldCheck className="w-4 h-4" />
            <span>Ekosistem Komunikasi Terpadu · vz.gay</span>
          </div>

          <h1 className="font-display text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.12]">
            {lang === 'id'
              ? 'Panggilan 1:1, Rapat Video 100+, dan Podcast Live dalam Satu Ekosistem.'
              : '1:1 Calls, 100+ Video Meetings, and Live Podcasts in One Unified Suite.'}
          </h1>

          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
            {lang === 'id'
              ? 'Gunakan talk.vz.gay untuk panggilan personal, room.vz.gay untuk rapat tim dan komunitas, serta cast.vz.gay untuk siaran podcast live dan direktori publik—dengan kendali privasi penuh di tangan Anda.'
              : 'Use talk.vz.gay for private calls, room.vz.gay for team and community meetings, and cast.vz.gay for live audio broadcasts and public podcast directories—with privacy controls always in your hands.'}
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => onNavigate('dashboard')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
            >
              <Link2 className="w-4 h-4" />
              <span>{isAuthenticated ? 'Kelola Tautan Saya' : 'Buat & Kelola Tautan'}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('cast')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium transition-colors cursor-pointer"
            >
              <Radio className="w-4 h-4" />
              <span>Direktori Cast Publik</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('guide')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
            >
              <BookOpen className="w-4 h-4" />
              <span>Panduan</span>
            </button>
          </div>
        </div>

        {/* Quick Join Panel */}
        <div className="lg:col-span-5">
          <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-5 shadow-sm">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                Gabung Cepat dengan Kode atau Tautan
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Kamera dan mikrofon tidak pernah aktif otomatis—Anda bebas menyalakannya kapan saja di dalam sesi.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-100 dark:bg-[#0D1017] border border-slate-200 dark:border-[#232732]">
              <button
                type="button"
                onClick={() => setQuickTarget('room')}
                className={`py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  quickTarget === 'room'
                    ? 'bg-white dark:bg-[#1C212E] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                VZ Room (Tamu / SSO)
              </button>
              <button
                type="button"
                onClick={() => setQuickTarget('talk')}
                className={`py-2 px-3 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  quickTarget === 'talk'
                    ? 'bg-white dark:bg-[#1C212E] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                VZ Talk 1:1 (SSO)
              </button>
            </div>

            <form onSubmit={handleQuickJoin} className="space-y-3">
              <input
                type="text"
                value={quickCode}
                onChange={(e) => setQuickCode(e.target.value)}
                aria-label="Kode ruang atau tautan undangan"
                placeholder={
                  quickTarget === 'room'
                    ? 'Contoh: diskusi-komunitas-vz atau rapat-pin-tim'
                    : 'Contoh: konsultasi-cepat atau kode panggilan'
                }
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] bg-white dark:bg-[#0D1017] text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors cursor-pointer"
              >
                <span>{quickTarget === 'room' ? 'Buka Ruang Rapat' : 'Lanjut ke VZ Talk'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {/* Quick Try Presets (real public rooms; hardcoded demo presets only on localhost) */}
            {(publicRooms.length > 0 || !isProductionVzHost(window.location.hostname)) && (
              <div className="pt-3 border-t border-slate-200 dark:border-[#232732] space-y-2">
                <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  {isProductionVzHost(window.location.hostname)
                    ? 'Ruang publik yang sedang terbuka:'
                    : 'Coba langsung ruang publik & contoh kontrol akses:'}
                </p>
                <div className="flex flex-wrap gap-2">
                  {publicRooms.slice(0, 3).map((room) => (
                    <button
                      key={room.id}
                      type="button"
                      onClick={() => onNavigate('room', room.slug)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-700 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                    >
                      <Globe className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{room.slug}</span>
                    </button>
                  ))}
                  {!isProductionVzHost(window.location.hostname) && (
                    <>
                      <button
                        type="button"
                        onClick={() => onNavigate('room', 'rapat-pin-tim')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-700 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-amber-500" />
                        <span>rapat-pin-tim</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onNavigate('room', 'wawancara-kandidat')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#262B38] bg-slate-50 dark:bg-[#0D1017] text-xs text-slate-700 dark:text-slate-300 hover:border-blue-500 cursor-pointer"
                      >
                        <Lock className="w-3.5 h-3.5 text-blue-500" />
                        <span>wawancara-kandidat</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 3 Core Services Grid */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
          <div>
            <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
              Tiga Subdomain, Satu Pengalaman Terpadu
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Setiap layanan hadir dengan subdomain khusus agar tautan undangan rapi dan mudah dikenali.
            </p>
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-6">
          {services.map((svc) => {
            const Icon = svc.icon;
            return (
              <article
                key={svc.id}
                className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 flex flex-col justify-between gap-6 hover:border-blue-500/50 transition-colors"
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="w-10 h-10 rounded-xl bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
                      <Icon className="w-5 h-5" />
                    </div>
                    <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400">
                      {svc.domain}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    <h3 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                      {svc.title}
                    </h3>
                    <p className="text-xs font-medium text-blue-600 dark:text-blue-400">{svc.subtitle}</p>
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                      {svc.description}
                    </p>
                  </div>
                </div>

                <div className="space-y-4 pt-4 border-t border-slate-200 dark:border-[#232732]">
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    {svc.policyNote}
                  </p>
                  <button
                    type="button"
                    onClick={() => onNavigate(svc.id)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-sm font-medium text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#191E2A] transition-colors cursor-pointer"
                  >
                    <span>{svc.cta}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      {/* Clean User Privacy & Access Summary (Zero Internal Infra Copy) */}
      <section className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 sm:p-8 grid md:grid-cols-3 gap-6">
        <div className="space-y-1.5">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Privasi Kamera &amp; Mikrofon Opt-In
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Tidak ada permintaan izin perangkat otomatis saat membuka situs atau bergabung ke ruang. Anda sendiri
            yang menyalakan mikrofon dan kamera saat siap berbicara.
          </p>
        </div>

        <div className="space-y-1.5">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Kontrol Akses Fleksibel
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Pilih tautan Publik, Tidak Publik (Unlisted), atau Pribadi dengan kode PIN tamu, Ruang Tunggu Host,
            maupun Allowlist Email SSO.
          </p>
        </div>

        <div className="space-y-1.5">
          <h3 className="font-display text-sm font-bold text-slate-900 dark:text-white">
            Satu Akun vz.gay di Semua Layanan
          </h3>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Masuk sekali melalui accounts.vz.gay untuk mengelola tautan, memulai panggilan 1:1 VZ Talk, serta
            menerbitkan siaran dan episode VZ Cast.
          </p>
        </div>
      </section>
    </div>
  );
}
