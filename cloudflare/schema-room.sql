-- ============================================================================
-- Cloudflare D1 Schema 3/4: VZ Room (vz_room_db · DB_ROOM)
-- Khusus subdomain room.vz.gay · Kapasitas maks. 10 GB · Lokasi: APAC
-- Apply via:
--   npx wrangler d1 execute vz_room_db --remote --file=./cloudflare/schema-room.sql
-- ============================================================================

-- Tautan ruang rapat video 100+ peserta dengan kontrol akses hybrid
CREATE TABLE IF NOT EXISTS room_links (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'unlisted' CHECK (visibility IN ('public', 'unlisted', 'private')),
  access_mode TEXT NOT NULL DEFAULT 'open' CHECK (access_mode IN ('open', 'pin', 'waiting_room', 'sso_only', 'allowlist')),
  pin_hash TEXT,
  waiting_room_enabled INTEGER NOT NULL DEFAULT 0,
  allowed_emails_json TEXT NOT NULL DEFAULT '[]',
  owner_sub TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  owner_email TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  expires_at TEXT,
  visit_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Riwayat sesi konferensi video VZ Room
CREATE TABLE IF NOT EXISTS room_sessions (
  session_id TEXT PRIMARY KEY,
  room_slug TEXT NOT NULL,
  host_sub TEXT NOT NULL,
  peak_participants INTEGER NOT NULL DEFAULT 1,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);

-- Metadata rekaman rapat VZ Room (objek disimpan di R2 vz-rtc-media prefix room/recordings/*)
CREATE TABLE IF NOT EXISTS room_recordings (
  recording_id TEXT PRIMARY KEY,
  room_slug TEXT NOT NULL,
  session_id TEXT,
  owner_sub TEXT NOT NULL,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public', 'unlisted', 'private')),
  r2_object_key TEXT NOT NULL,
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Index hemat Rows Read & Rows Written (Partial Index hanya mengindeks ruang publik aktif)
CREATE INDEX IF NOT EXISTS idx_room_links_owner ON room_links(owner_sub, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_room_links_public ON room_links(created_at DESC)
  WHERE visibility = 'public' AND is_active = 1;
CREATE INDEX IF NOT EXISTS idx_room_sessions_slug ON room_sessions(room_slug, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_room_recordings_slug ON room_recordings(room_slug, created_at DESC);
