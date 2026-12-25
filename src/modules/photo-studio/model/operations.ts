import {
  ADJUST_KEYS,
  copyCurve,
  CURVE_CHANNELS,
  curvesEqual,
  detailEqual,
  HSL_FIELDS,
  HSL_RANGES,
  levelsEqual,
  NEUTRAL_LEVELS,
  vignetteEqual,
  gradeEqual,
  lutEqual,
  GRADE_FIELDS,
  GRADE_WHEELS,
  type GradeField,
  type GradeWheelName,
  type AdjustKey,
  type CurveChannel,
  type HslField,
  type HslRangeName,
  type PhotoEditState,
} from "./state";
import {
  applyLayerOperation,
  describeLayerOperation,
  LAYER_OPERATION_TYPES,
  validateLayerOperation,
  type LayerOperationType,
} from "./layers";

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
export type StandardOperationType =
  | "photo.source"
  | "photo.adjust"
  | "photo.crop"
  | "photo.rotate"
  | "photo.flip"
  | "photo.curves"
  | "photo.levels"
  | "photo.hsl"
  | "photo.detail"
  | "photo.vignette"
  | "photo.grade"
  | "photo.lut";

/** Every photo.* type: the standard ones (diffed from states) and the layer ones (sent explicitly). */
export type PhotoOperationType = StandardOperationType | LayerOperationType;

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

/** A point curve: 2..16 points [x, y], integers 0..255, x strictly increasing. */
export interface CurveParameter {
  kind: "curve";
  label: string;
}

/** One hue range of photo.hsl: a non-empty subset of hue, saturation, luminance (-100..100). */
export interface HslRangeParameter {
  kind: "hsl_range";
  label: string;
}

/** One colour wheel of photo.grade: a non-empty subset of hue (0..360), amount (0..100), luminance (-100..100). */
export interface GradeWheelParameter {
  kind: "grade_wheel";
  label: string;
}

/** The table of photo.lut: {name, size 2..17, data base64 of size³ RGB triples}, or null (none). */
export interface LutParameter {
  kind: "lut";
  label: string;
}

export type ParameterSpec = NumberParameter | BooleanParameter | TextParameter | CurveParameter | HslRangeParameter | GradeWheelParameter | LutParameter;

export const CURVE_MAX_POINTS = 16;

/** Which part of the render pipeline an operation affects (render.ts). */
export type RenderStage = "source" | "geometry" | "pixels";

export interface PhotoOperationDefinition {
  type: StandardOperationType;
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
  exposure: { kind: "number", label: "Exposition", min: EXPOSURE_RANGE.min, max: EXPOSURE_RANGE.max, defaultValue: 0, step: 0.01, unit: "EV" },
  contrast: slider("Contraste"),
  highlights: slider("Hautes lumières"),
  shadows: slider("Ombres"),
  whites: slider("Blancs"),
  blacks: slider("Noirs"),
  temperature: slider("Température"),
  tint: slider("Teinte verte/magenta"),
  vibrance: slider("Vibrance"),
  saturation: slider("Saturation"),
};

const percent = (label: string, defaultValue: number): NumberParameter => ({ kind: "number", label, min: 0, max: 100, defaultValue, step: 1 });

export const LEVELS_PARAMETERS = {
  black: { kind: "number", label: "Noir d'entrée", min: 0, max: 254, defaultValue: 0, step: 1, integer: true },
  white: { kind: "number", label: "Blanc d'entrée", min: 1, max: 255, defaultValue: 255, step: 1, integer: true },
  gamma: { kind: "number", label: "Gamma", min: 0.1, max: 9.99, defaultValue: 1, step: 0.01 },
  output_black: { kind: "number", label: "Noir de sortie", min: 0, max: 255, defaultValue: 0, step: 1, integer: true },
  output_white: { kind: "number", label: "Blanc de sortie", min: 0, max: 255, defaultValue: 255, step: 1, integer: true },
} as const satisfies Record<string, NumberParameter>;

export const DETAIL_PARAMETERS = {
  sharpness: percent("Netteté", 0),
  clarity: slider("Clarté"),
} as const satisfies Record<string, NumberParameter>;

