/**
 * Colour grading maths shared by the photo and video studios (pure, no DOM,
 * unit-tested on RGBA buffers):
 *
 * - colour wheels: a colour offset and a brightness change for shadows,
 *   midtones and highlights, weighted by each pixel's luma, with a balance
 *   moving the split between them. The colour offset keeps the luma of the
 *   pixel (only the luminance slider changes brightness);
 * - 3D lookup tables (LUT): applied with trilinear interpolation and an
 *   intensity mix.
 */

export interface GradeWheel {
  /** Degrees, 0..360. */
  hue: number;
  /** 0..100. */
  amount: number;
  /** -100..100. */
  luminance: number;
}

export interface Grade {
  shadows: GradeWheel;
  midtones: GradeWheel;
  highlights: GradeWheel;
  /** -100..100: positive widens the highlights, negative the shadows. */
  balance: number;
}

export interface RgbaBuffer {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** Largest colour offset of a wheel at amount 100, in 0..255 levels. */
export const GRADE_MAX_OFFSET = 60;
/** Largest brightness change of a wheel at luminance ±100, in 0..255 levels. */
export const GRADE_MAX_LUMINANCE = 64;

const LUMA = [0.2126, 0.7152, 0.0722] as const;

export function luma(r: number, g: number, b: number): number {
  return LUMA[0] * r + LUMA[1] * g + LUMA[2] * b;
}

/** Fully saturated RGB (0..1) of a hue in degrees. */
export function hueToRgb(hue: number): [number, number, number] {
  const h = ((((hue % 360) + 360) % 360) / 60) as number;
  const x = 1 - Math.abs((h % 2) - 1);
  if (h < 1) return [1, x, 0];
  if (h < 2) return [x, 1, 0];
  if (h < 3) return [0, 1, x];
  if (h < 4) return [0, x, 1];
  if (h < 5) return [x, 0, 1];
  return [1, 0, x];
}

/** Weights of shadows, midtones and highlights for a luma in 0..1 (each 0..1). */
export function gradeWeights(t: number, balance: number): [number, number, number] {
  const pivot = Math.min(0.8, Math.max(0.2, 0.5 - 0.3 * (balance / 100)));
  const shadows = t < pivot ? (1 - t / pivot) ** 2 : 0;
  const highlights = t > pivot ? ((t - pivot) / (1 - pivot)) ** 2 : 0;
  const distance = t < pivot ? (pivot - t) / pivot : (t - pivot) / (1 - pivot);
  const midtones = Math.max(0, 1 - distance * distance);
  return [shadows, midtones, highlights];
}

export function isNeutralGrade(grade: Grade): boolean {
  const wheels = [grade.shadows, grade.midtones, grade.highlights];
  return wheels.every((wheel) => Math.abs(wheel.amount) < 1e-9 && Math.abs(wheel.luminance) < 1e-9);
}

/**
 * Per-luma offsets (256 entries × RGB) of the wheels: what is added to a
 * pixel whose luma rounds to that index.
 */
export function gradeTable(grade: Grade): Float32Array {
  const wheels = [grade.shadows, grade.midtones, grade.highlights];
  const tints = wheels.map((wheel) => {
    const [r, g, b] = hueToRgb(wheel.hue);
    const y = luma(r, g, b);
    // Chroma only: the tint does not change the luma.
    const scale = (wheel.amount / 100) * GRADE_MAX_OFFSET;
    const light = (wheel.luminance / 100) * GRADE_MAX_LUMINANCE;
    return [(r - y) * scale + light, (g - y) * scale + light, (b - y) * scale + light];
  });
  const table = new Float32Array(256 * 3);
  for (let index = 0; index < 256; index++) {
    const weights = gradeWeights(index / 255, grade.balance);
    for (let channel = 0; channel < 3; channel++) {
      table[index * 3 + channel] = weights[0] * tints[0][channel] + weights[1] * tints[1][channel] + weights[2] * tints[2][channel];
    }
  }
  return table;
}

/** Applies the colour wheels in place. */
export function applyGrade(buffer: RgbaBuffer, grade: Grade): void {
  if (isNeutralGrade(grade)) return;
  const table = gradeTable(grade);
  const data = buffer.data;
  for (let i = 0; i < data.length; i += 4) {
    const index = Math.round(luma(data[i], data[i + 1], data[i + 2])) * 3;
    data[i] = data[i] + table[index];
    data[i + 1] = data[i + 1] + table[index + 1];
    data[i + 2] = data[i + 2] + table[index + 2];
  }
}

// --- 3D lookup tables ------------------------------------------------------

export interface Lut3d {
  /** Points per axis. */
  size: number;
  /** size³ RGB triples (0..255), red index fastest, then green, then blue. */
  data: Uint8Array;
}

/** Applies a LUT in place with trilinear interpolation; intensity 0..100 mixes with the input. */
export function applyLut(buffer: RgbaBuffer, lut: Lut3d, intensity = 100): void {
  const { size, data: table } = lut;
  if (size < 2 || table.length !== size ** 3 * 3 || intensity <= 0) return;
  const mix = Math.min(1, intensity / 100);
  const max = size - 1;
  const scale = max / 255;
  const data = buffer.data;
  const at = (r: number, g: number, b: number) => ((b * size + g) * size + r) * 3;
  for (let i = 0; i < data.length; i += 4) {
    const fr = data[i] * scale;
    const fg = data[i + 1] * scale;
    const fb = data[i + 2] * scale;
    const r0 = Math.min(max - 1, Math.floor(fr));
    const g0 = Math.min(max - 1, Math.floor(fg));
    const b0 = Math.min(max - 1, Math.floor(fb));
    const dr = fr - r0;
    const dg = fg - g0;
    const db = fb - b0;
    for (let channel = 0; channel < 3; channel++) {
      const c000 = table[at(r0, g0, b0) + channel];
      const c100 = table[at(r0 + 1, g0, b0) + channel];
      const c010 = table[at(r0, g0 + 1, b0) + channel];
      const c110 = table[at(r0 + 1, g0 + 1, b0) + channel];
      const c001 = table[at(r0, g0, b0 + 1) + channel];
      const c101 = table[at(r0 + 1, g0, b0 + 1) + channel];
      const c011 = table[at(r0, g0 + 1, b0 + 1) + channel];
      const c111 = table[at(r0 + 1, g0 + 1, b0 + 1) + channel];
      const c00 = c000 + (c100 - c000) * dr;
      const c10 = c010 + (c110 - c010) * dr;
      const c01 = c001 + (c101 - c001) * dr;
      const c11 = c011 + (c111 - c011) * dr;
      const c0 = c00 + (c10 - c00) * dg;
      const c1 = c01 + (c11 - c01) * dg;
      const value = c0 + (c1 - c0) * db;
      data[i + channel] = data[i + channel] + (value - data[i + channel]) * mix;
    }
  }
}

/** A LUT built from a colour function (r, g, b in 0..1 → r, g, b in 0..1). */
export function lutFromFunction(size: number, transform: (r: number, g: number, b: number) => [number, number, number]): Lut3d {
  const data = new Uint8Array(size ** 3 * 3);
  let offset = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        const out = transform(r / (size - 1), g / (size - 1), b / (size - 1));
        for (const value of out) data[offset++] = Math.round(Math.min(1, Math.max(0, value)) * 255);
      }
    }
  }
  return { size, data };
}

