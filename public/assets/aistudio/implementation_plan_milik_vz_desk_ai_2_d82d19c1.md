# Asisten AI Gaya Gemini in Google Workspace, Sinkronisasi Multi-Percakapan Lintas Perangkat (`vzdesk_ai_db`) & Optimasi Memori 16 Pesan (`desk.vz.gay`)

Merombak tombol pemicu menjadi label singkat **`AI`** di bilah atas (`TopBar`) dan bilah alat ruang kerja agar tidak memakan ruang (sementara tajuk lengkap **Penalaran AI Multi-Model** dan pengaturan model/mode tetap tampil di dalam panel saat dibuka), serta meningkatkan panel menjadi asisten percakapan multi-utas bergaya **Gemini in Google Workspace (Google Docs Side Panel)** yang disinkronkan lintas perangkat melalui database D1 ke-23 yang terisolasi penuh (**`vzdesk_ai_db` / binding `DB_AI`**) ditambah cache lokal, dilengkapi memori 16 pesan terakhir beroptimasi tinggi (*Deep Optimized Memory* bergaya **Arisu Cloud**).

## User Review & Critical Decisions

> [!IMPORTANT]
> Keputusan arsitektur dan produk yang telah dikonfirmasi dari sesi tanya-jawab dan siap dieksekusi:

- **Database D1 Ke-23 Terisolasi Penuh (`vzdesk_ai_db` · Binding `DB_AI`) + Cache Lokal**:
  - Seluruh riwayat multi-percakapan AI disimpan pada database D1 khusus baru bernama **`vzdesk_ai_db`** (`binding = "DB_AI"`) yang terpisah 100% dari 22 database D1 yang sudah ada (`DESK_DB`, 17 DB aplikasi, dan 4 DB layanan).
  - **Jaminan Isolasi 3-Lapis**: (1) Tidak bercampur dengan data dokumen/layanan lain, (2) Tidak mengubah atau menambah tabel/baris pada 22 database yang sudah ada, dan (3) Memiliki batas pengaman (*circuit-breaker*): jika `vzdesk_ai_db` belum dibuat atau mengalami gangguan, fitur dokumen VZ Desk tetap berjalan normal 100% dan riwayat obrolan otomatis beralih ke cache lokal browser tanpa memengaruhi DB lain.
- **Label Pemicu Ringkas `AI` & Header Panel Lipat**:
  - Tombol di `TopBar` dan bilah pencarian Hub dipadatkan menjadi **`AI`** (dengan ikon `BrainCircuit`), sedangkan judul **Penalaran AI Multi-Model** beserta pemilih model/mode tampil di dalam panel setelah diklik, dalam bentuk barisan chip ringkas yang dapat dilipat (*collapsible*) agar ruang baca percakapan tetap lega.
- **Kelengkapan Fitur Gaya Gemini in Google Workspace**:
  - **Multi-Percakapan & Manajemen Utas**: Buka **+ Chat Baru**, daftar riwayat percakapan lintas perangkat, **Sematkan (Pin)**, **Ganti Judul**, dan **Hapus** percakapan.
  - **Penautan Dokumen Spesifik (`@` atau Tombol `+ Tautkan Berkas`)**: Mengetik `@` di kolom pesan atau menekan tombol `+` memunculkan pemilih berkas ruang kerja (lintas 17 aplikasi) untuk menyematkan dokumen tertentu sebagai konteks langsung pada giliran pesan tersebut.
  - **Quoted Reply (Balas Kutipan)**: Mengutip gelembung pesan sebelumnya atau bagian jawaban AI tertentu untuk menanyakan tindak lanjut yang terarah.
  - **Tindakan Langsung ke Dokumen (Gaya Google Docs Segment)**: Selain **Sisip & Terapkan Cerdas** ke dokumen yang sedang aktif, pengguna dapat menekan **Buat Berkas Baru dari Jawaban AI** (memilih aplikasi tujuan seperti `VZ Docs`, `VZ Sheets`, `VZ Presentations`, `VZ Forms`, atau `VZ Flowcharts` dan langsung membuka berkas baru tersebut).