export const VIGNETTE_PARAMETERS = {
  amount: slider("Intensité"),
  midpoint: percent("Point médian", 50),
  feather: percent("Contour progressif", 50),
  roundness: percent("Rondeur", 0),
} as const satisfies Record<string, NumberParameter>;

export const GRADE_WHEEL_PARAMETERS = {
  hue: { kind: "number", label: "Teinte", min: 0, max: 360, defaultValue: 0, step: 1, unit: "°" },
  amount: percent("Intensité", 0),
  luminance: slider("Luminance"),
} as const satisfies Record<GradeField, NumberParameter>;

export const GRADE_WHEEL_LABELS: Record<GradeWheelName, string> = { shadows: "Ombres", midtones: "Tons moyens", highlights: "Hautes lumières" };
export const LUT_MAX_SIZE = 17;
export const LUT_INTENSITY: NumberParameter = percent("Intensité", 100);

export const HSL_RANGE_LABELS: Record<HslRangeName, string> = {
  red: "Rouge",
  orange: "Orange",
  yellow: "Jaune",
  green: "Vert",
  aqua: "Turquoise",
  blue: "Bleu",
  purple: "Violet",
  magenta: "Magenta",
};

export const HSL_FIELD_LABELS: Record<HslField, string> = { hue: "Teinte", saturation: "Saturation", luminance: "Luminance" };

export const CURVE_CHANNEL_LABELS: Record<CurveChannel, string> = { rgb: "RGB", red: "Rouge", green: "Vert", blue: "Bleu" };

/** Problem with a curve, or null when it is valid (same rules as the backend). */
export function checkCurve(value: unknown): string | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > CURVE_MAX_POINTS) return `une courbe demande de 2 à ${CURVE_MAX_POINTS} points`;
  let previous = -1;
  for (const point of value) {
    if (!Array.isArray(point) || point.length !== 2 || !point.every((v) => Number.isInteger(v) && v >= 0 && v <= 255)) {
      return "les points de la courbe doivent être [x, y] avec des entiers de 0 à 255";
    }
    if (point[0] <= previous) return "les points de la courbe doivent avoir des x strictement croissants";
    previous = point[0];
  }
  return null;
}

/** Normalizes curve points: rounded, clamped, sorted, one point per x. */
export function normalizeCurve(points: readonly (readonly number[])[]): [number, number][] {
  const rounded = points
    .map((point) => [Math.round(Math.min(255, Math.max(0, point[0]))), Math.round(Math.min(255, Math.max(0, point[1])))] as [number, number])
    .sort((a, b) => a[0] - b[0]);
  return rounded.filter((point, index) => index === 0 || point[0] !== rounded[index - 1][0]);
}

