import { applyBiquad, type Biquad } from "./biquad";

/**
 * Integrated loudness following the ITU-R BS.1770-4 method: K-weighting (a
 * high shelf and a high-pass, with the coefficients derived for the sample
 * rate), 400 ms blocks with 75 % overlap, an absolute gate at -70 LUFS and a
 * relative gate 10 LU below. Implemented in this browser and not certified:
 * the studio shows the value as an approximation. Channels are weighted 1
 * (mono or stereo; no surround weighting). The peak is the sample peak, not
 * the true (oversampled) peak.
 */
/** The two K-weighting stages for a sample rate (the bilinear derivation used by libebur128). */
export function kWeighting(sampleRate: number): [Biquad, Biquad] {
  let K = Math.tan((Math.PI * 1681.974450955533) / sampleRate);
  let Q = 0.7071752369554196;
  const Vh = 10 ** (3.999843853973347 / 20);
  const Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf = {
    b0: (Vh + (Vb * K) / Q + K * K) / a0,
    b1: (2 * (K * K - Vh)) / a0,
    b2: (Vh - (Vb * K) / Q + K * K) / a0,
    a1: (2 * (K * K - 1)) / a0,
    a2: (1 - K / Q + K * K) / a0,
  };
  K = Math.tan((Math.PI * 38.13547087602444) / sampleRate);
  Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  const pass = { b0: 1, b1: -2, b2: 1, a1: (2 * (K * K - 1)) / a0, a2: (1 - K / Q + K * K) / a0 };
  return [shelf, pass];
}

export function integratedLoudness(channels: readonly Float32Array[], sampleRate: number): number {
  if (channels.length === 0) return -Infinity;
  const [shelf, pass] = kWeighting(sampleRate);
  const weighted = channels.map((channel) => applyBiquad(pass, applyBiquad(shelf, channel)));
  const length = weighted[0].length;
  const block = Math.round(0.4 * sampleRate);
  const step = Math.round(0.1 * sampleRate);
  if (length < block) return -Infinity;
  // Running sums of squares make each block O(1).
  const powers: number[] = [];
  const cumulative = weighted.map((channel) => {
    const sums = new Float64Array(channel.length + 1);
    for (let i = 0; i < channel.length; i += 1) sums[i + 1] = sums[i] + channel[i] * channel[i];
    return sums;
  });
  for (let start = 0; start + block <= length; start += step) {
    let power = 0;
    for (const sums of cumulative) power += (sums[start + block] - sums[start]) / block;
    powers.push(power);
  }
  const loudness = (power: number) => -0.691 + 10 * Math.log10(power);
  const absolute = powers.filter((power) => power > 0 && loudness(power) > -70);
  if (absolute.length === 0) return -Infinity;
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const relativeGate = loudness(mean(absolute)) - 10;
  const gated = absolute.filter((power) => loudness(power) > relativeGate);
  return loudness(mean(gated));
}

export function samplePeakDb(channels: readonly Float32Array[]): number {
  let peak = 0;
  for (const channel of channels) for (let i = 0; i < channel.length; i += 1) peak = Math.max(peak, Math.abs(channel[i]));
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}

/** Gain (dB) bringing `measured` to `target`, kept in [min, max]; null when silent. */
export function normalizationGainDb(measured: number, target: number, min = -24, max = 24): number | null {
  if (!Number.isFinite(measured)) return null;
  return Math.min(max, Math.max(min, Math.round((target - measured) * 10) / 10));
}
