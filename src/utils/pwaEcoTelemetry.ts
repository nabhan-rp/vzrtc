export interface RegionalGridIntensity {
  id: string;
  label: string;
  gCo2PerKwh: number;
  lat: number;
  lon: number;
}

export const INDONESIAN_GRID_REGIONS: readonly RegionalGridIntensity[] = [
  { id: 'jamali', label: 'Grid PLN Jawa–Madura–Bali (JAMALI)', gCo2PerKwh: 785, lat: -6.2088, lon: 106.8456 },
  { id: 'sumatera', label: 'Grid PLN Sumatera', gCo2PerKwh: 690, lat: 3.5952, lon: 98.6722 },
  { id: 'kalimantan', label: 'Grid PLN Kalimantan', gCo2PerKwh: 810, lat: -1.2379, lon: 116.8529 },
  { id: 'sulawesi', label: 'Grid PLN Sulawesi', gCo2PerKwh: 640, lat: -5.1477, lon: 119.4327 },
  { id: 'bali_nusra', label: 'Grid PLN Bali & Nusa Tenggara', gCo2PerKwh: 720, lat: -8.6705, lon: 115.2126 },
  { id: 'global_avg', label: 'Rata-rata Grid Listrik Global', gCo2PerKwh: 445, lat: 1.3521, lon: 103.8198 },
] as const;

export type CommuteTransportMode = 'car' | 'motorcycle' | 'bus' | 'train';

// kg CO2e per passenger-kilometer (conservative DEFRA / IEA / Kemenhub factors)
const TRANSPORT_EMISSION_KG_PER_KM: Record<CommuteTransportMode, number> = {
  car: 0.171,
  motorcycle: 0.082,
  bus: 0.068,
  train: 0.035,
};

export interface VirtualMeetingCarbonInput {
  participants: number;
  durationMinutes: number;
  avgCommuteKm?: number;
  gridIntensityGPerKwh?: number;
  transportMode?: CommuteTransportMode;
  audioOnly?: boolean;
}

export interface VirtualMeetingCarbonEstimate {
  participants: number;
  durationMinutes: number;
  avoidedCommuteKgCo2e: number;
  meetingEnergyWh: number;
  meetingFootprintGramsCo2e: number;
  netSavedKgCo2e: number;
  audioOnlyBandwidthSavingsPct: number;
  equivalentTreeDays: number;
}

/**
 * Estimates net CO2e savings of holding a VZ Room / VZ Cast session virtually vs physical commute,
 * incorporating device + network electricity draw at regional PLN / global grid intensity.
 */
export function estimateVirtualMeetingCarbonSavings(
  input: VirtualMeetingCarbonInput
): VirtualMeetingCarbonEstimate {
  const participants = Math.max(1, Math.min(500, Math.round(input.participants || 1)));
  const durationMinutes = Math.max(5, Math.min(600, Math.round(input.durationMinutes || 30)));
  const avgCommuteKm = Math.max(1, Math.min(300, Number(input.avgCommuteKm ?? 14)));
  const gridIntensity = Math.max(50, Math.min(1200, Number(input.gridIntensityGPerKwh ?? 785)));
  const transportMode: CommuteTransportMode = input.transportMode || 'car';
  const audioOnly = Boolean(input.audioOnly);

  // Round-trip physical commute avoided by virtual attendance
  const roundTripKm = avgCommuteKm * 2;
  const perKmFactor = TRANSPORT_EMISSION_KG_PER_KM[transportMode];
  const avoidedCommuteKgCo2e = Number((participants * roundTripKm * perKmFactor).toFixed(2));

  // Device + Edge WebRTC power draw: ~18W (audio-only Opus) vs ~38W (video HD + camera + SFU)
  const wattsPerParticipant = audioOnly ? 18 : 38;
  const durationHours = durationMinutes / 60;
  const meetingEnergyWh = Number((participants * wattsPerParticipant * durationHours).toFixed(1));
  const meetingFootprintGramsCo2e = Math.round((meetingEnergyWh / 1000) * gridIntensity);

  const netSavedKgCo2e = Number(
    Math.max(0, avoidedCommuteKgCo2e - meetingFootprintGramsCo2e / 1000).toFixed(2)
  );
  // A mature tree absorbs ~21 kg CO2/year (~0.0575 kg/day)
  const equivalentTreeDays = Math.max(1, Math.round(netSavedKgCo2e / 0.0575));
  // Audio-only Opus (~32 kbps) saves ~94% bandwidth compared to 720p video (~1.2 Mbps)
  const audioOnlyBandwidthSavingsPct = audioOnly ? 94 : 42;

  return {
    participants,
    durationMinutes,
    avoidedCommuteKgCo2e,
    meetingEnergyWh,
    meetingFootprintGramsCo2e,
    netSavedKgCo2e,
    audioOnlyBandwidthSavingsPct,
    equivalentTreeDays,
  };
}

export function classifyUsAqi(aqi: number | null | undefined): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose' | 'slate';
} {
  if (typeof aqi !== 'number' || !Number.isFinite(aqi)) {
    return { label: 'Memuat', tone: 'slate' };
  }
  if (aqi <= 50) return { label: 'Baik', tone: 'emerald' };
  if (aqi <= 100) return { label: 'Sedang', tone: 'amber' };
  if (aqi <= 150) return { label: 'Sensitif', tone: 'amber' };
  return { label: 'Tidak Sehat', tone: 'rose' };
}

export function formatCo2eKg(kg: number): string {
  if (!Number.isFinite(kg) || kg <= 0) return '0 g CO₂e';
  if (kg < 1) return `${Math.round(kg * 1000)} g CO₂e`;
  return `${kg.toFixed(2)} kg CO₂e`;
}

export function resolveGridRegionById(regionId?: string | null): RegionalGridIntensity {
  const found = INDONESIAN_GRID_REGIONS.find((r) => r.id === regionId);
  return found || INDONESIAN_GRID_REGIONS[0];
}
