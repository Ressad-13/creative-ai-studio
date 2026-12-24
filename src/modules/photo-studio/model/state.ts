import type {
  PhotoAdjustState,
  PhotoCropState,
  PhotoCurvesState,
  PhotoDetailState,
  PhotoFlipState,
  PhotoGradeState,
  PhotoHslRangeState,
  PhotoHslState,
  PhotoLayerState,
  PhotoLevelsState,
  PhotoLutState,
  PhotoRotationState,
  PhotoState,
  PhotoVignetteState,
} from "@/types/photo";

/**
 * The edit state of a photo project, mirroring the backend photo state
 * (GET /api/v1/projects/{id}/photo-state, schema_version 1) without the
 * bookkeeping fields. It only *describes* the edits: the original image is
 * never modified, the preview is derived from (original, state) by the render
 * pipeline (render.ts).
 */
export interface PhotoEditState {
  sourceMediaId: string | null;
  adjust: PhotoAdjustState;
  crop: PhotoCropState;
  rotation: PhotoRotationState;
  flip: PhotoFlipState;
  curves: PhotoCurvesState;
  levels: PhotoLevelsState;
  hsl: PhotoHslState;
  detail: PhotoDetailState;
  vignette: PhotoVignetteState;
  /** Colour wheels of shadows, midtones and highlights. */
  grade: PhotoGradeState;
  /** 3D lookup table (data null: none). */
  lut: PhotoLutState;
  /** Adjustment layers, bottom first. */
  layers: PhotoLayer[];
}

export type PhotoLayer = PhotoLayerState;
export type PhotoLayerMask = PhotoLayer["mask"];
export const MAX_LAYERS = 8;
export const MAX_STROKES = 500;
export const MAX_STROKE_POINTS = 2000;

export function newLayer(id: string, name: string): PhotoLayer {
  return {
    id,
    name,
    visible: true,
    opacity: 1,
    adjust: { ...NEUTRAL_ADJUST },
    mask: { kind: "full", invert: false, linear: null, radial: null, strokes: [] },
  };
}

/** Deep copy of layers (the result can be changed freely). */
export function copyLayers(layers: readonly PhotoLayer[]): PhotoLayer[] {
  return layers.map((layer) => ({
    ...layer,
    adjust: { ...NEUTRAL_ADJUST, ...layer.adjust },
    mask: {
      kind: layer.mask.kind,
      invert: layer.mask.invert,
      linear: layer.mask.linear ? { ...layer.mask.linear } : null,
      radial: layer.mask.radial ? { ...layer.mask.radial } : null,
      strokes: layer.mask.strokes.map((stroke) => ({ ...stroke, points: stroke.points.map((point) => [point[0], point[1]]) })),
    },
  }));
}

/** True when the layer changes the pixels (visible, some opacity, a non-neutral adjustment). */
export function layerHasEffect(layer: PhotoLayer): boolean {
  return layer.visible && layer.opacity > 0 && !isNeutralAdjust(layer.adjust);
}

export type CurveChannel = keyof PhotoCurvesState;
/** A curve point [input, output], integers 0..255. */
export type CurvePoint = [number, number];
export type HslRangeName = keyof PhotoHslState;
export type HslField = keyof PhotoHslRangeState;

export const CURVE_CHANNELS: readonly CurveChannel[] = ["rgb", "red", "green", "blue"];
export const HSL_RANGES: readonly HslRangeName[] = ["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"];
export const HSL_FIELDS: readonly HslField[] = ["hue", "saturation", "luminance"];
export const IDENTITY_CURVE: readonly CurvePoint[] = Object.freeze([
  [0, 0],
  [255, 255],
]) as readonly CurvePoint[];
export const NEUTRAL_LEVELS: Readonly<PhotoLevelsState> = Object.freeze({ black: 0, white: 255, gamma: 1, output_black: 0, output_white: 255 });
export const NEUTRAL_DETAIL: Readonly<PhotoDetailState> = Object.freeze({ sharpness: 0, clarity: 0 });
export const NEUTRAL_VIGNETTE: Readonly<PhotoVignetteState> = Object.freeze({ amount: 0, midpoint: 50, feather: 50, roundness: 0 });

export type GradeWheelName = "shadows" | "midtones" | "highlights";
export const GRADE_WHEELS: readonly GradeWheelName[] = ["shadows", "midtones", "highlights"];
export const GRADE_FIELDS = ["hue", "amount", "luminance"] as const;
export type GradeField = (typeof GRADE_FIELDS)[number];