- **Retensi Permanen & Optimasi Memori 16 Pesan Gaya Arisu Cloud (*Deep Optimized Context*)**:
  - Riwayat obrolan tersimpan permanen di `vzdesk_ai_db` hingga dihapus pengguna.
  - Saat mengirim permintaan ke LLM, sistem mengambil **maksimal 16 pesan terakhir** dengan teknik *Deep Optimized Context*: menghapus blok `<think>...</think>` lama dari riwayat, memadatkan pesan lama (giliran 1–10) menjadi intisari fakta padat (*rolling key-fact digest*), mempertahankan 6 pesan terbaru secara utuh beserta kutipan `quotedReply`, dan melakukan deduplikasi konteks berkas `@doc` agar kuota 10.000 Neuron harian Workers AI tetap sangat hemat.

---

## 1. Overview & Core Concept

- **What It Does**:
  1. **Pemicu Ringkas `AI` di Antarmuka Utama**: Mengganti teks panjang `Penalaran AI` pada tombol `TopBar` dan bilah kontrol Hub menjadi **`AI`**, membebaskan ruang horizontal pada layar desktop maupun mobile seperti yang terlihat pada tangkapan layar Anda.
  2. **Isolasi Penyimpanan Cloud `vzdesk_ai_db` (`DB_AI`) + Sinkronisasi Lintas Perangkat**: Menyimpan daftar utas percakapan (`ai_threads`) dan pesan (`ai_messages`) per pengguna Auth0 (`owner_sub`) dengan Zero-CLI Auto-DDL yang hanya berjalan di dalam `DB_AI`.
  3. **Pengalaman Percakapan Multi-Utas Gaya Gemini in Google Workspace**:
     - Header panel menampilkan judul **Penalaran AI Multi-Model**, tombol **+ Chat Baru**, tombol **Riwayat Percakapan** (dengan fitur Pin, Ganti Judul, Hapus), serta barisan chip ringkas (`Model` · `Mode` · `Cakupan`) yang bisa dibuka/tutup.
     - Area percakapan menampilkan gelembung tanya-jawab berurutan dengan dukungan **Quoted Reply**, chip berkas tertaut (`@NamaBerkas`), akordeon **Jejak Penalaran (CoT)**, tombol **Terapkan ke Dokumen Aktif**, dan tombol **Buat Berkas Baru**.
  4. **Mesin Optimasi Memori 16 Pesan (Inspirasi Arisu Cloud)**: Memastikan percakapan panjang tetap cerdas dan kontekstual tanpa membengkakkan konsumsi token/neuron pada Cloudflare Workers AI maupun Gemini Lite.

---

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Alur Tombol `AI` Ringkas -> Membuka Panel**:
     - Di `TopBar` (baik di Hub `desk.vz.gay` maupun di dalam editor 17 aplikasi) dan di samping bilah cari Hub, tombol kini bertuliskan **`AI`**.
     - Begitu diklik, panel samping terbuka menampilkan header **Penalaran AI Multi-Model** beserta chip pengaturan aktif (mis. `Llama 3.1 8B Fast · Cepat · Lintas Ruang Kerja`) yang dapat diklik untuk membuka/melipat pengaturan model & mode.
  2. **Alur Multi-Percakapan, Pin & Ganti Judul (Sync Lintas Perangkat)**:
     - Pengguna dapat menekan **+ Chat Baru** kapan saja untuk memulai topik baru tanpa kehilangan percakapan sebelumnya.
     - Menekan tombol **Riwayat** menampilkan daftar percakapan yang tersinkron dengan akun Auth0 di `vzdesk_ai_db` (percakapan yang disematkan/pin berada di paling atas), lengkap dengan tombol ubah judul dan hapus.
  3. **Alur Quoted Reply & Tautkan Dokumen `@` / `+`**:
     - Pada setiap pesan di ruang obrolan, terdapat tombol **Kutip / Balas (Quote)** yang menyematkan pratinjau kutipan di atas kotak input.
     - Saat pengguna mengetik `@` di kotak input atau menekan tombol **`+ Berkas`**, muncul daftar cepat berkas ruang kerja; memilih satu atau beberapa berkas akan menampilkannya sebagai chip konteks tertaut pada pesan tersebut.
  4. **Alur Sisip Cerdas & Buat Berkas Baru dari Jawaban AI**:
     - Di bawah setiap gelembung jawaban AI, pengguna dapat memilih:
       - **Sisipkan / Terapkan** ke berkas yang sedang dibuka (untuk seluruh 17 aplikasi), atau
       - **Buat Berkas Baru** (mis. langsung menjadikan hasil tabel AI sebagai berkas `VZ Sheets` baru, kerangka slide sebagai `VZ Presentations` baru, atau draf laporan sebagai `VZ Docs` baru).

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Isolasi Mutlak pada Database D1 Ke-23 (`vzdesk_ai_db` / `DB_AI`)**
  - *Chosen Approach*: Menambahkan binding `DB_AI` (`database_name = "vzdesk_ai_db"`) yang memiliki modul auto-migrasi sendiri (`aiStore.ts`) dan **tidak pernah** menulis ke `DESK_DB` maupun 21 DB aplikasi/layanan lainnya.
  - *Why*: Memenuhi tiga syarat keamanan yang Anda tetapkan: data AI tidak tercampur dengan dokumen kerja, skema 22 DB yang sudah ada tidak tersentuh sama sekali, dan apabila terjadi error/kuota penuh di DB AI, seluruh data utama VZ Desk tetap aman 100%.
