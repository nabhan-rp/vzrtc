-- ============================================================================
-- Cloudflare D1 Schema 1/4: Master & Cross-Service (vz_rtc_db · DB_MASTER)
-- Kapasitas maks. 10 GB · Lokasi disarankan: Asia-Pacific (APAC)
-- Apply via:
--   npx wrangler d1 execute vz_rtc_db --remote --file=./cloudflare/schema-master.sql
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

CREATE TABLE IF NOT EXISTS global_config (
  config_key TEXT PRIMARY KEY,
  config_value TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Registrasi shard D1 lintas layanan untuk ekspansi kapasitas >40 GB di masa depan
CREATE TABLE IF NOT EXISTS db_shards (
  shard_id TEXT PRIMARY KEY,
  service TEXT NOT NULL CHECK (service IN ('master', 'talk', 'room', 'cast')),
  binding_name TEXT NOT NULL UNIQUE,
  database_name TEXT NOT NULL UNIQUE,
  region TEXT NOT NULL DEFAULT 'APAC',
  is_primary_write INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_sub TEXT,
  actor_email TEXT,
  service TEXT NOT NULL CHECK (service IN ('master', 'talk', 'room', 'cast')),
  action TEXT NOT NULL,
  target_id TEXT,
  detail_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_db_shards_active ON db_shards(service) WHERE is_active = 1;
CREATE INDEX IF NOT EXISTS idx_audit_service_time ON audit_logs(service, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_actor_time ON audit_logs(actor_sub, created_at DESC);

-- Seed konfigurasi global awal & registrasi 4 shard D1 utama
INSERT OR IGNORE INTO global_config (config_key, config_value, description) VALUES
  ('r2_public_url', 'https://rtc.vz.cdn.jajanserver.biz.id', 'Custom Domain CDN publik bucket R2 vz-rtc-media (APAC)'),
  ('default_max_webcam_quality', '480', 'Batas default kualitas video adaptif VZ Room'),
  ('maintenance_mode', 'false', 'Sakelar mode perawatan lintas layanan vzrtc');

INSERT OR IGNORE INTO db_shards (shard_id, service, binding_name, database_name, region, is_primary_write, is_active) VALUES
  ('shard-master-01', 'master', 'DB_MASTER', 'vz_rtc_db', 'APAC', 1, 1),
  ('shard-talk-01', 'talk', 'DB_TALK', 'vz_talk_db', 'APAC', 1, 1),
  ('shard-room-01', 'room', 'DB_ROOM', 'vz_room_db', 'APAC', 1, 1),
  ('shard-cast-01', 'cast', 'DB_CAST', 'vz_cast_db', 'APAC', 1, 1);
