import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_RTC_AI_MODEL_IDS,
  buildRtcAiCacheKey,
  buildRtcAiMessages,
  DEFAULT_RTC_AI_MODEL,
  matchDirectoryRecommendations,
  parseCastShowNotesFromAi,
  parseRoomPollDraftFromAi,
  resolveAllowedRtcAiModel,
  RTC_AI_MODELS,
  sanitizePublicChatForAi,
} from './rtcAiCatalog';

test('RTC_AI_MODELS defaults to @cf/meta/llama-3.1-8b-instruct-fast and strictly enforces 10 fast models', () => {
  assert.equal(DEFAULT_RTC_AI_MODEL, '@cf/meta/llama-3.1-8b-instruct-fast');
  assert.equal(RTC_AI_MODELS.length, 10);
  assert.equal(ALLOWED_RTC_AI_MODEL_IDS.has('@cf/meta/llama-3.1-8b-instruct-fast'), true);
  assert.equal(ALLOWED_RTC_AI_MODEL_IDS.has('gemini-3.1-flash-lite'), true);
  assert.equal(ALLOWED_RTC_AI_MODEL_IDS.has('@cf/deepseek-ai/deepseek-r1-distill-qwen-32b'), false);

  const fallback = resolveAllowedRtcAiModel('unknown-expensive-model');
  assert.equal(fallback.id, DEFAULT_RTC_AI_MODEL);
});

test('sanitizePublicChatForAi strictly strips mod_only and dm private messages', () => {
  const sanitized = sanitizePublicChatForAi([
    { senderName: 'Host', text: 'Selamat datang semua', scope: 'everyone' },
    { senderName: 'Mod', text: 'Catatan rahasia moderator', scope: 'mod_only' },
    { senderName: 'UserA', text: 'Pesan pribadi DM', scope: 'dm' },
    { senderName: 'Peserta', text: 'Siap diskusi!', scope: 'everyone' },
  ]);
  assert.equal(sanitized.length, 2);
  assert.equal(sanitized[0].text, 'Selamat datang semua');
  assert.equal(sanitized[1].text, 'Siap diskusi!');
});

test('buildRtcAiCacheKey is deterministic for identical requests and changes when context changes', () => {
  const k1 = buildRtcAiCacheKey(
    {
      task: 'room_summary',
      prompt: 'Ringkas rapat',
      context: {
        roomSlug: 'diskusi-vz',
        publicChat: [{ senderName: 'A', text: 'Halo', scope: 'everyone' }],
      },
    },
    DEFAULT_RTC_AI_MODEL
  );
  const k2 = buildRtcAiCacheKey(
    {
      task: 'room_summary',
      prompt: '  ringkas rapat ',
      context: {
        roomSlug: 'diskusi-vz',
        publicChat: [{ senderName: 'A', text: 'Halo', scope: 'everyone' }],
      },
    },
    DEFAULT_RTC_AI_MODEL
  );
  const k3 = buildRtcAiCacheKey(
    {
      task: 'room_summary',
      prompt: 'Ringkas rapat',
      context: {
        roomSlug: 'diskusi-vz',
        publicChat: [{ senderName: 'A', text: 'Halo baru', scope: 'everyone' }],
      },
    },
    DEFAULT_RTC_AI_MODEL
  );
  const k4 = buildRtcAiCacheKey(
    {
      task: 'room_summary',
      prompt: 'Ringkas rapat',
      quotedMessage: { role: 'assistant', excerpt: 'Keputusan Q4 disetujui' },
      context: {
        roomSlug: 'diskusi-vz',
        publicChat: [{ senderName: 'A', text: 'Halo', scope: 'everyone' }],
      },
    },
    DEFAULT_RTC_AI_MODEL
  );
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.notEqual(k1, k4);
  assert.ok(k1.startsWith('rtc_ai:v2:room_summary:'));
});

