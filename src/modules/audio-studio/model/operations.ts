import {
  GAIN_DB_RANGE,
  MAX_FADE_MS,
  MAX_LABEL_LENGTH,
  MAX_REGIONS,
  MAX_TIME_MS,
  normalizeLabel,
  regionsEqual,
  sortRegions,
  mixOf,
  type AudioEditState,
  type AudioRegion,
} from "./state";
import { applyMixOperation, diffMixes, isMixOperationType, MIX_OPERATION_TYPES, validateMixOperation, type MixOperationType } from "./mix";

/**
 * Registry of the audio operation types (contract version 1, mirroring
 * backend/app/schemas/operations_audio.py): validation with the backend's
 * rules, how each type changes the edit state, the difference between two
 * states as operations, merging and readable descriptions.
 *
 * Operations carry *absolute* values: an operation sets the fields it names;
 * regions are named by a client-generated UUID, so the replay never depends on
 * positions in a list.
 */
export type AudioOperationType =
  | "audio.source"
  | "audio.gain"
  | "audio.fade"
  | "audio.trim"
  | "audio.region_set"
  | "audio.region_remove"
  | MixOperationType;

export type AudioParameters = Record<string, unknown>;

export interface AudioOperationInput {
  type: AudioOperationType;
  parameters: AudioParameters;
}

/** Types in the order a state difference is sent (the source first, removals before additions). */
export const AUDIO_OPERATION_TYPES: readonly AudioOperationType[] = [
  "audio.source",
  "audio.gain",
  "audio.fade",
  "audio.trim",
  "audio.region_remove",
  "audio.region_set",
  ...MIX_OPERATION_TYPES,
];

export const AUDIO_OPERATION_LABELS: Record<AudioOperationType, string> = {
  "audio.source": "Enregistrement",
  "audio.gain": "Gain",
  "audio.fade": "Fondus",
  "audio.trim": "Couper",
  "audio.region_set": "Région",
  "audio.region_remove": "Région retirée",
  "audio.track_set": "Piste",
  "audio.track_remove": "Piste retirée",
  "audio.clip_set": "Clip",
  "audio.clip_remove": "Clip retiré",
  "audio.track_effects": "Effets de piste",
  "audio.master": "Sortie",
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Gain values are sent rounded to 0.1 dB. */
export const GAIN_STEP_DB = 0.1;

export function isAudioOperationType(type: string): type is AudioOperationType {
  return (AUDIO_OPERATION_TYPES as readonly string[]).includes(type);
}

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}

const isInteger = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value);

function checkInteger(name: string, value: unknown, min: number, max: number): string | null {
  if (!isInteger(value)) return `${name} doit être un nombre entier de millisecondes.`;
  if (value < min || value > max) return `${name} doit être compris entre ${min} et ${max}.`;
  return null;
}

function checkFields(parameters: AudioParameters, allowed: readonly string[], required: readonly string[]): string[] {
  const problems: string[] = [];
  for (const key of Object.keys(parameters)) if (!allowed.includes(key)) problems.push(`Paramètre inconnu : ${key}.`);
  for (const key of required) if (!Object.hasOwn(parameters, key)) problems.push(`Paramètre manquant : ${key}.`);
  return problems;
}

/**
 * Checks parameters with the backend's rules (strict JSON: unknown fields,
 * missing fields, types, ranges and the cross-field rules). The checks that
 * need the project (media, region existence, the recording's duration) stay
 * on the server. Returns the problems found (empty when valid).
 */
