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
import type { VideoClipState, VideoState } from "@/types/video";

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
    !isSequenceList(body.ignored_sequences)
  ) {
    invalid("video state");
  }
  return {
    schema_version: body.schema_version,
    project_id: body.project_id,
    head_sequence: body.head_sequence,
    clips: body.clips.map(parseVideoClip),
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
