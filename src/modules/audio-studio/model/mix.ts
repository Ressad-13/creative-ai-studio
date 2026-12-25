import type { AudioState } from "@/types/audio";

/**
 * Multitrack mix of an audio project (additive part of the audio contract v1,
 * backend/app/schemas/operations_audio.py): tracks with volume, pan, mute and
 * solo, clips placed on their timeline (a range of a media at a position),
 * the effect chain of each track and the master bus.
 *
 * Pure: validation with the backend rules, how each mix operation changes the
 * mix, the difference between two mixes as operations and the editing helpers
 * (split, join, assemble, move). Tracks and clips are named by client UUIDs.
 * Times are integers in milliseconds.
 */
export const MAX_TRACKS = 16;
export const MAX_CLIPS = 500;
export const MAX_TRACK_NAME_LENGTH = 60;
export const MAX_EQ_BANDS = 6;
export const MIX_GAIN_DB_RANGE = { min: -60, max: 12 } as const;
export const MASTER_GAIN_DB_RANGE = { min: -24, max: 24 } as const;
const MAX_TIME_MS = 24 * 60 * 60 * 1000;
const MAX_FADE_MS = 10 * 60 * 1000;

export type EqBandType = "highpass" | "lowshelf" | "peaking" | "highshelf" | "lowpass";
export const EQ_BAND_TYPES: readonly EqBandType[] = ["highpass", "lowshelf", "peaking", "highshelf", "lowpass"];

export interface EqBand {
  type: EqBandType;
  frequencyHz: number;
  /** Used by the shelf and peaking bands. */
  gainDb: number;
  q: number;
}

export interface CompressorSettings {
  thresholdDb: number;
  ratio: number;
  attackMs: number;
  releaseMs: number;
  kneeDb: number;
  makeupDb: number;
}

export interface ReverbSettings {
  /** 0 = dry only, 1 = wet only. */
  mix: number;
  decayS: number;
  preDelayMs: number;
}

export interface TrackEffects {
  eq: EqBand[];
  compressor: CompressorSettings | null;
  reverb: ReverbSettings | null;
}

export interface MixTrack {
  id: string;
  name: string | null;
  position: number;
  gainDb: number;
  /** -1 (left) .. 1 (right). */
  pan: number;
  muted: boolean;
  solo: boolean;
  effects: TrackEffects;
}

export interface MixClip {
  id: string;
  trackId: string;
  mediaId: string;
  /** Position on the timeline. */
  startMs: number;
  /** Range [inMs, outMs) of the media. */
  inMs: number;
  outMs: number;
  gainDb: number;
  fadeInMs: number;
  fadeOutMs: number;
}

export interface LimiterSettings {
  ceilingDb: number;
  releaseMs: number;
}

export interface MasterSettings {
  gainDb: number;
  limiter: LimiterSettings | null;
}

export interface AudioMix {
  /** Ordered by position, then id. */
  tracks: MixTrack[];
  /** Ordered by start, then id. */
  clips: MixClip[];
  master: MasterSettings;
}

export type MixOperationType =
  | "audio.track_set"
  | "audio.track_remove"
  | "audio.clip_set"
  | "audio.clip_remove"
  | "audio.track_effects"
  | "audio.master";

export const MIX_OPERATION_TYPES: readonly MixOperationType[] = [
  "audio.track_set",
  "audio.track_effects",
  "audio.clip_remove",
  "audio.clip_set",
  "audio.track_remove",
  "audio.master",
];

type Parameters = Record<string, unknown>;
export interface MixOperationInput {
  type: MixOperationType;
  parameters: Parameters;
}

export function isMixOperationType(type: string): type is MixOperationType {
  return (MIX_OPERATION_TYPES as readonly string[]).includes(type);
}

export function emptyEffects(): TrackEffects {
  return { eq: [], compressor: null, reverb: null };
}

export function emptyMix(): AudioMix {
  return { tracks: [], clips: [], master: { gainDb: 0, limiter: null } };
}

