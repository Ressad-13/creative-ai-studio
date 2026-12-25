import type { PhotoHslState, PhotoLevelsState, PhotoVignetteState } from "@/types/photo";
import type { PixelBuffer, RenderStep } from "./render";
import { applyGrade, applyLut, lutFromBase64, type Lut3d } from "@/lib/color/grading";
import {
  hasLut,
  isNeutralGrade,
  HSL_RANGES,
  isIdentityCurve,
  isNeutralCurves,
  isNeutralHsl,
  isNeutralLevels,
  type HslRangeName,
  type PhotoEditState,
} from "./state";

/**
 * Advanced pixel steps (pure, no DOM, unit-tested on RGBA buffers):
 * levels, point curves, colour mixer (HSL per hue range), detail
 * (sharpness, clarity) and the post-crop vignette. Each is the rendering of
 * one photo.* operation (model/operations.ts) and is skipped while neutral.
 *
 * Sizes that depend on the image (clarity radius, vignette shape) are
 * relative to the buffer, so the preview and the full-resolution export look
 * the same; sharpness works at the pixel level of the buffer.
 */

// --- Lookup tables --------------------------------------------------------

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Levels of one value (0..255): input black/white/gamma, then output range. */
export function levelsValue(value: number, levels: PhotoLevelsState): number {
  const range = Math.max(1, levels.white - levels.black);
  const normalized = clamp01((value - levels.black) / range);
  const gamma = levels.gamma > 0 ? normalized ** (1 / levels.gamma) : normalized;
  return levels.output_black + gamma * (levels.output_white - levels.output_black);
}

export function levelsLut(levels: PhotoLevelsState): Uint8ClampedArray {
  return Uint8ClampedArray.from({ length: 256 }, (_, index) => Math.round(levelsValue(index, levels)));
}

/**
 * Monotone cubic interpolation (Fritsch-Carlson) through the curve points,
 * as a 256-entry table: no overshoot between points, flat outside them.
 */
export function curveLut(points: readonly (readonly number[])[]): Uint8ClampedArray {
  const table = new Uint8ClampedArray(256);
  const n = points.length;
  if (n === 0) {
    for (let i = 0; i < 256; i++) table[i] = i;
    return table;
  }
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  if (n === 1) return table.fill(ys[0]);
  const slopes: number[] = [];
  for (let k = 0; k < n - 1; k++) slopes.push((ys[k + 1] - ys[k]) / Math.max(1e-9, xs[k + 1] - xs[k]));
  const tangents: number[] = new Array(n);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let k = 1; k < n - 1; k++) tangents[k] = slopes[k - 1] * slopes[k] <= 0 ? 0 : (slopes[k - 1] + slopes[k]) / 2;
  for (let k = 0; k < n - 1; k++) {
    if (slopes[k] === 0) {
      tangents[k] = 0;
      tangents[k + 1] = 0;
      continue;
    }
    const a = tangents[k] / slopes[k];
    const b = tangents[k + 1] / slopes[k];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      tangents[k] = t * a * slopes[k];
      tangents[k + 1] = t * b * slopes[k];
    }
  }
  let segment = 0;
  for (let x = 0; x < 256; x++) {
    if (x <= xs[0]) {
      table[x] = Math.round(ys[0]);
      continue;
    }
    if (x >= xs[n - 1]) {
      table[x] = Math.round(ys[n - 1]);
      continue;
    }
    while (segment < n - 2 && x > xs[segment + 1]) segment++;
    const h = xs[segment + 1] - xs[segment];
    const t = (x - xs[segment]) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const y =
      (2 * t3 - 3 * t2 + 1) * ys[segment] +
      (t3 - 2 * t2 + t) * h * tangents[segment] +
      (-2 * t3 + 3 * t2) * ys[segment + 1] +
      (t3 - t2) * h * tangents[segment + 1];
    table[x] = Math.round(Math.min(255, Math.max(0, y)));
  }
  return table;
}

