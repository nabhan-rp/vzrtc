# Peta Eksklusif Mode PWA (Navigasi, Lalu Lintas, Cuaca, Karbon VZ Green) & Penelusuran AI Multi-Model (`tour.vz.gay`)

Menambahkan kapabilitas telemetri peta eksklusif yang hanya muncul saat **VZ Tour** dibuka dalam mode aplikasi **PWA** (navigasi rute OSRM, estimasi keramaian lalu lintas, suhu & cuaca real-time, serta metrik peta karbon & intensitas grid listrik bergaya **VZ Green** `green.vz.gay`), menyembunyikan kontrol tersebut sepenuhnya di peramban biasa sambil mencantumkan daftar keuntungannya pada dialog panduan pemasangan PWA bergaya **VZ Convert** (`convert.vz.gay`), serta menghadirkan fitur **Penelusuran AI Wisata** yang mendukung model bawaan **Cloudflare Workers AI** (kuota neuron gratis harian Workers Paid) dan opsi model ringan **Google Gemini / Gemma Server** (`GEMINI_API_KEY`) seperti pada `search.vz.gay` dan `journal.vz.gay`.

## User Review & Critical Decisions

> [!IMPORTANT]
> Keputusan produk yang telah dikonfirmasi dari sesi tanya-jawab dan siap dieksekusi:

- **Pilihan Model Penelusuran AI**: Menyediakan pemilih model dengan default **`@cf/meta/llama-3.1-8b-instruct-fast`** (Cloudflare Workers AI) beserta variasi model ringan Workers AI (`Gemma 3 12B IT`, `Gemma 7B IT`, `Llama 3.2 3B`, `Mistral 7B`, `Qwen 1.5 7B`) dan opsi model ringan server Google GenAI (`gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`, `gemini-4-hydrogen`, `gemma-3-12b-it`) tanpa model flagship berbiaya mahal.
- **Perilaku Eksklusif PWA vs Peramban Biasa**: Tombol dan panel fitur peta PWA (Navigasi OSRM, Lalu Lintas, Cuaca, Karbon) **disembunyikan sepenuhnya** saat diakses melalui peramban biasa. Sebagai gantinya, tombol **Pasang App (PWA)** membuka laci/dialog panduan multi-OS bergaya `convert.vz.gay` yang mencantumkan seluruh benefit eksklusif PWA tersebut.
- **Cakupan Fitur Peta Mode PWA**: Mencakup navigasi rute jalan OSRM (garis jalur, jarak, waktu tempuh, estimasi emisi perjalanan), indeks keramaian lalu lintas sekitar, suhu & cuaca real-time Open-Meteo, serta metrik karbon VZ Green (`CO₂ ppm`, `PM2.5`, `US AQI`, dan intensitas karbon grid listrik PLN/global).

---

## 1. Overview & Core Concept

- **What It Does**:
  1. **Penelusuran AI Wisata (`Workers AI` + `Gemini/Gemma Lite`)**: Pengguna dapat menanyakan rekomendasi rute, itinerary, kuliner sekitar (`foods.vz.gay`), budaya (`culture.vz.gay`), maupun tips hemat karbon di bilah pencarian beranda dengan ringkasan AI terstruktur yang di-cache di KV tepi Cloudflare.
  2. **Dialog Panduan & Benefit Install PWA (Gaya `vzconvert`)**: Menampilkan daftar keuntungan memasang PWA VZ Tour (akses eksklusif Navigasi Rute, Lalu Lintas, Cuaca, dan Peta Karbon VZ Green), panduan langkah demi langkah untuk Windows/Linux, macOS, Android, dan iOS/iPadOS, tombol pasang 1-klik, serta verifikasi status PWA.
  3. **Telemetri & Navigasi Peta Eksklusif Mode PWA (Gaya `vzgreen` + OSRM)**: Saat aplikasi berjalan sebagai PWA, peta OpenStreetMap membuka panel interaktif untuk menghitung rute navigasi dari titik awal/GPS ke destinasi, melihat tingkat keramaian lalu lintas, memantau suhu & cuaca langsung, serta memeriksa kadar `CO₂ ppm`, `US AQI`, dan faktor emisi grid listrik regional.
