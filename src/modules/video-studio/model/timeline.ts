import {
  VIDEO_FIRST_AUDIO_TRACK,
  VIDEO_GAIN_DB_MAX,
  VIDEO_GAIN_DB_MIN,
  VIDEO_MAX_CLIPS,
  VIDEO_MAX_IMPORT_ITEMS,
  VIDEO_MAX_KEYFRAMES,
  VIDEO_MAX_TEXT_LENGTH,
  VIDEO_MAX_TEXTS,
  VIDEO_MAX_TIME_MS,
  VIDEO_MAX_TRANSITION_MS,
  VIDEO_TRACK_COUNT,
  VIDEO_VIDEO_TRACK_COUNT,
  type VideoState,
} from "@/types/video";
import {
  emptyKeyframes,
  GRADE_FIELDS,
  KEYFRAME_PROPERTIES,
  KEYFRAME_RANGES,
  NEUTRAL_GRADE,
  splitKeyframes,
  type ClipKeyframes,
  type Grade,
  type Keyframe,
  type KeyframeProperty,
  type Transition,
} from "./effects";

/**
 * The timeline of a video project, mirroring the backend video state
 * (GET /api/v1/projects/{id}/video-state, schema_version 1) and its replay
 * (backend/app/services/projects_video.py). It only *describes* the edit: the
 * media files are never changed, the preview and the export render it in the
 * browser.
 *
 * Times are integers in milliseconds. `startMs` is the clip's position on the
 * timeline; `inMs` and `outMs` are points in the source media (`outMs` null =
 * the end of the media). The server never decodes media, so a media's length
 * may be unknown to it: the client reads it from the browser's <video>
 * metadata when it can (MediaDurations) and every function here handles an
 * unknown length.
 *
 * Tracks 0..7 are video tracks (0 on top of the picture), 8..15 audio tracks
 * (a video media there contributes its sound only). Text layers (titles,
 * subtitles) are drawn above every video track.
 */
export type MediaKind = "video" | "audio";

export interface TimelineClip {
  clipId: string;
  mediaId: string;
  track: number;
  startMs: number;
  inMs: number;
  outMs: number | null;
  gainDb: number;
  muted: boolean;
  /** Kind of the media, from the server (null until known, or when the media is gone). */
  mediaKind: MediaKind | null;
  transitionIn: Transition | null;
  transitionOut: Transition | null;
  effects: Grade;
  /** 3D LUT of the clip (data null: none). */
  look: ClipLook;
  keyframes: ClipKeyframes;
}

export interface ClipLook {
  name: string | null;
  size: number;
  /** Base64 of size³ RGB triples, red fastest; null: no LUT. */
  data: string | null;
  intensity: number;
}

export const NO_LOOK: Readonly<ClipLook> = Object.freeze({ name: null, size: 0, data: null, intensity: 100 });
export const LOOK_MAX_SIZE = 17;

/** A LUT table of video.clip_look as the backend accepts it, or null. */
export function parseLookTable(value: unknown): { name: string; size: number; data: string } | null | undefined {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const table = value as Record<string, unknown>;
  const size = table.size;
  if (typeof table.name !== "string" || table.name.trim() === "" || table.name.length > 80) return undefined;
  if (typeof size !== "number" || !Number.isInteger(size) || size < 2 || size > LOOK_MAX_SIZE) return undefined;
  if (typeof table.data !== "string" || table.data.length !== 4 * Math.ceil((size ** 3 * 3) / 3)) return undefined;
  return { name: table.name, size, data: table.data };
}

export interface TrackSettings {
  track: number;
  kind: MediaKind;
  gainDb: number;
  muted: boolean;
  hidden: boolean;
}

export type TextKind = "title" | "subtitle";
export type TextAlign = "left" | "center" | "right";

export interface TextStyle {
  /** Centre of the text box, 0..1 of the frame. */
  x: number;
  y: number;
  /** Font size in pixels of a 1080-pixel-high frame. */
  size: number;
  /** #RRGGBB or #RRGGBBAA. */
  color: string;
  background: string | null;
  align: TextAlign;
  bold: boolean;
  italic: boolean;
}

export interface TextLayer extends TextStyle {
  textId: string;
  kind: TextKind;
  startMs: number;
  durationMs: number;
  text: string;
}

