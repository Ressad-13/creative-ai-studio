/**
 * Sample-peak limiter applied to a rendered mix (export): no sample exceeds
 * the ceiling. The gain needed at each sample is looked ahead (the gain ramps
 * down linearly over `lookaheadMs` before a peak) and recovers with an
 * exponential release. Linked channels (the same gain on all channels).
 * Works in place; returns the largest gain reduction in dB.
 */
export function limitPeaks(channels: Float32Array[], sampleRate: number, ceilingDb: number, releaseMs = 100, lookaheadMs = 5): number {
  const length = channels[0]?.length ?? 0;
  if (length === 0) return 0;
  const ceiling = 10 ** (ceilingDb / 20);
  const gain = new Float32Array(length);
  for (let i = 0; i < length; i += 1) {
    let peak = 0;
    for (const channel of channels) peak = Math.max(peak, Math.abs(channel[i]));
    gain[i] = peak > ceiling ? ceiling / peak : 1;
  }
  // Backward pass: reach a dip linearly within the look-ahead.
  const lookahead = Math.max(1, Math.round((lookaheadMs / 1000) * sampleRate));
  const attackStep = 1 / lookahead;
  for (let i = length - 2; i >= 0; i -= 1) gain[i] = Math.min(gain[i], gain[i + 1] + attackStep);
  // Forward pass: release (never above what the backward pass allows).
  const release = 1 - Math.exp(-1 / Math.max(1, (releaseMs / 1000) * sampleRate));
  let envelope = gain[0];
  let deepest = 1;
  for (let i = 0; i < length; i += 1) {
    envelope = gain[i] < envelope ? gain[i] : Math.min(gain[i], envelope + (1 - envelope) * release);
    deepest = Math.min(deepest, envelope);
    for (const channel of channels) channel[i] *= envelope;
  }
  // Float rounding: never let a sample through above the ceiling.
  for (const channel of channels) for (let i = 0; i < length; i += 1) if (Math.abs(channel[i]) > ceiling) channel[i] = Math.sign(channel[i]) * ceiling;
  return deepest < 1 ? 20 * Math.log10(deepest) : 0;
}
