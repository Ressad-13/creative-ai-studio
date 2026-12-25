// Unit tests of the Video Studio multitrack model: tracks and track settings,
// text layers and subtitle import (replay mirror), keyframe interpolation and
// split, transitions, colour grading, frame composition, SRT / WebVTT parsing
// and writing, text wrapping, operation builders and merging. Pure functions.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const t = await import("../../src/modules/video-studio/model/timeline.ts");
const ops = await import("../../src/modules/video-studio/model/operations.ts");
const fx = await import("../../src/modules/video-studio/model/effects.ts");
const compose = await import("../../src/modules/video-studio/model/compose.ts");
const subs = await import("../../src/modules/video-studio/model/subtitles.ts");
const render = await import("../../src/modules/video-studio/render.ts");

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const C = "00000000-0000-4000-8000-00000000000c";
const T1 = "00000000-0000-4000-8000-0000000000f1";
const T2 = "00000000-0000-4000-8000-0000000000f2";
const M1 = "00000000-0000-4000-8000-000000000001";

const add = (clipId, extra = {}) => ops.clipAdd({ clipId, mediaId: M1, track: 0, startMs: 0, ...extra });
const replay = (...operations) => t.replayVideoOperations(operations);

describe("video pro: tracks", () => {
  it("has 8 video and 8 audio tracks with default settings", () => {
    const state = t.emptyTimeline();
    assert.equal(state.tracks.length, 16);
    assert.deepEqual(state.tracks[8], { track: 8, kind: "audio", gainDb: 0, muted: false, hidden: false });
    assert.equal(t.isAudioTrack(7), false);
    assert.equal(t.isAudioTrack(8), true);
  });

  it("replays track settings and refuses invalid ones", () => {
    const { state, ignored } = replay(
      ops.trackSet(8, { gainDb: -6 }),
      ops.trackSet(8, { muted: true }),
      ops.trackSet(1, { hidden: true }),
      ops.trackSet(16, { muted: true }),
      ops.trackSet(0, {}),
      ops.trackSet(0, { gainDb: 20 }),
    );
    assert.deepEqual(ignored, [3, 4, 5]);
    assert.deepEqual(state.tracks[8], { track: 8, kind: "audio", gainDb: -6, muted: true, hidden: false });
    assert.equal(state.tracks[1].hidden, true);
  });

  it("keeps an audio clip on the audio tracks (with its media kind known)", () => {
    const { state } = replay(add(A, { track: 8 }));
    const audio = { ...state, clips: [{ ...state.clips[0], mediaKind: "audio" }] };
    assert.equal(t.applyVideoOperation(audio, ops.clipMove(A, { track: 2 })).applied, false);
    assert.equal(t.applyVideoOperation(audio, ops.clipMove(A, { track: 12 })).applied, true);
    assert.equal(t.clipMediaKind({ mediaKind: null }, "audio/mpeg"), "audio");
    assert.equal(t.clipMediaKind({ mediaKind: null }, "video/mp4"), "video");
    assert.deepEqual(t.placeNewClip(t.emptyTimeline(), {}, { kind: "audio" }), { track: 8, startMs: 0 });
  });

  it("mixes clip and track gains; mute wins", () => {
    assert.equal(t.mixGain({ gainDb: 6, muted: false }, { gainDb: -6, muted: false }), 1);
    assert.equal(t.mixGain({ gainDb: 0, muted: false }, { gainDb: 0, muted: true }), 0);
    assert.ok(Math.abs(t.mixGain({ gainDb: 6, muted: false }) - 1.9953) < 1e-3);
    assert.equal(t.previewVolume({ gainDb: 6, muted: false }), 1, "the preview caps at the original level");
  });
});

