import type { ParsedCastShowNotes, ParsedPollDraft, RtcAiTaskType } from './rtcAiCatalog';
import { DEFAULT_RTC_AI_MODEL } from './rtcAiCatalog';

export type RtcAiServiceScope = 'room' | 'cast_shownotes' | 'recording';

export interface RtcAiQuotedMessage {
  messageId: string;
  role: 'user' | 'assistant';
  excerpt: string;
}

export interface RtcAiMessageMeta {
  model: string;
  requestedModel: string;
  provider: string;
  cached: boolean;
  cacheTtlSec: number;
  latencyMs: number;
  fallbackUsed?: boolean;
  fallbackNotice?: string | null;
  cacheNamespace?: string;
}

export interface RtcAiChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  task?: RtcAiTaskType;
  quotedMessage?: RtcAiQuotedMessage | null;
  pollDraft?: ParsedPollDraft | null;
  showNotes?: ParsedCastShowNotes | null;
  meta?: RtcAiMessageMeta;
}

export interface RtcAiChatThread {
  id: string;
  serviceScope: RtcAiServiceScope;
  contextKey: string;
  title: string;
  pinned: boolean;
  modelId: string;
  messages: RtcAiChatMessage[];
  messageCount: number;
  createdAt: string;
  updatedAt: string;
  syncStatus?: 'local' | 'synced';
}

export interface OptimizedMemoryBundle {
  totalConsidered: number;
  olderCompressedCount: number;
  recentKeptCount: number;
  olderDigest: string;
  recentMessages: Array<{ role: 'user' | 'assistant'; content: string }>;
  quotedBlock: string;
}

export const MAX_AI_MEMORY_MESSAGES = 16;
export const RECENT_VERBATIM_MESSAGES = 6;
export const MAX_STORED_MESSAGES_PER_THREAD = 40;
export const MAX_STORED_THREADS = 50;

export const GUEST_THREADS_STORAGE_KEY = 'vz_rtc_ai_threads_guest_v1';

export function getSsoCacheStorageKey(ownerSub: string): string {
  const safe = ownerSub.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return `vz_rtc_ai_threads_sso_${safe}_v1`;
}

/**
 * Removes <think>...</think> reasoning blocks from prior messages so they never
 * waste tokens/neurons on subsequent turns.
 */
export function stripThinkTags(raw: string): string {
  if (!raw) return '';
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<\/?think>/gi, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Truncates text cleanly on a word boundary when possible.
 */
export function compactExcerpt(text: string, maxLen = 180): string {
  const clean = stripThinkTags(text).replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen - 1);
  const lastSpace = sliced.lastIndexOf(' ');
  const cut = lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced;
  return `${cut.trim()}…`;
}

/**
 * Deep Optimized 16-Message Memory Engine (VZ Desk / Arisu Cloud pattern):
 * - Takes at most the last 16 messages of the active thread.
 * - Strips <think>...</think> blocks from all historical turns.
 * - Compresses older turns (messages 1..10) into a compact key-fact digest.
 * - Preserves the 6 most recent turns verbatim (with quoted reply annotations).
 * - Formats an explicit quotedMessage anchor when the user replies to a specific message.
 */
export function buildOptimized16MessageMemory(
  messages: RtcAiChatMessage[],
  quotedMessage?: RtcAiQuotedMessage | null
): OptimizedMemoryBundle {
  const valid = Array.isArray(messages)
    ? messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    : [];

  const windowSlice = valid.slice(-MAX_AI_MEMORY_MESSAGES);
  const splitIdx = Math.max(0, windowSlice.length - RECENT_VERBATIM_MESSAGES);
  const olderSlice = windowSlice.slice(0, splitIdx);
  const recentSlice = windowSlice.slice(splitIdx);

  const olderLines: string[] = [];
  let digestBudget = 1100;
  for (const msg of olderSlice) {
    const speaker = msg.role === 'user' ? 'Pengguna' : 'Asisten';
    const summaryLine = `- ${speaker}: ${compactExcerpt(msg.content, 125)}`;
    if (digestBudget - summaryLine.length < 0 && olderLines.length > 0) break;
    olderLines.push(summaryLine);
    digestBudget -= summaryLine.length + 1;
  }

  const recentMessages = recentSlice.map((msg) => {
    const cleanBody = stripThinkTags(msg.content).slice(0, 900);
    const quotePrefix = msg.quotedMessage?.excerpt
      ? `[Mengutip ${msg.quotedMessage.role === 'assistant' ? 'Asisten' : 'Pengguna'}: "${compactExcerpt(msg.quotedMessage.excerpt, 100)}"]\n`
      : '';
    return {
      role: msg.role,
      content: `${quotePrefix}${cleanBody}`.trim(),
    };
  });

  const quotedBlock =
    quotedMessage && quotedMessage.excerpt.trim()
      ? `Kutipan fokus yang dibalas (${quotedMessage.role === 'assistant' ? 'jawaban Asisten sebelumnya' : 'pesan Pengguna sebelumnya'}): "${compactExcerpt(quotedMessage.excerpt, 240)}"`
      : '';

  return {
    totalConsidered: windowSlice.length,
    olderCompressedCount: olderSlice.length,
    recentKeptCount: recentSlice.length,
    olderDigest: olderLines.join('\n'),
    recentMessages,
    quotedBlock,
  };
}

