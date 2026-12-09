export type RtcAiProvider = 'workers-ai' | 'gemini-server';

export type RtcAiTaskType =
  | 'room_summary'
  | 'room_poll_draft'
  | 'cast_shownotes'
  | 'directory_search'
  | 'recording_highlights';

export interface RtcAiModelOption {
  id: string;
  label: string;
  provider: RtcAiProvider;
  providerLabel: string;
  speedNote: string;
  isDefault?: boolean;
}

export const DEFAULT_RTC_AI_MODEL = '@cf/meta/llama-3.1-8b-instruct-fast';
export const RTC_AI_CACHE_TTL_SEC = 600; // 10 minutes edge KV cache

export const RTC_AI_MODELS: readonly RtcAiModelOption[] = [
  // Cloudflare Workers AI — Fast & Neuron-Efficient (Default)
  {
    id: '@cf/meta/llama-3.1-8b-instruct-fast',
    label: 'Llama 3.1 8B Fast',
    provider: 'workers-ai',
    providerLabel: 'Cloudflare Workers AI',
    speedNote: 'Default · Sangat cepat & hemat kuota neuron',
    isDefault: true,
  },
  {
    id: '@cf/google/gemma-3-12b-it',
    label: 'Gemma 3 12B Instruct',
    provider: 'workers-ai',
    providerLabel: 'Cloudflare Workers AI',
    speedNote: 'Bahasa Indonesia alami & ringkasan rapi',
  },
  {
    id: '@cf/google/gemma-7b-it-lora',
    label: 'Gemma 7B Instruct',
    provider: 'workers-ai',
    providerLabel: 'Cloudflare Workers AI',
    speedNote: 'Ringan & respons cepat',
  },
  {
    id: '@cf/meta/llama-3.2-3b-instruct',
    label: 'Llama 3.2 3B Instruct',
    provider: 'workers-ai',
    providerLabel: 'Cloudflare Workers AI',
    speedNote: 'Ultra ringan · latensi terendah',
  },
  {
    id: '@cf/mistral/mistral-7b-instruct-v0.2',
    label: 'Mistral 7B v0.2',
    provider: 'workers-ai',
    providerLabel: 'Cloudflare Workers AI',
    speedNote: 'Terstruktur untuk notula & poin',
  },
  {
    id: '@cf/qwen/qwen1.5-7b-chat-awq',
    label: 'Qwen 1.5 7B Chat',
    provider: 'workers-ai',
    providerLabel: 'Cloudflare Workers AI',
    speedNote: 'Multibahasa cepat & ringkas',
  },
  // Google Gemini / Gemma Lite Server (GEMINI_API_KEY)
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    provider: 'gemini-server',
    providerLabel: 'Google Gemini Server',
    speedNote: 'Cepat, akurat & konteks panjang',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash Lite',
    provider: 'gemini-server',
    providerLabel: 'Google Gemini Server',
    speedNote: 'Ringan & stabil untuk ringkasan cepat',
  },
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Flash',
    provider: 'gemini-server',
    providerLabel: 'Google Gemini Server',
    speedNote: 'Ringkasan & struktur tercepat generasi baru',
  },
  {
    id: 'gemma-3-12b-it',
    label: 'Gemma 3 12B (Server)',
    provider: 'gemini-server',
    providerLabel: 'Google Gemini Server',
    speedNote: 'Model terbuka ringan via API server',
  },
] as const;

export const ALLOWED_RTC_AI_MODEL_IDS = new Set<string>(RTC_AI_MODELS.map((m) => m.id));

export function getRtcAiModelById(modelId?: string | null): RtcAiModelOption | null {
  if (!modelId) return null;
  const trimmed = modelId.trim();
  return RTC_AI_MODELS.find((m) => m.id === trimmed) || null;
}

export function resolveAllowedRtcAiModel(requestedModel?: string | null): RtcAiModelOption {
  const found = getRtcAiModelById(requestedModel);
  if (found) return found;
  return RTC_AI_MODELS[0];
}

export function isValidRtcAiTaskType(raw: unknown): raw is RtcAiTaskType {
  return (
    raw === 'room_summary' ||
    raw === 'room_poll_draft' ||
    raw === 'cast_shownotes' ||
    raw === 'directory_search' ||
    raw === 'recording_highlights'
  );
}

