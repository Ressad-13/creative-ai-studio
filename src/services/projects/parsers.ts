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
    applied_sequences: body.applied_sequences,
    ignored_sequences: body.ignored_sequences,
  };
}
