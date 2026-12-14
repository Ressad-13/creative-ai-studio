// Unit tests for the analysis and clean-up DSP of the audio studio
// (src/modules/audio-studio/model/dsp): FFT, tempo (onsets + autocorrelation),
// key (chroma + Krumhansl profiles), the spectral noise gate and the WAV
// encoder. Synthetic signals only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const fftModule = await import("../../src/modules/audio-studio/model/dsp/fft.ts");
const tempo = await import("../../src/modules/audio-studio/model/dsp/tempo.ts");
const key = await import("../../src/modules/audio-studio/model/dsp/key.ts");
const gate = await import("../../src/modules/audio-studio/model/dsp/noise-gate.ts");
const wav = await import("../../src/modules/audio-studio/model/dsp/wav.ts");
const { mulberry32 } = await import("../../src/modules/audio-studio/model/dsp/impulse.ts");

const RATE = 44_100;

function clickTrack(bpm, seconds, rate = RATE) {
  const signal = new Float32Array(Math.round(seconds * rate));
  const period = (60 / bpm) * rate;
  for (let beat = 0; beat * period < signal.length; beat += 1) {
    const start = Math.round(beat * period);
    for (let i = 0; i < 400 && start + i < signal.length; i += 1) signal[start + i] = Math.sin((2 * Math.PI * 1500 * i) / rate) * Math.exp(-i / 80);
  }
  return signal;
}

const NOTE = { C: 0, "C#": 1, D: 2, Eb: 3, E: 4, F: 5, "F#": 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11 };
const freq = (name, octave) => 440 * 2 ** ((NOTE[name] + 12 * (octave + 1) - 69) / 12);

/** Chords of harmonic tones (fundamental + 2 harmonics), each `seconds` long. */
function chords(progression, seconds = 1, rate = RATE) {
  const out = new Float32Array(Math.round(progression.length * seconds * rate));
  progression.forEach((notes, index) => {
    const offset = Math.round(index * seconds * rate);
    for (const [name, octave] of notes) {
      const f = freq(name, octave);
      for (let i = 0; i < seconds * rate; i += 1) {
        const t = i / rate;
        out[offset + i] += 0.15 * (Math.sin(2 * Math.PI * f * t) + 0.4 * Math.sin(4 * Math.PI * f * t) + 0.2 * Math.sin(6 * Math.PI * f * t));
      }
    }
  });
  return out;
}

const energy = (signal, from = 0, to = signal.length) => {
  let sum = 0;
  for (let i = from; i < to; i += 1) sum += signal[i] * signal[i];
  return sum / Math.max(1, to - from);
};
const db = (ratio) => 10 * Math.log10(ratio);

