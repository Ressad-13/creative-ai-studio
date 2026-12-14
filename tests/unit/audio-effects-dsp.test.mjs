// Unit tests for the effect and mastering DSP of the audio studio
// (src/modules/audio-studio/model/dsp): biquads, BS.1770 loudness, the
// sample-peak limiter and the generated reverb impulse. Synthetic signals only.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const biquad = await import("../../src/modules/audio-studio/model/dsp/biquad.ts");
const loudness = await import("../../src/modules/audio-studio/model/dsp/loudness.ts");
const limiter = await import("../../src/modules/audio-studio/model/dsp/limiter.ts");
const impulse = await import("../../src/modules/audio-studio/model/dsp/impulse.ts");

const RATE = 48_000;
const sine = (frequency, amplitude, seconds, rate = RATE) =>
  Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amplitude * Math.sin((2 * Math.PI * frequency * i) / rate));

describe("audio effects DSP", () => {
  it("high-pass removes rumble and keeps the voice band", () => {
    const filter = biquad.highPass(RATE, 80);
    assert.ok(biquad.magnitudeAt(filter, RATE, 20) < 0.08);
    assert.ok(Math.abs(biquad.magnitudeAt(filter, RATE, 1000) - 1) < 0.01);
    const out = biquad.applyBiquad(filter, sine(20, 1, 1));
    const tail = out.subarray(RATE / 2);
    assert.ok(Math.max(...tail.map(Math.abs)) < 0.1);
  });

  it("measures a stereo 1 kHz sine at -23 dBFS as -23 LUFS (BS.1770 reference)", () => {
    for (const rate of [48_000, 44_100]) {
      const tone = sine(1000, 10 ** (-23 / 20), 3, rate);
      const value = loudness.integratedLoudness([tone, tone], rate);
      assert.ok(Math.abs(value - -23) < 0.1, `${rate}: ${value}`);
    }
  });

  it("gates silence and quiet passages", () => {
    assert.equal(loudness.integratedLoudness([new Float32Array(RATE * 2)], RATE), -Infinity);
    const loud = sine(1000, 10 ** (-20 / 20), 2);
    const withSilence = new Float32Array(RATE * 6);
    withSilence.set(loud, 0);
    const a = loudness.integratedLoudness([loud, loud], RATE);
    const b = loudness.integratedLoudness([withSilence, withSilence], RATE);
    assert.ok(Math.abs(a - b) < 1, "silence is gated out (an ungated mean would be 4.8 dB lower)");
  });

  it("computes the normalization gain and the sample peak", () => {
    assert.equal(loudness.normalizationGainDb(-20.04, -14), 6);
    assert.equal(loudness.normalizationGainDb(-60, -14), 24);
    assert.equal(loudness.normalizationGainDb(-Infinity, -14), null);
    assert.ok(Math.abs(loudness.samplePeakDb([sine(100, 0.5, 0.1)]) - -6.02) < 0.05);
  });

  it("limits every sample to the ceiling and leaves quiet signals alone", () => {
    const loud = sine(200, 1.6, 0.5);
    const copy = Float32Array.from(loud);
    const reduction = limiter.limitPeaks([loud, copy], RATE, -1);
    const ceiling = 10 ** (-1 / 20);
    assert.ok(Math.max(...loud.map(Math.abs)) <= ceiling + 1e-6);
    assert.ok(reduction < -4);
    const quiet = sine(200, 0.3, 0.5);
    const before = Float32Array.from(quiet);
    assert.equal(limiter.limitPeaks([quiet], RATE, -1), 0);
    assert.deepEqual(quiet, before);
  });

  it("limits a single spike with a smooth look-ahead ramp", () => {
    const signal = new Float32Array(RATE / 10).fill(0.5);
    signal[2400] = 1.5;
    limiter.limitPeaks([signal], RATE, -3, 50, 5);
    assert.ok(Math.abs(signal[2400]) <= 10 ** (-3 / 20) + 1e-6);
    assert.ok(signal[2400 - 120] < 0.5 && signal[2400 - 120] > signal[2400 - 10], "the gain ramps down before the peak");
    assert.ok(Math.abs(signal[0] - 0.5) < 1e-6, "far before the peak is untouched");
  });

  it("generates a deterministic decaying stereo impulse", () => {
    const [left, right] = impulse.impulseResponse(RATE, 1);
    assert.equal(left.length, RATE);
    const [again] = impulse.impulseResponse(RATE, 1);
    assert.deepEqual(left.slice(0, 32), again.slice(0, 32));
    assert.notDeepEqual(left.slice(0, 32), right.slice(0, 32));
    const energy = (from, to) => left.subarray(from, to).reduce((sum, v) => sum + v * v, 0);
    assert.ok(energy(0, RATE / 10) > 100 * energy(RATE * 0.9, RATE), "about 60 dB down at the end");
  });
});
