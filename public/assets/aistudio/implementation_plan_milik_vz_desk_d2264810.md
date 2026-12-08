# Penalaran AI Multi-Model, Penelusuran Lintas Ruang Kerja & Sisip Cerdas 17 Aplikasi (`desk.vz.gay`)

Mengadopsi dan mengembangkan arsitektur AI multi-model dari **VZ Tour** (`tour.vz.gay`) ke dalam ekosistem **VZ Desk** (`desk.vz.gay` dan 17 aplikasi hybrid `*.vz.gay`), menghadirkan dukungan penuh **Cloudflare Workers AI** (kuota neuron gratis harian Workers Paid dengan default `@cf/meta/llama-3.1-8b-instruct-fast` plus model penalaran mendalam CoT/STEM) dan **Google Gemini / Gemma Lite Server** (`GEMINI_API_KEY`), dilengkapi **4 mode kedalaman penalaran terarah**, **cache KV tepi 10 menit (`DESK_KV`)**, **auto-fallback penyedia AI**, **Penelusuran & Sintesis AI Lintas Ruang Kerja di Hub**, serta fitur **Sisip & Terapkan Cerdas (Smart Apply)** yang berfungsi di seluruh 17 aplikasi VZ Desk.

## User Review & Critical Decisions

> [!IMPORTANT]
> Keputusan produk yang telah dikonfirmasi dari sesi tanya-jawab dan siap dieksekusi:

