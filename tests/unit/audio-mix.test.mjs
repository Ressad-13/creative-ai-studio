// Unit tests for the multitrack mix model (src/modules/audio-studio/model/mix.ts):
// validation with the backend rules, apply like the backend replay, diff,
// split / join / assemble / move and the solo logic. Pure: no DOM.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const mix = await import("../../src/modules/audio-studio/model/mix.ts");
const ops = await import("../../src/modules/audio-studio/model/operations.ts");
const state = await import("../../src/modules/audio-studio/model/state.ts");

const T1 = "11111111-1111-4111-8111-111111111111";
const T2 = "22222222-2222-4222-8222-222222222222";
const C1 = "33333333-3333-4333-8333-333333333333";
const C2 = "44444444-4444-4444-8444-444444444444";
const M1 = "55555555-5555-4555-8555-555555555555";

function withTracks() {
  let value = mix.addTrack(mix.emptyMix(), T1, "Voice");
  value = mix.addTrack(value, T2, "Music");
  return value;
}

function clip(overrides = {}) {
  return { id: C1, trackId: T1, mediaId: M1, startMs: 1000, inMs: 500, outMs: 4500, gainDb: 0, fadeInMs: 200, fadeOutMs: 300, ...overrides };
}

describe("audio mix model", () => {
  it("validates mix operations with the backend rules", () => {
    const track = { track_id: T1, position: 0, gain_db: 0, pan: 0, muted: false, solo: false };
    assert.deepEqual(ops.validateAudioOperation("audio.track_set", track), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.track_set", { ...track, pan: 1.5 }), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.track_set", { ...track, position: 16 }), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.track_set", { ...track, muted: 1 }), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.track_set", { ...track, color: "red" }), []);
    const c = { clip_id: C1, track_id: T1, media_id: M1, start_ms: 0, in_ms: 10, out_ms: 20 };
    assert.deepEqual(ops.validateAudioOperation("audio.clip_set", c), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.clip_set", { ...c, out_ms: 10 }), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.clip_set", { ...c, start_ms: 86_400_000 }), []);
    const fx = { track_id: T1, eq: [{ type: "highpass", frequency_hz: 80 }], compressor: null, reverb: { mix: 0.2, decay_s: 1 } };
    assert.deepEqual(ops.validateAudioOperation("audio.track_effects", fx), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.track_effects", { ...fx, eq: [{ type: "notch", frequency_hz: 80 }] }), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.track_effects", { ...fx, eq: Array(7).fill({ type: "peaking", frequency_hz: 100 }) }), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.track_effects", { track_id: T1, eq: [], compressor: null }), []);
    assert.deepEqual(ops.validateAudioOperation("audio.master", { gain_db: 2, limiter: { ceiling_db: -1 } }), []);
    assert.notDeepEqual(ops.validateAudioOperation("audio.master", { gain_db: 0, limiter: { ceiling_db: 0.5 } }), []);
  });

  it("applies operations like the backend replay (cascade, unknown track ignored)", () => {
    let edit = state.emptyAudioState();
    const apply = (type, parameters) => (edit = ops.applyAudioOperation(edit, { type, parameters }));
    apply("audio.clip_set", { clip_id: C1, track_id: T1, media_id: M1, start_ms: 0, in_ms: 0, out_ms: 100 });
    assert.equal(edit.mix.clips.length, 0, "a clip on an unknown track is ignored");
    apply("audio.track_set", { track_id: T1, name: "  Voice ", position: 1, gain_db: -3, pan: 0.5, muted: false, solo: true });
    apply("audio.track_set", { track_id: T2, position: 0, gain_db: 0, pan: 0, muted: false, solo: false });
    apply("audio.clip_set", { clip_id: C1, track_id: T1, media_id: M1, start_ms: 0, in_ms: 0, out_ms: 100 });
    apply("audio.track_effects", { track_id: T1, eq: [], compressor: { threshold_db: -20, ratio: 4, attack_ms: 5, release_ms: 100 }, reverb: null });
    assert.deepEqual(edit.mix.tracks.map((t) => t.id), [T2, T1], "ordered by position");
    assert.equal(edit.mix.tracks[1].name, "Voice");
    assert.equal(edit.mix.tracks[1].effects.compressor.kneeDb, 6);
    apply("audio.track_set", { track_id: T1, position: 1, gain_db: 0, pan: 0, muted: false, solo: false });
    assert.equal(edit.mix.tracks[1].effects.compressor.ratio, 4, "a track_set keeps the effects");
    apply("audio.track_remove", { track_id: T1 });
    assert.equal(edit.mix.clips.length, 0, "removing a track removes its clips");
    apply("audio.master", { gain_db: 1.5, limiter: { ceiling_db: -1 } });
    assert.deepEqual(edit.mix.master, { gainDb: 1.5, limiter: { ceilingDb: -1, releaseMs: 100 } });
  });

  it("diffs mixes into valid operations that reach the target", () => {
    const from = state.emptyAudioState();
    let target = withTracks();
    target = mix.addClip(target, clip());
    target = mix.setEffects(target, T1, { eq: [{ type: "peaking", frequencyHz: 3000.4, gainDb: 2.04, q: 1 }], compressor: null, reverb: { mix: 0.3, decayS: 2, preDelayMs: 10 } });
    target = mix.setMaster(target, { gainDb: -1, limiter: { ceilingDb: -1, releaseMs: 80 } });
    const to = { ...from, mix: target };
    const operations = ops.diffAudioStates(from, to);
    assert.deepEqual(operations.map((o) => o.type), ["audio.track_set", "audio.track_set", "audio.track_effects", "audio.clip_set", "audio.master"]);
    for (const operation of operations) assert.deepEqual(ops.validateAudioOperation(operation.type, operation.parameters), []);
    const reached = operations.reduce((current, operation) => ops.applyAudioOperation(current, operation), from);
    assert.equal(reached.mix.tracks[0].effects.eq[0].frequencyHz, 3000);
    assert.deepEqual(ops.diffAudioStates(reached, reached), []);
    const removed = { ...reached, mix: mix.removeTrack(reached.mix, T1) };
    assert.deepEqual(ops.diffAudioStates(reached, removed), [{ type: "audio.track_remove", parameters: { track_id: T1 } }]);
    assert.deepEqual(ops.diffAudioStates(reached, { ...reached, mix: undefined }), [], "a state without mix leaves it unchanged");
  });

  it("splits a clip at a time inside it and joins it back", () => {
    const base = mix.addClip(withTracks(), clip());
    assert.equal(mix.splitClip(base, C1, 1000, C2), null, "not at the clip start");
    assert.equal(mix.splitClip(base, C1, 5000, C2), null, "not at the clip end");
    const split = mix.splitClip(base, C1, 2500, C2);
    const [left, right] = split.clips;
    assert.deepEqual([left.id, left.startMs, left.inMs, left.outMs, left.fadeInMs, left.fadeOutMs], [C1, 1000, 500, 2000, 200, 0]);
    assert.deepEqual([right.id, right.startMs, right.inMs, right.outMs, right.fadeInMs, right.fadeOutMs], [C2, 2500, 2000, 4500, 0, 300]);
    assert.equal(mix.joinableNext(split, C1).id, C2);
    const joined = mix.joinClips(split, C1);
    assert.deepEqual(joined.clips, base.clips);
    assert.equal(mix.joinClips(base, C1), null);
  });

  it("assembles a track end to end and moves clips", () => {
    let value = mix.addClip(withTracks(), clip({ startMs: 0, inMs: 0, outMs: 1000 }));
    value = mix.addClip(value, clip({ id: C2, startMs: 5000, inMs: 0, outMs: 2000 }));
    value = mix.assembleTrack(value, T1);
    assert.deepEqual(value.clips.map((c) => c.startMs), [0, 1000]);
    assert.equal(mix.mixDurationMs(value), 3000);
    value = mix.moveClip(value, C2, -50, T2);
    const moved = value.clips.find((c) => c.id === C2);
    assert.deepEqual([moved.startMs, moved.trackId], [0, T2]);
    const fades = mix.updateClip(value, C1, { fadeInMs: 900, fadeOutMs: 900 }).clips.find((c) => c.id === C1);
    assert.deepEqual([fades.fadeInMs, fades.fadeOutMs], [900, 100], "fades fit in the clip");
  });

  it("hears soloed tracks only, never muted ones", () => {
    let value = withTracks();
    assert.deepEqual([...mix.audibleTrackIds(value)].sort(), [T1, T2].sort());
    value = mix.updateTrack(value, T1, { solo: true });
    assert.deepEqual([...mix.audibleTrackIds(value)], [T1]);
    value = mix.updateTrack(value, T1, { muted: true });
    assert.deepEqual([...mix.audibleTrackIds(value)], []);
  });

  it("limits tracks to 16, reorders and merges queued edits per clip", () => {
    let value = mix.emptyMix();
    for (let i = 0; i < 16; i += 1) value = mix.addTrack(value, `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`);
    assert.equal(mix.addTrack(value, T1), null);
    const swapped = mix.moveTrack(withTracks(), T2, -1);
    assert.deepEqual(swapped.tracks.map((t) => t.id), [T2, T1]);
    assert.equal(ops.mergeKey({ type: "audio.clip_set", parameters: { clip_id: C1, track_id: T1 } }), `audio.clip_set:${C1}`);
    assert.equal(ops.mergeKey({ type: "audio.track_effects", parameters: { track_id: T1 } }), `audio.track_effects:${T1}`);
  });

  it("reads a backend state with or without mix fields", () => {
    const backend = {
      tracks: [{ track_id: T1, name: null, position: 0, gain_db: 0, pan: 0, muted: false, solo: false, effects: { eq: [], compressor: null, reverb: null } }],
      clips: [{ clip_id: C1, track_id: T1, media_id: M1, start_ms: 0, in_ms: 0, out_ms: 10, gain_db: 0, fade_in_ms: 0, fade_out_ms: 0 }],
      master: { gain_db: 0, limiter: null },
    };
    assert.equal(mix.mixFromBackend(backend).clips[0].mediaId, M1);
    assert.equal(mix.isEmptyMix(mix.mixFromBackend({})), true);
    assert.match(ops.describeAudioOperation({ type: "audio.track_effects", parameters: { eq: [{}], compressor: {}, reverb: null } }), /égaliseur 1 bande, compresseur/);
  });
});
