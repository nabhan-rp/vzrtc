# Cetak Biru Arsitektur Internal (Repo-Only)

> **Catatan**: Dokumen ini hanya untuk referensi rekayasa internal di repositori dan tidak pernah ditampilkan di antarmuka pengguna akhir.

## 1. Pemetaan Layanan & Komponen Edge

| Subdomain | Layanan | Transport & Signaling | Penyimpanan & Akses |
| :--- | :--- | :--- | :--- |
| `talk.vz.gay` | Panggilan 1:1 Privat | WebRTC P2P + `TalkSignalDO` + Cloudflare Realtime STUN/TURN | Auth0 SSO wajib dua arah + tabel `managed_links` (D1) |
| `room.vz.gay` | Konferensi Video 100+ | `RoomStateDO` (presence, chat, Waiting Room) + Grid Pagination & Adaptive Simulcast | Hybrid Guest/PIN/Waiting Room/Allowlist di `managed_links` (D1) |
| `cast.vz.gay` | Podcast Live & Direktori | `CastStageDO` (stage audio, antrean angkat tangan) + R2 Zero-Egress + RSS 2.0 | Direktori publik `visibility='public'`, mutasi wajib Auth0 SSO |

## 2. Alur Keamanan & Kontrol Akses

1. **Hashing PIN**: PIN ruang disimpan sebagai hash `scrypt` (`salt:derivedKey`) di server dan diverifikasi menggunakan `crypto.timingSafeEqual`. Plaintext maupun hash PIN tidak pernah dikirim ke client.
2. **Pemisahan Visibilitas**:
   - `public`: Terindeks (`index, follow`), tampil pada `/api/links/public`, `/api/cast/episodes`, `/api/cast/spaces`, dan `/api/cast/rss.xml`.
   - `unlisted`: Dinonaktifkan dari indeks (`noindex, nofollow`), dikecualikan dari seluruh direktori publik & RSS, dapat diakses lewat tautan langsung.
   - `private`: `noindex, nofollow`, menegakkan kombinasi PIN tamu, Waiting Room WebSocket (`role=waiting` → `waiting-knock` → `admit-guest`/`deny-guest`), SSO-Only, atau Email SSO Allowlist.
3. **Privasi Media Opt-In**: `src/hooks/useOptInMedia.ts` tidak pernah memanggil `navigator.mediaDevices.getUserMedia()` di dalam `useEffect` atau lifecycle mount. Track audio/video hanya diminta pada event klik eksplisit pengguna.

## 3. Struktur Berkas Utama
- `src/utils/accessPolicy.ts` — Logika evaluasi kebijakan akses murni (teruji lewat `node:test`).
- `src/utils/routing.ts` — Resolusi subdomain, short invite path (`/c/`, `/r/`, `/e/`), canonical URL, dan `<meta name="robots">`.
- `src/utils/sfuPagination.ts` — Prioritas pembicara aktif, grid pagination, dan simulcast adaptif.
- `src/hooks/useOptInMedia.ts` — Pengontrol mikrofon & kamera opt-in.
- `server.ts` — Server Express + WebSocket lokal/preview yang mencerminkan kontrak Cloudflare Worker & D1.
- `cloudflare/schema.sql`, `cloudflare/durable-objects.ts`, `cloudflare/worker-rtc.ts` — Artefak produksi Cloudflare Workers Paid + D1 + R2.
