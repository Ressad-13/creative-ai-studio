import { applyBiquad, highPass } from "./biquad";
import { fft, hann } from "./fft";

/**
 * Voice clean-up: a spectral noise gate driven by a noise profile (the
 * average spectrum of a passage the user selected as "noise only"), then an
 * optional high-pass filter. Short-time Fourier transform (Hann window, 75 %
 * overlap), a per-bin gain (1 above the threshold, the reduction floor
 * below), smoothed across frequency and time to limit "musical noise",
 * inverse transform and overlap-add. Real processing, in JS, on the client.
 */
export interface NoiseGateOptions {
  fftSize?: number;
  /** How far above the noise profile a bin must be to pass (dB). */
  thresholdDb?: number;
  /** Attenuation of the gated bins (dB). */
  reductionDb?: number;
  /** Release of the per-bin gain over frames (0..1, higher = slower). */
  smoothing?: number;
}

/** Average magnitude spectrum of a noise-only passage. */
export function noiseProfile(noise: Float32Array, fftSize = 2048): Float64Array {
  const window = hann(fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);
  const profile = new Float64Array(fftSize / 2 + 1);
  const hop = fftSize / 4;
  let frames = 0;
  for (let start = 0; start + fftSize <= noise.length; start += hop) {
    for (let i = 0; i < fftSize; i += 1) {
      re[i] = noise[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < profile.length; k += 1) profile[k] += Math.hypot(re[k], im[k]);
    frames += 1;
  }
  if (frames === 0) throw new Error("Le passage de bruit est trop court (il faut au moins une fenêtre d'analyse).");
  for (let k = 0; k < profile.length; k += 1) profile[k] /= frames;
  return profile;
}

export function spectralGate(signal: Float32Array, profile: Float64Array, options: NoiseGateOptions = {}): Float32Array {
  const size = options.fftSize ?? 2048;
  if (profile.length !== size / 2 + 1) throw new Error("Le profil de bruit ne correspond pas à la taille de la FFT.");
  const hop = size / 4;
  const threshold = 10 ** ((options.thresholdDb ?? 6) / 20);
  const floor = 10 ** (-(options.reductionDb ?? 24) / 20);
  const smoothing = Math.min(0.95, Math.max(0, options.smoothing ?? 0.5));
  const window = hann(size);
  const bins = size / 2 + 1;
  // Pad so the first and last samples get full overlap-add coverage.
  const padded = new Float32Array(signal.length + 2 * size);
  padded.set(signal, size);
  const output = new Float64Array(padded.length);
  const norm = new Float64Array(padded.length);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  const magnitude = new Float64Array(bins);
  const smoothed = new Float64Array(bins);
  const previous = new Float64Array(bins).fill(1);
  let first = true;
  for (let start = 0; start + size <= padded.length; start += hop) {
    for (let i = 0; i < size; i += 1) {
      re[i] = padded[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < bins; k += 1) magnitude[k] = Math.hypot(re[k], im[k]);
    // The magnitude compared with the profile is smoothed across 5 bins and with the previous
    // frame: noise bins fluctuate a lot, so a raw comparison lets many of them through.
    for (let k = 0; k < bins; k += 1) {
      let sum = 0;
      let count = 0;
      for (let j = Math.max(0, k - 2); j <= Math.min(bins - 1, k + 2); j += 1) {
        sum += magnitude[j];
        count += 1;
      }
      const local = sum / count;
      smoothed[k] = first ? local : 0.5 * smoothed[k] + 0.5 * local;
    }
    first = false;
    // Fast attack, smoothed release over time.
    for (let k = 0; k < bins; k += 1) {
      const value = smoothed[k] > profile[k] * threshold ? 1 : floor;
      previous[k] = value > previous[k] ? value : previous[k] * smoothing + value * (1 - smoothing);
    }
    for (let k = 0; k < bins; k += 1) {
      re[k] *= previous[k];
      im[k] *= previous[k];
      if (k > 0 && k < size / 2) {
        re[size - k] *= previous[k];
        im[size - k] *= previous[k];
      }
    }
    fft(re, im, true);
    for (let i = 0; i < size; i += 1) {
      output[start + i] += re[i] * window[i];
      norm[start + i] += window[i] * window[i];
    }
  }
  const result = new Float32Array(signal.length);
  for (let i = 0; i < signal.length; i += 1) {
    const n = norm[i + size];
    result[i] = n > 1e-9 ? output[i + size] / n : 0;
  }
  return result;
}

export interface CleanUpOptions extends NoiseGateOptions {
  /** High-pass cutoff (Hz) applied after the gate; null = none. */
  highPassHz?: number | null;
}

/** The clean-up of every channel: spectral gate with the profile of [noiseFrom, noiseTo) then the high-pass. */
export function cleanUpChannels(channels: readonly Float32Array[], sampleRate: number, noiseFrom: number, noiseTo: number, options: CleanUpOptions = {}): Float32Array[] {
  const size = options.fftSize ?? 2048;
  return channels.map((channel) => {
    const profile = noiseProfile(channel.subarray(noiseFrom, noiseTo), size);
    const gated = spectralGate(channel, profile, options);
    return options.highPassHz ? applyBiquad(highPass(sampleRate, options.highPassHz), gated) : gated;
  });
}
