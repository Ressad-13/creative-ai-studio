"use client";

import { envelopePoints, playbackStart, type PlaybackPlan } from "./model/playback";
import { createPeaks, fillPeaks, MemoryCache, type Peaks } from "./model/waveform";

/**
 * Web Audio side of the audio studio: one shared AudioContext (Safari limits
 * how many a page may open), decoding with decodeAudioData, waveform peaks
 * computed in chunks, and the preview player. Nothing is ever encoded or sent
 * back to the server: the edits only change what the preview plays.
 */
type AudioContextConstructor = typeof AudioContext;

let sharedContext: AudioContext | null = null;

export function audioSupported(): boolean {
  if (typeof window === "undefined") return false;
  const scope = window as unknown as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
  return Boolean(scope.AudioContext ?? scope.webkitAudioContext);
}

export function audioContext(): AudioContext {
  if (sharedContext) return sharedContext;
  const scope = window as unknown as { AudioContext?: AudioContextConstructor; webkitAudioContext?: AudioContextConstructor };
  const Constructor = scope.AudioContext ?? scope.webkitAudioContext;
  if (!Constructor) throw new Error("Web Audio n'est pas disponible dans ce navigateur.");
  sharedContext = new Constructor();
  return sharedContext;
}

/** Decodes the bytes of a recording (rejects when the browser cannot read the format). */
export function decodeAudio(bytes: ArrayBuffer): Promise<AudioBuffer> {
  const context = audioContext();
  // The callback form also works on older Safari versions, where the promise form is missing.
  return new Promise<AudioBuffer>((resolve, reject) => {
    const result = context.decodeAudioData(bytes, resolve, (error) => reject(error ?? new Error("Le décodage a échoué.")));
    if (result && typeof result.then === "function") result.then(resolve, reject);
  });
}

const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Peaks of a decoded recording, computed in chunks so long files do not freeze the page. */
export async function peaksOf(buffer: AudioBuffer, signal?: AbortSignal): Promise<Peaks> {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  const peaks = createPeaks(buffer.length, buffer.sampleRate);
  const chunk = Math.max(1, Math.floor(2_000_000 / peaks.samplesPerBucket));
  for (let from = 0; from < peaks.min.length; from += chunk) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    fillPeaks(channels, peaks, from, from + chunk);
    if (from + chunk < peaks.min.length) await yieldToBrowser();
  }
  return peaks;
}

export interface DecodedRecording {
  buffer: AudioBuffer;
  peaks: Peaks;
  durationMs: number;
}

/** Decoded recordings and their peaks, per media id (a media's bytes never change). */
export const recordingCache = new MemoryCache<DecodedRecording>(8);

/**
 * Preview player: plays the trimmed range of the buffer from a position, with
 * the gain envelope (gain and fades) of a playback plan.
 */
export class PreviewPlayer {
  private source: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;
  private startedAt = 0;
  private startedFromMs = 0;
  private endMs = 0;
  private onEnded: (() => void) | null = null;

  get playing(): boolean {
    return this.source !== null;
  }

  /** Current position in the recording (ms), while playing. */
  positionMs(): number {
    if (!this.source || !sharedContext) return this.startedFromMs;
    return Math.min(this.endMs, this.startedFromMs + (sharedContext.currentTime - this.startedAt) * 1000);
  }

  async play(buffer: AudioBuffer, plan: PlaybackPlan, fromMs: number, onEnded: () => void): Promise<void> {
    this.stop();
    const context = audioContext();
    if (context.state === "suspended") await context.resume();
    const start = playbackStart(plan, fromMs);
    if (plan.endMs - start <= 0) return;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    source.connect(gain).connect(context.destination);
    const now = context.currentTime + 0.02;
    const points = envelopePoints(plan, start);
    gain.gain.setValueAtTime(points[0]?.value ?? plan.gain, now);
    for (const point of points.slice(1)) gain.gain.linearRampToValueAtTime(point.value, now + point.atMs / 1000);
    source.onended = () => {
      if (this.source !== source) return;
      this.disconnect();
      const callback = this.onEnded;
      this.onEnded = null;
      callback?.();
    };
    source.start(now, start / 1000, (plan.endMs - start) / 1000);
    this.source = source;
    this.gain = gain;
    this.startedAt = now;
    this.startedFromMs = start;
    this.endMs = plan.endMs;
    this.onEnded = onEnded;
  }

  /** Stops and returns the position reached (ms). */
  stop(): number {
    const position = this.positionMs();
    if (this.source) {
      const source = this.source;
      this.disconnect();
      try {
        source.stop();
      } catch {
        // Already stopped.
      }
    }
    this.onEnded = null;
    this.startedFromMs = position;
    return position;
  }

  private disconnect() {
    this.source?.disconnect();
    this.gain?.disconnect();
    this.source = null;
    this.gain = null;
  }
}
