# Panduan Deploy Produksi — `vzrtc` (Cloudflare Workers Paid, Multi-D1 40 GB, 2 Workers KV, R2 APAC & Realtime)

> **Catatan**: Berkas ini hanya untuk maintainer di repositori `github.com/nabhan-rp/vzrtc` dan **tidak ditampilkan** pada antarmuka web publik.

Worker tunggal **`vzrtc`** (singkatan **R**oom, **T**alk, **C**ast & WebRTC) melayani 3 subdomain terpisah (`talk.vz.gay`, `room.vz.gay`, `cast.vz.gay`) dengan **4 database Cloudflare D1** (4 × 10 GB = **40 GB** kapasitas awal), **2 namespace Workers KV khusus `vzrtc`** (`vzrtc-links-kv` dan `vzrtc-cache-kv`), dan **1 bucket R2 APAC terpadu** (`vz-rtc-media`) menggunakan Custom Domain CDN **`rtc.vz.cdn.jajanserver.biz.id`**.

## 1. Prasyarat
- Akun Cloudflare dengan paket **Workers Paid** (mendukung Durable Objects, multi-binding D1, dan Workers KV).
- Node.js 20+ dan Wrangler CLI (`npx wrangler`).
- Zone DNS `vz.gay` dan `jajanserver.biz.id` aktif pada akun Cloudflare Anda.
- Konfigurasi Auth0 SSO sudah diperbarui (lihat `docs/AUTH0-SSO-SETUP.md`).

## 2. Buat 4 Database Cloudflare D1 (Total 40 GB · Lokasi APAC)

Satu Worker pada Workers Paid dapat mengikat beberapa database D1 sekaligus. Pemisahan 4 database ini mengantisipasi batas 10 GB per database D1 sekaligus mengisolasi beban tiap sub-layanan:

```bash
# 1. Login ke Cloudflare CLI
npx wrangler login

# 2. Buat 4 database D1 di wilayah Asia-Pacific (APAC)
npx wrangler d1 create vz_rtc_db  --location=apac
npx wrangler d1 create vz_talk_db --location=apac
npx wrangler d1 create vz_room_db --location=apac
npx wrangler d1 create vz_cast_db --location=apac
```

Salin masing-masing `database_id` yang dikembalikan CLI ke `wrangler.toml`:
- `DB_MASTER` → `vz_rtc_db` (konfigurasi global, profil pengguna, registrasi shard, audit log)
- `DB_TALK` → `vz_talk_db` (khusus `talk.vz.gay`)
- `DB_ROOM` → `vz_room_db` (khusus `room.vz.gay`)
- `DB_CAST` → `vz_cast_db` (khusus `cast.vz.gay`)

Jalankan migrasi keempat skema SQL terpisah:

```bash
npx wrangler d1 execute vz_rtc_db  --remote --file=./cloudflare/schema-master.sql
npx wrangler d1 execute vz_talk_db --remote --file=./cloudflare/schema-talk.sql
npx wrangler d1 execute vz_room_db --remote --file=./cloudflare/schema-room.sql
npx wrangler d1 execute vz_cast_db --remote --file=./cloudflare/schema-cast.sql
```

## 3. Buat 2 Namespace Cloudflare Workers KV Khusus `vzrtc`

> **Isolasi dari `vzmail` (`links.vz.gay`)**: Karena namespace `KV_LINKS` dan `KV_CACHE` sudah dipakai oleh layanan `vzmail` / `links.vz.gay` pada akun Cloudflare yang sama, `vzrtc` menggunakan nama namespace dan binding terpisah agar tidak bentrok:

```bash
npx wrangler kv namespace create vzrtc-links-kv
npx wrangler kv namespace create vzrtc-cache-kv
```

Salin masing-masing `id` yang dihasilkan CLI ke blok `[[kv_namespaces]]` di `wrangler.toml`:
- `RTC_LINKS_KV` → `vzrtc-links-kv` (cache edge deskriptor shortlink aman `rtc:link:<service>:<slug>`, TTL 300 detik)
- `RTC_CACHE_KV` → `vzrtc-cache-kv` (cache verifikasi Auth0 SHA-256 `rtc:auth0:<sha256>`, cache RSS 2.0 `rtc:cast:rss:v1`, serta rate-limit PIN `rtc:pinrl:<ip>:<service>:<slug>`)

