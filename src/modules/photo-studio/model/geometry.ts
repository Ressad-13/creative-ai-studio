import type { PhotoCropState, PhotoFlipState } from "@/types/photo";
import type { PhotoEditState } from "./state";

/**
 * Geometry of the render (pure functions, unit-tested).
 *
 * Order, from the original to the output:
 *   1. crop: the rectangle (x, y, width, height), normalized to the original
 *      (backend contract: "normalized to the source");
 *   2. flip: horizontal and/or vertical, in the cropped frame;
 *   3. rotate: quarter turns clockwise, then the fine straightening angle.
 *      Straightening keeps the output frame and scales the content up just
 *      enough to cover it (no empty corners).
 *
 * The crop tool edits the rectangle in the *oriented* frame (after flip and
 * quarter turns, the way the user sees the photo); orientRect/unorientRect
 * convert between the two.
 */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RenderGeometry {
  /** Crop rectangle in source pixels. */
  crop: Rect;
  /** Output size in source pixels (the cropped size after quarter turns). */
  width: number;
  height: number;
  /** Total clockwise rotation in radians (quarter turns + straightening). */
  rotation: number;
  /** Uniform scale covering the frame when straightened (1 without angle). */
  fillScale: number;
  flipX: 1 | -1;
  flipY: 1 | -1;
}

const DEG = Math.PI / 180;

export function normalizeQuarterTurns(turns: number): 0 | 1 | 2 | 3 {
  return (((Math.round(turns) % 4) + 4) % 4) as 0 | 1 | 2 | 3;
}

/** Scale that makes a w×h frame rotated by `angleDegrees` cover the unrotated frame. */
export function straightenScale(width: number, height: number, angleDegrees: number): number {
  const theta = Math.abs(angleDegrees) * DEG;
  if (theta === 0 || width <= 0 || height <= 0) return 1;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return Math.max((width * cos + height * sin) / width, (width * sin + height * cos) / height);
}

export function computeRenderGeometry(state: Pick<PhotoEditState, "crop" | "rotation" | "flip">, sourceWidth: number, sourceHeight: number): RenderGeometry {
  const crop: Rect = {
    x: state.crop.x * sourceWidth,
    y: state.crop.y * sourceHeight,
    width: Math.max(1e-6, state.crop.width * sourceWidth),
    height: Math.max(1e-6, state.crop.height * sourceHeight),
  };
  const turns = normalizeQuarterTurns(state.rotation.quarter_turns);
  const swap = turns % 2 === 1;
  const width = swap ? crop.height : crop.width;
  const height = swap ? crop.width : crop.height;
  return {
    crop,
    width,
    height,
    rotation: (turns * 90 + state.rotation.angle) * DEG,
    fillScale: straightenScale(width, height, state.rotation.angle),
    flipX: state.flip.horizontal ? -1 : 1,
    flipY: state.flip.vertical ? -1 : 1,
  };
}

/** Pixel size of the preview: the output size scaled down so its long edge is at most `maxEdge`. */
export function previewSize(width: number, height: number, maxEdge: number): { width: number; height: number; scale: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}

function rotateRectClockwise(rect: Rect): Rect {
  return { x: 1 - rect.y - rect.height, y: rect.x, width: rect.height, height: rect.width };
}

function rotateRectCounterClockwise(rect: Rect): Rect {
  return { x: rect.y, y: 1 - rect.x - rect.width, width: rect.height, height: rect.width };
}

function flipRect(rect: Rect, flip: PhotoFlipState): Rect {
  return {
    x: flip.horizontal ? 1 - rect.x - rect.width : rect.x,
    y: flip.vertical ? 1 - rect.y - rect.height : rect.y,
    width: rect.width,
    height: rect.height,
  };
}

/** A normalized rectangle of the original, seen in the oriented frame (flip, then quarter turns). */
export function orientRect(rect: Rect, flip: PhotoFlipState, quarterTurns: number): Rect {
  let result = flipRect(rect, flip);
  for (let turn = 0; turn < normalizeQuarterTurns(quarterTurns); turn++) result = rotateRectClockwise(result);
  return result;
}

/** Inverse of orientRect: a rectangle of the oriented frame back in the original's coordinates. */
export function unorientRect(rect: Rect, flip: PhotoFlipState, quarterTurns: number): Rect {
  let result = rect;
  for (let turn = 0; turn < normalizeQuarterTurns(quarterTurns); turn++) result = rotateRectCounterClockwise(result);
  return flipRect(result, flip);
}