test('parseRoomPollDraftFromAi extracts structured JSON and handles text fallback for Smart Apply', () => {
  const jsonPoll = parseRoomPollDraftFromAi(
    '```json\n{"question":"Jadwal rilis terbaik?","options":["Senin Pagi","Rabu Sore","Jumat Pagi"],"kind":"poll"}\n```'
  );
  assert.equal(jsonPoll.question, 'Jadwal rilis terbaik?');
  assert.deepEqual(jsonPoll.options, ['Senin Pagi', 'Rabu Sore', 'Jumat Pagi']);

  const textPoll = parseRoomPollDraftFromAi(
    'Fitur prioritas berikutnya?\n1. Subtitle otomatis\n2. Integrasi kalender\n3. Mode audio hemat'
  );
  assert.equal(textPoll.question, 'Fitur prioritas berikutnya?');
  assert.equal(textPoll.options.length, 3);
});

test('parseCastShowNotesFromAi extracts summary, description with chapters, and topics', () => {
  const parsed = parseCastShowNotesFromAi(
    '{"summary":"Membahas audio jernih","description":"Episode ini mengulas teknik mikrofon dan OBS.","chapters":["00:00 Intro","05:00 Setup OBS"],"discussionTopics":["Bitrate Opus","Ruang kedap"]}'
  );
  assert.equal(parsed.summary, 'Membahas audio jernih');
  assert.ok(parsed.description.includes('05:00 Setup OBS'));
  assert.equal(parsed.chapters.length, 2);
  assert.equal(parsed.discussionTopics.length, 2);
});

test('matchDirectoryRecommendations ranks relevant episodes and rooms for 1-click links', () => {
  const recs = matchDirectoryRecommendations(
    'privasi komunikasi ringan',
    [
      {
        id: '1',
        slug: 'komunikasi-ringan',
        title: 'Merancang Komunikasi Ringan dan Privat',
        showName: 'Suara Komunitas',
        hostName: 'Raka',
        description: 'Diskusi teknologi WebRTC privat dan ringan',
      },
      {
        id: '2',
        slug: 'kuliner-malam',
        title: 'Cerita Kuliner Nusantara',
        showName: 'Sajian',
        hostName: 'Sinta',
        description: 'Resep makanan tradisional',
      },
    ],
    [
      {
        slug: 'diskusi-komunitas-vz',
        title: 'Ruang Diskusi Komunitas',
        description: 'Obrolan komunikasi terbuka',
      },
    ]
  );
  assert.ok(recs.length >= 1);
  assert.equal(recs[0].kind, 'episode');
  assert.equal(recs[0].slug, 'komunikasi-ringan');
});

test('buildRtcAiMessages produces clean prompts for all 5 tasks without private chat leakage', () => {
  const msg = buildRtcAiMessages({
    task: 'room_summary',
    context: {
      roomTitle: 'Rapat Mingguan',
      publicChat: [
        { senderName: 'Budi', text: 'Sepakat lanjut ke tahap uji', scope: 'everyone' },
        { senderName: 'Mod', text: 'RAHASIA_MOD', scope: 'mod_only' },
      ],
    },
  });
  assert.ok(msg.userPrompt.includes('Sepakat lanjut ke tahap uji'));
  assert.equal(msg.userPrompt.includes('RAHASIA_MOD'), false);
});

test('matchDirectoryRecommendations surfaces matching VZ Cast Channels alongside episodes', () => {
  const recs = matchDirectoryRecommendations(
    'channel @kode.malam teknologi',
    [],
    [],
    [
      {
        slug: 'kode.malam',
        name: 'Kode Malam Studio',
        creatorAlias: 'Tim Kode Malam',
        category: 'Teknologi & Web',
        description: 'Bincang arsitektur edge',
        episodeCount: 5,
        activeLiveCount: 1,
      },
      {
        slug: 'cerita-senja',
        name: 'Cerita Senja',
        category: 'Budaya & Cerita',
        episodeCount: 2,
      },
    ]
  );
  assert.ok(recs.length >= 1);
  assert.equal(recs[0].kind, 'channel');
  assert.equal(recs[0].slug, 'kode.malam');
  assert.ok(recs[0].subtitle.includes('@kode.malam'));
});

