import {
  BarChart3,
  BookOpen,
  Camera,
  Clock,
  FileArchive,
  Globe,
  KeyRound,
  Layers,
  Link2,
  Lock,
  MicOff,
  PhoneCall,
  Radio,
  ShieldCheck,
  Sliders,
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
          <a href="#talk-id-e2ee" className="hover:text-blue-600 dark:hover:text-blue-400 underline-offset-4 hover:underline">
            5. VZ Talk ID &amp; E2EE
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
              Direktori podcast publik, pemutar rekaman audio, panggung siaran suara interaktif, feed RSS 2.0, serta
              dukungan ingest WHIP &amp; overlay OBS Browser Source untuk siaran langsung.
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

      {/* Section 5: VZ Talk ID & E2EE */}
      <section id="talk-id-e2ee" className="space-y-4 scroll-mt-20">
        <h2 className="font-display text-xl font-bold text-slate-900 dark:text-white">
          5. VZ Talk ID (Maksimal 5 ID Aktif) &amp; Enkripsi E2EE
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
