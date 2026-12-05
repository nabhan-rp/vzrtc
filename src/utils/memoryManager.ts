/**
 * Adaptive Browser Memory (RAM) & Garbage Collection Lifecycle Manager for VZ RTC
 *
 * Prevents memory leaks and browser RAM bloat when users:
 * 1. Open and close multiple tabs or rapidly switch between VZ Talk, VZ Room, VZ Cast, and Dashboard.
 * 2. Leave tabs in the background (`document.hidden` / `visibilitychange`).
 * 3. Start and stop WebRTC peer connections, camera/screen-share `MediaStream`s,
 *    WebAudio synthesizer `AudioContext`s, or temporary `blob:` Object URLs.
 */

export type DeviceMemoryTier = 'low' | 'medium' | 'high';

export interface DeviceMemoryProfile {
  tier: DeviceMemoryTier;
  deviceMemoryGb: number;
  hardwareConcurrency: number;
  /** Maximum active items retained in the in-memory LRU cache (2 to 10 items, matching VZ Desk) */
  maxLruItems: number;
}

/**
 * Auto-detects device capability (`navigator.deviceMemory` and `navigator.hardwareConcurrency`)
 * to determine an appropriate in-memory LRU cache limit between 2 and 10 items.
 */
export function detectDeviceMemoryProfile(
  overrideMemoryGb?: number,
  overrideCores?: number
): DeviceMemoryProfile {
  const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { deviceMemory?: number }) : undefined;
  const rawMem = overrideMemoryGb ?? nav?.deviceMemory ?? 4;
  const rawCores = overrideCores ?? nav?.hardwareConcurrency ?? 4;

  const deviceMemoryGb = Number.isFinite(rawMem) && rawMem > 0 ? rawMem : 4;
  const hardwareConcurrency = Number.isFinite(rawCores) && rawCores > 0 ? rawCores : 4;

  if (deviceMemoryGb <= 2 || hardwareConcurrency <= 2) {
    return {
      tier: 'low',
      deviceMemoryGb,
      hardwareConcurrency,
      maxLruItems: 2,
    };
  }
  if (deviceMemoryGb <= 4 || hardwareConcurrency <= 4) {
    return {
      tier: 'medium',
      deviceMemoryGb,
      hardwareConcurrency,
      maxLruItems: 5,
    };
  }
  return {
    tier: 'high',
    deviceMemoryGb,
    hardwareConcurrency,
    maxLruItems: 10,
  };
}

/**
 * Bounded LRU (Least Recently Used) cache that automatically evicts oldest entries
 * and invokes an optional `onEvict` disposer so large buffers/objects become immediately
 * eligible for V8 / browser Garbage Collection.
 */
export class AdaptiveLruCache<K, V> {
  private readonly store = new Map<K, V>();
  private maxEntries: number;
  private readonly onEvict?: (key: K, value: V) => void;

  constructor(maxEntries?: number, onEvict?: (key: K, value: V) => void) {
    const profile = detectDeviceMemoryProfile();
    this.maxEntries = Math.max(2, Math.min(10, maxEntries ?? profile.maxLruItems));
    this.onEvict = onEvict;
  }

  get capacity(): number {
    return this.maxEntries;
  }

  get size(): number {
    return this.store.size;
  }

  get(key: K): V | undefined {
    if (!this.store.has(key)) return undefined;
    const val = this.store.get(key)!;
    // Refresh recency order
    this.store.delete(key);
    this.store.set(key, val);
    return val;
  }

  set(key: K, value: V): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        const evictedVal = this.store.get(oldestKey)!;
        this.store.delete(oldestKey);
        try {
          this.onEvict?.(oldestKey, evictedVal);
        } catch {
          // ignore disposer errors
        }
      }
    }
    this.store.set(key, value);
  }

  /**
   * Trims cache down to `targetMax` entries (e.g., when tab becomes hidden/passive or user switches views).
   */
  trimTo(targetMax: number): number {
    const safeTarget = Math.max(0, targetMax);
    let evictedCount = 0;
    while (this.store.size > safeTarget) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      const val = this.store.get(oldestKey)!;
      this.store.delete(oldestKey);
      evictedCount += 1;
      try {
        this.onEvict?.(oldestKey, val);
      } catch {
        // ignore
      }
    }
    return evictedCount;
  }

  clear(): void {
    this.trimTo(0);
  }
}

