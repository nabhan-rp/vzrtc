import { useCallback, useEffect, useRef, useState } from 'react';
import type { ObsCapturePreset } from '../types/rtc';
import { rtcMemoryCollector, detachMediaElement } from '../utils/memoryManager';
import { buildStudioMediaConstraints, isLikelyObsVirtualDevice } from '../utils/obsIntegration';

export type MediaDeviceStatus = 'idle' | 'requesting' | 'active' | 'muted' | 'denied' | 'unavailable';

export interface MediaDeviceChoice {
  deviceId: string;
  label: string;
  kind: 'videoinput' | 'audioinput';
  isObsVirtual: boolean;
  vendorTag: string | null;
}

export interface OptInMediaController {
  micStatus: MediaDeviceStatus;
  camStatus: MediaDeviceStatus;
  micOn: boolean;
  camOn: boolean;
  hasLiveVideoTrack: boolean;
  notice: string | null;
  streamRef: React.MutableRefObject<MediaStream | null>;
  videoInputs: MediaDeviceChoice[];
  audioInputs: MediaDeviceChoice[];
  selectedVideoDeviceId: string;
  selectedAudioDeviceId: string;
  capturePreset: ObsCapturePreset;
  studioAudioMode: boolean;
  devicesScanned: boolean;
  activeVideoLabel: string | null;
  activeAudioLabel: string | null;
  scanMediaDevices: () => Promise<void>;
  selectVideoDevice: (deviceId: string) => Promise<void>;
  selectAudioDevice: (deviceId: string) => Promise<void>;
  setCapturePreset: (preset: ObsCapturePreset) => Promise<void>;
  setStudioAudioMode: (enabled: boolean) => Promise<void>;
  enableMicrophone: () => Promise<boolean>;
  toggleMicrophone: () => Promise<void>;
  enableCamera: () => Promise<boolean>;
  toggleCamera: () => Promise<void>;
  stopAllDevices: () => void;
  attachVideoElement: (el: HTMLVideoElement | null) => void;
}

function classifyDevice(info: MediaDeviceInfo, index: number): MediaDeviceChoice {
  const fallbackLabel =
    info.kind === 'videoinput' ? `Kamera ${index + 1}` : `Input Audio ${index + 1}`;
  const label = info.label?.trim() || fallbackLabel;
  const detection = isLikelyObsVirtualDevice(label);
  return {
    deviceId: info.deviceId,
    label,
    kind: info.kind === 'videoinput' ? 'videoinput' : 'audioinput',
    isObsVirtual: detection.isVirtual,
    vendorTag: detection.vendorTag ?? null,
  };
}

/**
 * Strict Opt-In Camera & Microphone Hook with OBS Virtual Camera & Uncompressed Studio Audio support.
 * NEVER invokes navigator.mediaDevices.getUserMedia() on mount or route transitions.
 * Permissions are requested ONLY when the user explicitly clicks Enable Microphone / Enable Camera.
 */
