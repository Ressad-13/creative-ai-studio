/**
 * In-place radix-2 complex FFT (iterative Cooley-Tukey) and the helpers of the
 * spectral analyses. Sizes must be powers of two. Pure JS, no dependency.
 */
const tables = new Map<number, { cos: Float64Array; sin: Float64Array; reverse: Uint32Array }>();

function tableFor(size: number) {
  const cached = tables.get(size);
  if (cached) return cached;
  if (size < 2 || (size & (size - 1)) !== 0) throw new Error("La taille de la FFT doit être une puissance de deux.");
  const cos = new Float64Array(size / 2);
  const sin = new Float64Array(size / 2);
  for (let i = 0; i < size / 2; i += 1) {
    cos[i] = Math.cos((2 * Math.PI * i) / size);
    sin[i] = Math.sin((2 * Math.PI * i) / size);
  }
  const bits = Math.log2(size);
  const reverse = new Uint32Array(size);
  for (let i = 0; i < size; i += 1) {
    let r = 0;
    for (let b = 0; b < bits; b += 1) r |= ((i >> b) & 1) << (bits - 1 - b);
    reverse[i] = r;
  }
  const table = { cos, sin, reverse };
  tables.set(size, table);
  return table;
}

/** Forward transform (inverse = true: inverse transform, scaled by 1/size). */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const size = re.length;
  const { cos, sin, reverse } = tableFor(size);
  for (let i = 0; i < size; i += 1) {
    const j = reverse[i];
    if (j > i) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  const sign = inverse ? 1 : -1;
  for (let half = 1; half < size; half *= 2) {
    const step = size / (half * 2);
    for (let start = 0; start < size; start += half * 2) {
      for (let k = 0; k < half; k += 1) {
        const wr = cos[k * step];
        const wi = sign * sin[k * step];
        const a = start + k;
        const b = a + half;
        const tr = re[b] * wr - im[b] * wi;
        const ti = re[b] * wi + im[b] * wr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < size; i += 1) {
      re[i] /= size;
      im[i] /= size;
    }
  }
}

export function hann(size: number): Float64Array {
  const window = new Float64Array(size);
  for (let i = 0; i < size; i += 1) window[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size);
  return window;
}

/** Mono mix of channels (average). */
export function toMono(channels: readonly Float32Array[]): Float32Array {
  if (channels.length === 1) return channels[0];
  const length = Math.min(...channels.map((channel) => channel.length));
  const mono = new Float32Array(length);
  for (const channel of channels) for (let i = 0; i < length; i += 1) mono[i] += channel[i] / channels.length;
  return mono;
}

/**
 * Magnitude spectra of the frames of `signal` (Hann window), calling `visit`
 * with the frame index and the magnitudes of bins 0..size/2.
 */
export function forEachSpectrum(signal: Float32Array, size: number, hop: number, visit: (frame: number, magnitudes: Float64Array) => void): number {
  const window = hann(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const magnitudes = new Float64Array(size / 2 + 1);
  let frame = 0;
  for (let start = 0; start + size <= signal.length; start += hop, frame += 1) {
    for (let i = 0; i < size; i += 1) {
      re[i] = signal[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k <= size / 2; k += 1) magnitudes[k] = Math.hypot(re[k], im[k]);
    visit(frame, magnitudes);
  }
  return frame;
}
