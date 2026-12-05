import type { PaginatedParticipant, RoomParticipant, SimulcastLayer } from '../types/rtc';

export type GridPageSize = 9 | 12 | 16;
export type SimulcastMode = 'auto' | '720p' | '480p' | '360p';

export interface SfuPageResult {
  visibleParticipants: PaginatedParticipant[];
  allParticipants: PaginatedParticipant[];
  currentPage: number;
  totalPages: number;
  subscribedVideoCount: number;
  unsubscribedOffscreenVideoCount: number;
  subscribedAudioCount: number;
  activeSimulcastLayer: SimulcastLayer;
  estimatedDownlinkMbps: number;
}

/**
 * Resolves the optimal Simulcast video layer for Cloudflare Realtime SFU
 * based on grid tile density and total active camera count.
 */
export function resolveSimulcastLayer(
  mode: SimulcastMode,
  visibleVideoCount: number,
  totalParticipants: number
): SimulcastLayer {
  if (mode === '720p') return '720p@30';
  if (mode === '480p') return '480p@24';
  if (mode === '360p') return '360p@15';

  if (visibleVideoCount <= 4 && totalParticipants <= 12) {
    return '720p@30';
  }
  if (visibleVideoCount <= 9 && totalParticipants <= 40) {
    return '480p@24';
  }
  return '360p@15';
}

/**
 * Estimates per-track downlink bitrate in Mbps for a given simulcast layer.
 */
export function layerBitrateMbps(layer: SimulcastLayer): number {
  switch (layer) {
    case '720p@30':
      return 1.2;
    case '480p@24':
      return 0.55;
    case '360p@15':
      return 0.25;
    case 'audio-only':
      return 0.04;
  }
}

/**
 * Active Speaker Prioritization:
 * 1. Pinned participant first
 * 2. Active screen sharers next
 * 3. Currently speaking participants sorted by audioLevel desc
 * 4. Raised-hand participants
 * 5. Local user
 * 6. Camera-on participants, then remaining participants deterministically
 */
export function prioritizeParticipants(
  participants: RoomParticipant[],
  pinnedId: string | null
): RoomParticipant[] {
  return [...participants].sort((a, b) => {
    if (pinnedId) {
      if (a.id === pinnedId && b.id !== pinnedId) return -1;
      if (b.id === pinnedId && a.id !== pinnedId) return 1;
    }
    if (a.screenSharing && !b.screenSharing) return -1;
    if (b.screenSharing && !a.screenSharing) return 1;

    const aSpeak = a.isSpeaking && a.micOn ? 1 : 0;
    const bSpeak = b.isSpeaking && b.micOn ? 1 : 0;
    if (aSpeak !== bSpeak) return bSpeak - aSpeak;
    if (aSpeak === 1 && bSpeak === 1 && a.audioLevel !== b.audioLevel) {
      return b.audioLevel - a.audioLevel;
    }

    const aHand = a.handRaised ? 1 : 0;
    const bHand = b.handRaised ? 1 : 0;
    if (aHand !== bHand) return bHand - aHand;

    if (a.isLocal && !b.isLocal) return -1;
    if (b.isLocal && !a.isLocal) return 1;

    const aCam = a.camOn ? 1 : 0;
    const bCam = b.camOn ? 1 : 0;
    if (aCam !== bCam) return bCam - aCam;

    return a.name.localeCompare(b.name);
  });
}

/**
 * Computes Grid Pagination + Dynamic Track Subscription:
 * - Only visible tiles with camera enabled subscribe to SFU video tracks.
 * - Off-screen participants automatically unsubscribe video (saving browser CPU & egress)
 *   while keeping audio tracks active so voices are never cut off.
 */
export function computeSfuGridPage(
  participants: RoomParticipant[],
  page: number,
  pageSize: GridPageSize,
  pinnedId: string | null,
  simulcastMode: SimulcastMode
): SfuPageResult {
  const prioritized = prioritizeParticipants(participants, pinnedId);
  const totalPages = Math.max(1, Math.ceil(prioritized.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const endIdx = startIdx + pageSize;

  const visibleRaw = prioritized.slice(startIdx, endIdx);
  const visibleVideoCount = visibleRaw.filter((p) => p.camOn && !p.isLocal).length;
  const activeSimulcastLayer = resolveSimulcastLayer(
    simulcastMode,
    visibleVideoCount,
    prioritized.length
  );

  let subscribedVideoCount = 0;
  let unsubscribedOffscreenVideoCount = 0;
  let subscribedAudioCount = 0;

  const allParticipants: PaginatedParticipant[] = prioritized.map((p, idx) => {
    const isVisible = idx >= startIdx && idx < endIdx;
    const videoSubscribed = isVisible && p.camOn;
    const audioSubscribed = true; // Audio stays subscribed across all pages

    if (!p.isLocal) {
      if (videoSubscribed) {
        subscribedVideoCount += 1;
      } else if (p.camOn) {
        unsubscribedOffscreenVideoCount += 1;
      }
      if (audioSubscribed) {
        subscribedAudioCount += 1;
      }
    }

    const simulcastLayer: SimulcastLayer = videoSubscribed
      ? p.id === pinnedId || p.screenSharing
        ? '720p@30'
        : activeSimulcastLayer
      : 'audio-only';

    return {
      ...p,
      videoSubscribed,
      audioSubscribed,
      simulcastLayer,
    };
  });

  const visibleParticipants = allParticipants.slice(startIdx, endIdx);
  const videoMbps = subscribedVideoCount * layerBitrateMbps(activeSimulcastLayer);
  const audioMbps = subscribedAudioCount * 0.032; // ~32 kbps Opus DTX average
  const estimatedDownlinkMbps = Number((videoMbps + audioMbps).toFixed(2));

  return {
    visibleParticipants,
    allParticipants,
    currentPage: safePage,
    totalPages,
    subscribedVideoCount,
    unsubscribedOffscreenVideoCount,
    subscribedAudioCount,
    activeSimulcastLayer,
    estimatedDownlinkMbps,
  };
}
