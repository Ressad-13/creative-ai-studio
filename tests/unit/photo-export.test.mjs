// Unit tests for the photo export model (src/modules/photo-studio/model/export.ts).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const exp = await import("../../src/modules/photo-studio/model/export.ts");

describe("photo export", () => {
  it("keeps the full resolution when the browser can hold it", () => {
    assert.deepEqual(exp.exportSize(4032, 3024), { width: 4032, height: 3024, maxEdge: 4032, reduced: false });
    assert.deepEqual(exp.exportSize(319.6, 240.2), { width: 320, height: 240, maxEdge: 320, reduced: false });
  });

  it("scales down above the canvas pixel limit (Safari on iPhone) and keeps the ratio", () => {
    const size = exp.exportSize(8000, 6000);
    assert.equal(size.reduced, true);
    assert.ok(size.width * size.height <= exp.MAX_EXPORT_PIXELS);
    assert.ok(Math.abs(size.width / size.height - 4 / 3) < 0.01);
    const tall = exp.exportSize(400, 40000);
    assert.equal(tall.reduced, true);
    assert.ok(tall.height <= exp.MAX_EXPORT_EDGE);
  });

  it("clamps the JPEG quality and names the file safely", () => {
    assert.equal(exp.clampQuality(0.2), 0.5);
    assert.equal(exp.clampQuality(1.4), 1);
    assert.equal(exp.clampQuality(0.876), 0.88);
    assert.equal(exp.clampQuality(Number.NaN), exp.DEFAULT_EXPORT.quality);
    assert.equal(exp.exportFilename("Lisbon at night", "image/jpeg"), "lisbon-at-night-edited.jpg");
    assert.equal(exp.exportFilename("Été à Sète !", "image/png"), "ete-a-sete-edited.png");
    assert.equal(exp.exportFilename("***", "image/png"), "photo-edited.png");
  });
});