- **Katalog Model AI Multi-Penyedia (Default Workers AI)**: Menyediakan pemilih model terkelompok dengan default **`@cf/meta/llama-3.1-8b-instruct-fast`** (Cloudflare Workers AI), meliputi:
  1. **Cloudflare Workers AI — Cepat & Hemat Kuota (Workers Paid)**: `@cf/meta/llama-3.1-8b-instruct-fast` (Default), `@cf/google/gemma-3-12b-it`, `@cf/google/gemma-7b-it-lora`, `@cf/meta/llama-3.2-3b-instruct`, `@cf/mistral/mistral-7b-instruct-v0.2`, dan `@cf/qwen/qwen1.5-7b-chat-awq`.
  2. **Cloudflare Workers AI — Penalaran Mendalam & STEM (CoT)**: `@cf/deepseek-ai/deepseek-r1-distill-qwen-32b` (Penalaran Rantai Pikiran / CoT), `@cf/qwen/qwq-32b` (Logika, Matematika & Ekonometrika), dan `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (Sintesis Lintas Dokumen).
  3. **Google Gemini / Gemma Lite Server (`GEMINI_API_KEY`)**: `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`, `gemini-4-hydrogen`, dan `gemma-3-12b-it` (tanpa model flagship berbiaya mahal).
- **Cakupan Kapabilitas Lintas Ekosistem VZ Desk**: Mencakup **Penelusuran & Sintesis AI Lintas Ruang Kerja** langsung dari beranda Hub (`desk.vz.gay`) maupun laci **Penalaran AI** (mampu merangkum lintas berkas 17 aplikasi, pustaka sitasi **VZ Cite**, dan artikel **view.vz.gay** disertai rujukan dokumen yang dapat dibuka 1-klik), serta dukungan **Sisip & Terapkan Cerdas (Smart Apply)** untuk seluruh 17 aplikasi hybrid (bukan hanya Docs/Slide/Diary).
- **Mode Penalaran Terarah, Cache Tepi KV 10 Menit & Auto-Fallback**: Menyediakan 4 mode penalaran (`Cepat & Ringkas`, `Penalaran Mendalam Step-by-Step`, `Audit Data, Formula & Sitasi`, `Penyuntingan & Publikasi`), penyimpanan cache hasil di `DESK_KV` selama 10 menit (600 detik) untuk menghemat kuota neuron beserta opsi *Paksa Penalaran Baru (Bypass Cache)*, serta peralihan otomatis (*auto-fallback*) ke Workers AI apabila `GEMINI_API_KEY` tidak tersedia atau mengalami batas laju.

---

## 1. Overview & Core Concept

- **What It Does**:
  1. **Mesin Penalaran AI Multi-Model (`Workers AI` + `Gemini/Gemma Lite`)**: Menghubungkan binding `[ai] binding = "AI"` pada Cloudflare Worker (beserta dukungan REST API Cloudflare AI dan SDK server `@google/genai`) dengan daftar putih (*allowlist*) model resmi yang hemat kuota neuron dan bebas dari model flagship berbiaya mahal.
  2. **Penelusuran & Sintesis AI Lintas Ruang Kerja di Hub (`desk.vz.gay`)**: Menghadirkan bilah *Tanya & Telusuri Ruang Kerja dengan Penalaran AI* di dasbor Hub dan di dalam laci `Penalaran AI` untuk menjawab pertanyaan yang merentang banyak dokumen sekaligus (misalnya membandingkan angka di `VZ Sheets` dengan laporan di `VZ Docs`, memeriksa sitasi `VZ Cite`, atau merangkum diskusi `VZ Chat`), lengkap dengan daftar dokumen rujukan yang dapat diklik.
  3. **4 Mode Kedalaman Penalaran & Pelacak Jejak Pikiran (CoT)**: Menyesuaikan instruksi sistem, kedalaman analisis (`ThinkingLevel` pada model Gemini yang mendukung), serta memisahkan blok `<think>...</think>` dari model penalaran seperti `DeepSeek R1 Distill Qwen 32B` dan `QwQ 32B` ke dalam akordeon *Jejak Penalaran (Chain-of-Thought)* yang rapi.
  4. **Sisip & Terapkan Cerdas untuk Seluruh 17 Aplikasi Hybrid**: Mengubah hasil penalaran AI menjadi struktur data siap pakai sesuai aplikasi aktif—mulai dari paragraf dokumen (`VZ Docs`), baris tabel/CSV (`VZ Sheets`), slide baru (`VZ Presentations`), butir pertanyaan survei (`VZ Forms`), entri jurnal (`VZ Diary`), kolom tata letak (`VZ Press`), simpul diagram (`VZ Flowcharts`), catatan kanvas/vektor/3D/animasi (`VZ Draw`, `VZ Design`, `VZ Craft 3D`, `VZ Motion`), ekspresi LaTeX & rumus (`VZ Math`), interpretasi regresi (`VZ Ekonometrics`), kueri & metrik (`VZ Metrics`), hingga draf pesan/kebijakan/kontak (`VZ Chat`, `VZ Groups`, `VZ Contacts`).
- **Target Audience / Persona**: Peneliti, analis data, penulis, mahasiswa, dan tim kolaborasi di ekosistem `vz.gay` yang mengelola dokumen multi-format dan membutuhkan asisten penalaran lintas aplikasi yang cepat, transparan, dan hemat kuota server.
- **Key Value**: Mengubah panel AI satu-dokumen menjadi mesin kecerdasan ruang kerja terpadu yang bekerja langsung dengan kuota neuron gratis harian Cloudflare Workers Paid maupun kunci Gemini Lite server tanpa biaya tak terduga.

---

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Alur Penelusuran & Sintesis AI dari Beranda Hub (`desk.vz.gay`)**:
     - Di area pencarian/kontrol ruang kerja Hub, pengguna dapat menekan tombol **Tanya AI Ruang Kerja** atau memilih preset sintesis cepat (*Rangkum Dokumen Terbaru*, *Audit Konsistensi Data & Sitasi*, *Cari Keterkaitan Lintas Berkas*).
     - Laci **Penalaran AI** terbuka dalam cakupan **Lintas Ruang Kerja (17 Aplikasi + VZ Cite + view.vz.gay)**, secara otomatis memindai dokumen yang relevan dengan kueri, menampilkan jawaban terstruktur, dan menyertakan daftar **Dokumen Rujukan Ruang Kerja** dengan tombol **Buka Berkas** 1-klik.
  2. **Alur Penalaran Kontekstual & Pemilihan Model/Mode di Dalam Editor (17 Aplikasi)**:
     - Pengguna membuka laci **Penalaran AI** dari bilah atas editor (`TopBar`), lalu memilih:
       - **Model AI**: Dropdown terkelompok (*Cloudflare Workers AI — Cepat & Hemat Kuota*, *Cloudflare Workers AI — Penalaran Mendalam & STEM*, dan *Google Gemini / Gemma Lite Server*) dengan default `Llama 3.1 8B Fast (Workers AI)`.
       - **Mode Penalaran**: Kontrol segmen 4 mode (`Cepat`, `Mendalam CoT`, `Audit Data & Sitasi`, `Editorial & Publikasi`).
       - **Cakupan Konteks**: Sakelar antara `Dokumen Aktif` atau `Dokumen Aktif + Lintas Ruang Kerja`.
     - Jika hasil diambil dari cache tepi `DESK_KV` (TTL 10 menit), baris metadata menampilkan keterangan `Cache Tepi KV · 0 Neuron` beserta tombol **Paksa Penalaran Baru** bila pengguna ingin menghitung ulang.
     - Jika model mengeluarkan blok penalaran rantai pikiran (`<think>...</think>`), antarmuka menampilkannya dalam bagian lipat (*collapsible*) **Jejak Penalaran (Chain-of-Thought)** di atas jawaban utama.
  3. **Alur Sisip & Terapkan Cerdas Lintas 17 Aplikasi**:
     - Di bawah hasil penalaran, tombol tindakan utama menyesuaikan secara dinamis dengan aplikasi yang sedang dibuka (misalnya **Terapkan Baris ke VZ Sheets**, **Tambahkan Slide ke VZ Presentations**, **Tambahkan Pertanyaan ke VZ Forms**, **Sisipkan Simpul ke VZ Flowcharts**, **Sisipkan Rumus ke VZ Math**, **Masukkan ke Draf VZ Chat**, atau **Sisipkan ke Dokumen**), selain tombol **Salin Hasil**.
- **Visual Identity & Theme**:
  - Mengikuti filosofi **Atmospheric Minimalism & High-Craft UI** dengan dukungan penuh tema Terang dan Gelap (`@custom-variant dark` — permukaan `#FFFFFF` / `#F8FAFC` pada mode terang dan `#0B0F17` / `#111827` pada mode gelap, dengan aksen nila-ungu `#6366F1` / `#8B5CF6`).
  - Mematuhi disiplin **Zero-Pill Metadata**: informasi model, penyedia (`Workers AI` / `Gemini Lite`), durasi respons (`ms`), status cache (`Cache Tepi KV` / `Inferensi Langsung`), dan jumlah dokumen konteks ditampilkan sebagai baris teks bersih dengan pemisah titik tengah (`·`) dan angka tabular (`font-mono tabular-nums`), tanpa tumpukan lencana kapsul yang ramai.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Arsitektur Multi-Model dengan Default Workers AI (`@cf/meta/llama-3.1-8b-instruct-fast`) & Allowlist Server Ketat**
  - *Chosen Approach*: Menambahkan binding `[ai] binding = "AI"` pada `wrangler.toml` dan memvalidasi setiap permintaan model terhadap daftar putih terotorisasi (6 model cepat Workers AI, 3 model penalaran CoT/STEM Workers AI, dan 4 model ringan Gemini/Gemma Server).
  - *Why*: Memastikan biaya operasional tetap nol/minimal dengan memanfaatkan 10.000 neuron gratis harian pada paket Cloudflare Workers Paid seperti di `tour.vz.gay`, `search.vz.gay`, dan `journal.vz.gay`, sambil mencegah pemanggilan model flagship berbiaya tinggi.
