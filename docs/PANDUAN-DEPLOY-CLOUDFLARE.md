# Panduan Deploy Produksi (Cloudflare Workers Paid, D1, R2 & Realtime)

> **Catatan**: Berkas ini hanya untuk maintainer di repositori Git dan **tidak ditampilkan** pada antarmuka web publik.

Aplikasi **VZ Talk, Room & Cast** menjalankan 3 subdomain sekaligus (`talk.vz.gay`, `room.vz.gay`, `cast.vz.gay`) menggunakan satu proyek frontend SPA + satu Worker backend dengan Durable Objects, D1, R2, dan Cloudflare Realtime.

## 1. Prasyarat
- Akun Cloudflare dengan paket **Workers Paid** (diperlukan untuk Durable Objects).
- Node.js 20+ dan Wrangler CLI (`npm i -g wrangler` atau `npx wrangler`).
- Domain `vz.gay` aktif pada Cloudflare DNS.
- Konfigurasi Auth0 SSO sudah diperbarui (lihat `docs/AUTH0-SSO-SETUP.md`).

## 2. Buat Resource Cloudflare (D1, R2, Realtime TURN)

```bash
# 1. Login ke Cloudflare CLI
npx wrangler login

# 2. Buat database D1 untuk tautan, episode, dan metadata siaran
npx wrangler d1 create vz_rtc_db
# Catat database_id yang muncul, lalu tempelkan ke wrangler.toml

# 3. Jalankan migrasi skema D1
npx wrangler d1 execute vz_rtc_db --remote --file=./cloudflare/schema.sql

# 4. Buat bucket R2 untuk media rekaman VZ Cast (MP3/M4A/OPUS)
npx wrangler r2 bucket create vz-cast-media
```

### Aktifkan Custom Domain R2 (Opsional, Direkomendasikan)
Di Cloudflare Dashboard → **R2** → `vz-cast-media` → **Settings** → **Public access**, hubungkan custom domain `media.cast.vz.gay` agar berkas podcast dapat dialirkan langsung tanpa biaya egress.

### Buat Kunci Cloudflare Realtime STUN/TURN & SFU
1. Buka Cloudflare Dashboard → **Calls / Realtime**.
2. Buat TURN Key baru dan catat `TURN_SERVICE_ID` serta `TURN_SERVICE_TOKEN`.
3. (Opsional untuk SFU konferensi 100+ produksi) Buat Realtime App dan catat `REALTIME_APP_ID` serta `REALTIME_APP_SECRET`.

## 3. Atur Secret Worker

Jangan pernah menulis kredensial ke dalam `wrangler.toml` atau git. Gunakan `wrangler secret`:

```bash
npx wrangler secret put TURN_SERVICE_ID
npx wrangler secret put TURN_SERVICE_TOKEN
npx wrangler secret put REALTIME_APP_ID
npx wrangler secret put REALTIME_APP_SECRET
```

## 4. Periksa Konfigurasi Subdomain di `wrangler.toml`

Pastikan bagian `routes` dan `vars` di `wrangler.toml` sudah sesuai:
- `talk.vz.gay/*`
- `room.vz.gay/*`
- `cast.vz.gay/*`
- `AUTH0_DOMAIN = "accounts.vz.gay"`
- `AUTH0_CLIENT_ID = "PqjsixbM2v5m1x9BWakveyXx8GuXj0Im"`
- `CAST_R2_PUBLIC_URL = "https://media.cast.vz.gay"`

## 5. Build Frontend & Deploy

```bash
# Install dependensi
npm install

# Jalankan unit test sebelum deploy
npx tsx --test src/utils/*.test.ts

# Build SPA frontend
npm run build

# Deploy Worker & aset statis ke Cloudflare
npx wrangler deploy
```

## 6. Verifikasi Pasca-Deploy
1. Buka `https://talk.vz.gay` → Pastikan prompt login Auth0 muncul sebelum panggilan 1:1 dan browser **tidak** meminta izin kamera/mikrofon otomatis.
2. Buka `https://room.vz.gay/r/diskusi-komunitas-vz` → Pastikan tamu dapat masuk dengan Nama Panggilan tanpa login.
3. Buka `https://cast.vz.gay` → Pastikan Direktori Publik & `/api/cast/rss.xml` hanya menampilkan episode berstatus `public`, sementara tombol *Terbitkan Episode* / *Mulai Siaran Live* mewajibkan login Auth0.
4. Buka `https://room.vz.gay/dashboard` → Login melalui `accounts.vz.gay` dan uji pembuatan tautan Publik, Tidak Publik, PIN, Ruang Tunggu, dan Allowlist.
