import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildOptimized16MessageMemory,
  createRtcAiThread,
  deriveThreadTitleFromPrompt,
  filterRtcAiThreads,
  mergeGuestAndCloudThreads,
  sortRtcAiThreads,
  stripThinkTags,
  type RtcAiChatMessage,
} from './rtcAiMemory';

function makeMsg(idx: number, role: 'user' | 'assistant', content: string): RtcAiChatMessage {
  return {
    id: `m_${idx}`,
    role,
    content,
    createdAt: new Date(1760000000000 + idx * 1000).toISOString(),
  };
}

test('stripThinkTags removes reasoning traces while preserving final answer', () => {
  const input = '<think>Pertimbangan internal panjang...</think>\n\nBerikut ringkasan rapat kita.';
  assert.equal(stripThinkTags(input), 'Berikut ringkasan rapat kita.');
});

test('buildOptimized16MessageMemory caps at 16 messages (10 compressed + 6 verbatim) and injects Quote Reply', () => {
  const messages: RtcAiChatMessage[] = [];
  for (let i = 1; i <= 22; i += 1) {
    const role = i % 2 === 1 ? 'user' : 'assistant';
    const body =
      role === 'assistant'
        ? `<think>internal trace ${i}</think>Jawaban asisten ke-${i} tentang agenda rapat.`
        : `Pertanyaan peserta ke-${i} mengenai jadwal rilis.`;
    messages.push(makeMsg(i, role, body));
  }

  const mem = buildOptimized16MessageMemory(messages, {
    messageId: 'm_20',
    role: 'assistant',
    excerpt: 'Jawaban asisten ke-20 tentang agenda rapat.',
  });

  assert.equal(mem.totalConsidered, 16);
  assert.equal(mem.olderCompressedCount, 10);
  assert.equal(mem.recentKeptCount, 6);
  assert.ok(!mem.olderDigest.includes('<think>'));
  assert.ok(!mem.olderDigest.includes('internal trace'));
  assert.ok(mem.olderDigest.includes('ke-7'));
  assert.ok(!mem.olderDigest.includes('ke-1 '), 'Messages older than 16 must be dropped');
  assert.equal(mem.recentMessages.length, 6);
  assert.ok(mem.recentMessages[5].content.includes('ke-22'));
  assert.ok(!mem.recentMessages[5].content.includes('<think>'));
  assert.ok(mem.quotedBlock.includes('Jawaban asisten ke-20'));
});

test('sortRtcAiThreads places pinned threads first, then newest updatedAt', () => {
  const t1 = { ...createRtcAiThread('room', 'r1'), id: 't1', title: 'Old Pinned', pinned: true, updatedAt: '2026-12-01T10:00:00.000Z' };
  const t2 = { ...createRtcAiThread('room', 'r1'), id: 't2', title: 'Newest Normal', pinned: false, updatedAt: '2026-12-08T10:00:00.000Z' };
  const t3 = { ...createRtcAiThread('room', 'r1'), id: 't3', title: 'Newer Pinned', pinned: true, updatedAt: '2026-12-05T10:00:00.000Z' };

  const sorted = sortRtcAiThreads([t2, t1, t3]);
  assert.deepEqual(
    sorted.map((t) => t.id),
    ['t3', 't1', 't2']
  );
});

test('filterRtcAiThreads filters by serviceScope and searches both title and message content', () => {
  const tRoom = {
    ...createRtcAiThread('room', 'tim-inti', undefined, 'Notula Sprint'),
    messages: [makeMsg(1, 'user', 'Tolong rangkum keputusan anggaran Q4')],
  };
  const tCast = {
    ...createRtcAiThread('cast_shownotes', 'ep-1', undefined, 'Show Notes Episode 1'),
    messages: [makeMsg(2, 'user', 'Buat bab waktu untuk wawancara')],
  };

  assert.equal(filterRtcAiThreads([tRoom, tCast], 'anggaran', 'room').length, 1);
  assert.equal(filterRtcAiThreads([tRoom, tCast], 'anggaran', 'cast_shownotes').length, 0);
  assert.equal(filterRtcAiThreads([tRoom, tCast], 'show notes').length, 1);
});

test('mergeGuestAndCloudThreads merges VZ Files-style guest threads into SSO cloud threads without duplicates', () => {
  const sharedId = 'thr_shared_1';
  const cloud = [
    {
      ...createRtcAiThread('room', 'diskusi', undefined, 'Judul Cloud'),
      id: sharedId,
      pinned: false,
      updatedAt: '2026-12-08T01:00:00.000Z',
      messages: [makeMsg(1, 'user', 'Pesan awal')],
      messageCount: 1,
      syncStatus: 'synced' as const,
    },
  ];
  const guest = [
    {
      ...createRtcAiThread('room', 'diskusi', undefined, 'Judul Diubah Tamu'),
      id: sharedId,
      pinned: true,
      updatedAt: '2026-12-08T02:00:00.000Z',
      messages: [makeMsg(1, 'user', 'Pesan awal'), makeMsg(2, 'assistant', 'Balasan lanjutan')],
      messageCount: 2,
      syncStatus: 'local' as const,
    },
    {
      ...createRtcAiThread('cast_shownotes', 'ep-baru', undefined, 'Utas Tamu Baru'),
      id: 'thr_guest_only',
      updatedAt: '2026-12-08T03:00:00.000Z',
      messages: [makeMsg(3, 'user', 'Susun show notes')],
      messageCount: 1,
      syncStatus: 'local' as const,
    },
  ];

  const merged = mergeGuestAndCloudThreads(guest, cloud);
  assert.equal(merged.length, 2);
  // Pinned shared thread floats to top
  assert.equal(merged[0].id, sharedId);
  assert.equal(merged[0].pinned, true);
  assert.equal(merged[0].title, 'Judul Diubah Tamu');
  assert.equal(merged[0].messages.length, 2);
  assert.equal(merged[1].id, 'thr_guest_only');
});

test('deriveThreadTitleFromPrompt produces compact readable title', () => {
  assert.equal(deriveThreadTitleFromPrompt('   '), 'Percakapan Baru');
  const title = deriveThreadTitleFromPrompt('Tolong buat notula rapat dan rangkum pertanyaan Q&A prioritas hari ini untuk semua peserta');
  assert.ok(title.length <= 55);
  assert.ok(title.endsWith('…'));
});
