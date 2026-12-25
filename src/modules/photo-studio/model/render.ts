import { computeRenderGeometry, previewSize, type RenderGeometry } from "./geometry";
import { curvesStep, detailStep, gradeStep, hslStep, levelsStep, lutStep, vignetteStep } from "./render-advanced";
import { createLayersStep } from "./render-layers";
import type { PhotoEditState } from "./state";

/**
 * Render pipeline: the preview is derived from (original, edit state), the
 * original is never modified.
 *
 *   original --geometry (crop, flip, rotate: canvas transforms)--> oriented pixels
 *            --pixel steps (RenderStep, in order, on RGBA ImageData)--> preview
 *
 * This file is pure (no DOM): the plan says what to draw, the pixel steps
 * work on any RGBA buffer, so both are unit-tested in Node. The canvas side
 * lives in canvas-renderer.ts. Advanced tools (curves, HSL, masks...) add a
 * RenderStep to the list given to createRenderPlan; nothing else changes.
 */
export interface PixelBuffer {
  /** RGBA, 8 bits per channel (ImageData.data). */
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export type PixelKernel = (buffer: PixelBuffer) => void;

/** Where the buffer comes from: the geometry and the scale of output pixels per source pixel. */
export interface RenderContext {
  geometry: RenderGeometry;
  scale: number;
}

export interface RenderStep {
  id: string;
  label: string;
  /** True when the step leaves the pixels unchanged for this state (it is then skipped). */
  isIdentity: (state: PhotoEditState) => boolean;
  /** Prepares the kernel once per render (lookup tables...), applied in place to the buffer. */
  prepare: (state: PhotoEditState, context: RenderContext) => PixelKernel;
}

// --- Colour helpers -------------------------------------------------------

function srgbToLinear(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  const v = Math.min(1, Math.max(0, value));
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055;
}

const LINEAR = Float64Array.from({ length: 256 }, (_, index) => srgbToLinear(index / 255));

function lut(map: (value: number) => number): Uint8ClampedArray {
  return Uint8ClampedArray.from({ length: 256 }, (_, index) => Math.round(map(index) * 255));
}

function applyChannelLuts(buffer: PixelBuffer, red: Uint8ClampedArray, green: Uint8ClampedArray, blue: Uint8ClampedArray) {
  const { data } = buffer;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = red[data[i]];
    data[i + 1] = green[data[i + 1]];
    data[i + 2] = blue[data[i + 2]];
  }
}

// --- Steps ----------------------------------------------------------------

/** White balance (temperature, tint) and exposure, as channel gains in linear light. */
export function whiteBalanceGains(temperature: number, tint: number): [number, number, number] {
  const t = temperature / 100;
  const m = tint / 100;
  return [(1 + 0.3 * t) * (1 + 0.1 * m), 1 - 0.25 * m, (1 - 0.3 * t) * (1 + 0.1 * m)];
}

export const exposureWhiteBalanceStep: RenderStep = {
  id: "exposure-white-balance",
  label: "Exposition et balance des blancs",
  isIdentity: ({ adjust }) => adjust.exposure === 0 && adjust.temperature === 0 && adjust.tint === 0,
  prepare: ({ adjust }) => {
    const exposure = 2 ** adjust.exposure;
    const [r, g, b] = whiteBalanceGains(adjust.temperature, adjust.tint);
    const channel = (gain: number) => lut((index) => linearToSrgb(LINEAR[index] * exposure * gain));
    const red = channel(r);
    const green = channel(g);
    const blue = channel(b);
    return (buffer) => applyChannelLuts(buffer, red, green, blue);
  },
};

/** Tone curve of one channel value (0..1): black and white points, then contrast around mid-grey. */
export function toneCurve(value: number, { contrast, whites, blacks }: { contrast: number; whites: number; blacks: number }): number {
  const whitePoint = 1 - 0.25 * (whites / 100);
  const blackPoint = -0.25 * (blacks / 100);
  let v = (value - blackPoint) / (whitePoint - blackPoint);
  v = (v - 0.5) * (1 + contrast / 100) + 0.5;
  return Math.min(1, Math.max(0, v));
}