export function validateAudioOperation(type: string, parameters: unknown): string[] {
  if (!isAudioOperationType(type)) return [`Type d'opération audio inconnu : ${type}.`];
  if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) return ["Les paramètres doivent être un objet."];
  const p = parameters as AudioParameters;
  const problems: string[] = [];
  if (isMixOperationType(type)) return validateMixOperation(type, p);
  const add = (problem: string | null) => {
    if (problem) problems.push(problem);
  };
  switch (type) {
    case "audio.source":
      problems.push(...checkFields(p, ["media_id"], ["media_id"]));
      if (Object.hasOwn(p, "media_id") && !isUuid(p.media_id)) problems.push("media_id doit être un identifiant de média.");
      break;
    case "audio.gain":
      problems.push(...checkFields(p, ["gain_db"], ["gain_db"]));
      if (Object.hasOwn(p, "gain_db")) {
        const value = p.gain_db;
        if (typeof value !== "number" || !Number.isFinite(value)) problems.push("gain_db doit être un nombre.");
        else if (value < GAIN_DB_RANGE.min || value > GAIN_DB_RANGE.max) {
          problems.push(`gain_db doit être compris entre ${GAIN_DB_RANGE.min} et ${GAIN_DB_RANGE.max}.`);
        }
      }
      break;
    case "audio.fade":
      problems.push(...checkFields(p, ["fade_in_ms", "fade_out_ms"], []));
      if (!Object.hasOwn(p, "fade_in_ms") && !Object.hasOwn(p, "fade_out_ms")) problems.push("fade_in_ms ou fade_out_ms est obligatoire.");
      if (Object.hasOwn(p, "fade_in_ms")) add(checkInteger("fade_in_ms", p.fade_in_ms, 0, MAX_FADE_MS));
      if (Object.hasOwn(p, "fade_out_ms")) add(checkInteger("fade_out_ms", p.fade_out_ms, 0, MAX_FADE_MS));
      break;
    case "audio.trim":
      problems.push(...checkFields(p, ["in_ms", "out_ms"], ["in_ms", "out_ms"]));
      if (Object.hasOwn(p, "in_ms")) add(checkInteger("in_ms", p.in_ms, 0, MAX_TIME_MS));
      if (Object.hasOwn(p, "out_ms") && p.out_ms !== null) add(checkInteger("out_ms", p.out_ms, 1, MAX_TIME_MS));
      if (problems.length === 0 && p.out_ms !== null && (p.out_ms as number) <= (p.in_ms as number)) {
        problems.push("out_ms doit être supérieur à in_ms.");
      }
      break;
    case "audio.region_set":
      problems.push(...checkFields(p, ["region_id", "start_ms", "end_ms", "label"], ["region_id", "start_ms", "end_ms"]));
      if (Object.hasOwn(p, "region_id") && !isUuid(p.region_id)) problems.push("region_id doit être un UUID.");
      if (Object.hasOwn(p, "start_ms")) add(checkInteger("start_ms", p.start_ms, 0, MAX_TIME_MS));
      if (Object.hasOwn(p, "end_ms")) add(checkInteger("end_ms", p.end_ms, 1, MAX_TIME_MS));
      if (Object.hasOwn(p, "label") && p.label !== null) {
        if (typeof p.label !== "string") problems.push("label doit être un texte.");
        else if (p.label.trim().length > MAX_LABEL_LENGTH) problems.push(`label doit faire au plus ${MAX_LABEL_LENGTH} caractères.`);
      }
      if (problems.length === 0 && (p.end_ms as number) <= (p.start_ms as number)) problems.push("end_ms doit être supérieur à start_ms.");
      break;
    case "audio.region_remove":
      problems.push(...checkFields(p, ["region_id"], ["region_id"]));
      if (Object.hasOwn(p, "region_id") && !isUuid(p.region_id)) problems.push("region_id doit être un UUID.");
      break;
  }
  return problems;
}

/**
 * Applies a stored or local operation (absolute values). Types this client
 * does not know, invalid parameters and operations that cannot apply (removal
 * of an unknown region, a region beyond MAX_REGIONS) leave the state unchanged,
 * like the backend's replay.
 */
export function applyAudioOperation(state: AudioEditState, operation: { type: string; parameters: AudioParameters }): AudioEditState {
  if (!isAudioOperationType(operation.type)) return state;
  if (validateAudioOperation(operation.type, operation.parameters).length > 0) return state;
  const p = operation.parameters;
  if (isMixOperationType(operation.type)) return { ...state, mix: applyMixOperation(mixOf(state), operation.type, p) };
  switch (operation.type) {
    case "audio.source":
      return { ...state, sourceMediaId: String(p.media_id) };
    case "audio.gain":
      return { ...state, gainDb: p.gain_db as number };
    case "audio.fade":
      return {
        ...state,
        fade: {
          inMs: typeof p.fade_in_ms === "number" ? p.fade_in_ms : state.fade.inMs,
          outMs: typeof p.fade_out_ms === "number" ? p.fade_out_ms : state.fade.outMs,
        },
      };
    case "audio.trim":
      return { ...state, trim: { inMs: p.in_ms as number, outMs: (p.out_ms as number | null) ?? null } };
    case "audio.region_set": {
      const id = String(p.region_id);
      const exists = state.regions.some((region) => region.id === id);
      if (!exists && state.regions.length >= MAX_REGIONS) return state;
      const region: AudioRegion = { id, startMs: p.start_ms as number, endMs: p.end_ms as number, label: normalizeLabel(p.label as string | null | undefined) };
      return { ...state, regions: sortRegions([...state.regions.filter((item) => item.id !== id), region]) };
    }
    case "audio.region_remove": {
      const id = String(p.region_id);
      if (!state.regions.some((region) => region.id === id)) return state;
      return { ...state, regions: state.regions.filter((region) => region.id !== id) };
    }
  }
}