- **Decision 2: Kompresi Konteks 16 Pesan Gaya Arisu Cloud (*Deep Optimized Memory*)**
  - *Chosen Approach*: Mengambil maksimal 16 pesan terakhir dari utas aktif, lalu menerapkan pipeline optimasi 4-tahap:
    1. *CoT Stripping*: Membuang jejak `<think>...</think>` dari pesan-pesan terdahulu agar tidak menguras ribuan neuron output/input.
    2. *Two-Tier Windowing (10 + 6)*: 6 pesan paling akhir dikirim dengan presisi penuh (termasuk kutipan *quoted reply*), sedangkan pesan ke-7 s.d. ke-16 dipadatkan menjadi blok `[Intisari Percakapan Sebelumnya]` yang ringkas.
    3. *Attachment Deduplication*: Jika berkas `@doc` yang sama ditautkan berulang kali dalam satu utas, isi berkas hanya diserialisasi satu kali di blok konteks.
    4. *Session Reset / Fresh Branch*: Mendukung pembuatan obrolan baru atau paksaan *Bypass Cache KV* kapan saja.
  - *Why*: Menjaga kualitas dialog multi-giliran setara asisten kontemporer sambil menghemat hingga 65–75% konsumsi neuron Workers AI pada utas panjang.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Flow Diagram

```
┌────────────────────────────────────────────────────────────────────────────────────┐
│                   Antarmuka VZ Desk (TopBar & Hub -> Panel AI)                     │
├───────────────────────────────────────┬────────────────────────────────────────────┤
│  Tombol Pemicu Ringkas                │  Panel Asisten (AiThinkPanel)              │
│  • TopBar: [🧠 AI]                    │  • Header: "Penalaran AI Multi-Model"      │
│  • Bilah Cari Hub: [🧠 AI]            │  • Baris Utas: [+ Chat Baru] [Riwayat (N)] │
│                                       │  • Baris Pengaturan Lipat (Model · Mode)   │
│                                       │  • Gelembung Chat Multi-Giliran:           │
│                                       │    - Quoted Reply & Chip @Berkas Tertaut   │
│                                       │    - Sisip Cerdas 17 App & Buat Berkas Baru│
└───────────────────┬───────────────────┴─────────────────────┬──────────────────────┘
                    │                                         │
                    ▼                                         ▼
┌───────────────────────────────────────┐ ┌──────────────────────────────────────────┐
│  Mesin Memori Arisu Cloud (16 Pesan)  │ │  Sinkronisasi Riwayat Lintas Perangkat   │
│  • CoT Trace Pruning (<think> lama)   │ │  • Cache Lokal (localStorage per akun)   │
│  • Digest Kompresi Giliran Lama (1-10)│ │  • Endpoint /api/ai/threads (CRUD + Sync)│
│  • Presisi Penuh 6 Giliran Terakhir   │ │  • Isolasi Penuh ke DB Ke-23:            │
│  • Deduplikasi Konteks @Berkas        │ │    `vzdesk_ai_db` (Binding `DB_AI`)      │
└───────────────────────────────────────┴────────────────────────────────────────────┘
```