- **Target Audience / Persona**: Pelancong nasional–mancanegara dan pengguna ekosistem `vz.gay` yang memasang aplikasi PWA di perangkat mobile maupun desktop untuk pendamping perjalanan lapangan.
- **Key Value**: Memberikan nilai tambah nyata bagi pengguna yang menginstal PWA VZ Tour dengan memanfaatkan 100% API terbuka gratis (Open-Meteo Weather, Open-Meteo Air Quality CAMS, OSRM Routing, Nominatim) dan kuota neuron bawaan Cloudflare Workers AI.

---

## 2. User Experience & Visual Design

- **Key User Flows**:
  1. **Alur Peramban Biasa (Non-PWA)**:
     - Di peta OpenStreetMap, pengguna hanya melihat peta wisata standar dan formulir kontribusi titik OSM (tanpa tombol navigasi, lalu lintas, cuaca, atau karbon).
     - Saat pengguna menekan tombol **Pasang App** di bilah hero, muncul dialog panduan pemasangan PWA yang menyoroti 4 benefit eksklusif PWA (Navigasi Turn-by-Turn, Keramaian Lalu Lintas, Cuaca Real-Time, dan Metrik Karbon VZ Green) beserta panduan per sistem operasi dan tombol aktivasi.
  2. **Alur Mode PWA Terpasang**:
     - Begitu dibuka sebagai PWA, peta menampilkan bilah instrumen eksklusif PWA di atas kanvas peta.
     - Pengguna memilih titik keberangkatan (lokasi GPS atau kota/destinasi awal) dan titik tujuan wisata: peta menggambar garis jalur navigasi OSRM, menampilkan jarak (km), durasi tempuh (menit), langkah arah jalan, indeks kepadatan lalu lintas, suhu & cuaca lokasi, kadar `CO₂ (ppm)` & `US AQI`, intensitas karbon grid PLN/global (`gCO₂/kWh`), serta perbandingan emisi perjalanan (Kereta KAI vs Bus vs Mobil/Pesawat).
  3. **Alur Penelusuran AI di Beranda**:
     - Di bawah bilah pencarian utama, pengguna dapat memilih model AI (kelompok **Cloudflare Workers AI — Termasuk di Workers Paid** atau **Google Gemini/Gemma Lite Server**) dan menekan tombol **Tanya AI Wisata** untuk mendapatkan ringkasan cerdas yang merujuk pada katalog destinasi, artikel UGC, dan informasi ekosistem `vz.gay`.
- **Visual Identity & Theme**:
  - Mempertahankan palet **Atmospheric Minimalism & High-Craft Dark UI** (`#090b10` obsidian canvas, `#00F5D4` cyan luminescence, `#38BDF8` sky horizon) dengan dukungan penuh mode Terang/Gelap (`@custom-variant dark`).
  - Seluruh angka metrik (`CO₂ ppm`, `US AQI`, `°C`, `gCO₂/kWh`, jarak `km`, durasi, dan estimasi emisi `kg CO₂e`) menggunakan angka tabular (`font-mono tabular-nums`) dan pemisah teks bersih (`·`) tanpa tumpukan kapsul/badge berlebihan.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Pengaturan Binding Workers AI & Pilihan Model Hemat Kuota**
  - *Chosen Approach*: Menambahkan binding `[ai] binding = "AI"` pada konfigurasi Wrangler (serta dukungan fallback REST Cloudflare AI dan SDK `@google/genai` server-side untuk model ringan `gemini-3.1-flash-lite`, `gemini-2.5-flash-lite`, `gemini-4-hydrogen`, dan `gemma-3-12b-it`), ditambah cache KV tepi selama 10 menit per kombinasi kueri + model.
  - *Why*: Memaksimalkan kuota 10.000 neuron gratis harian yang sudah termasuk pada paket Cloudflare Workers Paid seperti di `search.vz.gay` dan `journal.vz.gay`, sekaligus memberi fleksibilitas beralih ke model ringan Gemini/Gemma server tanpa menguras biaya pada model flagship.