/** Rounds a gain to the 0.1 dB step and keeps it in range. */
export function clampGain(value: number): number {
  const clamped = Math.min(GAIN_DB_RANGE.max, Math.max(GAIN_DB_RANGE.min, value));
  return Number((Math.round(clamped / GAIN_STEP_DB) * GAIN_STEP_DB).toFixed(1));
}

export function clampFade(value: number): number {
  return Math.min(MAX_FADE_MS, Math.max(0, Math.round(value)));
}

export function regionParameters(region: AudioRegion): AudioParameters {
  const label = normalizeLabel(region.label);
  return { region_id: region.id, start_ms: region.startMs, end_ms: region.endMs, ...(label !== null ? { label } : {}) };
}

/**
 * The operations turning `from` into `to`, in AUDIO_OPERATION_TYPES order:
 * one per changed scalar type, one region_remove per removed region and one
 * region_set per new or changed region.
 */
export function diffAudioStates(from: AudioEditState, to: AudioEditState): AudioOperationInput[] {
  const operations: AudioOperationInput[] = [];
  if (to.sourceMediaId && to.sourceMediaId !== from.sourceMediaId) {
    operations.push({ type: "audio.source", parameters: { media_id: to.sourceMediaId } });
  }
  const gain = clampGain(to.gainDb);
  if (Math.abs(clampGain(from.gainDb) - gain) > 1e-9) operations.push({ type: "audio.gain", parameters: { gain_db: gain } });
  const fade: AudioParameters = {};
  if (from.fade.inMs !== to.fade.inMs) fade.fade_in_ms = clampFade(to.fade.inMs);
  if (from.fade.outMs !== to.fade.outMs) fade.fade_out_ms = clampFade(to.fade.outMs);
  if (Object.keys(fade).length > 0) operations.push({ type: "audio.fade", parameters: fade });
  if (from.trim.inMs !== to.trim.inMs || (from.trim.outMs ?? null) !== (to.trim.outMs ?? null)) {
    operations.push({ type: "audio.trim", parameters: { in_ms: Math.round(to.trim.inMs), out_ms: to.trim.outMs === null ? null : Math.round(to.trim.outMs) } });
  }
  const target = new Map(to.regions.map((region) => [region.id, region]));
  const current = new Map(from.regions.map((region) => [region.id, region]));
  for (const region of sortRegions(from.regions)) {
    if (!target.has(region.id)) operations.push({ type: "audio.region_remove", parameters: { region_id: region.id } });
  }
  for (const region of sortRegions(to.regions)) {
    const before = current.get(region.id);
    const normalized = { ...region, label: normalizeLabel(region.label) };
    if (!before || !regionsEqual({ ...before, label: normalizeLabel(before.label) }, normalized)) {
      operations.push({ type: "audio.region_set", parameters: regionParameters(normalized) });
    }
  }
  // A target without a mix leaves the mix unchanged.
  if (to.mix) operations.push(...diffMixes(mixOf(from), to.mix));
  return operations;
}

/** Operations that can be merged while queued: same type and, for regions, same region. */
export function mergeKey(operation: AudioOperationInput): string {
  const p = operation.parameters;
  const target = [p.clip_id, p.track_id, p.region_id].find((value) => typeof value === "string");
  return typeof target === "string" ? `${operation.type}:${target}` : operation.type;
}

/**
 * Merges two queued operations with the same mergeKey (absolute values: the
 * later value wins per field; a fade keeps the field the later one omits).
 */
export function mergeAudioOperations(earlier: AudioOperationInput, later: AudioOperationInput): AudioOperationInput {
  if (mergeKey(earlier) !== mergeKey(later)) throw new Error("Seules les opérations avec la même clé peuvent être fusionnées.");
  if (later.type === "audio.fade") return { type: later.type, parameters: { ...earlier.parameters, ...later.parameters } };
  return later;
}

