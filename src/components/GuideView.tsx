import {
  BarChart3,
  BookOpen,
  Camera,
  Clock,
  Code2,
  FileArchive,
  Globe,
  KeyRound,
  Layers,
  Leaf,
  Link2,
  Lock,
  MicOff,
  PhoneCall,
  Radio,
  ShieldCheck,
  Sliders,
  Sparkles,
  Tv,
  Users,
  Video,
} from 'lucide-react';
import type { ServiceView } from '../types/rtc';
import { OBS_WIDGET_CATALOG } from '../utils/obsIntegration';

interface GuideViewProps {
  onNavigate: (view: ServiceView) => void;
}

export function GuideView({ onNavigate }: GuideViewProps) {
  return (
    <div
      className="max-w-[980px] mx-auto px-4 sm:px-6 py-10 sm:py-14 space-y-12"
      data-testid="guide-docs-view"
    >
      {/* Header */}
      <header className="space-y-4 border-b border-slate-200 dark:border-[#232732] pb-7">
        <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-600 dark:text-blue-400">
          <BookOpen className="w-4 h-4" />
          <span>Dokumentasi &amp; Panduan Pengguna (/docs · /guide) · vz.gay</span>
        </div>
        <h1 className="font-display text-2xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-white">
          Panduan Lengkap VZ Talk, VZ Room, VZ Cast &amp; Integrasi OBS Studio
        </h1>
        <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400 leading-relaxed max-w-3xl">
          Referensi resmi bagi pengguna, moderator, presenter, dan penyiar untuk memaksimalkan panggilan terenkripsi
          1:1, ruang rapat interaktif, podcast/siaran suara, serta produksi siaran profesional bersama OBS Studio.
        </p>

        {/* Quick-Jump Section Links */}
        <nav
          aria-label="Daftar isi panduan"
          className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
        >
          <a href="#layanan" className="hover:text-blue-600 dark:hover:text-blue-400 underline-offset-4 hover:underline">
            1. Tiga Layanan VZ RTC
          </a>
          <a href="#privasi-akses" className="hover:text-blue-600 dark:hover:text-blue-400 underline-offset-4 hover:underline">
            2. Privasi &amp; Akses Tautan
          </a>
          <a href="#peran-kolaborasi" className="hover:text-blue-600 dark:hover:text-blue-400 underline-offset-4 hover:underline">
            3. Peran, Obrolan &amp; VZ Desk
          </a>
          <a
            href="#obs-studio"
            className="text-emerald-700 dark:text-emerald-400 hover:underline underline-offset-4"
          >
            4. Integrasi OBS Studio
          </a>
          <a
            href="#web-embed"
            className="text-indigo-700 dark:text-indigo-400 hover:underline underline-offset-4"
          >
            5. Sematkan ke Web (&lt;iframe&gt;)
          </a>
          <a href="#talk-id-e2ee" className="hover:text-blue-600 dark:hover:text-blue-400 underline-offset-4 hover:underline">
            6. VZ Talk ID &amp; E2EE
          </a>
          <a
            href="#ai-dan-pwa"
            className="text-blue-700 dark:text-blue-400 hover:underline underline-offset-4"
          >
            7. Asisten AI Cepat &amp; Mode PWA VZ Green
          </a>
        </nav>
      </header>

      {/* Section 1: 3 Services */}
      <section id="layanan" className="space-y-4 scroll-mt-20">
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
              Panggilan personal 1 lawan 1 (suara, video, dan berbagi layar) dengan enkripsi ujung-ke-ujung (E2EE)
              penuh serta dukungan hingga 5 <strong>VZ Talk ID</strong> anonim tanpa mengekspos email SSO.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Video className="w-4 h-4 text-blue-500" />
              <span>VZ Room (room.vz.gay)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Ruang rapat &amp; webinar hingga 100+ peserta dengan peran Host, Moderator, Collaborator, obrolan
              terarah, berbagi berkas VZ Desk sementara, Polling/Kuis, Q&amp;A, serta Studio OBS terpadu.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Radio className="w-4 h-4 text-blue-500" />
              <span>VZ Cast (cast.vz.gay)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Direktori podcast publik dengan sistem <strong>Multi-Channel</strong> (<span className="font-mono">@handle</span>{' '}
              &amp; nama penyiar terpisah dari nama akun SSO), panggung siaran suara interaktif, feed RSS 2.0 global
              maupun per-Channel, serta dukungan ingest WHIP &amp; overlay OBS Browser Source.
            </p>
          </div>
        </div>
      </section>

      {/* Section 2: Opt-In Privacy & Hybrid Access */}
      <section id="privasi-akses" className="space-y-5 scroll-mt-20">
        <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-blue-600/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
              <MicOff className="w-5 h-5" />
            </div>
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              2. Privasi Kamera &amp; Mikrofon (Opt-In Penuh)
            </h2>
          </div>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Aplikasi ini <strong>tidak pernah meminta akses kamera atau mikrofon secara otomatis</strong> saat Anda
            membuka halaman atau baru bergabung ke ruang rapat. Kamera dan mikrofon selalu dimulai dalam keadaan
            nonaktif; browser hanya meminta izin ketika Anda secara sadar menekan tombol{' '}
            <strong>Aktifkan Mikrofon</strong>, <strong>Aktifkan Kamera</strong>, atau memilih perangkat melalui panel{' '}
            <strong>Studio OBS</strong>.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] divide-y divide-slate-200 dark:divide-[#232732] overflow-hidden">
          <div className="p-5 flex items-start gap-3.5">
            <Globe className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Publik &amp; Tidak Publik (Unlisted)</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Tautan <strong>Publik</strong> muncul di direktori terbuka dan feed RSS VZ Cast. Tautan{' '}
                <strong>Tidak Publik</strong> disembunyikan dari direktori &amp; mesin pencari sehingga hanya dapat
                dibuka oleh pemilik tautan langsung.
              </p>
            </div>
          </div>

          <div className="p-5 flex items-start gap-3.5">
            <KeyRound className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Pribadi: Kode PIN, Kunci Sekali/Beberapa Pakai (?key=), &amp; Ruang Tunggu
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Host dapat mengunci ruang dengan Kode PIN, parameter otorisasi <span className="font-mono">?key=...</span>{' '}
                yang memiliki batas pemakaian, atau mengaktifkan <strong>Ruang Tunggu</strong> sehingga tamu harus
                disetujui oleh Host/Moderator sebelum masuk.
              </p>
            </div>
          </div>

          <div className="p-5 flex items-start gap-3.5">
            <Lock className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Daftar Undangan (Allowlist Email SSO &amp; VZ Talk ID)
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                Selain alamat email akun vz.gay, Host VZ Room dapat mengundang anggota menggunakan{' '}
                <strong>VZ Talk ID</strong> (gaya BlackBerry PIN atau Nomor Zangi) sehingga anggota dapat memisahkan
                identitas rapat publik dari kontak pribadi.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Section 3: Roles, Chat, VZ Desk Files, Polls/Quiz/Q&A */}
      <section id="peran-kolaborasi" className="space-y-4 scroll-mt-20">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          3. Peran Moderator &amp; Collaborator, Obrolan, VZ Desk, serta Polling/Kuis
        </h2>

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Users className="w-4 h-4 text-violet-500" />
              <span>Pembagian Hak Akses Peran</span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed list-disc list-inside">
              <li>
                <strong className="text-slate-800 dark:text-slate-200">Host:</strong> kontrol penuh seluruh ruang,
                mengubah peran peserta, kebijakan ekspor transkrip, mengaktifkan E2EE ruang, dan mengakhiri sesi.
              </li>
              <li>
                <strong className="text-slate-800 dark:text-slate-200">Moderator:</strong> mengelola Ruang Tunggu,
                membisukan atau mengeluarkan peserta, menghapus pesan obrolan, mengarsipkan Q&amp;A, serta mengatur
                antrean angkat tangan di VZ Cast Live.
              </li>
              <li>
                <strong className="text-slate-800 dark:text-slate-200">Collaborator:</strong> bertindak sebagai
                presenter materi, membuat &amp; menutup Polling/Kuis, menjawab Q&amp;A, merekam sesi, serta mengelola{' '}
                <strong>Studio OBS</strong> (WHIP, Browser Source, &amp; Sorot Q&amp;A).
              </li>
            </ul>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <FileArchive className="w-4 h-4 text-blue-500" />
              <span>Obrolan Terarah, Berkas VZ Desk &amp; Ekspor ZIP</span>
            </div>
            <ul className="space-y-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed list-disc list-inside">
              <li>
                <strong>Cakupan pesan:</strong> kirim ke <em>Semua Orang</em>, <em>Hanya Admin</em> (Host, Moderator,
                Collaborator), atau <em>Pesan Pribadi (DM)</em> ke peserta tertentu.
              </li>
              <li>
                <strong>Lampiran sementara:</strong> kirim gambar, PDF, serta berkas asli ekosistem{' '}
                <strong>VZ Desk</strong> (<span className="font-mono">.vzdoc</span>,{' '}
                <span className="font-mono">.vzsheet</span>, <span className="font-mono">.vzslide</span>,{' '}
                <span className="font-mono">.vzdraw</span>, <span className="font-mono">.vzdesk</span>). Seluruh berkas
                disimpan sementara selama sesi berlangsung dan <strong>dihapus otomatis</strong> saat sesi berakhir.
              </li>
              <li>
                <strong>Ekspor transkrip:</strong> unduh percakapan dalam format <span className="font-mono">.txt</span>,{' '}
                <span className="font-mono">.json</span>, <span className="font-mono">.csv</span>, atau arsip{' '}
                <span className="font-mono">.zip</span> lengkap beserta lampiran media (mengikuti izin ekspor Host).
              </li>
            </ul>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 flex items-start gap-3">
          <BarChart3 className="w-5 h-5 text-blue-500 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Panel Terpisah untuk Polling, Kuis &amp; Tanya Jawab (Q&amp;A)
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
              Polling/Kuis dan Q&amp;A memiliki tab tersendiri di samping Obrolan agar tidak tenggelam oleh pesan cepat.
              Peserta dapat memberikan suara (upvote) pada pertanyaan Q&amp;A, dan Host/Collaborator dapat menekan tombol{' '}
              <strong>Sorot ke OBS</strong> agar pertanyaan tersebut tampil otomatis di overlay siaran OBS Studio.
            </p>
          </div>
        </div>
      </section>

      {/* Section 4: COMPREHENSIVE OBS STUDIO INTEGRATION GUIDE */}
      <section
        id="obs-studio"
        data-testid="guide-obs-section"
        className="space-y-6 scroll-mt-20 rounded-2xl border-2 border-emerald-500/30 dark:border-emerald-500/25 bg-white dark:bg-[#11141B] p-6 sm:p-8"
      >
        <div className="space-y-2 border-b border-slate-200 dark:border-[#232732] pb-5">
          <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
            <Tv className="w-4 h-4" />
            <span>Panduan Produksi Siaran · Host &amp; Collaborator</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            4. Integrasi Penuh OBS Studio (VZ Room &amp; VZ Cast Live)
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Host dan Collaborator di <strong>VZ Room</strong> maupun <strong>VZ Cast Live</strong> dapat membuka panel{' '}
            <strong>Studio OBS</strong> dari bilah kontrol panggung untuk menghubungkan OBS Studio melalui 4 jalur resmi:
            Virtual Camera &amp; Studio Audio, WHIP Stream Ingest, 5 Widget Browser Source Transparan, dan Remote Control
            OBS WebSocket v5.
          </p>
        </div>

        {/* 4.1 Virtual Camera & Studio Audio */}
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Camera className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3>4.1 OBS Virtual Camera &amp; Mode Audio Studio (Tanpa Kompresi)</h3>
          </div>
          <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              Di aplikasi OBS Studio, aktifkan <strong>Start Virtual Camera</strong>. Untuk audio musik/mixer, arahkan
              Monitoring Device OBS ke kabel audio virtual (seperti <em>VB-Audio Virtual Cable</em>,{' '}
              <em>VoiceMeeter</em>, atau <em>BlackHole</em> di macOS).
            </li>
            <li>
              Buka <strong>Studio OBS → Tab Virtual Cam &amp; Audio</strong> di VZ Room atau VZ Cast Live, lalu klik{' '}
              <strong>Pindai Perangkat</strong>. Perangkat bertanda <span className="font-mono">[OBS Studio]</span> atau{' '}
              <span className="font-mono">[VB-Audio / Mixer]</span> akan terdeteksi otomatis.
            </li>
            <li>
              Pilih preset <strong>1080p · 60 fps</strong> untuk tampilan presentasi/grafik tajam atau{' '}
              <strong>720p · 30 fps</strong> untuk hemat bandwidth.
            </li>
            <li>
              Centang <strong>Mode Audio Studio (Tanpa Kompresi)</strong> agar browser mematikan Echo Cancellation,
              Noise Suppression, dan Auto Gain (48 kHz Stereo) sehingga musik latar dan efek suara OBS tidak terpotong.
            </li>
          </ol>
        </div>

        {/* 4.2 WHIP Stream Ingest */}
        <div className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-[#232732]">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Radio className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3>4.2 WHIP Stream Ingest Native (OBS Studio 30+)</h3>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Protokol <strong>WHIP (RFC 9725)</strong> mengirimkan sinyal WebRTC langsung dari OBS Studio 30 atau lebih
            baru ke panggung VZ Room dan VZ Cast Live dengan latensi di bawah 1 detik.
          </p>
          <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              Buka <strong>Studio OBS → Tab WHIP Stream Ingest</strong>, lalu salin <strong>Server URL</strong> dan{' '}
              <strong>Bearer Token (Stream Key)</strong>.
            </li>
            <li>
              Di OBS Studio 30+, buka <strong>Settings → Stream</strong>, ubah <strong>Service</strong> menjadi{' '}
              <strong>WHIP</strong>.
            </li>
            <li>
              Tempel Server URL ke kolom <strong>Server</strong> dan Stream Key ke kolom <strong>Bearer Token</strong>,
              klik <strong>Apply</strong>, lalu tekan <strong>Start Streaming</strong>.
            </li>
            <li>
              Anda juga dapat menekan <strong>Uji Simulasi Stream WHIP</strong> di dalam modal untuk memverifikasi
              tampilan kartu siaran OBS langsung di panggung. Jika Stream Key terpapar, klik{' '}
              <strong>Putar Ulang Stream Key</strong> untuk mencabut kunci lama seketika.
            </li>
          </ol>
        </div>

        {/* 4.3 5 Transparent Browser Source Widgets */}
        <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-[#232732]">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Layers className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3>4.3 Lima Widget OBS Browser Source (Latar Belakang Transparan)</h3>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Di OBS Studio, tambahkan sumber baru <strong>Sources → + → Browser</strong>, tempel URL dari tab{' '}
            <strong>Browser Source</strong>, lalu atur dimensi piksel berikut. Seluruh tautan overlay terkunci pada mode{' '}
            <strong>baca-saja (read-only)</strong> dan hanya menayangkan obrolan publik (<em>Semua Orang</em>) — pesan
            Hanya Admin dan DM pribadi tidak pernah diteruskan ke OBS.
          </p>

          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#232732]">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 dark:bg-[#0D1017] border-b border-slate-200 dark:border-[#232732] text-slate-600 dark:text-slate-300">
                  <th className="py-2.5 px-3.5 font-semibold">Widget Overlay</th>
                  <th className="py-2.5 px-3.5 font-semibold">Layanan</th>
                  <th className="py-2.5 px-3.5 font-semibold">Dimensi OBS</th>
                  <th className="py-2.5 px-3.5 font-semibold">Kegunaan</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-[#232732]">
                {OBS_WIDGET_CATALOG.map((w) => (
                  <tr key={w.id} className="align-top">
                    <td className="py-3 px-3.5 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                      {w.title}
                    </td>
                    <td className="py-3 px-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {w.services.map((s) => (s === 'room' ? 'VZ Room' : 'VZ Cast')).join(' · ')}
                    </td>
                    <td className="py-3 px-3.5 font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                      {w.recommendedWidth} × {w.recommendedHeight} px
                    </td>
                    <td className="py-3 px-3.5 text-slate-600 dark:text-slate-400 leading-relaxed">
                      {w.description}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 4.4 OBS WebSocket v5 Remote Control */}
        <div className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-[#232732]">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Sliders className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            <h3>4.4 Remote Control OBS WebSocket v5</h3>
          </div>
          <ol className="list-decimal list-inside space-y-1.5 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            <li>
              Di OBS Studio versi 28 atau lebih baru, buka menu <strong>Tools → WebSocket Server Settings</strong>.
            </li>
            <li>
              Centang <strong>Enable WebSocket Server</strong> (port bawaan <span className="font-mono">4455</span>)
              dan aktifkan autentikasi kata sandi bila diperlukan.
            </li>
            <li>
              Buka <strong>Studio OBS → Tab Remote OBS WS</strong>, masukkan alamat{' '}
              <span className="font-mono">ws://127.0.0.1:4455</span> beserta kata sandinya, lalu klik{' '}
              <strong>Hubungkan ke OBS Lokal</strong>.
            </li>
            <li>
              Anda kini bisa mengganti <strong>Scene OBS</strong> dengan 1 klik serta mengontrol tombol{' '}
              <strong>Start/Stop Streaming</strong> dan <strong>Recording</strong> beserta durasinya langsung dari tab
              rapat. Kata sandi hanya diproses secara lokal dengan hash SHA-256 di memori browser dan tidak pernah
              dikirim ke server VZ RTC.
            </li>
          </ol>
        </div>
      </section>

      {/* Section 5: Universal Web Embed (<iframe>) & Per-Site Embed Token Security */}
      <section
        id="web-embed"
        data-testid="guide-web-embed-section"
        className="rounded-2xl border border-indigo-200 dark:border-indigo-900/50 bg-white dark:bg-[#11141B] p-6 sm:p-7 space-y-6 scroll-mt-20"
      >
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-indigo-700 dark:text-indigo-400">
            <Code2 className="w-4 h-4" />
            <span>Universal Web Embed · &lt;iframe&gt; &amp; Token per Situs</span>
          </div>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
            5. Menyematkan Video OBS, VZ Room, VZ Cast &amp; Rekaman ke Situs Web Luar
          </h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Pemilik tautan, Host, dan Collaborator dapat menyematkan siaran maupun konten rekaman langsung ke
            blog, portal kampus, LMS, atau situs komunitas menggunakan kode HTML{' '}
            <code className="font-mono text-xs px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800">&lt;iframe&gt;</code>{' '}
            yang responsif dan aman.
          </p>
        </div>

        {/* 4 Supported Content Types */}
        <div className="grid sm:grid-cols-2 gap-3.5">
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-4 space-y-1">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              Siaran OBS Studio (WHIP) &amp; VZ Room Live
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Buka <strong>Studio OBS → Tab Sematkan ke Web</strong> di dalam ruang VZ Room. Pengunjung situs luar
              menonton siaran OBS &amp; panggung tanpa mengakses kamera atau mikrofon mereka.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-4 space-y-1">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              VZ Cast Live Audio Space
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Dapat diambil melalui <strong>Studio OBS → Sematkan ke Web</strong> atau tombol{' '}
              <strong>Bagikan → Sematkan ke Web</strong> pada kartu siaran langsung VZ Cast.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-4 space-y-1">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              Episode Podcast VZ Cast
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Klik ikon <strong>Bagikan</strong> pada episode podcast lalu pilih tab{' '}
              <strong>Sematkan ke Web (&lt;iframe&gt;)</strong> untuk menempelkan pemutar audio HTML5 ke artikel web.
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] p-4 space-y-1">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              Rekaman Cloud 7 Hari VZ Room
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Pada halaman pemutar rekaman sementara 7 hari, klik <strong>Sematkan ke Web</strong> untuk mendapatkan
              kode iframe video/audio yang otomatis menghormati masa retensi 7 hari.
            </p>
          </div>
        </div>

        {/* Interactive Panels & Security Controls */}
        <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-[#232732]">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Users className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <h3>Mode Tonton + Panel Interaktif Opsional</h3>
            </div>
            <ul className="list-disc list-inside space-y-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <li>
                Secara default pemutar embed berjalan dalam <strong>mode tonton/dengar saja</strong> (tanpa akses
                kamera/mikrofon dan tidak tampil sebagai peserta panggung).
              </li>
              <li>
                Host dapat mengaktifkan panel samping opsional: <strong>Obrolan Publik</strong> (<code className="font-mono text-xs">chat=1</code>),{' '}
                <strong>Polling &amp; Kuis</strong> (<code className="font-mono text-xs">polls=1</code>), serta{' '}
                <strong>Q&amp;A</strong> (<code className="font-mono text-xs">qa=1</code>).
              </li>
              <li>
                Obrolan privat Admin/Moderator dan pesan langsung (DM) sepenuhnya terisolasi dan tidak pernah
                dikirim ke pemutar embed.
              </li>
            </ul>
          </div>

          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <KeyRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3>Allowlist Domain &amp; Token Embed per Situs (?embed_key=)</h3>
            </div>
            <ul className="list-disc list-inside space-y-1 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <li>
                <strong>Kebijakan Domain</strong>: Pilih <em>Semua Situs Web (*)</em> agar bebas disematkan, atau{' '}
                <em>Daftar Domain Diizinkan</em> (contoh: <span className="font-mono text-xs">portal.kampus.ac.id, *.komunitas.id</span>)
                yang ditegakkan oleh header <span className="font-mono text-xs">Content-Security-Policy: frame-ancestors</span> dan validasi server.
              </li>
              <li>
                <strong>Token Embed Khusus per Situs</strong>: Aktifkan opsi <em>Wajibkan Token Embed</em> untuk
                menerbitkan kunci unik (<span className="font-mono text-xs">?embed_key=emb_...</span>) bagi setiap situs mitra,
                lengkap dengan pilihan <strong>Domain Terikat</strong>, <strong>Kuota Pemakaian (1x / 5x / Nx / Tak Terbatas)</strong>,
                dan tombol <strong>Cabut</strong> instan tanpa memengaruhi situs mitra lainnya.
              </li>
            </ul>
          </div>
        </div>

        {/* Developer Global Allowlist & Disallowlist via Cloudflare Workers Secrets */}
        <div
          data-testid="guide-web-embed-dev-secrets"
          className="rounded-xl border border-slate-200 dark:border-[#232732] bg-slate-50/80 dark:bg-[#0D1017] p-4 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs sm:text-sm font-bold text-slate-900 dark:text-white">
              <ShieldCheck className="w-4 h-4 text-indigo-600 dark:text-indigo-400" />
              <span>Kebijakan Domain Global oleh Developer (Cloudflare Workers Secrets / Vars)</span>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              Prioritas Tertinggi di Edge Worker
            </span>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Selain pengaturan per tautan oleh pembuat link, developer/administrator dapat menetapkan{' '}
            <strong>allowlist global</strong> maupun <strong>disallowlist (blocklist) global</strong> secara terpusat di{' '}
            <strong>Cloudflare Workers Secrets</strong> (atau <code className="font-mono text-[11px]">[vars]</code> di{' '}
            <code className="font-mono text-[11px]">wrangler.toml</code> / <code className="font-mono text-[11px]">.env</code>).
            Daftar blokir developer selalu menang atas pengaturan tautan individu dan diterapkan pada header{' '}
            <code className="font-mono text-[11px]">Content-Security-Policy: frame-ancestors</code>, endpoint verifikasi embed,
            serta koneksi WebSocket penonton.
          </p>
          <div className="grid sm:grid-cols-2 gap-3 pt-1">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141B] p-3 space-y-1">
              <div className="font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-400">
                EMBED_ALLOWED_DOMAINS
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Opsional. Jika diisi (mis. <code className="font-mono">portal.kampus.ac.id, *.komunitas.id</code>),
                hanya domain dalam daftar ini yang pernah diizinkan menyematkan iframe VZ RTC secara global.
              </p>
              <code className="block font-mono text-[10px] text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 rounded px-2 py-1 overflow-x-auto">
                npx wrangler secret put EMBED_ALLOWED_DOMAINS
              </code>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#11141B] p-3 space-y-1">
              <div className="font-mono text-[11px] font-bold text-rose-700 dark:text-rose-400">
                EMBED_DISALLOWED_DOMAINS
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Opsional. Domain yang masuk daftar blokir ini (mis. <code className="font-mono">spam.example, *.mirror.net</code>)
                selalu ditolak (HTTP 403) dan tidak akan diekspos ke publik.
              </p>
              <code className="block font-mono text-[10px] text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-900 rounded px-2 py-1 overflow-x-auto">
                npx wrangler secret put EMBED_DISALLOWED_DOMAINS
              </code>
            </div>
          </div>
        </div>
      </section>

      {/* Section 6: VZ Talk ID & E2EE */}
      <section id="talk-id-e2ee" className="space-y-4 scroll-mt-20">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          6. VZ Talk ID (Maksimal 5 ID Aktif) &amp; Enkripsi E2EE
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Link2 className="w-4 h-4 text-blue-500" />
              <span>Identitas Panggilan Tanpa Email SSO</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Satu akun SSO vz.gay dapat memiliki hingga <strong>5 VZ Talk ID aktif secara bersamaan</strong> dalam
              format <em>BlackBerry PIN</em> (mis. <span className="font-mono">VZ-7A9C-4E2B</span>) atau{' '}
              <em>Nomor Zangi</em> (mis. <span className="font-mono">79-4821-6039</span>). ID yang dicabut dilindungi
              oleh sistem <strong>Tombstone</strong> sehingga tidak dapat dibajak orang lain, namun tetap bisa
              diaktifkan ulang oleh pemilik aslinya.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <ShieldCheck className="w-4 h-4 text-emerald-500" />
              <span>Enkripsi Ujung-ke-Ujung (E2EE AES-256-GCM)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Seluruh panggilan 1:1 di VZ Talk dilengkapi enkripsi ujung-ke-ujung dengan verifikasi{' '}
              <strong>Kode Keamanan 40 digit</strong> (gaya Zoom/Signal). Di VZ Room, Host dapat menyalakan mode E2EE
              opsional untuk mengenkripsi percakapan ruang secara langsung di browser peserta.
            </p>
          </div>
        </div>
      </section>

      {/* Section 7: Fast Multi-Model AI Assistant & PWA-Exclusive VZ Green Eco-Telemetry */}
      <section id="ai-dan-pwa" className="space-y-4 scroll-mt-20" data-testid="guide-section-ai-pwa">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          7. Asisten AI Multi-Model Cepat &amp; Telemetri Hijau Eksklusif Mode PWA
        </h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Sparkles className="w-4 h-4 text-blue-500" />
              <span>Asisten AI Multi-Percakapan (DB_AI Terisolasi + Cache RTC_AI_KV)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              VZ RTC menempatkan asisten <strong>10 model cepat</strong> (default Workers AI{' '}
              <code className="font-mono">@cf/meta/llama-3.1-8b-instruct-fast</code> &amp; Gemini/Gemma Lite) langsung
              di dalam layanan aktif dengan <strong>Cache Khusus RTC_AI_KV 10 menit (0 Neuron)</strong> dan fitur{' '}
              <strong>Multi-Percakapan</strong> (<em>+ Chat Baru, Riwayat, Pin, Ubah Nama, Hapus, Balas Kutipan / Quote
              Reply,</em> serta <em>Optimasi Memori 16 Pesan</em>):
            </p>
            <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc pl-4">
              <li>
                <strong>VZ Room</strong>: penelusuran ruang publik, ringkas obrolan publik, prioritaskan Q&amp;A, dan
                buat draf Polling 1-klik (<em>Smart Apply</em>). Pesan DM &amp; Moderator dikecualikan.
              </li>
              <li>
                <strong>VZ Cast</strong>: penelusuran AI direktori Channel, episode, &amp; siaran live (dengan tombol
                1-klik <em>Buka Channel</em>), pengelompokan Multi-Channel dengan <span className="font-mono">@handle</span>{' '}
                &amp; RSS per-Channel, serta penyusunan <em>Show Notes</em> dan topik siaran langsung ke formulir.
              </li>
              <li>
                <strong>Rekaman 7 Hari</strong>: diskusi multi-giliran untuk ringkasan sorotan dan tindak lanjut di
                halaman pemutar rekaman.
              </li>
              <li>
                <strong>Sinkronisasi Hibrida Tamu-ke-SSO (<code className="font-mono">vz_rtc_ai_db</code>)</strong>:
                riwayat tamu disimpan lokal di perangkat (hemat kuota D1) lalu otomatis disinkronkan ke database D1
                terisolasi <strong>DB_AI</strong> begitu pengguna login akun SSO <code className="font-mono">vz.gay</code>.
              </li>
            </ul>
            <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
              Privasi &amp; fokus terjaga: panggilan personal 1:1 <strong>VZ Talk</strong> tetap 100% bebas AI, dan
              halaman portal <strong>Beranda</strong> bebas widget AI global (khusus disiapkan di{' '}
              <span className="font-mono">ai.vz.gay</span>).
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-5 space-y-2.5">
            <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
              <Leaf className="w-4 h-4 text-emerald-500" />
              <span>Telemetri Hijau VZ Green &amp; Diagnostik WebRTC (Eksklusif Mode PWA)</span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Saat dibuka di browser biasa, tampilan tetap bersih tanpa panel telemetri tambahan. Begitu Anda memasang
              aplikasi melalui tombol <strong>Pasang</strong> (atau mengaktifkan verifikasi Mode PWA di modal panduan),
              VZ Room dan VZ Cast otomatis menampilkan:
            </p>
            <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc pl-4">
              <li>
                <strong>Penghematan Emisi Perjalanan</strong> (kg CO₂e &amp; setara hari serapan pohon) dibanding
                perjalanan mobil, motor, bus, atau kereta.
              </li>
              <li>
                <strong>Jejak Energi Rapat &amp; Grid PLN</strong> untuk 6 wilayah (JAMALI, Sumatera, Kalimantan,
                Sulawesi, Bali-Nusra, Global).
              </li>
              <li>
                <strong>Kualitas Udara Open-Meteo</strong> real-time (°C, CO₂ ppm, US AQI) &amp; diagnostik efisiensi
                codec <strong>Opus / VP9</strong>.
              </li>
            </ul>
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
            <Clock className="w-4 h-4 text-blue-500" />
            <span>Siap Memulai Sesi atau Siaran OBS Anda?</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400">
            Kelola tautan kustom, VZ Talk ID, kode PIN, atau langsung masuk ke VZ Room untuk mencoba panel Studio OBS.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('room')}
            className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-[#2A3040] text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-[#191E2A] text-sm font-medium cursor-pointer"
          >
            Buka VZ Room
          </button>
          <button
            type="button"
            onClick={() => onNavigate('dashboard')}
            className="px-5 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium cursor-pointer"
          >
            Buka Dashboard Kelola
          </button>
        </div>
      </section>
    </div>
  );
}