export interface RtcAiPublicChatInput {
  senderName: string;
  text: string;
  timestamp?: string;
  scope?: string;
}

export interface RtcAiQaInput {
  authorName: string;
  question: string;
  upvotes: number;
  answered?: boolean;
}

export interface RtcAiPollInput {
  question: string;
  options: Array<{ text: string; votes: number }>;
}

export interface RtcAiDirectoryChannelRef {
  slug: string;
  name: string;
  creatorAlias?: string;
  category?: string;
  description?: string;
  episodeCount?: number;
  activeLiveCount?: number;
}

export interface RtcAiDirectoryEpisodeRef {
  id: string;
  slug: string;
  title: string;
  showName: string;
  hostName: string;
  channelSlug?: string | null;
  description: string;
  durationSec?: number;
}

export interface RtcAiDirectoryRoomRef {
  slug: string;
  title: string;
  description: string;
}

export interface RtcAiRequestPayload {
  task: RtcAiTaskType;
  model?: string;
  prompt?: string;
  bypassCache?: boolean;
  lang?: 'id' | 'en';
  olderDigest?: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  quotedMessage?: {
    messageId?: string;
    role: 'user' | 'assistant';
    excerpt: string;
  } | null;
  context?: {
    roomTitle?: string;
    roomSlug?: string;
    publicChat?: RtcAiPublicChatInput[];
    qaItems?: RtcAiQaInput[];
    polls?: RtcAiPollInput[];
    episodeTitle?: string;
    showName?: string;
    hostName?: string;
    topicNotes?: string;
    durationSec?: number;
    recordingTitle?: string;
    recordingOwner?: string;
    recordingDurationSec?: number;
    episodes?: RtcAiDirectoryEpisodeRef[];
    channels?: RtcAiDirectoryChannelRef[];
    publicRooms?: RtcAiDirectoryRoomRef[];
  };
}

export interface ParsedPollDraft {
  question: string;
  options: string[];
  kind: 'poll' | 'quiz';
  correctOptionIndex?: number;
}

export interface ParsedCastShowNotes {
  summary: string;
  description: string;
  chapters: string[];
  discussionTopics: string[];
}

export interface DirectoryRecommendationItem {
  kind: 'channel' | 'episode' | 'room';
  slug: string;
  title: string;
  subtitle: string;
  reason: string;
}

/**
 * Privacy guard: strips any non-public chat messages (mod_only / dm) before sending to AI.
 */
export function sanitizePublicChatForAi(
  messages?: RtcAiPublicChatInput[]
): RtcAiPublicChatInput[] {
  if (!Array.isArray(messages)) return [];
  return messages
    .filter((m) => {
      if (!m || typeof m.text !== 'string' || !m.text.trim()) return false;
      if (m.scope && m.scope !== 'everyone') return false;
      return true;
    })
    .slice(-45)
    .map((m) => ({
      senderName: String(m.senderName || 'Peserta').slice(0, 48),
      text: m.text.trim().slice(0, 320),
      timestamp: m.timestamp ? String(m.timestamp).slice(0, 16) : undefined,
      scope: 'everyone',
    }));
}

/**
 * Deterministic lightweight hash (works identically in Cloudflare Workers & Node without async).
 */
export function computeDeterministicHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

export function buildRtcAiCacheKey(payload: RtcAiRequestPayload, resolvedModelId: string): string {
  const safeChat = sanitizePublicChatForAi(payload.context?.publicChat);
  const safeHistory = Array.isArray(payload.history)
    ? payload.history.slice(-6).map((m) => `${m.role}:${String(m.content || '').slice(0, 160)}`)
    : [];
  const normalized = JSON.stringify({
    v: 2,
    model: resolvedModelId,
    task: payload.task,
    lang: payload.lang || 'id',
    prompt: (payload.prompt || '').trim().toLowerCase().slice(0, 600),
    olderDigest: (payload.olderDigest || '').trim().slice(0, 400),
    history: safeHistory,
    quoted: payload.quotedMessage?.excerpt ? payload.quotedMessage.excerpt.trim().slice(0, 180) : '',
    roomSlug: payload.context?.roomSlug || '',
    roomTitle: payload.context?.roomTitle || '',
    chatCount: safeChat.length,
    chatTail: safeChat.slice(-15).map((m) => `${m.senderName}:${m.text}`),
    qa: (payload.context?.qaItems || []).slice(0, 15).map((q) => `${q.question}:${q.upvotes}`),
    polls: (payload.context?.polls || []).slice(0, 6).map((p) => p.question),
    episodeTitle: payload.context?.episodeTitle || '',
    showName: payload.context?.showName || '',
    topicNotes: (payload.context?.topicNotes || '').slice(0, 400),
    recordingTitle: payload.context?.recordingTitle || '',
    channelCount: payload.context?.channels?.length || 0,
    epCount: payload.context?.episodes?.length || 0,
    roomCount: payload.context?.publicRooms?.length || 0,
  });
  return `rtc_ai:v2:${payload.task}:${computeDeterministicHash(normalized)}`;
}