- **Decision 2: Cache Tepi `DESK_KV` 10 Menit (600 Detik) & Auto-Fallback Lintas Penyedia**
  - *Chosen Approach*: Menyimpan respons penalaran di `DESK_KV` (serta cache memori TTL setara pada server lokal) menggunakan kunci hash deterministik `ai_think:v2:<sha256(model + mode + lang + prompt + contextHash)>` dengan `expirationTtl: 600`. Apabila pengguna memilih model Gemini saat `GEMINI_API_KEY` belum dikonfigurasi (atau terkena batas kuota), server otomatis beralih (*auto-fallback*) ke `@cf/meta/llama-3.1-8b-instruct-fast` di Workers AI (dan sebaliknya di lingkungan dev lokal) sambil menyertakan informasi fallback secara transparan pada metadata respons.
  - *Why*: Menghemat kuota neuron untuk pertanyaan berulang pada dokumen yang sama dan menjamin fitur Penalaran AI selalu berfungsi 100% tanpa kegagalan `503`.
- **Decision 3: Adaptor Sisip Cerdas (Smart Apply) Spesifik per Aplikasi untuk 17 Aplikasi Hybrid**
  - *Chosen Approach*: Membangun mesin transformasi terstruktur yang memetakan keluaran AI ke skema data asli masing-masing dari 17 aplikasi (misalnya mem-parsing tabel Markdown/CSV menjadi sel `sheetsData` di `VZ Sheets`, mem-parsing daftar pertanyaan menjadi objek `FormQuestion` di `VZ Forms`, atau mengubah daftar langkah menjadi simpul `FlowNode` & `FlowEdge` di `VZ Flowcharts`).
  - *Why*: Menghilangkan kebutuhan salin-tempel manual dan menjadikan Penalaran AI produktif di seluruh aplikasi dokumen, visual, kuantitatif, maupun komunikasi.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Flow Diagram

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│                     Antarmuka Klien VZ Desk (Hub & 17 Aplikasi)                  │
├────────────────────────────────────────┬─────────────────────────────────────────┤
│   Hub Penelusuran AI Lintas Ruang Kerja│   Laci Penalaran AI (AiThinkPanel)      │
│  • Bilah Tanya AI di Hub desk.vz.gay   │  • Pemilih 13 Model (3 Kelompok):       │
│  • Preset Sintesis Lintas 17 Aplikasi, │    - Workers AI Cepat (Default Llama 8B)│
│    Pustaka VZ Cite & view.vz.gay       │    - Workers AI Penalaran CoT (R1, QwQ) │
│  • Rujukan Berkas Ruang Kerja (1-Klik) │    - Gemini / Gemma Lite Server         │
│                                        │  • 4 Mode Penalaran & Toggle Bypass KV  │
│                                        │  • Akordeon Jejak Pikiran (<think> CoT) │
│                                        │  • Tombol Sisip Cerdas 17 Aplikasi      │
└───────────────────┬────────────────────┴────────────────────┬────────────────────┘
                    │                                         │
                    └────────────────────┬────────────────────┘
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│          Mesin Konteks & Transformasi Klien (aiReasoningEngine)                  │
│  • Pemindai & Peringkat Relevansi Lintas Dokumen (17 Aplikasi + Cite + Publikasi)│
│  • Parser Jejak Penalaran CoT (<think>...</think>) & Ekstraktor Kutipan Dokumen  │
│  • Adaptor Smart Apply 17 Skema Aplikasi (Docs, Sheets, Slides, Forms, Flow, dll)│
└────────────────────────────────────────┬─────────────────────────────────────────┘
                                         ▼
