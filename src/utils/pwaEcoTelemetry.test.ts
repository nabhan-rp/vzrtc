import test from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyUsAqi,
  estimateVirtualMeetingCarbonSavings,
  formatCo2eKg,
  INDONESIAN_GRID_REGIONS,
  resolveGridRegionById,
} from './pwaEcoTelemetry';

test('estimateVirtualMeetingCarbonSavings calculates realistic CO2 savings and lower footprint for audio-only Opus', () => {
  const videoMeeting = estimateVirtualMeetingCarbonSavings({
    participants: 10,
    durationMinutes: 60,
    avgCommuteKm: 15,
    gridIntensityGPerKwh: 785,
    transportMode: 'car',
    audioOnly: false,
  });

  const audioMeeting = estimateVirtualMeetingCarbonSavings({
    participants: 10,
    durationMinutes: 60,
    avgCommuteKm: 15,
    gridIntensityGPerKwh: 785,
    transportMode: 'car',
    audioOnly: true,
  });

  assert.ok(videoMeeting.avoidedCommuteKgCo2e > 40);
  assert.ok(videoMeeting.netSavedKgCo2e > 40);
  assert.ok(audioMeeting.meetingFootprintGramsCo2e < videoMeeting.meetingFootprintGramsCo2e);
  assert.equal(audioMeeting.audioOnlyBandwidthSavingsPct, 94);
  assert.ok(videoMeeting.equivalentTreeDays > 100);
});

test('classifyUsAqi, formatCo2eKg, and resolveGridRegionById handle edge cases cleanly', () => {
  assert.equal(classifyUsAqi(32).label, 'Baik');
  assert.equal(classifyUsAqi(88).label, 'Sedang');
  assert.equal(classifyUsAqi(170).label, 'Tidak Sehat');
  assert.equal(classifyUsAqi(null).label, 'Memuat');

  assert.equal(formatCo2eKg(0.42), '420 g CO₂e');
  assert.equal(formatCo2eKg(12.345), '12.35 kg CO₂e');

  assert.equal(INDONESIAN_GRID_REGIONS.length, 6);
  assert.equal(resolveGridRegionById('jamali').gCo2PerKwh, 785);
  assert.equal(resolveGridRegionById('unknown').id, 'jamali');
});