function buildConversationMemorySuffix(payload: RtcAiRequestPayload): string {
  const parts: string[] = [];
  const digest = (payload.olderDigest || '').trim();
  if (digest) {
    parts.push(`[Intisari Percakapan Sebelumnya (Memori Terkompresi)]:\n${digest.slice(0, 1100)}`);
  }
  const history = Array.isArray(payload.history) ? payload.history.slice(-6) : [];
  if (history.length > 0) {
    const lines = history
      .filter((m) => m && typeof m.content === 'string' && m.content.trim())
      .map((m) => `${m.role === 'assistant' ? 'Asisten' : 'Pengguna'}: ${m.content.trim().slice(0, 650)}`);
    if (lines.length > 0) {
      parts.push(`[Riwayat Percakapan Terbaru]:\n${lines.join('\n')}`);
    }
  }
  if (payload.quotedMessage && payload.quotedMessage.excerpt?.trim()) {
    const who = payload.quotedMessage.role === 'assistant' ? 'jawaban Asisten sebelumnya' : 'pesan Pengguna sebelumnya';
    parts.push(`[Balas Kutipan Fokus (${who})]:\n"${payload.quotedMessage.excerpt.trim().slice(0, 260)}"`);
  }
  return parts.length > 0 ? `\n\n${parts.join('\n\n')}` : '';
}