┌──────────────────────────────────────────────────────────────────────────────────┐
│               Endpoint Server & Edge Worker (/api/ai/think)                      │
│  1. Validasi Allowlist 13 Model & Normalisasi Mode Penalaran (fast/deep/audit/ed)│
│  2. Pemeriksaan Cache Tepi DESK_KV (TTL 600 detik) kecuali bypassCache = true    │
│  3. Eksekutor Utama & Auto-Fallback:                                             │
│     • Cloudflare Workers AI (env.AI.run / CF REST API)                           │
│     • Google GenAI Server SDK (@google/genai dengan ThinkingLevel kondisional)   │
│  4. Penyimpanan Hasil ke DESK_KV & Pengembalian Metadata (model, provider, cache)│
└──────────────────────────────────────────────────────────────────────────────────┘
```

### Data Model & State
- **Katalog Model Terotorisasi (`AiReasoningModelOption`)**:
  - Menyimpan `id`, `label`, `providerGroup` (`workers-ai-fast`, `workers-ai-reasoning`, `gemini-server`), `provider` (`workers-ai` | `gemini-server`), `badgeText`, `supportsCotTags`, dan `supportsGeminiThinkingLevel`.
  - Default konstanta: `DEFAULT_AI_REASONING_MODEL = '@cf/meta/llama-3.1-8b-instruct-fast'`.
- **Mode Kedalaman Penalaran (`AiReasoningMode`)**:
  - `'fast'` (*Cepat & Ringkas*), `'deep'` (*Penalaran Mendalam CoT*), `'audit'` (*Audit Data, Formula & Sitasi*), dan `'editorial'` (*Penyuntingan & Publikasi*).
- **Konteks Lintas Ruang Kerja (`WorkspaceAiContextBundle`)**:
  - Menggabungkan ringkasan dokumen aktif (`activeDoc`) dengan potongan konteks teratas dari dokumen ruang kerja yang cocok dengan kata kunci kueri (beserta ID, judul, jenis aplikasi, sitasi `VZ Cite`, dan status publikasi `view.vz.gay`), sehingga AI dapat merujuk dokumen secara akurat dan antarmuka dapat menampilkan tombol **Buka Berkas** untuk setiap dokumen yang dirujuk.
- **Metadata Respons Penalaran (`AiThinkResponsePayload`)**:
  - `answer` (teks jawaban bersih), `reasoningTrace` (isi blok `<think>...</think>` bila ada), `model` (ID model aktual yang dieksekusi), `requestedModel`, `provider` (`workers-ai` | `gemini-server`), `reasoningMode`, `cached` (`boolean`), `fallbackUsed` (`boolean`), `fallbackReason` (opsional), dan `latencyMs`.

### Interactive Component & State Mapping
- **Bilah Penelusuran AI di Hub (`desk.vz.gay`)**: Terintegrasi dengan pencarian ruang kerja; saat pengguna mengetik pertanyaan atau memilih tombol **Tanya Penalaran AI**, laci `AiThinkPanel` terbuka dalam mode cakupan `Lintas Ruang Kerja` dan langsung menjalankan sintesis lintas dokumen.
- **Pemilih Model, Mode & Cakupan di `AiThinkPanel`**:
  - Mengubah model, mode penalaran, atau cakupan konteks (`Dokumen Aktif` vs `Lintas Ruang Kerja`) langsung memperbarui parameter permintaan berikutnya dan menyimpan preferensi model pengguna di `localStorage`.
  - Sakelar **Segarkan / Bypass Cache KV** memungkinkan pengguna meminta inferensi baru meskipun kueri yang sama masih ada di cache 10 menit.
- **Adaptor Sisip & Terapkan Cerdas (`applyAiOutputToDocument`) untuk 17 Aplikasi**:
  - **01. Dokumen & Publikasi**:
    - `docs` & `diary`: Menyisipkan hasil Markdown/teks berformat ke akhir isi dokumen.
    - `sheets`: Mengekstrak tabel Markdown atau baris CSV dari jawaban AI dan menambahkannya ke baris kosong berikutnya pada `sheetsData` (beserta ringkasan catatan di konten).
    - `presentations`: Menambahkan objek slide baru (`SlideItem`) dengan judul dan poin-poin ringkasan dari jawaban AI ke array `slides`.
    - `forms`: Mengekstrak daftar pertanyaan dari jawaban AI dan menambahkannya sebagai butir pertanyaan baru (`FormQuestion`) ke dalam `formConfig.questions`.
    - `press`: Menambahkan teks/kolom artikel baru ke tata letak publikasi `VZ Press`.
  - **02. Visual, Diagram & 3D**:
    - `flowcharts`: Mengekstrak langkah-langkah berurutan dari jawaban AI menjadi simpul baru (`FlowNode`) yang saling terhubung (`FlowEdge`) di kanvas diagram alir.
    - `draw`, `design`, `craft`, `motion`: Menambahkan anotasi teks/spesifikasi cerdas ke catatan struktur proyek dan lapisan teks/adegan sehingga langsung terlihat di editor.
  - **03. Analitik & Kuantitatif**:
    - `math`: Mengekstrak ekspresi matematika/LaTeX atau rumus dari jawaban AI ke lembar kerja `VZ Math`.
    - `ekonometrics`: Menambahkan blok interpretasi statistik, hipotesis, dan catatan model regresi ke dokumen ekonometrika.
    - `metrics`: Mengekstrak blok kode SQL/metrik atau menambahkan catatan kueri analitik ke dasbor `VZ Metrics`.
  - **04. Komunikasi & Tim**:
    - `chat`: Menyisipkan hasil penalaran ke catatan/draf ruang obrolan atau mengirimkannya sebagai pesan ringkasan AI di kanal aktif.
    - `groups` & `contacts`: Menambahkan ringkasan kebijakan grup atau catatan profil kontak ke entri terkait.

### Security & Reliability Safeguards
- **Validasi Daftar Putih Model & Parameter SDK**: Server menolak model di luar daftar putih dan kembali ke `@cf/meta/llama-3.1-8b-instruct-fast`. Parameter `thinkingConfig` hanya dikirim ke model seri Gemini 3/4 yang mendukungnya (tidak pernah dikirim ke `gemma-3-12b-it` agar tidak memicu error 400 upstream).
- **Perlindungan Kunci & Header Telemetri**: `GEMINI_API_KEY` dan kredensial Cloudflare hanya diakses di sisi server; inisialisasi `GoogleGenAI` di server wajib menyertakan `httpOptions: { headers: { 'User-Agent': 'aistudio-build' } }`.

---

## 5. Rencana Pengujian & Verifikasi Kualitas

1. **Pengujian Unit (`tsx --test`) & Kompilasi**:
   - Membuat dan menjalankan unit test untuk validator daftar model (`AI_REASONING_MODELS`), pembuat kunci cache deterministik (`buildAiThinkCacheKey`), pemisah blok `<think>...</think>` CoT, pemindai konteks lintas dokumen 17 aplikasi, serta adaptor **Smart Apply** untuk seluruh 17 jenis aplikasi `DeskDocType`.
   - Menjalankan `compile_applet` dan `lint_applet` hingga 0 error.
2. **Verifikasi Peramban Nyata**:
   - Memverifikasi bilah **Tanya AI Ruang Kerja** di Hub `desk.vz.gay`, pemilih 13 model (Workers AI Cepat, Workers AI Penalaran CoT, dan Gemini/Gemma Lite Server), 4 mode penalaran, indikator cache KV, rujukan dokumen 1-klik, serta tombol **Sisip & Terapkan Cerdas** lintas aplikasi di tampilan desktop dan mobile.
