# Panduan Pengaturan Auth0 SSO Multi-Subdomain (`accounts.vz.gay`)

> **Catatan**: Berkas ini khusus untuk administrator repositori dan tidak ditampilkan di UI publik.

Aplikasi ini menggunakan SDK resmi **`@auth0/auth0-react`** yang terhubung ke aplikasi SPA **VZ Apps Ecosystem** pada custom domain Auth0 `accounts.vz.gay`.

## 1. Detail Aplikasi Auth0
- **Domain**: `accounts.vz.gay`
- **Client ID**: `PqjsixbM2v5m1x9BWakveyXx8GuXj0Im`
- **Application Type**: Single Page Application (`Token Endpoint Auth Method: none`, PKCE aktif otomatis).

## 2. Daftar URL yang Wajib Ditambahkan di Auth0 Dashboard

Buka **Auth0 Dashboard** → **Applications** → **VZ Apps Ecosystem** → **Settings**, lalu tambahkan ketiga subdomain layanan ke tiga kolom berikut (pertahankan seluruh URL ekosistem `vz.gay` lainnya yang sudah ada):

### Allowed Callback URLs
```text
http://localhost:3000,
https://talk.vz.gay,
https://room.vz.gay,
https://cast.vz.gay
```

### Allowed Logout URLs
```text
http://localhost:3000,
https://talk.vz.gay,
https://room.vz.gay,
https://cast.vz.gay
```

### Allowed Web Origins
```text
http://localhost:3000,
https://talk.vz.gay,
https://room.vz.gay,
https://cast.vz.gay
```

Klik **Save Changes** di bagian bawah halaman pengaturan Auth0.

## 3. Variabel Lingkungan Lokal (`.env`)

Salin `.env.example` menjadi `.env` jika ingin menimpa nilai default secara lokal:

```env
VITE_AUTH0_DOMAIN="accounts.vz.gay"
VITE_AUTH0_CLIENT_ID="PqjsixbM2v5m1x9BWakveyXx8GuXj0Im"
VITE_TALK_DOMAIN="talk.vz.gay"
VITE_ROOM_DOMAIN="room.vz.gay"
VITE_CAST_DOMAIN="cast.vz.gay"
```

## 4. Verifikasi Sisi Server
Setiap endpoint mutasi (`POST/PATCH/DELETE /api/links`, `POST /api/cast/episodes`, `POST /api/cast/spaces`) dan verifikasi Allowlist SSO memvalidasi `Authorization: Bearer <token>` secara langsung terhadap `https://accounts.vz.gay/userinfo` di server (`server.ts` / `cloudflare/worker-rtc.ts`) dengan cache singkat 5 menit.