export function isEmptyMix(mix: AudioMix): boolean {
  return mix.tracks.length === 0 && mix.clips.length === 0 && mix.master.gainDb === 0 && mix.master.limiter === null;
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const sortTracks = (tracks: readonly MixTrack[]) => [...tracks].sort((a, b) => a.position - b.position || byId(a, b));
export const sortClips = (clips: readonly MixClip[]) => [...clips].sort((a, b) => a.startMs - b.startMs || byId(a, b));

// --- Rounding (values are sent rounded, so a diff never sends float noise) ---

const round = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(4));
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function normalizeBand(band: EqBand): EqBand {
  return {
    type: band.type,
    frequencyHz: clamp(Math.round(band.frequencyHz), 20, 20_000),
    gainDb: clamp(round(band.gainDb, 0.1), -24, 24),
    q: clamp(round(band.q, 0.01), 0.1, 18),
  };
}

export function normalizeCompressor(value: CompressorSettings): CompressorSettings {
  return {
    thresholdDb: clamp(round(value.thresholdDb, 0.1), -60, 0),
    ratio: clamp(round(value.ratio, 0.1), 1, 20),
    attackMs: clamp(round(value.attackMs, 0.1), 0, 1000),
    releaseMs: clamp(Math.round(value.releaseMs), 10, 1000),
    kneeDb: clamp(round(value.kneeDb, 0.1), 0, 40),
    makeupDb: clamp(round(value.makeupDb, 0.1), 0, 24),
  };
}

export function normalizeReverb(value: ReverbSettings): ReverbSettings {
  return {
    mix: clamp(round(value.mix, 0.01), 0, 1),
    decayS: clamp(round(value.decayS, 0.1), 0.1, 8),
    preDelayMs: clamp(Math.round(value.preDelayMs), 0, 250),
  };
}

export function normalizeEffects(effects: TrackEffects): TrackEffects {
  return {
    eq: effects.eq.slice(0, MAX_EQ_BANDS).map(normalizeBand),
    compressor: effects.compressor ? normalizeCompressor(effects.compressor) : null,
    reverb: effects.reverb ? normalizeReverb(effects.reverb) : null,
  };
}

export function normalizeTrackName(name: string | null | undefined): string | null {
  if (name === null || name === undefined) return null;
  const trimmed = name.trim().slice(0, MAX_TRACK_NAME_LENGTH).trim();
  return trimmed === "" ? null : trimmed;
}

export function normalizeMaster(master: MasterSettings): MasterSettings {
  return {
    gainDb: clamp(round(master.gainDb, 0.1), MASTER_GAIN_DB_RANGE.min, MASTER_GAIN_DB_RANGE.max),
    limiter: master.limiter
      ? { ceilingDb: clamp(round(master.limiter.ceilingDb, 0.1), -12, 0), releaseMs: clamp(Math.round(master.limiter.releaseMs), 10, 1000) }
      : null,
  };
}

// --- Backend state -> mix -----------------------------------------------------

type BackendMix = Partial<Pick<AudioState, "tracks" | "clips" | "master">>;

/** The mix of a backend audio state (tolerates a state without mix fields). */
export function mixFromBackend(state: BackendMix): AudioMix {
  const tracks = (state.tracks ?? []).map((track) => ({
    id: track.track_id,
    name: track.name ?? null,
    position: track.position,
    gainDb: track.gain_db,
    pan: track.pan,
    muted: track.muted,
    solo: track.solo,
    effects: {
      eq: (track.effects?.eq ?? []).map((band) => ({ type: band.type, frequencyHz: band.frequency_hz, gainDb: band.gain_db, q: band.q })),
      compressor: track.effects?.compressor
        ? {
            thresholdDb: track.effects.compressor.threshold_db,
            ratio: track.effects.compressor.ratio,
            attackMs: track.effects.compressor.attack_ms,
            releaseMs: track.effects.compressor.release_ms,
            kneeDb: track.effects.compressor.knee_db,
            makeupDb: track.effects.compressor.makeup_db,
          }
        : null,
      reverb: track.effects?.reverb
        ? { mix: track.effects.reverb.mix, decayS: track.effects.reverb.decay_s, preDelayMs: track.effects.reverb.pre_delay_ms }
        : null,
    },
  }));
  const clips = (state.clips ?? []).map((clip) => ({
    id: clip.clip_id,
    trackId: clip.track_id,
    mediaId: clip.media_id,
    startMs: clip.start_ms,
    inMs: clip.in_ms,
    outMs: clip.out_ms,
    gainDb: clip.gain_db,
    fadeInMs: clip.fade_in_ms,
    fadeOutMs: clip.fade_out_ms,
  }));
  const master = state.master
    ? {
        gainDb: state.master.gain_db,
        limiter: state.master.limiter ? { ceilingDb: state.master.limiter.ceiling_db, releaseMs: state.master.limiter.release_ms } : null,
      }
    : { gainDb: 0, limiter: null };
  return { tracks: sortTracks(tracks), clips: sortClips(clips), master };
}

