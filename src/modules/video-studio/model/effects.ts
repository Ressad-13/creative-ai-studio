/**
 * Keyframes, transitions and colour grading of the video studio: pure
 * functions shared by the replay mirror, the canvas preview and the export.
 * They mirror backend/app/schemas/operations_video.py (keyframe_value) and
 * backend/app/services/projects_video.py (_split_keyframes).
 */

export type KeyframeProperty = "opacity" | "scale" | "x" | "y";
export type Easing = "linear" | "ease";

export interface Keyframe {
  /** Time from the clip's start on the timeline. */
  atMs: number;
  value: number;
  /** Interpolation towards the next keyframe. */
  easing: Easing;
}

export type ClipKeyframes = Readonly<Record<KeyframeProperty, readonly Keyframe[]>>;

export const KEYFRAME_PROPERTIES: readonly KeyframeProperty[] = ["opacity", "scale", "x", "y"];

/** Accepted values and the neutral value (without keyframes) of each property. */
export const KEYFRAME_RANGES: Readonly<Record<KeyframeProperty, { min: number; max: number; neutral: number; step: number }>> = {
  opacity: { min: 0, max: 1, neutral: 1, step: 0.05 },
  scale: { min: 0.1, max: 4, neutral: 1, step: 0.05 },
  x: { min: -1, max: 1, neutral: 0, step: 0.01 },
  y: { min: -1, max: 1, neutral: 0, step: 0.01 },
};

export const emptyKeyframes = (): ClipKeyframes => ({ opacity: [], scale: [], x: [], y: [] });

/** smoothstep: the "ease" curve between two keyframes. */
export function ease(u: number): number {
  return u * u * (3 - 2 * u);
}

/**
 * Value of a property at `atMs` (from the clip's start): held before the first
 * and after the last keyframe, interpolated between (linear or eased by the
 * earlier keyframe). Null without keyframes.
 */
export function keyframeValue(keyframes: readonly Keyframe[], atMs: number): number | null {
  if (keyframes.length === 0) return null;
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (atMs <= first.atMs) return first.value;
  if (atMs >= last.atMs) return last.value;
  for (let index = 0; index < keyframes.length - 1; index += 1) {
    const a = keyframes[index];
    const b = keyframes[index + 1];
    if (a.atMs <= atMs && atMs <= b.atMs) {
      let u = (atMs - a.atMs) / (b.atMs - a.atMs);
      if (a.easing === "ease") u = ease(u);
      return a.value + (b.value - a.value) * u;
    }
  }
  return last.value;
}

/** Value of a property at `atMs`, or its neutral value without keyframes. */
export function propertyAt(keyframes: ClipKeyframes, property: KeyframeProperty, atMs: number): number {
  return keyframeValue(keyframes[property], atMs) ?? KEYFRAME_RANGES[property].neutral;
}

/**
 * Keyframes of the two parts of a clip cut `offsetMs` after its start (mirror
 * of projects_video._split_keyframes): each part keeps its keyframes (the
 * second shifted) plus one at the cut with the interpolated value when needed.
 */
export function splitKeyframes(keyframes: readonly Keyframe[], offsetMs: number): { before: Keyframe[]; after: Keyframe[] } {
  if (keyframes.length === 0) return { before: [], after: [] };
  const atCut = keyframeValue(keyframes, offsetMs)!;
  const before = keyframes.filter((k) => k.atMs <= offsetMs).map((k) => ({ ...k }));
  const after = keyframes.filter((k) => k.atMs >= offsetMs).map((k) => ({ ...k, atMs: k.atMs - offsetMs }));
  if ((before.length === 0 || before[before.length - 1].atMs !== offsetMs) && keyframes.some((k) => k.atMs > offsetMs)) {
    before.push({ atMs: offsetMs, value: atCut, easing: "linear" });
  }
  if ((after.length === 0 || after[0].atMs !== 0) && keyframes.some((k) => k.atMs < offsetMs)) {
    after.unshift({ atMs: 0, value: atCut, easing: "linear" });
  }
  return { before, after };
}

/** Keyframes with the one at `atMs` set to `value` (added, or replaced), kept ordered. */
export function setKeyframe(keyframes: readonly Keyframe[], atMs: number, value: number, easing: Easing = "linear"): Keyframe[] {
  const at = Math.max(0, Math.round(atMs));
  const others = keyframes.filter((k) => k.atMs !== at);
  const existing = keyframes.find((k) => k.atMs === at);
  return [...others, { atMs: at, value, easing: existing?.easing ?? easing }].sort((a, b) => a.atMs - b.atMs);
}

export function removeKeyframe(keyframes: readonly Keyframe[], atMs: number): Keyframe[] {
  return keyframes.filter((k) => k.atMs !== Math.round(atMs));
}

// --- Transitions -------------------------------------------------------------

export type TransitionKind = "fade" | "crossfade";

export interface Transition {
  kind: TransitionKind;
  durationMs: number;
}