export function buildRtcAiMessages(payload: RtcAiRequestPayload): {
  systemInstruction: string;
  userPrompt: string;
} {
  const isEn = payload.lang === 'en';
  const ctx = payload.context || {};
  const safeChat = sanitizePublicChatForAi(ctx.publicChat);
  const memorySuffix = buildConversationMemorySuffix(payload);

  if (payload.task === 'room_summary') {
    const chatLines = safeChat.length
      ? safeChat.map((m) => `- [${m.timestamp || '--:--'}] ${m.senderName}: ${m.text}`).join('\n')
      : '(Belum ada pesan obrolan publik)';
    const qaLines = (ctx.qaItems || []).length
      ? (ctx.qaItems || [])
          .slice(0, 20)
          .map((q) => `- (${q.upvotes} dukungan${q.answered ? ', terjawab' : ''}) ${q.authorName}: ${q.question}`)
          .join('\n')
      : '(Belum ada pertanyaan Q&A)';
    const pollLines = (ctx.polls || []).length
      ? (ctx.polls || [])
          .slice(0, 6)
          .map(
            (p) =>
              `- ${p.question} => ${p.options.map((o) => `${o.text} (${o.votes})`).join(', ')}`
          )
          .join('\n')
      : '(Belum ada polling)';

    return {
      systemInstruction: isEn
        ? 'You are VZ RTC Meeting Assistant. Summarize ONLY the provided public meeting chat, Q&A, and polls clearly in concise structured bullet points (Executive Summary, Key Decisions, Top Q&A, Action Items), and respect prior conversation turns or quoted replies when asked follow-up questions. Never invent facts.'
        : 'Anda adalah Asisten Rapat VZ RTC. Ringkas HANYA isi obrolan publik, Q&A, dan polling yang diberikan dalam bahasa Indonesia yang ringkas, rapi, dan terstruktur. Jika pengguna mengirim pertanyaan lanjutan atau Balas Kutipan, jawab secara terarah merujuk riwayat percakapan terakhir. Jangan mengarang informasi di luar konteks.',
      userPrompt: `Ruang VZ Room: ${ctx.roomTitle || ctx.roomSlug || 'Sesi Rapat'}
Permintaan pengguna saat ini: ${(payload.prompt || 'Buat ringkasan percakapan & notula singkat').slice(0, 500)}

Obrolan Publik:
${chatLines}

Daftar Q&A:
${qaLines}

Hasil Polling:
${pollLines}${memorySuffix}`,
    };
  }

  if (payload.task === 'room_poll_draft') {
    const recentTopic = safeChat
      .slice(-12)
      .map((m) => `${m.senderName}: ${m.text}`)
      .join('\n');
    return {
      systemInstruction:
        'Anda adalah generator draf Polling/Kuis VZ Room. Jawab HANYA dengan JSON valid tanpa penjelasan tambahan dengan format: {"question":"...","options":["Opsi 1","Opsi 2","Opsi 3","Opsi 4"],"kind":"poll"}. Gunakan bahasa Indonesia yang singkat dan jelas (maks 4 opsi).',
      userPrompt: `Ruang: ${ctx.roomTitle || ctx.roomSlug || 'VZ Room'}
Topik/Instruksi Host: ${(payload.prompt || 'Buat polling interaktif singkat untuk peserta rapat').slice(0, 450)}
Konteks obrolan publik terbaru:
${recentTopic || '(Gunakan topik/instruksi host di atas)'}${memorySuffix}`,
    };
  }

  if (payload.task === 'cast_shownotes') {
    return {
      systemInstruction:
        'Anda adalah produser podcast VZ Cast. Buat Show Notes profesional dalam bahasa Indonesia yang ringkas dengan format JSON valid: {"summary":"Ringkasan 1-2 kalimat","description":"Deskripsi siap tempel 1 paragraf","chapters":["00:00 Pembukaan","03:00 Pembahasan Inti","10:00 Tanya Jawab & Penutup"],"discussionTopics":["Topik 1","Topik 2","Topik 3"]}.',
      userPrompt: `Judul Episode / Live Space: ${ctx.episodeTitle || 'Episode VZ Cast Baru'}
Nama Acara: ${ctx.showName || 'VZ Cast'}
Host: ${ctx.hostName || 'Kreator VZ Cast'}
Durasi estimasi (detik): ${ctx.durationSec || 900}
Catatan topik / instruksi kreator: ${(payload.prompt || ctx.topicNotes || 'Susun show notes menarik beserta bab waktu dan topik diskusi').slice(0, 500)}${memorySuffix}`,
    };
  }

  if (payload.task === 'recording_highlights') {
    return {
      systemInstruction:
        'Anda adalah Asisten Sorotan Rekaman Cloud 7 Hari VZ Room. Buat ringkasan sorotan yang ringkas, profesional, dan berguna dalam bahasa Indonesia mencakup: Ringkasan Sesi, Poin Kunci Pembahasan, dan Rekomendasi Tindak Lanjut sebelum masa simpan 7 hari berakhir. Jika pengguna menanyakan tindak lanjut atau Balas Kutipan, jawab secara spesifik.',
      userPrompt: `Judul Rekaman: ${ctx.recordingTitle || 'Rekaman VZ Room'}
Penyelenggara: ${ctx.recordingOwner || 'Host VZ Room'}
Ruang Asal: ${ctx.roomSlug || '-'}
Durasi (detik): ${ctx.recordingDurationSec || 0}
Catatan/Permintaan: ${(payload.prompt || 'Ringkas sorotan utama & poin diskusi dari rekaman ini').slice(0, 500)}${memorySuffix}`,
    };
  }

  // directory_search
  const channelsText = (ctx.channels || [])
    .slice(0, 12)
    .map(
      (c) =>
        `- [CHANNEL @${c.slug}] "${c.name}" (Kreator: ${c.creatorAlias || c.name}, Kategori: ${c.category || 'Umum'}, ${c.episodeCount || 0} episode${c.activeLiveCount ? `, ${c.activeLiveCount} LIVE` : ''}): ${(c.description || '').slice(0, 140)}`
    )
    .join('\n');
  const epsText = (ctx.episodes || [])
    .slice(0, 12)
    .map(
      (e) =>
        `- [EPISODE slug:${e.slug}] "${e.title}" (Channel: ${e.showName}${e.channelSlug ? ` @${e.channelSlug}` : ''}, Penyiar: ${e.hostName}): ${e.description.slice(0, 160)}`
    )
    .join('\n');
  const roomsText = (ctx.publicRooms || [])
    .slice(0, 8)
    .map((r) => `- [ROOM slug:${r.slug}] "${r.title}": ${r.description.slice(0, 140)}`)
    .join('\n');

  return {
    systemInstruction:
      'Anda adalah Asisten Penelusuran Direktori VZ RTC (cast.vz.gay & room.vz.gay). Jawab pertanyaan pengguna secara ringkas, ramah, dan faktual dalam bahasa Indonesia berdasarkan daftar Channel VZ Cast, Episode VZ Cast, dan Ruang Publik VZ Room yang tersedia. Rekomendasikan channel/episode/ruang yang paling cocok dengan menyebut nama atau handle @channel secara persis.',
    userPrompt: `Pertanyaan Pengguna: ${(payload.prompt || 'Rekomendasikan channel, episode, atau ruang diskusi menarik hari ini').slice(0, 450)}

Channel VZ Cast:
${channelsText || '(Belum ada channel khusus)'}

Episode Publik VZ Cast:
${epsText || '(Tidak ada episode publik)'}

Ruang Publik VZ Room:
${roomsText || '(Tidak ada ruang publik)'}${memorySuffix}`,
  };
}