export function neutralGrade(): PhotoGradeState {
  return {
    shadows: { hue: 0, amount: 0, luminance: 0 },
    midtones: { hue: 0, amount: 0, luminance: 0 },
    highlights: { hue: 0, amount: 0, luminance: 0 },
    balance: 0,
  };
}

export function copyGrade(grade: PhotoGradeState): PhotoGradeState {
  return { shadows: { ...grade.shadows }, midtones: { ...grade.midtones }, highlights: { ...grade.highlights }, balance: grade.balance };
}

export const NO_LUT: Readonly<PhotoLutState> = Object.freeze({ name: null, size: 0, data: null, intensity: 100 });

export function identityCurves(): PhotoCurvesState {
  return { rgb: copyCurve(IDENTITY_CURVE), red: copyCurve(IDENTITY_CURVE), green: copyCurve(IDENTITY_CURVE), blue: copyCurve(IDENTITY_CURVE) };
}

export function neutralHsl(): PhotoHslState {
  return Object.fromEntries(HSL_RANGES.map((name) => [name, { hue: 0, saturation: 0, luminance: 0 }])) as unknown as PhotoHslState;
}

export function copyCurve(points: readonly (readonly number[])[]): CurvePoint[] {
  return points.map((point) => [point[0], point[1]] as CurvePoint);
}

export type AdjustKey = keyof PhotoAdjustState;

/** Order of the adjust sliders (and of the backend fields). */
export const ADJUST_KEYS: readonly AdjustKey[] = [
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
];

export const NEUTRAL_ADJUST: Readonly<PhotoAdjustState> = Object.freeze({
  exposure: 0,
  contrast: 0,
  highlights: 0,
  shadows: 0,
  whites: 0,
  blacks: 0,
  temperature: 0,
  tint: 0,
  vibrance: 0,
  saturation: 0,
});

export const FULL_CROP: Readonly<PhotoCropState> = Object.freeze({ x: 0, y: 0, width: 1, height: 1, aspect_ratio: null });

/** The neutral state (the backend defaults): no source, no edit. */
export function emptyEditState(): PhotoEditState {
  return {
    sourceMediaId: null,
    adjust: { ...NEUTRAL_ADJUST },
    crop: { ...FULL_CROP },
    rotation: { quarter_turns: 0, angle: 0 },
    flip: { horizontal: false, vertical: false },
    curves: identityCurves(),
    levels: { ...NEUTRAL_LEVELS },
    hsl: neutralHsl(),
    detail: { ...NEUTRAL_DETAIL },
    vignette: { ...NEUTRAL_VIGNETTE },
    grade: neutralGrade(),
    lut: { ...NO_LUT },
    layers: [],
  };
}

/** The edit state of a backend photo state (copied: the result can be changed freely). */
export function fromPhotoState(state: PhotoState): PhotoEditState {
  return {
    sourceMediaId: state.source_media_id,
    adjust: { ...state.adjust },
    crop: { ...state.crop, aspect_ratio: state.crop.aspect_ratio ?? null },
    rotation: { ...state.rotation },
    flip: { ...state.flip },
    curves: {
      rgb: copyCurve(state.curves.rgb),
      red: copyCurve(state.curves.red),
      green: copyCurve(state.curves.green),
      blue: copyCurve(state.curves.blue),
    },
    levels: { ...state.levels },
    hsl: Object.fromEntries(HSL_RANGES.map((name) => [name, { ...state.hsl[name] }])) as unknown as PhotoHslState,
    detail: { ...state.detail },
    vignette: { ...state.vignette },
    grade: copyGrade(state.grade ?? neutralGrade()),
    lut: { ...(state.lut ?? NO_LUT) },
    layers: copyLayers(state.layers ?? []),
  };
}

const EPSILON = 1e-9;
const near = (a: number, b: number) => Math.abs(a - b) <= EPSILON;

export function isFullCrop(crop: PhotoCropState): boolean {
  return near(crop.x, 0) && near(crop.y, 0) && near(crop.width, 1) && near(crop.height, 1);
}

export function isNeutralAdjust(adjust: PhotoAdjustState): boolean {
  return ADJUST_KEYS.every((key) => near(adjust[key], 0));
}

export function curvesEqual(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): boolean {
  return a.length === b.length && a.every((point, index) => point[0] === b[index][0] && point[1] === b[index][1]);
}

export function isIdentityCurve(points: readonly (readonly number[])[]): boolean {
  return points.every((point) => point[0] === point[1]);
}

export function isNeutralCurves(curves: PhotoCurvesState): boolean {
  return CURVE_CHANNELS.every((channel) => isIdentityCurve(curves[channel]));
}