- **Decision 2: Penyembunyian Mutlak Kontrol Peta PWA di Browser Biasa**
  - *Chosen Approach*: Mengevaluasi status PWA di sisi klien (`display-mode: standalone`, `navigator.standalone`, atau status PWA terverifikasi). Jika bernilai `false`, komponen kontrol Navigasi, Lalu Lintas, Cuaca, dan Karbon tidak di-render sama sekali di peta, dan informasinya ditempatkan di dalam dialog **Pasang App (PWA)**.
  - *Why*: Sesuai permintaan pengguna agar antarmuka peta di browser tetap bersih tanpa tombol terkunci yang memenuhi layar, sementara insentif pemasangan PWA dijelaskan secara elegan di dalam modal panduan instalasi seperti pola benefit login SSO/PWA pada `convert.vz.gay`.
- **Decision 3: Kombinasi API Terbuka 100% Gratis (Pola `vzgreen` + OSRM)**
  - *Chosen Approach*: Mengadopsi mesin `carbonMonitor` dari `vzgreen` (`api.open-meteo.com` untuk cuaca/suhu, `air-quality-api.open-meteo.com` untuk `CO₂ ppm`, `PM2.5`, `US AQI`, serta faktor emisi grid PLN JAMALI/Sumatera/Kalimantan/Sulawesi & IEA) dan menggabungkannya dengan `router.project-osrm.org` untuk rute navigasi dan estimasi kelancaran lalu lintas.
  - *Why*: Memberikan data telemetri nyata dan akurat di seluruh Indonesia maupun internasional tanpa biaya langganan API pihak ketiga.

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Flow Diagram

```
┌──────────────────────────────────────────────────────────────────────────────┐
│                        Antarmuka Klien VZ Tour (Next.js)                     │
├──────────────────────────────────────┬───────────────────────────────────────┤
│   Beranda & Penelusuran AI Wisata    │   Peta OSM & Detektor Mode PWA        │
│  • Pemilih Model:                    │  • Browser Biasa (!isPwaActive):      │
│    - Workers AI (Llama 3.1 8B Fast,  │    - Kontrol PWA disembunyikan penuh  │
│      Gemma 3 12B, Mistral, Qwen)     │    - Modal "Pasang App" menampilkan   │
│    - Gemini/Gemma Lite Server        │      daftar benefit & panduan 4 OS    │
│  • Ringkasan Itinerary & Tips Karbon │  • Mode PWA Aktif (isPwaActive):      │
│                                      │    - Garis Navigasi Rute OSRM         │
│                                      │    - Indeks Keramaian Lalu Lintas     │
│                                      │    - Suhu, Cuaca & Angin Open-Meteo   │
│                                      │    - CO2 ppm, AQI & Grid PLN VZ Green │
└──────────────────┬───────────────────┴───────────────────┬───────────────────┘
                   │                                       │
                   ▼                                       ▼
┌──────────────────────────────────────┐ ┌─────────────────────────────────────┐
│   Endpoint Penelusuran AI Server     │ │  Endpoint Telemetri & Rute Peta     │
│  • Cache Tepi KV (TTL 10 menit)      │ │  • Cache Tepi KV (TTL 10 menit)     │
│  • Eksekutor Workers AI (env.AI)     │ │  • Open-Meteo Weather & Air Quality │
│  • Eksekutor Gemini/Gemma Lite SDK   │ │  • OSRM Routing & Estimasi Trafik   │
│  • Konteks Katalog D1 VZ Tour        │ │  • Kalkulator Grid PLN & Emisi Rute │
└──────────────────────────────────────┘ └─────────────────────────────────────┘
```

