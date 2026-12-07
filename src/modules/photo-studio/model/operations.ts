import { ADJUST_KEYS, type AdjustKey, type PhotoEditState } from "./state";

/**
 * Registry of the photo operation types (contract version 1, mirroring
 * backend/app/schemas/operations_photo.py): one definition per photo.* type
 * with its parameters, defaults, ranges, validation, how it changes the edit
 * state and which render stage it affects.
 *
 * Operations carry *absolute* values: an operation sets the fields it names
 * and leaves the others as they were (a crop replaces the whole crop), so the
 * state is the last value written for each field along the effective history.
 */
export type PhotoOperationType = "photo.source" | "photo.adjust" | "photo.crop" | "photo.rotate" | "photo.flip";

export type PhotoParameters = Record<string, unknown>;

export interface PhotoOperationInput {
  type: PhotoOperationType;
  parameters: PhotoParameters;
}

export interface NumberParameter {
  kind: "number";
  label: string;
  min: number;
  max: number;
  /** Neutral value. */
  defaultValue: number;
  /** Slider step; values are rounded to it before they are sent. */
  step: number;
  integer?: boolean;
  /** Exclusive lower bound (crop width and height must be > 0). */
  exclusiveMin?: boolean;
  unit?: string;
}

export interface BooleanParameter {
  kind: "boolean";
  label: string;
  defaultValue: boolean;
}

export interface TextParameter {
  kind: "uuid" | "aspect_ratio";
  label: string;
  /** null is accepted (aspect_ratio: free crop). */
  nullable?: boolean;
}

export type ParameterSpec = NumberParameter | BooleanParameter | TextParameter;

/** Which part of the render pipeline an operation affects (render.ts). */
export type RenderStage = "source" | "geometry" | "pixels";

export interface PhotoOperationDefinition {
  type: PhotoOperationType;
  label: string;
  stage: RenderStage;
  parameters: Record<string, ParameterSpec>;
  /** "all": every non-optional parameter is required; "subset": any non-empty subset. */
  mode: "all" | "subset";
  /** Parameters that may be omitted in "all" mode. */
  optional?: readonly string[];
  /** Extra rule over the whole object (after per-field checks). */
  check?: (parameters: PhotoParameters) => string | null;
  /** The state with the operation applied (never mutates its input). */
  apply: (state: PhotoEditState, parameters: PhotoParameters) => PhotoEditState;
  /** Parameters turning `from` into `to` for the fields this type owns, or null when they are equal. */
  diff: (from: PhotoEditState, to: PhotoEditState) => PhotoParameters | null;
  /** Short readable description for the history list. */
  describe: (parameters: PhotoParameters) => string;
}

export const EXPOSURE_RANGE = { min: -5, max: 5 } as const;
export const SLIDER_RANGE = { min: -100, max: 100 } as const;
export const ANGLE_RANGE = { min: -45, max: 45 } as const;
const ASPECT_RATIO_PATTERN = /^[1-9][0-9]{0,2}:[1-9][0-9]{0,2}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tolerance of the backend for x + width <= 1. */
const CROP_TOLERANCE = 1e-9;
const EPSILON = 1e-9;

const slider = (label: string): NumberParameter => ({
  kind: "number",
  label,
  min: SLIDER_RANGE.min,
  max: SLIDER_RANGE.max,
  defaultValue: 0,
  step: 1,
});

export const ADJUST_PARAMETERS: Record<AdjustKey, NumberParameter> = {
  exposure: { kind: "number", label: "Exposure", min: EXPOSURE_RANGE.min, max: EXPOSURE_RANGE.max, defaultValue: 0, step: 0.01, unit: "EV" },
  contrast: slider("Contrast"),
  highlights: slider("Highlights"),
  shadows: slider("Shadows"),
  whites: slider("Whites"),
  blacks: slider("Blacks"),
  temperature: slider("Temperature"),
  tint: slider("Tint"),
  vibrance: slider("Vibrance"),
  saturation: slider("Saturation"),
};

