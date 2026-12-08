import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deleteAiThreadFromD1,
  listAiThreadsFromD1,
  patchAiThreadMetaInD1,
  syncGuestThreadsToD1,
  upsertAiThreadInD1,
  type AiD1DatabaseBinding,
  type AiD1PreparedStatement,
} from './aiStore';
import { createRtcAiThread } from '../src/utils/rtcAiMemory';

function createMockD1(): AiD1DatabaseBinding {
  const rows = new Map<string, Record<string, unknown>>();

  const makeStmt = (sql: string, bound: unknown[] = []): AiD1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async first<T = Record<string, unknown>>() {
      const upper = sql.trim().toUpperCase();
      if (upper.startsWith('SELECT OWNER_SUB FROM RTC_AI_CHAT_THREADS')) {
        const row = rows.get(String(bound[0]));
        return (row ? { owner_sub: row.owner_sub } : null) as T | null;
      }
      if (upper.startsWith('SELECT ID, TITLE, PINNED FROM RTC_AI_CHAT_THREADS')) {
        const row = rows.get(String(bound[0]));
        if (!row || row.owner_sub !== bound[1]) return null;
        return { id: row.id, title: row.title, pinned: row.pinned } as T;
      }
      return null;
    },
    async all<T = Record<string, unknown>>() {
      const ownerSub = String(bound[0]);
      let list = [...rows.values()].filter((r) => r.owner_sub === ownerSub);
      if (sql.includes('service_scope = ?')) {
        const scope = String(bound[1]);
        list = list.filter((r) => r.service_scope === scope);
      }
      list.sort((a, b) => {
        if (Number(a.pinned) !== Number(b.pinned)) return Number(b.pinned) - Number(a.pinned);
        return String(b.updated_at).localeCompare(String(a.updated_at));
      });
      return { results: list as T[] };
    },
    async run() {
      const upper = sql.trim().toUpperCase();
      if (upper.startsWith('CREATE TABLE') || upper.startsWith('CREATE INDEX')) {
        return { success: true };
      }
      if (upper.startsWith('INSERT INTO RTC_AI_CHAT_THREADS')) {
        const [
          id,
          owner_sub,
          owner_email,
          service_scope,
          context_key,
          title,
          pinned,
          model_id,
          messages_json,
          message_count,
          created_at,
          updated_at,
        ] = bound;
        rows.set(String(id), {
          id,
          owner_sub,
          owner_email,
          service_scope,
          context_key,
          title,
          pinned,
          model_id,
          messages_json,
          message_count,
          created_at,
          updated_at,
        });
        return { success: true, meta: { changes: 1 } };
      }
      if (upper.startsWith('UPDATE RTC_AI_CHAT_THREADS')) {
        const [title, pinned, updated_at, id, owner_sub] = bound;
        const row = rows.get(String(id));
        if (row && row.owner_sub === owner_sub) {
          row.title = title;
          row.pinned = pinned;
          row.updated_at = updated_at;
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      }
      if (upper.startsWith('DELETE FROM RTC_AI_CHAT_THREADS WHERE ID = ?')) {
        const [id, owner_sub] = bound;
        const row = rows.get(String(id));
        if (row && row.owner_sub === owner_sub) {
          rows.delete(String(id));
          return { success: true, meta: { changes: 1 } };
        }
        return { success: true, meta: { changes: 0 } };
      }
      return { success: true };
    },
  });

  return {
    prepare(query: string) {
      return makeStmt(query);
    },
  };
}

test('Circuit-breaker gracefully returns dbBound:false & fallbackToLocal when DB_AI is unbound', async () => {
  const res = await listAiThreadsFromD1(undefined, 'auth0|user1');
  assert.equal(res.ok, false);
  assert.equal(res.dbBound, false);
  assert.equal(res.fallbackToLocal, true);
  assert.deepEqual(res.data, []);
});

test('Isolated DB_AI store supports upsert, pin/rename patch, ownership isolation, delete, and Guest-to-SSO sync', async () => {
  const db = createMockD1();
  const t1 = {
    ...createRtcAiThread('room', 'diskusi-komunitas-vz', undefined, 'Notula Awal'),
    id: 'thr_1',
    messages: [
      { id: 'm1', role: 'user' as const, content: 'Ringkas rapat ini', createdAt: '2026-12-08T01:00:00.000Z' },
    ],
    messageCount: 1,
  };

  const up = await upsertAiThreadInD1(db, 'auth0|alice', 'alice@vz.gay', t1);
  assert.equal(up.ok, true);
  assert.equal(up.dbBound, true);

  // Another user cannot overwrite Alice's thread ID
  const hijack = await upsertAiThreadInD1(db, 'auth0|bob', 'bob@vz.gay', { ...t1, title: 'Hijacked' });
  assert.equal(hijack.ok, false);

  // Patch rename + pin
  const patched = await patchAiThreadMetaInD1(db, 'auth0|alice', 'thr_1', {
    title: 'Notula Penting Q4',
    pinned: true,
  });
  assert.equal(patched.ok, true);
  assert.equal(patched.data?.title, 'Notula Penting Q4');
  assert.equal(patched.data?.pinned, true);

  // VZ Files-style Guest-to-SSO sync merges guest thread with cloud threads
  const guestNew = {
    ...createRtcAiThread('cast_shownotes', 'ep-demo', undefined, 'Show Notes Tamu'),
    id: 'thr_guest_2',
    messages: [
      { id: 'm2', role: 'user' as const, content: 'Buat bab waktu', createdAt: '2026-12-08T02:00:00.000Z' },
    ],
    messageCount: 1,
  };
  const syncRes = await syncGuestThreadsToD1(db, 'auth0|alice', 'alice@vz.gay', [guestNew]);
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.data?.syncedCount, 1);
  assert.equal(syncRes.data?.threads.length, 2);
  // Pinned thread remains #1
  assert.equal(syncRes.data?.threads[0].id, 'thr_1');

  // Delete thread
  const delRes = await deleteAiThreadFromD1(db, 'auth0|alice', 'thr_1');
  assert.equal(delRes.ok, true);
  assert.equal(delRes.data?.deleted, true);

  const afterList = await listAiThreadsFromD1(db, 'auth0|alice');
  assert.equal(afterList.data?.length, 1);
  assert.equal(afterList.data?.[0].id, 'thr_guest_2');
});