function applyLuts(buffer: PixelBuffer, red: Uint8ClampedArray, green: Uint8ClampedArray, blue: Uint8ClampedArray) {
  const { data } = buffer;
  for (let i = 0; i < data.length; i += 4) {
    data[i] = red[data[i]];
    data[i + 1] = green[data[i + 1]];
    data[i + 2] = blue[data[i + 2]];
  }
}

export const levelsStep: RenderStep = {
  id: "levels",
  label: "Niveaux",
  isIdentity: (state) => isNeutralLevels(state.levels),
  prepare: (state) => {
    const table = levelsLut(state.levels);
    return (buffer) => applyLuts(buffer, table, table, table);
  },
};

/** The per-channel tables of the curves: the channel curve, then the RGB curve. */
export function curvesLuts(curves: PhotoEditState["curves"]): [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray] {
  const master = curveLut(curves.rgb);
  const compose = (points: readonly (readonly number[])[]) => {
    const channel = isIdentityCurve(points) ? null : curveLut(points);
    return Uint8ClampedArray.from({ length: 256 }, (_, index) => master[channel ? channel[index] : index]);
  };
  return [compose(curves.red), compose(curves.green), compose(curves.blue)];
}

export const curvesStep: RenderStep = {
  id: "curves",
  label: "Courbes",
  isIdentity: (state) => isNeutralCurves(state.curves),
  prepare: (state) => {
    const [red, green, blue] = curvesLuts(state.curves);
    return (buffer) => applyLuts(buffer, red, green, blue);
  },
};

// --- Colour mixer (HSL per hue range) -------------------------------------

/** Centre hue (degrees) of each range, in order around the wheel. */
export const HSL_RANGE_HUES: Record<HslRangeName, number> = {
  red: 0,
  orange: 30,
  yellow: 60,
  green: 120,
  aqua: 180,
  blue: 240,
  purple: 270,
  magenta: 300,
};

/** Largest hue shift (degrees) of a range at ±100. */
export const HSL_MAX_HUE_SHIFT = 30;

/**
 * Weight of each range at a hue (degrees): a raised cosine between the two
 * neighbouring centres, so the weights always add up to 1 and the result is
 * smooth around the wheel.
 */
export function hueWeights(hue: number): Record<HslRangeName, number> {
  const h = ((hue % 360) + 360) % 360;
  const weights = Object.fromEntries(HSL_RANGES.map((name) => [name, 0])) as Record<HslRangeName, number>;
  for (let i = 0; i < HSL_RANGES.length; i++) {
    const from = HSL_RANGES[i];
    const to = HSL_RANGES[(i + 1) % HSL_RANGES.length];
    const start = HSL_RANGE_HUES[from];
    const end = HSL_RANGE_HUES[to] === 0 ? 360 : HSL_RANGE_HUES[to];
    if (h >= start && h < end) {
      const t = (h - start) / (end - start);
      const w = 0.5 * (1 + Math.cos(Math.PI * t));
      weights[from] = w;
      weights[to] += 1 - w;
      break;
    }
  }
  return weights;
}

/** Per-degree tables (360 entries): hue shift in degrees, saturation factor, luminance amount (-1..1). */
export function hslTables(hsl: PhotoHslState): { hue: Float32Array; saturation: Float32Array; luminance: Float32Array } {
  const hue = new Float32Array(360);
  const saturation = new Float32Array(360);
  const luminance = new Float32Array(360);
  for (let degree = 0; degree < 360; degree++) {
    const weights = hueWeights(degree);
    let h = 0;
    let s = 0;
    let l = 0;
    for (const name of HSL_RANGES) {
      const w = weights[name];
      if (w === 0) continue;
      h += w * hsl[name].hue;
      s += w * hsl[name].saturation;
      l += w * hsl[name].luminance;
    }
    hue[degree] = (h / 100) * HSL_MAX_HUE_SHIFT;
    saturation[degree] = Math.max(0, 1 + s / 100);
    luminance[degree] = l / 100;
  }
  return { hue, saturation, luminance };
}