// --- Parameters <-> objects ----------------------------------------------------

export function trackParameters(track: MixTrack): Parameters {
  const name = normalizeTrackName(track.name);
  return {
    track_id: track.id,
    ...(name !== null ? { name } : {}),
    position: track.position,
    gain_db: clamp(round(track.gainDb, 0.1), MIX_GAIN_DB_RANGE.min, MIX_GAIN_DB_RANGE.max),
    pan: clamp(round(track.pan, 0.01), -1, 1),
    muted: track.muted,
    solo: track.solo,
  };
}

export function clipParameters(clip: MixClip): Parameters {
  return {
    clip_id: clip.id,
    track_id: clip.trackId,
    media_id: clip.mediaId,
    start_ms: Math.max(0, Math.round(clip.startMs)),
    in_ms: Math.max(0, Math.round(clip.inMs)),
    out_ms: Math.round(clip.outMs),
    gain_db: clamp(round(clip.gainDb, 0.1), MIX_GAIN_DB_RANGE.min, MIX_GAIN_DB_RANGE.max),
    fade_in_ms: clamp(Math.round(clip.fadeInMs), 0, MAX_FADE_MS),
    fade_out_ms: clamp(Math.round(clip.fadeOutMs), 0, MAX_FADE_MS),
  };
}

export function effectsParameters(trackId: string, effects: TrackEffects): Parameters {
  const value = normalizeEffects(effects);
  return {
    track_id: trackId,
    eq: value.eq.map((band) => ({ type: band.type, frequency_hz: band.frequencyHz, gain_db: band.gainDb, q: band.q })),
    compressor: value.compressor
      ? {
          threshold_db: value.compressor.thresholdDb,
          ratio: value.compressor.ratio,
          attack_ms: value.compressor.attackMs,
          release_ms: value.compressor.releaseMs,
          knee_db: value.compressor.kneeDb,
          makeup_db: value.compressor.makeupDb,
        }
      : null,
    reverb: value.reverb ? { mix: value.reverb.mix, decay_s: value.reverb.decayS, pre_delay_ms: value.reverb.preDelayMs } : null,
  };
}

export function masterParameters(master: MasterSettings): Parameters {
  const value = normalizeMaster(master);
  return {
    gain_db: value.gainDb,
    limiter: value.limiter ? { ceiling_db: value.limiter.ceilingDb, release_ms: value.limiter.releaseMs } : null,
  };
}

// --- Validation (the backend rules; the checks needing the project stay there) --

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);
const isRecord = (value: unknown): value is Parameters => typeof value === "object" && value !== null && !Array.isArray(value);

function fields(p: Parameters, allowed: readonly string[], required: readonly string[], prefix = ""): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(p)) if (!allowed.includes(key)) problems.push(`Paramètre inconnu : ${prefix}${key}.`);
  for (const key of required) if (!Object.hasOwn(p, key)) problems.push(`Paramètre manquant : ${prefix}${key}.`);
  return problems;
}

function numberIn(p: Parameters, key: string, min: number, max: number, problems: string[], prefix = "") {
  if (!Object.hasOwn(p, key)) return;
  const value = p[key];
  if (!isNumber(value)) problems.push(`${prefix}${key} doit être un nombre.`);
  else if (value < min || value > max) problems.push(`${prefix}${key} doit être compris entre ${min} et ${max}.`);
}