export function levelsEqual(a: PhotoLevelsState, b: PhotoLevelsState): boolean {
  return a.black === b.black && a.white === b.white && near(a.gamma, b.gamma) && a.output_black === b.output_black && a.output_white === b.output_white;
}

export function isNeutralLevels(levels: PhotoLevelsState): boolean {
  return levelsEqual(levels, NEUTRAL_LEVELS);
}

export function isNeutralHsl(hsl: PhotoHslState): boolean {
  return HSL_RANGES.every((name) => HSL_FIELDS.every((field) => near(hsl[name][field], 0)));
}

export function hslEqual(a: PhotoHslState, b: PhotoHslState): boolean {
  return HSL_RANGES.every((name) => HSL_FIELDS.every((field) => near(a[name][field], b[name][field])));
}

const DETAIL_KEYS = ["sharpness", "clarity"] as const;
const VIGNETTE_KEYS = ["amount", "midpoint", "feather", "roundness"] as const;

export function detailEqual(a: PhotoDetailState, b: PhotoDetailState): boolean {
  return DETAIL_KEYS.every((key) => near(a[key], b[key]));
}

export function vignetteEqual(a: PhotoVignetteState, b: PhotoVignetteState): boolean {
  return VIGNETTE_KEYS.every((key) => near(a[key], b[key]));
}

export function isNeutralGrade(grade: PhotoGradeState): boolean {
  return near(grade.balance, 0) && GRADE_WHEELS.every((name) => near(grade[name].amount, 0) && near(grade[name].luminance, 0));
}

export function gradeEqual(a: PhotoGradeState, b: PhotoGradeState): boolean {
  return near(a.balance, b.balance) && GRADE_WHEELS.every((name) => GRADE_FIELDS.every((field) => near(a[name][field], b[name][field])));
}

export function hasLut(lut: PhotoLutState): boolean {
  return lut.data !== null && lut.size >= 2 && lut.intensity > 0;
}

export function lutEqual(a: PhotoLutState, b: PhotoLutState): boolean {
  return a.data === b.data && a.name === b.name && a.size === b.size && near(a.intensity, b.intensity);
}

/** True when the pixel edits (everything but geometry and the source) leave the pixels unchanged. */
export function hasNoPixelEdits(state: PhotoEditState): boolean {
  return (
    isNeutralAdjust(state.adjust) &&
    isNeutralCurves(state.curves) &&
    isNeutralLevels(state.levels) &&
    isNeutralHsl(state.hsl) &&
    near(state.detail.sharpness, 0) &&
    near(state.detail.clarity, 0) &&
    near(state.vignette.amount, 0) &&
    isNeutralGrade(state.grade) &&
    !hasLut(state.lut) &&
    !state.layers.some(layerHasEffect)
  );
}

/** True when the edits leave the original unchanged (geometry and pixels). */
export function hasNoEdits(state: PhotoEditState): boolean {
  return (
    hasNoPixelEdits(state) &&
    isFullCrop(state.crop) &&
    state.rotation.quarter_turns === 0 &&
    near(state.rotation.angle, 0) &&
    !state.flip.horizontal &&
    !state.flip.vertical
  );
}

export function editStatesEqual(a: PhotoEditState, b: PhotoEditState): boolean {
  return (
    a.sourceMediaId === b.sourceMediaId &&
    ADJUST_KEYS.every((key) => near(a.adjust[key], b.adjust[key])) &&
    near(a.crop.x, b.crop.x) &&
    near(a.crop.y, b.crop.y) &&
    near(a.crop.width, b.crop.width) &&
    near(a.crop.height, b.crop.height) &&
    (a.crop.aspect_ratio ?? null) === (b.crop.aspect_ratio ?? null) &&
    a.rotation.quarter_turns === b.rotation.quarter_turns &&
    near(a.rotation.angle, b.rotation.angle) &&
    a.flip.horizontal === b.flip.horizontal &&
    a.flip.vertical === b.flip.vertical &&
    CURVE_CHANNELS.every((channel) => curvesEqual(a.curves[channel], b.curves[channel])) &&
    levelsEqual(a.levels, b.levels) &&
    hslEqual(a.hsl, b.hsl) &&
    detailEqual(a.detail, b.detail) &&
    vignetteEqual(a.vignette, b.vignette) &&
    gradeEqual(a.grade, b.grade) &&
    lutEqual(a.lut, b.lut) &&
    layersEqual(a.layers, b.layers)
  );
}

export function layersEqual(a: readonly PhotoLayer[], b: readonly PhotoLayer[]): boolean {
  return a.length === b.length && a.every((layer, index) => JSON.stringify(layer) === JSON.stringify(b[index]));
}