export class LutFormatError extends Error {}

/**
 * Parses an Adobe/Resolve .cube file (LUT_3D_SIZE, optional DOMAIN_MIN/MAX,
 * TITLE; red index fastest) and resamples it to at most maxSize points per
 * axis (trilinear). 1D tables are refused.
 */
export function parseCubeLut(text: string, maxSize = 17): { title: string | null; lut: Lut3d } {
  let size = 0;
  let title: string | null = null;
  let domainMin = [0, 0, 0];
  let domainMax = [1, 1, 1];
  const values: number[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    const upper = line.toUpperCase();
    if (upper.startsWith("TITLE")) {
      title = line.slice(5).trim().replace(/^"|"$/g, "") || null;
    } else if (upper.startsWith("LUT_1D_SIZE")) {
      throw new LutFormatError("C'est une LUT 1D. Seules les LUT 3D (LUT_3D_SIZE) sont prises en charge.");
    } else if (upper.startsWith("LUT_3D_SIZE")) {
      size = Number(line.split(/\s+/)[1]);
      if (!Number.isInteger(size) || size < 2 || size > 256) throw new LutFormatError("LUT_3D_SIZE doit être un nombre entier de 2 à 256.");
    } else if (upper.startsWith("DOMAIN_MIN")) {
      domainMin = line.split(/\s+/).slice(1, 4).map(Number);
    } else if (upper.startsWith("DOMAIN_MAX")) {
      domainMax = line.split(/\s+/).slice(1, 4).map(Number);
    } else if (/^[-+.\d]/.test(line)) {
      const parts = line.split(/\s+/).map(Number);
      if (parts.length !== 3 || parts.some((value) => !Number.isFinite(value))) throw new LutFormatError("Une ligne du tableau doit contenir trois nombres.");
      values.push(...parts);
    } else if (/^[A-Z_0-9]+(\s|$)/.test(upper)) {
      // Other keywords (LUT_IN_VIDEO_RANGE...) do not change the table.
    } else {
      throw new LutFormatError(`Ligne inattendue : ${line.slice(0, 40)}`);
    }
  }
  if (size === 0) throw new LutFormatError("Pas de ligne LUT_3D_SIZE : ce n'est pas un fichier .cube 3D.");
  if (values.length !== size ** 3 * 3) throw new LutFormatError(`La table devrait contenir ${size ** 3} couleurs ; elle en contient ${Math.floor(values.length / 3)}.`);
  if ([0, 1, 2].some((channel) => !(domainMax[channel] > domainMin[channel]))) throw new LutFormatError("DOMAIN_MAX doit être plus grand que DOMAIN_MIN.");
  const source: Lut3d = {
    size,
    data: Uint8Array.from(values, (value, index) => {
      const channel = index % 3;
      const normalized = (value - domainMin[channel]) / (domainMax[channel] - domainMin[channel]);
      return Math.round(Math.min(1, Math.max(0, normalized)) * 255);
    }),
  };
  return { title, lut: size <= maxSize ? source : resampleLut(source, maxSize) };
}