const unit = (label: string, exclusiveMin = false): NumberParameter => ({
  kind: "number",
  label,
  min: 0,
  max: 1,
  defaultValue: label === "Largeur" || label === "Hauteur" ? 1 : 0,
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
const SLIDER = slider("");

function pickNumbers(parameters: PhotoParameters, keys: readonly string[]): Record<string, number> {
  return Object.fromEntries(keys.filter((key) => typeof parameters[key] === "number").map((key) => [key, parameters[key] as number]));
}

function numberDiff<T extends Record<string, number>>(from: T, to: T, specs: Record<keyof T & string, NumberParameter>): PhotoParameters | null {
  const changed: PhotoParameters = {};
  for (const key of Object.keys(specs) as (keyof T & string)[]) if (differs(from[key], to[key])) changed[key] = clampToSpec(to[key], specs[key]);
  return Object.keys(changed).length > 0 ? changed : null;
}

function describeNumbers(parameters: PhotoParameters, specs: Record<string, NumberParameter>): string {
  return Object.keys(specs)
    .filter((key) => typeof parameters[key] === "number")
    .map((key) => `${specs[key].label} ${specs[key].min < 0 ? signed(parameters[key] as number) : String(parameters[key])}`)
    .join(", ");
}

export const photoOperations: Record<StandardOperationType, PhotoOperationDefinition> = {
  "photo.source": {
    type: "photo.source",
    label: "Photo",
    stage: "source",
    parameters: { media_id: { kind: "uuid", label: "Média" } },
    mode: "all",
    apply: (state, parameters) => ({ ...state, sourceMediaId: String(parameters.media_id) }),
    diff: (from, to) => (to.sourceMediaId && to.sourceMediaId !== from.sourceMediaId ? { media_id: to.sourceMediaId } : null),
    describe: () => "Photo choisie",
  },
  "photo.adjust": {
    type: "photo.adjust",
    label: "Réglages",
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
          return key === "exposure" ? `Exposition ${signed(value, 2)} EV` : `${ADJUST_PARAMETERS[key].label} ${signed(value)}`;
        })
        .join(", "),
  },
  "photo.crop": {
    type: "photo.crop",
    label: "Recadrer",
    stage: "geometry",
    parameters: {
      x: unit("X"),
      y: unit("Y"),
      width: unit("Largeur", true),
      height: unit("Hauteur", true),
      aspect_ratio: { kind: "aspect_ratio", label: "Format", nullable: true },
    },
    mode: "all",
    optional: ["aspect_ratio"],
    check: (parameters) => {
      const { x, y, width, height } = parameters as Record<string, number>;
      return x + width > 1 + CROP_TOLERANCE || y + height > 1 + CROP_TOLERANCE
        ? "Le rectangle de recadrage doit rester dans l'image."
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
      if (!differs(x, 0) && !differs(y, 0) && !differs(width, 1) && !differs(height, 1)) return "Recadrage retiré";
      return parameters.aspect_ratio ? `Recadrage ${String(parameters.aspect_ratio)}` : "Recadrage (libre)";
    },
  },
  "photo.rotate": {
    type: "photo.rotate",
    label: "Rotation",
    stage: "geometry",
    parameters: {
      quarter_turns: { kind: "number", label: "Quarts de tour", min: 0, max: 3, defaultValue: 0, step: 1, integer: true },
      angle: { kind: "number", label: "Redresser", min: ANGLE_RANGE.min, max: ANGLE_RANGE.max, defaultValue: 0, step: 0.1, unit: "°" },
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
      if (typeof parameters.quarter_turns === "number") parts.push(`Rotation ${parameters.quarter_turns * 90}°`);
      if (typeof parameters.angle === "number") parts.push(`Redressement ${signed(parameters.angle, 1)}°`);
      return parts.join(", ");
    },
  },
  "photo.flip": {
    type: "photo.flip",
    label: "Miroir",
    stage: "geometry",
    parameters: {
      horizontal: { kind: "boolean", label: "Miroir horizontal", defaultValue: false },
      vertical: { kind: "boolean", label: "Miroir vertical", defaultValue: false },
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
      if (typeof parameters.horizontal === "boolean") parts.push(parameters.horizontal ? "Miroir horizontal" : "Annuler le miroir horizontal");
      if (typeof parameters.vertical === "boolean") parts.push(parameters.vertical ? "Miroir vertical" : "Annuler le miroir vertical");
      return parts.join(", ");
    },
  },
  "photo.curves": {
    type: "photo.curves",
    label: "Courbes",
    stage: "pixels",
    parameters: Object.fromEntries(CURVE_CHANNELS.map((channel) => [channel, { kind: "curve", label: CURVE_CHANNEL_LABELS[channel] }])),
    mode: "subset",
    apply: (state, parameters) => {
      const curves = { ...state.curves };
      for (const channel of CURVE_CHANNELS) if (Array.isArray(parameters[channel])) curves[channel] = copyCurve(parameters[channel] as number[][]);
      return { ...state, curves };
    },
    diff: (from, to) => {
      const changed: PhotoParameters = {};
      for (const channel of CURVE_CHANNELS) {
        if (!curvesEqual(from.curves[channel], to.curves[channel])) changed[channel] = normalizeCurve(to.curves[channel]);
      }
      return Object.keys(changed).length > 0 ? changed : null;
    },
    describe: (parameters) => {
      const channels = CURVE_CHANNELS.filter((channel) => Array.isArray(parameters[channel]));
      return `Courbes (${channels.map((channel) => CURVE_CHANNEL_LABELS[channel]).join(", ")})`;
    },
  },
  "photo.levels": {
    type: "photo.levels",
    label: "Niveaux",
    stage: "pixels",
    parameters: LEVELS_PARAMETERS,
    mode: "all",
    optional: ["output_black", "output_white"],
    check: (parameters) => ((parameters.white as number) <= (parameters.black as number) ? "Le blanc doit être supérieur au noir." : null),
    apply: (state, parameters) => ({
      ...state,
      levels: {
        black: parameters.black as number,
        white: parameters.white as number,
        gamma: parameters.gamma as number,
        output_black: typeof parameters.output_black === "number" ? parameters.output_black : NEUTRAL_LEVELS.output_black,
        output_white: typeof parameters.output_white === "number" ? parameters.output_white : NEUTRAL_LEVELS.output_white,
      },
    }),
    diff: (from, to) => {
      if (levelsEqual(from.levels, to.levels)) return null;
      const levels = to.levels;
      const black = clampToSpec(levels.black, LEVELS_PARAMETERS.black);
      return {
        black,
        white: Math.max(black + 1, clampToSpec(levels.white, LEVELS_PARAMETERS.white)),
        gamma: clampToSpec(levels.gamma, LEVELS_PARAMETERS.gamma),
        output_black: clampToSpec(levels.output_black, LEVELS_PARAMETERS.output_black),
        output_white: clampToSpec(levels.output_white, LEVELS_PARAMETERS.output_white),
      };
    },
    describe: (parameters) => `Niveaux ${String(parameters.black)}–${String(parameters.white)}, gamma ${(parameters.gamma as number).toFixed(2)}`,
  },
  "photo.hsl": {
    type: "photo.hsl",
    label: "Mélangeur de couleurs",
    stage: "pixels",
    parameters: Object.fromEntries(HSL_RANGES.map((name) => [name, { kind: "hsl_range", label: HSL_RANGE_LABELS[name] }])),
    mode: "subset",
    apply: (state, parameters) => {
      const hsl = { ...state.hsl };
      for (const name of HSL_RANGES) {
        const range = parameters[name] as Record<string, unknown> | undefined;
        if (!range) continue;
        const next = { ...hsl[name] };
        for (const field of HSL_FIELDS) if (typeof range[field] === "number") next[field] = range[field] as number;
        hsl[name] = next;
      }
      return { ...state, hsl };
    },
    diff: (from, to) => {
      const changed: PhotoParameters = {};
      for (const name of HSL_RANGES) {
        const fields: Record<string, number> = {};
        for (const field of HSL_FIELDS) {
          if (differs(from.hsl[name][field], to.hsl[name][field])) fields[field] = clampToSpec(to.hsl[name][field], SLIDER);
        }
        if (Object.keys(fields).length > 0) changed[name] = fields;
      }
      return Object.keys(changed).length > 0 ? changed : null;
    },
    describe: (parameters) =>
      HSL_RANGES.filter((name) => parameters[name])
        .map((name) => {
          const range = parameters[name] as Record<string, number>;
          const parts = HSL_FIELDS.filter((field) => typeof range[field] === "number").map((field) => `${HSL_FIELD_LABELS[field].toLowerCase()} ${signed(range[field])}`);
          return `${HSL_RANGE_LABELS[name]} ${parts.join(" ")}`;
        })
        .join(", "),
  },
  "photo.detail": {
    type: "photo.detail",
    label: "Détail",
    stage: "pixels",
    parameters: DETAIL_PARAMETERS,
    mode: "subset",
    apply: (state, parameters) => ({ ...state, detail: { ...state.detail, ...pickNumbers(parameters, ["sharpness", "clarity"]) } }),
    diff: (from, to) => (detailEqual(from.detail, to.detail) ? null : numberDiff(from.detail, to.detail, DETAIL_PARAMETERS)),
    describe: (parameters) => describeNumbers(parameters, DETAIL_PARAMETERS),
  },
  "photo.vignette": {
    type: "photo.vignette",
    label: "Vignette",
    stage: "pixels",
    parameters: VIGNETTE_PARAMETERS,
    mode: "subset",
    apply: (state, parameters) => ({
      ...state,
      vignette: { ...state.vignette, ...pickNumbers(parameters, ["amount", "midpoint", "feather", "roundness"]) },
    }),
    diff: (from, to) => (vignetteEqual(from.vignette, to.vignette) ? null : numberDiff(from.vignette, to.vignette, VIGNETTE_PARAMETERS)),
    describe: (parameters) => `Vignette : ${describeNumbers(parameters, VIGNETTE_PARAMETERS)}`,
  },
  "photo.grade": {
    type: "photo.grade",
    label: "Roues de couleur",
    stage: "pixels",
    parameters: {
      ...Object.fromEntries(GRADE_WHEELS.map((name) => [name, { kind: "grade_wheel", label: GRADE_WHEEL_LABELS[name] }])),
      balance: slider("Balance"),
    },
    mode: "subset",
    apply: (state, parameters) => {
      const grade = { ...state.grade };
      for (const name of GRADE_WHEELS) {
        const wheel = parameters[name] as Record<string, unknown> | undefined;
        if (!wheel) continue;
        const next = { ...grade[name] };
        for (const field of GRADE_FIELDS) if (typeof wheel[field] === "number") next[field] = wheel[field] as number;
        grade[name] = next;
      }
      if (typeof parameters.balance === "number") grade.balance = parameters.balance;
      return { ...state, grade };
    },
    diff: (from, to) => {
      if (gradeEqual(from.grade, to.grade)) return null;
      const changed: PhotoParameters = {};
      for (const name of GRADE_WHEELS) {
        const fields: Record<string, number> = {};
        for (const field of GRADE_FIELDS) {
          if (differs(from.grade[name][field], to.grade[name][field])) fields[field] = clampToSpec(to.grade[name][field], GRADE_WHEEL_PARAMETERS[field]);
        }
        if (Object.keys(fields).length > 0) changed[name] = fields;
      }
      if (differs(from.grade.balance, to.grade.balance)) changed.balance = clampToSpec(to.grade.balance, SLIDER);
      return Object.keys(changed).length > 0 ? changed : null;
    },
    describe: (parameters) => {
      const parts = GRADE_WHEELS.filter((name) => parameters[name]).map((name) => {
        const wheel = parameters[name] as Record<string, number>;
        const fields = GRADE_FIELDS.filter((field) => typeof wheel[field] === "number").map((field) => `${GRADE_WHEEL_PARAMETERS[field].label.toLowerCase()} ${field === "luminance" ? signed(wheel[field]) : String(wheel[field])}`);
        return `${GRADE_WHEEL_LABELS[name]} ${fields.join(" ")}`;
      });
      if (typeof parameters.balance === "number") parts.push(`balance ${signed(parameters.balance)}`);
      return `Roues de couleur : ${parts.join(", ")}`;
    },
  },
  "photo.lut": {
    type: "photo.lut",
    label: "LUT",
    stage: "pixels",
    parameters: { lut: { kind: "lut", label: "Table" }, intensity: LUT_INTENSITY },
    mode: "subset",
    apply: (state, parameters) => {
      const lut = { ...state.lut };
      if (Object.hasOwn(parameters, "lut")) {
        const table = parameters.lut as { name: string; size: number; data: string } | null;
        Object.assign(lut, table ? { name: table.name, size: table.size, data: table.data } : { name: null, size: 0, data: null });
      }
      if (typeof parameters.intensity === "number") lut.intensity = parameters.intensity;
      return { ...state, lut };
    },
    diff: (from, to) => {
      if (lutEqual(from.lut, to.lut)) return null;
      const changed: PhotoParameters = {};
      if (from.lut.data !== to.lut.data || from.lut.name !== to.lut.name || from.lut.size !== to.lut.size) {
        changed.lut = to.lut.data === null ? null : { name: to.lut.name ?? "LUT", size: to.lut.size, data: to.lut.data };
      }
      if (differs(from.lut.intensity, to.lut.intensity)) changed.intensity = clampToSpec(to.lut.intensity, LUT_INTENSITY);
      return changed;
    },
    describe: (parameters) => {
      const parts: string[] = [];
      if (Object.hasOwn(parameters, "lut")) {
        const table = parameters.lut as { name: string } | null;
        parts.push(table ? `LUT “${table.name}”` : "LUT retirée");
      }
      if (typeof parameters.intensity === "number") parts.push(`intensité ${String(parameters.intensity)} %`);
      return parts.join(", ");
    },
  },
};

