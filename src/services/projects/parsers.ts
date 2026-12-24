import {
  PROJECT_KINDS,
  type Project,
  type ProjectOperation,
  type ProjectOperationPage,
  type ProjectPage,
  type ProjectVersion,
  type ProjectVersionPage,
} from "@/types/projects";
import type { AudioState } from "@/types/audio";
import type { PhotoState } from "@/types/photo";
import type { VideoClipState, VideoKeyframeState, VideoState, VideoTextState, VideoTrackState, VideoTransitionState } from "@/types/video";

/**
 * Runtime validation of the projects API payloads. Each parser throws on an
 * unexpected shape; the API client turns that into an `invalid_response` error.
 */
type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

function invalid(what: string): never {
  throw new TypeError(`Invalid ${what}`);
}

export function parseProject(body: unknown): Project {
  if (
    !isRecord(body) ||
    !isNonEmptyString(body.id) ||
    typeof body.name !== "string" ||
    !(PROJECT_KINDS as readonly unknown[]).includes(body.kind) ||
    !isTimestamp(body.created_at) ||
    !isTimestamp(body.updated_at) ||
    !isCount(body.version) ||
    !isCount(body.head_sequence) ||
    !(body.deleted_at === null || body.deleted_at === undefined || isTimestamp(body.deleted_at))
  ) {
    invalid("project");
  }
  return {
    id: body.id,
    name: body.name,
    kind: body.kind as Project["kind"],
    created_at: body.created_at,
    updated_at: body.updated_at,
    version: body.version,
    head_sequence: body.head_sequence,
    deleted_at: (body.deleted_at as string | null | undefined) ?? null,
  };
}

export function parseOperation(body: unknown): ProjectOperation {
  if (
    !isRecord(body) ||
    !isNonEmptyString(body.id) ||
    !isNonEmptyString(body.project_id) ||
    !isCount(body.sequence) ||
    !isNonEmptyString(body.type) ||
    !isRecord(body.parameters) ||
    !isNonEmptyString(body.client_operation_id) ||
    !(body.author_device === null || body.author_device === undefined || typeof body.author_device === "string") ||
    !isTimestamp(body.created_at)
  ) {
    invalid("operation");
  }
  return {
    id: body.id,
    project_id: body.project_id,
    sequence: body.sequence,
    type: body.type,
    parameters: body.parameters,
    client_operation_id: body.client_operation_id,
    author_device: (body.author_device as string | null | undefined) ?? null,
    created_at: body.created_at,
  };
}

export function parseVersion(body: unknown): ProjectVersion {
  if (
    !isRecord(body) ||
    !isNonEmptyString(body.id) ||
    !isNonEmptyString(body.project_id) ||
    typeof body.name !== "string" ||
    !isCount(body.sequence) ||
    !isTimestamp(body.created_at)
  ) {
    invalid("version");
  }
  return {
    id: body.id,
    project_id: body.project_id,
    name: body.name,
    sequence: body.sequence,
    created_at: body.created_at,
  };
}

function parsePage<T>(body: unknown, parseItem: (item: unknown) => T, what: string): { items: T[]; next_cursor: string | null } {
  if (
    !isRecord(body) ||
    !Array.isArray(body.items) ||
    !(body.next_cursor === null || body.next_cursor === undefined || isNonEmptyString(body.next_cursor))
  ) {
    invalid(what);
  }
  return { items: body.items.map(parseItem), next_cursor: (body.next_cursor as string | null | undefined) ?? null };
}

export const parseProjectPage = (body: unknown): ProjectPage => parsePage(body, parseProject, "project page");
export const parseOperationPage = (body: unknown): ProjectOperationPage =>
  parsePage(body, parseOperation, "operation page");
export const parseVersionPage = (body: unknown): ProjectVersionPage => parsePage(body, parseVersion, "version page");

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isSequenceList(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isCount);
}

const ADJUST_KEYS = [
  "exposure",
  "contrast",
  "highlights",
  "shadows",
  "whites",
  "blacks",
  "temperature",
  "tint",
  "vibrance",
  "saturation",
] as const satisfies readonly (keyof PhotoState["adjust"])[];

const PHOTO_CURVE_CHANNELS = ["rgb", "red", "green", "blue"] as const;
const PHOTO_HSL_RANGES = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"] as const;

