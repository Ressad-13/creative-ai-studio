/**
 * Biquad filters in JS (Robert Bristow-Johnson's "Audio EQ Cookbook"), used
 * offline: the high-pass of the voice clean-up and the K-weighting of the
 * loudness meter. Direct form I, coefficients normalised by a0.
 */
export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function normalise(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number): Biquad {
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

export function highPass(sampleRate: number, frequencyHz: number, q = Math.SQRT1_2): Biquad {
  const w0 = (2 * Math.PI * frequencyHz) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  return normalise((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
}

export function highShelf(sampleRate: number, frequencyHz: number, gainDb: number, q: number): Biquad {
  const A = 10 ** (gainDb / 40);
  const w0 = (2 * Math.PI * frequencyHz) / sampleRate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * q);
  const s = 2 * Math.sqrt(A) * alpha;
  return normalise(
    A * (A + 1 + (A - 1) * cos + s),
    -2 * A * (A - 1 + (A + 1) * cos),
    A * (A + 1 + (A - 1) * cos - s),
    A + 1 - (A - 1) * cos + s,
    2 * (A - 1 - (A + 1) * cos),
    A + 1 - (A - 1) * cos - s,
  );
}

/** Filters `input` into a new array. */
export function applyBiquad(filter: Biquad, input: Float32Array): Float32Array {
  const output = new Float32Array(input.length);
  let x1 = 0;
  let x2 = 0;
  let y1 = 0;
  let y2 = 0;
  const { b0, b1, b2, a1, a2 } = filter;
  for (let i = 0; i < input.length; i += 1) {
    const x = input[i];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    output[i] = y;
  }
  return output;
}

/** Magnitude response (linear) of a filter at `frequencyHz`. */
export function magnitudeAt(filter: Biquad, sampleRate: number, frequencyHz: number): number {
  const w = (2 * Math.PI * frequencyHz) / sampleRate;
  const re = (c0: number, c1: number, c2: number) => c0 + c1 * Math.cos(w) + c2 * Math.cos(2 * w);
  const im = (c1: number, c2: number) => -(c1 * Math.sin(w) + c2 * Math.sin(2 * w));
  const num = Math.hypot(re(filter.b0, filter.b1, filter.b2), im(filter.b1, filter.b2));
  const den = Math.hypot(re(1, filter.a1, filter.a2), im(filter.a1, filter.a2));
  return num / den;
}
