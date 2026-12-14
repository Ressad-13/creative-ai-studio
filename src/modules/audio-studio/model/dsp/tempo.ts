import { forEachSpectrum } from "./fft";

/**
 * Tempo estimate: an onset-strength envelope (spectral flux of the log
 * magnitudes, half-wave rectified) whose autocorrelation is searched for the
 * strongest periodicity between `minBpm` and `maxBpm` (parabolic
 * interpolation for sub-frame precision). An estimate: tempo doubling or
 * halving is possible on real music.
 */
export interface TempoEstimate {
  bpm: number;
  /** Autocorrelation at the period relative to lag 0 (0..1). */
  confidence: number;
}

export function onsetEnvelope(signal: Float32Array, sampleRate: number, fftSize = 1024, hop = 512): { envelope: Float64Array; frameRate: number } {
  const frames = Math.max(0, Math.floor((signal.length - fftSize) / hop) + 1);
  const envelope = new Float64Array(frames);
  let previous: Float64Array | null = null;
  forEachSpectrum(signal, fftSize, hop, (frame, magnitudes) => {
    const log = magnitudes.map((value) => Math.log1p(100 * value));
    if (previous) {
      let flux = 0;
      for (let k = 1; k < log.length; k += 1) flux += Math.max(0, log[k] - previous[k]);
      envelope[frame] = flux;
    }
    previous = log;
  });
  return { envelope, frameRate: sampleRate / hop };
}

export function estimateTempo(signal: Float32Array, sampleRate: number, minBpm = 70, maxBpm = 180): TempoEstimate | null {
  const { envelope, frameRate } = onsetEnvelope(signal, sampleRate);
  if (envelope.length < frameRate * 2) return null;
  // Remove the local mean (about 0.5 s), keep the positive part.
  const radius = Math.round(frameRate / 4);
  const detrended = new Float64Array(envelope.length);
  for (let i = 0; i < envelope.length; i += 1) {
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - radius); j <= Math.min(envelope.length - 1, i + radius); j += 1) {
      sum += envelope[j];
      count += 1;
    }
    detrended[i] = Math.max(0, envelope[i] - sum / count);
  }
  const autocorrelation = (lag: number) => {
    let sum = 0;
    for (let i = 0; i + lag < detrended.length; i += 1) sum += detrended[i] * detrended[i + lag];
    return sum / (detrended.length - lag);
  };
  const zero = autocorrelation(0);
  if (zero <= 0) return null;
  const minLag = Math.floor((60 * frameRate) / maxBpm);
  const maxLag = Math.ceil((60 * frameRate) / minBpm);
  const values = new Float64Array(maxLag + 2);
  for (let lag = Math.max(1, minLag - 1); lag <= maxLag + 1; lag += 1) values[lag] = autocorrelation(lag);
  let best = -1;
  for (let lag = minLag; lag <= maxLag; lag += 1) if (best < 0 || values[lag] > values[best]) best = lag;
  if (best <= 0 || values[best] <= 0) return null;
  const [a, b, c] = [values[best - 1], values[best], values[best + 1]];
  const denominator = a - 2 * b + c;
  const offset = denominator !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denominator)) : 0;
  const bpm = (60 * frameRate) / (best + offset);
  return { bpm: Math.round(bpm * 10) / 10, confidence: Math.max(0, Math.min(1, b / zero)) };
}