function numberFields<K extends string>(value: unknown, keys: readonly K[], defaults: Record<K, number>): Record<K, number> {
  if (value === undefined) return { ...defaults };
  if (!isRecord(value) || !keys.every((key) => isFiniteNumber(value[key]))) invalid("photo state");
  return Object.fromEntries(keys.map((key) => [key, value[key] as number])) as Record<K, number>;
}

function parseCurve(value: unknown): number[][] {
  if (!Array.isArray(value) || value.length < 2) invalid("photo state");
  return value.map((point) => {
    if (!Array.isArray(point) || point.length !== 2 || !point.every((v) => isFiniteNumber(v))) invalid("photo state");
    return [point[0] as number, point[1] as number];
  });
}

/**
 * The advanced parts of the photo state (curves, levels, hsl, detail,
 * vignette). Missing parts (a server older than these operations) read as
 * neutral; present but malformed parts are refused.
 */
function parsePhotoLayers(value: unknown): PhotoState["layers"] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) invalid("photo state");
  return value.map((layer) => {
    if (!isRecord(layer) || !isNonEmptyString(layer.id) || typeof layer.name !== "string" || typeof layer.visible !== "boolean" || !isFiniteNumber(layer.opacity)) {
      invalid("photo state");
    }
    const mask = layer.mask;
    if (!isRecord(mask) || !["full", "brush", "linear", "radial"].includes(mask.kind as string) || typeof mask.invert !== "boolean" || !Array.isArray(mask.strokes)) {
      invalid("photo state");
    }
    const box = <K extends string>(part: unknown, keys: readonly K[]) =>
      part === null || part === undefined ? null : numberFields(part, keys, {} as Record<K, number>);
    return {
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      opacity: layer.opacity,
      adjust: numberFields(layer.adjust, ADJUST_KEYS, Object.fromEntries(ADJUST_KEYS.map((key) => [key, 0])) as Record<(typeof ADJUST_KEYS)[number], number>),
      mask: {
        kind: mask.kind as PhotoState["layers"][number]["mask"]["kind"],
        invert: mask.invert,
        linear: box(mask.linear, ["x1", "y1", "x2", "y2"] as const),
        radial: box(mask.radial, ["cx", "cy", "rx", "ry", "feather"] as const),
        strokes: mask.strokes.map((stroke) => {
          if (!isRecord(stroke) || (stroke.mode !== "paint" && stroke.mode !== "erase") || !Array.isArray(stroke.points)) invalid("photo state");
          const numbers = numberFields(stroke, ["size", "hardness", "flow"] as const, { size: 0, hardness: 0, flow: 0 });
          return { mode: stroke.mode, ...numbers, points: stroke.points.map((point) => parseCurve([point, point])[0]) };
        }),
      },
    };
  });
}

const GRADE_WHEELS = ["shadows", "midtones", "highlights"] as const;

/** Colour wheels (photo.grade); missing reads as neutral. */
function parsePhotoGrade(value: unknown): PhotoState["grade"] {
  if (value !== undefined && !isRecord(value)) invalid("photo state");
  const grade = (value ?? {}) as UnknownRecord;
  const wheel = (part: unknown) => numberFields(part, ["hue", "amount", "luminance"] as const, { hue: 0, amount: 0, luminance: 0 });
  return {
    shadows: wheel(grade.shadows),
    midtones: wheel(grade.midtones),
    highlights: wheel(grade.highlights),
    balance: isFiniteNumber(grade.balance) ? grade.balance : 0,
  };
}

/** A lookup table (photo.lut, or a video clip's look); missing reads as none. */
function parsePhotoLut(value: unknown): PhotoState["lut"] {
  if (value === undefined || value === null) return { name: null, size: 0, data: null, intensity: 100 };
  if (!isRecord(value)) invalid("photo state");
  const intensity = isFiniteNumber(value.intensity) ? value.intensity : 100;
  if (value.data === null || value.data === undefined) return { name: null, size: 0, data: null, intensity };
  if (typeof value.data !== "string" || typeof value.name !== "string" || !isCount(value.size)) invalid("photo state");
  return { name: value.name, size: value.size, data: value.data, intensity };
}

