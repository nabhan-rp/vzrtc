import { History, Sparkles } from 'lucide-react';
import type { ServiceView } from '../types/rtc';

interface ChangelogViewProps {
  onNavigate: (view: ServiceView) => void;
}

const RELEASES = [
  {
    version: 'v0.3.0-dev',
    date: 'Desember 2026',
    status: 'Versi Pengembangan Aktif',
    summary:
      'Ikon vektor asli per subdomain (Talk, Room, Cast & Hub), paket penuh SSR SEO + JSON-LD + indeksasi AI Crawler (llms.txt & llvm.txt), autentikasi Akun VZ berbasis PKCE di memori, serta manajemen pembebasan RAM browser adaptif.',
    changes: [
      'Ikon vektor asli (favicon tab browser, apple-touch-icon maskable, manifest PWA per subdomain, dan kartu OpenGraph 1200×630) di atas gradien warna khas talk.vz.gay, room.vz.gay, cast.vz.gay, dan rtc.vz.gay.',
      'Optimasi SSR SEO & Schema.org JSON-LD (SoftwareApplication, BreadcrumbList, PodcastSeries, PodcastEpisode) beserta hreflang id-ID/en-US, sitemap.xml lintas subdomain, dan X-Robots-Tag.',
      'Dukungan penuh AI Crawler Indexing melalui robots.txt terarah serta endpoint /llms.txt, /llms-full.txt, /llvm.txt, dan /llvm-full.txt.',
      'Migrasi penuh ke Akun VZ (accounts.vz.gay) dengan PKCE S256, token akses tersimpan aman di memori sesi, sanitasi redirect same-origin, verifikasi koneksi real-time di server, serta tautan langsung Kelola Akun VZ ke myaccount.vz.gay.',
      'Manajemen RAM & Garbage Collection adaptif: deteksi otomatis kapasitas perangkat (LRU cache 2–10 item) serta pelepasan deterministik MediaStreamTrack, RTCPeerConnection, AudioContext, dan ObjectURL saat berpindah tab atau menutup sesi.',
      'Proteksi anti-reuse slug (tombstone) dengan pemulihan khusus pemilik asli terverifikasi Akun VZ di tab Riwayat Slug Saya (Recycle Bin) dan respons 404 netral untuk tautan yang dicabut.',
    ],
  },
  {
    version: 'v0.2.0-dev',
    date: 'Desember 2026',
    status: 'Rilis Sebelumnya',
    summary:
      'Pembaruan menyeluruh autentikasi Akun VZ terpadu, Dashboard Manajemen Tautan & Kontrol Akses Hybrid, privasi kamera/mikrofon opt-in, serta perapian navigasi per subdomain.',
    changes: [
      'Integrasi autentikasi terpusat Akun VZ (accounts.vz.gay) untuk masuk, daftar akun baru, dan keluar sesi lintas layanan.',
      'Dashboard Kelola Tautan (/dashboard) khusus pengguna login untuk membuat, menyunting, menonaktifkan, dan menghapus tautan talk.vz.gay, room.vz.gay, serta cast.vz.gay.',
      'Kontrol akses hybrid (Publik Terindeks, Tidak Publik / Unlisted, dan Pribadi dengan PIN Tamu, Ruang Tunggu Host real-time, maupun Allowlist Email Akun VZ).',
      'Aturan privasi ketat untuk VZ Talk 1:1 (wajib login kedua pihak) dan penerbitan/siaran VZ Cast (wajib login Akun VZ; mendengarkan & menjelajahi direktori publik tetap terbuka untuk semua).',
      'Privasi kamera & mikrofon opt-in penuh: browser tidak pernah meminta izin perangkat otomatis saat halaman dibuka atau baru masuk ke ruang.',
      'Pemisahan penuh tampilan pengguna dari catatan teknis internal serta penambahan halaman Panduan Penggunaan dan Changelog.',
    ],
  },
  {
    version: 'v0.1.0-dev',
    date: 'Desember 2026',
    status: 'Purwarupa Awal',
    summary: 'Rilis awal tiga layanan komunikasi terpadu: VZ Talk, VZ Room, dan VZ Cast.',
    changes: [
      'Panggilan 1:1 VZ Talk dengan berbagi layar dan obrolan instan.',
      'Konferensi video grup VZ Room hingga 100+ peserta dengan tata letak halaman adaptif, pin peserta, angkat tangan, dan reaksi.',
      'Direktori podcast VZ Cast dengan pemutar audio persisten, ruang siaran audio live interaktif, dan feed RSS 2.0.',
    ],
  },
];

export function ChangelogView({ onNavigate }: ChangelogViewProps) {
  return (
    <div className="max-w-[900px] mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-10">
      <header className="space-y-2 border-b border-slate-200 dark:border-[#232732] pb-6">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400">
          <History className="w-4 h-4" />
          <span>Catatan Rilis · Dev Version</span>
        </div>
        <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
          Changelog VZ Talk, Room &amp; Cast
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
          Riwayat pembaruan fitur selama tahap pengembangan aktif sebelum peluncuran stabil penuh.
        </p>
      </header>

      <div className="space-y-6">
        {RELEASES.map((rel) => (
          <article
            key={rel.version}
            className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 sm:p-7 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-[#232732] pb-4">
              <div className="flex items-center gap-2.5">
                <span className="font-mono text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  {rel.version}
                </span>
                <span className="inline-flex items-center gap-1 text-xs font-medium px-2.5 py-0.5 rounded-md bg-blue-600/10 text-blue-600 dark:text-blue-400">
                  <Sparkles className="w-3 h-3" />
                  <span>{rel.status}</span>
                </span>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{rel.date}</span>
            </div>

            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{rel.summary}</p>

            <ul className="space-y-2 text-xs sm:text-sm text-slate-600 dark:text-slate-400 list-disc pl-5">
              {rel.changes.map((item) => (
                <li key={item} className="leading-relaxed">
                  {item}
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>

      <div className="flex items-center justify-between pt-2">
        <button
          type="button"
          onClick={() => onNavigate('guide')}
          className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
        >
          Lihat Panduan Penggunaan →
        </button>
      </div>
    </div>
  );
}