/**
 * Progress of a clip's transitions at `localMs` (from its start) for a clip of
 * `lengthMs`: `alpha` multiplies the clip's opacity (crossfade: it dissolves
 * over what lies under it), `black` is the opacity of a black veil drawn over
 * the clip (fade from / to black), `gain` multiplies its sound (both kinds).
 * Each value is 0..1; overlapping in and out transitions multiply.
 */
export function transitionAt(
  transitionIn: Transition | null,
  transitionOut: Transition | null,
  localMs: number,
  lengthMs: number,
): { alpha: number; black: number; gain: number } {
  let alpha = 1;
  let visible = 1;
  let gain = 1;
  const apply = (transition: Transition | null, progress: number) => {
    if (!transition) return;
    const t = Math.min(1, Math.max(0, progress));
    if (transition.kind === "crossfade") alpha *= t;
    else visible *= t;
    gain *= t;
  };
  if (transitionIn) apply(transitionIn, localMs / transitionIn.durationMs);
  if (transitionOut) apply(transitionOut, (lengthMs - localMs) / transitionOut.durationMs);
  return { alpha, black: 1 - visible, gain };
}

// --- Colour grading ----------------------------------------------------------

export interface Grade {
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
}

export const NEUTRAL_GRADE: Grade = { brightness: 0, contrast: 0, saturation: 0, temperature: 0 };
export const GRADE_FIELDS: readonly (keyof Grade)[] = ["brightness", "contrast", "saturation", "temperature"];

export function isNeutralGrade(grade: Grade): boolean {
  return GRADE_FIELDS.every((field) => grade[field] === 0);
}

/**
 * Multipliers of the grade (-100..100 each, 0 neutral), the same as CSS
 * filters: brightness(b) contrast(c) saturate(s), then the temperature as a
 * per-channel multiply (warm: less blue, cool: less red), always <= 1 so that a
 * "multiply" composite with a colour reproduces it exactly.
 */
export function gradeFactors(grade: Grade): { brightness: number; contrast: number; saturation: number; red: number; green: number; blue: number } {
  const t = Math.max(-100, Math.min(100, grade.temperature)) / 100;
  return {
    brightness: 1 + grade.brightness / 100,
    contrast: 1 + grade.contrast / 100,
    saturation: 1 + grade.saturation / 100,
    red: t < 0 ? 1 + 0.3 * t : 1,
    green: 1 - 0.06 * Math.abs(t),
    blue: t > 0 ? 1 - 0.3 * t : 1,
  };
}

/** The CSS filter of a grade without its temperature (for CanvasRenderingContext2D.filter); "none" when neutral. */
export function cssFilter(grade: Grade): string {
  const f = gradeFactors(grade);
  const parts: string[] = [];
  if (grade.brightness !== 0) parts.push(`brightness(${f.brightness})`);
  if (grade.contrast !== 0) parts.push(`contrast(${f.contrast})`);
  if (grade.saturation !== 0) parts.push(`saturate(${f.saturation})`);
  return parts.length ? parts.join(" ") : "none";
}

/** The colour multiplied over the clip for its temperature, or null when neutral. */
export function temperatureColor(grade: Grade): string | null {
  if (grade.temperature === 0) return null;
  const f = gradeFactors(grade);
  const byte = (value: number) => Math.round(value * 255);
  return `rgb(${byte(f.red)}, ${byte(f.green)}, ${byte(f.blue)})`;
}

const clampByte = (value: number) => (value < 0 ? 0 : value > 255 ? 255 : value);

/**
 * Applies a grade to RGBA pixels in place, with the formulas of the CSS
 * filters (Filter Effects spec: brightness and contrast as linear transfer
 * functions, saturate as the feColorMatrix saturate matrix), then the
 * temperature. Used where CanvasRenderingContext2D.filter is not supported
 * (Safari), so that the preview and the export look the same everywhere.
 */
export function gradePixels(data: Uint8ClampedArray | number[], grade: Grade): void {
  if (isNeutralGrade(grade)) return;
  const f = gradeFactors(grade);
  const s = f.saturation;
  // feColorMatrix type="saturate" (luminance weights of the spec).
  const m = [
    0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
  ];
  const lut = new Float64Array(256);
  for (let value = 0; value < 256; value += 1) {
    const bright = clampByte(value * f.brightness);
    lut[value] = clampByte((bright - 127.5) * f.contrast + 127.5);
  }
  for (let index = 0; index < data.length; index += 4) {
    const r = lut[data[index]];
    const g = lut[data[index + 1]];
    const b = lut[data[index + 2]];
    data[index] = Math.round(clampByte(m[0] * r + m[1] * g + m[2] * b) * f.red);
    data[index + 1] = Math.round(clampByte(m[3] * r + m[4] * g + m[5] * b) * f.green);
    data[index + 2] = Math.round(clampByte(m[6] * r + m[7] * g + m[8] * b) * f.blue);
  }
}
