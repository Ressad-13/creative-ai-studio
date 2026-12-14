/**
 * Impulse response of the simple reverb: stereo noise with an exponential
 * decay (-60 dB after `decayS` seconds), generated in the client and used by a
 * ConvolverNode. Deterministic (seeded PRNG), so the preview and the export
 * sound the same. This is a generated, generic room, not a measured one.
 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function impulseResponse(sampleRate: number, decayS: number, seed = 1): [Float32Array, Float32Array] {
  const length = Math.max(1, Math.round(sampleRate * decayS));
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const random = mulberry32(seed);
  // amplitude e^(-k t) reaches 10^(-60/20) = 0.001 at t = decayS.
  const k = Math.log(1000) / decayS;
  for (let i = 0; i < length; i += 1) {
    const envelope = Math.exp((-k * i) / sampleRate);
    left[i] = (random() * 2 - 1) * envelope;
    right[i] = (random() * 2 - 1) * envelope;
  }
  // Normalise the energy so a longer decay is not louder.
  let energy = 0;
  for (let i = 0; i < length; i += 1) energy += left[i] * left[i] + right[i] * right[i];
  const scale = energy > 0 ? 1 / Math.sqrt(energy / 2) : 1;
  for (let i = 0; i < length; i += 1) {
    left[i] *= scale;
    right[i] *= scale;
  }
  return [left, right];
}
