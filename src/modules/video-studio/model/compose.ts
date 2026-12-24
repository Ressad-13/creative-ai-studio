import { propertyAt, transitionAt, type Grade } from "./effects";
import {
  clipSpan,
  isAudioTrack,
  mixGain,
  sourceTimeAt,
  type ClipLook,
  type MediaDurations,
  type TextLayer,
  type TimelineClip,
  type TimelineState,
} from "./timeline";

/**
 * What the timeline shows and plays at one time: the picture layers (bottom to
 * top), the text layers and the sound voices. Pure: the canvas preview and the
 * export both draw what this returns, so they agree.
 */
export interface VideoLayer {
  clip: TimelineClip;
  /** Source time of the clip at that point. */
  sourceMs: number;
  /** Time from the clip's start on the timeline. */
  localMs: number;
  /** Opacity 0..1 (keyframes x crossfade). */
  opacity: number;
  /** Opacity of a black veil over the clip (fade from / to black). */
  black: number;
  scale: number;
  /** Offset of the centre, as a fraction of the frame (-1..1). */
  x: number;
  y: number;
  grade: Grade;
  /** The clip's LUT (data null: none). */
  look: ClipLook;
}

export interface AudioVoice {
  clip: TimelineClip;
  sourceMs: number;
  /** Linear gain: clip and track volume, mute, and the fades of its transitions. */
  gain: number;
}

export interface Frame {
  layers: VideoLayer[];
  /** Titles first, subtitles last (drawn on top). */
  texts: TextLayer[];
  voices: AudioVoice[];
}

/** Is `timeMs` inside the clip's span (drawn span for an unknown length)? */
function within(clip: TimelineClip, timeMs: number, durations: MediaDurations): { inside: boolean; lengthMs: number } {
  const span = clipSpan(clip, durations);
  return { inside: span.start <= timeMs && timeMs < span.end, lengthMs: span.end - span.start };
}

/** Clips with a picture: video media on a visible video track. */
export function isPictureClip(state: TimelineState, clip: TimelineClip): boolean {
  return !isAudioTrack(clip.track) && clip.mediaKind !== "audio" && !state.tracks[clip.track]?.hidden;
}

export function frameAt(state: TimelineState, timeMs: number, durations: MediaDurations): Frame {
  const layers: VideoLayer[] = [];
  const voices: AudioVoice[] = [];
  for (const clip of state.clips) {
    const { inside, lengthMs } = within(clip, timeMs, durations);
    if (!inside) continue;
    const localMs = timeMs - clip.startMs;
    const sourceMs = sourceTimeAt(clip, timeMs);
    const transition = transitionAt(clip.transitionIn, clip.transitionOut, localMs, lengthMs);
    const gain = mixGain(clip, state.tracks[clip.track]) * transition.gain;
    if (gain > 0) voices.push({ clip, sourceMs, gain });
    if (!isPictureClip(state, clip)) continue;
    const opacity = Math.max(0, Math.min(1, propertyAt(clip.keyframes, "opacity", localMs))) * transition.alpha;
    layers.push({
      clip,
      sourceMs,
      localMs,
      opacity,
      black: transition.black,
      scale: propertyAt(clip.keyframes, "scale", localMs),
      x: propertyAt(clip.keyframes, "x", localMs),
      y: propertyAt(clip.keyframes, "y", localMs),
      grade: clip.effects,
      look: clip.look,
    });
  }
  // Bottom first: higher track indices are lower; on a track, the later start is on top.
  layers.sort((a, b) => b.clip.track - a.clip.track || a.clip.startMs - b.clip.startMs);
  const texts = state.texts
    .filter((text) => text.startMs <= timeMs && timeMs < text.startMs + text.durationMs)
    .sort((a, b) => (a.kind === b.kind ? 0 : a.kind === "title" ? -1 : 1));
  return { layers, texts, voices };
}

/** Clips playing within [fromMs, fromMs + aheadMs) (for preloading their media). */
export function clipsAround(state: TimelineState, fromMs: number, aheadMs: number, durations: MediaDurations): TimelineClip[] {
  return state.clips.filter((clip) => {
    const span = clipSpan(clip, durations);
    return span.end > fromMs && span.start < fromMs + aheadMs;
  });
}

/** Next time after `timeMs` where a clip or a text starts or ends (null after the last). */
export function nextBoundary(state: TimelineState, timeMs: number, durations: MediaDurations): number | null {
  let next: number | null = null;
  const consider = (value: number) => {
    if (value > timeMs && (next === null || value < next)) next = value;
  };
  for (const clip of state.clips) {
    const span = clipSpan(clip, durations);
    consider(span.start);
    consider(span.end);
  }
  for (const text of state.texts) {
    consider(text.startMs);
    consider(text.startMs + text.durationMs);
  }
  return next;
}