export const toneStep: RenderStep = {
  id: "tone",
  label: "Contraste, hautes lumières, ombres, blancs et noirs",
  isIdentity: ({ adjust }) =>
    adjust.contrast === 0 && adjust.highlights === 0 && adjust.shadows === 0 && adjust.whites === 0 && adjust.blacks === 0,
  prepare: ({ adjust }) => {
    const curve = lut((index) => toneCurve(index / 255, adjust));
    const shadows = (0.3 * adjust.shadows) / 100;
    const highlights = (0.3 * adjust.highlights) / 100;
    const local = shadows !== 0 || highlights !== 0;
    return (buffer) => {
      applyChannelLuts(buffer, curve, curve, curve);
      if (!local) return;
      const { data } = buffer;
      for (let i = 0; i < data.length; i += 4) {
        const luma = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
        const offset = 255 * (shadows * (1 - luma) ** 2 + highlights * luma ** 2);
        data[i] += offset;
        data[i + 1] += offset;
        data[i + 2] += offset;
      }
    };
  },
};

export const colorStep: RenderStep = {
  id: "color",
  label: "Vibrance et saturation",
  isIdentity: ({ adjust }) => adjust.vibrance === 0 && adjust.saturation === 0,
  prepare: ({ adjust }) => {
    const saturation = adjust.saturation / 100;
    const vibrance = adjust.vibrance / 100;
    return ({ data }) => {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        // Vibrance boosts the less saturated colours more.
        const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
        const factor = Math.max(0, 1 + saturation + vibrance * (1 - chroma));
        data[i] = luma + (r - luma) * factor;
        data[i + 1] = luma + (g - luma) * factor;
        data[i + 2] = luma + (b - luma) * factor;
      }
    };
  },
};

/**
 * The pixel steps, in order: exposure and white balance (linear light),
 * levels, tone (contrast, highlights, shadows, whites, blacks), curves,
 * vibrance and saturation, colour mixer, colour wheels, LUT, detail, the
 * adjustment layers (each through its mask), then the post-crop vignette.
 */
export const layersStep: RenderStep = createLayersStep(() => [exposureWhiteBalanceStep, toneStep, colorStep]);

export const DEFAULT_PIXEL_STEPS: readonly RenderStep[] = [
  exposureWhiteBalanceStep,
  levelsStep,
  toneStep,
  curvesStep,
  colorStep,
  hslStep,
  gradeStep,
  lutStep,
  detailStep,
  layersStep,
  vignetteStep,
];

// --- Plan -----------------------------------------------------------------

export interface RenderPlan {
  geometry: RenderGeometry;
  /** Preview canvas size in pixels and its scale relative to source pixels. */
  output: { width: number; height: number; scale: number };
  /** Steps that change the pixels for this state, in order. */
  pixelSteps: RenderStep[];
}

/** Long edge of the preview canvas: keeps per-pixel work interactive on phones. */
export const DEFAULT_PREVIEW_MAX_EDGE = 2048;

export function createRenderPlan(
  state: PhotoEditState,
  source: { width: number; height: number },
  { maxEdge = DEFAULT_PREVIEW_MAX_EDGE, steps = DEFAULT_PIXEL_STEPS }: { maxEdge?: number; steps?: readonly RenderStep[] } = {},
): RenderPlan {
  const geometry = computeRenderGeometry(state, source.width, source.height);
  return {
    geometry,
    output: previewSize(geometry.width, geometry.height, maxEdge),
    pixelSteps: steps.filter((step) => !step.isIdentity(state)),
  };
}

/** Runs the plan's pixel steps on a buffer, in place. */
export function applyPixelSteps(buffer: PixelBuffer, state: PhotoEditState, steps: readonly RenderStep[], context?: RenderContext): void {
  const ctx = context ?? { geometry: computeRenderGeometry(state, buffer.width, buffer.height), scale: 1 };
  for (const step of steps) step.prepare(state, ctx)(buffer);
}