export function generateAiEntityId(prefix = 'rtc_ai'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function deriveThreadTitleFromPrompt(prompt: string, fallbackLabel = 'Percakapan Baru'): string {
  const clean = stripThinkTags(prompt || '').replace(/\s+/g, ' ').trim();
  if (!clean) return fallbackLabel;
  return compactExcerpt(clean, 54);
}

export function createRtcAiThread(
  serviceScope: RtcAiServiceScope,
  contextKey: string,
  modelId: string = DEFAULT_RTC_AI_MODEL,
  initialTitle?: string
): RtcAiChatThread {
  const now = new Date().toISOString();
  const defaultTitle =
    serviceScope === 'room'
      ? 'Diskusi Rapat Baru'
      : serviceScope === 'cast_shownotes'
        ? 'Draf Show Notes Baru'
        : 'Sorotan Rekaman Baru';
  return {
    id: generateAiEntityId('thr'),
    serviceScope,
    contextKey: (contextKey || '').trim().slice(0, 120),
    title: (initialTitle || defaultTitle).trim().slice(0, 80) || defaultTitle,
    pinned: false,
    modelId: modelId || DEFAULT_RTC_AI_MODEL,
    messages: [],
    messageCount: 0,
    createdAt: now,
    updatedAt: now,
    syncStatus: 'local',
  };
}

export function sanitizeThreadForStorage(input: Partial<RtcAiChatThread>): RtcAiChatThread | null {
  if (!input || typeof input.id !== 'string' || !input.id.trim()) return null;
  const scope: RtcAiServiceScope =
    input.serviceScope === 'cast_shownotes' || input.serviceScope === 'recording'
      ? input.serviceScope
      : 'room';
  const now = new Date().toISOString();
  const rawMessages = Array.isArray(input.messages) ? input.messages : [];
  const messages: RtcAiChatMessage[] = rawMessages
    .filter((m): m is RtcAiChatMessage => Boolean(m && typeof m.content === 'string' && (m.role === 'user' || m.role === 'assistant')))
    .slice(-MAX_STORED_MESSAGES_PER_THREAD)
    .map((m) => ({
      id: typeof m.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 64) : generateAiEntityId('msg'),
      role: m.role,
      content: m.content.slice(0, 8000),
      createdAt: typeof m.createdAt === 'string' && m.createdAt ? m.createdAt : now,
      task: m.task,
      quotedMessage:
        m.quotedMessage && typeof m.quotedMessage.excerpt === 'string'
          ? {
              messageId: String(m.quotedMessage.messageId || '').slice(0, 64),
              role: m.quotedMessage.role === 'assistant' ? 'assistant' : 'user',
              excerpt: m.quotedMessage.excerpt.slice(0, 320),
            }
          : null,
      pollDraft: m.pollDraft || null,
      showNotes: m.showNotes || null,
      meta: m.meta,
    }));

  return {
    id: input.id.trim().slice(0, 64),
    serviceScope: scope,
    contextKey: typeof input.contextKey === 'string' ? input.contextKey.trim().slice(0, 120) : '',
    title:
      typeof input.title === 'string' && input.title.trim()
        ? input.title.trim().slice(0, 80)
        : 'Percakapan AI',
    pinned: Boolean(input.pinned),
    modelId: typeof input.modelId === 'string' && input.modelId.trim() ? input.modelId.trim() : DEFAULT_RTC_AI_MODEL,
    messages,
    messageCount: messages.length,
    createdAt: typeof input.createdAt === 'string' && input.createdAt ? input.createdAt : now,
    updatedAt: typeof input.updatedAt === 'string' && input.updatedAt ? input.updatedAt : now,
    syncStatus: input.syncStatus === 'synced' ? 'synced' : 'local',
  };
}