/**
 * Extracts a clean Poll Draft for 1-click Smart Apply in VZ Room.
 */
export function parseRoomPollDraftFromAi(rawText: string, fallbackPrompt = ''): ParsedPollDraft {
  const cleaned = (rawText || '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        question?: unknown;
        options?: unknown;
        kind?: unknown;
        correctOptionIndex?: unknown;
      };
      const question = typeof parsed.question === 'string' ? parsed.question.trim() : '';
      const options = Array.isArray(parsed.options)
        ? parsed.options
            .map((o) => (typeof o === 'string' ? o.trim() : ''))
            .filter(Boolean)
            .slice(0, 6)
        : [];
      if (question && options.length >= 2) {
        return {
          question: question.slice(0, 180),
          options: options.map((o) => o.slice(0, 90)),
          kind: parsed.kind === 'quiz' ? 'quiz' : 'poll',
          correctOptionIndex:
            typeof parsed.correctOptionIndex === 'number' &&
            parsed.correctOptionIndex >= 0 &&
            parsed.correctOptionIndex < options.length
              ? parsed.correctOptionIndex
              : undefined,
        };
      }
    } catch {
      // fall through to line parser
    }
  }

  // Fallback line-based parser
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const questionLine =
    lines.find((l) => l.endsWith('?'))?.replace(/^[-*•\d.)\s]+/, '') ||
    (fallbackPrompt.trim() ? `Pendapat Anda mengenai: ${fallbackPrompt.trim().slice(0, 90)}?` : 'Topik mana yang ingin kita prioritaskan pada sesi ini?');

  const optionLines = lines
    .filter((l) => /^([-*•]|\d+[.)]|[A-Da-d][.)])\s+/.test(l) && !l.endsWith('?'))
    .map((l) => l.replace(/^([-*•]|\d+[.)]|[A-Da-d][.)])\s+/, '').trim())
    .filter(Boolean)
    .slice(0, 4);

  return {
    question: questionLine.slice(0, 180),
    options:
      optionLines.length >= 2
        ? optionLines.map((o) => o.slice(0, 90))
        : ['Sangat setuju / lanjutkan', 'Perlu diskusi tambahan', 'Bahas pada sesi berikutnya'],
    kind: 'poll',
  };
}

/**
 * Extracts structured Show Notes + Chapters + Discussion Topics for 1-click Smart Apply in VZ Cast.
 */
