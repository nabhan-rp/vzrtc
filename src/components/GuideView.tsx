import {
  BookOpen,
  Clock,
  Globe,
  KeyRound,
  Link2,
  Lock,
  MicOff,
  PhoneCall,
  Radio,
  ShieldCheck,
  Video,
} from 'lucide-react';
import type { ServiceView } from '../types/rtc';

interface GuideViewProps {
  onNavigate: (view: ServiceView) => void;
}

export function GuideView({ onNavigate }: GuideViewProps) {
  return (
    <div className="max-w-[960px] mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-10">
      <header className="space-y-2 border-b border-slate-200 dark:border-[#232732] pb-6">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400">
          <BookOpen className="w-4 h-4" />
          <span>Panduan Penggunaan · vz.gay</span>
        </div>
        <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
          Cara Menggunakan VZ Talk, Room &amp; Cast
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-2xl">
          Panduan ringkas mengenai perbedaan ketiga layanan, kebijakan privasi kamera dan mikrofon, serta cara
          mengatur akses tautan Publik, Tidak Publik, dan Pribadi.
        </p>
      </header>

      {/* Section 1: 3 Services */}
      <section className="space-y-4">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          1. Memilih Layanan yang Tepat
        </h2>
        <div className="grid sm:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <PhoneCall className="w-4 h-4 text-blue-500" />
              <span>VZ Talk (talk.vz.gay)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Khusus panggilan personal 1 lawan 1 (suara, video, dan berbagi layar). Kedua pihak wajib masuk
              menggunakan akun vz.gay untuk menjaga kenyamanan dan keamanan panggilan.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Video className="w-4 h-4 text-blue-500" />
              <span>VZ Room (room.vz.gay)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Ruang rapat video grup hingga 100+ peserta dengan tata letak halaman adaptif, angkat tangan, obrolan
              ruang, dan Ruang Tunggu Host. Mendukung tamu dengan nama panggilan.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Radio className="w-4 h-4 text-blue-500" />
              <span>VZ Cast (cast.vz.gay)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Direktori podcast publik, pemutar episode rekaman, panggung siaran audio live interaktif, dan feed
              RSS 2.0. Terbuka untuk semua pendengar; login akun vz.gay wajib untuk menerbitkan episode atau membuka
              siaran.
            </p>
          </div>
        </div>
      </section>

      {/* Section 2: Opt-In Privacy */}
      <section className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center">
            <MicOff className="w-5 h-5" />
          </div>
          <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
            2. Privasi Kamera &amp; Mikrofon (Opt-In Penuh)
          </h2>
        </div>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
          Seperti pola izin lokasi pada ekosistem vz.gay, aplikasi ini <strong>tidak pernah meminta akses kamera
          atau mikrofon secara otomatis</strong> saat Anda membuka halaman atau baru masuk ke ruang rapat.
          Mikrofon dan kamera selalu dimulai dalam keadaan mati. Browser hanya akan meminta izin perangkat ketika
          Anda secara sadar menekan tombol <strong>Aktifkan Mikrofon</strong> atau <strong>Aktifkan Kamera</strong>.
        </p>
      </section>

      {/* Section 3: Hybrid Access Matrix */}
      <section className="space-y-4">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          3. Mode Visibilitas &amp; Kontrol Akses Tautan
        </h2>
        <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] divide-y divide-slate-200 dark:divide-[#232732] overflow-hidden">
          <div className="p-5 flex items-start gap-3.5">
            <Globe className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Publik (Terindeks)</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Tampil pada direktori terbuka (VZ Room Publik &amp; Direktori VZ Cast) serta masuk ke feed RSS 2.0
                untuk episode Cast. Tamu dapat langsung masuk ke VZ Room cukup dengan mengisi nama panggilan.
              </p>
            </div>
          </div>

          <div className="p-5 flex items-start gap-3.5">
            <Link2 className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Tidak Publik (Unlisted)</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Disembunyikan dari direktori publik, feed RSS, dan mesin pencari. Siapa saja yang memiliki tautan
                langsung dapat membuka sesi (untuk VZ Room tamu cukup mengisi nama panggilan; untuk VZ Talk tetap
                wajib login akun vz.gay).
              </p>
            </div>
          </div>

          <div className="p-5 flex items-start gap-3.5">
            <KeyRound className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Pribadi dengan Kode PIN</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Tamu tanpa akun tetap dapat bergabung ke VZ Room dengan memasukkan Nama Panggilan dan Kode PIN yang
                dibagikan penyelenggara.
              </p>
            </div>
          </div>

          <div className="p-5 flex items-start gap-3.5">
            <Clock className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Pribadi dengan Ruang Tunggu Host</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Tamu akan tertahan di Ruang Tunggu terlebih dahulu sampai Host menekan tombol <strong>Izinkan</strong>{' '}
                atau <strong>Tolak</strong> dari panel Ruang Tunggu di dalam rapat.
              </p>
            </div>
          </div>

          <div className="p-5 flex items-start gap-3.5">
            <Lock className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Pribadi Wajib Login SSO &amp; Allowlist Email
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Jika ruang pribadi tidak menggunakan PIN/Ruang Tunggu atau memakai daftar Allowlist Email, maka
                pengunjung wajib masuk melalui akun vz.gay dan emailnya harus cocok dengan daftar undangan Host.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 4: Manage Links CTA */}
      <section className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <ShieldCheck className="w-4 h-4 text-blue-500" />
            <span>Siap Membuat Tautan Kustom Anda?</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Buka Dashboard Kelola untuk membuat, menyalin, menonaktifkan, atau mengatur PIN dan Allowlist tautan Anda.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium shrink-0 cursor-pointer"
        >
          Buka Dashboard Kelola
        </button>
      </section>
    </div>
  );
}