/** Types in the order a state difference is sent (the source first). */
export const PHOTO_OPERATION_TYPES = Object.keys(photoOperations) as StandardOperationType[];

export function isLayerOperationType(type: string): type is LayerOperationType {
  return (LAYER_OPERATION_TYPES as readonly string[]).includes(type);
}

function isStandardType(type: string): type is StandardOperationType {
  return Object.hasOwn(photoOperations, type);
}

export function isPhotoOperationType(type: string): type is PhotoOperationType {
  return isStandardType(type) || isLayerOperationType(type);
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
      if (typeof value !== "number" || !Number.isFinite(value)) return `${name} doit être un nombre.`;
      if (spec.integer && !Number.isInteger(value)) return `${name} doit être un nombre entier.`;
      if (value > spec.max || value < spec.min || (spec.exclusiveMin && value <= spec.min)) {
        return `${name} doit être compris entre ${spec.min} et ${spec.max}.`;
      }
      return null;
    }
    case "boolean":
      return typeof value === "boolean" ? null : `${name} doit être vrai ou faux.`;
    case "uuid":
      return typeof value === "string" && UUID_PATTERN.test(value) ? null : `${name} doit être un identifiant de média.`;
    case "aspect_ratio":
      if (value === null && spec.nullable) return null;
      return typeof value === "string" && ASPECT_RATIO_PATTERN.test(value) ? null : `${name} doit ressembler à "4:3".`;
    case "curve": {
      const problem = checkCurve(value);
      return problem ? `${name}: ${problem}.` : null;
    }
    case "grade_wheel": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return `${name} doit être un objet.`;
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length === 0) return `${name} demande au moins un champ parmi hue, amount, luminance.`;
      for (const [field, fieldValue] of entries) {
        if (!(GRADE_FIELDS as readonly string[]).includes(field)) return `Paramètre inconnu : ${name}.${field}.`;
        const problem = checkValue(`${name}.${field}`, GRADE_WHEEL_PARAMETERS[field as GradeField], fieldValue);
        if (problem) return problem;
      }
      return null;
    }
    case "lut": {
      if (value === null) return null;
      if (typeof value !== "object" || Array.isArray(value)) return `${name} doit être un objet ou null.`;
      const table = value as Record<string, unknown>;
      if (Object.keys(table).some((key) => !["name", "size", "data"].includes(key))) return `${name} a des champs inconnus.`;
      if (typeof table.name !== "string" || table.name.trim() === "" || table.name.length > 80) return `${name}.name doit faire de 1 à 80 caractères.`;
      if (!Number.isInteger(table.size) || (table.size as number) < 2 || (table.size as number) > LUT_MAX_SIZE) return `${name}.size doit valoir de 2 à ${LUT_MAX_SIZE}.`;
      const size = table.size as number;
      const expected = 4 * Math.ceil((size ** 3 * 3) / 3);
      if (typeof table.data !== "string" || table.data.length !== expected || !/^[A-Za-z0-9+/]*={0,2}$/.test(table.data)) return `${name}.data doit être le base64 de size³ triplets RVB.`;
      return null;
    }
    case "hsl_range": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) return `${name} doit être un objet.`;
      const entries = Object.entries(value as Record<string, unknown>);
      if (entries.length === 0) return `${name} demande au moins un champ parmi hue, saturation, luminance.`;
      for (const [field, fieldValue] of entries) {
        if (!(HSL_FIELDS as readonly string[]).includes(field)) return `Paramètre inconnu : ${name}.${field}.`;
        const problem = checkValue(`${name}.${field}`, SLIDER, fieldValue);
        if (problem) return problem;
      }
      return null;
    }
  }
}

