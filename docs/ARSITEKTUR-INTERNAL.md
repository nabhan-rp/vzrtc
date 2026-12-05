# Cetak Biru Arsitektur Internal `vzrtc` (Repo-Only)

> **Catatan**: Dokumen ini hanya untuk referensi rekayasa internal repositori `github.com/nabhan-rp/vzrtc` dan tidak pernah ditampilkan di antarmuka pengguna akhir.

## 1. Pemetaan Layanan, Subdomain & Binding Edge (1 Worker Paid: `vzrtc`)

| Subdomain | Layanan | Durable Object | Database D1 (10 GB / DB) | Penyimpanan Media R2 (APAC) |
| :--- | :--- | :--- | :--- | :--- |
| *(Cross-Service)* | Master & Global Config | — | `DB_MASTER` (`vz_rtc_db`) | — |
| `talk.vz.gay` | Panggilan 1:1 Privat | `TalkSignalingDO` | `DB_TALK` (`vz_talk_db`) | — |
| `room.vz.gay` | Konferensi Video 100+ | `ConferenceRoomDO` | `DB_ROOM` (`vz_room_db`) | `RTC_MEDIA` (`vz-rtc-media`, prefix `room/recordings/*`) |
| `cast.vz.gay` | Podcast Live & Direktori | `CastStageDO` | `DB_CAST` (`vz_cast_db`) | `RTC_MEDIA` (`vz-rtc-media`, prefix `cast/episodes/*`, `cast/covers/*`) |

- **Kapasitas D1 Awal**: 4 × 10 GB = **40 GB** (terisolasi per layanan, siap diperluas lewat registrasi `db_shards` di `vz_rtc_db`).
- **Custom Domain CDN R2**: `https://rtc.vz.cdn.jajanserver.biz.id` (mengikuti pola `*.vz.cdn.jajanserver.biz.id` dengan *Public Development URL* nonaktif).

## 2. Alur Keamanan & Kontrol Akses

1. **Hashing PIN**: PIN ruang disimpan sebagai hash `scrypt` (`salt:derivedKey`) di server dan diverifikasi menggunakan `crypto.timingSafeEqual`. Plaintext maupun hash PIN tidak pernah dikirim ke client.
2. **Pemisahan Visibilitas**:
   - `public`: Terindeks (`index, follow`), tampil pada `/api/links/public`, `/api/cast/episodes`, `/api/cast/spaces`, dan `/api/cast/rss.xml` (dengan URL enclosure `https://rtc.vz.cdn.jajanserver.biz.id/cast/episodes/...`).
   - `unlisted`: Dinonaktifkan dari indeks (`noindex, nofollow`), dikecualikan dari seluruh direktori publik & RSS, dapat diakses lewat tautan langsung.
   - `private`: `noindex, nofollow`, menegakkan kombinasi PIN tamu, Waiting Room WebSocket (`role=waiting` → `waiting-knock` → `admit-guest`/`deny-guest`), SSO-Only, atau Email SSO Allowlist.
3. **Privasi Media Opt-In**: `src/hooks/useOptInMedia.ts` tidak pernah memanggil `navigator.mediaDevices.getUserMedia()` di dalam `useEffect` atau lifecycle mount. Track audio/video hanya diminta pada event klik eksplisit pengguna.

## 3. Struktur Berkas Utama
- `src/utils/accessPolicy.ts` — Logika evaluasi kebijakan akses murni (teruji lewat `node:test`).
- `src/utils/routing.ts` — Resolusi subdomain, short invite path (`/c/`, `/r/`, `/e/`), canonical URL, dan `<meta name="robots">`.
- `src/utils/sfuPagination.ts` — Prioritas pembicara aktif, grid pagination, dan simulcast adaptif.
- `src/hooks/useOptInMedia.ts` — Pengontrol mikrofon & kamera opt-in.
- `server.ts` — Server Express + WebSocket lokal/preview yang mencerminkan kontrak Worker `vzrtc`.
- `cloudflare/schema-master.sql`, `schema-talk.sql`, `schema-room.sql`, `schema-cast.sql` — 4 skema migrasi D1 modular.
- `cloudflare/durable-objects.ts` & `cloudflare/worker-rtc.ts` — Entry point Worker produksi dengan 4 D1 bindings + 1 R2 APAC binding.