/** The LUT sampled at `size` points per axis (trilinear). */
export function resampleLut(source: Lut3d, size: number): Lut3d {
  const pixels = new Uint8ClampedArray(size ** 3 * 4);
  let offset = 0;
  for (let b = 0; b < size; b++) {
    for (let g = 0; g < size; g++) {
      for (let r = 0; r < size; r++) {
        pixels.set([Math.round((r * 255) / (size - 1)), Math.round((g * 255) / (size - 1)), Math.round((b * 255) / (size - 1)), 255], offset);
        offset += 4;
      }
    }
  }
  applyLut({ data: pixels, width: size ** 3, height: 1 }, source);
  const data = new Uint8Array(size ** 3 * 3);
  for (let i = 0, j = 0; i < pixels.length; i += 4, j += 3) data.set([pixels[i], pixels[i + 1], pixels[i + 2]], j);
  return { size, data };
}

export function lutToBase64(lut: Lut3d): string {
  let binary = "";
  for (let i = 0; i < lut.data.length; i += 0x8000) binary += String.fromCharCode(...lut.data.subarray(i, i + 0x8000));
  return btoa(binary);
}

export function lutFromBase64(size: number, data: string): Lut3d | null {
  try {
    const binary = atob(data);
    if (binary.length !== size ** 3 * 3) return null;
    return { size, data: Uint8Array.from(binary, (char) => char.charCodeAt(0)) };
  } catch {
    return null;
  }
}

// --- Built-in looks --------------------------------------------------------

/**
 * Looks computed from colour formulas (no third-party table): they are the
 * starting LUTs offered before the user imports a .cube file.
 */
export const BUILT_IN_LOOKS: readonly { id: string; name: string; transform: (r: number, g: number, b: number) => [number, number, number] }[] = [
  {
    id: "teal-orange",
    name: "Bleu-vert et orange",
    transform: (r, g, b) => {
      const y = luma(r, g, b);
      const shadow = 1 - y;
      return [r + 0.1 * y - 0.06 * shadow, g + 0.02 * y + 0.02 * shadow, b - 0.08 * y + 0.08 * shadow];
    },
  },
  {
    id: "warm-film",
    name: "Film chaud",
    transform: (r, g, b) => {
      const lift = 0.04;
      const s = (v: number) => lift + (1 - lift) * (v * v * (3 - 2 * v));
      return [s(r) * 1.04, s(g) * 1.0, s(b) * 0.9];
    },
  },
  {
    id: "cool-night",
    name: "Nuit froide",
    transform: (r, g, b) => {
      const y = luma(r, g, b);
      return [0.85 * r + 0.05 * y, 0.95 * g + 0.03 * y, Math.min(1, 1.08 * b + 0.04)];
    },
  },
  {
    id: "faded",
    name: "Délavé",
    transform: (r, g, b) => {
      const y = luma(r, g, b);
      const fade = (v: number) => 0.08 + 0.84 * (y + (v - y) * 0.8);
      return [fade(r), fade(g), fade(b)];
    },
  },
  {
    id: "black-white",
    name: "Noir et blanc",
    transform: (r, g, b) => {
      const y = luma(r, g, b);
      const contrast = y * y * (3 - 2 * y);
      return [contrast, contrast, contrast];
    },
  },
];