/**
 * Checks parameters against the definition (the same rules as the backend):
 * unknown fields, missing fields, types, ranges and the cross-field rule.
 * Returns the problems found (empty when valid).
 */
export function validatePhotoOperation(type: string, parameters: unknown): string[] {
  if (!isPhotoOperationType(type)) return [`Type d'opération photo inconnu : ${type}.`];
  if (typeof parameters !== "object" || parameters === null || Array.isArray(parameters)) return ["Les paramètres doivent être un objet."];
  if (isLayerOperationType(type)) return validateLayerOperation(type, parameters as PhotoParameters);
  const definition = photoOperations[type];
  const values = parameters as PhotoParameters;
  const problems: string[] = [];
  for (const key of Object.keys(values)) {
    if (!Object.hasOwn(definition.parameters, key)) problems.push(`Paramètre inconnu : ${key}.`);
  }
  const names = Object.keys(definition.parameters);
  if (definition.mode === "subset" && !names.some((name) => Object.hasOwn(values, name))) {
    problems.push("Au moins un paramètre est obligatoire.");
  }
  for (const name of names) {
    const present = Object.hasOwn(values, name);
    if (!present) {
      if (definition.mode === "all" && !definition.optional?.includes(name)) problems.push(`Paramètre manquant : ${name}.`);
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
  if (isLayerOperationType(operation.type)) return applyLayerOperation(state, operation.type, operation.parameters);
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

/** True when two queued operations can be merged into one (absolute values of the same fields). */
export function canMergePhotoOperations(earlier: PhotoOperationInput, later: PhotoOperationInput): boolean {
  if (earlier.type !== later.type) return false;
  if (later.type === "photo.layer_update") {
    // Only the same layer, and adjust is merged per field below.
    return earlier.parameters.layer_id === later.parameters.layer_id;
  }
  return !isLayerOperationType(later.type);
}

/**
 * Merges two operations of the same type sent back to back (absolute values:
 * the later value wins per field; a crop replaces the whole crop).
 */
export function mergePhotoOperations(earlier: PhotoOperationInput, later: PhotoOperationInput): PhotoOperationInput {
  if (earlier.type !== later.type) throw new Error("Seules les opérations du même type peuvent être fusionnées.");
  if (later.type === "photo.crop" || later.type === "photo.source" || later.type === "photo.levels") return later;
  if (later.type === "photo.layer_update") {
    const adjust = { ...((earlier.parameters.adjust as object | undefined) ?? {}), ...((later.parameters.adjust as object | undefined) ?? {}) };
    return { type: later.type, parameters: { ...earlier.parameters, ...later.parameters, ...(Object.keys(adjust).length > 0 ? { adjust } : {}) } };
  }
  if (later.type === "photo.grade") {
    const parameters: PhotoParameters = { ...earlier.parameters };
    for (const [name, wheel] of Object.entries(later.parameters)) {
      parameters[name] = typeof wheel === "number" ? wheel : { ...((parameters[name] as Record<string, number> | undefined) ?? {}), ...(wheel as Record<string, number>) };
    }
    return { type: later.type, parameters };
  }
  if (later.type === "photo.hsl") {
    const parameters: PhotoParameters = { ...earlier.parameters };
    for (const [name, range] of Object.entries(later.parameters)) {
      parameters[name] = { ...((parameters[name] as Record<string, number> | undefined) ?? {}), ...(range as Record<string, number>) };
    }
    return { type: later.type, parameters };
  }
  return { type: later.type, parameters: { ...earlier.parameters, ...later.parameters } };
}

/** Readable description of an operation for the history list. */
export function describePhotoOperation(operation: { type: string; parameters: PhotoParameters }): string {
  if (!isPhotoOperationType(operation.type)) return operation.type;
  if (isLayerOperationType(operation.type)) return describeLayerOperation(operation.type, operation.parameters);
  return photoOperations[operation.type].describe(operation.parameters) || photoOperations[operation.type].label;
}
