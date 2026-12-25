// Unit tests of the Export Center: presets (validation, the user's presets,
// file names, sizes) and the render queue (order, progress, cancel, after-step).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const presets = await import("../../src/modules/export-center/model/presets.ts");
const { ExportQueue, CancelledError } = await import("../../src/modules/export-center/model/queue.ts");

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const blob = (text = "x") => new Blob([text]);

describe("export presets", () => {
  it("built-in presets are valid and grouped by kind", () => {
    for (const preset of presets.BUILT_IN_PRESETS) assert.equal(presets.checkSettings(preset.kind, preset.settings), null, preset.id);
    assert.ok(presets.presetsOf("video").every((preset) => preset.kind === "video"));
    assert.ok(presets.presetsOf("video").some((preset) => preset.settings.height > preset.settings.width), "a vertical preset");
  });

  it("checks settings like the encoders need", () => {
    assert.match(presets.checkSettings("image", { format: "image/gif", maxEdge: 0, quality: 0.9 }), /JPEG/);
    assert.match(presets.checkSettings("image", { format: "image/jpeg", maxEdge: 8, quality: 0.9 }), /plus grand côté/);
    assert.match(presets.checkSettings("video", { width: 1921, height: 1080, fps: 30, videoBitsPerSecond: 8e6 }), /La largeur et la hauteur doivent être des nombres pairs \(les/);
    assert.match(presets.checkSettings("video", { width: 1920, height: 1080, fps: 29, videoBitsPerSecond: 8e6 }), /images par seconde/);
    assert.match(presets.checkSettings("audio", { sampleRate: 22050, bitDepth: 16, channels: 2 }), /fréquence/);
    assert.equal(presets.checkSettings("audio", { sampleRate: 44100, bitDepth: 24, channels: 1 }), null);
  });

  it("the user's presets survive a round trip and invalid ones are dropped", () => {
    const mine = { id: "custom-a", kind: "image", name: " Print ", builtIn: false, settings: { format: "image/png", maxEdge: 4000, quality: 1 } };
    const json = presets.serializeCustomPresets([...presets.BUILT_IN_PRESETS, mine]);
    const parsed = presets.parseCustomPresets(json);
    assert.equal(parsed.length, 1);
    assert.deepEqual(parsed[0], { ...mine, name: "Print" });
    const broken = JSON.stringify([{ id: "custom-b", kind: "video", name: "Bad", settings: { width: 3, height: 3, fps: 30, videoBitsPerSecond: 1 } }, { id: "x", kind: "image", name: "No prefix", settings: mine.settings }]);
    assert.deepEqual(presets.parseCustomPresets(broken), []);
    assert.deepEqual(presets.parseCustomPresets("not json"), []);
  });

  it("names files safely and never enlarges images", () => {
    assert.equal(presets.outputFilename("Été à Lisbonne.HEIC", "Web, 2048 px JPEG", "jpg"), "ete-a-lisbonne-web-2048-px-jpeg.jpg");
    assert.deepEqual(presets.fitImage(4000, 3000, 2048), { width: 2048, height: 1536 });
    assert.deepEqual(presets.fitImage(800, 600, 2048), { width: 800, height: 600 });
    assert.deepEqual(presets.fitImage(800, 600, 0), { width: 800, height: 600 });
    assert.equal(presets.describeSettings(presets.BUILT_IN_PRESETS.find((p) => p.id === "audio-wav-mono")), "WAV 48 kHz, 16 bits, mono");
  });
});

describe("export queue", () => {
  it("runs jobs one at a time in order, with progress", async () => {
    const queue = new ExportQueue();
    const order = [];
    let release;
    const first = queue.add("A", "p", async ({ report }) => {
      order.push("A start");
      report(0.5, "Half");
      await new Promise((resolve) => (release = resolve));
      order.push("A end");
      return { blob: blob(), filename: "a.jpg" };
    });
    queue.add("B", "p", async () => {
      order.push("B start");
      return { blob: blob(), filename: "b.jpg" };
    });
    await tick();
    const running = queue.getSnapshot();
    assert.equal(running[0].status, "running");
    assert.equal(running[0].progress, 0.5);
    assert.equal(running[1].status, "queued");
    release();
    await tick();
    await tick();
    assert.deepEqual(order, ["A start", "A end", "B start"]);
    assert.deepEqual(queue.getSnapshot().map((job) => job.status), ["done", "done"]);
    assert.equal(queue.getSnapshot().find((job) => job.id === first).result.filename, "a.jpg");
    assert.equal(queue.busy, false);
  });

  it("cancels a queued job and a running one; a failure is reported", async () => {
    const queue = new ExportQueue();
    const running = queue.add("En cours", "p", ({ signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new CancelledError()))));
    const waiting = queue.add("En attente", "p", async () => ({ blob: blob(), filename: "w" }));
    const failing = queue.add("Failing", "p", async () => {
      throw new Error("Decoder said no.");
    });
    await tick();
    queue.cancel(waiting);
    queue.cancel(running);
    await tick();
    await tick();
    const byId = Object.fromEntries(queue.getSnapshot().map((job) => [job.id, job]));
    assert.equal(byId[running].status, "cancelled");
    assert.equal(byId[waiting].status, "cancelled");
    assert.equal(byId[failing].status, "failed");
    assert.equal(byId[failing].error, "Decoder said no.");
    queue.clearFinished();
    assert.equal(queue.getSnapshot().length, 0);
  });

  it("the after-step saves a result; its failure keeps the result", async () => {
    let calls = 0;
    const queue = new ExportQueue(async () => {
      calls += 1;
      if (calls === 2) throw new Error("offline");
      return "media-1";
    });
    const saved = queue.add("A", "p", async () => ({ blob: blob(), filename: "a" }));
    const kept = queue.add("B", "p", async () => ({ blob: blob(), filename: "b" }));
    for (let i = 0; i < 6; i++) await tick();
    const byId = Object.fromEntries(queue.getSnapshot().map((job) => [job.id, job]));
    assert.equal(byId[saved].result.savedMediaId, "media-1");
    assert.match(byId[saved].detail, /enregistré dans la bibliothèque/);
    assert.equal(byId[kept].status, "done");
    assert.match(byId[kept].detail, /pas enregistré dans la bibliothèque : offline/);
  });
});
