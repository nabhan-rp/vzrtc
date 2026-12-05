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

## 2. Lapisan Akselerasi Edge — 2 Namespace Workers KV Khusus `vzrtc`

Terisolasi penuh dari `KV_LINKS` dan `KV_CACHE` milik `vzmail` (`links.vz.gay`) pada akun Cloudflare yang sama:

| Binding Worker | Namespace Cloudflare | Pola Key KV | TTL | Aturan Keamanan & Invalidasi |
| :--- | :--- | :--- | :--- | :--- |
| `RTC_LINKS_KV` | `vzrtc-links-kv` | `rtc:link:<talk\|room\|cast>:<slug>` | 300 dtk | Hanya menyimpan deskriptor publik aman (tanpa `pin_hash` & tanpa daftar email Allowlist mentah). Langsung dihapus via `purgeLinkDescriptorCache()` saat tautan diubah/dinonaktifkan/dihapus. |
| `RTC_CACHE_KV` | `vzrtc-cache-kv` | `rtc:auth0:<sha256_hex>` | 300 dtk | Cache respons `/userinfo` Auth0 lintas isolate; Bearer token selalu di-hash SHA-256 sebelum dijadikan key. |
| `RTC_CACHE_KV` | `vzrtc-cache-kv` | `rtc:cast:rss:v1` | 120 dtk | Cache XML RSS 2.0 episode publik (`X-Cache: HIT\|MISS`); dihapus via `purgeCastRssCache()` saat episode publik baru diterbitkan. |
| `RTC_CACHE_KV` | `vzrtc-cache-kv` | `rtc:pinrl:<ip>:<service>:<slug>` | 60 dtk | Penghitung anti brute-force PIN (maks. 5 percobaan gagal per menit → HTTP 429 dengan header `Retry-After`); dihapus saat PIN valid. |
| `RTC_CACHE_KV` | `vzrtc-cache-kv` | `rtc:cfg:maintenance` | 60 dtk | Cache status `maintenance_mode` dari `DB_MASTER.global_config` agar `/api/config` tidak membebani baca D1 pada setiap kunjungan halaman. |
| `RTC_CACHE_KV` | `vzrtc-cache-kv` | `rtc:usersync:<sha256_sub>` | 3600 dtk | Throttle upsert profil Auth0 ke `DB_MASTER.users` maksimal 1×/jam per pengguna untuk menghemat D1 *Rows Written* (sementara `audit_logs` tetap dicatat penuh). |

- **Optimasi Index D1 (Hemat Rows Read & Rows Written)**:
  - Query Dashboard (`GET /api/links/mine`) menggunakan `WHERE owner_sub = ? ORDER BY created_at DESC` murni agar langsung menembak `idx_*_links_owner` tanpa *full table scan* dan tanpa index tambahan `owner_email`.
  - Seluruh direktori publik (`room_links`, `cast_links`, `cast_episodes`, `cast_live_spaces`) dan `db_shards` memakai **SQLite Partial Index** (`WHERE visibility = 'public' ...` / `WHERE is_active = 1`) sehingga baris privat, *unlisted*, atau siaran selesai tidak menambah beban *Rows Written*.

## 3. Alur Keamanan & Kontrol Akses

1. **Hashing PIN & Proteksi Brute-Force**: PIN ruang disimpan sebagai hash `scrypt` (`salt:derivedKey`) di server dan diverifikasi menggunakan `crypto.timingSafeEqual`. Plaintext maupun hash PIN tidak pernah dikirim ke client maupun disimpan di `RTC_LINKS_KV`. Percobaan salah dibatasi maks. 5 kali/menit per IP + slug (HTTP 429).
2. **Pemisahan Visibilitas**:
   - `public`: Terindeks (`index, follow`), tampil pada `/api/links/public`, `/api/cast/episodes`, `/api/cast/spaces`, dan `/api/cast/rss.xml` (dengan URL enclosure `https://rtc.vz.cdn.jajanserver.biz.id/cast/episodes/...`).
   - `unlisted`: Dinonaktifkan dari indeks (`noindex, nofollow`), dikecualikan dari seluruh direktori publik & RSS, dapat diakses lewat tautan langsung.
   - `private`: `noindex, nofollow`, menegakkan kombinasi PIN tamu, Waiting Room WebSocket (`role=waiting` → `waiting-knock` → `admit-guest`/`deny-guest`), SSO-Only, atau Email SSO Allowlist.
3. **Privasi Media Opt-In**: `src/hooks/useOptInMedia.ts` tidak pernah memanggil `navigator.mediaDevices.getUserMedia()` di dalam `useEffect` atau lifecycle mount. Track audio/video hanya diminta pada event klik eksplisit pengguna.

## 4. Struktur Berkas Utama
- `src/utils/accessPolicy.ts` — Logika evaluasi kebijakan akses murni (teruji lewat `node:test`).
- `src/utils/pinRateLimit.ts` — Logika TTL rate-limiter anti brute-force PIN murni (teruji lewat `node:test`).
- `src/utils/routing.ts` — Resolusi subdomain, short invite path (`/c/`, `/r/`, `/e/`), canonical URL, dan `<meta name="robots">`.
- `src/utils/sfuPagination.ts` — Prioritas pembicara aktif, grid pagination, dan simulcast adaptif.
- `src/hooks/useOptInMedia.ts` — Pengontrol mikrofon & kamera opt-in.
- `server.ts` — Server Express + WebSocket lokal/preview yang mencerminkan kontrak Worker `vzrtc`.
- `cloudflare/schema-master.sql`, `schema-talk.sql`, `schema-room.sql`, `schema-cast.sql` — 4 skema migrasi D1 modular.
- `cloudflare/durable-objects.ts` & `cloudflare/worker-rtc.ts` — Entry point Worker produksi dengan 4 D1 bindings + 2 KV bindings (`RTC_LINKS_KV`, `RTC_CACHE_KV`) + 1 R2 APAC binding.