function integerIn(p: Parameters, key: string, min: number, max: number, problems: string[]) {
  if (!Object.hasOwn(p, key)) return;
  const value = p[key];
  if (typeof value !== "number" || !Number.isInteger(value)) problems.push(`${key} doit être un nombre entier.`);
  else if (value < min || value > max) problems.push(`${key} doit être compris entre ${min} et ${max}.`);
}

function uuidField(p: Parameters, key: string, problems: string[]) {
  if (Object.hasOwn(p, key) && !isUuid(p[key])) problems.push(`${key} doit être un UUID.`);
}

function boolField(p: Parameters, key: string, problems: string[]) {
  if (Object.hasOwn(p, key) && typeof p[key] !== "boolean") problems.push(`${key} doit être vrai ou faux.`);
}

function validateNested(value: unknown, name: string, spec: Record<string, [number, number, boolean]>, problems: string[]) {
  if (value === null) return;
  if (!isRecord(value)) {
    problems.push(`${name} doit être un objet ou null.`);
    return;
  }
  const keys = Object.keys(spec);
  problems.push(...fields(value, keys, keys.filter((key) => spec[key][2]), `${name}.`));
  for (const key of keys) numberIn(value, key, spec[key][0], spec[key][1], problems, `${name}.`);
}

const COMPRESSOR_SPEC: Record<string, [number, number, boolean]> = {
  threshold_db: [-60, 0, true],
  ratio: [1, 20, true],
  attack_ms: [0, 1000, true],
  release_ms: [10, 1000, true],
  knee_db: [0, 40, false],
  makeup_db: [0, 24, false],
};
const REVERB_SPEC: Record<string, [number, number, boolean]> = { mix: [0, 1, true], decay_s: [0.1, 8, true], pre_delay_ms: [0, 250, false] };
const LIMITER_SPEC: Record<string, [number, number, boolean]> = { ceiling_db: [-12, 0, true], release_ms: [10, 1000, false] };

