import {
  VIDEO_GAIN_DB_MAX,
  VIDEO_GAIN_DB_MIN,
  VIDEO_MAX_CLIPS,
  VIDEO_MAX_TIME_MS,
  VIDEO_TRACK_COUNT,
  type VideoState,
} from "@/types/video";

/**
 * The timeline of a video project, mirroring the backend video state
 * (GET /api/v1/projects/{id}/video-state, schema_version 1) and its replay
 * (backend/app/services/projects_video.py). It only *describes* the edit: the
 * media files are never changed, the preview plays them in the browser.
 *
 * Times are integers in milliseconds. `startMs` is the clip's position on the
 * timeline; `inMs` and `outMs` are points in the source media (`outMs` null =
 * the end of the media). The server never decodes media, so a media's length
 * may be unknown to it: the client reads it from the browser's <video>
 * metadata when it can (MediaDurations) and every function here handles an
 * unknown length.
 */
export interface TimelineClip {
  clipId: string;
  mediaId: string;
  /** 0 is the top track. */
  track: number;
  startMs: number;
  inMs: number;
  outMs: number | null;
  gainDb: number;
  muted: boolean;
}

export interface TimelineState {
  /** Ordered by track, start, then clip id (like the backend). */
  clips: readonly TimelineClip[];
}

/** Known lengths of media files in milliseconds, by media id (absent = unknown). */
export type MediaDurations = Readonly<Record<string, number | undefined>>;

export type VideoOperationType =
  | "video.clip_add"
  | "video.clip_trim"
  | "video.clip_move"
  | "video.clip_split"
  | "video.clip_remove"
  | "video.clip_volume";

export interface VideoOperationInput {
  type: string;
  parameters: Record<string, unknown>;
}

export const TRACK_COUNT = VIDEO_TRACK_COUNT;
export const MAX_CLIPS = VIDEO_MAX_CLIPS;
export const MAX_TIME_MS = VIDEO_MAX_TIME_MS;
export const GAIN_DB_MIN = VIDEO_GAIN_DB_MIN;
export const GAIN_DB_MAX = VIDEO_GAIN_DB_MAX;
/** Shortest clip the editor produces by trimming (the backend only needs out > in). */
export const MIN_CLIP_MS = 100;
/** Width given to a clip whose length is unknown, for drawing and placement only (labelled as unknown). */
export const UNKNOWN_LENGTH_MS = 5000;

export function emptyTimeline(): TimelineState {
  return { clips: [] };
}

function compareClips(a: TimelineClip, b: TimelineClip): number {
  return a.track - b.track || a.startMs - b.startMs || (a.clipId < b.clipId ? -1 : a.clipId > b.clipId ? 1 : 0);
}

function withClips(clips: TimelineClip[]): TimelineState {
  return { clips: clips.sort(compareClips) };
}

/** The timeline of a backend video state (copied). */
export function fromVideoState(state: VideoState): TimelineState {
  return withClips(
    state.clips.map((clip) => ({
      clipId: clip.clip_id,
      mediaId: clip.media_id,
      track: clip.track,
      startMs: clip.start_ms,
      inMs: clip.in_ms,
      outMs: clip.out_ms,
      gainDb: clip.gain_db ?? 0,
      muted: clip.muted ?? false,
    })),
  );
}

export function findClip(state: TimelineState, clipId: string | null | undefined): TimelineClip | undefined {
  return clipId ? state.clips.find((clip) => clip.clipId === clipId) : undefined;
}