export interface TimelineState {
  /** Ordered by track, start, then clip id (like the backend). */
  clips: readonly TimelineClip[];
  /** Settings of every track (index = track). */
  tracks: readonly TrackSettings[];
  /** Ordered by start, then text id. */
  texts: readonly TextLayer[];
}

/** Known lengths of media files in milliseconds, by media id (absent = unknown). */
export type MediaDurations = Readonly<Record<string, number | undefined>>;

export type VideoOperationType =
  | "video.clip_add"
  | "video.clip_trim"
  | "video.clip_move"
  | "video.clip_split"
  | "video.clip_remove"
  | "video.clip_volume"
  | "video.track_set"
  | "video.clip_transition"
  | "video.clip_effects"
  | "video.clip_look"
  | "video.clip_keyframes"
  | "video.text_add"
  | "video.text_update"
  | "video.text_remove"
  | "video.subtitles_import";

export interface VideoOperationInput {
  type: string;
  parameters: Record<string, unknown>;
}

export const TRACK_COUNT = VIDEO_TRACK_COUNT;
export const VIDEO_TRACKS = VIDEO_VIDEO_TRACK_COUNT;
export const FIRST_AUDIO_TRACK = VIDEO_FIRST_AUDIO_TRACK;
export const MAX_CLIPS = VIDEO_MAX_CLIPS;
export const MAX_TEXTS = VIDEO_MAX_TEXTS;
export const MAX_TEXT_LENGTH = VIDEO_MAX_TEXT_LENGTH;
export const MAX_IMPORT_ITEMS = VIDEO_MAX_IMPORT_ITEMS;
export const MAX_TRANSITION_MS = VIDEO_MAX_TRANSITION_MS;
export const MAX_KEYFRAMES = VIDEO_MAX_KEYFRAMES;
export const MAX_TIME_MS = VIDEO_MAX_TIME_MS;
export const GAIN_DB_MIN = VIDEO_GAIN_DB_MIN;
export const GAIN_DB_MAX = VIDEO_GAIN_DB_MAX;
/** Shortest clip the editor produces by trimming (the backend only needs out > in). */
export const MIN_CLIP_MS = 100;
/** Width given to a clip whose length is unknown, for drawing and placement only (labelled as unknown). */
export const UNKNOWN_LENGTH_MS = 5000;

export const isAudioTrack = (track: number) => track >= FIRST_AUDIO_TRACK;

/** Default style of a text layer of each kind (backend TEXT_DEFAULTS). */
export const TEXT_DEFAULTS: Readonly<Record<TextKind, TextStyle>> = {
  title: { x: 0.5, y: 0.5, size: 72, color: "#FFFFFF", background: null, align: "center", bold: true, italic: false },
  subtitle: { x: 0.5, y: 0.88, size: 44, color: "#FFFFFF", background: "#000000A6", align: "center", bold: false, italic: false },
};

export function defaultTracks(): TrackSettings[] {
  return Array.from({ length: TRACK_COUNT }, (_, track) => ({ track, kind: isAudioTrack(track) ? "audio" : "video", gainDb: 0, muted: false, hidden: false }));
}

export function emptyTimeline(): TimelineState {
  return { clips: [], tracks: defaultTracks(), texts: [] };
}

function compareClips(a: TimelineClip, b: TimelineClip): number {
  return a.track - b.track || a.startMs - b.startMs || (a.clipId < b.clipId ? -1 : a.clipId > b.clipId ? 1 : 0);
}

function compareTexts(a: TextLayer, b: TextLayer): number {
  return a.startMs - b.startMs || (a.textId < b.textId ? -1 : a.textId > b.textId ? 1 : 0);
}

function withClips(state: TimelineState, clips: TimelineClip[]): TimelineState {
  return { ...state, clips: clips.sort(compareClips) };
}

function withTexts(state: TimelineState, texts: TextLayer[]): TimelineState {
  return { ...state, texts: texts.sort(compareTexts) };
}

const toKeyframes = (items: readonly { at_ms: number; value: number; easing?: string }[] | undefined): Keyframe[] =>
  (items ?? []).map((k) => ({ atMs: k.at_ms, value: k.value, easing: k.easing === "ease" ? "ease" : "linear" }));

const toTransition = (value: { kind: string; duration_ms: number } | null | undefined): Transition | null =>
  value ? { kind: value.kind === "crossfade" ? "crossfade" : "fade", durationMs: value.duration_ms } : null;

