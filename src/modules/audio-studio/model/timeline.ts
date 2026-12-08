/**
 * Waveform viewport maths: which time window is visible, zoom around a point,
 * scroll clamping and pixel <-> time conversions. Pure, unit-tested.
 *
 * The viewport is `{ startMs, msPerPx }` over a drawing `width` in CSS pixels;
 * the visible window is [startMs, startMs + width * msPerPx).
 */
export interface Viewport {
  startMs: number;
  msPerPx: number;
}

/** Finest zoom: one pixel = 1 ms (or coarser when the base peaks are coarser). */
export const MIN_MS_PER_PX = 1;
export const ZOOM_FACTOR = 2;

/**
 * A decoded buffer's duration in whole milliseconds. Rounded, not floored:
 * WebKit decodes at its own sample rate, so a 2 s file can report 1.99999 s,
 * which a floor would turn into 1999 ms (trim and region ends then miss the end).
 */
export function decodedDurationMs(seconds: number): number {
  return Math.max(0, Math.round(seconds * 1000));
}

export function fitViewport(durationMs: number, width: number): Viewport {
  return { startMs: 0, msPerPx: Math.max(MIN_MS_PER_PX, durationMs / Math.max(1, width)) };
}

export function maxMsPerPx(durationMs: number, width: number): number {
  return fitViewport(durationMs, width).msPerPx;
}

/** Keeps the zoom between the finest level and "whole recording", and the window inside the recording. */
export function clampViewport(viewport: Viewport, durationMs: number, width: number, minMsPerPx = MIN_MS_PER_PX): Viewport {
  const coarsest = maxMsPerPx(durationMs, width);
  const msPerPx = Math.min(coarsest, Math.max(Math.min(minMsPerPx, coarsest), viewport.msPerPx));
  const visible = msPerPx * Math.max(1, width);
  const startMs = Math.min(Math.max(0, durationMs - visible), Math.max(0, viewport.startMs));
  return { startMs, msPerPx };
}

/** Zooms by `factor` (> 1 zooms in) keeping the time under `anchorX` in place. */
export function zoomViewport(
  viewport: Viewport,
  factor: number,
  anchorX: number,
  durationMs: number,
  width: number,
  minMsPerPx = MIN_MS_PER_PX,
): Viewport {
  const anchorMs = viewport.startMs + anchorX * viewport.msPerPx;
  const msPerPx = viewport.msPerPx / factor;
  return clampViewport({ startMs: anchorMs - anchorX * msPerPx, msPerPx }, durationMs, width, minMsPerPx);
}

export function scrollViewport(viewport: Viewport, deltaPx: number, durationMs: number, width: number, minMsPerPx = MIN_MS_PER_PX): Viewport {
  return clampViewport({ ...viewport, startMs: viewport.startMs + deltaPx * viewport.msPerPx }, durationMs, width, minMsPerPx);
}

/** Scrolls so that `timeMs` is visible (with a margin), leaving the window alone when it already is. */
export function revealTime(viewport: Viewport, timeMs: number, durationMs: number, width: number, minMsPerPx = MIN_MS_PER_PX): Viewport {
  const visible = viewport.msPerPx * width;
  const margin = visible * 0.1;
  if (timeMs >= viewport.startMs + margin && timeMs <= viewport.startMs + visible - margin) return viewport;
  return clampViewport({ ...viewport, startMs: timeMs - visible / 2 }, durationMs, width, minMsPerPx);
}

export function timeToX(viewport: Viewport, timeMs: number): number {
  return (timeMs - viewport.startMs) / viewport.msPerPx;
}

/** The time under `x`, rounded to whole milliseconds and kept inside [0, durationMs]. */
export function xToTime(viewport: Viewport, x: number, durationMs: number): number {
  return Math.round(Math.min(durationMs, Math.max(0, viewport.startMs + x * viewport.msPerPx)));
}

export function visibleEnd(viewport: Viewport, width: number): number {
  return viewport.startMs + viewport.msPerPx * width;
}

/** Keyboard step for a time handle: 1 % of the visible window (at least 1 ms), ×10 with Shift. */
export function keyboardStepMs(viewport: Viewport, width: number, large: boolean): number {
  const step = Math.max(1, Math.round(viewport.msPerPx * width * 0.01));
  return large ? step * 10 : step;
}

/** A sensible grid interval (ms) for time labels: at least `minPx` pixels apart. */
export function gridIntervalMs(msPerPx: number, minPx = 80): number {
  const candidates = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000];
  return candidates.find((interval) => interval / msPerPx >= minPx) ?? 3_600_000;
}
