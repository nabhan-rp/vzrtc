import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Code2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Layers,
  Mic,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Square,
  Tv,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  ObsCapturePreset,
  ObsServiceScope,
  ObsStageConfig,
  ObsWebSocketStatus,
  ObsWidgetType,
} from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import type { OptInMediaController } from '../hooks/useOptInMedia';
import {
  OBS_WIDGET_CATALOG,
  buildObsBrowserSourceUrl,
  maskObsSecret,
} from '../utils/obsIntegration';
import { isProductionVzHost } from '../utils/routing';
import { ObsWebSocketV5Client } from '../utils/obsWebSocketClient';
import { EmbedCodeGeneratorPanel } from './EmbedCodeGeneratorPanel';

type ObsTabId = 'devices' | 'whip' | 'overlay' | 'websocket' | 'embed';

export interface ObsStudioHubModalProps {
  isOpen: boolean;
  onClose: () => void;
  service: ObsServiceScope;
  slug: string;
  title: string;
  media: OptInMediaController;
  whipActiveExternal?: boolean;
  whipLabelExternal?: string | null;
  onWhipStateSync?: (active: boolean, label?: string | null) => void;
}

const SAMPLE_WHIP_SDP_OFFER = [
  'v=0',
  'o=- 49281749182 2 IN IP4 127.0.0.1',
  's=OBS Studio WHIP Test Offer',
  't=0 0',
  'a=group:BUNDLE 0 1',
  'm=video 9 UDP/TLS/RTP/SAVPF 96',
  'c=IN IP4 0.0.0.0',
  'a=mid:0',
  'a=sendonly',
  'a=rtpmap:96 H264/90000',
  'm=audio 9 UDP/TLS/RTP/SAVPF 111',
  'c=IN IP4 0.0.0.0',
  'a=mid:1',
  'a=sendonly',
  'a=rtpmap:111 opus/48000/2',
  '',
].join('\r\n');