export function validateMixOperation(type: MixOperationType, p: Parameters): string[] {
  const problems: string[] = [];
  switch (type) {
    case "audio.track_set":
      problems.push(...fields(p, ["track_id", "name", "position", "gain_db", "pan", "muted", "solo"], ["track_id", "position", "gain_db", "pan", "muted", "solo"]));
      uuidField(p, "track_id", problems);
      if (Object.hasOwn(p, "name") && p.name !== null) {
        if (typeof p.name !== "string") problems.push("name doit être un texte.");
        else if (p.name.trim().length > MAX_TRACK_NAME_LENGTH) problems.push(`name doit faire au plus ${MAX_TRACK_NAME_LENGTH} caractères.`);
      }
      integerIn(p, "position", 0, MAX_TRACKS - 1, problems);
      numberIn(p, "gain_db", MIX_GAIN_DB_RANGE.min, MIX_GAIN_DB_RANGE.max, problems);
      numberIn(p, "pan", -1, 1, problems);
      boolField(p, "muted", problems);
      boolField(p, "solo", problems);
      break;
    case "audio.track_remove":
      problems.push(...fields(p, ["track_id"], ["track_id"]));
      uuidField(p, "track_id", problems);
      break;
    case "audio.clip_set":
      problems.push(
        ...fields(
          p,
          ["clip_id", "track_id", "media_id", "start_ms", "in_ms", "out_ms", "gain_db", "fade_in_ms", "fade_out_ms"],
          ["clip_id", "track_id", "media_id", "start_ms", "in_ms", "out_ms"],
        ),
      );
      uuidField(p, "clip_id", problems);
      uuidField(p, "track_id", problems);
      uuidField(p, "media_id", problems);
      integerIn(p, "start_ms", 0, MAX_TIME_MS, problems);
      integerIn(p, "in_ms", 0, MAX_TIME_MS, problems);
      integerIn(p, "out_ms", 1, MAX_TIME_MS, problems);
      numberIn(p, "gain_db", MIX_GAIN_DB_RANGE.min, MIX_GAIN_DB_RANGE.max, problems);
      integerIn(p, "fade_in_ms", 0, MAX_FADE_MS, problems);
      integerIn(p, "fade_out_ms", 0, MAX_FADE_MS, problems);
      if (problems.length === 0) {
        const [start, inMs, outMs] = [p.start_ms as number, p.in_ms as number, p.out_ms as number];
        if (outMs <= inMs) problems.push("out_ms doit être supérieur à in_ms.");
        else if (start + (outMs - inMs) > MAX_TIME_MS) problems.push("Le clip doit finir avant 24 heures.");
      }
      break;
    case "audio.clip_remove":
      problems.push(...fields(p, ["clip_id"], ["clip_id"]));
      uuidField(p, "clip_id", problems);
      break;
    case "audio.track_effects": {
      problems.push(...fields(p, ["track_id", "eq", "compressor", "reverb"], ["track_id", "eq", "compressor", "reverb"]));
      uuidField(p, "track_id", problems);
      if (Object.hasOwn(p, "eq")) {
        if (!Array.isArray(p.eq)) problems.push("eq doit être une liste.");
        else {
          if (p.eq.length > MAX_EQ_BANDS) problems.push(`eq contient au maximum ${MAX_EQ_BANDS} bandes.`);
          p.eq.forEach((band: unknown, index: number) => {
            const name = `eq[${index}]`;
            if (!isRecord(band)) {
              problems.push(`${name} doit être un objet.`);
              return;
            }
            problems.push(...fields(band, ["type", "frequency_hz", "gain_db", "q"], ["type", "frequency_hz"], `${name}.`));
            if (!EQ_BAND_TYPES.includes(band.type as EqBandType)) problems.push(`${name}.type n'est pas un type de bande connu.`);
            numberIn(band, "frequency_hz", 20, 20_000, problems, `${name}.`);
            numberIn(band, "gain_db", -24, 24, problems, `${name}.`);
            numberIn(band, "q", 0.1, 18, problems, `${name}.`);
          });
        }
      }
      if (Object.hasOwn(p, "compressor")) validateNested(p.compressor, "compressor", COMPRESSOR_SPEC, problems);
      if (Object.hasOwn(p, "reverb")) validateNested(p.reverb, "reverb", REVERB_SPEC, problems);
      break;
    }
    case "audio.master":
      problems.push(...fields(p, ["gain_db", "limiter"], ["gain_db", "limiter"]));
      numberIn(p, "gain_db", MASTER_GAIN_DB_RANGE.min, MASTER_GAIN_DB_RANGE.max, problems);
      if (Object.hasOwn(p, "limiter")) validateNested(p.limiter, "limiter", LIMITER_SPEC, problems);
      break;
  }
  return problems;
}

// --- Apply ----------------------------------------------------------------------

/**
 * Applies a *valid* mix operation like the backend replay: a clip on an
 * unknown track, effects of an unknown track, a removal of something unknown
 * or a new track/clip beyond the limits leave the mix unchanged; removing a
 * track removes its clips and effects.
 */
