import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth0Vz } from '../context/Auth0Context';
import { DEFAULT_RTC_AI_MODEL } from '../utils/rtcAiCatalog';
import {
  createRtcAiThread,
  deriveThreadTitleFromPrompt,
  getSsoCacheStorageKey,
  GUEST_THREADS_STORAGE_KEY,
  mergeGuestAndCloudThreads,
  readThreadsFromStorage,
  sortRtcAiThreads,
  writeThreadsToStorage,
  type RtcAiChatMessage,
  type RtcAiChatThread,
  type RtcAiServiceScope,
} from '../utils/rtcAiMemory';

export interface UseRtcAiThreadsOptions {
  scope: RtcAiServiceScope;
  contextKey: string;
  defaultModelId?: string;
}

export function useRtcAiThreads({
  scope,
  contextKey,
  defaultModelId = DEFAULT_RTC_AI_MODEL,
}: UseRtcAiThreadsOptions) {
  const { isAuthenticated, user, authFetch } = useAuth0Vz();
  const ownerSub = user?.sub || null;

  const [allThreads, setAllThreads] = useState<RtcAiChatThread[]>(() => {
    const initialKey = ownerSub ? getSsoCacheStorageKey(ownerSub) : GUEST_THREADS_STORAGE_KEY;
    return readThreadsFromStorage(initialKey);
  });
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [syncState, setSyncState] = useState<'guest_local' | 'syncing' | 'synced_d1' | 'local_fallback'>(
    isAuthenticated ? 'syncing' : 'guest_local'
  );
  const [autoSyncBanner, setAutoSyncBanner] = useState<string | null>(null);
  const syncedOwnerRef = useRef<string | null>(null);

  const storageKey = ownerSub ? getSsoCacheStorageKey(ownerSub) : GUEST_THREADS_STORAGE_KEY;

  // Persist local cache whenever threads change
  const commitThreads = useCallback(
    (updater: (prev: RtcAiChatThread[]) => RtcAiChatThread[]) => {
      setAllThreads((prev) => {
        const next = sortRtcAiThreads(updater(prev));
        writeThreadsToStorage(storageKey, next);
        return next;
      });
    },
    [storageKey]
  );

  // VZ Files-style Guest-to-SSO Auto-Sync & Cross-Device D1 Hydration
  useEffect(() => {
    if (!isAuthenticated || !ownerSub) {
      syncedOwnerRef.current = null;
      setSyncState('guest_local');
      setAllThreads(readThreadsFromStorage(GUEST_THREADS_STORAGE_KEY));
      return;
    }

    if (syncedOwnerRef.current === ownerSub) return;
    syncedOwnerRef.current = ownerSub;

    let cancelled = false;
    const runSync = async () => {
      setSyncState('syncing');
      const localSsoCache = readThreadsFromStorage(getSsoCacheStorageKey(ownerSub));
      const guestThreads = readThreadsFromStorage(GUEST_THREADS_STORAGE_KEY).filter(
        (t) => t.messages.length > 0
      );

      // Show local cache immediately while syncing in background
      if (localSsoCache.length > 0 || guestThreads.length > 0) {
        setAllThreads(mergeGuestAndCloudThreads(guestThreads, localSsoCache));
      }

      try {
        if (guestThreads.length > 0) {
          const syncRes = await authFetch('/api/rtc/ai/threads/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ threads: guestThreads }),
          });
          if (syncRes.ok) {
            const data = (await syncRes.json()) as {
              ok?: boolean;
              dbBound?: boolean;
              fallbackToLocal?: boolean;
              syncedCount?: number;
              threads?: RtcAiChatThread[];
            };
            if (cancelled) return;
            const merged = mergeGuestAndCloudThreads(guestThreads, data.threads || localSsoCache);
            setAllThreads(merged);
            writeThreadsToStorage(getSsoCacheStorageKey(ownerSub), merged);
            if (data.ok && data.dbBound && !data.fallbackToLocal) {
              // Claimed cleanly into DB_AI — clear guest bucket just like VZ Files history sync
              writeThreadsToStorage(GUEST_THREADS_STORAGE_KEY, []);
              setSyncState('synced_d1');
              const claimed = data.syncedCount || guestThreads.length;
              setAutoSyncBanner(`${claimed} riwayat chat tamu otomatis disinkronkan ke DB_AI akun SSO.`);
            } else {
              setSyncState('local_fallback');
            }
            return;
          }
        }

        const listRes = await authFetch('/api/rtc/ai/threads');
        if (listRes.ok) {
          const data = (await listRes.json()) as {
            ok?: boolean;
            dbBound?: boolean;
            fallbackToLocal?: boolean;
            threads?: RtcAiChatThread[];
          };
          if (cancelled) return;
          if (data.ok && data.dbBound && !data.fallbackToLocal) {
            const merged = mergeGuestAndCloudThreads(localSsoCache, data.threads || []);
            setAllThreads(merged);
            writeThreadsToStorage(getSsoCacheStorageKey(ownerSub), merged);
            setSyncState('synced_d1');
          } else {
            setSyncState('local_fallback');
          }
        } else {
          if (!cancelled) setSyncState('local_fallback');
        }
      } catch {
        if (!cancelled) setSyncState('local_fallback');
      }
    };

    void runSync();
    return () => {
      cancelled = true;
    };
  }, [authFetch, isAuthenticated, ownerSub]);

  // Threads scoped to this service (e.g., room / cast_shownotes / recording)
  const scopedThreads = useMemo(
    () => sortRtcAiThreads(allThreads.filter((t) => t.serviceScope === scope)),
    [allThreads, scope]
  );

  // Active thread: either explicitly selected or null (draft blank state until first message)
  const activeThread = useMemo(() => {
    if (!activeThreadId) return null;
    return allThreads.find((t) => t.id === activeThreadId) || null;
  }, [activeThreadId, allThreads]);

  // If the current activeThreadId was deleted or belongs to another scope, pick latest for this contextKey or null
  useEffect(() => {
    if (activeThreadId && !allThreads.some((t) => t.id === activeThreadId && t.serviceScope === scope)) {
      setActiveThreadId(null);
    }
  }, [activeThreadId, allThreads, scope]);

  const startNewChat = useCallback(() => {
    setActiveThreadId(null);
  }, []);

  const selectThread = useCallback((threadId: string) => {
    setActiveThreadId(threadId);
  }, []);

  const appendTurnToThread = useCallback(
    (
      userMsg: RtcAiChatMessage,
      assistantMsg: RtcAiChatMessage,
      modelId: string,
      fallbackTitleLabel: string
    ): RtcAiChatThread => {
      const now = new Date().toISOString();
      const existing = activeThreadId
        ? allThreads.find((t) => t.id === activeThreadId && t.serviceScope === scope)
        : null;

      let updated: RtcAiChatThread;
      if (existing) {
        const nextMessages = [...existing.messages, userMsg, assistantMsg].slice(-40);
        updated = {
          ...existing,
          modelId,
          messages: nextMessages,
          messageCount: nextMessages.length,
          updatedAt: now,
          syncStatus: isAuthenticated ? 'synced' : 'local',
        };
      } else {
        const fresh = createRtcAiThread(
          scope,
          contextKey,
          modelId,
          deriveThreadTitleFromPrompt(userMsg.content, fallbackTitleLabel)
        );
        updated = {
          ...fresh,
          messages: [userMsg, assistantMsg],
          messageCount: 2,
          updatedAt: now,
          syncStatus: isAuthenticated ? 'synced' : 'local',
        };
      }

      commitThreads((prev) => [updated, ...prev.filter((t) => t.id !== updated.id)]);
      setActiveThreadId(updated.id);

      if (isAuthenticated) {
        void authFetch('/api/rtc/ai/threads', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ thread: updated }),
        })
          .then(async (r) => {
            if (!r.ok) return;
            const data = (await r.json()) as { dbBound?: boolean; fallbackToLocal?: boolean };
            if (data.dbBound && !data.fallbackToLocal) {
              setSyncState('synced_d1');
            } else {
              setSyncState('local_fallback');
            }
          })
          .catch(() => {
            setSyncState('local_fallback');
          });
      }

      return updated;
    },
    [activeThreadId, allThreads, authFetch, commitThreads, contextKey, isAuthenticated, scope]
  );

  const togglePinThread = useCallback(
    (threadId: string) => {
      const target = allThreads.find((t) => t.id === threadId);
      if (!target) return;
      const nextPinned = !target.pinned;
      commitThreads((prev) =>
        prev.map((t) =>
          t.id === threadId ? { ...t, pinned: nextPinned, updatedAt: new Date().toISOString() } : t
        )
      );
      if (isAuthenticated) {
        void authFetch(`/api/rtc/ai/threads/${encodeURIComponent(threadId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pinned: nextPinned }),
        }).catch(() => {});
      }
    },
    [allThreads, authFetch, commitThreads, isAuthenticated]
  );

  const renameThread = useCallback(
    (threadId: string, nextTitle: string) => {
      const cleaned = nextTitle.trim().slice(0, 80);
      if (!cleaned) return;
      commitThreads((prev) =>
        prev.map((t) =>
          t.id === threadId ? { ...t, title: cleaned, updatedAt: new Date().toISOString() } : t
        )
      );
      if (isAuthenticated) {
        void authFetch(`/api/rtc/ai/threads/${encodeURIComponent(threadId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: cleaned }),
        }).catch(() => {});
      }
    },
    [authFetch, commitThreads, isAuthenticated]
  );

  const deleteThread = useCallback(
    (threadId: string) => {
      commitThreads((prev) => prev.filter((t) => t.id !== threadId));
      if (activeThreadId === threadId) {
        setActiveThreadId(null);
      }
      if (isAuthenticated) {
        void authFetch(`/api/rtc/ai/threads/${encodeURIComponent(threadId)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
    },
    [activeThreadId, authFetch, commitThreads, isAuthenticated]
  );

  const clearScopedThreads = useCallback(() => {
    commitThreads((prev) => prev.filter((t) => t.serviceScope !== scope));
    setActiveThreadId(null);
    if (isAuthenticated) {
      void authFetch(`/api/rtc/ai/threads?scope=${encodeURIComponent(scope)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  }, [authFetch, commitThreads, isAuthenticated, scope]);

  return {
    threads: scopedThreads,
    activeThread,
    activeThreadId,
    syncState,
    autoSyncBanner,
    dismissAutoSyncBanner: () => setAutoSyncBanner(null),
    defaultModelId,
    startNewChat,
    selectThread,
    appendTurnToThread,
    togglePinThread,
    renameThread,
    deleteThread,
    clearScopedThreads,
  };
}