function parsePhotoAdvanced(body: UnknownRecord): Pick<PhotoState, "curves" | "levels" | "hsl" | "detail" | "vignette" | "grade" | "lut" | "layers"> {
  const identity = () => [
    [0, 0],
    [255, 255],
  ];
  const curves = body.curves;
  if (curves !== undefined && !isRecord(curves)) invalid("photo state");
  const hsl = body.hsl;
  if (hsl !== undefined && !isRecord(hsl)) invalid("photo state");
  const hslFields = ["hue", "saturation", "luminance"] as const;
  return {
    curves: Object.fromEntries(
      PHOTO_CURVE_CHANNELS.map((channel) => [channel, curves === undefined ? identity() : parseCurve((curves as UnknownRecord)[channel])]),
    ) as PhotoState["curves"],
    levels: numberFields(body.levels, ["black", "white", "gamma", "output_black", "output_white"], { black: 0, white: 255, gamma: 1, output_black: 0, output_white: 255 }),
    hsl: Object.fromEntries(
      PHOTO_HSL_RANGES.map((name) => [name, numberFields(hsl === undefined ? undefined : (hsl as UnknownRecord)[name], hslFields, { hue: 0, saturation: 0, luminance: 0 })]),
    ) as PhotoState["hsl"],
    detail: numberFields(body.detail, ["sharpness", "clarity"], { sharpness: 0, clarity: 0 }),
    vignette: numberFields(body.vignette, ["amount", "midpoint", "feather", "roundness"], { amount: 0, midpoint: 50, feather: 50, roundness: 0 }),
    grade: parsePhotoGrade(body.grade),
    lut: parsePhotoLut(body.lut),
    layers: parsePhotoLayers(body.layers),
  };
}

/** GET /api/v1/projects/{id}/photo-state (schema_version 1; unknown extra fields are ignored). */
export function parsePhotoState(body: unknown): PhotoState {
  if (
    !isRecord(body) ||
    !isCount(body.schema_version) ||
    !isNonEmptyString(body.project_id) ||
    !isCount(body.head_sequence) ||
    !(body.source_media_id === null || isNonEmptyString(body.source_media_id)) ||
    !isRecord(body.adjust) ||
    !isRecord(body.crop) ||
    !isRecord(body.rotation) ||
    !isRecord(body.flip) ||
    !isSequenceList(body.applied_sequences) ||
    !isSequenceList(body.ignored_sequences)
  ) {
    invalid("photo state");
  }
  const { adjust, crop, rotation, flip } = body;
  if (
    !ADJUST_KEYS.every((key) => isFiniteNumber(adjust[key])) ||
    !["x", "y", "width", "height"].every((key) => isFiniteNumber(crop[key])) ||
    !(crop.aspect_ratio === null || crop.aspect_ratio === undefined || typeof crop.aspect_ratio === "string") ||
    !isCount(rotation.quarter_turns) ||
    !isFiniteNumber(rotation.angle) ||
    typeof flip.horizontal !== "boolean" ||
    typeof flip.vertical !== "boolean"
  ) {
    invalid("photo state");
  }
  return {
    schema_version: body.schema_version,
    project_id: body.project_id,
    head_sequence: body.head_sequence,
    source_media_id: body.source_media_id as string | null,
    adjust: Object.fromEntries(ADJUST_KEYS.map((key) => [key, adjust[key] as number])) as PhotoState["adjust"],
    crop: {
      x: crop.x as number,
      y: crop.y as number,
      width: crop.width as number,
      height: crop.height as number,
      aspect_ratio: (crop.aspect_ratio as string | null | undefined) ?? null,
    },
    rotation: { quarter_turns: rotation.quarter_turns, angle: rotation.angle },
    flip: { horizontal: flip.horizontal, vertical: flip.vertical },
    ...parsePhotoAdvanced(body),
    applied_sequences: body.applied_sequences,
    ignored_sequences: body.ignored_sequences,
  };
}

function isTimeMs(value: unknown): value is number {
  return isCount(value);
}

const isNullableCount = (value: unknown): value is number | null => value === null || isCount(value);

