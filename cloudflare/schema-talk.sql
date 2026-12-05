-- ============================================================================
-- Cloudflare D1 Schema 2/4: VZ Talk (vz_talk_db · DB_TALK)
-- Khusus subdomain talk.vz.gay · Kapasitas maks. 10 GB · Lokasi: APAC
-- Apply via:
--   npx wrangler d1 execute vz_talk_db --remote --file=./cloudflare/schema-talk.sql
-- ============================================================================

-- Tautan panggilan 1:1 personal (selalu unlisted/private, wajib login Auth0 kedua pihak)
-- Slug bawaan: 8 karakter alfanumerik case-sensitive (A-Za-z0-9).
-- Baris yang di-revoke disimpan sebagai tombstone (is_revoked = 1, is_active = 0) agar UNIQUE(slug) menolak 100% reuse kode bekas.
CREATE TABLE IF NOT EXISTS talk_links (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  visibility TEXT NOT NULL DEFAULT 'unlisted' CHECK (visibility IN ('unlisted', 'private')),
  access_mode TEXT NOT NULL DEFAULT 'sso_only' CHECK (access_mode IN ('open', 'sso_only', 'allowlist')),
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

-- Riwayat panggilan 1:1 VZ Talk
CREATE TABLE IF NOT EXISTS talk_sessions (
  session_id TEXT PRIMARY KEY,
  link_slug TEXT NOT NULL,
  caller_sub TEXT NOT NULL,
  callee_sub TEXT,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  ended_at TEXT,
  duration_sec INTEGER NOT NULL DEFAULT 0,
  transport_mode TEXT NOT NULL DEFAULT 'p2p'
);

-- Query Dashboard menggunakan owner_sub tunggal (tanpa OR owner_email) agar langsung index seek & hemat Rows Written
CREATE INDEX IF NOT EXISTS idx_talk_links_owner ON talk_links(owner_sub, created_at DESC)
  WHERE is_revoked = 0;
CREATE INDEX IF NOT EXISTS idx_talk_links_owner_revoked ON talk_links(owner_sub, revoked_at DESC)
  WHERE is_revoked = 1;
CREATE INDEX IF NOT EXISTS idx_talk_sessions_slug ON talk_sessions(link_slug, started_at DESC);