function hueToRgb(p: number, q: number, t: number): number {
  let x = t;
  if (x < 0) x += 1;
  if (x > 1) x -= 1;
  if (x < 1 / 6) return p + (q - p) * 6 * x;
  if (x < 1 / 2) return q;
  if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
  return p;
}

export const hslStep: RenderStep = {
  id: "hsl",
  label: "Mélangeur de couleurs",
  isIdentity: (state) => isNeutralHsl(state.hsl),
  prepare: (state) => {
    const tables = hslTables(state.hsl);
    return ({ data }) => {
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i] / 255;
        const g = data[i + 1] / 255;
        const b = data[i + 2] / 255;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const chroma = max - min;
        if (chroma < 1e-6) continue; // greys have no hue: unchanged
        let l = (max + min) / 2;
        let s = chroma / (1 - Math.abs(2 * l - 1));
        let h: number;
        if (max === r) h = ((g - b) / chroma) % 6;
        else if (max === g) h = (b - r) / chroma + 2;
        else h = (r - g) / chroma + 4;
        h *= 60;
        if (h < 0) h += 360;
        const index = Math.round(h) % 360;
        // Luminance acts on coloured pixels only, in proportion to their saturation.
        const lum = tables.luminance[index] * Math.min(1, s);
        h = (h + tables.hue[index] + 360) % 360;
        s = Math.min(1, s * tables.saturation[index]);
        l = lum > 0 ? l + (1 - l) * lum * 0.5 : l + l * lum * 0.5;
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        const hk = h / 360;
        data[i] = Math.round(255 * hueToRgb(p, q, hk + 1 / 3));
        data[i + 1] = Math.round(255 * hueToRgb(p, q, hk));
        data[i + 2] = Math.round(255 * hueToRgb(p, q, hk - 1 / 3));
      }
    };
  },
};

// --- Detail (sharpness, clarity) ------------------------------------------

/** One box-blur pass of radius r on a single-channel image (edges clamped), into `out`. */
function boxBlurPass(source: Float32Array, out: Float32Array, width: number, height: number, radius: number, horizontal: boolean) {
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const step = horizontal ? 1 : width;
  const size = 2 * radius + 1;
  for (let line = 0; line < lines; line++) {
    const base = horizontal ? line * width : line;
    let sum = 0;
    for (let k = -radius; k <= radius; k++) sum += source[base + Math.min(length - 1, Math.max(0, k)) * step];
    for (let x = 0; x < length; x++) {
      out[base + x * step] = sum / size;
      const add = Math.min(length - 1, x + radius + 1);
      const remove = Math.max(0, x - radius);
      sum += source[base + add * step] - source[base + remove * step];
    }
  }
}

/** Approximate Gaussian blur: three box passes in each direction (single channel). */
export function blurChannel(source: Float32Array, width: number, height: number, radius: number, passes = 3): Float32Array {
  const r = Math.max(0, Math.round(radius));
  const current = Float32Array.from(source);
  if (r === 0) return current;
  const scratch = new Float32Array(source.length);
  for (let pass = 0; pass < passes; pass++) {
    boxBlurPass(current, scratch, width, height, r, true);
    boxBlurPass(scratch, current, width, height, r, false);
  }
  return current;
}

/** Clarity blur radius for a buffer: 2 % of its short edge (relative, so preview and export match). */
export function clarityRadius(width: number, height: number): number {
  return Math.max(1, Math.round(Math.min(width, height) * 0.02));
}