function parseVideoClip(body: unknown): VideoClipState {
  if (
    !isRecord(body) ||
    !isNonEmptyString(body.clip_id) ||
    !isNonEmptyString(body.media_id) ||
    !isCount(body.track) ||
    !isCount(body.start_ms) ||
    !isCount(body.in_ms) ||
    !isNullableCount(body.out_ms) ||
    !(body.duration_ms === undefined || isNullableCount(body.duration_ms)) ||
    !(body.end_ms === undefined || isNullableCount(body.end_ms)) ||
    !(body.gain_db === undefined || isFiniteNumber(body.gain_db)) ||
    !(body.muted === undefined || typeof body.muted === "boolean")
  ) {
    invalid("video clip");
  }
  const duration = body.out_ms === null ? null : (body.out_ms as number) - body.in_ms;
  return {
    clip_id: body.clip_id,
    media_id: body.media_id,
    track: body.track,
    start_ms: body.start_ms,
    in_ms: body.in_ms,
    out_ms: body.out_ms as number | null,
    duration_ms: (body.duration_ms as number | null | undefined) ?? duration,
    end_ms: (body.end_ms as number | null | undefined) ?? (duration === null ? null : body.start_ms + duration),
    gain_db: (body.gain_db as number | undefined) ?? 0,
    muted: (body.muted as boolean | undefined) ?? false,
    media_kind: body.media_kind === "video" || body.media_kind === "audio" ? body.media_kind : null,
    transition_in: parseVideoTransition(body.transition_in),
    transition_out: parseVideoTransition(body.transition_out),
    effects: parseVideoEffects(body.effects),
    look: parsePhotoLut(body.look),
    keyframes: parseVideoKeyframes(body.keyframes),
  };
}

// Fields added to the video state after its first version: optional, checked when present.

function parseVideoTransition(body: unknown): VideoTransitionState | null {
  if (body === undefined || body === null) return null;
  if (!isRecord(body) || (body.kind !== "fade" && body.kind !== "crossfade") || !isCount(body.duration_ms) || body.duration_ms < 1) invalid("video transition");
  return { kind: body.kind, duration_ms: body.duration_ms };
}

function parseVideoEffects(body: unknown): VideoClipState["effects"] {
  const effects = { brightness: 0, contrast: 0, saturation: 0, temperature: 0 };
  if (body === undefined || body === null) return effects;
  if (!isRecord(body)) invalid("video effects");
  for (const key of Object.keys(effects) as (keyof typeof effects)[]) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || value < -100 || value > 100) invalid("video effects");
    effects[key] = value;
  }
  return effects;
}

function parseVideoKeyframes(body: unknown): VideoClipState["keyframes"] {
  const result: VideoClipState["keyframes"] = { opacity: [], scale: [], x: [], y: [] };
  if (body === undefined || body === null) return result;
  if (!isRecord(body)) invalid("video keyframes");
  for (const key of ["opacity", "scale", "x", "y"] as const) {
    const items = body[key];
    if (items === undefined) continue;
    if (!Array.isArray(items)) invalid("video keyframes");
    result[key] = items.map((item): VideoKeyframeState => {
      if (!isRecord(item) || !isCount(item.at_ms) || !isFiniteNumber(item.value) || !(item.easing === undefined || item.easing === "linear" || item.easing === "ease")) {
        invalid("video keyframe");
      }
      return { at_ms: item.at_ms, value: item.value, easing: item.easing ?? "linear" };
    });
  }
  return result;
}

function parseVideoTrack(body: unknown): VideoTrackState {
  if (
    !isRecord(body) ||
    !isCount(body.track) ||
    (body.kind !== "video" && body.kind !== "audio") ||
    !(body.gain_db === undefined || isFiniteNumber(body.gain_db)) ||
    !(body.muted === undefined || typeof body.muted === "boolean") ||
    !(body.hidden === undefined || typeof body.hidden === "boolean")
  ) {
    invalid("video track");
  }
  return { track: body.track, kind: body.kind, gain_db: (body.gain_db as number | undefined) ?? 0, muted: body.muted === true, hidden: body.hidden === true };
}

const isUnitNumber = (value: unknown): value is number => isFiniteNumber(value) && value >= 0 && value <= 1;
const isColorString = (value: unknown): value is string => typeof value === "string" && /^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/.test(value);

