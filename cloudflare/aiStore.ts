import {
  mergeGuestAndCloudThreads,
  sanitizeThreadForStorage,
  sortRtcAiThreads,
  type RtcAiChatMessage,
  type RtcAiChatThread,
  type RtcAiServiceScope,
} from '../src/utils/rtcAiMemory';

export interface AiD1PreparedStatement {
  bind(...values: unknown[]): AiD1PreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface AiD1DatabaseBinding {
  prepare(query: string): AiD1PreparedStatement;
}

export interface AiStoreResult<T = unknown> {
  ok: boolean;
  dbBound: boolean;
  fallbackToLocal?: boolean;
  error?: string;
  data?: T;
}

const schemaReadyDbs = new WeakSet<AiD1DatabaseBinding>();

/**
 * Zero-CLI Auto-DDL that runs EXCLUSIVELY against the isolated 5th D1 database
 * (vz_rtc_ai_db / binding DB_AI). Never touches DB_MASTER, DB_TALK, DB_ROOM, or DB_CAST.
 */
export async function ensureRtcAiSchema(db?: AiD1DatabaseBinding | null): Promise<boolean> {
  if (!db) return false;
  if (schemaReadyDbs.has(db)) return true;

  try {
    await db
      .prepare(
        `CREATE TABLE IF NOT EXISTS rtc_ai_chat_threads (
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
        )`
      )
      .run();

    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_rtc_ai_threads_owner_scope
         ON rtc_ai_chat_threads (owner_sub, service_scope, pinned DESC, updated_at DESC)`
      )
      .run();

    await db
      .prepare(
        `CREATE INDEX IF NOT EXISTS idx_rtc_ai_threads_owner_updated
         ON rtc_ai_chat_threads (owner_sub, pinned DESC, updated_at DESC)`
      )
      .run();

    schemaReadyDbs.add(db);
    return true;
  } catch {
    return false;
  }
}

function mapRowToThread(row: Record<string, unknown>): RtcAiChatThread | null {
  let parsedMessages: RtcAiChatMessage[] = [];
  if (typeof row.messages_json === 'string' && row.messages_json.trim()) {
    try {
      const arr = JSON.parse(row.messages_json) as unknown;
      if (Array.isArray(arr)) parsedMessages = arr as RtcAiChatMessage[];
    } catch {
      parsedMessages = [];
    }
  }
  return sanitizeThreadForStorage({
    id: String(row.id || ''),
    serviceScope: String(row.service_scope || 'room') as RtcAiServiceScope,
    contextKey: String(row.context_key || ''),
    title: String(row.title || 'Percakapan AI'),
    pinned: Number(row.pinned || 0) === 1,
    modelId: String(row.model_id || '@cf/meta/llama-3.1-8b-instruct-fast'),
    messages: parsedMessages,
    messageCount: parsedMessages.length,
    createdAt: String(row.created_at || new Date().toISOString()),
    updatedAt: String(row.updated_at || new Date().toISOString()),
    syncStatus: 'synced',
  });
}

export async function listAiThreadsFromD1(
  db: AiD1DatabaseBinding | null | undefined,
  ownerSub: string,
  serviceScope?: RtcAiServiceScope | null,
  contextKey?: string | null
): Promise<AiStoreResult<RtcAiChatThread[]>> {
  if (!db) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: [] };
  }
  const ready = await ensureRtcAiSchema(db);
  if (!ready) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: [] };
  }

  try {
    let query = `SELECT * FROM rtc_ai_chat_threads WHERE owner_sub = ?`;
    const params: unknown[] = [ownerSub];

    if (serviceScope) {
      query += ` AND service_scope = ?`;
      params.push(serviceScope);
    }
    if (contextKey && contextKey.trim()) {
      query += ` AND context_key = ?`;
      params.push(contextKey.trim());
    }
    query += ` ORDER BY pinned DESC, updated_at DESC LIMIT 50`;

    const res = await db.prepare(query).bind(...params).all<Record<string, unknown>>();
    const threads = sortRtcAiThreads(
      (res.results || [])
        .map((r) => mapRowToThread(r))
        .filter((t): t is RtcAiChatThread => Boolean(t))
    );
    return { ok: true, dbBound: true, data: threads };
  } catch (err) {
    return {
      ok: false,
      dbBound: true,
      fallbackToLocal: true,
      error: err instanceof Error ? err.message : 'DB_AI read error',
      data: [],
    };
  }
}

export async function upsertAiThreadInD1(
  db: AiD1DatabaseBinding | null | undefined,
  ownerSub: string,
  ownerEmail: string,
  rawThread: Partial<RtcAiChatThread>
): Promise<AiStoreResult<RtcAiChatThread>> {
  const clean = sanitizeThreadForStorage({ ...rawThread, syncStatus: 'synced' });
  if (!clean) {
    return { ok: false, dbBound: Boolean(db), error: 'Format utas percakapan AI tidak valid.' };
  }
  if (!db) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: { ...clean, syncStatus: 'local' } };
  }
  const ready = await ensureRtcAiSchema(db);
  if (!ready) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: { ...clean, syncStatus: 'local' } };
  }

  try {
    // Ownership guard: prevent overwriting another user's thread ID
    const existing = await db
      .prepare(`SELECT owner_sub FROM rtc_ai_chat_threads WHERE id = ? LIMIT 1`)
      .bind(clean.id)
      .first<{ owner_sub?: string }>();
    if (existing && existing.owner_sub && existing.owner_sub !== ownerSub) {
      return { ok: false, dbBound: true, error: 'Akses ditolak untuk utas percakapan ini.' };
    }

    await db
      .prepare(
        `INSERT INTO rtc_ai_chat_threads
          (id, owner_sub, owner_email, service_scope, context_key, title, pinned, model_id, messages_json, message_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
          title = excluded.title,
          pinned = excluded.pinned,
          model_id = excluded.model_id,
          service_scope = excluded.service_scope,
          context_key = excluded.context_key,
          messages_json = excluded.messages_json,
          message_count = excluded.message_count,
          updated_at = excluded.updated_at`
      )
      .bind(
        clean.id,
        ownerSub,
        ownerEmail || '',
        clean.serviceScope,
        clean.contextKey,
        clean.title,
        clean.pinned ? 1 : 0,
        clean.modelId,
        JSON.stringify(clean.messages),
        clean.messages.length,
        clean.createdAt,
        clean.updatedAt
      )
      .run();

    return { ok: true, dbBound: true, data: clean };
  } catch (err) {
    return {
      ok: false,
      dbBound: true,
      fallbackToLocal: true,
      error: err instanceof Error ? err.message : 'DB_AI write error',
      data: { ...clean, syncStatus: 'local' },
    };
  }
}

/**
 * VZ Files-style Guest-to-SSO auto-sync:
 * Claims local guest threads created before sign-in, merges them conflict-free
 * with existing DB_AI threads, persists all merged entries, and returns the unified list.
 */
export async function syncGuestThreadsToD1(
  db: AiD1DatabaseBinding | null | undefined,
  ownerSub: string,
  ownerEmail: string,
  guestThreads: Partial<RtcAiChatThread>[]
): Promise<AiStoreResult<{ threads: RtcAiChatThread[]; syncedCount: number }>> {
  const cleanGuest = (Array.isArray(guestThreads) ? guestThreads : [])
    .map((t) => sanitizeThreadForStorage(t))
    .filter((t): t is RtcAiChatThread => Boolean(t));

  if (!db) {
    return {
      ok: false,
      dbBound: false,
      fallbackToLocal: true,
      data: { threads: cleanGuest, syncedCount: 0 },
    };
  }

  const existingRes = await listAiThreadsFromD1(db, ownerSub);
  if (!existingRes.ok) {
    return {
      ok: false,
      dbBound: existingRes.dbBound,
      fallbackToLocal: true,
      error: existingRes.error,
      data: { threads: cleanGuest, syncedCount: 0 },
    };
  }

  const existingCloud = existingRes.data || [];
  const merged = mergeGuestAndCloudThreads(cleanGuest, existingCloud);

  // Upsert only threads that came from guestThreads (or were updated by merge)
  const guestIds = new Set(cleanGuest.map((t) => t.id));
  let syncedCount = 0;
  for (const thr of merged) {
    if (!guestIds.has(thr.id)) continue;
    const up = await upsertAiThreadInD1(db, ownerSub, ownerEmail, thr);
    if (up.ok) syncedCount += 1;
  }

  return {
    ok: true,
    dbBound: true,
    data: { threads: merged, syncedCount },
  };
}

export async function patchAiThreadMetaInD1(
  db: AiD1DatabaseBinding | null | undefined,
  ownerSub: string,
  threadId: string,
  patch: { title?: string; pinned?: boolean }
): Promise<AiStoreResult<{ id: string; title?: string; pinned?: boolean; updatedAt: string }>> {
  if (!db) {
    return { ok: false, dbBound: false, fallbackToLocal: true };
  }
  const ready = await ensureRtcAiSchema(db);
  if (!ready) {
    return { ok: false, dbBound: false, fallbackToLocal: true };
  }

  try {
    const row = await db
      .prepare(`SELECT id, title, pinned FROM rtc_ai_chat_threads WHERE id = ? AND owner_sub = ? LIMIT 1`)
      .bind(threadId, ownerSub)
      .first<{ id?: string; title?: string; pinned?: number }>();
    if (!row || !row.id) {
      return { ok: false, dbBound: true, error: 'Utas percakapan tidak ditemukan.' };
    }

    const nextTitle =
      typeof patch.title === 'string' && patch.title.trim()
        ? patch.title.trim().slice(0, 80)
        : String(row.title || 'Percakapan AI');
    const nextPinned =
      typeof patch.pinned === 'boolean' ? (patch.pinned ? 1 : 0) : Number(row.pinned || 0);
    const updatedAt = new Date().toISOString();

    await db
      .prepare(
        `UPDATE rtc_ai_chat_threads SET title = ?, pinned = ?, updated_at = ? WHERE id = ? AND owner_sub = ?`
      )
      .bind(nextTitle, nextPinned, updatedAt, threadId, ownerSub)
      .run();

    return {
      ok: true,
      dbBound: true,
      data: { id: threadId, title: nextTitle, pinned: nextPinned === 1, updatedAt },
    };
  } catch (err) {
    return {
      ok: false,
      dbBound: true,
      fallbackToLocal: true,
      error: err instanceof Error ? err.message : 'DB_AI patch error',
    };
  }
}

export async function deleteAiThreadFromD1(
  db: AiD1DatabaseBinding | null | undefined,
  ownerSub: string,
  threadId: string
): Promise<AiStoreResult<{ deleted: boolean }>> {
  if (!db) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: { deleted: false } };
  }
  const ready = await ensureRtcAiSchema(db);
  if (!ready) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: { deleted: false } };
  }

  try {
    const res = await db
      .prepare(`DELETE FROM rtc_ai_chat_threads WHERE id = ? AND owner_sub = ?`)
      .bind(threadId, ownerSub)
      .run();
    return {
      ok: true,
      dbBound: true,
      data: { deleted: Number(res.meta?.changes ?? 1) > 0 },
    };
  } catch (err) {
    return {
      ok: false,
      dbBound: true,
      fallbackToLocal: true,
      error: err instanceof Error ? err.message : 'DB_AI delete error',
      data: { deleted: false },
    };
  }
}

export async function clearAllAiThreadsInD1(
  db: AiD1DatabaseBinding | null | undefined,
  ownerSub: string,
  serviceScope?: RtcAiServiceScope | null
): Promise<AiStoreResult<{ cleared: boolean }>> {
  if (!db) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: { cleared: false } };
  }
  const ready = await ensureRtcAiSchema(db);
  if (!ready) {
    return { ok: false, dbBound: false, fallbackToLocal: true, data: { cleared: false } };
  }

  try {
    if (serviceScope) {
      await db
        .prepare(`DELETE FROM rtc_ai_chat_threads WHERE owner_sub = ? AND service_scope = ?`)
        .bind(ownerSub, serviceScope)
        .run();
    } else {
      await db
        .prepare(`DELETE FROM rtc_ai_chat_threads WHERE owner_sub = ?`)
        .bind(ownerSub)
        .run();
    }
    return { ok: true, dbBound: true, data: { cleared: true } };
  } catch (err) {
    return {
      ok: false,
      dbBound: true,
      fallbackToLocal: true,
      error: err instanceof Error ? err.message : 'DB_AI clear error',
      data: { cleared: false },
    };
  }
}
