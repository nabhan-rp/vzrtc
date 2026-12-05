-- ============================================================================
-- Cloudflare D1 Schema for VZ Talk, Room & Cast (vz-rtc-db)
-- Apply via: npx wrangler d1 execute vz-rtc-db --remote --file=./cloudflare/schema.sql
-- ============================================================================

CREATE TABLE IF NOT EXISTS users (
  auth0_sub TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  avatar_url TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Unified Link & Access Control Table for talk.vz.gay, room.vz.gay, cast.vz.gay
CREATE TABLE IF NOT EXISTS managed_links (
  id TEXT PRIMARY KEY,
  service TEXT NOT NULL CHECK (service IN ('talk', 'room', 'cast')),
  slug TEXT NOT NULL,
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
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (service, slug)
);

CREATE TABLE IF NOT EXISTS cast_episodes (
  episode_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  show_name TEXT NOT NULL,
  title TEXT NOT NULL,
  host_name TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Produk & Desain',
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted', 'private')),
  r2_object_key TEXT NOT NULL,
  audio_format TEXT NOT NULL DEFAULT 'OPUS',
  file_size_bytes INTEGER NOT NULL DEFAULT 0,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  play_count INTEGER NOT NULL DEFAULT 0,
  published_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS cast_live_spaces (
  space_id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  topic TEXT NOT NULL,
  host_name TEXT NOT NULL,
  owner_sub TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public' CHECK (visibility IN ('public', 'unlisted', 'private')),
  sfu_session_id TEXT,
  is_recording_r2 INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'live',
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_links_owner ON managed_links(owner_sub, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_links_public ON managed_links(service, visibility, is_active);
CREATE INDEX IF NOT EXISTS idx_episodes_public ON cast_episodes(visibility, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_spaces_public ON cast_live_spaces(visibility, status, started_at DESC);