export function useOptInMedia(): OptInMediaController {
  const [micStatus, setMicStatus] = useState<MediaDeviceStatus>('idle');
  const [camStatus, setCamStatus] = useState<MediaDeviceStatus>('idle');
  const [notice, setNotice] = useState<string | null>(null);

  const [videoInputs, setVideoInputs] = useState<MediaDeviceChoice[]>([]);
  const [audioInputs, setAudioInputs] = useState<MediaDeviceChoice[]>([]);
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>('');
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState<string>('');
  const [capturePreset, setCapturePresetState] = useState<ObsCapturePreset>('720p30');
  const [studioAudioMode, setStudioAudioModeState] = useState<boolean>(false);
  const [devicesScanned, setDevicesScanned] = useState<boolean>(false);
  const [activeVideoLabel, setActiveVideoLabel] = useState<string | null>(null);
  const [activeAudioLabel, setActiveAudioLabel] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);

  const syncVideoElement = useCallback(() => {
    const el = videoElRef.current;
    if (!el) return;
    const stream = streamRef.current;
    if (stream && stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)) {
      el.srcObject = stream;
    } else {
      detachMediaElement(el);
    }
  }, []);

  const attachVideoElement = useCallback(
    (el: HTMLVideoElement | null) => {
      videoElRef.current = el;
      syncVideoElement();
    },
    [syncVideoElement]
  );

  const scanMediaDevices = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
      setDevicesScanned(true);
      return;
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const videos = devices
        .filter((d) => d.kind === 'videoinput')
        .map((d, idx) => classifyDevice(d, idx));
      const audios = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => classifyDevice(d, idx));
      setVideoInputs(videos);
      setAudioInputs(audios);
      setDevicesScanned(true);
    } catch {
      setDevicesScanned(true);
    }
  }, []);

  const stopAllDevices = useCallback(() => {
    rtcMemoryCollector.releaseMediaStream(streamRef.current);
    streamRef.current = null;
    detachMediaElement(videoElRef.current);
    setMicStatus('idle');
    setCamStatus('idle');
    setActiveVideoLabel(null);
    setActiveAudioLabel(null);
    setNotice(null);
  }, []);

  useEffect(() => {
    return () => {
      rtcMemoryCollector.releaseMediaStream(streamRef.current);
      streamRef.current = null;
      detachMediaElement(videoElRef.current);
    };
  }, []);

  const acquireAudioTrack = useCallback(
    async (opts: { deviceId?: string; studioAudio?: boolean; forceReplace?: boolean }): Promise<boolean> => {
      const existing = streamRef.current?.getAudioTracks().find((t) => t.readyState === 'live');
      if (existing && !opts.forceReplace) {
        existing.enabled = true;
        setMicStatus('active');
        setActiveAudioLabel(existing.label || null);
        setNotice(null);
        return true;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setMicStatus('unavailable');
        setNotice('Mikrofon fisik tidak terdeteksi di browser ini.');
        return false;
      }

      setMicStatus('requesting');
      setNotice(null);
      try {
        const audioTrackConstraints = buildStudioMediaConstraints({
          kind: 'audio',
          deviceId: opts.deviceId !== undefined ? opts.deviceId : selectedAudioDeviceId,
          studioAudioMode: opts.studioAudio !== undefined ? opts.studioAudio : studioAudioMode,
        });
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: audioTrackConstraints,
          video: false,
        });
        const track = audioStream.getAudioTracks()[0];
        if (!track) {
          setMicStatus('unavailable');
          return false;
        }
        if (streamRef.current) {
          for (const oldTrack of streamRef.current.getAudioTracks()) {
            streamRef.current.removeTrack(oldTrack);
            try {
              oldTrack.stop();
            } catch {
              // ignore
            }
          }
          streamRef.current.addTrack(track);
          rtcMemoryCollector.registerMediaStream(streamRef.current);
        } else {
          streamRef.current = rtcMemoryCollector.registerMediaStream(new MediaStream([track]));
        }
        setActiveAudioLabel(track.label || null);
        setMicStatus('active');
        void scanMediaDevices();
        return true;
      } catch (err) {
        const denied = err instanceof DOMException && err.name === 'NotAllowedError';
        setMicStatus(denied ? 'denied' : 'unavailable');
        setNotice(
          denied
            ? 'Izin mikrofon ditolak oleh browser. Anda tetap bisa menyimak atau mengaktifkan izin dari ikon gembok di bilah alamat.'
            : 'Mikrofon tidak ditemukan pada perangkat ini. Sesi tetap berjalan dalam mode simak.'
        );
        return false;
      }
    },
    [scanMediaDevices, selectedAudioDeviceId, studioAudioMode]
  );

  const acquireVideoTrack = useCallback(
    async (opts: { deviceId?: string; preset?: ObsCapturePreset; forceReplace?: boolean }): Promise<boolean> => {
      const existing = streamRef.current?.getVideoTracks().find((t) => t.readyState === 'live');
      if (existing && !opts.forceReplace) {
        existing.enabled = true;
        setCamStatus('active');
        setActiveVideoLabel(existing.label || null);
        setNotice(null);
        syncVideoElement();
        return true;
      }

      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setCamStatus('unavailable');
        setNotice('Kamera fisik tidak terdeteksi di browser ini.');
        return false;
      }

      setCamStatus('requesting');
      setNotice(null);
      try {
        const videoTrackConstraints = buildStudioMediaConstraints({
          kind: 'video',
          deviceId: opts.deviceId !== undefined ? opts.deviceId : selectedVideoDeviceId,
          preset: opts.preset !== undefined ? opts.preset : capturePreset,
        });
        const videoStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: videoTrackConstraints,
        });
        const track = videoStream.getVideoTracks()[0];
        if (!track) {
          setCamStatus('unavailable');
          return false;
        }
        if (streamRef.current) {
          for (const oldTrack of streamRef.current.getVideoTracks()) {
            streamRef.current.removeTrack(oldTrack);
            try {
              oldTrack.stop();
            } catch {
              // ignore
            }
          }
          streamRef.current.addTrack(track);
          rtcMemoryCollector.registerMediaStream(streamRef.current);
        } else {
          streamRef.current = rtcMemoryCollector.registerMediaStream(new MediaStream([track]));
        }
        setActiveVideoLabel(track.label || null);
        setCamStatus('active');
        syncVideoElement();
        void scanMediaDevices();
        return true;
      } catch (err) {
        const denied = err instanceof DOMException && err.name === 'NotAllowedError';
        setCamStatus(denied ? 'denied' : 'unavailable');
        setNotice(
          denied
            ? 'Izin kamera ditolak oleh browser. Anda tetap bisa bergabung menggunakan avatar profil.'
            : 'Kamera tidak tersedia pada perangkat ini. Anda tetap bisa bergabung menggunakan avatar profil.'
        );
        return false;
      }
    },
    [capturePreset, scanMediaDevices, selectedVideoDeviceId, syncVideoElement]
  );

  const enableMicrophone = useCallback(() => acquireAudioTrack({}), [acquireAudioTrack]);
  const enableCamera = useCallback(() => acquireVideoTrack({}), [acquireVideoTrack]);

  const toggleMicrophone = useCallback(async () => {
    const existing = streamRef.current?.getAudioTracks().find((t) => t.readyState === 'live');
    if (existing) {
      const nextEnabled = !existing.enabled;
      existing.enabled = nextEnabled;
      setMicStatus(nextEnabled ? 'active' : 'muted');
      return;
    }
    await enableMicrophone();
  }, [enableMicrophone]);

  const toggleCamera = useCallback(async () => {
    const existing = streamRef.current?.getVideoTracks().find((t) => t.readyState === 'live');
    if (existing) {
      const nextEnabled = !existing.enabled;
      existing.enabled = nextEnabled;
      setCamStatus(nextEnabled ? 'active' : 'muted');
      syncVideoElement();
      return;
    }
    await enableCamera();
  }, [enableCamera, syncVideoElement]);

  const selectVideoDevice = useCallback(
    async (deviceId: string) => {
      setSelectedVideoDeviceId(deviceId);
      if (camStatus === 'active') {
        await acquireVideoTrack({ deviceId, forceReplace: true });
      }
    },
    [acquireVideoTrack, camStatus]
  );

  const selectAudioDevice = useCallback(
    async (deviceId: string) => {
      setSelectedAudioDeviceId(deviceId);
      if (micStatus === 'active') {
        await acquireAudioTrack({ deviceId, forceReplace: true });
      }
    },
    [acquireAudioTrack, micStatus]
  );

  const setCapturePreset = useCallback(
    async (preset: ObsCapturePreset) => {
      setCapturePresetState(preset);
      if (camStatus === 'active') {
        await acquireVideoTrack({ preset, forceReplace: true });
      }
    },
    [acquireVideoTrack, camStatus]
  );

  const setStudioAudioMode = useCallback(
    async (enabled: boolean) => {
      setStudioAudioModeState(enabled);
      if (micStatus === 'active') {
        await acquireAudioTrack({ studioAudio: enabled, forceReplace: true });
      }
    },
    [acquireAudioTrack, micStatus]
  );

  const micOn = micStatus === 'active';
  const camOn = camStatus === 'active';
  const hasLiveVideoTrack = Boolean(
    camOn && streamRef.current?.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled)
  );

  return {
    micStatus,
    camStatus,
    micOn,
    camOn,
    hasLiveVideoTrack,
    notice,
    streamRef,
    videoInputs,
    audioInputs,
    selectedVideoDeviceId,
    selectedAudioDeviceId,
    capturePreset,
    studioAudioMode,
    devicesScanned,
    activeVideoLabel,
    activeAudioLabel,
    scanMediaDevices,
    selectVideoDevice,
    selectAudioDevice,
    setCapturePreset,
    setStudioAudioMode,
    enableMicrophone,
    toggleMicrophone,
    enableCamera,
    toggleCamera,
    stopAllDevices,
    attachVideoElement,
  };
}
