// Unit tests of the AI Model Manager: the catalogue (licences, sizes, device
// verdicts) and subtitles made from speech-recognition chunks.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const catalog = await import("../../src/modules/model-manager/model/catalog.ts");
const subtitles = await import("../../src/modules/model-manager/model/subtitles.ts");

describe("model catalogue", () => {
  it("lists only openly licensed models, with their repository and size", () => {
    assert.deepEqual(catalog.MODEL_CATALOG.map((model) => model.id), ["background", "subtitles", "upscale"]);
    for (const model of catalog.MODEL_CATALOG) {
      assert.match(model.license.name, /^(Apache-2\.0|MIT)/);
      assert.ok(model.license.url.startsWith(`${catalog.HF_HOST}/${model.repo}`));
      assert.ok(model.downloadBytes > 1_000_000 && model.downloadBytes < 100_000_000);
      assert.equal(catalog.cachePrefix(model), `https://huggingface.co/${model.repo}/`);
    }
  });

  it("formats sizes and fits images", () => {
    assert.equal(catalog.formatBytes(6_633_000), "6.3 MB");
    assert.equal(catalog.formatBytes(2048), "2 KB");
    assert.deepEqual(catalog.fitWithin(1536, 1024, 768), { width: 768, height: 512, scaled: true });
    assert.deepEqual(catalog.fitWithin(500, 300, 768), { width: 500, height: 300, scaled: false });
  });

  it("says plainly whether models can run on the device", () => {
    const base = { webgpu: false, wasmSimd: true, cores: 6, memoryGb: 8, storageFree: 5e9 };
    assert.equal(catalog.capabilityVerdict(base).ok, true);
    assert.match(catalog.capabilityVerdict(base).message, /Les modèles tournent sur le processeur \(WebAssembly\) ; c'est/);
    assert.match(catalog.capabilityVerdict({ ...base, webgpu: true }).message, /WebGPU est disponible/);
    assert.equal(catalog.capabilityVerdict({ ...base, wasmSimd: false }).ok, false);
    assert.match(catalog.capabilityVerdict({ ...base, memoryGb: 2, storageFree: 1e8 }).message, /peu de mémoire.*peu de stockage/);
  });
});

describe("subtitles from speech", () => {
  it("builds clean cues: trimmed, missing ends filled, overlaps removed, empty dropped", () => {
    const cues = subtitles.cuesFromChunks(
      [
        { text: "  Hello   world ", timestamp: [0.5, 2] },
        { text: "", timestamp: [2, 3] },
        { text: "Overlap", timestamp: [1.8, 3.2] },
        { text: "Last words", timestamp: [4, null] },
      ],
      6000,
    );
    assert.deepEqual(cues, [
      { startMs: 500, endMs: 2000, text: "Hello world" },
      { startMs: 2000, endMs: 3200, text: "Overlap" },
      { startMs: 4000, endMs: 6000, text: "Last words" },
    ]);
  });

  it("splits cues that stay too long on screen", () => {
    const cues = subtitles.cuesFromChunks([{ text: "one two three four five six", timestamp: [0, 20] }], 20_000);
    assert.equal(cues.length, 3);
    assert.ok(cues.every((cue) => cue.endMs - cue.startMs <= subtitles.MAX_CUE_MS));
    assert.equal(cues.map((cue) => cue.text).join(" "), "one two three four five six");
  });

  it("writes SRT and WebVTT", () => {
    const cues = [
      { startMs: 500, endMs: 2000, text: "Hello" },
      { startMs: 3_723_004, endMs: 3_724_000, text: "Later" },
    ];
    assert.equal(subtitles.toSrt(cues), "1\n00:00:00,500 --> 00:00:02,000\nHello\n\n2\n01:02:03,004 --> 01:02:04,000\nLater\n");
    assert.equal(subtitles.toWebVtt(cues), "WEBVTT\n\n00:00:00.500 --> 00:00:02.000\nHello\n\n01:02:03.004 --> 01:02:04.000\nLater\n");
  });
});