export const detailStep: RenderStep = {
  id: "detail",
  label: "Netteté et clarté",
  isIdentity: ({ detail }) => detail.sharpness === 0 && detail.clarity === 0,
  prepare: ({ detail }) => {
    const sharpness = (detail.sharpness / 100) * 1.5;
    const clarity = (detail.clarity / 100) * 0.7;
    return ({ data, width, height }) => {
      const count = width * height;
      const luma = new Float32Array(count);
      for (let p = 0, i = 0; p < count; p++, i += 4) luma[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      const fine = sharpness !== 0 ? blurChannel(luma, width, height, 1, 1) : null;
      const coarse = clarity !== 0 ? blurChannel(luma, width, height, clarityRadius(width, height)) : null;
      for (let p = 0, i = 0; p < count; p++, i += 4) {
        const l = luma[p];
        let delta = 0;
        if (fine) delta += sharpness * (l - fine[p]);
        if (coarse) {
          // Midtones get the most local contrast; deep shadows and highlights are protected.
          const m = (l / 255 - 0.5) * 2;
          delta += clarity * (l - coarse[p]) * (1 - m * m);
        }
        if (delta === 0) continue;
        data[i] += delta;
        data[i + 1] += delta;
        data[i + 2] += delta;
      }
    };
  },
};

// --- Vignette -------------------------------------------------------------

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Strength of the vignette (0..1) at pixel (x, y) of a width×height image:
 * 0 at the centre, rising around the midpoint over a band set by the feather.
 * Roundness 0 follows the image's shape, 100 is a circle.
 */
export function vignetteStrength(x: number, y: number, width: number, height: number, vignette: PhotoVignetteState): number {
  const round = vignette.roundness / 100;
  const short = Math.min(width, height);
  const rx = (width / 2) * (1 - round) + (short / 2) * round;
  const ry = (height / 2) * (1 - round) + (short / 2) * round;
  const dx = (x + 0.5 - width / 2) / rx;
  const dy = (y + 0.5 - height / 2) / ry;
  const distance = Math.sqrt(dx * dx + dy * dy);
  const middle = 0.5 + (vignette.midpoint / 100) * 0.9;
  const band = 0.05 + (vignette.feather / 100) * 0.95;
  return smoothstep(middle - band / 2, middle + band / 2, distance);
}

export const vignetteStep: RenderStep = {
  id: "vignette",
  label: "Vignette",
  isIdentity: ({ vignette }) => vignette.amount === 0,
  prepare: ({ vignette }) => {
    const amount = vignette.amount / 100;
    return ({ data, width, height }) => {
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const t = vignetteStrength(x, y, width, height, vignette);
          if (t === 0) continue;
          const i = (y * width + x) * 4;
          for (let c = 0; c < 3; c++) {
            data[i + c] = amount < 0 ? data[i + c] * (1 + amount * t) : data[i + c] + (255 - data[i + c]) * amount * t;
          }
        }
      }
    };
  },
};

// --- Colour grading (colour wheels, then the LUT) ---------------------------

export const gradeStep: RenderStep = {
  id: "grade",
  label: "Roues de couleur",
  isIdentity: (state) => isNeutralGrade(state.grade),
  prepare: (state) => (buffer) => applyGrade(buffer, state.grade),
};

/** Decoded tables by their base64 text (a project keeps one LUT; decoding is not repeated per render). */
const decodedLuts = new Map<string, Lut3d | null>();

export function decodeStateLut(lut: PhotoEditState["lut"]): Lut3d | null {
  if (lut.data === null) return null;
  const key = `${lut.size}:${lut.data}`;
  if (!decodedLuts.has(key)) {
    if (decodedLuts.size > 4) decodedLuts.clear();
    decodedLuts.set(key, lutFromBase64(lut.size, lut.data));
  }
  return decodedLuts.get(key) ?? null;
}

export const lutStep: RenderStep = {
  id: "lut",
  label: "LUT",
  isIdentity: (state) => !hasLut(state.lut) || decodeStateLut(state.lut) === null,
  prepare: (state) => {
    const table = decodeStateLut(state.lut);
    return (buffer) => {
      if (table) applyLut(buffer, table, state.lut.intensity);
    };
  },
};