/** The timeline of a backend video state (copied). */
export function fromVideoState(state: VideoState): TimelineState {
  const tracks = defaultTracks();
  for (const track of state.tracks ?? []) {
    if (track.track >= 0 && track.track < TRACK_COUNT) {
      tracks[track.track] = { ...tracks[track.track], gainDb: track.gain_db ?? 0, muted: track.muted ?? false, hidden: track.hidden ?? false };
    }
  }
  const base: TimelineState = { clips: [], tracks, texts: [] };
  const clips = state.clips.map(
    (clip): TimelineClip => ({
      clipId: clip.clip_id,
      mediaId: clip.media_id,
      track: clip.track,
      startMs: clip.start_ms,
      inMs: clip.in_ms,
      outMs: clip.out_ms,
      gainDb: clip.gain_db ?? 0,
      muted: clip.muted ?? false,
      mediaKind: clip.media_kind ?? null,
      transitionIn: toTransition(clip.transition_in),
      transitionOut: toTransition(clip.transition_out),
      effects: { ...NEUTRAL_GRADE, ...(clip.effects ?? {}) },
      look: { ...NO_LOOK, ...(clip.look ?? {}) },
      keyframes: {
        opacity: toKeyframes(clip.keyframes?.opacity),
        scale: toKeyframes(clip.keyframes?.scale),
        x: toKeyframes(clip.keyframes?.x),
        y: toKeyframes(clip.keyframes?.y),
      },
    }),
  );
  const texts = (state.texts ?? []).map(
    (text): TextLayer => ({
      textId: text.text_id,
      kind: text.kind,
      startMs: text.start_ms,
      durationMs: text.duration_ms,
      text: text.text,
      x: text.x,
      y: text.y,
      size: text.size,
      color: text.color,
      background: text.background,
      align: text.align,
      bold: text.bold,
      italic: text.italic,
    }),
  );
  return withTexts(withClips(base, clips), texts);
}

export function findClip(state: TimelineState, clipId: string | null | undefined): TimelineClip | undefined {
  return clipId ? state.clips.find((clip) => clip.clipId === clipId) : undefined;
}

export function findText(state: TimelineState, textId: string | null | undefined): TextLayer | undefined {
  return textId ? state.texts.find((text) => text.textId === textId) : undefined;
}

// --- Replay (mirror of projects_video._apply) --------------------------------

const isTime = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_TIME_MS;
const isTrack = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < TRACK_COUNT;
const isId = (value: unknown): value is string => typeof value === "string" && value !== "";
const isGain = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= GAIN_DB_MIN && value <= GAIN_DB_MAX;
const isBool = (value: unknown): value is boolean => typeof value === "boolean";
const has = (parameters: Record<string, unknown>, key: string) => Object.prototype.hasOwnProperty.call(parameters, key);
const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isGrade = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= -100 && value <= 100;
const isUnit = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
const COLOR = /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/;
const isColor = (value: unknown): value is string => typeof value === "string" && COLOR.test(value);
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "" && value.length <= MAX_TEXT_LENGTH;
const isDuration = (value: unknown): value is number => isTime(value) && value >= 1;

function inside(clip: TimelineClip, atMs: number): boolean {
  return clip.inMs < atMs && (clip.outMs === null || atMs < clip.outMs);
}

/** The style fields of text parameters, or null when one is invalid. */
function textStyle(p: Record<string, unknown>): Partial<TextStyle> | null {
  const style: Partial<TextStyle> = {};
  const checks: [keyof TextStyle, (value: unknown) => boolean][] = [
    ["x", isUnit],
    ["y", isUnit],
    ["size", (v) => typeof v === "number" && Number.isInteger(v) && v >= 8 && v <= 300],
    ["color", isColor],
    ["background", (v) => v === null || isColor(v)],
    ["align", (v) => v === "left" || v === "center" || v === "right"],
    ["bold", isBool],
    ["italic", isBool],
  ];
  for (const [key, check] of checks) {
    if (!has(p, key)) continue;
    if (!check(p[key])) return null;
    (style as Record<string, unknown>)[key] = p[key];
  }
  return style;
}

function newClip(p: Record<string, unknown>, clipId: string, inMs: number, outMs: number | null): TimelineClip {
  return {
    clipId,
    mediaId: p.media_id as string,
    track: p.track as number,
    startMs: p.start_ms as number,
    inMs,
    outMs,
    gainDb: 0,
    muted: false,
    mediaKind: null,
    transitionIn: null,
    transitionOut: null,
    effects: { ...NEUTRAL_GRADE },
    look: { ...NO_LOOK },
    keyframes: emptyKeyframes(),
  };
}