/** Pixel size of the whole original in the oriented frame. */
export function orientedSize(sourceWidth: number, sourceHeight: number, quarterTurns: number): { width: number; height: number } {
  return normalizeQuarterTurns(quarterTurns) % 2 === 1
    ? { width: sourceHeight, height: sourceWidth }
    : { width: sourceWidth, height: sourceHeight };
}

/** "4:3" -> 4/3; null for a free ratio or an invalid value. */
export function parseAspectRatio(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^([1-9][0-9]{0,2}):([1-9][0-9]{0,2})$/.exec(value);
  return match ? Number(match[1]) / Number(match[2]) : null;
}

/**
 * Largest rectangle of pixel ratio `ratio` (width / height) inside `bounds`
 * (normalized, in a frame of `frameWidth`×`frameHeight` pixels), centered on
 * the bounds' center.
 */
export function fitRatio(bounds: Rect, ratio: number, frameWidth: number, frameHeight: number): Rect {
  const boundsRatio = (bounds.width * frameWidth) / (bounds.height * frameHeight);
  let { width, height } = bounds;
  if (boundsRatio > ratio) width = (ratio * height * frameHeight) / frameWidth;
  else height = (width * frameWidth) / (ratio * frameHeight);
  return { x: bounds.x + (bounds.width - width) / 2, y: bounds.y + (bounds.height - height) / 2, width, height };
}

const FULL: Rect = { x: 0, y: 0, width: 1, height: 1 };

/** The default crop for a preset: the largest centered rectangle of that ratio (the full frame when free). */
export function cropForRatio(ratio: number | null, frameWidth: number, frameHeight: number): Rect {
  return ratio === null ? { ...FULL } : fitRatio(FULL, ratio, frameWidth, frameHeight);
}

export type CropHandle = "move" | "nw" | "ne" | "sw" | "se";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Moves the crop (handle "move") or drags one of its corners by (dx, dy),
 * normalized to the frame, keeping it inside the frame, at least `minSize`
 * wide and high, and at the pixel ratio when one is set (the opposite corner
 * stays fixed).
 */
export function dragCrop(
  rect: Rect,
  handle: CropHandle,
  dx: number,
  dy: number,
  { ratio, frameWidth, frameHeight, minSize = 0.05 }: { ratio: number | null; frameWidth: number; frameHeight: number; minSize?: number },
): Rect {
  if (handle === "move") {
    return {
      x: clamp(rect.x + dx, 0, 1 - rect.width),
      y: clamp(rect.y + dy, 0, 1 - rect.height),
      width: rect.width,
      height: rect.height,
    };
  }
  const west = handle === "nw" || handle === "sw";
  const north = handle === "nw" || handle === "ne";
  // The fixed corner and the room available from it.
  const anchorX = west ? rect.x + rect.width : rect.x;
  const anchorY = north ? rect.y + rect.height : rect.y;
  const roomX = west ? anchorX : 1 - anchorX;
  const roomY = north ? anchorY : 1 - anchorY;
  let width = clamp(rect.width + (west ? -dx : dx), minSize, roomX);
  let height = clamp(rect.height + (north ? -dy : dy), minSize, roomY);
  if (ratio !== null) {
    // Follow the larger relative change, then fit inside the room.
    const heightForWidth = (width * frameWidth) / (ratio * frameHeight);
    const widthForHeight = (ratio * height * frameHeight) / frameWidth;
    if (Math.abs(width - rect.width) / rect.width >= Math.abs(height - rect.height) / rect.height) height = heightForWidth;
    else width = widthForHeight;
    if (height > roomY) {
      height = roomY;
      width = (ratio * height * frameHeight) / frameWidth;
    }
    if (width > roomX) {
      width = roomX;
      height = (width * frameWidth) / (ratio * frameHeight);
    }
  }
  return { x: west ? anchorX - width : anchorX, y: north ? anchorY - height : anchorY, width, height };
}

/** The crop state for an oriented-frame rectangle (converted back to the original's coordinates). */
export function cropFromOriented(rect: Rect, aspectRatio: string | null, flip: PhotoFlipState, quarterTurns: number): PhotoCropState {
  const source = unorientRect(rect, flip, quarterTurns);
  return { ...source, aspect_ratio: aspectRatio };
}