const unit = (label: string, exclusiveMin = false): NumberParameter => ({
  kind: "number",
  label,
  min: 0,
  max: 1,
  defaultValue: label === "Width" || label === "Height" ? 1 : 0,
  step: 0.000001,
  exclusiveMin,
});

/** Rounds to the parameter step (removes float noise such as 0.30000000000000004). */
export function roundToStep(value: number, step: number): number {
  const decimals = Math.max(0, Math.ceil(-Math.log10(step) - EPSILON));
  return Number((Math.round(value / step) * step).toFixed(decimals));
}

export function clampToSpec(value: number, spec: NumberParameter): number {
  const rounded = roundToStep(Math.min(spec.max, Math.max(spec.min, value)), spec.step);
  return spec.integer ? Math.round(rounded) : rounded;
}

function signed(value: number, decimals = 0): string {
  const text = value.toFixed(decimals);
  return value > 0 ? `+${text}` : text;
}

const differs = (a: number, b: number) => Math.abs(a - b) > EPSILON;

export const photoOperations: Record<PhotoOperationType, PhotoOperationDefinition> = {
  "photo.source": {
    type: "photo.source",
    label: "Photo",
    stage: "source",
    parameters: { media_id: { kind: "uuid", label: "Media" } },
    mode: "all",
    apply: (state, parameters) => ({ ...state, sourceMediaId: String(parameters.media_id) }),
    diff: (from, to) => (to.sourceMediaId && to.sourceMediaId !== from.sourceMediaId ? { media_id: to.sourceMediaId } : null),
    describe: () => "Photo chosen",
  },
  "photo.adjust": {
    type: "photo.adjust",
    label: "Adjust",
    stage: "pixels",
    parameters: ADJUST_PARAMETERS,
    mode: "subset",
    apply: (state, parameters) => {
      const adjust = { ...state.adjust };
      for (const key of ADJUST_KEYS) if (typeof parameters[key] === "number") adjust[key] = parameters[key] as number;
      return { ...state, adjust };
    },
    diff: (from, to) => {
      const changed: PhotoParameters = {};
      for (const key of ADJUST_KEYS) {
        if (differs(from.adjust[key], to.adjust[key])) changed[key] = clampToSpec(to.adjust[key], ADJUST_PARAMETERS[key]);
      }
      return Object.keys(changed).length > 0 ? changed : null;
    },
    describe: (parameters) =>
      ADJUST_KEYS.filter((key) => typeof parameters[key] === "number")
        .map((key) => {
          const value = parameters[key] as number;
          return key === "exposure" ? `Exposure ${signed(value, 2)} EV` : `${ADJUST_PARAMETERS[key].label} ${signed(value)}`;
        })
        .join(", "),
  },
  "photo.crop": {
    type: "photo.crop",
    label: "Crop",
    stage: "geometry",
    parameters: {
      x: unit("X"),
      y: unit("Y"),
      width: unit("Width", true),
      height: unit("Height", true),
      aspect_ratio: { kind: "aspect_ratio", label: "Aspect ratio", nullable: true },
    },
    mode: "all",
    optional: ["aspect_ratio"],
    check: (parameters) => {
      const { x, y, width, height } = parameters as Record<string, number>;
      return x + width > 1 + CROP_TOLERANCE || y + height > 1 + CROP_TOLERANCE
        ? "The crop rectangle must lie inside the image."
        : null;
    },
    apply: (state, parameters) => ({
      ...state,
      crop: {
        x: parameters.x as number,
        y: parameters.y as number,
        width: parameters.width as number,
        height: parameters.height as number,
        aspect_ratio: (parameters.aspect_ratio as string | null | undefined) ?? null,
      },
    }),
    diff: (from, to) => {
      const a = from.crop;
      const b = to.crop;
      const same =
        !differs(a.x, b.x) &&
        !differs(a.y, b.y) &&
        !differs(a.width, b.width) &&
        !differs(a.height, b.height) &&
        (a.aspect_ratio ?? null) === (b.aspect_ratio ?? null);
      return same ? null : normalizeCrop(b);
    },
    describe: (parameters) => {
      const { x, y, width, height } = parameters as Record<string, number>;
      if (!differs(x, 0) && !differs(y, 0) && !differs(width, 1) && !differs(height, 1)) return "Crop removed";
      return parameters.aspect_ratio ? `Crop ${String(parameters.aspect_ratio)}` : "Crop (free)";
    },
  },
  "photo.rotate": {
    type: "photo.rotate",
    label: "Rotate",
    stage: "geometry",
    parameters: {
      quarter_turns: { kind: "number", label: "Quarter turns", min: 0, max: 3, defaultValue: 0, step: 1, integer: true },
      angle: { kind: "number", label: "Straighten", min: ANGLE_RANGE.min, max: ANGLE_RANGE.max, defaultValue: 0, step: 0.1, unit: "°" },
    },
    mode: "subset",
    apply: (state, parameters) => ({
      ...state,
      rotation: {
        quarter_turns: typeof parameters.quarter_turns === "number" ? parameters.quarter_turns : state.rotation.quarter_turns,
        angle: typeof parameters.angle === "number" ? parameters.angle : state.rotation.angle,
      },
    }),
    diff: (from, to) => {
      const changed: PhotoParameters = {};
      if (from.rotation.quarter_turns !== to.rotation.quarter_turns) changed.quarter_turns = to.rotation.quarter_turns;
      if (differs(from.rotation.angle, to.rotation.angle)) changed.angle = roundToStep(to.rotation.angle, 0.1);
      return Object.keys(changed).length > 0 ? changed : null;
    },
    describe: (parameters) => {
      const parts: string[] = [];
      if (typeof parameters.quarter_turns === "number") parts.push(`Rotate ${parameters.quarter_turns * 90}°`);
      if (typeof parameters.angle === "number") parts.push(`Straighten ${signed(parameters.angle, 1)}°`);
      return parts.join(", ");
    },
  },
  "photo.flip": {
    type: "photo.flip",
    label: "Flip",
    stage: "geometry",
    parameters: {
      horizontal: { kind: "boolean", label: "Flip horizontal", defaultValue: false },
      vertical: { kind: "boolean", label: "Flip vertical", defaultValue: false },
    },
    mode: "subset",
    apply: (state, parameters) => ({
      ...state,
      flip: {
        horizontal: typeof parameters.horizontal === "boolean" ? parameters.horizontal : state.flip.horizontal,
        vertical: typeof parameters.vertical === "boolean" ? parameters.vertical : state.flip.vertical,
      },
    }),
    diff: (from, to) => {
      const changed: PhotoParameters = {};
      if (from.flip.horizontal !== to.flip.horizontal) changed.horizontal = to.flip.horizontal;
      if (from.flip.vertical !== to.flip.vertical) changed.vertical = to.flip.vertical;
      return Object.keys(changed).length > 0 ? changed : null;
    },
    describe: (parameters) => {
      const parts: string[] = [];
      if (typeof parameters.horizontal === "boolean") parts.push(parameters.horizontal ? "Flip horizontal" : "Unflip horizontal");
      if (typeof parameters.vertical === "boolean") parts.push(parameters.vertical ? "Flip vertical" : "Unflip vertical");
      return parts.join(", ");
    },
  },
};