/**
 * Applies one operation like the backend replay: returns the new state and
 * whether it applied (an operation naming an unknown clip, reusing an id or
 * carrying invalid values changes nothing, like an ignored sequence).
 */
export function applyVideoOperation(state: TimelineState, operation: VideoOperationInput): { state: TimelineState; applied: boolean } {
  const p = operation.parameters ?? {};
  if (operation.type === "video.track_set") return applyTrackSet(state, p);
  if (operation.type.startsWith("video.text_") || operation.type === "video.subtitles_import") return applyText(state, operation.type, p);
  return applyClip(state, operation.type, p);
}

function applyTrackSet(state: TimelineState, p: Record<string, unknown>): { state: TimelineState; applied: boolean } {
  const unchanged = { state, applied: false };
  if (!isTrack(p.track) || (!has(p, "gain_db") && !has(p, "muted") && !has(p, "hidden"))) return unchanged;
  if ((has(p, "gain_db") && !isGain(p.gain_db)) || (has(p, "muted") && !isBool(p.muted)) || (has(p, "hidden") && !isBool(p.hidden))) return unchanged;
  const tracks = state.tracks.map((track) =>
    track.track !== p.track
      ? track
      : {
          ...track,
          ...(has(p, "gain_db") ? { gainDb: p.gain_db as number } : {}),
          ...(has(p, "muted") ? { muted: p.muted as boolean } : {}),
          ...(has(p, "hidden") ? { hidden: p.hidden as boolean } : {}),
        },
  );
  return { state: { ...state, tracks }, applied: true };
}

function applyText(state: TimelineState, type: string, p: Record<string, unknown>): { state: TimelineState; applied: boolean } {
  const unchanged = { state, applied: false };
  if (type === "video.subtitles_import") {
    const items = p.items;
    const replace = p.replace ?? false;
    if (!Array.isArray(items) || items.length > MAX_IMPORT_ITEMS || !isBool(replace) || (items.length === 0 && !replace)) return unchanged;
    const kept = replace ? state.texts.filter((text) => text.kind !== "subtitle") : [...state.texts];
    const added: TextLayer[] = [];
    for (const item of items as Record<string, unknown>[]) {
      if (!item || !isId(item.text_id) || !isTime(item.start_ms) || !isDuration(item.duration_ms) || !isText(item.text)) return unchanged;
      const textId = item.text_id;
      if (kept.some((text) => sameId(text.textId, textId)) || added.some((text) => sameId(text.textId, textId))) return unchanged;
      added.push({ textId, kind: "subtitle", startMs: item.start_ms, durationMs: item.duration_ms, text: item.text, ...TEXT_DEFAULTS.subtitle });
    }
    if (kept.length + added.length > MAX_TEXTS) return unchanged;
    return { state: withTexts(state, [...kept, ...added]), applied: true };
  }
  if (!isId(p.text_id)) return unchanged;
  const textId = p.text_id;
  const index = state.texts.findIndex((text) => sameId(text.textId, textId));
  const style = textStyle(p);
  if (style === null) return unchanged;
  if (type === "video.text_add") {
    const kind = p.kind ?? "title";
    if (index !== -1 || state.texts.length >= MAX_TEXTS || (kind !== "title" && kind !== "subtitle")) return unchanged;
    if (!isTime(p.start_ms) || !isDuration(p.duration_ms) || !isText(p.text)) return unchanged;
    const text: TextLayer = { textId, kind, startMs: p.start_ms, durationMs: p.duration_ms, text: p.text, ...TEXT_DEFAULTS[kind], ...style };
    return { state: withTexts(state, [...state.texts, text]), applied: true };
  }
  if (index === -1) return unchanged;
  const others = state.texts.filter((_, position) => position !== index);
  if (type === "video.text_remove") return { state: withTexts(state, others), applied: true };
  if (type === "video.text_update") {
    const fields = Object.keys(p).filter((key) => key !== "text_id");
    if (fields.length === 0) return unchanged;
    if ((has(p, "start_ms") && !isTime(p.start_ms)) || (has(p, "duration_ms") && !isDuration(p.duration_ms)) || (has(p, "text") && !isText(p.text))) return unchanged;
    const next: TextLayer = {
      ...state.texts[index],
      ...style,
      ...(has(p, "start_ms") ? { startMs: p.start_ms as number } : {}),
      ...(has(p, "duration_ms") ? { durationMs: p.duration_ms as number } : {}),
      ...(has(p, "text") ? { text: p.text as string } : {}),
    };
    return { state: withTexts(state, [...others, next]), applied: true };
  }
  return unchanged;
}