function parseVideoText(body: unknown): VideoTextState {
  if (
    !isRecord(body) ||
    !isNonEmptyString(body.text_id) ||
    (body.kind !== "title" && body.kind !== "subtitle") ||
    !isCount(body.start_ms) ||
    !isCount(body.duration_ms) ||
    typeof body.text !== "string" ||
    !isUnitNumber(body.x) ||
    !isUnitNumber(body.y) ||
    !isCount(body.size) ||
    !isColorString(body.color) ||
    !(body.background === null || isColorString(body.background)) ||
    (body.align !== "left" && body.align !== "center" && body.align !== "right") ||
    typeof body.bold !== "boolean" ||
    typeof body.italic !== "boolean"
  ) {
    invalid("video text");
  }
  return {
    text_id: body.text_id,
    kind: body.kind,
    start_ms: body.start_ms,
    duration_ms: body.duration_ms,
    end_ms: body.start_ms + body.duration_ms,
    text: body.text,
    x: body.x,
    y: body.y,
    size: body.size,
    color: body.color,
    background: body.background as string | null,
    align: body.align,
    bold: body.bold,
    italic: body.italic,
  };
}

/** GET /api/v1/projects/{id}/video-state (schema_version 1; unknown extra fields are ignored). */
export function parseVideoState(body: unknown): VideoState {
  if (
    !isRecord(body) ||
    !isCount(body.schema_version) ||
    !isNonEmptyString(body.project_id) ||
    !isCount(body.head_sequence) ||
    !Array.isArray(body.clips) ||
    !isNullableCount(body.duration_ms) ||
    !isSequenceList(body.applied_sequences) ||
    !isSequenceList(body.ignored_sequences) ||
    !(body.tracks === undefined || Array.isArray(body.tracks)) ||
    !(body.texts === undefined || Array.isArray(body.texts))
  ) {
    invalid("video state");
  }
  return {
    schema_version: body.schema_version,
    project_id: body.project_id,
    head_sequence: body.head_sequence,
    clips: body.clips.map(parseVideoClip),
    tracks: ((body.tracks as unknown[] | undefined) ?? []).map(parseVideoTrack),
    texts: ((body.texts as unknown[] | undefined) ?? []).map(parseVideoText),
    duration_ms: body.duration_ms,
    applied_sequences: body.applied_sequences,
    ignored_sequences: body.ignored_sequences,
  };
}

/** GET /api/v1/projects/{id}/audio-state (schema_version 1; unknown extra fields are ignored). */
export function parseAudioState(body: unknown): AudioState {
  if (
    !isRecord(body) ||
    !isCount(body.schema_version) ||
    !isNonEmptyString(body.project_id) ||
    !isCount(body.head_sequence) ||
    !(body.source_media_id === null || isNonEmptyString(body.source_media_id)) ||
    !isFiniteNumber(body.gain_db) ||
    !isRecord(body.fade) ||
    !isRecord(body.trim) ||
    !Array.isArray(body.regions) ||
    !isSequenceList(body.applied_sequences) ||
    !isSequenceList(body.ignored_sequences)
  ) {
    invalid("audio state");
  }
  const { fade, trim } = body;
  if (
    !isTimeMs(fade.fade_in_ms) ||
    !isTimeMs(fade.fade_out_ms) ||
    !isTimeMs(trim.in_ms) ||
    !(trim.out_ms === null || trim.out_ms === undefined || isTimeMs(trim.out_ms))
  ) {
    invalid("audio state");
  }
  const regions = body.regions.map((region: unknown) => {
    if (
      !isRecord(region) ||
      !isNonEmptyString(region.region_id) ||
      !isTimeMs(region.start_ms) ||
      !isTimeMs(region.end_ms) ||
      !(region.label === null || region.label === undefined || typeof region.label === "string")
    ) {
      invalid("audio region");
    }
    return {
      region_id: region.region_id,
      start_ms: region.start_ms,
      end_ms: region.end_ms,
      label: (region.label as string | null | undefined) ?? null,
    };
  });
  return {
    schema_version: body.schema_version,
    project_id: body.project_id,
    head_sequence: body.head_sequence,
    source_media_id: body.source_media_id as string | null,
    gain_db: body.gain_db,
    fade: { fade_in_ms: fade.fade_in_ms, fade_out_ms: fade.fade_out_ms },
    trim: { in_ms: trim.in_ms, out_ms: (trim.out_ms as number | null | undefined) ?? null },
    regions,
    ...parseAudioMix(body),
    applied_sequences: body.applied_sequences,
    ignored_sequences: body.ignored_sequences,
  };
}

type AudioMixFields = Pick<AudioState, "tracks" | "clips" | "master">;
const EQ_TYPES = new Set(["highpass", "lowshelf", "peaking", "highshelf", "lowpass"]);
const optionalNumber = (value: unknown, fallback: number): number => (value === undefined ? fallback : isFiniteNumber(value) ? value : invalid("audio mix"));

