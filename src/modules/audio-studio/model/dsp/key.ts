import { forEachSpectrum } from "./fft";

/**
 * Key estimate: a chroma vector (the spectrum folded onto the 12 pitch
 * classes, 55 Hz..5 kHz) correlated with the Krumhansl-Kessler major and minor
 * key profiles rotated to the 12 tonics; the best of the 24 keys wins. An
 * estimate: relative keys (C major / A minor) are easily confused.
 */
export const PITCH_CLASSES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"] as const;
export const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
export const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export interface KeyEstimate {
  tonic: (typeof PITCH_CLASSES)[number];
  mode: "major" | "minor";
  name: string;
  /** Pearson correlation of the best key (-1..1). */
  correlation: number;
  /** Difference with the second best key (a small margin = uncertain). */
  margin: number;
}

export function chroma(signal: Float32Array, sampleRate: number, fftSize = 8192, hop = 4096): Float64Array {
  const result = new Float64Array(12);
  const classes = new Int8Array(fftSize / 2 + 1).fill(-1);
  for (let k = 1; k <= fftSize / 2; k += 1) {
    const frequency = (k * sampleRate) / fftSize;
    if (frequency < 55 || frequency > 5000) continue;
    const midi = Math.round(69 + 12 * Math.log2(frequency / 440));
    classes[k] = ((midi % 12) + 12) % 12;
  }
  forEachSpectrum(signal, fftSize, hop, (_, magnitudes) => {
    for (let k = 0; k < magnitudes.length; k += 1) if (classes[k] >= 0) result[classes[k]] += magnitudes[k] * magnitudes[k];
  });
  const total = result.reduce((sum, value) => sum + value, 0);
  if (total > 0) for (let i = 0; i < 12; i += 1) result[i] /= total;
  return result;
}

function pearson(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = a.length;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i += 1) {
    ma += a[i] / n;
    mb += b[i] / n;
  }
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < n; i += 1) {
    num += (a[i] - ma) * (b[i] - mb);
    da += (a[i] - ma) ** 2;
    db += (b[i] - mb) ** 2;
  }
  return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
}

export function keyFromChroma(vector: ArrayLike<number>): KeyEstimate | null {
  if (Array.from(vector).every((value) => value === 0)) return null;
  const scores: { tonic: number; mode: "major" | "minor"; value: number }[] = [];
  for (let tonic = 0; tonic < 12; tonic += 1) {
    const rotated = Array.from({ length: 12 }, (_, i) => vector[(i + tonic) % 12]);
    scores.push({ tonic, mode: "major", value: pearson(rotated, MAJOR_PROFILE) });
    scores.push({ tonic, mode: "minor", value: pearson(rotated, MINOR_PROFILE) });
  }
  scores.sort((a, b) => b.value - a.value);
  const [best, second] = scores;
  const tonic = PITCH_CLASSES[best.tonic];
  return { tonic, mode: best.mode, name: `${tonic} ${best.mode}`, correlation: best.value, margin: best.value - second.value };
}

export function estimateKey(signal: Float32Array, sampleRate: number): KeyEstimate | null {
  return keyFromChroma(chroma(signal, sampleRate));
}