/** Types in the order a state difference is sent (the source first). */
export const PHOTO_OPERATION_TYPES = Object.keys(photoOperations) as PhotoOperationType[];

export function isPhotoOperationType(type: string): type is PhotoOperationType {
  return Object.hasOwn(photoOperations, type);
}

/** Crop parameters rounded to 1e-6 and kept inside the image (x + width <= 1). */
export function normalizeCrop(crop: PhotoEditState["crop"]): PhotoParameters {
  const round = (value: number) => roundToStep(Math.min(1, Math.max(0, value)), 0.000001);
  const x = round(crop.x);
  const y = round(crop.y);
  const width = Math.max(0.000001, Math.min(round(crop.width), roundToStep(1 - x, 0.000001)));
  const height = Math.max(0.000001, Math.min(round(crop.height), roundToStep(1 - y, 0.000001)));
  return { x, y, width, height, aspect_ratio: crop.aspect_ratio ?? null };
}

function checkValue(name: string, spec: ParameterSpec, value: unknown): string | null {
  switch (spec.kind) {
    case "number": {
      if (typeof value !== "number" || !Number.isFinite(value)) return `${name} must be a number.`;
      if (spec.integer && !Number.isInteger(value)) return `${name} must be a whole number.`;
      if (value > spec.max || value < spec.min || (spec.exclusiveMin && value <= spec.min)) {
        return `${name} must be between ${spec.min} and ${spec.max}.`;
      }
      return null;
    }
    case "boolean":
      return typeof value === "boolean" ? null : `${name} must be true or false.`;
    case "uuid":
      return typeof value === "string" && UUID_PATTERN.test(value) ? null : `${name} must be a media id.`;
    case "aspect_ratio":
      if (value === null && spec.nullable) return null;
      return typeof value === "string" && ASPECT_RATIO_PATTERN.test(value) ? null : `${name} must look like "4:3".`;
  }
}

