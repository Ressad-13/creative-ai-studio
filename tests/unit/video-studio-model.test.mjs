// Unit tests for the video studio timeline model (src/modules/video-studio/model):
// the replay mirror of backend/app/services/projects_video.py, time math with
// known and unknown media lengths, playback lookup, snapping, split and trim
// validation, placement, volume, time scale and formatting, operation
// builders, merging and descriptions. Pure functions: no DOM, no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const t = await import("../../src/modules/video-studio/model/timeline.ts");
const ops = await import("../../src/modules/video-studio/model/operations.ts");
const { parseVideoState } = await import("../../src/services/projects/parsers.ts");

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const M1 = "00000000-0000-4000-8000-000000000001";
const M2 = "00000000-0000-4000-8000-000000000002";

const add = (clipId, extra = {}) => ops.clipAdd({ clipId, mediaId: M1, track: 0, startMs: 0, ...extra });
const replay = (...operations) => t.replayVideoOperations(operations);

describe("video timeline: replay mirror", () => {
  it("adds clips with defaults and orders them by track, start, id", () => {
    const { state, ignored } = replay(add(B, { startMs: 1000 }), add(A, { startMs: 1000 }), add(C, { track: 1, startMs: 0, outMs: 500 }));
    assert.deepEqual(ignored, []);
    assert.deepEqual(state.clips.map((clip) => clip.clipId), [A, B, C]);
    assert.deepEqual(state.clips[0], {
      clipId: A,
      mediaId: M1,
      track: 0,
      startMs: 1000,
      inMs: 0,
      outMs: null,
      gainDb: 0,
      muted: false,
      mediaKind: null,
      transitionIn: null,
      transitionOut: null,
      effects: { brightness: 0, contrast: 0, saturation: 0, temperature: 0 },
      look: { name: null, size: 0, data: null, intensity: 100 },
      keyframes: { opacity: [], scale: [], x: [], y: [] },
    });
    assert.equal(state.clips[2].outMs, 500);
  });

  it("ignores a reused clip id, an unknown clip and invalid values, like the backend", () => {
    const { state, ignored } = replay(
      add(A),
      add(A),
      ops.clipMove(B, { startMs: 10 }),
      add(B, { track: 16 }),
      add(B, { inMs: 500, outMs: 500 }),
      { type: "video.clip_move", parameters: { clip_id: A } },
      ops.clipVolume(A, { gainDb: 13 }),
      { type: "video.unknown", parameters: { clip_id: A } },
    );
    assert.deepEqual(ignored, [1, 2, 3, 4, 5, 6, 7]);
    assert.equal(state.clips.length, 1);
  });

  it("splits at a source point strictly inside the clip; the new clip follows on the same track", () => {
    let { state } = replay(add(A, { startMs: 2000, inMs: 1000, outMs: 5000 }), ops.clipVolume(A, { gainDb: -6, muted: true }));
    const result = t.applyVideoOperation(state, ops.clipSplit(A, 3000, B));
    assert.equal(result.applied, true);
    state = result.state;
    const [first, second] = state.clips;
    assert.deepEqual([first.clipId, first.inMs, first.outMs, first.startMs], [A, 1000, 3000, 2000]);
    assert.deepEqual([second.clipId, second.inMs, second.outMs, second.startMs, second.gainDb, second.muted], [B, 3000, 5000, 4000, -6, true]);
    for (const at of [1000, 5000, 6000]) assert.equal(t.applyVideoOperation(state, ops.clipSplit(A, at, C)).applied, false);
    assert.equal(t.applyVideoOperation(state, ops.clipSplit(A, 2000, B)).applied, false, "new id already used");
    assert.equal(t.applyVideoOperation(state, ops.clipSplit(A, 2000, A)).applied, false, "same id");
  });

  it("splits a clip whose out point is the (unknown) end of the media", () => {
    const { state } = replay(add(A, { inMs: 0 }), ops.clipSplit(A, 4000, B));
    assert.equal(state.clips[0].outMs, 4000);
    assert.equal(state.clips[1].outMs, null);
    assert.equal(state.clips[1].startMs, 4000);
  });

  it("trims (with an optional new start), moves, changes the volume, removes", () => {
    const { state } = replay(
      add(A, { outMs: 4000 }),
      ops.clipTrim(A, { inMs: 500, outMs: 3000, startMs: 500 }),
      ops.clipMove(A, { track: 3 }),
      ops.clipVolume(A, { muted: true }),
      ops.clipVolume(A, { gainDb: 6 }),
    );
    const { clipId, mediaId, track, startMs, inMs, outMs, gainDb, muted } = state.clips[0];
    assert.deepEqual({ clipId, mediaId, track, startMs, inMs, outMs, gainDb, muted }, { clipId: A, mediaId: M1, track: 3, startMs: 500, inMs: 500, outMs: 3000, gainDb: 6, muted: true });
    const trimToEnd = t.applyVideoOperation(state, ops.clipTrim(A, { inMs: 100, outMs: null }));
    assert.equal(trimToEnd.state.clips[0].outMs, null);
    assert.equal(trimToEnd.state.clips[0].startMs, 500);
    assert.equal(t.applyVideoOperation(state, ops.clipRemove(A)).state.clips.length, 0);
  });

  it("matches the backend state of the same history (fromVideoState / parseVideoState)", () => {
    const body = {
      schema_version: 1,
      project_id: "p",
      head_sequence: 3,
      clips: [{ clip_id: A, media_id: M1, track: 0, start_ms: 0, in_ms: 0, out_ms: 2000, duration_ms: 2000, end_ms: 2000, gain_db: 0, muted: false }],
      duration_ms: 2000,
      applied_sequences: [1, 2, 3],
      ignored_sequences: [],
    };
    const parsed = parseVideoState(body);
    assert.deepEqual(t.fromVideoState(parsed), replay(add(A, { outMs: 2000 })).state);
    assert.throws(() => parseVideoState({ ...body, clips: [{ ...body.clips[0], out_ms: "x" }] }), /video clip/);
    assert.throws(() => parseVideoState({ ...body, clips: null }), /video state/);
  });
});