function parseKeyframes(property: KeyframeProperty, value: unknown): Keyframe[] | null {
  if (!Array.isArray(value) || value.length > MAX_KEYFRAMES) return null;
  const { min, max } = KEYFRAME_RANGES[property];
  const result: Keyframe[] = [];
  let previous = -1;
  for (const item of value as Record<string, unknown>[]) {
    if (!item || !isTime(item.at_ms) || typeof item.value !== "number" || !Number.isFinite(item.value)) return null;
    const easing = item.easing ?? "linear";
    if (easing !== "linear" && easing !== "ease") return null;
    if (item.at_ms <= previous || item.value < min || item.value > max) return null;
    previous = item.at_ms;
    result.push({ atMs: item.at_ms, value: item.value, easing });
  }
  return result;
}

function applyClip(state: TimelineState, type: string, p: Record<string, unknown>): { state: TimelineState; applied: boolean } {
  const unchanged = { state, applied: false };
  if (!isId(p.clip_id)) return unchanged;
  const clipId = p.clip_id;
  const index = state.clips.findIndex((clip) => sameId(clip.clipId, clipId));

  if (type === "video.clip_add") {
    if (index !== -1 || state.clips.length >= MAX_CLIPS) return unchanged;
    const inMs = p.in_ms ?? 0;
    const outMs = p.out_ms ?? null;
    if (!isId(p.media_id) || !isTrack(p.track) || !isTime(p.start_ms) || !isTime(inMs)) return unchanged;
    if (outMs !== null && (!isTime(outMs) || outMs <= inMs)) return unchanged;
    return { state: withClips(state, [...state.clips, newClip(p, clipId, inMs, outMs)]), applied: true };
  }
  if (index === -1) return unchanged;
  const clip = state.clips[index];
  const others = state.clips.filter((_, position) => position !== index);
  const replaceWith = (next: TimelineClip) => ({ state: withClips(state, [...others, next]), applied: true });

  switch (type) {
    case "video.clip_split": {
      const { at_ms: atMs, new_clip_id: newId } = p;
      if (!isId(newId) || sameId(newId, clipId) || !isTime(atMs) || atMs < 1) return unchanged;
      if (state.clips.some((item) => sameId(item.clipId, newId)) || state.clips.length >= MAX_CLIPS) return unchanged;
      if (!inside(clip, atMs)) return unchanged;
      const offset = atMs - clip.inMs;
      const before = emptyKeyframes() as Record<KeyframeProperty, Keyframe[]>;
      const after = emptyKeyframes() as Record<KeyframeProperty, Keyframe[]>;
      for (const property of KEYFRAME_PROPERTIES) {
        const parts = splitKeyframes(clip.keyframes[property], offset);
        before[property] = parts.before;
        after[property] = parts.after;
      }
      const second: TimelineClip = { ...clip, clipId: newId, startMs: clip.startMs + offset, inMs: atMs, transitionIn: null, keyframes: after };
      return { state: withClips(state, [...others, { ...clip, outMs: atMs, transitionOut: null, keyframes: before }, second]), applied: true };
    }
    case "video.clip_remove":
      return { state: withClips(state, others), applied: true };
    case "video.clip_trim": {
      const outMs = p.out_ms ?? null;
      if (!isTime(p.in_ms) || (outMs !== null && (!isTime(outMs) || outMs <= p.in_ms))) return unchanged;
      if (has(p, "start_ms") && !isTime(p.start_ms)) return unchanged;
      return replaceWith({ ...clip, inMs: p.in_ms, outMs, ...(has(p, "start_ms") ? { startMs: p.start_ms as number } : {}) });
    }
    case "video.clip_move": {
      if (!has(p, "track") && !has(p, "start_ms")) return unchanged;
      if ((has(p, "track") && !isTrack(p.track)) || (has(p, "start_ms") && !isTime(p.start_ms))) return unchanged;
      if (has(p, "track") && clip.mediaKind === "audio" && !isAudioTrack(p.track as number)) return unchanged;
      return replaceWith({
        ...clip,
        ...(has(p, "track") ? { track: p.track as number } : {}),
        ...(has(p, "start_ms") ? { startMs: p.start_ms as number } : {}),
      });
    }
    case "video.clip_volume": {
      if (!has(p, "gain_db") && !has(p, "muted")) return unchanged;
      if ((has(p, "gain_db") && !isGain(p.gain_db)) || (has(p, "muted") && !isBool(p.muted))) return unchanged;
      return replaceWith({
        ...clip,
        ...(has(p, "gain_db") ? { gainDb: p.gain_db as number } : {}),
        ...(has(p, "muted") ? { muted: p.muted as boolean } : {}),
      });
    }
    case "video.clip_transition": {
      const kind = p.kind;
      const duration = p.duration_ms ?? 0;
      if ((p.edge !== "in" && p.edge !== "out") || (kind !== "none" && kind !== "fade" && kind !== "crossfade")) return unchanged;
      if (typeof duration !== "number" || !Number.isInteger(duration) || duration < 0 || duration > MAX_TRANSITION_MS) return unchanged;
      if (kind !== "none" && duration < 1) return unchanged;
      const value: Transition | null = kind === "none" ? null : { kind, durationMs: duration };
      return replaceWith({ ...clip, ...(p.edge === "in" ? { transitionIn: value } : { transitionOut: value }) });
    }
    case "video.clip_effects": {
      const fields = GRADE_FIELDS.filter((field) => has(p, field));
      if (fields.length === 0 || fields.some((field) => !isGrade(p[field]))) return unchanged;
      const effects = { ...clip.effects };
      for (const field of fields) effects[field] = p[field] as number;
      return replaceWith({ ...clip, effects });
    }
    case "video.clip_look": {
      const hasLut = has(p, "lut");
      const hasIntensity = has(p, "intensity");
      if (!hasLut && !hasIntensity) return unchanged;
      const table = hasLut ? parseLookTable(p.lut) : undefined;
      if (hasLut && table === undefined) return unchanged;
      const intensity = p.intensity;
      if (hasIntensity && (typeof intensity !== "number" || !Number.isFinite(intensity) || intensity < 0 || intensity > 100)) return unchanged;
      const look = { ...clip.look };
      if (hasLut) Object.assign(look, table ?? { name: null, size: 0, data: null });
      if (hasIntensity) look.intensity = intensity as number;
      return replaceWith({ ...clip, look });
    }
    case "video.clip_keyframes": {
      const property = p.property as KeyframeProperty;
      if (!KEYFRAME_PROPERTIES.includes(property)) return unchanged;
      const keyframes = parseKeyframes(property, p.keyframes);
      if (!keyframes) return unchanged;
      return replaceWith({ ...clip, keyframes: { ...clip.keyframes, [property]: keyframes } });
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

/** End of the last clip or text, 0 when empty, null when a clip's end is unknown (like the backend's duration_ms). */
export function timelineDuration(state: TimelineState, durations: MediaDurations): number | null {
  let end = (state.texts ?? []).reduce((max, text) => Math.max(max, text.startMs + text.durationMs), 0);
  for (const clip of state.clips) {
    const clipEndMs = clipEnd(clip, durations);
    if (clipEndMs === null) return null;
    end = Math.max(end, clipEndMs);
  }
  return end;
}

/** End of the drawn content (unknown lengths count as UNKNOWN_LENGTH_MS). */
export function displayEnd(state: TimelineState, durations: MediaDurations): number {
  const textEnd = (state.texts ?? []).reduce((max, text) => Math.max(max, text.startMs + text.durationMs), 0);
  return state.clips.reduce((end, clip) => Math.max(end, clipSpan(clip, durations).end), textEnd);
}

/** Point of the clip's source shown at timeline time `timeMs`. */
export function sourceTimeAt(clip: TimelineClip, timeMs: number): number {
  return clip.inMs + (timeMs - clip.startMs);
}

/**
 * Tracks to show, top to bottom: the used video tracks plus one empty (at
 * least 2), then the used audio tracks plus one empty (at least 1).
 */
export function visibleTracks(state: TimelineState, { extra }: { extra?: number | null } = {}): number[] {
  let highVideo = -1;
  let highAudio = FIRST_AUDIO_TRACK - 1;
  const consider = (track: number) => {
    if (isAudioTrack(track)) highAudio = Math.max(highAudio, track);
    else highVideo = Math.max(highVideo, track);
  };
  state.clips.forEach((clip) => consider(clip.track));
  (state.tracks ?? []).forEach((track) => (track.muted || track.hidden || track.gainDb !== 0) && consider(track.track));
  if (extra !== null && extra !== undefined) consider(extra);
  const videoCount = Math.min(VIDEO_TRACKS, Math.max(2, highVideo + 2));
  const audioCount = Math.min(TRACK_COUNT - FIRST_AUDIO_TRACK, Math.max(1, highAudio - FIRST_AUDIO_TRACK + 2));
  return [...Array.from({ length: videoCount }, (_, index) => index), ...Array.from({ length: audioCount }, (_, index) => FIRST_AUDIO_TRACK + index)];
}

/** "V1".."V8", "A1".."A8". */
export function trackLabel(track: number): string {
  return isAudioTrack(track) ? `A${track - FIRST_AUDIO_TRACK + 1}` : `V${track + 1}`;
}

/** Spoken name of a track ("video track 1", "audio track 2"). */
export function trackName(track: number): string {
  return isAudioTrack(track) ? `audio track ${track - FIRST_AUDIO_TRACK + 1}` : `video track ${track + 1}`;
}

/** Kind of a clip's media: from the server, else from the library's content type, else video. */
export function clipMediaKind(clip: Pick<TimelineClip, "mediaKind">, contentType?: string | null): MediaKind {
  if (clip.mediaKind) return clip.mediaKind;
  return contentType?.toLowerCase().startsWith("audio/") ? "audio" : "video";
}

/** The tracks a clip of this media kind may go on. */
export function allowedTrack(kind: MediaKind, track: number): boolean {
  return kind === "video" || isAudioTrack(track);
}

// --- Playback ----------------------------------------------------------------

export interface PlaybackPoint {
  /** The clip shown at that time (the top-most visible video track wins; on one track the later start wins), or null for a gap. */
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
    if (isAudioTrack(clip.track) || clip.mediaKind === "audio" || state.tracks[clip.track]?.hidden) continue;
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

/**
 * Clip moved to `startMs` / `track`, clamped to the timeline (0..24 h, tracks
 * 0..15); an audio media stays on the audio tracks.
 */
export function clampMove(clip: TimelineClip, durations: MediaDurations, startMs: number, track: number, kind: MediaKind = clipMediaKind(clip)): { startMs: number; track: number } {
  const length = clipLength(clip, durations) ?? 0;
  return {
    startMs: clamp(Math.round(startMs), 0, Math.max(0, MAX_TIME_MS - length)),
    track: clamp(Math.round(track), kind === "audio" ? FIRST_AUDIO_TRACK : 0, TRACK_COUNT - 1),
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

/**
 * Where a new clip goes: at the end of the preferred track, else on the first
 * empty track at the playhead (video media on video tracks, audio media on audio tracks).
 */
export function placeNewClip(
  state: TimelineState,
  durations: MediaDurations,
  { track = 0, playheadMs = 0, kind = "video" }: { track?: number; playheadMs?: number; kind?: MediaKind } = {},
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
  const audio = kind === "audio";
  const low = audio ? FIRST_AUDIO_TRACK : 0;
  const high = audio ? TRACK_COUNT - 1 : VIDEO_TRACKS - 1;
  const preferred = clamp(track, low, high);
  const end = knownEnd(preferred);
  if (end !== null) return { track: preferred, startMs: Math.min(end, MAX_TIME_MS) };
  for (let index = low; index <= high; index += 1) {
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
export function previewVolume(clip: Pick<TimelineClip, "gainDb" | "muted">, track?: Pick<TrackSettings, "gainDb" | "muted">): number {
  if (clip.muted || track?.muted) return 0;
  return clamp(dbToGain(clip.gainDb + (track?.gainDb ?? 0)), 0, 1);
}

/** Linear gain of a clip's sound on its track (WebAudio may go above 1), 0 when muted. */
export function mixGain(clip: Pick<TimelineClip, "gainDb" | "muted">, track?: Pick<TrackSettings, "gainDb" | "muted">): number {
  if (clip.muted || track?.muted) return 0;
  return dbToGain(clip.gainDb + (track?.gainDb ?? 0));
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
