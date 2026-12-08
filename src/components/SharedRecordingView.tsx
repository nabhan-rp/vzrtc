import React, { useState, useEffect, useCallback } from 'react';
import {
  Film,
  Volume2,
  Download,
  Lock,
  Clock,
  ShieldAlert,
  Copy,
  Check,
  ArrowLeft,
  HardDrive,
  ExternalLink,
  AlertTriangle,
  EyeOff,
  Code2,
  Sparkles,
} from 'lucide-react';
import type { SharedRecordingPublicDescriptor } from '../types/rtc';
import { useAuth0Vz } from '../context/Auth0Context';
import { buildRecordingFilename } from '../utils/recordingAndCastPolicy';
import { applyClientSeoMetadata, computeRtcSeoMetadata } from '../utils/seoManager';
import { buildCanonicalRecordingShareUrl, formatDurationClock } from '../utils/routing';
import { EmbedCodeGeneratorPanel } from './EmbedCodeGeneratorPanel';
import { RtcAiAssistantPanel } from './RtcAiAssistantPanel';

interface SharedRecordingViewProps {
  recordingId: string;
  onBack: () => void;
}

interface ResolveRecordingResponse {
  status?: 'allowed' | 'requires_pin' | 'not_found';
  allowed?: boolean;
  isOwner?: boolean;
  mediaGrant?: string;
  notFound?: boolean;
  isExpired?: boolean;
  error?: string;
  recording?: SharedRecordingPublicDescriptor;
}

interface ResolvedRecordingState {
  notFound: boolean;
  isExpired: boolean;
  allowed: boolean;
  requiresPin: boolean;
  errorReason?: string;
  recording: SharedRecordingPublicDescriptor | null;
}