describe("video pro: text layers and subtitles import", () => {
  it("adds titles and subtitles with the defaults of their kind, updates and removes them", () => {
    const { state, ignored } = replay(
      ops.textAdd({ textId: T1, startMs: 1000, durationMs: 2000, text: "Lisbon", style: { size: 96 } }),
      ops.textAdd({ textId: T2, kind: "subtitle", startMs: 0, durationMs: 500, text: "Hi" }),
      ops.textAdd({ textId: T1, startMs: 0, durationMs: 1, text: "dup" }),
      ops.textAdd({ textId: C, startMs: 0, durationMs: 0, text: "zero" }),
      ops.textAdd({ textId: C, startMs: 0, durationMs: 5, text: "   " }),
      ops.textUpdate(T1, { text: "Porto", x: 0.25, background: "#00000080" }),
      ops.textUpdate(T2, { color: "red" }),
    );
    assert.deepEqual(ignored, [2, 3, 4, 6]);
    assert.deepEqual(state.texts.map((text) => text.textId), [T2, T1]);
    assert.deepEqual(state.texts[1], { ...t.TEXT_DEFAULTS.title, textId: T1, kind: "title", startMs: 1000, durationMs: 2000, text: "Porto", size: 96, x: 0.25, background: "#00000080" });
    assert.equal(state.texts[0].y, 0.88);
    assert.equal(t.timelineDuration(state, {}), 3000);
    assert.equal(t.applyVideoOperation(state, ops.textRemove(T1)).state.texts.length, 1);
    assert.equal(t.applyVideoOperation(state, ops.textRemove(C)).applied, false);
  });

  it("imports subtitles in one step, refuses reused ids and replaces only subtitles", () => {
    const item = (textId, startMs) => ({ textId, startMs, durationMs: 1000, text: `at ${startMs}` });
    const base = replay(ops.textAdd({ textId: T1, startMs: 0, durationMs: 100, text: "Titre" }), ops.subtitlesImport([item(A, 0), item(B, 2000)])).state;
    assert.equal(base.texts.filter((text) => text.kind === "subtitle").length, 2);
    assert.equal(t.applyVideoOperation(base, ops.subtitlesImport([item(A, 5000)])).applied, false);
    assert.equal(t.applyVideoOperation(base, ops.subtitlesImport([item(C, 0), item(C, 1)])).applied, false);
    const replaced = t.applyVideoOperation(base, ops.subtitlesImport([item(A, 9000)], true)).state;
    assert.deepEqual(replaced.texts.map((text) => [text.textId, text.startMs]), [[T1, 0], [A, 9000]]);
    assert.equal(t.applyVideoOperation(base, ops.subtitlesImport([])).applied, false);
    assert.equal(t.applyVideoOperation(base, ops.subtitlesImport([], true)).state.texts.length, 1);
  });
});

describe("video pro: keyframes", () => {
  const keys = [
    { atMs: 0, value: 0, easing: "linear" },
    { atMs: 4000, value: 1, easing: "ease" },
    { atMs: 8000, value: 0.5, easing: "linear" },
  ];

  it("holds before and after, interpolates linearly and with smoothstep", () => {
    assert.equal(fx.keyframeValue([], 10), null);
    assert.equal(fx.keyframeValue(keys, -5), 0);
    assert.equal(fx.keyframeValue(keys, 9000), 0.5);
    assert.equal(fx.keyframeValue(keys, 2000), 0.5);
    assert.equal(fx.keyframeValue(keys, 1000), 0.25);
    // ease: smoothstep(0.25) = 0.15625 of the way from 1 to 0.5
    assert.equal(fx.keyframeValue(keys, 5000), 1 - 0.5 * 0.15625);
    assert.equal(fx.keyframeValue(keys, 6000), 0.75);
    assert.equal(fx.propertyAt(fx.emptyKeyframes(), "scale", 100), 1);
  });

  it("splits like the backend (the same expectations as test_projects_video_pro)", () => {
    const { before, after } = fx.splitKeyframes(keys, 2000);
    assert.deepEqual(before, [
      { atMs: 0, value: 0, easing: "linear" },
      { atMs: 2000, value: 0.5, easing: "linear" },
    ]);
    assert.deepEqual(after, [
      { atMs: 0, value: 0.5, easing: "linear" },
      { atMs: 2000, value: 1, easing: "ease" },
      { atMs: 6000, value: 0.5, easing: "linear" },
    ]);
    const atKey = fx.splitKeyframes(keys, 4000);
    assert.equal(atKey.before.length, 2);
    assert.equal(atKey.after[0].atMs, 0);
    assert.equal(atKey.after.length, 2);
  });

  it("is applied by the replay with validation, and split moves transitions and keyframes", () => {
    const { state, ignored } = replay(
      add(A, { inMs: 1000, outMs: 11000 }),
      ops.clipKeyframes(A, "opacity", keys),
      ops.clipKeyframes(A, "opacity", [{ atMs: 0, value: 2, easing: "linear" }]),
      ops.clipKeyframes(A, "scale", [{ atMs: 5, value: 1, easing: "linear" }, { atMs: 5, value: 2, easing: "linear" }]),
      ops.clipTransition(A, "in", "fade", 500),
      ops.clipTransition(A, "out", "crossfade", 700),
      ops.clipTransition(A, "out", "fade", 0),
      ops.clipSplit(A, 3000, B),
    );
    assert.deepEqual(ignored, [2, 3, 6]);
    const [first, second] = state.clips;
    assert.deepEqual(first.transitionIn, { kind: "fade", durationMs: 500 });
    assert.equal(first.transitionOut, null);
    assert.equal(second.transitionIn, null);
    assert.deepEqual(second.transitionOut, { kind: "crossfade", durationMs: 700 });
    assert.equal(first.keyframes.opacity.at(-1).value, 0.5);
    assert.equal(second.keyframes.opacity[0].value, 0.5);
  });

  it("sets and removes keyframes at a time", () => {
    const one = fx.setKeyframe([], 1200.4, 0.3);
    assert.deepEqual(one, [{ atMs: 1200, value: 0.3, easing: "linear" }]);
    const two = fx.setKeyframe(one, 0, 1);
    assert.deepEqual(two.map((k) => k.atMs), [0, 1200]);
    assert.deepEqual(fx.setKeyframe(two, 1200, 0.9).map((k) => k.value), [1, 0.9]);
    assert.deepEqual(fx.removeKeyframe(two, 0).map((k) => k.atMs), [1200]);
  });
});

