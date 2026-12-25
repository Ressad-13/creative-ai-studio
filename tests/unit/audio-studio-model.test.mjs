// Unit tests for the audio studio edit model (src/modules/audio-studio/model):
// the edit state mirroring the backend audio state, the operation registry
// (validation identical to backend/app/schemas/operations_audio.py, apply,
// diff, merge, descriptions), waveform peaks, viewport maths and the
// playback plan (trim, gain, fades). Pure functions: no DOM, no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const state = await import("../../src/modules/audio-studio/model/state.ts");
const ops = await import("../../src/modules/audio-studio/model/operations.ts");
const waveform = await import("../../src/modules/audio-studio/model/waveform.ts");
const timeline = await import("../../src/modules/audio-studio/model/timeline.ts");
const playback = await import("../../src/modules/audio-studio/model/playback.ts");

const MEDIA_ID = "00000000-0000-4000-8000-000000000001";
const R1 = "11111111-1111-4111-8111-111111111111";
const R2 = "22222222-2222-4222-8222-222222222222";

export function audioState(overrides = {}) {
  return {
    schema_version: 1,
    project_id: "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10",
    head_sequence: 0,
    source_media_id: null,
    gain_db: 0,
    fade: { fade_in_ms: 0, fade_out_ms: 0 },
    trim: { in_ms: 0, out_ms: null },
    regions: [],
    applied_sequences: [],
    ignored_sequences: [],
    ...overrides,
  };
}