describe("audio analysis DSP", () => {
  it("FFT finds a sine's bin and round-trips", () => {
    const size = 1024;
    const re = Float64Array.from({ length: size }, (_, i) => Math.cos((2 * Math.PI * 64 * i) / size));
    const im = new Float64Array(size);
    const original = Float64Array.from(re);
    fftModule.fft(re, im);
    const magnitudes = Array.from({ length: size / 2 }, (_, k) => Math.hypot(re[k], im[k]));
    assert.equal(magnitudes.indexOf(Math.max(...magnitudes)), 64);
    fftModule.fft(re, im, true);
    for (let i = 0; i < size; i += 1) assert.ok(Math.abs(re[i] - original[i]) < 1e-9);
    assert.throws(() => fftModule.fft(new Float64Array(100), new Float64Array(100)));
  });

  it("estimates 120 BPM from a click track (and 90 BPM)", () => {
    const at120 = tempo.estimateTempo(clickTrack(120, 12), RATE);
    assert.ok(Math.abs(at120.bpm - 120) <= 1, `got ${at120.bpm}`);
    assert.ok(at120.confidence > 0.3);
    const at90 = tempo.estimateTempo(clickTrack(90, 12), RATE);
    assert.ok(Math.abs(at90.bpm - 90) <= 1, `got ${at90.bpm}`);
    assert.equal(tempo.estimateTempo(new Float32Array(RATE), RATE), null, "too short");
    assert.equal(tempo.estimateTempo(new Float32Array(RATE * 5), RATE), null, "silence");
  });

  it("estimates C major and A minor from synthetic chord progressions", () => {
    const cMajor = chords([
      [["C", 4], ["E", 4], ["G", 4], ["C", 3]],
      [["F", 4], ["A", 4], ["C", 5], ["F", 3]],
      [["G", 4], ["B", 4], ["D", 5], ["G", 3]],
      [["C", 4], ["E", 4], ["G", 4], ["C", 3]],
    ]);
    assert.equal(key.estimateKey(cMajor, RATE).name, "C major");
    const aMinor = chords([
      [["A", 3], ["C", 4], ["E", 4], ["A", 2]],
      [["D", 4], ["F", 4], ["A", 4], ["D", 3]],
      [["E", 4], ["Ab", 4], ["B", 4], ["E", 3]],
      [["A", 3], ["C", 4], ["E", 4], ["A", 2]],
    ]);
    assert.equal(key.estimateKey(aMinor, RATE).name, "A minor");
    const gMajor = chords([
      [["G", 3], ["B", 3], ["D", 4], ["G", 2]],
      [["C", 4], ["E", 4], ["G", 4], ["C", 3]],
      [["D", 4], ["F#", 4], ["A", 4], ["D", 3]],
      [["G", 3], ["B", 3], ["D", 4], ["G", 2]],
    ]);
    assert.equal(key.estimateKey(gMajor, RATE).name, "G major");
    assert.equal(key.estimateKey(new Float32Array(RATE), RATE), null);
  });

  it("gates noise below the profile and keeps the tone", () => {
    const random = mulberry32(7);
    const seconds = 3;
    const signal = Float32Array.from({ length: RATE * seconds }, () => (random() * 2 - 1) * 0.05);
    const toneFrom = RATE;
    for (let i = toneFrom; i < RATE * seconds; i += 1) signal[i] += 0.5 * Math.sin((2 * Math.PI * 440 * i) / RATE);
    const profile = gate.noiseProfile(signal.subarray(0, RATE * 0.8));
    const cleaned = gate.spectralGate(signal, profile, { reductionDb: 30, thresholdDb: 6 });
    const noiseBefore = energy(signal, RATE * 0.1, RATE * 0.9);
    const noiseAfter = energy(cleaned, RATE * 0.1, RATE * 0.9);
    assert.ok(db(noiseBefore / noiseAfter) > 15, `noise reduced by ${db(noiseBefore / noiseAfter).toFixed(1)} dB`);
    const toneBefore = energy(signal, RATE * 1.5, RATE * 2.5);
    const toneAfter = energy(cleaned, RATE * 1.5, RATE * 2.5);
    assert.ok(Math.abs(db(toneAfter / toneBefore)) < 1, "the tone keeps its level");
    assert.throws(() => gate.noiseProfile(new Float32Array(100)));
  });

  it("clean-up applies the gate and the high-pass on every channel", () => {
    const hum = Float32Array.from({ length: RATE * 2 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 30 * i) / RATE) + 0.3 * Math.sin((2 * Math.PI * 1000 * i) / RATE));
    const [out] = gate.cleanUpChannels([hum], RATE, 0, RATE / 2, { highPassHz: 100, reductionDb: 0 });
    // 30 Hz hum is removed by the high-pass, the 1 kHz tone stays.
    const spectrum = (signal, f) => {
      let re = 0;
      let im = 0;
      for (let i = RATE; i < RATE * 1.5; i += 1) {
        re += signal[i] * Math.cos((2 * Math.PI * f * i) / RATE);
        im += signal[i] * Math.sin((2 * Math.PI * f * i) / RATE);
      }
      return Math.hypot(re, im);
    };
    assert.ok(spectrum(out, 30) < spectrum(hum, 30) * 0.15);
    assert.ok(spectrum(out, 1000) > spectrum(hum, 1000) * 0.9);
  });

  it("encodes PCM WAV (16 and 24 bit) with a correct header", () => {
    const left = Float32Array.from([0, 0.5, -0.5, 1, -1, 1.5]);
    const right = Float32Array.from([0.25, -0.25, 0, 0, 0, 0]);
    const bytes = wav.encodeWav([left, right], 48_000, 16);
    const view = new DataView(bytes);
    assert.equal(bytes.byteLength, 44 + 6 * 2 * 2);
    assert.equal(String.fromCharCode(...new Uint8Array(bytes, 0, 4)), "RIFF");
    assert.equal(view.getUint32(4, true), bytes.byteLength - 8);
    assert.equal(view.getUint16(22, true), 2);
    assert.equal(view.getUint32(24, true), 48_000);
    assert.equal(view.getUint32(28, true), 48_000 * 4);
    assert.equal(view.getInt16(44 + 4 * 3, true), 32767, "1.0 -> max");
    assert.equal(view.getInt16(44 + 4 * 4, true), -32768, "-1.0 -> min");
    assert.equal(view.getInt16(44 + 4 * 5, true), 32767, "clipped");
    const decoded = wav.decodeWav(bytes);
    assert.ok(Math.abs(decoded.channels[0][1] - 0.5) < 1e-4);
    assert.ok(Math.abs(decoded.channels[1][0] - 0.25) < 1e-4);
    const deep = wav.decodeWav(wav.encodeWav([left], 44_100, 24));
    assert.equal(deep.bitDepth, 24);
    assert.ok(Math.abs(deep.channels[0][2] - -0.5) < 1e-6);
    assert.throws(() => wav.encodeWav([], 48_000));
  });
});
