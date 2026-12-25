"use client";

import { audioContext } from "./audio-engine";
import { impulseResponse } from "./model/dsp/impulse";
import { audibleTrackIds, clipLengthMs, mixDurationMs, type AudioMix, type MixClip, type MixTrack } from "./model/mix";
import { dbToGain, envelopePoints, fitFades, type PlaybackPlan } from "./model/playback";

/**
 * Web Audio graph of a multitrack mix, built the same way on the live
 * AudioContext (preview) and on an OfflineAudioContext (export), so both
 * sound alike:
 *
 *   clip source -> clip gain (gain + fades)
 *     -> track input -> EQ (BiquadFilterNode per band) -> compressor
 *        (DynamicsCompressorNode + make-up gain) -> dry / reverb (ConvolverNode
 *        with a generated impulse, pre-delay) -> track gain -> pan (StereoPannerNode)
 *     -> master gain -> limiter (DynamicsCompressorNode, 20:1, hard knee: an
 *        approximation of a limiter) -> destination
 *
 * Muted tracks, and the tracks not soloed when any track is soloed, are not
 * built. Nothing is sent to the server.
 */
export type RecordingBuffers = ReadonlyMap<string, AudioBuffer>;

/** Plan of a clip in media time, for the envelope helpers of playback.ts. */
export function clipPlan(clip: MixClip): PlaybackPlan {
  const fades = fitFades(clipLengthMs(clip), clip.fadeInMs, clip.fadeOutMs);
  return { startMs: clip.inMs, endMs: clip.outMs, gain: dbToGain(clip.gainDb), ...fades };
}

const impulses = new Map<string, AudioBuffer>();

function impulseBuffer(context: BaseAudioContext, decayS: number): AudioBuffer {
  const key = `${context.sampleRate}:${decayS}`;
  const cached = impulses.get(key);
  // A buffer can be shared by contexts of the same sample rate.
  if (cached) return cached;
  const [left, right] = impulseResponse(context.sampleRate, decayS);
  const buffer = context.createBuffer(2, left.length, context.sampleRate);
  buffer.copyToChannel(left as Float32Array<ArrayBuffer>, 0);
  buffer.copyToChannel(right as Float32Array<ArrayBuffer>, 1);
  impulses.set(key, buffer);
  if (impulses.size > 8) impulses.delete(impulses.keys().next().value as string);
  return buffer;
}

/** The input node of a track chain, and its output connected to `destination`. */
function buildTrack(context: BaseAudioContext, track: MixTrack, destination: AudioNode): AudioNode {
  const input = context.createGain();
  let node: AudioNode = input;
  for (const band of track.effects.eq) {
    const filter = context.createBiquadFilter();
    filter.type = band.type;
    filter.frequency.value = Math.min(band.frequencyHz, context.sampleRate / 2 - 1);
    filter.Q.value = band.q;
    filter.gain.value = band.gainDb;
    node.connect(filter);
    node = filter;
  }
  const compressor = track.effects.compressor;
  if (compressor) {
    const dynamics = context.createDynamicsCompressor();
    dynamics.threshold.value = compressor.thresholdDb;
    dynamics.ratio.value = compressor.ratio;
    dynamics.attack.value = compressor.attackMs / 1000;
    dynamics.release.value = compressor.releaseMs / 1000;
    dynamics.knee.value = compressor.kneeDb;
    const makeup = context.createGain();
    makeup.gain.value = dbToGain(compressor.makeupDb);
    node.connect(dynamics).connect(makeup);
    node = makeup;
  }
  const output = context.createGain();
  output.gain.value = dbToGain(track.gainDb);
  const reverb = track.effects.reverb;
  if (reverb && reverb.mix > 0) {
    const dry = context.createGain();
    dry.gain.value = 1 - reverb.mix;
    const wet = context.createGain();
    wet.gain.value = reverb.mix;
    const convolver = context.createConvolver();
    convolver.normalize = false;
    convolver.buffer = impulseBuffer(context, reverb.decayS);
    node.connect(dry).connect(output);
    if (reverb.preDelayMs > 0) {
      const delay = context.createDelay(1);
      delay.delayTime.value = reverb.preDelayMs / 1000;
      node.connect(delay).connect(convolver);
    } else node.connect(convolver);
    convolver.connect(wet).connect(output);
  } else node.connect(output);
  if (typeof context.createStereoPanner === "function") {
    const panner = context.createStereoPanner();
    panner.pan.value = track.pan;
    output.connect(panner).connect(destination);
  } else output.connect(destination);
  return input;
}

export interface MixGraph {
  sources: AudioBufferSourceNode[];
  /** Where the mix ends on the timeline (ms). */
  endMs: number;
}

/**
 * Builds the graph of `mix` on `context` and schedules the clips from the
 * timeline position `fromMs`, starting at `context` time `startAt`.
 */