// --- Replay (mirror of projects_video._apply) --------------------------------

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_TIME_MS;
const isTrack = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < TRACK_COUNT;
const isId = (value: unknown): value is string => typeof value === "string" && value !== "";
const has = (parameters: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(parameters, key);
const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function inside(clip: TimelineClip, atMs: number): boolean {
  return clip.inMs < atMs && (clip.outMs === null || atMs < clip.outMs);
}

/**
 * Applies one operation like the backend replay: returns the new state and
 * whether it applied (an operation naming an unknown clip, reusing a clip id or
 * carrying invalid values changes nothing, like an ignored sequence).
 */
export function applyVideoOperation(state: TimelineState, operation: VideoOperationInput): { state: TimelineState; applied: boolean } {
  const unchanged = { state, applied: false };
  const p = operation.parameters ?? {};
  if (!isId(p.clip_id)) return unchanged;
  const clipId = p.clip_id;
  const index = state.clips.findIndex((clip) => sameId(clip.clipId, clipId));

  if (operation.type === "video.clip_add") {
    if (index !== -1 || state.clips.length >= MAX_CLIPS) return unchanged;
    const inMs = p.in_ms ?? 0;
    const outMs = p.out_ms ?? null;
    if (!isId(p.media_id) || !isTrack(p.track) || !isTime(p.start_ms) || !isTime(inMs)) return unchanged;
    if (outMs !== null && (!isTime(outMs) || outMs <= inMs)) return unchanged;
    const clip: TimelineClip = { clipId, mediaId: p.media_id, track: p.track, startMs: p.start_ms, inMs, outMs, gainDb: 0, muted: false };
    return { state: withClips([...state.clips, clip]), applied: true };
  }
  if (index === -1) return unchanged;
  const clip = state.clips[index];
  const others = state.clips.filter((_, position) => position !== index);

  switch (operation.type) {
    case "video.clip_split": {
      const { at_ms: atMs, new_clip_id: newId } = p;
      if (!isId(newId) || sameId(newId, clipId) || !isTime(atMs) || atMs < 1) return unchanged;
      if (state.clips.some((item) => sameId(item.clipId, newId)) || state.clips.length >= MAX_CLIPS) return unchanged;
      if (!inside(clip, atMs)) return unchanged;
      const after: TimelineClip = { ...clip, clipId: newId, startMs: clip.startMs + (atMs - clip.inMs), inMs: atMs };
      return { state: withClips([...others, { ...clip, outMs: atMs }, after]), applied: true };
    }
    case "video.clip_remove":
      return { state: withClips(others), applied: true };
    case "video.clip_trim": {
      const outMs = p.out_ms ?? null;
      if (!isTime(p.in_ms) || (outMs !== null && (!isTime(outMs) || outMs <= p.in_ms))) return unchanged;
      if (has(p, "start_ms") && !isTime(p.start_ms)) return unchanged;
      const next = { ...clip, inMs: p.in_ms, outMs, ...(has(p, "start_ms") ? { startMs: p.start_ms as number } : {}) };
      return { state: withClips([...others, next]), applied: true };
    }
    case "video.clip_move": {
      if (!has(p, "track") && !has(p, "start_ms")) return unchanged;
      if ((has(p, "track") && !isTrack(p.track)) || (has(p, "start_ms") && !isTime(p.start_ms))) return unchanged;
      const next = {
        ...clip,
        ...(has(p, "track") ? { track: p.track as number } : {}),
        ...(has(p, "start_ms") ? { startMs: p.start_ms as number } : {}),
      };
      return { state: withClips([...others, next]), applied: true };
    }
    case "video.clip_volume": {
      if (!has(p, "gain_db") && !has(p, "muted")) return unchanged;
      const gainOk = typeof p.gain_db === "number" && Number.isFinite(p.gain_db) && p.gain_db >= GAIN_DB_MIN && p.gain_db <= GAIN_DB_MAX;
      if ((has(p, "gain_db") && !gainOk) || (has(p, "muted") && typeof p.muted !== "boolean")) return unchanged;
      const next = {
        ...clip,
        ...(has(p, "gain_db") ? { gainDb: p.gain_db as number } : {}),
        ...(has(p, "muted") ? { muted: p.muted as boolean } : {}),
      };
      return { state: withClips([...others, next]), applied: true };
    }
  }
  return unchanged;
}

/** Replays operations in order (operations that cannot apply are skipped and reported). */
export function replayVideoOperations(
  operations: readonly VideoOperationInput[],
  initial: TimelineState = emptyTimeline(),
): { state: TimelineState; ignored: number[] } {
  let state = initial;
  const ignored: number[] = [];
  operations.forEach((operation, index) => {
    const result = applyVideoOperation(state, operation);
    state = result.state;
    if (!result.applied) ignored.push(index);
  });
  return { state, ignored };
}

// --- Time math ---------------------------------------------------------------

/** End point of the clip in its source: out_ms, or the media length when known. */
export function sourceEnd(clip: TimelineClip, durations: MediaDurations): number | null {
  return clip.outMs ?? durations[clip.mediaId] ?? null;
}

/** Length of the clip on the timeline, or null when unknown. */
export function clipLength(clip: TimelineClip, durations: MediaDurations): number | null {
  const end = sourceEnd(clip, durations);
  return end === null ? null : Math.max(0, end - clip.inMs);
}

/** End of the clip on the timeline, or null when unknown. */
export function clipEnd(clip: TimelineClip, durations: MediaDurations): number | null {
  const length = clipLength(clip, durations);
  return length === null ? null : clip.startMs + length;
}

/** The span to draw (and to play): an unknown length is shown as UNKNOWN_LENGTH_MS, flagged `known: false`. */
export function clipSpan(clip: TimelineClip, durations: MediaDurations): { start: number; end: number; known: boolean } {
  const length = clipLength(clip, durations);
  return { start: clip.startMs, end: clip.startMs + (length ?? UNKNOWN_LENGTH_MS), known: length !== null };
}

/** End of the last clip, 0 when empty, null when a clip's end is unknown (like the backend's duration_ms). */
export function timelineDuration(state: TimelineState, durations: MediaDurations): number | null {
  let end = 0;
  for (const clip of state.clips) {
    const clipEndMs = clipEnd(clip, durations);
    if (clipEndMs === null) return null;
    end = Math.max(end, clipEndMs);
  }
  return end;
}

/** End of the drawn content (unknown lengths count as UNKNOWN_LENGTH_MS). */
export function displayEnd(state: TimelineState, durations: MediaDurations): number {
  return state.clips.reduce((end, clip) => Math.max(end, clipSpan(clip, durations).end), 0);
}

/** Point of the clip's source shown at timeline time `timeMs`. */
export function sourceTimeAt(clip: TimelineClip, timeMs: number): number {
  return clip.inMs + (timeMs - clip.startMs);
}

/** Number of tracks to show: the used ones plus one empty track (at least 2, at most TRACK_COUNT). */
export function visibleTrackCount(state: TimelineState): number {
  const highest = state.clips.reduce((max, clip) => Math.max(max, clip.track), -1);
  return Math.min(TRACK_COUNT, Math.max(2, highest + 2));
}

// --- Playback ----------------------------------------------------------------

export interface PlaybackPoint {
  /** The clip shown at that time (the top-most track wins; on one track the later start wins), or null for a gap. */
  clip: TimelineClip | null;
  /** Source time of `clip` at that point. */
  sourceMs: number | null;
  /** Next time where the shown clip may change (a clip start or end after `timeMs`), or null after the last. */
  nextBoundaryMs: number | null;
}

export function playbackAt(state: TimelineState, timeMs: number, durations: MediaDurations): PlaybackPoint {
  let best: TimelineClip | null = null;
  let next: number | null = null;
  for (const clip of state.clips) {
    const span = clipSpan(clip, durations);
    for (const boundary of [span.start, span.end]) {
      if (boundary > timeMs && (next === null || boundary < next)) next = boundary;
    }
    if (span.start > timeMs || timeMs >= span.end) continue;
    if (!best || clip.track < best.track || (clip.track === best.track && clip.startMs >= best.startMs)) best = clip;
  }
  return { clip: best, sourceMs: best ? sourceTimeAt(best, timeMs) : null, nextBoundaryMs: next };
}

// --- Snapping ----------------------------------------------------------------

/** Points a moving edge snaps to: 0, the playhead, and the edges of the other clips. */
export function snapCandidates(
  state: TimelineState,
  durations: MediaDurations,
  { excludeClipId, playheadMs }: { excludeClipId?: string | null; playheadMs?: number | null } = {},
): number[] {
  const points = new Set<number>([0]);
  if (playheadMs !== null && playheadMs !== undefined) points.add(playheadMs);
  for (const clip of state.clips) {
    if (clip.clipId === excludeClipId) continue;
    points.add(clip.startMs);
    const end = clipEnd(clip, durations);
    if (end !== null) points.add(end);
  }
  return [...points].sort((a, b) => a - b);
}

/** `value` moved to the nearest candidate within `thresholdMs`, else unchanged. */
export function snapTime(value: number, candidates: readonly number[], thresholdMs: number): { value: number; snappedTo: number | null } {
  let best: number | null = null;
  for (const candidate of candidates) {
    const distance = Math.abs(candidate - value);
    if (distance <= thresholdMs && (best === null || distance < Math.abs(best - value))) best = candidate;
  }
  return { value: best ?? value, snappedTo: best };
}

/** Snaps a moved clip by its start or its end (the closer one wins); the start stays >= 0. */
export function snapMove(startMs: number, lengthMs: number | null, candidates: readonly number[], thresholdMs: number): { startMs: number; snappedTo: number | null } {
  const byStart = snapTime(startMs, candidates, thresholdMs);
  let result = { startMs: byStart.value, snappedTo: byStart.snappedTo };
  if (lengthMs !== null) {
    const byEnd = snapTime(startMs + lengthMs, candidates, thresholdMs);
    const endDelta = byEnd.snappedTo === null ? Infinity : Math.abs(byEnd.value - (startMs + lengthMs));
    const startDelta = byStart.snappedTo === null ? Infinity : Math.abs(byStart.value - startMs);
    if (endDelta < startDelta && byEnd.value - lengthMs >= 0) result = { startMs: byEnd.value - lengthMs, snappedTo: byEnd.snappedTo };
  }
  return { ...result, startMs: Math.max(0, Math.round(result.startMs)) };
}

// --- Editing helpers (absolute values for the operations) --------------------

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Clip moved to `startMs` / `track`, clamped to the timeline (0..24 h, tracks 0..7). */
export function clampMove(clip: TimelineClip, durations: MediaDurations, startMs: number, track: number): { startMs: number; track: number } {
  const length = clipLength(clip, durations) ?? 0;
  return {
    startMs: clamp(Math.round(startMs), 0, Math.max(0, MAX_TIME_MS - length)),
    track: clamp(Math.round(track), 0, TRACK_COUNT - 1),
  };
}

/**
 * Source point at which a cut at timeline time `timeMs` falls, or null when it
 * is not strictly inside the clip (the backend's time_outside_clip).
 */
export function splitPoint(clip: TimelineClip, timeMs: number, durations: MediaDurations): number | null {
  const atMs = Math.round(sourceTimeAt(clip, timeMs));
  const end = sourceEnd(clip, durations);
  if (atMs <= clip.inMs || atMs < 1) return null;
  if (end !== null && atMs >= end) return null;
  return atMs;
}

export interface TrimValues {
  inMs: number;
  outMs: number | null;
  startMs?: number;
}

/**
 * Left edge dragged to timeline time `newStartMs`: the in point moves with it
 * (the rest of the clip stays in place). Clamped so that in >= 0, start >= 0
 * and at least MIN_CLIP_MS remain when the end is known.
 */
export function trimStartTo(clip: TimelineClip, newStartMs: number, durations: MediaDurations): TrimValues {
  const end = sourceEnd(clip, durations);
  const lowest = Math.max(0, clip.inMs - clip.startMs);
  const highest = end === null ? clip.inMs + MAX_TIME_MS : Math.max(lowest, end - MIN_CLIP_MS);
  const inMs = clamp(Math.round(clip.inMs + (newStartMs - clip.startMs)), lowest, highest);
  return { inMs, outMs: clip.outMs, startMs: clip.startMs + (inMs - clip.inMs) };
}

/**
 * Right edge dragged to timeline time `newEndMs`: a new out point, at least
 * MIN_CLIP_MS after the in point and within the media when its length is known.
 */
export function trimEndTo(clip: TimelineClip, newEndMs: number, durations: MediaDurations): TrimValues {
  const media = durations[clip.mediaId];
  const highest = media === undefined ? MAX_TIME_MS : Math.max(clip.inMs + 1, media);
  const outMs = clamp(Math.round(clip.inMs + (newEndMs - clip.startMs)), Math.min(clip.inMs + MIN_CLIP_MS, highest), highest);
  return { inMs: clip.inMs, outMs };
}

export type TrimProblem = "in_negative" | "out_before_in" | "in_outside_media" | "out_outside_media";

/** Problems the backend would refuse (time_outside_media, out <= in); empty when valid. */
export function validateTrim(values: TrimValues, mediaDurationMs: number | null | undefined): TrimProblem[] {
  const problems: TrimProblem[] = [];
  if (!Number.isInteger(values.inMs) || values.inMs < 0) problems.push("in_negative");
  if (values.outMs !== null && values.outMs <= values.inMs) problems.push("out_before_in");
  if (mediaDurationMs !== null && mediaDurationMs !== undefined) {
    if (values.inMs > mediaDurationMs) problems.push("in_outside_media");
    if (values.outMs !== null && values.outMs > mediaDurationMs) problems.push("out_outside_media");
  }
  return problems;
}

/** Where a new clip goes: at the end of the preferred track, else on the first empty track at the playhead. */
export function placeNewClip(
  state: TimelineState,
  durations: MediaDurations,
  { track = 0, playheadMs = 0 }: { track?: number; playheadMs?: number } = {},
): { track: number; startMs: number } {
  const onTrack = (index: number) => state.clips.filter((clip) => clip.track === index);
  const knownEnd = (index: number) => {
    let end = 0;
    for (const clip of onTrack(index)) {
      const clipEndMs = clipEnd(clip, durations);
      if (clipEndMs === null) return null;
      end = Math.max(end, clipEndMs);
    }
    return end;
  };
  const preferred = clamp(track, 0, TRACK_COUNT - 1);
  const end = knownEnd(preferred);
  if (end !== null) return { track: preferred, startMs: Math.min(end, MAX_TIME_MS) };
  for (let index = 0; index < TRACK_COUNT; index += 1) {
    if (onTrack(index).length === 0) return { track: index, startMs: clamp(Math.round(playheadMs), 0, MAX_TIME_MS) };
  }
  const drawnEnd = onTrack(preferred).reduce((max, clip) => Math.max(max, clipSpan(clip, durations).end), 0);
  return { track: preferred, startMs: Math.min(drawnEnd, MAX_TIME_MS) };
}

// --- Volume ------------------------------------------------------------------

export function dbToGain(db: number): number {
  return 10 ** (db / 20);
}

/**
 * Volume of the browser preview (HTMLMediaElement.volume is 0..1): boosts above
 * 0 dB are saved but played at the original level.
 */
export function previewVolume(clip: Pick<TimelineClip, "gainDb" | "muted">): number {
  if (clip.muted) return 0;
  return clamp(dbToGain(clip.gainDb), 0, 1);
}

// --- Time scale and formatting ----------------------------------------------

/** Zoom levels of the timeline, in pixels per second. */
export const ZOOM_LEVELS = [5, 10, 20, 40, 80, 160, 320] as const;
export const DEFAULT_ZOOM_INDEX = 3;

export function msToPx(ms: number, pxPerSecond: number): number {
  return (ms / 1000) * pxPerSecond;
}

export function pxToMs(px: number, pxPerSecond: number): number {
  return (px / pxPerSecond) * 1000;
}

const TICK_STEPS_MS = [100, 250, 500, 1000, 2000, 5000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000];

/** Ruler step: the smallest step whose ticks are at least `minPx` apart. */
export function tickStepMs(pxPerSecond: number, minPx = 64): number {
  return TICK_STEPS_MS.find((step) => msToPx(step, pxPerSecond) >= minPx) ?? TICK_STEPS_MS.at(-1)!;
}

/** "1:02.5" (minutes:seconds.tenths), with hours when needed ("1:00:02.5"). */
export function formatTimecode(ms: number): string {
  const tenths = Math.floor(Math.max(0, ms) / 100);
  const hours = Math.floor(tenths / 36_000);
  const minutes = Math.floor((tenths % 36_000) / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  const rest = `${String(seconds).padStart(2, "0")}.${tenths % 10}`;
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

/** Accessible length: "2.5 seconds", "1 minute 3 seconds". */
export function describeDuration(ms: number): string {
  const totalSeconds = Math.round(ms / 100) / 10;
  if (totalSeconds < 60) return `${totalSeconds} second${totalSeconds === 1 ? "" : "s"}`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds - minutes * 60);
  return `${minutes} minute${minutes === 1 ? "" : "s"}${seconds ? ` ${seconds} second${seconds === 1 ? "" : "s"}` : ""}`;
}