describe("video pro: transitions and grading", () => {
  it("fades to black or dissolves, and fades the sound", () => {
    const fade = { kind: "fade", durationMs: 1000 };
    const cross = { kind: "crossfade", durationMs: 1000 };
    assert.deepEqual(fx.transitionAt(fade, null, 250, 5000), { alpha: 1, black: 0.75, gain: 0.25 });
    assert.deepEqual(fx.transitionAt(cross, null, 500, 5000), { alpha: 0.5, black: 0, gain: 0.5 });
    assert.deepEqual(fx.transitionAt(null, fade, 4500, 5000), { alpha: 1, black: 0.5, gain: 0.5 });
    assert.deepEqual(fx.transitionAt(fade, cross, 2500, 5000), { alpha: 1, black: 0, gain: 1 });
  });

  it("grades pixels with the CSS filter formulas and the temperature", () => {
    const pixel = () => [100, 150, 200, 255];
    const neutral = pixel();
    fx.gradePixels(neutral, fx.NEUTRAL_GRADE);
    assert.deepEqual(neutral, pixel());
    const bright = pixel();
    fx.gradePixels(bright, { ...fx.NEUTRAL_GRADE, brightness: 50 });
    assert.deepEqual(bright, [150, 225, 255, 255]);
    const gray = pixel();
    fx.gradePixels(gray, { ...fx.NEUTRAL_GRADE, saturation: -100 });
    assert.equal(gray[0], gray[1]);
    assert.equal(gray[1], gray[2]);
    const warm = pixel();
    fx.gradePixels(warm, { ...fx.NEUTRAL_GRADE, temperature: 100 });
    assert.ok(warm[2] < 200 * 0.75 && warm[0] === 100);
    assert.equal(fx.cssFilter({ brightness: 10, contrast: -20, saturation: 0, temperature: 40 }), "brightness(1.1) contrast(0.8)");
    assert.equal(fx.cssFilter(fx.NEUTRAL_GRADE), "none");
    assert.equal(fx.temperatureColor({ ...fx.NEUTRAL_GRADE, temperature: -100 }), "rgb(179, 240, 255)");
  });

  it("replays effects (partial, within -100..100)", () => {
    const { state, ignored } = replay(add(A), ops.clipEffects(A, { brightness: 20 }), ops.clipEffects(A, { contrast: 150 }), ops.clipEffects(A, {}), ops.clipEffects(A, { saturation: -30 }));
    assert.deepEqual(ignored, [2, 3]);
    assert.deepEqual(state.clips[0].effects, { brightness: 20, contrast: 0, saturation: -30, temperature: 0 });
  });
});