function numbers<K extends string, O extends string = never>(value: unknown, required: readonly K[], optional: Record<O, number> = {} as Record<O, number>): Record<K | O, number> {
  if (!isRecord(value)) invalid("audio mix");
  const result = {} as Record<K | O, number>;
  for (const key of required) {
    if (!isFiniteNumber(value[key])) invalid("audio mix");
    result[key] = value[key] as number;
  }
  for (const [key, fallback] of Object.entries(optional) as [O, number][]) result[key] = optionalNumber(value[key], fallback);
  return result;
}

/** The multitrack mix of an audio state; a state without it (older backend) has an empty mix. */
function parseAudioMix(body: UnknownRecord): AudioMixFields {
  const tracks = body.tracks === undefined ? [] : Array.isArray(body.tracks) ? body.tracks : invalid("audio tracks");
  const clips = body.clips === undefined ? [] : Array.isArray(body.clips) ? body.clips : invalid("audio clips");
  return {
    tracks: tracks.map((track: unknown) => {
      if (
        !isRecord(track) ||
        !isNonEmptyString(track.track_id) ||
        !(track.name === null || track.name === undefined || typeof track.name === "string") ||
        !isCount(track.position) ||
        !isFiniteNumber(track.gain_db) ||
        !isFiniteNumber(track.pan) ||
        typeof track.muted !== "boolean" ||
        typeof track.solo !== "boolean"
      ) {
        invalid("audio track");
      }
      const effects = isRecord(track.effects) ? track.effects : {};
      const eq = effects.eq === undefined ? [] : Array.isArray(effects.eq) ? effects.eq : invalid("audio effects");
      return {
        track_id: track.track_id,
        name: (track.name as string | null | undefined) ?? null,
        position: track.position,
        gain_db: track.gain_db,
        pan: track.pan,
        muted: track.muted,
        solo: track.solo,
        effects: {
          eq: eq.map((band: unknown) => {
            if (!isRecord(band) || typeof band.type !== "string" || !EQ_TYPES.has(band.type)) invalid("audio EQ band");
            return { type: band.type as AudioState["tracks"][number]["effects"]["eq"][number]["type"], ...numbers(band, ["frequency_hz"], { gain_db: 0, q: 0.71 }) };
          }),
          compressor:
            effects.compressor === null || effects.compressor === undefined
              ? null
              : numbers(effects.compressor, ["threshold_db", "ratio", "attack_ms", "release_ms"], { knee_db: 6, makeup_db: 0 }),
          reverb: effects.reverb === null || effects.reverb === undefined ? null : numbers(effects.reverb, ["mix", "decay_s"], { pre_delay_ms: 0 }),
        },
      };
    }),
    clips: clips.map((clip: unknown) => {
      if (
        !isRecord(clip) ||
        !isNonEmptyString(clip.clip_id) ||
        !isNonEmptyString(clip.track_id) ||
        !isNonEmptyString(clip.media_id) ||
        !isTimeMs(clip.start_ms) ||
        !isTimeMs(clip.in_ms) ||
        !isTimeMs(clip.out_ms)
      ) {
        invalid("audio clip");
      }
      return {
        clip_id: clip.clip_id,
        track_id: clip.track_id,
        media_id: clip.media_id,
        start_ms: clip.start_ms,
        in_ms: clip.in_ms,
        out_ms: clip.out_ms,
        gain_db: optionalNumber(clip.gain_db, 0),
        fade_in_ms: clip.fade_in_ms === undefined ? 0 : isTimeMs(clip.fade_in_ms) ? clip.fade_in_ms : invalid("audio clip"),
        fade_out_ms: clip.fade_out_ms === undefined ? 0 : isTimeMs(clip.fade_out_ms) ? clip.fade_out_ms : invalid("audio clip"),
      };
    }),
    master: (() => {
      if (body.master === undefined) return { gain_db: 0, limiter: null };
      if (!isRecord(body.master)) invalid("audio master");
      const limiter = body.master.limiter;
      return {
        gain_db: optionalNumber(body.master.gain_db, 0),
        limiter: limiter === null || limiter === undefined ? null : numbers(limiter, ["ceiling_db"], { release_ms: 100 }),
      };
    })(),
  };
}