export function applyMixOperation(mix: AudioMix, type: MixOperationType, p: Parameters): AudioMix {
  switch (type) {
    case "audio.track_set": {
      const id = String(p.track_id);
      const existing = mix.tracks.find((track) => track.id === id);
      if (!existing && mix.tracks.length >= MAX_TRACKS) return mix;
      const track: MixTrack = {
        id,
        name: normalizeTrackName(p.name as string | null | undefined),
        position: p.position as number,
        gainDb: p.gain_db as number,
        pan: p.pan as number,
        muted: p.muted as boolean,
        solo: p.solo as boolean,
        effects: existing?.effects ?? emptyEffects(),
      };
      return { ...mix, tracks: sortTracks([...mix.tracks.filter((item) => item.id !== id), track]) };
    }
    case "audio.track_remove": {
      const id = String(p.track_id);
      if (!mix.tracks.some((track) => track.id === id)) return mix;
      return { ...mix, tracks: mix.tracks.filter((track) => track.id !== id), clips: mix.clips.filter((clip) => clip.trackId !== id) };
    }
    case "audio.clip_set": {
      const id = String(p.clip_id);
      if (!mix.tracks.some((track) => track.id === p.track_id)) return mix;
      if (!mix.clips.some((clip) => clip.id === id) && mix.clips.length >= MAX_CLIPS) return mix;
      const clip: MixClip = {
        id,
        trackId: String(p.track_id),
        mediaId: String(p.media_id),
        startMs: p.start_ms as number,
        inMs: p.in_ms as number,
        outMs: p.out_ms as number,
        gainDb: typeof p.gain_db === "number" ? p.gain_db : 0,
        fadeInMs: typeof p.fade_in_ms === "number" ? p.fade_in_ms : 0,
        fadeOutMs: typeof p.fade_out_ms === "number" ? p.fade_out_ms : 0,
      };
      return { ...mix, clips: sortClips([...mix.clips.filter((item) => item.id !== id), clip]) };
    }
    case "audio.clip_remove": {
      const id = String(p.clip_id);
      if (!mix.clips.some((clip) => clip.id === id)) return mix;
      return { ...mix, clips: mix.clips.filter((clip) => clip.id !== id) };
    }
    case "audio.track_effects": {
      const id = String(p.track_id);
      if (!mix.tracks.some((track) => track.id === id)) return mix;
      const effects = effectsFromParameters(p);
      return { ...mix, tracks: mix.tracks.map((track) => (track.id === id ? { ...track, effects } : track)) };
    }
    case "audio.master": {
      const limiter = p.limiter as Parameters | null;
      return {
        ...mix,
        master: {
          gainDb: p.gain_db as number,
          limiter: limiter ? { ceilingDb: limiter.ceiling_db as number, releaseMs: typeof limiter.release_ms === "number" ? limiter.release_ms : 100 } : null,
        },
      };
    }
  }
}

function effectsFromParameters(p: Parameters): TrackEffects {
  const eq = (p.eq as Parameters[]).map((band) => ({
    type: band.type as EqBandType,
    frequencyHz: band.frequency_hz as number,
    gainDb: typeof band.gain_db === "number" ? band.gain_db : 0,
    q: typeof band.q === "number" ? band.q : 0.71,
  }));
  const c = p.compressor as Parameters | null;
  const r = p.reverb as Parameters | null;
  return {
    eq,
    compressor: c
      ? {
          thresholdDb: c.threshold_db as number,
          ratio: c.ratio as number,
          attackMs: c.attack_ms as number,
          releaseMs: c.release_ms as number,
          kneeDb: typeof c.knee_db === "number" ? c.knee_db : 6,
          makeupDb: typeof c.makeup_db === "number" ? c.makeup_db : 0,
        }
      : null,
    reverb: r ? { mix: r.mix as number, decayS: r.decay_s as number, preDelayMs: typeof r.pre_delay_ms === "number" ? r.pre_delay_ms : 0 } : null,
  };
}

// --- Diff -----------------------------------------------------------------------

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The operations turning `from` into `to`: new or changed tracks first (so a
 * clip can name them), changed effects, removed clips, new or changed clips,
 * removed tracks (their clips go with them) and the master.
 */
export function diffMixes(from: AudioMix, to: AudioMix): MixOperationInput[] {
  const operations: MixOperationInput[] = [];
  const fromTracks = new Map(from.tracks.map((track) => [track.id, track]));
  const toTracks = new Map(to.tracks.map((track) => [track.id, track]));
  for (const track of sortTracks(to.tracks)) {
    const before = fromTracks.get(track.id);
    const parameters = trackParameters(track);
    if (!before || !same(trackParameters(before), parameters)) operations.push({ type: "audio.track_set", parameters });
  }
  for (const track of sortTracks(to.tracks)) {
    const before = fromTracks.get(track.id);
    const parameters = effectsParameters(track.id, track.effects);
    const previous = before ? effectsParameters(before.id, before.effects) : effectsParameters(track.id, emptyEffects());
    if (!same(previous, parameters)) operations.push({ type: "audio.track_effects", parameters });
  }
  const toClips = new Map(to.clips.map((clip) => [clip.id, clip]));
  const fromClips = new Map(from.clips.map((clip) => [clip.id, clip]));
  for (const clip of sortClips(from.clips)) {
    if (!toClips.has(clip.id) && toTracks.has(clip.trackId)) operations.push({ type: "audio.clip_remove", parameters: { clip_id: clip.id } });
  }
  for (const clip of sortClips(to.clips)) {
    const before = fromClips.get(clip.id);
    const parameters = clipParameters(clip);
    if (!before || !same(clipParameters(before), parameters)) operations.push({ type: "audio.clip_set", parameters });
  }
  for (const track of sortTracks(from.tracks)) {
    if (!toTracks.has(track.id)) operations.push({ type: "audio.track_remove", parameters: { track_id: track.id } });
  }
  if (!same(masterParameters(from.master), masterParameters(to.master))) operations.push({ type: "audio.master", parameters: masterParameters(to.master) });
  return operations;
}