describe("video pro: frame composition", () => {
  const { state } = replay(
    add(A, { track: 0, startMs: 0, outMs: 4000 }),
    add(B, { track: 1, startMs: 0, outMs: 4000 }),
    add(C, { track: 8, startMs: 1000, outMs: 2000 }),
    ops.clipTransition(A, "in", "crossfade", 1000),
    ops.clipKeyframes(A, "scale", [{ atMs: 0, value: 1, easing: "linear" }, { atMs: 2000, value: 2, easing: "linear" }]),
    ops.textAdd({ textId: T1, startMs: 0, durationMs: 1000, text: "Titre" }),
    ops.textAdd({ textId: T2, kind: "subtitle", startMs: 0, durationMs: 1000, text: "Sub" }),
    ops.trackSet(1, { gainDb: -6 }),
  );

  it("layers the lower tracks first, with keyframes and transitions; audio tracks have no picture", () => {
    const frame = compose.frameAt(state, 500, {});
    assert.deepEqual(frame.layers.map((layer) => layer.clip.clipId), [B, A]);
    const top = frame.layers[1];
    assert.equal(top.opacity, 0.5);
    assert.equal(top.scale, 1.25);
    assert.equal(top.sourceMs, 500);
    assert.deepEqual(frame.texts.map((text) => text.kind), ["title", "subtitle"]);
    const later = compose.frameAt(state, 1500, {});
    assert.deepEqual(later.layers.map((layer) => layer.clip.clipId), [B, A]);
    assert.deepEqual(later.voices.map((voice) => voice.clip.clipId).sort(), [A, B, C].sort());
    const voiceB = later.voices.find((voice) => voice.clip.clipId === B);
    assert.ok(Math.abs(voiceB.gain - 0.501) < 1e-3);
    assert.equal(later.texts.length, 0);
  });

  it("hides a hidden track and silences a muted one", () => {
    const hidden = t.applyVideoOperation(state, ops.trackSet(0, { hidden: true, muted: true })).state;
    const frame = compose.frameAt(hidden, 1500, {});
    assert.deepEqual(frame.layers.map((layer) => layer.clip.clipId), [B]);
    assert.ok(!frame.voices.some((voice) => voice.clip.clipId === A));
    assert.equal(compose.nextBoundary(state, 0, {}), 1000);
    assert.deepEqual(compose.clipsAround(state, 3000, 500, {}).map((clip) => clip.clipId).sort(), [A, B].sort());
  });
});

