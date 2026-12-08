import { useCallback, useEffect, useState } from 'react';
import { Leaf, Radio, RefreshCw, Wind, Zap } from 'lucide-react';
import { usePwaInstall } from '../context/PwaInstallContext';
import {
  INDONESIAN_GRID_REGIONS,
  formatCo2eKg,
  type CommuteTransportMode,
  type RegionalGridIntensity,
  type VirtualMeetingCarbonEstimate,
} from '../utils/pwaEcoTelemetry';

interface EcoTelemetryResponse {
  region: RegionalGridIntensity;
  virtualMeetingSavings: VirtualMeetingCarbonEstimate;
  environment: {
    source: string;
    temperatureC: number | null;
    humidityPct: number | null;
    windKmh: number | null;
    co2Ppm: number | null;
    usAqi: number | null;
    aqiStatus?: {
      label: string;
      tone: 'good' | 'moderate' | 'poor';
    };
  };
  cached?: boolean;
}

interface PwaEcoTelemetryBarProps {
  participants: number;
  durationMinutes?: number;
  defaultAudioOnly?: boolean;
  serviceLabel?: string;
}

export function PwaEcoTelemetryBar({
  participants,
  durationMinutes = 45,
  defaultAudioOnly = false,
  serviceLabel = 'VZ Room',
}: PwaEcoTelemetryBarProps) {
  const { isPwaActive } = usePwaInstall();
  const [regionId, setRegionId] = useState<string>('jamali');
  const [commuteMode, setCommuteMode] = useState<CommuteTransportMode>('car');
  const [audioOnly, setAudioOnly] = useState<boolean>(defaultAudioOnly);
  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<EcoTelemetryResponse | null>(null);

  const safeParticipants = Math.max(1, participants);

  const fetchTelemetry = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        region: regionId,
        participants: String(safeParticipants),
        durationMinutes: String(durationMinutes),
        avgCommuteKm: '14',
        transport: commuteMode,
        audioOnly: audioOnly ? '1' : '0',
      });
      const res = await fetch(`/api/rtc/eco-telemetry?${qs.toString()}`);
      if (!res.ok) return;
      const json = (await res.json()) as EcoTelemetryResponse;
      setData(json);
    } catch {
      // Non-blocking telemetry
    } finally {
      setLoading(false);
    }
  }, [regionId, safeParticipants, durationMinutes, commuteMode, audioOnly]);

  useEffect(() => {
    if (!isPwaActive) return;
    void fetchTelemetry();
  }, [isPwaActive, fetchTelemetry]);

  // Strict PWA-exclusive gate: zero DOM footprint in regular web browser
  if (!isPwaActive) return null;

  const savings = data?.virtualMeetingSavings;
  const env = data?.environment;
  const estimatedBitrateKbps = audioOnly ? 32 : 720;

  return (
    <section
      data-testid="pwa-eco-telemetry-bar"
      aria-label="Telemetri Hijau VZ Green dan Diagnostik WebRTC Eksklusif PWA"
      className="rounded-xl border border-emerald-500/30 bg-white dark:bg-[#11141B] p-4 space-y-3"
    >
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 border-b border-slate-200 dark:border-[#232732] pb-3">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <Leaf className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="font-semibold text-slate-900 dark:text-white">
            Telemetri Hijau VZ Green &amp; Diagnostik WebRTC
          </span>
          <span className="text-slate-400" aria-hidden="true">·</span>
          <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
            Eksklusif Mode PWA · {serviceLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Wilayah Grid Listrik PLN"
            data-testid="pwa-eco-region-select"
            value={regionId}
            onChange={(e) => setRegionId(e.target.value)}
            className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#0D1017] text-[11px] text-slate-800 dark:text-slate-200"
          >
            {INDONESIAN_GRID_REGIONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label} ({r.gCo2PerKwh} gCO₂/kWh)
              </option>
            ))}
          </select>

          <select
            aria-label="Moda perjalanan yang dihindari"
            data-testid="pwa-eco-transport-select"
            value={commuteMode}
            onChange={(e) => setCommuteMode(e.target.value as CommuteTransportMode)}
            className="px-2 py-1 rounded-md border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#0D1017] text-[11px] text-slate-800 dark:text-slate-200"
          >
            <option value="car">Bandingkan Mobil (14 km PP)</option>
            <option value="motorcycle">Bandingkan Motor (14 km PP)</option>
            <option value="bus">Bandingkan Bus (14 km PP)</option>
            <option value="train">Bandingkan Kereta (14 km PP)</option>
          </select>

          <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={audioOnly}
              onChange={(e) => setAudioOnly(e.target.checked)}
              className="rounded border-slate-300 text-emerald-600"
            />
            <span>Mode Audio Hemat</span>
          </label>

          <button
            type="button"
            disabled={loading}
            onClick={() => void fetchTelemetry()}
            aria-label="Perbarui telemetri hijau"
            className="p-1.5 rounded-md border border-slate-200 dark:border-[#2A3040] text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 4 Crisp Tabular Instrument Cells */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] px-3 py-2.5 space-y-1">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
            Emisi Perjalanan Dihemat ({safeParticipants} peserta)
          </div>
          <div
            data-testid="pwa-eco-saved-co2"
            className="font-mono tabular-nums text-base font-bold text-emerald-600 dark:text-emerald-400"
          >
            {savings ? formatCo2eKg(savings.netSavedKgCo2e) : '—'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {savings ? `≈ ${savings.equivalentTreeDays} hari serapan pohon` : 'Menghitung...'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <Zap className="w-3 h-3 text-amber-500" />
            <span>Jejak Energi Rapat ({durationMinutes} mnt)</span>
          </div>
          <div className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
            {savings ? `${savings.meetingFootprintGramsCo2e.toFixed(0)} g CO₂e` : '—'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {savings && data
              ? `${savings.meetingEnergyWh} Wh · ${data.region.gCo2PerKwh} gCO₂/kWh`
              : 'Grid PLN'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <Wind className="w-3 h-3 text-sky-500" />
            <span>Kualitas Udara (Open-Meteo)</span>
          </div>
          <div className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
            {env && env.usAqi !== null
              ? `AQI ${Math.round(env.usAqi)} · ${env.aqiStatus?.label || 'Terpantau'}`
              : 'Siaga'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {env && env.temperatureC !== null
              ? `${env.temperatureC.toFixed(1)} °C${env.co2Ppm !== null ? ` · ${Math.round(env.co2Ppm)} ppm CO₂` : ''}`
              : 'Memuat sensor wilayah...'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-[#232732] bg-slate-50/70 dark:bg-[#0D1017] px-3 py-2.5 space-y-1">
          <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <Radio className="w-3 h-3 text-blue-500" />
            <span>Diagnostik Codec WebRTC</span>
          </div>
          <div className="font-mono tabular-nums text-base font-bold text-slate-900 dark:text-white">
            {audioOnly ? 'Opus 48kHz (Audio)' : 'Opus / VP9 Simulcast'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {savings
              ? `${estimatedBitrateKbps} kbps · Hemat pita ${savings.audioOnlyBandwidthSavingsPct}%`
              : 'Adaptif Simulcast'}
          </div>
        </div>
      </div>
    </section>
  );
}