## 4. Buat Bucket R2 Terpadu (`vz-rtc-media`) di Wilayah APAC & Custom Domain CDN

Mengikuti standar bucket R2 lain pada akun Anda (`desk.vz.cdn.jajanserver.biz.id` dan `games.vz.cdn.jajanserver.biz.id`):

```bash
npx wrangler r2 bucket create vz-rtc-media --location=apac
```

### Pasang Custom Domain & Matikan Public Development URL
1. Buka Cloudflare Dashboard → **R2 Object Storage** → **`vz-rtc-media`** → **Settings**.
2. Pada bagian **Custom Domains**, klik **+ Add** dan masukkan:
   ```text
   rtc.vz.cdn.jajanserver.biz.id
   ```
3. Pastikan **Public Development URL** tetap **Disabled** (nonaktif) agar akses publik hanya melalui Custom Domain CDN resmi.

### Struktur Prefix Objek di `vz-rtc-media`
| Prefix Objek | Layanan | Kegunaan |
| :--- | :--- | :--- |
| `cast/episodes/<slug>.<ext>` | VZ Cast (`cast.vz.gay`) | File audio episode on-demand & URL `<enclosure>` RSS 2.0 |
| `cast/covers/<slug>.jpg` | VZ Cast (`cast.vz.gay`) | Sampul acara & episode podcast |
| `room/recordings/<slug>/<id>` | VZ Room (`room.vz.gay`) | Arsip rekaman rapat & lampiran sesi |

## 5. Buat Kunci Cloudflare Realtime STUN/TURN & SFU

1. Buka Cloudflare Dashboard → **Realtime** (Calls / TURN).
2. Buat TURN Key baru dan catat `TURN_SERVICE_ID` + `TURN_SERVICE_TOKEN`.
3. Buat Realtime SFU App baru dan catat `CALLS_APP_ID` + `CALLS_APP_SECRET`.

Atur secret Worker melalui Wrangler (jangan pernah commit secret ke git):

```bash
npx wrangler secret put TURN_SERVICE_TOKEN
npx wrangler secret put CALLS_APP_SECRET
```

## 6. Periksa Konfigurasi di `wrangler.toml`

Pastikan variabel berikut sudah terisi dengan ID asli akun Anda:
- `name = "vzrtc"`
- Routes: `talk.vz.gay/*`, `room.vz.gay/*`, `cast.vz.gay/*`
- 4 D1 bindings (`DB_MASTER`, `DB_TALK`, `DB_ROOM`, `DB_CAST`) dengan `database_id` masing-masing
- 2 KV bindings (`RTC_LINKS_KV` → `vzrtc-links-kv`, `RTC_CACHE_KV` → `vzrtc-cache-kv`) dengan `id` masing-masing
- 1 R2 binding (`RTC_MEDIA` → `vz-rtc-media`)
- `AUTH0_DOMAIN = "accounts.vz.gay"`
- `AUTH0_CLIENT_ID = "PqjsixbM2v5m1x9BWakveyXx8GuXj0Im"`
- `RTC_R2_PUBLIC_URL = "https://rtc.vz.cdn.jajanserver.biz.id"`

## 7. Build Frontend & Deploy

```bash
# Install dependensi
npm install

# Jalankan unit test sebelum deploy
npx tsx --test src/utils/*.test.ts

# Build SPA frontend
npm run build

# Deploy Worker vzrtc & aset statis ke Cloudflare
npx wrangler deploy
```

## 8. Ekspansi Kapasitas >40 GB di Masa Depan
Jika salah satu layanan mendekati batas 10 GB pada database D1-nya (misalnya `vz_cast_db`), cukup buat shard D1 baru (`vz_cast_db_2`), tambahkan blok `[[d1_databases]]` baru di `wrangler.toml`, dan daftarkan shard tersebut ke tabel `db_shards` pada `vz_rtc_db` (`DB_MASTER`).