export function mixesEqual(a: AudioMix, b: AudioMix): boolean {
  return diffMixes(a, b).length === 0 && a.tracks.length === b.tracks.length && a.clips.length === b.clips.length;
}

// --- Queries ----------------------------------------------------------------------

export const clipLengthMs = (clip: Pick<MixClip, "inMs" | "outMs">) => clip.outMs - clip.inMs;
export const clipEndMs = (clip: Pick<MixClip, "startMs" | "inMs" | "outMs">) => clip.startMs + clipLengthMs(clip);

/** End of the last clip (the length of the mix). */
export function mixDurationMs(mix: AudioMix): number {
  return mix.clips.reduce((end, clip) => Math.max(end, clipEndMs(clip)), 0);
}

/** Tracks heard: the soloed ones that are not muted when any track is soloed, else the unmuted ones. */
export function audibleTrackIds(mix: AudioMix): Set<string> {
  const soloed = mix.tracks.some((track) => track.solo);
  return new Set(mix.tracks.filter((track) => !track.muted && (!soloed || track.solo)).map((track) => track.id));
}

export function clipsOfTrack(mix: AudioMix, trackId: string): MixClip[] {
  return sortClips(mix.clips.filter((clip) => clip.trackId === trackId));
}

/** The next free position in the track list (null when the mix is full). */
export function nextTrackPosition(mix: AudioMix): number | null {
  if (mix.tracks.length >= MAX_TRACKS) return null;
  const used = new Set(mix.tracks.map((track) => track.position));
  for (let position = 0; position < MAX_TRACKS; position += 1) if (!used.has(position)) return position;
  return null;
}

// --- Editing helpers (return a new mix; null when the edit does not apply) -----

export function addTrack(mix: AudioMix, id: string, name: string | null = null): AudioMix | null {
  const position = nextTrackPosition(mix);
  if (position === null) return null;
  const track: MixTrack = { id, name: normalizeTrackName(name), position, gainDb: 0, pan: 0, muted: false, solo: false, effects: emptyEffects() };
  return { ...mix, tracks: sortTracks([...mix.tracks, track]) };
}

export function updateTrack(mix: AudioMix, id: string, change: Partial<Omit<MixTrack, "id">>): AudioMix {
  return { ...mix, tracks: sortTracks(mix.tracks.map((track) => (track.id === id ? { ...track, ...change } : track))) };
}

export function removeTrack(mix: AudioMix, id: string): AudioMix {
  return { ...mix, tracks: mix.tracks.filter((track) => track.id !== id), clips: mix.clips.filter((clip) => clip.trackId !== id) };
}

/** Swaps the position of a track with its neighbour (-1 up, +1 down). */
export function moveTrack(mix: AudioMix, id: string, direction: -1 | 1): AudioMix {
  const ordered = sortTracks(mix.tracks);
  const index = ordered.findIndex((track) => track.id === id);
  const other = ordered[index + direction];
  if (index < 0 || !other) return mix;
  const current = ordered[index];
  return updateTrack(updateTrack(mix, current.id, { position: other.position }), other.id, { position: current.position });
}

export function addClip(mix: AudioMix, clip: MixClip): AudioMix | null {
  if (mix.clips.length >= MAX_CLIPS || !mix.tracks.some((track) => track.id === clip.trackId)) return null;
  if (clip.outMs <= clip.inMs) return null;
  return { ...mix, clips: sortClips([...mix.clips, clip]) };
}

