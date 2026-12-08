import { trimmedRange, type AudioEditState } from "./state";

/**
 * What the preview player plays for an edit state: the trimmed range of the
 * recording, with the gain and the fades applied as a gain envelope. Pure
 * (no Web Audio): the player schedules the envelope points it returns.
 *
 * Fades are measured from the trim points. When the fades do not fit in the
 * trimmed length (fade in + fade out > length), both are shortened in
 * proportion, as the backend contract says a player does.
 */
export interface PlaybackPlan {
  startMs: number;
  endMs: number;
  /** Linear gain (10^(dB/20)). */
  gain: number;
  fadeInMs: number;
  fadeOutMs: number;
}

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

/** Fade lengths that fit in `lengthMs` (shortened in proportion when needed). */
export function fitFades(lengthMs: number, fadeInMs: number, fadeOutMs: number): { fadeInMs: number; fadeOutMs: number } {
  const fadeIn = Math.max(0, fadeInMs);
  const fadeOut = Math.max(0, fadeOutMs);
  const total = fadeIn + fadeOut;
  if (total <= lengthMs || total === 0) return { fadeInMs: fadeIn, fadeOutMs: fadeOut };
  const scale = Math.max(0, lengthMs) / total;
  return { fadeInMs: fadeIn * scale, fadeOutMs: fadeOut * scale };
}

export function playbackPlan(state: Pick<AudioEditState, "gainDb" | "fade" | "trim">, durationMs: number): PlaybackPlan {
  const { startMs, endMs } = trimmedRange(state, durationMs);
  const fades = fitFades(endMs - startMs, state.fade.inMs, state.fade.outMs);
  return { startMs, endMs, gain: dbToGain(state.gainDb), ...fades };
}

/** The gain applied at `timeMs` of the recording (0 outside the trimmed range). */
export function gainAt(plan: PlaybackPlan, timeMs: number): number {
  if (timeMs < plan.startMs || timeMs > plan.endMs) return 0;
  let factor = 1;
  if (plan.fadeInMs > 0 && timeMs < plan.startMs + plan.fadeInMs) factor = Math.min(factor, (timeMs - plan.startMs) / plan.fadeInMs);
  if (plan.fadeOutMs > 0 && timeMs > plan.endMs - plan.fadeOutMs) factor = Math.min(factor, (plan.endMs - timeMs) / plan.fadeOutMs);
  return plan.gain * Math.max(0, factor);
}

/** Where playback starts for a playhead at `fromMs`: inside the trimmed range, back to its start at the end. */
export function playbackStart(plan: PlaybackPlan, fromMs: number): number {
  if (fromMs < plan.startMs || fromMs >= plan.endMs - 1) return plan.startMs;
  return fromMs;
}

export interface EnvelopePoint {
  /** Milliseconds after the start of playback. */
  atMs: number;
  value: number;
}

/**
 * The gain envelope from `fromMs` to the end of the plan, as points joined by
 * linear ramps: the value at the start, the end of the fade in, the start of
 * the fade out and the end (only those after `fromMs`).
 */
export function envelopePoints(plan: PlaybackPlan, fromMs: number): EnvelopePoint[] {
  const start = Math.min(Math.max(fromMs, plan.startMs), plan.endMs);
  const times = [start, plan.startMs + plan.fadeInMs, plan.endMs - plan.fadeOutMs, plan.endMs];
  const points: EnvelopePoint[] = [];
  for (const time of times) {
    if (time < start || (points.length > 0 && time <= start + points.at(-1)!.atMs)) continue;
    points.push({ atMs: time - start, value: gainAt(plan, time) });
  }
  return points;
}