const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be close to ${expected}`);

describe("audio edit state", () => {
  it("mirrors the backend audio state, regions sorted by start then id", () => {
    const edit = state.fromAudioState(
      audioState({
        source_media_id: MEDIA_ID,
        gain_db: -3.5,
        fade: { fade_in_ms: 500, fade_out_ms: 1000 },
        trim: { in_ms: 100, out_ms: 9000 },
        regions: [
          { region_id: R2, start_ms: 2000, end_ms: 3000, label: "B" },
          { region_id: R1, start_ms: 1000, end_ms: 1500, label: null },
        ],
      }),
    );
    assert.equal(edit.sourceMediaId, MEDIA_ID);
    assert.equal(edit.gainDb, -3.5);
    assert.deepEqual(edit.fade, { inMs: 500, outMs: 1000 });
    assert.deepEqual(edit.trim, { inMs: 100, outMs: 9000 });
    assert.deepEqual(edit.regions.map((region) => region.id), [R1, R2]);
    assert.equal(state.hasNoEdits(edit), false);
    assert.equal(state.hasNoEdits(state.emptyAudioState()), true);
    assert.equal(state.audioStatesEqual(edit, structuredClone(edit)), true);
  });

  it("copies the backend state so local changes never alter it", () => {
    const backend = audioState({ regions: [{ region_id: R1, start_ms: 0, end_ms: 10, label: null }] });
    const edit = state.fromAudioState(backend);
    edit.regions[0].startMs = 5;
    edit.fade.inMs = 10;
    assert.equal(backend.regions[0].start_ms, 0);
    assert.equal(backend.fade.fade_in_ms, 0);
  });

  it("normalizes labels like the backend and computes the trimmed range", () => {
    assert.equal(state.normalizeLabel("  Intro  "), "Intro");
    assert.equal(state.normalizeLabel("   "), null);
    assert.equal(state.normalizeLabel(null), null);
    assert.equal(state.normalizeLabel("x".repeat(150)).length, 100);
    assert.deepEqual(state.trimmedRange({ trim: { inMs: 100, outMs: null } }, 5000), { startMs: 100, endMs: 5000 });
    assert.deepEqual(state.trimmedRange({ trim: { inMs: 100, outMs: 9000 } }, 5000), { startMs: 100, endMs: 5000 });
  });
});

describe("audio operation registry: validation (same rules as the backend)", () => {
  it("accepts every registered type with valid parameters", () => {
    assert.deepEqual(ops.validateAudioOperation("audio.source", { media_id: MEDIA_ID }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.gain", { gain_db: -60 }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.gain", { gain_db: 12 }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.fade", { fade_in_ms: 0 }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.fade", { fade_out_ms: 600000 }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.trim", { in_ms: 0, out_ms: null }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.trim", { in_ms: 10, out_ms: 11 }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.region_set", { region_id: R1, start_ms: 0, end_ms: 1 }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.region_set", { region_id: R1, start_ms: 0, end_ms: 1, label: null }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.region_remove", { region_id: R1 }), []);
  });

  it("refuses what the backend refuses", () => {
    const refused = [
      ["audio.unknown", {}],
      ["audio.source", { media_id: "not-a-uuid" }],
      ["audio.source", {}],
      ["audio.gain", { gain_db: 12.1 }],
      ["audio.gain", { gain_db: -61 }],
      ["audio.gain", { gain_db: Number.NaN }],
      ["audio.gain", { gain_db: 1, extra: 1 }],
      ["audio.fade", {}],
      ["audio.fade", { fade_in_ms: 600001 }],
      ["audio.fade", { fade_in_ms: 1.5 }],
      ["audio.fade", { fade_in_ms: null }],
      ["audio.trim", { in_ms: 0 }],
      ["audio.trim", { in_ms: 10, out_ms: 10 }],
      ["audio.trim", { in_ms: -1, out_ms: null }],
      ["audio.trim", { in_ms: 0, out_ms: 0 }],
      ["audio.trim", { in_ms: 0, out_ms: 86_400_001 }],
      ["audio.region_set", { region_id: R1, start_ms: 5, end_ms: 5 }],
      ["audio.region_set", { region_id: "x", start_ms: 0, end_ms: 5 }],
      ["audio.region_set", { region_id: R1, start_ms: 0, end_ms: 5, label: "x".repeat(101) }],
      ["audio.region_set", { region_id: R1, start_ms: 0, end_ms: 5, label: 3 }],
      ["audio.region_remove", {}],
      ["audio.gain", null],
    ];
    for (const [type, parameters] of refused) {
      assert.notDeepEqual(ops.validateAudioOperation(type, parameters), [], `${type} ${JSON.stringify(parameters)}`);
    }
    // The backend strips the label before its length check.
    assert.deepEqual(ops.validateAudioOperation("audio.region_set", { region_id: R1, start_ms: 0, end_ms: 5, label: ` ${"x".repeat(100)} ` }), []);
  });
});

describe("audio operation registry: apply, diff, merge", () => {
  it("applies absolute values; unknown, invalid or unappliable operations change nothing", () => {
    let edit = state.emptyAudioState();
    edit = ops.applyAudioOperation(edit, { type: "audio.source", parameters: { media_id: MEDIA_ID } });
    edit = ops.applyAudioOperation(edit, { type: "audio.gain", parameters: { gain_db: -6 } });
    edit = ops.applyAudioOperation(edit, { type: "audio.fade", parameters: { fade_in_ms: 200 } });
    edit = ops.applyAudioOperation(edit, { type: "audio.fade", parameters: { fade_out_ms: 300 } });
    edit = ops.applyAudioOperation(edit, { type: "audio.trim", parameters: { in_ms: 50, out_ms: null } });
    edit = ops.applyAudioOperation(edit, { type: "audio.region_set", parameters: { region_id: R2, start_ms: 500, end_ms: 900, label: " Verse " } });
    edit = ops.applyAudioOperation(edit, { type: "audio.region_set", parameters: { region_id: R1, start_ms: 100, end_ms: 200 } });
    assert.equal(edit.gainDb, -6);
    assert.deepEqual(edit.fade, { inMs: 200, outMs: 300 }, "a fade keeps the field it does not name");
    assert.deepEqual(edit.trim, { inMs: 50, outMs: null });
    assert.deepEqual(edit.regions.map((region) => [region.id, region.label]), [[R1, null], [R2, "Verse"]]);
    const before = edit;
    assert.equal(ops.applyAudioOperation(edit, { type: "audio.region_remove", parameters: { region_id: "33333333-3333-4333-8333-333333333333" } }), before);
    assert.equal(ops.applyAudioOperation(edit, { type: "audio.gain", parameters: { gain_db: 99 } }), before);
    assert.equal(ops.applyAudioOperation(edit, { type: "photo.adjust", parameters: { exposure: 1 } }), before);
    edit = ops.applyAudioOperation(edit, { type: "audio.region_remove", parameters: { region_id: R1 } });
    assert.deepEqual(edit.regions.map((region) => region.id), [R2]);
  });

  it("refuses a new region beyond 500 like the backend replay", () => {
    let edit = state.emptyAudioState();
    edit = { ...edit, regions: Array.from({ length: 500 }, (_, index) => ({ id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, startMs: index, endMs: index + 1, label: null })) };
    const after = ops.applyAudioOperation(edit, { type: "audio.region_set", parameters: { region_id: R1, start_ms: 0, end_ms: 5 } });
    assert.equal(after.regions.length, 500);
  });

  it("diffs two states into operations in a fixed order (removals before additions)", () => {
    const from = state.fromAudioState(
      audioState({ source_media_id: MEDIA_ID, regions: [{ region_id: R1, start_ms: 0, end_ms: 100, label: null }] }),
    );
    const to = {
      ...from,
      gainDb: 3.04,
      fade: { inMs: 1000, outMs: 0 },
      trim: { inMs: 10, outMs: 2000 },
      regions: [{ id: R2, startMs: 10, endMs: 20, label: "  Chorus " }],
    };
    assert.deepEqual(ops.diffAudioStates(from, to), [
      { type: "audio.gain", parameters: { gain_db: 3 } },
      { type: "audio.fade", parameters: { fade_in_ms: 1000 } },
      { type: "audio.trim", parameters: { in_ms: 10, out_ms: 2000 } },
      { type: "audio.region_remove", parameters: { region_id: R1 } },
      { type: "audio.region_set", parameters: { region_id: R2, start_ms: 10, end_ms: 20, label: "Chorus" } },
    ]);
    assert.deepEqual(ops.diffAudioStates(from, structuredClone(from)), []);
    const sourceChange = ops.diffAudioStates(state.emptyAudioState(), { ...state.emptyAudioState(), sourceMediaId: MEDIA_ID });
    assert.deepEqual(sourceChange, [{ type: "audio.source", parameters: { media_id: MEDIA_ID } }]);
    // Every diffed operation passes the backend rules.
    for (const operation of ops.diffAudioStates(from, to)) assert.deepEqual(ops.validateAudioOperation(operation.type, operation.parameters), []);
  });

  it("only sends a changed region, and removes a label by omitting it", () => {
    const from = state.fromAudioState(audioState({ regions: [{ region_id: R1, start_ms: 0, end_ms: 100, label: "A" }, { region_id: R2, start_ms: 200, end_ms: 300, label: null }] }));
    const to = { ...from, regions: from.regions.map((region) => (region.id === R1 ? { ...region, label: "" } : region)) };
    assert.deepEqual(ops.diffAudioStates(from, to), [{ type: "audio.region_set", parameters: { region_id: R1, start_ms: 0, end_ms: 100 } }]);
  });

  it("applying a diff reaches the target state", () => {
    const from = state.emptyAudioState();
    const to = { sourceMediaId: MEDIA_ID, gainDb: -12.5, fade: { inMs: 10, outMs: 20 }, trim: { inMs: 5, outMs: null }, regions: [{ id: R1, startMs: 1, endMs: 2, label: "x" }] };
    const reached = ops.diffAudioStates(from, to).reduce((current, operation) => ops.applyAudioOperation(current, operation), from);
    assert.equal(state.audioStatesEqual(reached, to), true);
  });

  it("merges queued operations with the same key", () => {
    assert.equal(ops.mergeKey({ type: "audio.gain", parameters: { gain_db: 1 } }), "audio.gain");
    assert.equal(ops.mergeKey({ type: "audio.region_set", parameters: { region_id: R1 } }), `audio.region_set:${R1}`);
    assert.deepEqual(
      ops.mergeAudioOperations({ type: "audio.fade", parameters: { fade_in_ms: 1 } }, { type: "audio.fade", parameters: { fade_out_ms: 2 } }),
      { type: "audio.fade", parameters: { fade_in_ms: 1, fade_out_ms: 2 } },
    );
    assert.deepEqual(
      ops.mergeAudioOperations({ type: "audio.gain", parameters: { gain_db: 1 } }, { type: "audio.gain", parameters: { gain_db: 2 } }).parameters,
      { gain_db: 2 },
    );
    assert.throws(() =>
      ops.mergeAudioOperations({ type: "audio.region_set", parameters: { region_id: R1 } }, { type: "audio.region_set", parameters: { region_id: R2 } }),
    );
  });

  it("clamps gain to the 0.1 dB step and fades to the range", () => {
    assert.equal(ops.clampGain(3.04), 3);
    assert.equal(ops.clampGain(-0.06), -0.1);
    assert.equal(ops.clampGain(20), 12);
    assert.equal(ops.clampGain(-100), -60);
    assert.equal(ops.clampFade(-5), 0);
    assert.equal(ops.clampFade(700000), 600000);
  });

  it("formats times and describes operations", () => {
    assert.equal(ops.formatTime(0), "0:00.000");
    assert.equal(ops.formatTime(62345), "1:02.345");
    assert.equal(ops.formatTime(62345, 1), "1:02.3");
    assert.equal(ops.formatTime(749.9999999, 1), "0:00.8");
    assert.equal(ops.formatTime(3723400, 1), "1:02:03.4");
    assert.equal(ops.spokenTime(62300), "1 minute 2.3 secondes");
    assert.equal(ops.describeAudioOperation({ type: "audio.gain", parameters: { gain_db: 3 } }), "Gain +3.0 dB");
    assert.equal(ops.describeAudioOperation({ type: "audio.fade", parameters: { fade_in_ms: 0 } }), "Fondu d'entrée retiré");
    assert.equal(ops.describeAudioOperation({ type: "audio.trim", parameters: { in_ms: 0, out_ms: null } }), "Coupe retirée");
    assert.equal(ops.describeAudioOperation({ type: "audio.trim", parameters: { in_ms: 1000, out_ms: null } }), "Coupe 0:01.00 – fin");
    assert.equal(ops.describeAudioOperation({ type: "audio.region_set", parameters: { region_id: R1, start_ms: 0, end_ms: 1500, label: "Intro" } }), "Région « Intro » 0:00.00 – 0:01.50");
    assert.equal(ops.describeAudioOperation({ type: "other.thing", parameters: {} }), "other.thing");
  });
});

describe("waveform peaks", () => {
  it("computes min/max per bucket over all channels", () => {
    const left = new Float32Array([0, 0.5, -0.25, 0.1, 0, 0, 0.9, -1]);
    const right = new Float32Array([0, -0.75, 0, 0, 0.2, 0, 0, 0]);
    const peaks = waveform.computePeaks([left, right], 8000, 4);
    assert.equal(peaks.min.length, 2);
    assert.deepEqual([...peaks.min], [-0.75, -1]);
    assert.deepEqual([...peaks.max].map((value) => Number(value.toFixed(2))), [0.5, 0.9]);
    assert.equal(waveform.peaksDurationMs(peaks), 1);
  });

  it("handles a last partial bucket and clamps to -1..1", () => {
    const peaks = waveform.computePeaks([new Float32Array([2, -3, 0.5])], 1000, 2);
    assert.deepEqual([...peaks.max], [1, 0.5]);
    assert.deepEqual([...peaks.min], [-1, 0.5]);
  });

  it("fills in chunks with the same result as all at once", () => {
    const channel = Float32Array.from({ length: 10_000 }, (_, i) => Math.sin(i / 7));
    const whole = waveform.computePeaks([channel], 44100, 32);
    const chunked = waveform.createPeaks(channel.length, 44100, 32);
    for (let from = 0; from < chunked.min.length; from += 17) waveform.fillPeaks([channel], chunked, from, from + 17);
    assert.deepEqual([...chunked.min], [...whole.min]);
    assert.deepEqual([...chunked.max], [...whole.max]);
  });

  it("bounds the number of base buckets for long recordings", () => {
    assert.equal(waveform.samplesPerBucketFor(1000), waveform.MIN_SAMPLES_PER_BUCKET);
    const spb = waveform.samplesPerBucketFor(48000 * 3600 * 24);
    assert.ok((48000 * 3600 * 24) / spb <= waveform.MAX_BASE_BUCKETS);
  });

  it("resamples to one min/max per column at any zoom, zero outside the recording", () => {
    // 1 s at 1000 Hz: a burst between 400 and 600 ms.
    const channel = Float32Array.from({ length: 1000 }, (_, i) => (i >= 400 && i < 600 ? (i % 2 ? 0.8 : -0.6) : 0));
    const peaks = waveform.computePeaks([channel], 1000, 10);
    const all = waveform.resamplePeaks(peaks, 0, 1000, 10);
    assert.deepEqual([...all.max].map((v) => Number(v.toFixed(1))), [0, 0, 0, 0, 0.8, 0.8, 0, 0, 0, 0]);
    assert.deepEqual([...all.min].map((v) => Number(v.toFixed(1))), [0, 0, 0, 0, -0.6, -0.6, 0, 0, 0, 0]);
    // Zoomed in beyond the bucket size: no gaps.
    const zoomed = waveform.resamplePeaks(peaks, 400, 410, 20);
    assert.ok([...zoomed.max].every((value) => Math.abs(value - 0.8) < 1e-6));
    const outside = waveform.resamplePeaks(peaks, 1000, 2000, 5);
    assert.deepEqual([...outside.max], [0, 0, 0, 0, 0]);
    assert.equal(waveform.resamplePeaks(peaks, 0, 0, 5).max.length, 5);
  });

  it("caches values in memory, least recently used first out", () => {
    const cache = new waveform.MemoryCache(2);
    cache.set("a", 1);
    cache.set("b", 2);
    assert.equal(cache.get("a"), 1);
    cache.set("c", 3);
    assert.equal(cache.has("b"), false, "b was the least recently used");
    assert.equal(cache.get("a"), 1);
    assert.equal(cache.get("c"), 3);
    assert.equal(cache.size, 2);
  });
});

describe("waveform viewport", () => {
  it("fits the recording, zooms around a point and clamps scrolling", () => {
    const fit = timeline.fitViewport(60_000, 600);
    assert.deepEqual(fit, { startMs: 0, msPerPx: 100 });
    const zoomed = timeline.zoomViewport(fit, 2, 300, 60_000, 600);
    assert.equal(zoomed.msPerPx, 50);
    assert.equal(zoomed.startMs + 300 * zoomed.msPerPx, 30_000, "the anchor time stays under the pointer");
    assert.deepEqual(timeline.zoomViewport(fit, 0.5, 0, 60_000, 600), fit, "cannot zoom out past the whole recording");
    const finest = timeline.zoomViewport(fit, 1e6, 0, 60_000, 600);
    assert.equal(finest.msPerPx, timeline.MIN_MS_PER_PX);
    const scrolled = timeline.scrollViewport(zoomed, 1e9, 60_000, 600);
    assert.equal(scrolled.startMs, 60_000 - 600 * 50);
    assert.equal(timeline.scrollViewport(zoomed, -1e9, 60_000, 600).startMs, 0);
  });

  it("converts between pixels and times and reveals a time", () => {
    const view = { startMs: 1000, msPerPx: 10 };
    assert.equal(timeline.timeToX(view, 2000), 100);
    assert.equal(timeline.xToTime(view, 100.04, 60_000), 2000);
    assert.equal(timeline.xToTime(view, -1e6, 60_000), 0);
    assert.equal(timeline.xToTime(view, 1e9, 60_000), 60_000);
    assert.equal(timeline.revealTime(view, 3000, 60_000, 600), view, "already visible");
    const revealed = timeline.revealTime(view, 30_000, 60_000, 600);
    assert.equal(revealed.startMs, 30_000 - 3000);
  });

  it("picks keyboard steps and grid intervals from the zoom", () => {
    assert.equal(timeline.keyboardStepMs({ startMs: 0, msPerPx: 100 }, 600, false), 600);
    assert.equal(timeline.keyboardStepMs({ startMs: 0, msPerPx: 100 }, 600, true), 6000);
    assert.equal(timeline.keyboardStepMs({ startMs: 0, msPerPx: 0.01 }, 10, false), 1);
    assert.equal(timeline.gridIntervalMs(100), 10_000);
    assert.equal(timeline.gridIntervalMs(1), 100);
  });
});

describe("playback plan (preview of gain, fades and trim)", () => {
  it("converts decibels to a linear gain", () => {
    close(playback.dbToGain(0), 1);
    close(playback.dbToGain(-6), 0.501187, 1e-6);
    close(playback.dbToGain(12), 3.981072, 1e-6);
  });

  it("plays the trimmed range and shortens fades that do not fit, in proportion", () => {
    const plan = playback.playbackPlan({ gainDb: 0, fade: { inMs: 3000, outMs: 1000 }, trim: { inMs: 1000, outMs: 3000 } }, 10_000);
    assert.equal(plan.startMs, 1000);
    assert.equal(plan.endMs, 3000);
    close(plan.fadeInMs, 1500);
    close(plan.fadeOutMs, 500);
    const fits = playback.fitFades(10_000, 1000, 2000);
    assert.deepEqual(fits, { fadeInMs: 1000, fadeOutMs: 2000 });
  });

  it("computes the gain envelope over time", () => {
    const plan = playback.playbackPlan({ gainDb: -6, fade: { inMs: 1000, outMs: 1000 }, trim: { inMs: 0, outMs: null } }, 4000);
    const g = playback.dbToGain(-6);
    close(playback.gainAt(plan, 0), 0);
    close(playback.gainAt(plan, 500), g / 2);
    close(playback.gainAt(plan, 2000), g);
    close(playback.gainAt(plan, 3500), g / 2);
    close(playback.gainAt(plan, 4000), 0);
    assert.equal(playback.gainAt(plan, 5000), 0);
    assert.deepEqual(
      playback.envelopePoints(plan, 0).map((point) => [point.atMs, Number(point.value.toFixed(4))]),
      [[0, 0], [1000, Number(g.toFixed(4))], [3000, Number(g.toFixed(4))], [4000, 0]],
    );
    // Starting in the middle of the fade in.
    const mid = playback.envelopePoints(plan, 500);
    assert.deepEqual(mid.map((point) => point.atMs), [0, 500, 2500, 3500]);
    close(mid[0].value, g / 2);
    // No fades: the start and the end only.
    const flat = playback.playbackPlan({ gainDb: 0, fade: { inMs: 0, outMs: 0 }, trim: { inMs: 100, outMs: 600 } }, 4000);
    assert.deepEqual(playback.envelopePoints(flat, 0).map((point) => [point.atMs, point.value]), [[0, 1], [500, 1]]);
  });

  it("starts playback inside the trimmed range", () => {
    const plan = playback.playbackPlan({ gainDb: 0, fade: { inMs: 0, outMs: 0 }, trim: { inMs: 1000, outMs: 2000 } }, 5000);
    assert.equal(playback.playbackStart(plan, 0), 1000);
    assert.equal(playback.playbackStart(plan, 1500), 1500);
    assert.equal(playback.playbackStart(plan, 2000), 1000, "at the end: from the start again");
    assert.equal(playback.playbackStart(plan, 4000), 1000);
  });
});

describe("decoded duration", () => {
  it("rounds to whole milliseconds, so resampling noise does not lose the last one", () => {
    assert.equal(timeline.decodedDurationMs(1.9999999), 2000);
    assert.equal(timeline.decodedDurationMs(2), 2000);
    assert.equal(timeline.decodedDurationMs(0.0004), 0);
    assert.equal(timeline.decodedDurationMs(1.2346), 1235);
  });
});
