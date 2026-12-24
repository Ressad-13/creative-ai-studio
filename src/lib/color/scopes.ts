import { luma, type RgbaBuffer } from "./grading";

/**
 * Video scopes computed from real pixels (pure, unit-tested): RGB and luma
 * histograms, a luma waveform (columns × levels) and a vectorscope (Cb/Cr
 * density). Large images are sampled with a stride so a phone keeps up.
 */

export interface Histogram {
  red: Uint32Array;
  green: Uint32Array;
  blue: Uint32Array;
  luma: Uint32Array;
  /** Pixels counted. */
  total: number;
}

/** Sampling stride so that at most about maxSamples pixels are read. */
export function sampleStride(width: number, height: number, maxSamples = 250_000): number {
  return Math.max(1, Math.ceil(Math.sqrt((width * height) / maxSamples)));
}

export function histogram(buffer: RgbaBuffer, maxSamples?: number): Histogram {
  const result: Histogram = { red: new Uint32Array(256), green: new Uint32Array(256), blue: new Uint32Array(256), luma: new Uint32Array(256), total: 0 };
  const stride = sampleStride(buffer.width, buffer.height, maxSamples);
  const { data, width, height } = buffer;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      result.red[r]++;
      result.green[g]++;
      result.blue[b]++;
      result.luma[Math.round(luma(r, g, b))]++;
      result.total++;
    }
  }
  return result;
}

/** Share of pixels at 0 or 255 in any channel (clipped shadows or highlights), 0..1. */
export function clipping(h: Histogram): { shadows: number; highlights: number } {
  if (h.total === 0) return { shadows: 0, highlights: 0 };
  return {
    shadows: Math.max(h.red[0], h.green[0], h.blue[0]) / h.total,
    highlights: Math.max(h.red[255], h.green[255], h.blue[255]) / h.total,
  };
}

/** Luma waveform: counts per [column][level], columns spread over the image width. */
export function waveform(buffer: RgbaBuffer, columns: number, levels = 128, maxSamples?: number): Uint32Array {
  const counts = new Uint32Array(columns * levels);
  const stride = sampleStride(buffer.width, buffer.height, maxSamples);
  const { data, width, height } = buffer;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const level = Math.min(levels - 1, Math.floor((luma(data[i], data[i + 1], data[i + 2]) / 256) * levels));
      const column = Math.min(columns - 1, Math.floor((x / width) * columns));
      counts[column * levels + level]++;
    }
  }
  return counts;
}

/**
 * Vectorscope density on a size×size grid: BT.709 Cb (x) and Cr (y, up is
 * positive), centre = no colour.
 */
export function vectorscope(buffer: RgbaBuffer, size: number, maxSamples?: number): Uint32Array {
  const counts = new Uint32Array(size * size);
  const stride = sampleStride(buffer.width, buffer.height, maxSamples);
  const { data, width, height } = buffer;
  const half = size / 2;
  for (let y = 0; y < height; y += stride) {
    for (let x = 0; x < width; x += stride) {
      const i = (y * width + x) * 4;
      const r = data[i] / 255;
      const g = data[i + 1] / 255;
      const b = data[i + 2] / 255;
      const yy = luma(r, g, b);
      const cb = (b - yy) / 1.8556; // -0.5..0.5
      const cr = (r - yy) / 1.5748;
      const px = Math.min(size - 1, Math.max(0, Math.floor(half + cb * size)));
      const py = Math.min(size - 1, Math.max(0, Math.floor(half - cr * size)));
      counts[py * size + px]++;
    }
  }
  return counts;
}
