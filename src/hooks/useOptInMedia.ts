import { useCallback, useEffect, useRef, useState } from 'react';
import { detachMediaElement, rtcMemoryCollector } from '../utils/memoryManager';

export type MediaDeviceStatus = 'idle' | 'requesting' | 'active' | 'muted' | 'denied' | 'unavailable';

export interface OptInMediaController {
  micStatus: MediaDeviceStatus;
  camStatus: MediaDeviceStatus;
  micOn: boolean;
  camOn: boolean;
  hasLiveVideoTrack: boolean;
  notice: string | null;
  streamRef: React.MutableRefObject<MediaStream | null>;
  enableMicrophone: () => Promise<boolean>;
  toggleMicrophone: () => Promise<void>;
  enableCamera: () => Promise<boolean>;
  toggleCamera: () => Promise<void>;
  stopAllDevices: () => void;
  attachVideoElement: (el: HTMLVideoElement | null) => void;
}

/**
 * Strict Opt-In Camera & Microphone Hook (mirrors green.vz.gay's explicit "Gunakan Lokasi Saya" pattern).
 * NEVER invokes navigator.mediaDevices.getUserMedia() on mount or route transitions.
 * Permissions are requested ONLY when the user explicitly clicks Enable Microphone or Enable Camera.
 */
export function useOptInMedia(): OptInMediaController {
  const [micStatus, setMicStatus] = useState<MediaDeviceStatus>('idle');
  const [camStatus, setCamStatus] = useState<MediaDeviceStatus>('idle');
  const [notice, setNotice] = useState<string | null>(null);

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

  const stopAllDevices = useCallback(() => {
    rtcMemoryCollector.releaseMediaStream(streamRef.current);
    streamRef.current = null;
    detachMediaElement(videoElRef.current);
    setMicStatus('idle');
    setCamStatus('idle');
    setNotice(null);
  }, []);

  useEffect(() => {
    return () => {
      rtcMemoryCollector.releaseMediaStream(streamRef.current);
      streamRef.current = null;
      detachMediaElement(videoElRef.current);
    };
  }, []);

  const enableMicrophone = useCallback(async (): Promise<boolean> => {
    const existing = streamRef.current?.getAudioTracks().find((t) => t.readyState === 'live');
    if (existing) {
      existing.enabled = true;
      setMicStatus('active');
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
      const audioStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const track = audioStream.getAudioTracks()[0];
      if (!track) {
        setMicStatus('unavailable');
        return false;
      }
      if (!streamRef.current) {
        streamRef.current = rtcMemoryCollector.registerMediaStream(new MediaStream([track]));
      } else {
        streamRef.current.addTrack(track);
        rtcMemoryCollector.registerMediaStream(streamRef.current);
      }
      setMicStatus('active');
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
  }, []);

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

  const enableCamera = useCallback(async (): Promise<boolean> => {
    const existing = streamRef.current?.getVideoTracks().find((t) => t.readyState === 'live');
    if (existing) {
      existing.enabled = true;
      setCamStatus('active');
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
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      const track = videoStream.getVideoTracks()[0];
      if (!track) {
        setCamStatus('unavailable');
        return false;
      }
      if (!streamRef.current) {
        streamRef.current = rtcMemoryCollector.registerMediaStream(new MediaStream([track]));
      } else {
        streamRef.current.addTrack(track);
        rtcMemoryCollector.registerMediaStream(streamRef.current);
      }
      setCamStatus('active');
      syncVideoElement();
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
  }, [syncVideoElement]);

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
    enableMicrophone,
    toggleMicrophone,
    enableCamera,
    toggleCamera,
    stopAllDevices,
    attachVideoElement,
  };
}