/**
 * Registry that tracks active `blob:` Object URLs, `MediaStream` tracks, `AudioContext` instances,
 * and `RTCPeerConnection` instances so they can be deterministically released upon view switch,
 * call termination, or tab unload.
 */
export class BrowserResourceCollector {
  private readonly objectUrls = new Set<string>();
  private readonly mediaStreams = new Set<MediaStream>();
  private readonly audioContexts = new Set<AudioContext>();
  private readonly peerConnections = new Set<RTCPeerConnection>();
  private readonly caches = new Set<{ trimTo(targetMax: number): number }>();
  private readonly passiveCleanupCallbacks = new Set<() => void>();

  registerCache(cache: { trimTo(targetMax: number): number }): void {
    this.caches.add(cache);
  }

  registerObjectUrl(url: string): string {
    if (url && url.startsWith('blob:')) {
      this.objectUrls.add(url);
    }
    return url;
  }

  revokeObjectUrl(url: string | null | undefined): void {
    if (!url) return;
    this.objectUrls.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }

  registerMediaStream<T extends MediaStream | null | undefined>(stream: T): T {
    if (stream) {
      this.mediaStreams.add(stream);
    }
    return stream;
  }

  releaseMediaStream(stream: MediaStream | null | undefined): void {
    if (!stream) return;
    this.mediaStreams.delete(stream);
    try {
      for (const track of stream.getTracks()) {
        track.stop();
        stream.removeTrack(track);
      }
    } catch {
      // ignore
    }
  }

  registerAudioContext<T extends AudioContext | null | undefined>(ctx: T): T {
    if (ctx) {
      this.audioContexts.add(ctx);
    }
    return ctx;
  }

  releaseAudioContext(ctx: AudioContext | null | undefined): void {
    if (!ctx) return;
    this.audioContexts.delete(ctx);
    try {
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    } catch {
      // ignore
    }
  }

  registerPeerConnection<T extends RTCPeerConnection | null | undefined>(pc: T): T {
    if (pc) {
      this.peerConnections.add(pc);
    }
    return pc;
  }

  releasePeerConnection(pc: RTCPeerConnection | null | undefined): void {
    if (!pc) return;
    this.peerConnections.delete(pc);
    try {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.getSenders().forEach((sender) => {
        try {
          pc.removeTrack(sender);
        } catch {
          // ignore
        }
      });
      pc.close();
    } catch {
      // ignore
    }
  }

  onPassiveMemorySweep(cb: () => void): () => void {
    this.passiveCleanupCallbacks.add(cb);
    return () => {
      this.passiveCleanupCallbacks.delete(cb);
    };
  }

  /**
   * Trims registered LRU caches down to 2 items, revokes tracked Object URLs,
   * and runs passive cleanup callbacks when switching views or when the tab enters background mode.
   */
  runPassiveMemorySweep(): { trimmedCaches: number; revokedUrls: number } {
    let trimmedCaches = 0;
    for (const cache of this.caches) {
      if (cache.trimTo(2) > 0) {
        trimmedCaches += 1;
      }
    }
    let revokedUrls = 0;
    for (const url of Array.from(this.objectUrls)) {
      this.revokeObjectUrl(url);
      revokedUrls += 1;
    }
    for (const cb of this.passiveCleanupCallbacks) {
      try {
        cb();
      } catch {
        // ignore
      }
    }
    return { trimmedCaches, revokedUrls };
  }

  /**
   * Full release of all tracked media streams, peer connections, audio contexts, and blob URLs.
   * Called when leaving an active call/room or on `pagehide` / `beforeunload`.
   */
  releaseAllMediaResources(): void {
    for (const stream of Array.from(this.mediaStreams)) {
      this.releaseMediaStream(stream);
    }
    for (const pc of Array.from(this.peerConnections)) {
      this.releasePeerConnection(pc);
    }
    for (const ctx of Array.from(this.audioContexts)) {
      this.releaseAudioContext(ctx);
    }
    this.runPassiveMemorySweep();
  }
}

export const rtcMemoryCollector = new BrowserResourceCollector();

/**
 * Helper to cleanly detach `srcObject` from an HTMLMediaElement (`<video>` or `<audio>`)
 * so Chromium/WebKit can garbage-collect the underlying video frame buffers immediately.
 */
export function detachMediaElement(el: HTMLMediaElement | null | undefined): void {
  if (!el) return;
  try {
    el.pause();
    if (el.srcObject) {
      el.srcObject = null;
    }
    el.removeAttribute('src');
    el.load();
  } catch {
    // ignore
  }
}
