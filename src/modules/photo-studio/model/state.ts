import type { PhotoAdjustState, PhotoCropState, PhotoFlipState, PhotoRotationState, PhotoState } from "@/types/photo";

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

/** True when the edits leave the original unchanged (geometry and pixels). */
export function hasNoEdits(state: PhotoEditState): boolean {
  return (
    isNeutralAdjust(state.adjust) &&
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
    a.flip.vertical === b.flip.vertical
  );
}