/**
 * Checks parameters against the definition (the same rules as the backend):
 * unknown fields, missing fields, types, ranges and the cross-field rule.
 * Returns the problems found (empty when valid).
 */
export function validatePhotoOperation(type: string, parameters: unknown): string[] {
  if (!isPhotoOperationType(type)) return [`Unknown photo operation type: ${type}.`];
  const definition = photoOperations[type];
  if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) return ["Parameters must be an object."];
  const values = parameters as PhotoParameters;
  const problems: string[] = [];
  for (const key of Object.keys(values)) {
    if (!Object.hasOwn(definition.parameters, key)) problems.push(`Unknown parameter: ${key}.`);
  }
  const names = Object.keys(definition.parameters);
  if (definition.mode === "subset" && !names.some((name) => Object.hasOwn(values, name))) {
    problems.push("At least one parameter is required.");
  }
  for (const name of names) {
    const present = Object.hasOwn(values, name);
    if (!present) {
      if (definition.mode === "all" && !definition.optional?.includes(name)) problems.push(`Missing parameter: ${name}.`);
      continue;
    }
    const problem = checkValue(name, definition.parameters[name], values[name]);
    if (problem) problems.push(problem);
  }
  if (problems.length === 0 && definition.check) {
    const problem = definition.check(values);
    if (problem) problems.push(problem);
  }
  return problems;
}

/** Applies a stored or local operation; types this client does not know leave the state unchanged. */
export function applyPhotoOperation(state: PhotoEditState, operation: { type: string; parameters: PhotoParameters }): PhotoEditState {
  if (!isPhotoOperationType(operation.type)) return state;
  if (validatePhotoOperation(operation.type, operation.parameters).length > 0) return state;
  return photoOperations[operation.type].apply(state, operation.parameters);
}

/** The operations turning `from` into `to`, one per changed type, in registry order. */
export function diffEditStates(from: PhotoEditState, to: PhotoEditState): PhotoOperationInput[] {
  const operations: PhotoOperationInput[] = [];
  for (const type of PHOTO_OPERATION_TYPES) {
    const parameters = photoOperations[type].diff(from, to);
    if (parameters) operations.push({ type, parameters });
  }
  return operations;
}

/**
 * Merges two operations of the same type sent back to back (absolute values:
 * the later value wins per field; a crop replaces the whole crop).
 */
export function mergePhotoOperations(earlier: PhotoOperationInput, later: PhotoOperationInput): PhotoOperationInput {
  if (earlier.type !== later.type) throw new Error("Only operations of the same type can be merged.");
  if (later.type === "photo.crop" || later.type === "photo.source") return later;
  return { type: later.type, parameters: { ...earlier.parameters, ...later.parameters } };
}

/** Readable description of an operation for the history list. */
export function describePhotoOperation(operation: { type: string; parameters: PhotoParameters }): string {
  if (!isPhotoOperationType(operation.type)) return operation.type;
  return photoOperations[operation.type].describe(operation.parameters) || photoOperations[operation.type].label;
}
