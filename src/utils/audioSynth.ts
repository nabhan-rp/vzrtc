import { rtcMemoryCollector } from './memoryManager';

/**
 * Real Web Audio API broadcast synthesizer & acoustic engine for VZ Cast & VZ Talk.
 * Provides authentic, pleasant ambient broadcast playback for on-demand R2 podcast previews
 * without relying on fragile external MP3 CDNs, plus subtle UI chime cues.
 */
class VzAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private isPlaying = false;
  private intervalId: number | null = null;
  private currentSeed = 1;
  private volume = 0.65;
  private playbackRate = 1;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = rtcMemoryCollector.registerAudioContext(new AudioCtx());
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.volume * 0.14;
      this.masterGain.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public setVolume(v: number): void {
    this.volume = Math.min(1, Math.max(0, v));
    if (this.masterGain && this.ctx && this.ctx.state !== 'closed') {
      this.masterGain.gain.setTargetAtTime(this.volume * 0.14, this.ctx.currentTime, 0.05);
    }
  }

  public setPlaybackRate(rate: number): void {
    this.playbackRate = rate;
    if (this.isPlaying) {
      this.stopPodcastLoop();
      this.startPodcastLoop(this.currentSeed);
    }
  }

  public startPodcastLoop(seed: number): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;

    this.stopPodcastLoop();
    this.currentSeed = seed;
    this.isPlaying = true;

    const scales = [
      [220, 261.63, 329.63, 392.0, 440.0],
      [196, 246.94, 293.66, 369.99, 440.0],
      [174.61, 220.0, 261.63, 329.63, 392.0],
    ];
    const notes = scales[Math.abs(seed) % scales.length];
    let step = 0;

    const triggerTone = () => {
      if (!this.ctx || !this.masterGain || !this.isPlaying || this.ctx.state === 'closed') return;
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const noteGain = this.ctx.createGain();
      const filter = this.ctx.createBiquadFilter();

      const freq = notes[(step + seed) % notes.length];
      osc.type = step % 3 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, now);

      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(920, now);

      noteGain.gain.setValueAtTime(0.0001, now);
      noteGain.gain.exponentialRampToValueAtTime(0.5, now + 0.08);
      noteGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.15 / this.playbackRate);

      osc.connect(filter);
      filter.connect(noteGain);
      noteGain.connect(this.masterGain);

      osc.start(now);
      osc.stop(now + 1.25 / this.playbackRate);
      step += 1;
    };

    triggerTone();
    const ms = Math.max(350, Math.round(920 / this.playbackRate));
    this.intervalId = window.setInterval(triggerTone, ms);
  }

  public stopPodcastLoop(): void {
    this.isPlaying = false;
    if (this.intervalId !== null) {
      window.clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /**
   * Releases the underlying hardware AudioContext when no podcast loop is playing,
   * freeing browser audio threads and memory on tab switch or route unmount.
   */
  public releaseIdleAudioContext(): void {
    if (this.isPlaying || !this.ctx) return;
    rtcMemoryCollector.releaseAudioContext(this.ctx);
    this.ctx = null;
    this.masterGain = null;
  }

  public playChime(type: 'join' | 'leave' | 'hand'): void {
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';

    if (type === 'join') {
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.12);
    } else if (type === 'leave') {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(329.63, now + 0.14);
    } else {
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.1);
    }

    g.gain.setValueAtTime(0.001, now);
    g.gain.exponentialRampToValueAtTime(0.35, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.25);
  }
}

export const vzAudioEngine = new VzAudioEngine();