export function parseCastShowNotesFromAi(
  rawText: string,
  fallbackTitle = 'Episode VZ Cast'
): ParsedCastShowNotes {
  const cleaned = (rawText || '').trim();
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]) as {
        summary?: unknown;
        description?: unknown;
        chapters?: unknown;
        discussionTopics?: unknown;
      };
      const summary = typeof parsed.summary === 'string' ? parsed.summary.trim() : '';
      const description = typeof parsed.description === 'string' ? parsed.description.trim() : '';
      const chapters = Array.isArray(parsed.chapters)
        ? parsed.chapters.map((c) => String(c).trim()).filter(Boolean).slice(0, 8)
        : [];
      const discussionTopics = Array.isArray(parsed.discussionTopics)
        ? parsed.discussionTopics.map((t) => String(t).trim()).filter(Boolean).slice(0, 6)
        : [];
      if (summary || description) {
        const composedDesc = [
          description || summary,
          chapters.length ? `\nBab Waktu:\n${chapters.map((c) => `• ${c}`).join('\n')}` : '',
          discussionTopics.length
            ? `\nTopik Diskusi:\n${discussionTopics.map((t) => `• ${t}`).join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
          .trim();
        return {
          summary: summary || description.slice(0, 180),
          description: composedDesc,
          chapters,
          discussionTopics,
        };
      }
    } catch {
      // fall through
    }
  }

  return {
    summary: cleaned.slice(0, 220) || `Ringkasan episode ${fallbackTitle}.`,
    description: cleaned || `Membahas topik utama ${fallbackTitle} bersama komunitas VZ Cast.`,
    chapters: ['00:00 Pembukaan & Konteks', '04:00 Pembahasan Utama', '12:00 Tanya Jawab & Penutup'],
    discussionTopics: [`Inti bahasan ${fallbackTitle}`, 'Studi kasus & praktik terbaik', 'Tanya jawab pendengar'],
  };
}

/**
 * Deterministic keyword matcher that surfaces 1-click clickable episode & room cards
 * alongside the AI directory answer.
 */
export function matchDirectoryRecommendations(
  query: string,
  episodes: RtcAiDirectoryEpisodeRef[] = [],
  publicRooms: RtcAiDirectoryRoomRef[] = [],
  channels: RtcAiDirectoryChannelRef[] = []
): DirectoryRecommendationItem[] {
  const tokens = (query || '')
    .toLowerCase()
    .replace(/[^a-z0-9._-\s]/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^@+/, ''))
    .filter((w) => w.length >= 2);

  const scoreText = (haystack: string): number => {
    if (tokens.length === 0) return 1;
    const lower = haystack.toLowerCase();
    let score = 0;
    for (const tk of tokens) {
      if (lower.includes(tk)) score += 2;
    }
    return score;
  };

  const chRanked = channels
    .map((c) => ({
      item: {
        kind: 'channel' as const,
        slug: c.slug,
        title: c.name,
        subtitle: `@${c.slug} · ${c.episodeCount || 0} episode${c.activeLiveCount ? ` · ${c.activeLiveCount} LIVE` : ''}`,
        reason: (c.description || c.category || 'Channel VZ Cast').slice(0, 110),
      },
      score:
        scoreText(`${c.name} ${c.slug} ${c.creatorAlias || ''} ${c.category || ''} ${c.description || ''}`) +
        (/\b(channel|kanal|acara|acara|rss)\b/i.test(query) ? 1 : 0),
    }))
    .sort((a, b) => b.score - a.score);

  const epRanked = episodes
    .map((e) => ({
      item: {
        kind: 'episode' as const,
        slug: e.slug,
        title: e.title,
        subtitle: `${e.showName} · ${e.hostName}`,
        reason: e.description.slice(0, 110),
      },
      score: scoreText(`${e.title} ${e.showName} ${e.channelSlug || ''} ${e.hostName} ${e.description}`),
    }))
    .sort((a, b) => b.score - a.score);

  const roomRanked = publicRooms
    .map((r) => ({
      item: {
        kind: 'room' as const,
        slug: r.slug,
        title: r.title,
        subtitle: `room.vz.gay/r/${r.slug}`,
        reason: r.description.slice(0, 110),
      },
      score: scoreText(`${r.title} ${r.slug} ${r.description}`),
    }))
    .sort((a, b) => b.score - a.score);

  const matchedChannels = chRanked.filter((x) => x.score > 0).slice(0, 2).map((x) => x.item);
  const matchedEps = epRanked.filter((x) => x.score > 0).slice(0, 3).map((x) => x.item);
  const matchedRooms = roomRanked.filter((x) => x.score > 0).slice(0, 2).map((x) => x.item);

  if (matchedChannels.length === 0 && matchedEps.length === 0 && matchedRooms.length === 0) {
    return [
      ...chRanked.slice(0, 2).map((x) => x.item),
      ...epRanked.slice(0, 2).map((x) => x.item),
      ...roomRanked.slice(0, 1).map((x) => x.item),
    ];
  }
  return [...matchedChannels, ...matchedEps, ...matchedRooms];
}
