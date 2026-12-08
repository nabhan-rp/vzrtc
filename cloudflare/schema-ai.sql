-- ==============================================================================
-- VZ RTC Isolated Database #5: vz_rtc_ai_db (Binding: DB_AI)
-- 100% isolated from DB_MASTER (vz_rtc_db), DB_TALK, DB_ROOM, and DB_CAST.
-- Stores multi-conversation AI chat threads per SSO user (owner_sub).
-- Zero-CLI Auto-DDL also ensures this table exists automatically at runtime.
-- ==============================================================================

CREATE TABLE IF NOT EXISTS rtc_ai_chat_threads (
  id TEXT PRIMARY KEY,
  owner_sub TEXT NOT NULL,
  owner_email TEXT NOT NULL DEFAULT '',
  service_scope TEXT NOT NULL DEFAULT 'room',
  context_key TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT 'Percakapan AI',
  pinned INTEGER NOT NULL DEFAULT 0,
  model_id TEXT NOT NULL DEFAULT '@cf/meta/llama-3.1-8b-instruct-fast',
  messages_json TEXT NOT NULL DEFAULT '[]',
  message_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_rtc_ai_threads_owner_scope
  ON rtc_ai_chat_threads (owner_sub, service_scope, pinned DESC, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_rtc_ai_threads_owner_updated
  ON rtc_ai_chat_threads (owner_sub, pinned DESC, updated_at DESC);