### Data Model & Isolated `vzdesk_ai_db` Schema
- **Skema Tabel Terisolasi di `vzdesk_ai_db` (`DB_AI`)**:
  - `ai_chat_threads`: `id` (PK), `owner_sub`, `owner_email`, `title`, `pinned` (`0`/`1`), `model_id`, `reasoning_mode`, `context_scope`, `active_doc_id`, `linked_doc_ids_json`, `messages_json`, `message_count`, `created_at`, `updated_at`.
  - Indeks: `idx_ai_threads_owner_updated (owner_sub, pinned DESC, updated_at DESC)`.
- **Struktur Pesan Percakapan (`AiChatMessage`)**:
  - `id`, `role` (`'user'` | `'assistant'`), `content` (teks utama), `reasoningTrace` (opsional, disimpan untuk tampilan UI namun otomatis dipangkas saat menyusun konteks giliran berikutnya), `createdAt`.
  - `quotedMessage`: `{ messageId, role, authorLabel, excerpt }` (untuk fitur *Quoted Reply*).
  - `linkedDocs`: `Array<{ id, title, type }>` (daftar berkas spesifik yang ditautkan dengan `@` atau tombol `+`).
  - `meta`: `{ model, provider, reasoningMode, cached, latencyMs, fallbackReason }`.

### Interactive Component & State Mapping
- **Baris Pengaturan Model/Mode Lipat (*Collapsible Config Strip*)**: Secara default menampilkan ringkasan satu baris (`Llama 3.1 8B Fast · Cepat · Lintas Ruang Kerja`) dengan tombol *Ubah*; saat diklik, membuka dropdown 13 model, 4 mode penalaran, dan cakupan konteks.
- **Pemilih `@` & `+ Tautkan Berkas`**: Mendeteksi ketikan `@kueri` di `textarea` atau klik tombol `+ Berkas`, memfilter daftar berkas dari 17 aplikasi secara langsung, dan menambahkan berkas ke daftar chip tertaut di atas input.
- **Quoted Reply Banner**: Saat pengguna mengklik ikon *Kutip* pada gelembung pesan pengguna atau jawaban AI, kutipan muncul di atas kotak ketik (dengan tombol `×` untuk membatalkan) dan disertakan secara eksplisit dalam payload pesan berikutnya.
- **Menu Buat Berkas Baru dari Jawaban AI**: Menyediakan pilihan pembuatan berkas baru 1-klik (`Dokumen VZ Docs`, `Tabel VZ Sheets`, `Slide VZ Presentations`, `Survei VZ Forms`, atau `Diagram VZ Flowcharts`) yang langsung memformat isi jawaban AI menggunakan mesin `applyAiOutputToDocument` dan membuka berkas baru tersebut di editor.

---

## 5. Rencana Pengujian & Verifikasi Kualitas

1. **Pengujian Unit (`tsx --test`) & Kompilasi**:
   - Menambahkan pengujian unit untuk mesin **Deep Optimized 16-Message Memory** (memastikan pemangkasan `<think>`, kompresi pesan lama + presisi 6 pesan terakhir, penyertaan `quotedReply`, dan deduplikasi berkas `@doc` tertaut), serta pengujian CRUD & isolasi `vzdesk_ai_db`.
   - Menjalankan `compile_applet` dan `lint_applet` hingga 0 error.
2. **Verifikasi Peramban Nyata**:
   - Memverifikasi bahwa tombol di `TopBar` dan Hub telah berubah menjadi **`AI`** yang ringkas, sedangkan saat diklik menampilkan panel **Penalaran AI Multi-Model** dengan fitur **+ Chat Baru**, **Riwayat Percakapan** (Pin, Ganti Judul, Hapus), **Quoted Reply**, penautan berkas **`@` / `+`**, serta **Buat Berkas Baru dari Jawaban AI**.
