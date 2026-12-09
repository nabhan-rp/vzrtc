-- ============================================================================
-- Cloudflare D1 Schema 4/4: VZ Cast (vz_cast_db · DB_CAST)
-- Khusus subdomain cast.vz.gay · Kapasitas maks. 10 GB · Lokasi: APAC
-- Apply via:
--   npx wrangler d1 execute vz_cast_db --remote --file=./cloudflare/schema-cast.sql
-- ============================================================================

-- Tautan berbagi podcast & ruang siaran VZ Cast
-- Slug bawaan: 8 karakter alfanumerik case-sensitive (A-Za-z0-9).
-- Baris yang di-revoke disimpan sebagai tombstone (is_revoked = 1, is_active = 0) agar UNIQUE(slug) menolak 100% reuse kode bekas.
CREATE TABLE IF NOT EXISTS cast_links (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted', 'private')),
  access_mode TEXT NOT NULL DEFAULT 'open' CHECK (access_mode IN ('open', 'pin', 'sso_only', 'allowlist')),
  pin_hash TEXT,
  allowed_emails_json TEXT NOT NULL DEFAULT '[]',
  owner_sub TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  is_revoked INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  revocation_reason TEXT DEFAULT 'owner_revoked',
  replaced_by_slug TEXT,
  require_key INTEGER NOT NULL DEFAULT 0,
  access_keys_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT,
  visit_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Channel VZ Cast (YouTube-style Multi-Channel per akun SSO; nama channel & alias penyiar terpisah dari nama akun pribadi)
CREATE TABLE IF NOT EXISTS cast_channels (
  channel_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  creator_alias TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'Umum',
  accent_color TEXT NOT NULL DEFAULT '#2563EB',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted')),
  owner_sub TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Katalog episode podcast on-demand (objek di R2 vz-rtc-media prefix cast/episodes/*)
CREATE TABLE IF NOT EXISTS cast_episodes (
  episode_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  show_name TEXT NOT NULL,
  title TEXT NOT NULL,
  host_name TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  channel_id TEXT,
  channel_slug TEXT,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Produk & Desain',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted', 'private')),
  r2_object_key TEXT NOT NULL,
  cover_object_key TEXT,
  audio_format TEXT NOT NULL DEFAULT 'OPUS',
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Ruang siaran podcast audio live interaktif
CREATE TABLE IF NOT EXISTS cast_live_spaces (
  space_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  host_name TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  channel_id TEXT,
  channel_slug TEXT,
  channel_name TEXT,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted', 'private')),
  sfu_session_id TEXT,
  is_recording_r2 INTEGER NOT NULL DEFAULT 1,
  r2_recording_key TEXT,
  status TEXT NOT NULL DEFAULT 'live',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);

-- Index hemat Rows Read & Rows Written (Partial Index khusus item publik & ruang live aktif)
CREATE INDEX IF NOT EXISTS idx_cast_channels_owner ON cast_channels(owner_sub, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cast_channels_public ON cast_channels(created_at DESC)
  WHERE visibility = 'public';
CREATE INDEX IF NOT EXISTS idx_cast_links_owner ON cast_links(owner_sub, created_at DESC)
  WHERE is_revoked = 0;
CREATE INDEX IF NOT EXISTS idx_cast_links_owner_revoked ON cast_links(owner_sub, revoked_at DESC)
  WHERE is_revoked = 1;
CREATE INDEX IF NOT EXISTS idx_cast_links_public ON cast_links(created_at DESC)
  WHERE visibility = 'public' AND is_active = 1 AND is_revoked = 0;
CREATE INDEX IF NOT EXISTS idx_cast_episodes_public ON cast_episodes(published_at DESC)
  WHERE visibility = 'public';
CREATE INDEX IF NOT EXISTS idx_cast_episodes_channel ON cast_episodes(channel_slug, published_at DESC)
  WHERE visibility = 'public';
CREATE INDEX IF NOT EXISTS idx_cast_episodes_owner ON cast_episodes(owner_sub, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_cast_spaces_public ON cast_live_spaces(started_at DESC)
  WHERE visibility = 'public' AND status = 'live';
CREATE INDEX IF NOT EXISTS idx_cast_spaces_channel ON cast_live_spaces(channel_slug, started_at DESC)
  WHERE visibility = 'public' AND status = 'live';