describe("video timeline: time math", () => {
  const known = { [M1]: 6000 };
  const clip = { clipId: A, mediaId: M1, track: 0, startMs: 1000, inMs: 2000, outMs: null, gainDb: 0, muted: false };

  it("derives lengths from out_ms, else the known media length, else null", () => {
    assert.equal(t.clipLength(clip, {}), null);
    assert.equal(t.clipEnd(clip, {}), null);
    assert.equal(t.clipLength(clip, known), 4000);
    assert.equal(t.clipEnd(clip, known), 5000);
    assert.equal(t.clipLength({ ...clip, outMs: 3000 }, {}), 1000);
    assert.deepEqual(t.clipSpan(clip, {}), { start: 1000, end: 1000 + t.UNKNOWN_LENGTH_MS, known: false });
  });

  it("timeline duration is null while a length is unknown, 0 when empty", () => {
    const state = { clips: [clip] };
    assert.equal(t.timelineDuration(t.emptyTimeline(), {}), 0);
    assert.equal(t.timelineDuration(state, {}), null);
    assert.equal(t.timelineDuration(state, known), 5000);
    assert.equal(t.displayEnd(state, {}), 1000 + t.UNKNOWN_LENGTH_MS);
  });

  it("shows the used video and audio tracks, each plus one", () => {
    assert.deepEqual(t.visibleTracks(t.emptyTimeline()), [0, 1, 8]);
    assert.deepEqual(t.visibleTracks({ ...t.emptyTimeline(), clips: [{ ...clip, track: 4 }] }), [0, 1, 2, 3, 4, 5, 8]);
    assert.deepEqual(t.visibleTracks({ ...t.emptyTimeline(), clips: [{ ...clip, track: 7 }, { ...clip, track: 9 }] }), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.deepEqual(t.visibleTracks({ ...t.emptyTimeline(), clips: [{ ...clip, track: 15 }] }).slice(-1), [15]);
    assert.deepEqual([t.trackLabel(0), t.trackLabel(8), t.trackLabel(15)], ["V1", "A1", "A8"]);
  });
});

describe("video timeline: playback", () => {
  const { state } = replay(
    add(A, { startMs: 0, outMs: 2000 }),
    add(B, { startMs: 3000, inMs: 500, outMs: 1500 }),
    add(C, { track: 1, startMs: 1000, outMs: 4000 }),
  );

  it("finds the top-most clip, its source time and the next boundary", () => {
    assert.deepEqual(
      [t.playbackAt(state, 500, {}).clip.clipId, t.playbackAt(state, 500, {}).sourceMs, t.playbackAt(state, 500, {}).nextBoundaryMs],
      [A, 500, 1000],
    );
    const lower = t.playbackAt(state, 2500, {});
    assert.equal(lower.clip.clipId, C);
    assert.equal(lower.sourceMs, 1500);
    assert.equal(lower.nextBoundaryMs, 3000);
    const top = t.playbackAt(state, 3200, {});
    assert.equal(top.clip.clipId, B);
    assert.equal(top.sourceMs, 700);
  });

  it("reports gaps and the end", () => {
    const end = t.playbackAt(state, 5000, {});
    assert.equal(end.clip, null);
    assert.equal(end.nextBoundaryMs, null);
    const gap = t.playbackAt(replay(add(A, { startMs: 1000, outMs: 500 })).state, 0, {});
    assert.equal(gap.clip, null);
    assert.equal(gap.nextBoundaryMs, 1000);
  });

  it("on one track the later start wins where clips overlap", () => {
    const overlap = replay(add(A, { outMs: 3000 }), add(B, { startMs: 1000, outMs: 3000 })).state;
    assert.equal(t.playbackAt(overlap, 1500, {}).clip.clipId, B);
  });
});

describe("video timeline: snapping", () => {
  const { state } = replay(add(A, { outMs: 2000 }), add(B, { track: 1, startMs: 5000, outMs: 1000 }));

  it("collects 0, the playhead and the other clips' edges", () => {
    assert.deepEqual(t.snapCandidates(state, {}, { excludeClipId: B, playheadMs: 3500 }), [0, 2000, 3500]);
    assert.deepEqual(t.snapCandidates(state, {}), [0, 2000, 5000, 6000]);
  });

  it("snaps a value within the threshold to the nearest candidate", () => {
    assert.deepEqual(t.snapTime(2080, [0, 2000, 2100], 150), { value: 2100, snappedTo: 2100 });
    assert.deepEqual(t.snapTime(2500, [0, 2000], 150), { value: 2500, snappedTo: null });
  });

  it("snaps a moved clip by its start or its end", () => {
    assert.deepEqual(t.snapMove(1950, 1000, [0, 2000, 5000], 100), { startMs: 2000, snappedTo: 2000 });
    assert.deepEqual(t.snapMove(3960, 1000, [0, 2000, 5000], 100), { startMs: 4000, snappedTo: 5000 });
    assert.deepEqual(t.snapMove(3960, null, [0, 2000, 5000], 100), { startMs: 3960, snappedTo: null });
    assert.deepEqual(t.snapMove(-40, 1000, [0], 100), { startMs: 0, snappedTo: 0 });
  });
});

describe("video timeline: editing helpers", () => {
  const clip = { clipId: A, mediaId: M1, track: 0, startMs: 1000, inMs: 500, outMs: 2500, gainDb: 0, muted: false };

  it("split point: source time strictly inside the clip", () => {
    assert.equal(t.splitPoint(clip, 1500, {}), 1000);
    assert.equal(t.splitPoint(clip, 1000, {}), null);
    assert.equal(t.splitPoint(clip, 3000, {}), null);
    const open = { ...clip, outMs: null };
    assert.equal(t.splitPoint(open, 10_000, {}), 9500, "unknown end: accepted as sent");
    assert.equal(t.splitPoint(open, 10_000, { [M1]: 4000 }), null);
  });

  it("trims the left edge: in point and start move together, clamped", () => {
    assert.deepEqual(t.trimStartTo(clip, 1300, {}), { inMs: 800, outMs: 2500, startMs: 1300 });
    assert.deepEqual(t.trimStartTo(clip, 0, {}), { inMs: 0, outMs: 2500, startMs: 500 });
    assert.deepEqual(t.trimStartTo(clip, 9000, {}), { inMs: 2500 - t.MIN_CLIP_MS, outMs: 2500, startMs: 2900 });
    assert.deepEqual(t.trimStartTo({ ...clip, startMs: 100 }, -500, {}), { inMs: 400, outMs: 2500, startMs: 0 });
  });

  it("trims the right edge within the known media length", () => {
    assert.deepEqual(t.trimEndTo(clip, 2000, {}), { inMs: 500, outMs: 1500 });
    assert.deepEqual(t.trimEndTo(clip, 900, {}), { inMs: 500, outMs: 500 + t.MIN_CLIP_MS });
    assert.deepEqual(t.trimEndTo(clip, 99_000, { [M1]: 3000 }), { inMs: 500, outMs: 3000 });
  });

  it("validates trims like the backend", () => {
    assert.deepEqual(t.validateTrim({ inMs: 0, outMs: 1000 }, null), []);
    assert.deepEqual(t.validateTrim({ inMs: 1000, outMs: 1000 }, null), ["out_before_in"]);
    assert.deepEqual(t.validateTrim({ inMs: -1, outMs: null }, null), ["in_negative"]);
    assert.deepEqual(t.validateTrim({ inMs: 5000, outMs: 6000 }, 4000), ["in_outside_media", "out_outside_media"]);
  });

  it("clamps moves to the timeline", () => {
    assert.deepEqual(t.clampMove(clip, {}, -50, 19), { startMs: 0, track: 15 });
    assert.deepEqual(t.clampMove(clip, {}, 0, 2, "audio"), { startMs: 0, track: 8 }, "audio media stay on audio tracks");
    assert.deepEqual(t.clampMove(clip, {}, 1234.6, -1), { startMs: 1235, track: 0 });
  });

  it("places a new clip at the end of the track, or on an empty track when the end is unknown", () => {
    assert.deepEqual(t.placeNewClip(t.emptyTimeline(), {}), { track: 0, startMs: 0 });
    const known = replay(add(A, { outMs: 2000 }), add(B, { startMs: 2000, outMs: 1500 })).state;
    assert.deepEqual(t.placeNewClip(known, {}), { track: 0, startMs: 3500 });
    const unknown = replay(add(A)).state;
    assert.deepEqual(t.placeNewClip(unknown, {}, { playheadMs: 700 }), { track: 1, startMs: 700 });
    assert.deepEqual(t.placeNewClip(unknown, { [M1]: 4000 }), { track: 0, startMs: 4000 });
  });

  it("preview volume: dB to gain, muted, boosts capped at 1", () => {
    assert.equal(t.previewVolume({ gainDb: 0, muted: false }), 1);
    assert.equal(t.previewVolume({ gainDb: 0, muted: true }), 0);
    assert.ok(Math.abs(t.previewVolume({ gainDb: -6, muted: false }) - 0.501) < 0.001);
    assert.equal(t.previewVolume({ gainDb: 12, muted: false }), 1);
  });
});

describe("video timeline: scale and formatting", () => {
  it("converts between ms and px and picks readable ruler steps", () => {
    assert.equal(t.msToPx(2500, 40), 100);
    assert.equal(t.pxToMs(100, 40), 2500);
    assert.equal(t.tickStepMs(40), 2000);
    assert.equal(t.tickStepMs(320), 250);
    assert.equal(t.tickStepMs(5), 15_000);
  });

  it("formats timecodes and spoken durations", () => {
    assert.equal(t.formatTimecode(0), "0:00.0");
    assert.equal(t.formatTimecode(62_549), "1:02.5");
    assert.equal(t.formatTimecode(3_600_000 + 2500), "1:00:02.5");
    assert.equal(t.describeDuration(2500), "2.5 seconds");
    assert.equal(t.describeDuration(1000), "1 second");
    assert.equal(t.describeDuration(63_000), "1 minute 3 seconds");
  });
});

describe("video operations", () => {
  it("builds absolute parameters", () => {
    assert.deepEqual(ops.clipAdd({ clipId: A, mediaId: M2, track: 2, startMs: 100 }), {
      type: "video.clip_add",
      parameters: { clip_id: A, media_id: M2, track: 2, start_ms: 100, in_ms: 0 },
    });
    assert.deepEqual(ops.clipMove(A, { startMs: 5 }).parameters, { clip_id: A, start_ms: 5 });
    assert.deepEqual(ops.clipTrim(A, { inMs: 1, outMs: null }).parameters, { clip_id: A, in_ms: 1, out_ms: null });
    assert.deepEqual(ops.clipVolume(A, { muted: true }).parameters, { clip_id: A, muted: true });
    assert.ok(ops.VIDEO_OPERATION_TYPES.every(ops.isVideoOperationType));
    assert.equal(ops.isVideoOperationType("photo.adjust"), false);
  });

  it("merges consecutive moves, trims and volume changes of the same clip only", () => {
    assert.deepEqual(ops.mergeVideoOperations(ops.clipMove(A, { track: 1 }), ops.clipMove(A, { startMs: 300 })), ops.clipMove(A, { track: 1, startMs: 300 }));
    assert.equal(ops.mergeVideoOperations(ops.clipMove(A, { track: 1 }), ops.clipMove(B, { track: 2 })), null);
    assert.equal(ops.mergeVideoOperations(ops.clipRemove(A), ops.clipRemove(A)), null);
    assert.equal(ops.mergeVideoOperations(ops.clipMove(A, { track: 1 }), ops.clipVolume(A, { muted: true })), null);
  });

  it("describes operations for the history", () => {
    assert.equal(ops.describeVideoOperation(ops.clipAdd({ clipId: A, mediaId: M1, track: 0, startMs: 2000 })), "Clip ajouté à 0:02.0 sur la piste 1");
    assert.equal(ops.describeVideoOperation(ops.clipMove(A, { track: 1, startMs: 500 })), "Clip déplacé à 0:00.5 sur la piste 2");
    assert.equal(ops.describeVideoOperation(ops.clipTrim(A, { inMs: 0, outMs: null })), "Clip coupé (source 0:00.0 à fin)");
    assert.equal(ops.describeVideoOperation(ops.clipSplit(A, 1500, B)), "Clip coupé à 0:01.5 de la source");
    assert.equal(ops.describeVideoOperation(ops.clipVolume(A, { gainDb: -6, muted: false })), "Volume −6.0 dB, Son rétabli");
    assert.equal(ops.describeVideoOperation(ops.clipRemove(A)), "Clip retiré");
  });
});