export function sortRtcAiThreads(threads: RtcAiChatThread[]): RtcAiChatThread[] {
  return [...threads].sort((a, b) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    const tA = Date.parse(a.updatedAt || a.createdAt || '') || 0;
    const tB = Date.parse(b.updatedAt || b.createdAt || '') || 0;
    return tB - tA;
  });
}

export function filterRtcAiThreads(
  threads: RtcAiChatThread[],
  query: string,
  serviceScope?: RtcAiServiceScope
): RtcAiChatThread[] {
  const q = (query || '').trim().toLowerCase();
  return sortRtcAiThreads(
    threads.filter((thr) => {
      if (serviceScope && thr.serviceScope !== serviceScope) return false;
      if (!q) return true;
      if (thr.title.toLowerCase().includes(q)) return true;
      if (thr.contextKey.toLowerCase().includes(q)) return true;
      return thr.messages.some((m) => m.content.toLowerCase().includes(q));
    })
  );
}

/**
 * VZ Files-style conflict-free merge when claiming local Guest AI threads into
 * an authenticated SSO user's cloud D1 threads (vz_rtc_ai_db / DB_AI).
 */
export function mergeGuestAndCloudThreads(
  guestThreads: RtcAiChatThread[],
  cloudThreads: RtcAiChatThread[]
): RtcAiChatThread[] {
  const byId = new Map<string, RtcAiChatThread>();

  for (const raw of cloudThreads) {
    const clean = sanitizeThreadForStorage({ ...raw, syncStatus: 'synced' });
    if (clean) byId.set(clean.id, clean);
  }

  for (const raw of guestThreads) {
    const cleanGuest = sanitizeThreadForStorage(raw);
    if (!cleanGuest) continue;
    const existing = byId.get(cleanGuest.id);
    if (!existing) {
      byId.set(cleanGuest.id, cleanGuest);
      continue;
    }
    const existingTs = Date.parse(existing.updatedAt || '') || 0;
    const guestTs = Date.parse(cleanGuest.updatedAt || '') || 0;
    // Merge messages uniquely by id preserving chronological order
    const msgMap = new Map<string, RtcAiChatMessage>();
    for (const m of existing.messages) msgMap.set(m.id, m);
    for (const m of cleanGuest.messages) {
      if (!msgMap.has(m.id)) msgMap.set(m.id, m);
    }
    const mergedMessages = [...msgMap.values()]
      .sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0))
      .slice(-MAX_STORED_MESSAGES_PER_THREAD);

    const newer = guestTs > existingTs ? cleanGuest : existing;
    byId.set(cleanGuest.id, {
      ...newer,
      pinned: existing.pinned || cleanGuest.pinned,
      messages: mergedMessages,
      messageCount: mergedMessages.length,
      updatedAt: guestTs > existingTs ? cleanGuest.updatedAt : existing.updatedAt,
      syncStatus: 'synced',
    });
  }

  return sortRtcAiThreads([...byId.values()]).slice(0, MAX_STORED_THREADS);
}

export function readThreadsFromStorage(storageKey: string): RtcAiChatThread[] {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return [];
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return sortRtcAiThreads(
      parsed
        .map((item) => sanitizeThreadForStorage(item as Partial<RtcAiChatThread>))
        .filter((t): t is RtcAiChatThread => Boolean(t))
    ).slice(0, MAX_STORED_THREADS);
  } catch {
    return [];
  }
}

export function writeThreadsToStorage(storageKey: string, threads: RtcAiChatThread[]): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const clean = sortRtcAiThreads(
      threads
        .map((t) => sanitizeThreadForStorage(t))
        .filter((t): t is RtcAiChatThread => Boolean(t))
    ).slice(0, MAX_STORED_THREADS);
    window.localStorage.setItem(storageKey, JSON.stringify(clean));
  } catch {
    // ignore storage quota errors
  }
}