### Data Model & State
- **Katalog Model AI (`AiSearchModelOption`)**: Menyimpan daftar model yang diizinkan di server beserta label penyedia (`workers-ai` atau `gemini-server`), nama tampilan, dan indikator hemat kuota.
- **Payloads Telemetri Peta PWA (`PwaMapTelemetryPayload`)**:
  - `weather`: Suhu (`°C`), kelembapan (`%`), kecepatan angin (`km/h`), dan deskripsi kondisi cuaca.
  - `carbon`: Kadar `CO₂ (ppm)`, `PM2.5 (µg/m³)`, `US AQI`, kategori kualitas udara, nama grid listrik regional (mis. `Grid PLN Jawa–Madura–Bali (JAMALI)`), dan faktor `gCO₂/kWh`.
  - `navigation`: Koordinat asal & tujuan, geometri garis rute (GeoJSON/koordinat polyline), jarak (`km`), durasi (`menit`), daftar instruksi belokan, indeks kelancaran lalu lintas (`Lancar`, `Sedang`, `Padat`), serta perbandingan jejak emisi perjalanan (`Kereta Api`, `Bus`, `Mobil`).

### Interactive Component & State Mapping
- **Modal Panduan & Benefit PWA**: Memiliki tab panduan per sistem operasi (`Windows & Linux`, `macOS`, `Android`, `iOS / iPadOS`), daftar 4 benefit eksklusif peta PWA, tombol pemicu `beforeinstallprompt` 1-klik, dan sakelar konfirmasi pemasangan PWA yang menyinkronkan state secara instan ke komponen peta.
- **Panel Peta Mode PWA**: Hanya di-render saat state PWA aktif; memungkinkan pengguna memilih titik awal & tujuan, menggambar garis rute biru-sian di atas peta Leaflet, dan memperbarui metrik cuaca, karbon, serta lalu lintas secara langsung.
- **Panel Penelusuran AI**: Memvalidasi panjang kueri dan pilihan model dari daftar terotorisasi, menampilkan indikator pemrosesan, serta merender hasil penelusuran bersama tautan referensi destinasi terkait.

### Security & Reliability Safeguards
- **Daftar Putih Host Eksternal & Model Terkunci**: Server hanya menghubungi domain resmi (`api.open-meteo.com`, `air-quality-api.open-meteo.com`, `router.project-osrm.org`, `nominatim.openstreetmap.org`) dengan batas waktu ketat, serta memvalidasi ID model AI terhadap daftar putih server sehingga pengguna tidak dapat memicu model flagship berbiaya tinggi.
- **Perlindungan Kunci & Batas Laju**: `GEMINI_API_KEY` dan token Cloudflare hanya dibaca di sisi server (tidak pernah dikirim ke peramban), setiap endpoint dilengkapi batas laju per IP, dan hasil kueri disimpan di KV cache tepi untuk menghemat kuota neuron.

---

## 5. Rencana Pengujian & Verifikasi Kualitas

Setelah implementasi selesai, verifikasi menyeluruh dilakukan dengan tahapan berikut:
1. **Kompilasi, Linting & Pengujian Unit (`tsx --test`)**:
   - Menjalankan `compile_applet` dan `lint_applet` untuk memastikan build OpenNext/Next.js dan aturan TypeScript/ESLint bersih.
   - Menambahkan dan menjalankan pengujian unit untuk kalkulator grid karbon VZ Green, parser rute/lalu lintas OSRM, serta validator daftar model Workers AI & Gemini Lite.
2. **Verifikasi Peramban Nyata dengan `playwright-cli`**:
   - **Mode Browser Biasa (Non-PWA)**: Memverifikasi secara terprogram di halaman Peta OSM bahwa tombol/panel Navigasi, Lalu Lintas, Cuaca, dan Karbon **tidak muncul** di DOM peta, lalu membuka modal **Pasang App** dan memverifikasi bahwa daftar benefit eksklusif PWA serta panduan 4 OS tampil lengkap.
   - **Mode PWA Aktif**: Mengaktifkan mode PWA dan memverifikasi bahwa panel Navigasi Rute OSRM, Indeks Lalu Lintas, Suhu/Cuaca Open-Meteo, serta Metrik Peta Karbon VZ Green (`CO₂ ppm`, `US AQI`, `Grid PLN`, dan emisi rute) tampil dan berfungsi penuh di peta.
   - **Penelusuran AI Multi-Model**: Memverifikasi pemilih model (Workers AI default `Llama 3.1 8B Fast` & opsi model ringan Gemini/Gemma) dan menjalankan penelusuran AI hingga hasil tampil tanpa error konsol di tampilan desktop (1440×900) maupun mobile (390×844).