export const ObsStudioHubModal: React.FC<ObsStudioHubModalProps> = ({
  isOpen,
  onClose,
  service,
  slug,
  title,
  media,
  whipActiveExternal,
  whipLabelExternal,
  onWhipStateSync,
}) => {
  const { authFetch, isAuthenticated } = useAuth0Vz();
  const [activeTab, setActiveTab] = useState<ObsTabId>('devices');
  const [config, setConfig] = useState<ObsStageConfig | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);
  const [configError, setConfigError] = useState<string | null>(null);
  const [showStreamKey, setShowStreamKey] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [rotatingTarget, setRotatingTarget] = useState<'stream_key' | 'overlay_token' | null>(null);
  const [whipBusy, setWhipBusy] = useState(false);
  const [whipFeedback, setWhipFeedback] = useState<string | null>(null);

  const obsAuthFetch = useCallback(
    (url: string, init?: RequestInit): Promise<Response> => {
      const headers = new Headers(init?.headers);
      if (
        !isAuthenticated &&
        typeof window !== 'undefined' &&
        !isProductionVzHost(window.location.hostname)
      ) {
        headers.set('x-vz-dev-sub', 'local-obs-host');
        headers.set('x-vz-dev-name', 'Host Lokal VZ RTC');
      }
      return authFetch(url, { ...init, headers });
    },
    [authFetch, isAuthenticated]
  );

  // Browser Source state
  const availableWidgets = useMemo(
    () => OBS_WIDGET_CATALOG.filter((w) => w.services.includes(service)),
    [service]
  );
  const [selectedWidget, setSelectedWidget] = useState<ObsWidgetType>('stage');
  const [compactOverlay, setCompactOverlay] = useState(false);

  // OBS WebSocket v5 remote control state (strictly local in browser memory)
  const [obsWsUrl, setObsWsUrl] = useState('ws://127.0.0.1:4455');
  const [obsWsPassword, setObsWsPassword] = useState('');
  const [obsWsBusy, setObsWsBusy] = useState(false);
  const [obsWsError, setObsWsError] = useState<string | null>(null);
  const [obsWsStatus, setObsWsStatus] = useState<ObsWebSocketStatus>({
    connected: false,
    currentProgramScene: '',
    scenes: [],
    streaming: false,
    recording: false,
    streamTimecode: '00:00:00',
    recordTimecode: '00:00:00',
  });
  const obsClientRef = useRef<ObsWebSocketV5Client | null>(null);

  const loadConfig = useCallback(async () => {
    setLoadingConfig(true);
    setConfigError(null);
    try {
      const res = await obsAuthFetch(
        `/api/obs/config/${encodeURIComponent(service)}/${encodeURIComponent(slug)}`
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Gagal memuat konfigurasi OBS Studio.');
      }
      const data = (await res.json()) as { config: ObsStageConfig };
      setConfig(data.config);
      if (onWhipStateSync) {
        onWhipStateSync(Boolean(data.config.whipActive), data.config.whipIngestLabel || null);
      }
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Gagal memuat konfigurasi OBS Studio.');
    } finally {
      setLoadingConfig(false);
    }
  }, [obsAuthFetch, onWhipStateSync, service, slug]);

  useEffect(() => {
    if (isOpen) {
      void loadConfig();
    }
  }, [isOpen, loadConfig]);

  useEffect(() => {
    if (!availableWidgets.some((w) => w.id === selectedWidget)) {
      setSelectedWidget('stage');
    }
  }, [availableWidgets, selectedWidget]);

  useEffect(() => {
    return () => {
      obsClientRef.current?.disconnect();
      obsClientRef.current = null;
    };
  }, []);

  const copyValue = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // ignore clipboard denial in headless tests
    }
  };

  const handleRotateSecret = async (target: 'stream_key' | 'overlay_token') => {
    setRotatingTarget(target);
    setConfigError(null);
    setWhipFeedback(null);
    try {
      const res = await obsAuthFetch(
        `/api/obs/config/${encodeURIComponent(service)}/${encodeURIComponent(slug)}/rotate`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ target }),
        }
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || 'Gagal memutar ulang kredensial OBS.');
      }
      const data = (await res.json()) as { config: ObsStageConfig };
      setConfig(data.config);
      if (target === 'stream_key' && onWhipStateSync) {
        onWhipStateSync(false, null);
      }
      setWhipFeedback(
        target === 'stream_key'
          ? 'Stream Key WHIP baru berhasil diterbitkan. Kunci lama segera dicabut.'
          : 'Token Overlay OBS baru berhasil diterbitkan. Tautan Browser Source lama tidak berlaku.'
      );
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Gagal memutar ulang kredensial OBS.');
    } finally {
      setRotatingTarget(null);
    }
  };

  const isWhipLive = Boolean(whipActiveExternal ?? config?.whipActive);
  const activeWhipLabel = whipLabelExternal || config?.whipIngestLabel || 'OBS Studio WHIP Feed';

  const handleToggleSimulatedWhip = async () => {
    if (!config) return;
    setWhipBusy(true);
    setWhipFeedback(null);
    setConfigError(null);
    try {
      if (isWhipLive) {
        const targetPath = config.whipSessionId
          ? `/api/obs/whip/${encodeURIComponent(service)}/${encodeURIComponent(slug)}/${encodeURIComponent(config.whipSessionId)}`
          : `/api/obs/whip/${encodeURIComponent(service)}/${encodeURIComponent(slug)}`;
        const res = await fetch(targetPath, {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${config.streamKey}` },
        });
        if (!res.ok) {
          throw new Error('Gagal menghentikan sesi WHIP aktif.');
        }
        setConfig((prev) =>
          prev
            ? { ...prev, whipActive: false, whipSessionId: null, whipIngestLabel: '' }
            : prev
        );
        onWhipStateSync?.(false, null);
        setWhipFeedback('Sesi ingest WHIP berhasil dihentikan.');
      } else {
        const res = await fetch(
          `/api/obs/whip/${encodeURIComponent(service)}/${encodeURIComponent(slug)}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${config.streamKey}`,
              'Content-Type': 'application/sdp',
              'X-OBS-Ingest-Label': `OBS Studio 30+ (${service === 'room' ? 'VZ Room' : 'VZ Cast Live'})`,
            },
            body: SAMPLE_WHIP_SDP_OFFER,
          }
        );
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(text || `Handshake WHIP ditolak (${res.status}).`);
        }
        const locationHeader = res.headers.get('Location') || '';
        const sessionId = locationHeader.split('/').pop() || `whip-${Date.now()}`;
        const label = `OBS Studio 30+ (${service === 'room' ? 'VZ Room' : 'VZ Cast Live'})`;
        setConfig((prev) =>
          prev
            ? { ...prev, whipActive: true, whipSessionId: sessionId, whipIngestLabel: label }
            : prev
        );
        onWhipStateSync?.(true, label);
        setWhipFeedback('Handshake RFC 9725 WHIP sukses (201 Created). Siaran studio aktif di panggung!');
      }
    } catch (err) {
      setConfigError(err instanceof Error ? err.message : 'Gagal menjalankan pengujian WHIP.');
    } finally {
      setWhipBusy(false);
    }
  };

  const handleConnectObsWs = async () => {
    setObsWsBusy(true);
    setObsWsError(null);
    try {
      if (!obsClientRef.current) {
        obsClientRef.current = new ObsWebSocketV5Client({
          onStatusChange: (next) => setObsWsStatus(next),
          onError: (msg) => setObsWsError(msg),
        });
      }
      await obsClientRef.current.connect(obsWsUrl, obsWsPassword);
    } catch (err) {
      setObsWsError(err instanceof Error ? err.message : 'Gagal terhubung ke OBS WebSocket v5.');
    } finally {
      setObsWsBusy(false);
    }
  };

  const handleDisconnectObsWs = () => {
    obsClientRef.current?.disconnect();
    setObsWsError(null);
  };

  const handleSwitchObsScene = async (sceneName: string) => {
    try {
      await obsClientRef.current?.switchScene(sceneName);
    } catch (err) {
      setObsWsError(err instanceof Error ? err.message : 'Gagal mengganti scene OBS.');
    }
  };

  const handleToggleObsStream = async () => {
    try {
      await obsClientRef.current?.toggleStream();
    } catch (err) {
      setObsWsError(err instanceof Error ? err.message : 'Gagal mengubah status siaran OBS.');
    }
  };

  const handleToggleObsRecord = async () => {
    try {
      await obsClientRef.current?.toggleRecord();
    } catch (err) {
      setObsWsError(err instanceof Error ? err.message : 'Gagal mengubah status rekaman OBS.');
    }
  };

  const selectedWidgetMeta =
    availableWidgets.find((w) => w.id === selectedWidget) || availableWidgets[0];

  const overlayUrl = useMemo(() => {
    if (!config?.overlayToken || typeof window === 'undefined') return '';
    return buildObsBrowserSourceUrl({
      origin: window.location.origin,
      hostname: window.location.hostname,
      service,
      slug,
      widget: selectedWidget,
      overlayToken: config.overlayToken,
      compact: compactOverlay,
    });
  }, [compactOverlay, config?.overlayToken, selectedWidget, service, slug]);

  if (!isOpen) return null;

  const tabs: Array<{ id: ObsTabId; label: string; icon: React.ReactNode }> = [
    { id: 'devices', label: 'Virtual Cam & Audio', icon: <Camera className="w-4 h-4" /> },
    { id: 'whip', label: 'WHIP Stream Ingest', icon: <Radio className="w-4 h-4" /> },
    { id: 'overlay', label: 'Browser Source', icon: <Layers className="w-4 h-4" /> },
    { id: 'websocket', label: 'Remote OBS WS', icon: <Sliders className="w-4 h-4" /> },
    { id: 'embed', label: 'Sematkan ke Web', icon: <Code2 className="w-4 h-4" /> },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Pusat Integrasi OBS Studio"
      data-testid="obs-studio-modal"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <Tv className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h2 className="text-base font-bold tracking-tight truncate">
                Studio OBS — {service === 'room' ? 'VZ Room' : 'VZ Cast Live'}
              </h2>
              {isWhipLive && (
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-rose-600 dark:text-rose-400">
                  <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" />
                  WHIP LIVE
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {title} · <span className="font-mono">{slug}</span> · Akses khusus Host &amp; Collaborator
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            aria-label="Tutup panel Studio OBS"
            data-testid="obs-modal-close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div
          className="flex items-center gap-1 px-4 pt-3 border-b border-slate-200 dark:border-slate-800 overflow-x-auto bg-white dark:bg-slate-950"
          role="tablist"
        >
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`obs-tab-${tab.id}`}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold border-b-2 whitespace-nowrap transition-colors ${
                  active
                    ? 'border-emerald-600 dark:border-emerald-400 text-emerald-700 dark:text-emerald-300'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.icon}
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          {configError && (
            <div className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
              {configError}
            </div>
          )}

          {/* TAB 1: VIRTUAL CAM & STUDIO AUDIO */}
          {activeTab === 'devices' && (
            <div className="space-y-5" data-testid="obs-panel-devices">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold">OBS Virtual Camera &amp; Mode Audio Studio</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Pilih perangkat OBS Virtual Camera atau mixer audio virtual (VB-Audio, BlackHole, VoiceMeeter) tanpa izin otomatis.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void media.scanMediaDevices()}
                  data-testid="obs-scan-devices-btn"
                  className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{media.devicesScanned ? 'Pindai Ulang Perangkat' : 'Pindai Perangkat'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Video Input */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="obs-video-select"
                      className="text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Camera className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      Sumber Kamera / Virtual Cam
                    </label>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {media.camOn ? 'Aktif' : 'Siaga'}
                    </span>
                  </div>
                  <select
                    id="obs-video-select"
                    value={media.selectedVideoDeviceId}
                    onChange={(e) => void media.selectVideoDevice(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">Kamera Bawaan Sistem</option>
                    {media.videoInputs.map((dev) => (
                      <option key={dev.deviceId} value={dev.deviceId}>
                        {dev.isObsVirtual && dev.vendorTag ? `[${dev.vendorTag}] ` : ''}
                        {dev.label}
                      </option>
                    ))}
                  </select>

                  <div className="space-y-1.5">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Preset Resolusi &amp; Laju Bingkai
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      {(['720p30', '1080p60'] as ObsCapturePreset[]).map((preset) => {
                        const selected = media.capturePreset === preset;
                        return (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => void media.setCapturePreset(preset)}
                            data-testid={`obs-preset-${preset}`}
                            className={`px-3 py-2 rounded-lg text-xs font-mono font-semibold border transition-colors ${
                              selected
                                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                                : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                            }`}
                          >
                            {preset === '720p30' ? '720p · 30 fps' : '1080p · 60 fps'}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {service === 'room' && (
                    <button
                      type="button"
                      onClick={() => void media.toggleCamera()}
                      className="w-full px-3 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 transition-opacity"
                    >
                      {media.camOn ? 'Matikan Kamera Aktif' : 'Aktifkan Kamera Pilihan'}
                    </button>
                  )}
                </div>

                {/* Audio Input & Studio Audio Mode */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="obs-audio-select"
                      className="text-xs font-semibold flex items-center gap-1.5"
                    >
                      <Mic className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      Sumber Mikrofon / Virtual Bus
                    </label>
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {media.micOn ? 'Aktif' : 'Siaga'}
                    </span>
                  </div>
                  <select
                    id="obs-audio-select"
                    value={media.selectedAudioDeviceId}
                    onChange={(e) => void media.selectAudioDevice(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  >
                    <option value="">Mikrofon Bawaan Sistem</option>
                    {media.audioInputs.map((dev) => (
                      <option key={dev.deviceId} value={dev.deviceId}>
                        {dev.isObsVirtual && dev.vendorTag ? `[${dev.vendorTag}] ` : ''}
                        {dev.label}
                      </option>
                    ))}
                  </select>

                  <label className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-3 cursor-pointer">
                    <div className="space-y-0.5">
                      <div className="text-xs font-semibold">Mode Audio Studio (Tanpa Kompresi)</div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                        Mematikan Echo Cancellation, Noise Suppression, dan Auto Gain browser (48 kHz Stereo) agar musik latar &amp; efek OBS terdengar jernih.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={media.studioAudioMode}
                      onChange={(e) => void media.setStudioAudioMode(e.target.checked)}
                      data-testid="obs-studio-audio-toggle"
                      className="mt-1 h-4 w-4 rounded accent-emerald-600 shrink-0"
                    />
                  </label>

                  <button
                    type="button"
                    onClick={() => void media.toggleMicrophone()}
                    className="w-full px-3 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 hover:opacity-90 transition-opacity"
                  >
                    {media.micOn ? 'Bisukan Mikrofon Aktif' : 'Aktifkan Input Audio Pilihan'}
                  </button>
                </div>
              </div>

              {(media.activeVideoLabel || media.activeAudioLabel) && (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 px-4 py-3 text-xs flex flex-wrap gap-x-6 gap-y-1">
                  {media.activeVideoLabel && (
                    <span>
                      Video aktif: <strong className="font-mono">{media.activeVideoLabel}</strong>
                    </span>
                  )}
                  {media.activeAudioLabel && (
                    <span>
                      Audio aktif: <strong className="font-mono">{media.activeAudioLabel}</strong>
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: WHIP STREAM INGEST */}
          {activeTab === 'whip' && (
            <div className="space-y-5" data-testid="obs-panel-whip">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold">WHIP Ingest Native (OBS Studio 30+)</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Kirim video &amp; audio latensi sub-detik langsung dari OBS Studio menggunakan protokol RFC 9725 WHIP.
                  </p>
                </div>
                <span
                  className={`text-xs font-mono font-semibold ${
                    isWhipLive
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {isWhipLive ? `Status: LIVE (${activeWhipLabel})` : 'Status: Siaga'}
                </span>
              </div>

              {loadingConfig && !config ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  Memuat kredensial WHIP...
                </div>
              ) : config ? (
                <>
                  <div className="space-y-3 rounded-xl border border-slate-200 dark:border-slate-800 p-4 bg-slate-50/50 dark:bg-slate-900/40">
                    {/* Server URL */}
                    <div className="space-y-1">
                      <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        Server URL (WHIP Endpoint)
                      </label>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={config.whipEndpointUrl}
                          data-testid="obs-whip-url-input"
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono select-all"
                        />
                        <button
                          type="button"
                          onClick={() => void copyValue('whip-url', config.whipEndpointUrl)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {copiedId === 'whip-url' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === 'whip-url' ? 'Tersalin' : 'Salin'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Bearer Token / Stream Key */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between">
                        <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Bearer Token (Stream Key Rahasia)
                        </label>
                        <button
                          type="button"
                          disabled={rotatingTarget === 'stream_key'}
                          onClick={() => void handleRotateSecret('stream_key')}
                          data-testid="obs-rotate-streamkey-btn"
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline disabled:opacity-50"
                        >
                          <KeyRound className="w-3 h-3" />
                          <span>
                            {rotatingTarget === 'stream_key'
                              ? 'Memutar Kunci...'
                              : 'Putar Ulang Stream Key'}
                          </span>
                        </button>
                      </div>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={showStreamKey ? config.streamKey : maskObsSecret(config.streamKey)}
                          data-testid="obs-whip-key-input"
                          className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                        />
                        <button
                          type="button"
                          onClick={() => setShowStreamKey((v) => !v)}
                          className="p-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                          aria-label={showStreamKey ? 'Sembunyikan Stream Key' : 'Tampilkan Stream Key'}
                        >
                          {showStreamKey ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyValue('stream-key', config.streamKey)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {copiedId === 'stream-key' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedId === 'stream-key' ? 'Tersalin' : 'Salin'}</span>
                        </button>
                      </div>
                    </div>

                    {/* Interactive WHIP Test / Stop */}
                    <div className="pt-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 dark:border-slate-800">
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Uji jalur sinyal WHIP langsung dari browser untuk memverifikasi kartu siaran OBS di panggung.
                      </p>
                      <button
                        type="button"
                        disabled={whipBusy}
                        onClick={() => void handleToggleSimulatedWhip()}
                        data-testid="obs-whip-simulate-btn"
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition-colors disabled:opacity-60 ${
                          isWhipLive
                            ? 'bg-rose-600 hover:bg-rose-700 text-white'
                            : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        }`}
                      >
                        {isWhipLive ? <Square className="w-3.5 h-3.5" /> : <Radio className="w-3.5 h-3.5" />}
                        <span>
                          {whipBusy
                            ? 'Memproses...'
                            : isWhipLive
                            ? 'Hentikan Stream WHIP'
                            : 'Uji Simulasi Stream WHIP'}
                        </span>
                      </button>
                    </div>
                  </div>

                  {whipFeedback && (
                    <div
                      className="rounded-xl border border-emerald-300 dark:border-emerald-700/60 bg-emerald-50 dark:bg-emerald-950/40 px-4 py-3 text-xs text-emerald-800 dark:text-emerald-200"
                      data-testid="obs-whip-feedback"
                    >
                      {whipFeedback}
                    </div>
                  )}

                  {/* Quick Setup Steps */}
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                    <h4 className="text-xs font-bold">Langkah Konfigurasi di OBS Studio 30+</h4>
                    <ol className="list-decimal list-inside space-y-1 text-xs text-slate-600 dark:text-slate-300">
                      <li>
                        Buka <strong>Settings (Pengaturan) → Stream (Siaran)</strong> di aplikasi OBS Studio.
                      </li>
                      <li>
                        Pada kolom <strong>Service</strong>, pilih <strong>WHIP</strong>.
                      </li>
                      <li>
                        Tempel <strong>Server URL</strong> dan <strong>Bearer Token</strong> di atas, klik <strong>Apply</strong>, lalu tekan <strong>Start Streaming</strong>.
                      </li>
                    </ol>
                  </div>
                </>
              ) : null}
            </div>
          )}

          {/* TAB 3: TRANSPARENT BROWSER SOURCE OVERLAYS */}
          {activeTab === 'overlay' && (
            <div className="space-y-5" data-testid="obs-panel-overlay">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold">Widget OBS Browser Source (Latar Transparan)</h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Tambahkan sumber <strong>Browser</strong> di OBS Studio lalu tempel tautan di bawah untuk overlay real-time tanpa latar belakang.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={rotatingTarget === 'overlay_token'}
                  onClick={() => void handleRotateSecret('overlay_token')}
                  data-testid="obs-rotate-overlay-btn"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-amber-300 dark:border-amber-700/60 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 disabled:opacity-50"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Putar Ulang Token Overlay</span>
                </button>
              </div>

              {/* Widget Selector Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {availableWidgets.map((w) => {
                  const selected = selectedWidget === w.id;
                  return (
                    <button
                      key={w.id}
                      type="button"
                      onClick={() => setSelectedWidget(w.id)}
                      data-testid={`obs-widget-card-${w.id}`}
                      className={`text-left rounded-xl border p-3.5 transition-colors ${
                        selected
                          ? 'border-emerald-600 dark:border-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/40'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold">{w.shortTitle}</span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {w.recommendedWidth}×{w.recommendedHeight}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                        {w.description}
                      </p>
                    </button>
                  );
                })}
              </div>

              {/* Generated URL Box */}
              {selectedWidgetMeta && config && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-bold">{selectedWidgetMeta.title}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        Dimensi OBS disarankan: {selectedWidgetMeta.recommendedWidth} ×{' '}
                        {selectedWidgetMeta.recommendedHeight} px
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={compactOverlay}
                        onChange={(e) => setCompactOverlay(e.target.checked)}
                        className="h-3.5 w-3.5 rounded accent-emerald-600"
                      />
                      <span>Mode Ringkas</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={overlayUrl}
                      data-testid="obs-overlay-url-input"
                      className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono select-all"
                    />
                    <button
                      type="button"
                      onClick={() => void copyValue('overlay-url', overlayUrl)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      {copiedId === 'overlay-url' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      <span>{copiedId === 'overlay-url' ? 'Tersalin' : 'Salin URL'}</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>
                        Mode baca-saja (read-only): hanya pesan publik Semua Orang yang tampil di OBS.
                      </span>
                    </div>
                    <a
                      href={overlayUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      data-testid="obs-overlay-preview-link"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline"
                    >
                      <span>Buka Pratinjau Overlay</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 4: OBS WEBSOCKET V5 REMOTE CONTROL */}
          {activeTab === 'websocket' && (
            <div className="space-y-5" data-testid="obs-panel-websocket">
              <div>
                <h3 className="text-sm font-bold">Remote Control OBS WebSocket v5</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Ganti Scene, mulai/hentikan siaran, dan atur rekaman OBS lokal langsung dari panggung VZ RTC.
                </p>
              </div>

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/50 dark:bg-slate-900/40">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label
                      htmlFor="obs-ws-url"
                      className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                    >
                      Alamat Server OBS WebSocket
                    </label>
                    <input
                      id="obs-ws-url"
                      type="text"
                      value={obsWsUrl}
                      onChange={(e) => setObsWsUrl(e.target.value)}
                      placeholder="ws://127.0.0.1:4455"
                      disabled={obsWsStatus.connected}
                      data-testid="obs-ws-url-input"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono disabled:opacity-60"
                    />
                  </div>
                  <div className="space-y-1">
                    <label
                      htmlFor="obs-ws-pass"
                      className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
                    >
                      Kata Sandi WebSocket (Opsional)
                    </label>
                    <input
                      id="obs-ws-pass"
                      type="password"
                      value={obsWsPassword}
                      onChange={(e) => setObsWsPassword(e.target.value)}
                      placeholder="Kosongkan jika tanpa sandi"
                      disabled={obsWsStatus.connected}
                      data-testid="obs-ws-password-input"
                      className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono disabled:opacity-60"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>
                      Kata sandi hanya di-hash SHA-256 di memori browser lokal dan tidak pernah dikirim ke server.
                    </span>
                  </div>
                  {obsWsStatus.connected ? (
                    <button
                      type="button"
                      onClick={handleDisconnectObsWs}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold border border-rose-300 dark:border-rose-700 text-rose-700 dark:text-rose-300 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <WifiOff className="w-3.5 h-3.5" />
                      <span>Putuskan Koneksi</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={obsWsBusy}
                      onClick={() => void handleConnectObsWs()}
                      data-testid="obs-ws-connect-btn"
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-60"
                    >
                      <Wifi className="w-3.5 h-3.5" />
                      <span>{obsWsBusy ? 'Menghubungkan...' : 'Hubungkan ke OBS Lokal'}</span>
                    </button>
                  )}
                </div>
              </div>

              {obsWsError && (
                <div className="rounded-xl border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
                  {obsWsError}
                </div>
              )}

              {obsWsStatus.connected ? (
                <div className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => void handleToggleObsStream()}
                      className={`flex items-center justify-between px-4 py-3 rounded-xl border text-xs font-semibold transition-colors ${
                        obsWsStatus.streaming
                          ? 'border-rose-500 bg-rose-600 text-white'
                          : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500'
                      }`}
                    >
                      <span>{obsWsStatus.streaming ? 'Hentikan Siaran OBS' : 'Mulai Siaran OBS'}</span>
                      <span className="font-mono tabular-nums">{obsWsStatus.streamTimecode}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleObsRecord()}
                      className={`flex items-center justify-between px-4 py-3 rounded-xl border text-xs font-semibold transition-colors ${
                        obsWsStatus.recording
                          ? 'border-amber-500 bg-amber-600 text-white'
                          : 'border-slate-200 dark:border-slate-800 hover:border-emerald-500'
                      }`}
                    >
                      <span>{obsWsStatus.recording ? 'Hentikan Rekaman OBS' : 'Mulai Rekaman OBS'}</span>
                      <span className="font-mono tabular-nums">{obsWsStatus.recordTimecode}</span>
                    </button>
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold">Daftar Scene OBS</span>
                      {obsWsStatus.obsVersion && (
                        <span className="font-mono text-[11px] text-slate-500">
                          OBS v{obsWsStatus.obsVersion}
                        </span>
                      )}
                    </div>
                    {obsWsStatus.scenes.length === 0 ? (
                      <p className="text-xs text-slate-500">Tidak ada scene ditemukan di OBS Studio.</p>
                    ) : (
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {obsWsStatus.scenes.map((scene) => {
                          const active = scene.sceneName === obsWsStatus.currentProgramScene;
                          return (
                            <button
                              key={scene.sceneName}
                              type="button"
                              onClick={() => void handleSwitchObsScene(scene.sceneName)}
                              className={`px-3 py-2.5 rounded-lg border text-xs font-semibold text-left truncate transition-colors ${
                                active
                                  ? 'border-emerald-600 bg-emerald-600 text-white'
                                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-400 dark:hover:border-slate-600'
                              }`}
                            >
                              {scene.sceneName}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
                  <div className="font-bold text-slate-900 dark:text-slate-100">
                    Cara Mengaktifkan OBS WebSocket v5
                  </div>
                  <p>
                    Di OBS Studio 28+, buka <strong>Tools → WebSocket Server Settings</strong>, centang{' '}
                    <strong>Enable WebSocket Server</strong> (port bawaan <span className="font-mono">4455</span>), lalu masukkan alamat &amp; kata sandi di atas.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB 5: Universal Web Embed (<iframe>) */}
          {activeTab === 'embed' && (
            <EmbedCodeGeneratorPanel
              targetType={service === 'room' ? 'room' : 'cast_live'}
              slug={slug}
              title={title}
            />
          )}
        </div>
      </div>
    </div>
  );
};