export function updateClip(mix: AudioMix, id: string, change: Partial<Omit<MixClip, "id">>): AudioMix {
  return { ...mix, clips: sortClips(mix.clips.map((clip) => (clip.id === id ? fitClipFades({ ...clip, ...change }) : clip))) };
}

export function removeClip(mix: AudioMix, id: string): AudioMix {
  return { ...mix, clips: mix.clips.filter((clip) => clip.id !== id) };
}

/** Keeps the fades of a clip within its length. */
export function fitClipFades(clip: MixClip): MixClip {
  const length = clipLengthMs(clip);
  const fadeInMs = Math.min(Math.max(0, clip.fadeInMs), length);
  const fadeOutMs = Math.min(Math.max(0, clip.fadeOutMs), length - fadeInMs);
  return fadeInMs === clip.fadeInMs && fadeOutMs === clip.fadeOutMs ? clip : { ...clip, fadeInMs, fadeOutMs };
}

/** Moves a clip on the timeline (and to another track), never before 0. */
export function moveClip(mix: AudioMix, id: string, startMs: number, trackId?: string): AudioMix {
  const target = trackId && mix.tracks.some((track) => track.id === trackId) ? trackId : undefined;
  return updateClip(mix, id, { startMs: Math.max(0, Math.round(startMs)), ...(target ? { trackId: target } : {}) });
}

/**
 * Splits a clip at a timeline time strictly inside it: the clip keeps the
 * left part (and its fade in), a new clip `newId` gets the right part (and
 * the fade out).
 */
export function splitClip(mix: AudioMix, id: string, atMs: number, newId: string): AudioMix | null {
  const clip = mix.clips.find((item) => item.id === id);
  const at = Math.round(atMs);
  if (!clip || at <= clip.startMs || at >= clipEndMs(clip) || mix.clips.length >= MAX_CLIPS) return null;
  const cut = clip.inMs + (at - clip.startMs);
  const left = fitClipFades({ ...clip, outMs: cut, fadeOutMs: 0 });
  const right = fitClipFades({ ...clip, id: newId, startMs: at, inMs: cut, fadeInMs: 0 });
  return { ...mix, clips: sortClips([...mix.clips.filter((item) => item.id !== id), left, right]) };
}

/** The clip right after `id` on its track that continues it (same media, contiguous on the timeline and in the media). */
export function joinableNext(mix: AudioMix, id: string): MixClip | null {
  const clip = mix.clips.find((item) => item.id === id);
  if (!clip) return null;
  return (
    mix.clips.find(
      (other) => other.id !== id && other.trackId === clip.trackId && other.mediaId === clip.mediaId && other.startMs === clipEndMs(clip) && other.inMs === clip.outMs,
    ) ?? null
  );
}

/** Joins a clip with the clip continuing it (the inverse of a split); null when there is none. */
export function joinClips(mix: AudioMix, id: string): AudioMix | null {
  const clip = mix.clips.find((item) => item.id === id);
  const next = joinableNext(mix, id);
  if (!clip || !next) return null;
  const joined = fitClipFades({ ...clip, outMs: next.outMs, fadeOutMs: next.fadeOutMs });
  return { ...mix, clips: sortClips([...mix.clips.filter((item) => item.id !== id && item.id !== next.id), joined]) };
}

/** Assembles the clips of a track end to end (in their order), from the first clip's start. */
export function assembleTrack(mix: AudioMix, trackId: string): AudioMix {
  const clips = clipsOfTrack(mix, trackId);
  if (clips.length === 0) return mix;
  let cursor = clips[0].startMs;
  const placed = new Map<string, number>();
  for (const clip of clips) {
    placed.set(clip.id, cursor);
    cursor += clipLengthMs(clip);
  }
  return { ...mix, clips: sortClips(mix.clips.map((clip) => (placed.has(clip.id) ? { ...clip, startMs: placed.get(clip.id)! } : clip))) };
}

export function setEffects(mix: AudioMix, trackId: string, effects: TrackEffects): AudioMix {
  return updateTrack(mix, trackId, { effects });
}

export function setMaster(mix: AudioMix, master: MasterSettings): AudioMix {
  return { ...mix, master };
}
