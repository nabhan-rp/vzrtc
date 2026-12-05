import test from 'node:test';
import assert from 'node:assert/strict';
import { computeSfuGridPage, prioritizeParticipants, resolveSimulcastLayer } from './sfuPagination';
import type { RoomParticipant } from '../types/rtc';

function makeParticipant(index: number, overrides: Partial<RoomParticipant> = {}): RoomParticipant {
  return {
    id: `p-${index}`,
    name: `Peserta ${String(index).padStart(3, '0')}`,
    role: index === 0 ? 'host' : 'participant',
    isLocal: index === 0,
    micOn: true,
    camOn: true,
    isSpeaking: false,
    handRaised: false,
    audioLevel: 10,
    accentColor: '#2563EB',
    ...overrides,
  };
}

test('prioritizeParticipants promotes pinned and active speakers to the front', () => {
  const list: RoomParticipant[] = [
    makeParticipant(0, { name: 'Anda', isLocal: true }),
    makeParticipant(1, { name: 'Budi', isSpeaking: false }),
    makeParticipant(2, { name: 'Citra', isSpeaking: true, audioLevel: 85 }),
    makeParticipant(3, { name: 'Dewi', isSpeaking: true, audioLevel: 95 }),
    makeParticipant(4, { name: 'Eko', handRaised: true }),
  ];

  const sorted = prioritizeParticipants(list, 'p-1');
  assert.equal(sorted[0].id, 'p-1'); // Pinned first
  assert.equal(sorted[1].id, 'p-3'); // Loudest active speaker
  assert.equal(sorted[2].id, 'p-2'); // Second active speaker
  assert.equal(sorted[3].id, 'p-4'); // Raised hand
  assert.equal(sorted[4].id, 'p-0'); // Local user
});

test('computeSfuGridPage handles 108 participants with Dynamic Off-Screen Video Unsubscribe', () => {
  const participants = Array.from({ length: 108 }, (_, i) => makeParticipant(i));
  const result = computeSfuGridPage(participants, 1, 16, null, 'auto');

  assert.equal(result.totalPages, 7);
  assert.equal(result.currentPage, 1);
  assert.equal(result.visibleParticipants.length, 16);
  // Local user (index 0) is on page 1, so 15 remote visible videos are subscribed
  assert.equal(result.subscribedVideoCount, 15);
  // Remaining 92 remote camera-on participants are unsubscribed off-screen
  assert.equal(result.unsubscribedOffscreenVideoCount, 92);
  // All 107 remote participants remain audio-subscribed
  assert.equal(result.subscribedAudioCount, 107);
  assert.equal(result.activeSimulcastLayer, '360p@15');

  const offscreen = result.allParticipants[20];
  assert.equal(offscreen.videoSubscribed, false);
  assert.equal(offscreen.audioSubscribed, true);
  assert.equal(offscreen.simulcastLayer, 'audio-only');
});

test('resolveSimulcastLayer adapts down cleanly as room scales up', () => {
  assert.equal(resolveSimulcastLayer('auto', 3, 6), '720p@30');
  assert.equal(resolveSimulcastLayer('auto', 8, 24), '480p@24');
  assert.equal(resolveSimulcastLayer('auto', 15, 100), '360p@15');
  assert.equal(resolveSimulcastLayer('720p', 15, 100), '720p@30');
});