export function buildMixGraph(context: BaseAudioContext, mix: AudioMix, buffers: RecordingBuffers, fromMs: number, startAt: number): MixGraph {
  const master = context.createGain();
  master.gain.value = dbToGain(mix.master.gainDb);
  if (mix.master.limiter) {
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = mix.master.limiter.ceilingDb;
    limiter.ratio.value = 20;
    limiter.knee.value = 0;
    limiter.attack.value = 0.001;
    limiter.release.value = mix.master.limiter.releaseMs / 1000;
    master.connect(limiter).connect(context.destination);
  } else master.connect(context.destination);

  const audible = audibleTrackIds(mix);
  const inputs = new Map<string, AudioNode>();
  for (const track of mix.tracks) if (audible.has(track.id)) inputs.set(track.id, buildTrack(context, track, master));

  const sources: AudioBufferSourceNode[] = [];
  for (const clip of mix.clips) {
    const input = inputs.get(clip.trackId);
    const buffer = buffers.get(clip.mediaId);
    const length = clipLengthMs(clip);
    const end = clip.startMs + length;
    if (!input || !buffer || end <= fromMs) continue;
    const skipped = Math.max(0, fromMs - clip.startMs);
    const offsetMs = clip.inMs + skipped;
    const available = buffer.duration * 1000 - offsetMs;
    const durationMs = Math.min(length - skipped, available);
    if (durationMs <= 0) continue;
    const when = startAt + Math.max(0, clip.startMs - fromMs) / 1000;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    const plan = clipPlan(clip);
    const points = envelopePoints(plan, offsetMs);
    gain.gain.setValueAtTime(points[0]?.value ?? plan.gain, when);
    for (const point of points.slice(1)) gain.gain.linearRampToValueAtTime(point.value, when + point.atMs / 1000);
    source.connect(gain).connect(input);
    source.start(when, offsetMs / 1000, durationMs / 1000);
    sources.push(source);
  }
  return { sources, endMs: mixDurationMs(mix) };
}

/** Seconds of reverb tail after the last clip. */
export function reverbTailS(mix: AudioMix): number {
  const audible = audibleTrackIds(mix);
  return mix.tracks.reduce((tail, track) => (audible.has(track.id) && track.effects.reverb ? Math.max(tail, track.effects.reverb.decayS) : tail), 0);
}

/** Live preview of the mix on the shared AudioContext. */
export class MixPlayer {
  private graph: MixGraph | null = null;
  private startedAt = 0;
  private startedFromMs = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;

  get playing(): boolean {
    return this.graph !== null;
  }

  positionMs(): number {
    if (!this.graph) return this.startedFromMs;
    const context = audioContext();
    return Math.min(this.graph.endMs, this.startedFromMs + Math.max(0, context.currentTime - this.startedAt) * 1000);
  }

  async play(mix: AudioMix, buffers: RecordingBuffers, fromMs: number, onEnded: () => void): Promise<void> {
    this.stop();
    const context = audioContext();
    if (context.state === "suspended") await context.resume();
    const endMs = mixDurationMs(mix);
    const from = fromMs >= endMs - 1 ? 0 : Math.max(0, fromMs);
    if (endMs - from <= 0) return;
    const now = context.currentTime + 0.03;
    this.graph = buildMixGraph(context, mix, buffers, from, now);
    this.startedAt = now;
    this.startedFromMs = from;
    this.timer = setTimeout(() => {
      this.stop();
      this.startedFromMs = endMs;
      onEnded();
    }, (endMs - from) / 1000 * 1000 + 60);
  }

  /** Stops and returns the position reached (ms). */
  stop(): number {
    const position = this.positionMs();
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.graph) {
      for (const source of this.graph.sources) {
        try {
          source.stop();
        } catch {
          // Not started or already stopped.
        }
        source.disconnect();
      }
    }
    this.graph = null;
    this.startedFromMs = position;
    return position;
  }
}

type OfflineContextConstructor = typeof OfflineAudioContext;

export function offlineSupported(): boolean {
  if (typeof window === "undefined") return false;
  const scope = window as unknown as { OfflineAudioContext?: OfflineContextConstructor; webkitOfflineAudioContext?: OfflineContextConstructor };
  return Boolean(scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext);
}

/** Renders the whole mix (with the reverb tails) in an OfflineAudioContext. */
export async function renderMix(mix: AudioMix, buffers: RecordingBuffers, sampleRate = 48_000): Promise<AudioBuffer> {
  const scope = window as unknown as { OfflineAudioContext?: OfflineContextConstructor; webkitOfflineAudioContext?: OfflineContextConstructor };
  const Constructor = scope.OfflineAudioContext ?? scope.webkitOfflineAudioContext;
  if (!Constructor) throw new Error("Le calcul hors temps réel n'est pas disponible dans ce navigateur.");
  const seconds = mixDurationMs(mix) / 1000 + reverbTailS(mix);
  const frames = Math.max(1, Math.ceil(seconds * sampleRate));
  const context = new Constructor(2, frames, sampleRate);
  buildMixGraph(context, mix, buffers, 0, 0);
  return startRendering(context);
}

/** startRendering, also on older Safari where it does not return a promise. */
export function startRendering(context: OfflineAudioContext): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    context.oncomplete = (event) => resolve(event.renderedBuffer);
    const result = context.startRendering() as Promise<AudioBuffer> | undefined;
    if (result && typeof result.then === "function") result.then(resolve, reject);
  });
}