/** "1:02.345" (minutes, seconds, milliseconds) or "1:02:03.4" past an hour. */
export function formatTime(ms: number, decimals: 0 | 1 | 2 | 3 = 3): string {
  const sign = ms < 0 ? "-" : "";
  // Whole milliseconds first, so float noise (749.9999…) cannot flip a rounding.
  const value = Math.round(Math.abs(ms));
  const factor = 10 ** (3 - decimals);
  const rounded = Math.round(value / factor) * factor;
  const hours = Math.floor(rounded / 3_600_000);
  const minutes = Math.floor((rounded % 3_600_000) / 60_000);
  const seconds = Math.floor((rounded % 60_000) / 1000);
  const fraction = decimals > 0 ? `.${String(Math.floor((rounded % 1000) / factor)).padStart(decimals, "0")}` : "";
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${sign}${hours}:${String(minutes).padStart(2, "0")}:${ss}${fraction}` : `${sign}${minutes}:${ss}${fraction}`;
}

/** Spoken form for screen readers: "1 minute 2.3 seconds". */
export function spokenTime(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const seconds = (ms % 60_000) / 1000;
  const secondsText = `${Number(seconds.toFixed(2))} seconde${seconds < 2 ? "" : "s"}`;
  return minutes > 0 ? `${minutes} minute${minutes === 1 ? "" : "s"} ${secondsText}` : secondsText;
}

function signedDb(value: number): string {
  const text = value.toFixed(1);
  return value > 0 ? `+${text} dB` : `${text} dB`;
}

/** Readable description of an operation for the history list. */
export function describeAudioOperation(operation: { type: string; parameters: AudioParameters }): string {
  if (!isAudioOperationType(operation.type)) return operation.type;
  const p = operation.parameters;
  switch (operation.type) {
    case "audio.source":
      return "Enregistrement choisi";
    case "audio.gain":
      return typeof p.gain_db === "number" ? `Gain ${signedDb(p.gain_db)}` : "Gain";
    case "audio.fade": {
      const parts: string[] = [];
      if (typeof p.fade_in_ms === "number") parts.push(p.fade_in_ms === 0 ? "Fondu d'entrée retiré" : `Fondu d'entrée ${formatTime(p.fade_in_ms, 2)}`);
      if (typeof p.fade_out_ms === "number") parts.push(p.fade_out_ms === 0 ? "Fondu de sortie retiré" : `Fondu de sortie ${formatTime(p.fade_out_ms, 2)}`);
      return parts.join(", ") || "Fondus";
    }
    case "audio.trim":
      if (p.in_ms === 0 && p.out_ms === null) return "Coupe retirée";
      return `Coupe ${formatTime(Number(p.in_ms), 2)} – ${p.out_ms === null ? "fin" : formatTime(Number(p.out_ms), 2)}`;
    case "audio.region_set": {
      const label = typeof p.label === "string" && p.label.trim() ? `« ${p.label.trim()} » ` : "";
      return `Région ${label}${formatTime(Number(p.start_ms), 2)} – ${formatTime(Number(p.end_ms), 2)}`;
    }
    case "audio.region_remove":
      return "Région retirée";
    case "audio.track_set": {
      const name = typeof p.name === "string" && p.name.trim() ? `« ${p.name.trim()} »` : `${Number(p.position) + 1}`;
      const flags = [p.muted === true ? "muted" : "", p.solo === true ? "solo" : ""].filter(Boolean).join(", ");
      return `Piste ${name}${typeof p.gain_db === "number" ? ` ${signedDb(p.gain_db)}` : ""}${flags ? ` (${flags})` : ""}`;
    }
    case "audio.track_remove":
      return "Piste retirée";
    case "audio.clip_set":
      return `Clip à ${formatTime(Number(p.start_ms), 2)} (${formatTime(Number(p.out_ms) - Number(p.in_ms), 2)})`;
    case "audio.clip_remove":
      return "Clip retiré";
    case "audio.track_effects": {
      const parts = [
        Array.isArray(p.eq) && p.eq.length > 0 ? `égaliseur ${p.eq.length} bande${p.eq.length === 1 ? "" : "s"}` : "",
        p.compressor ? "compresseur" : "",
        p.reverb ? "réverbération" : "",
      ].filter(Boolean);
      return parts.length > 0 ? `Effets de piste : ${parts.join(", ")}` : "Effets de piste coupés";
    }
    case "audio.master": {
      const limiter = p.limiter as { ceiling_db?: number } | null;
      return `Sortie ${typeof p.gain_db === "number" ? signedDb(p.gain_db) : ""}${limiter ? `, limiteur ${Number(limiter.ceiling_db).toFixed(1)} dB` : ""}`;
    }
  }
}