export const SharedRecordingView: React.FC<SharedRecordingViewProps> = ({
  recordingId,
  onBack,
}) => {
  const { authFetch } = useAuth0Vz();
  const [resolved, setResolved] = useState<ResolvedRecordingState | null>(null);
  const [loading, setLoading] = useState(true);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);
  const [mediaGrant, setMediaGrant] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [embedPanelOpen, setEmbedPanelOpen] = useState(false);
  const [aiSummaryOpen, setAiSummaryOpen] = useState(false);

  const loadDescriptor = useCallback(
    async (grantToken?: string | null) => {
      setLoading(true);
      try {
        const tokenToUse = grantToken !== undefined ? grantToken : mediaGrant;
        const query = tokenToUse ? `?grant=${encodeURIComponent(tokenToUse)}` : '';
        const res = await authFetch(
          `/api/room/recordings/${encodeURIComponent(recordingId)}/resolve${query}`
        );
        const data = (await res.json().catch(() => null)) as ResolveRecordingResponse | null;

        if (!data || res.status === 404 || data.notFound || !data.recording || data.recording.isExpired) {
          setResolved({
            notFound: true,
            isExpired: Boolean(data?.isExpired || data?.recording?.isExpired),
            allowed: false,
            requiresPin: false,
            errorReason:
              data?.error ||
              'Tautan rekaman ini tidak ditemukan, bersifat pribadi, atau telah melewati batas penyimpanan 7 hari (404).',
            recording: null,
          });
          return;
        }

        if (data.mediaGrant && !tokenToUse) {
          setMediaGrant(data.mediaGrant);
        }

        setResolved({
          notFound: false,
          isExpired: Boolean(data.recording.isExpired),
          allowed: Boolean(data.allowed),
          requiresPin: data.status === 'requires_pin' || Boolean(data.recording.requiresPin && !data.allowed),
          recording: data.recording,
        });
      } catch {
        setResolved({
          notFound: true,
          isExpired: false,
          allowed: false,
          requiresPin: false,
          errorReason: 'Gagal memuat informasi rekaman sementara.',
          recording: null,
        });
      } finally {
        setLoading(false);
      }
    },
    [authFetch, recordingId, mediaGrant]
  );

  useEffect(() => {
    void loadDescriptor();
  }, [loadDescriptor]);

  // Enforce noindex, nofollow for all shared recording links
  useEffect(() => {
    const baseSeo = computeRtcSeoMetadata({
      hostname: window.location.hostname,
      pathname: window.location.pathname,
      view: 'room',
      activeVisibility: 'unlisted',
    });
    const rec = resolved?.recording;
    const title =
      rec && !resolved?.notFound
        ? `${rec.title} — Rekaman 7 Hari | VZ Room`
        : '404 Rekaman Tidak Ditemukan | VZ Room';
    applyClientSeoMetadata({
      ...baseSeo,
      title,
      description:
        'Rekaman sementara VZ Room (disimpan maksimal 7 hari, tidak diindeks mesin pencari).',
      canonicalUrl: buildCanonicalRecordingShareUrl(recordingId),
      robots: 'noindex, nofollow',
    });
  }, [resolved, recordingId]);

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pinInput.trim()) {
      setPinError('Masukkan kode PIN rekaman.');
      return;
    }
    setVerifyingPin(true);
    setPinError(null);
    try {
      const res = await authFetch(
        `/api/room/recordings/${encodeURIComponent(recordingId)}/verify`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: pinInput.trim() }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        allowed?: boolean;
        mediaGrant?: string;
        streamUrl?: string;
        downloadUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.allowed) {
        setPinError(data.error || 'Kode PIN tidak sesuai.');
        return;
      }
      if (data.mediaGrant) {
        setMediaGrant(data.mediaGrant);
        // Immediately unlock player using verified URLs so no redundant wait occurs
        setResolved((prev) =>
          prev && prev.recording
            ? {
                ...prev,
                allowed: true,
                requiresPin: false,
                recording: {
                  ...prev.recording,
                  requiresPin: false,
                  streamUrl: data.streamUrl || prev.recording.streamUrl,
                  downloadUrl: data.downloadUrl || prev.recording.downloadUrl,
                },
              }
            : prev
        );
      }
    } catch {
      setPinError('Gagal memverifikasi PIN. Coba lagi.');
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleCopyShareLink = () => {
    const shareUrl = buildCanonicalRecordingShareUrl(recordingId);
    navigator.clipboard.writeText(shareUrl).catch(() => {});
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2200);
  };

  if (loading) {
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12">
        <div className="rounded-xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-8 text-center">
          <div className="w-8 h-8 rounded-full border-2 border-blue-600 border-t-transparent animate-spin mx-auto mb-3" />
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Memeriksa ketersediaan rekaman 7 hari...
          </p>
        </div>
      </div>
    );
  }

  // 1. 404 Not Found / Expired / Private
  if (!resolved || resolved.notFound || resolved.isExpired || !resolved.recording) {
    return (
      <div
        data-testid="shared-recording-not-found"
        className="max-w-2xl mx-auto px-4 sm:px-6 py-12"
      >
        <div className="rounded-2xl border border-rose-300 dark:border-rose-500/30 bg-white dark:bg-[#11141B] p-6 sm:p-8 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="w-11 h-11 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center justify-center text-rose-600 dark:text-rose-400 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div className="space-y-2 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-rose-600 dark:text-rose-400">
                <span>HTTP 404 · FILE NOT FOUND</span>
                <span>·</span>
                <span>noindex, nofollow</span>
              </div>
              <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
                404 — Rekaman Tidak Ditemukan atau Telah Kedaluwarsa (7 Hari)
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {resolved?.errorReason ||
                  'Berkas rekaman ini tidak tersedia. Rekaman cloud sementara VZ Room otomatis dihapus permanen dari penyimpanan setelah 7 hari, atau disetel Pribadi oleh penyelenggara.'}
              </p>
              <div className="pt-4 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onBack}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 dark:bg-white hover:bg-slate-800 dark:hover:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  Kembali ke VZ Room
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const rec = resolved.recording;

  // 2. PIN Gate
  if (resolved.requiresPin && !resolved.allowed) {
    return (
      <div
        data-testid="shared-recording-pin-gate"
        className="max-w-lg mx-auto px-4 sm:px-6 py-12"
      >
        <div className="rounded-2xl border border-amber-300 dark:border-amber-500/30 bg-white dark:bg-[#11141B] p-6 sm:p-8 space-y-5 shadow-sm">
          <div className="flex items-start gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-amber-700 dark:text-amber-300">
                <span>TAUTAN REKAMAN 7 HARI</span>
                <span>·</span>
                <span>noindex, nofollow</span>
              </div>
              <h1 className="font-display text-lg font-bold text-slate-900 dark:text-white mt-1">
                {rec.title}
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Penyelenggara: {rec.ownerName} · {rec.remainingLabel}
              </p>
            </div>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            Rekaman sementara ini dilindungi dengan kode PIN. Masukkan PIN dari penyelenggara untuk memutar atau mengunduh berkas rekaman sebelum kedaluwarsa.
          </p>

          <form onSubmit={handleVerifyPin} className="space-y-3">
            <div>
              <label
                htmlFor="vz-recording-pin"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5"
              >
                Kode PIN Rekaman
              </label>
              <input
                id="vz-recording-pin"
                type="password"
                value={pinInput}
                onChange={(e) => setPinInput(e.target.value)}
                placeholder="Masukkan PIN..."
                autoFocus
                className="w-full px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-[#0B0D11] border border-slate-300 dark:border-[#2A3040] text-sm text-slate-900 dark:text-white font-mono focus:outline-none focus:border-amber-500"
              />
              {pinError && (
                <p
                  data-testid="shared-recording-pin-error"
                  className="text-xs text-rose-600 dark:text-rose-400 mt-1.5 flex items-center gap-1.5"
                >
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  {pinError}
                </p>
              )}
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={onBack}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-slate-200 dark:border-[#2A3040] hover:bg-slate-100 dark:hover:bg-[#191E2A] text-slate-700 dark:text-slate-300 text-xs font-medium transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Kembali
              </button>
              <button
                type="submit"
                disabled={verifyingPin}
                data-testid="shared-recording-pin-submit"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-bold transition-colors cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                {verifyingPin ? 'Memverifikasi...' : 'Verifikasi PIN & Buka Rekaman'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // 3. Unlocked Player & Download View
  const isVideo = rec.mimeType.startsWith('video/');
  const sizeMb = Math.max(0.01, rec.fileSizeBytes / (1024 * 1024)).toFixed(2);
  const grantQuery = mediaGrant ? `?grant=${encodeURIComponent(mediaGrant)}` : '';
  const streamUrl =
    rec.streamUrl ||
    `/api/room/recordings/${encodeURIComponent(rec.id)}/stream${grantQuery}`;
  const downloadUrl =
    rec.downloadUrl ||
    `/api/room/recordings/${encodeURIComponent(rec.id)}/download${grantQuery}`;
  const downloadFilename = buildRecordingFilename(
    rec.roomSlug || rec.title,
    rec.mimeType,
    isVideo ? 'screen_video' : 'audio_only'
  );

  return (
    <div
      data-testid="shared-recording-player"
      className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Kembali ke VZ Room
        </button>

        <div className="flex items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
          <EyeOff className="w-3.5 h-3.5 text-amber-500" />
          <span>noindex, nofollow · Tautan Otomatis 404 Setelah 7 Hari</span>
        </div>
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-[#232732] bg-white dark:bg-[#11141B] p-6 space-y-5 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-[#232732] pb-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-blue-600 dark:text-indigo-300 font-medium">
              <span className="inline-flex items-center gap-1">
                {isVideo ? <Film className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                {isVideo ? 'Rekaman Video Layar + Audio' : 'Rekaman Audio Rapat'}
              </span>
              <span className="text-slate-400">·</span>
              <span className="text-amber-700 dark:text-amber-300 inline-flex items-center gap-1 font-mono">
                <Clock className="w-3.5 h-3.5" />
                {rec.remainingLabel}
              </span>
            </div>
            <h1 className="font-display text-xl font-bold text-slate-900 dark:text-white">
              {rec.title}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ruang: <span className="font-mono text-slate-800 dark:text-slate-300">{rec.roomSlug}</span> ·
              Penyelenggara: <span className="text-slate-800 dark:text-slate-300">{rec.ownerName}</span> ·
              Durasi{' '}
              <span className="font-mono text-slate-900 dark:text-slate-200">
                {formatDurationClock(rec.durationSec)}
              </span>{' '}
              · <span className="font-mono text-slate-900 dark:text-slate-200">{sizeMb} MB</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setAiSummaryOpen((prev) => !prev)}
              data-testid="shared-recording-ai-toggle"
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                aiSummaryOpen
                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300'
                  : 'border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#161A24] hover:bg-slate-100 dark:hover:bg-[#1E2330] text-slate-700 dark:text-slate-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Ringkas Sorotan AI
            </button>
            <button
              type="button"
              onClick={() => setEmbedPanelOpen((prev) => !prev)}
              data-testid="shared-recording-embed-toggle"
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                embedPanelOpen
                  ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300'
                  : 'border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#161A24] hover:bg-slate-100 dark:hover:bg-[#1E2330] text-slate-700 dark:text-slate-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              Sematkan ke Web
            </button>
            <button
              type="button"
              onClick={handleCopyShareLink}
              data-testid="shared-recording-copy-link"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#161A24] hover:bg-slate-100 dark:hover:bg-[#1E2330] text-slate-700 dark:text-slate-200 text-xs font-medium transition-colors cursor-pointer"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                  Tautan Disalin
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Salin Tautan 7 Hari
                </>
              )}
            </button>
          </div>
        </div>

        {aiSummaryOpen && (
          <RtcAiAssistantPanel
            mode="recording"
            recordingTitle={rec.title}
            recordingDurationSec={rec.durationSec}
            recordingHostName={rec.ownerName}
          />
        )}

        {embedPanelOpen && (
          <div className="rounded-xl border border-indigo-200 dark:border-indigo-900/60 bg-slate-50/70 dark:bg-[#0D1017] p-4">
            <EmbedCodeGeneratorPanel
              targetType="recording"
              slug={rec.id}
              title={rec.title}
            />
          </div>
        )}

        {/* Media Player */}
        <div className="rounded-xl bg-slate-950 border border-slate-800 p-4">
          {isVideo ? (
            <video
              controls
              preload="metadata"
              src={streamUrl}
              data-testid="shared-recording-video-element"
              className="w-full max-h-[420px] rounded bg-black"
            />
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Pemutar Rekaman Audio (Mendukung HTTP Range)</span>
                <span className="font-mono">{rec.mimeType}</span>
              </div>
              <audio
                controls
                preload="metadata"
                src={streamUrl}
                data-testid="shared-recording-audio-element"
                className="w-full h-10"
              />
            </div>
          )}
        </div>

        {/* Download & Cloud Export */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-1">
          <a
            href={downloadUrl}
            download={downloadFilename}
            data-testid="shared-recording-download-btn"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-colors"
          >
            <Download className="w-4 h-4" />
            Unduh Rekaman ke Perangkat ({sizeMb} MB)
          </a>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <HardDrive className="w-3.5 h-3.5 text-slate-400" />
              Cadangkan ke Cloud Pribadi:
            </span>
            <a
              href="https://drive.google.com/drive/my-drive"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#161A24] hover:bg-slate-100 dark:hover:bg-[#1E2330] text-slate-700 dark:text-slate-200 text-[11px] font-medium transition-colors"
            >
              Google Drive <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://onedrive.live.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#161A24] hover:bg-slate-100 dark:hover:bg-[#1E2330] text-slate-700 dark:text-slate-200 text-[11px] font-medium transition-colors"
            >
              OneDrive <ExternalLink className="w-3 h-3" />
            </a>
            <a
              href="https://disk.yandex.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-[#2A3040] bg-slate-50 dark:bg-[#161A24] hover:bg-slate-100 dark:hover:bg-[#1E2330] text-slate-700 dark:text-slate-200 text-[11px] font-medium transition-colors"
            >
              Yandex Disk <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
