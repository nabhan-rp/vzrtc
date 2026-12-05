# Changelog

Semua perubahan penting pada proyek **VZ Talk, Room & Cast** (`talk.vz.gay`, `room.vz.gay`, `cast.vz.gay`) dicatat di berkas ini. Proyek saat ini berada pada fase pengembangan aktif (`dev version`).

## [0.2.0-dev] - 2026-12-04

### Ditambahkan
- **Integrasi Resmi Auth0 React SDK** (`@auth0/auth0-react`) terhubung ke tenant `accounts.vz.gay` (`PqjsixbM2v5m1x9BWakveyXx8GuXj0Im`) untuk Login, Sign Up, Logout, serta verifikasi Bearer Token sisi server.
- **Dashboard Kelola Tautan & Kontrol Akses (`/dashboard`)** khusus pengguna yang masuk dengan Auth0 SSO untuk membuat, mengubah, menonaktifkan, dan menghapus tautan per subdomain (`talk.vz.gay/c/*`, `room.vz.gay/r/*`, `cast.vz.gay/e/*`).
- **Kebijakan Akses Hybrid (Duo + Meet + Zoom + Teams + Jitsi)**:
  - **Publik (Terindeks)**: Tampil pada direktori terbuka & RSS 2.0 (untuk Cast).
  - **Tidak Publik (Unlisted)**: Tersembunyi dari direktori, RSS, dan mesin pencari (`noindex, nofollow`), dapat dibuka lewat tautan langsung.
  - **Pribadi**: Mendukung **Kode PIN Tamu** (di-hash dengan `scrypt`), **Ruang Tunggu Host real-time** via WebSocket (`waiting-knock` / `admit-guest` / `deny-guest`), **Wajib Login SSO**, dan **Allowlist Email SSO**.
- **Aturan Wajib Login Auth0 Khusus**:
  - **VZ Talk (`talk.vz.gay`)**: Wajib login Auth0 SSO bagi penelpon maupun penerima (model 1:1 personal).
  - **VZ Cast (`cast.vz.gay`)**: Direktori publik, pemutar episode, siaran live publik, dan RSS 2.0 terbuka tanpa login; menerbitkan episode dan memulai siaran live wajib login Auth0 SSO.
- **Privasi Kamera & Mikrofon Opt-In Penuh (`useOptInMedia`)**: Browser tidak pernah meminta izin kamera atau mikrofon saat halaman dibuka atau saat bergabung ke ruang—izin hanya diminta ketika tombol **Aktifkan Mikrofon** / **Aktifkan Kamera** ditekan.
- **Navigasi Fokus Per Subdomain + App Switcher**: Wordmark dinamis sesuai subdomain (`talk.vz.gay`, `room.vz.gay`, `cast.vz.gay`) dengan menu pengalih layanan cepat.
- **Halaman Panduan Penggunaan (`/guide`)** dan **Changelog In-App (`/changelog`)** bagi pengguna akhir.
- **Dokumentasi Khusus Repo (`/docs/`)**: Panduan deploy Cloudflare untuk Worker `vzrtc` dengan **4 database D1 terpisah** (`vz_rtc_db` master, `vz_talk_db`, `vz_room_db`, `vz_cast_db` · kapasitas 40 GB), **2 namespace Workers KV khusus `vzrtc`** (`RTC_LINKS_KV` / `vzrtc-links-kv` dan `RTC_CACHE_KV` / `vzrtc-cache-kv`, terpisah dari `vzmail` / `links.vz.gay`), dan **bucket R2 APAC terpadu** (`vz-rtc-media` pada Custom Domain CDN `rtc.vz.cdn.jajanserver.biz.id`), pengaturan Auth0 SSO multi-subdomain, serta cetak biru arsitektur internal (tidak ditampilkan di antarmuka publik).
- **Proteksi Rate-Limit PIN & Cache Edge KV**: Pembatasan percobaan PIN salah maksimal 5 kali per menit per IP + slug (HTTP 429 ramah pengguna), cache edge deskriptor shortlink aman, cache SHA-256 verifikasi Auth0, dan cache XML RSS 2.0.

### Diubah & Dihapus
- Menghapus seluruh teks teknis/infrastruktur internal (biaya Cloudflare Workers Paid, kuota 1.000 GB, R2 Rp 0 Egress, SFU/TURN, Durable Objects, halaman Arsitektur publik) dari UI yang terlihat oleh pengguna akhir.

## [0.1.0-dev] - 2026-12-03

### Ditambahkan
- Purwarupa awal 3-in-1: panggilan 1:1 VZ Talk, konferensi video grup VZ Room dengan grid pagination 100+ peserta, serta VZ Cast dengan pemutar audio persisten, ruang live audio, dan RSS 2.0.