describe("video pro: SRT and WebVTT", () => {
  const srt = "﻿1\r\n00:00:01,000 --> 00:00:03,500\r\n<i>Hello</i> there\r\nsecond line\r\n\r\n2\r\n00:00:04,000 --> 00:00:05,000\r\n{\\an8}Top &amp; more\r\n\r\n3\r\n00:00:07,000 --> 00:00:06,000\r\nbackwards\r\n\r\nnot a cue\r\n";

  it("parses SRT: BOM, CRLF, tags, positioning codes, bad blocks reported", () => {
    const result = subs.parseSubtitles(srt);
    assert.equal(result.format, "srt");
    assert.deepEqual(result.cues, [
      { startMs: 1000, endMs: 3500, text: "Hello there\nsecond line" },
      { startMs: 4000, endMs: 5000, text: "Top & more" },
    ]);
    assert.equal(result.warnings.length, 2);
    assert.match(result.warnings[0].message, /finit avant/);
  });

  it("parses WebVTT: header, NOTE and STYLE blocks, identifiers, settings, short timestamps, voice tags", () => {
    const vtt = [
      "WEBVTT - Lisbon",
      "Kind: captions",
      "",
      "NOTE a comment",
      "that spans lines",
      "",
      "STYLE",
      "::cue { color: lime }",
      "",
      "intro",
      "00:01.000 --> 00:02.500 align:start position:10%",
      "<v Ana>Olá</v> <c.yellow>tudo</c> bem",
      "",
      "1:00:00.000 --> 1:00:01.250",
      "One hour &lt;in&gt;",
      "",
    ].join("\n");
    const result = subs.parseSubtitles(vtt);
    assert.equal(result.format, "vtt");
    assert.deepEqual(result.cues, [
      { startMs: 1000, endMs: 2500, text: "Olá tudo bem" },
      { startMs: 3_600_000, endMs: 3_601_250, text: "One hour <in>" },
    ]);
    assert.deepEqual(result.warnings, []);
  });

  it("parses timestamps strictly", () => {
    assert.equal(subs.parseTimestamp("01:02:03,456"), 3_723_456);
    assert.equal(subs.parseTimestamp("02:03.4"), 123_400);
    assert.equal(subs.parseTimestamp("00:61:00,000"), null);
    assert.equal(subs.parseTimestamp("1:2:3"), null);
  });

  it("writes SRT and WebVTT that parse back to the same cues", () => {
    const cues = [
      { startMs: 0, endMs: 1500, text: "A <b>&</b> B" },
      { startMs: 3_723_456, endMs: 3_725_000, text: "two\n\nlines" },
    ];
    const srtOut = subs.formatSrt(cues);
    assert.equal(srtOut.split("\n")[1], "00:00:00,000 --> 00:00:01,500");
    const vttOut = subs.formatVtt(cues);
    assert.ok(vttOut.startsWith("WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nA &lt;b&gt;&amp;&lt;/b&gt; B"));
    assert.deepEqual(subs.parseSubtitles(vttOut).cues.map((cue) => cue.text), ["A <b>&</b> B", "two\nlines"]);
    assert.deepEqual(subs.parseSubtitles(srtOut).cues.map((cue) => [cue.startMs, cue.endMs]), [[0, 1500], [3_723_456, 3_725_000]]);
  });

  it("splits an import into batches under the API limits", () => {
    let n = 0;
    const newId = () => `00000000-0000-4000-8000-${String(n++).padStart(12, "0")}`;
    const cues = Array.from({ length: 1200 }, (_, i) => ({ startMs: i * 1000, endMs: i * 1000 + 900, text: "x".repeat(10) }));
    const batches = subs.importBatches(cues, newId);
    assert.deepEqual(batches.map((batch) => batch.length), [500, 500, 200]);
    const big = subs.importBatches(Array.from({ length: 100 }, (_, i) => ({ startMs: i, endMs: i + 1, text: "y".repeat(1000) })), newId);
    assert.ok(big.length >= 2);
    for (const batch of big) assert.ok(JSON.stringify(ops.subtitlesImport(batch).parameters).length < 64 * 1024);
  });
});

describe("video pro: rendering helpers and operations", () => {
  it("wraps text to a width and keeps explicit line breaks", () => {
    const measure = (value) => value.length * 10;
    assert.deepEqual(render.wrapLines("one two three four", 90, measure), ["one two", "three", "four"]);
    assert.deepEqual(render.wrapLines("a\nb c", 1000, measure), ["a", "b c"]);
    assert.equal(render.cssColor("#000000A6"), "rgba(0, 0, 0, 0.651)");
    assert.equal(render.cssColor("#FF8000"), "rgba(255, 128, 0, 1)");
    assert.deepEqual(render.layerRect({ scale: 1, x: 0, y: 0 }, { width: 100, height: 100 }, 1600, 900), { x: 350, y: 0, width: 900, height: 900 });
  });

  it("merges consecutive edits of the same target only", () => {
    const merged = ops.mergeVideoOperations(ops.clipEffects(A, { brightness: 5 }), ops.clipEffects(A, { contrast: 9 }));
    assert.deepEqual(merged.parameters, { clip_id: A, brightness: 5, contrast: 9 });
    assert.equal(ops.mergeVideoOperations(ops.trackSet(1, { muted: true }), ops.trackSet(2, { muted: false })), null);
    assert.equal(ops.mergeVideoOperations(ops.clipKeyframes(A, "x", []), ops.clipKeyframes(A, "y", [])), null);
    assert.ok(ops.mergeVideoOperations(ops.textUpdate(T1, { x: 0.1 }), ops.textUpdate(T1, { y: 0.2 })));
  });

  it("describes the new operations for the history", () => {
    assert.equal(ops.describeVideoOperation(ops.trackSet(9, { muted: true })), "Piste audio 2 : son coupé");
    assert.equal(ops.describeVideoOperation(ops.clipTransition(A, "in", "crossfade", 1500)), "Fondu enchaîné d'entrée (1.5 s)");
    assert.equal(ops.describeVideoOperation(ops.subtitlesImport([{ textId: A, startMs: 0, durationMs: 1, text: "a" }], true)), "1 sous-titre importé (en remplacement)");
    assert.equal(ops.describeVideoOperation(ops.clipKeyframes(A, "opacity", [])), "Images clés opacity effacées");
  });
});
