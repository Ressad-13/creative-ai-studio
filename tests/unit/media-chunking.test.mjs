// Unit tests for src/services/media/chunking.ts and content-types.ts.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const { nextChunk, planChunks, contentRange, percent } = await import("../../src/services/media/chunking.ts");
const { contentTypeFor, isAllowedType, ACCEPT_ATTRIBUTE, mediaKind } = await import(
  "../../src/services/media/content-types.ts"
);

describe("chunk planning", () => {
  it("splits a file into chunk_size parts, the last one shorter", () => {
    assert.deepEqual(planChunks(10, 4), [
      { start: 0, end: 4 },
      { start: 4, end: 8 },
      { start: 8, end: 10 },
    ]);
    assert.deepEqual(planChunks(8, 4), [
      { start: 0, end: 4 },
      { start: 4, end: 8 },
    ]);
    assert.deepEqual(planChunks(3, 8 * 1024 * 1024), [{ start: 0, end: 3 }]);
  });

  it("resumes from the received size, even in the middle of a chunk", () => {
    assert.deepEqual(nextChunk(6, 10, 4), { start: 6, end: 10 });
    assert.deepEqual(planChunks(10, 4, 5), [
      { start: 5, end: 9 },
      { start: 9, end: 10 },
    ]);
    assert.equal(nextChunk(10, 10, 4), null);
  });

  it("refuses impossible inputs", () => {
    assert.throws(() => nextChunk(0, 0, 4), RangeError);
    assert.throws(() => nextChunk(11, 10, 4), RangeError);
    assert.throws(() => nextChunk(-1, 10, 4), RangeError);
    assert.throws(() => nextChunk(0, 10, 0), RangeError);
    assert.throws(() => nextChunk(0.5, 10, 4), RangeError);
  });
});

describe("Content-Range", () => {
  it("uses an inclusive end and the total size", () => {
    assert.equal(contentRange({ start: 0, end: 4 }, 10), "bytes 0-3/10");
    assert.equal(contentRange({ start: 8, end: 10 }, 10), "bytes 8-9/10");
    assert.equal(contentRange({ start: 0, end: 1 }, 1), "bytes 0-0/1");
    assert.equal(contentRange({ start: 8388608, end: 16777216 }, 20000000), "bytes 8388608-16777215/20000000");
  });

  it("refuses empty or out-of-file ranges", () => {
    assert.throws(() => contentRange({ start: 4, end: 4 }, 10), RangeError);
    assert.throws(() => contentRange({ start: 8, end: 11 }, 10), RangeError);
  });

  it("computes floored percentages", () => {
    assert.equal(percent(0, 10), 0);
    assert.equal(percent(999, 1000), 99);
    assert.equal(percent(1000, 1000), 100);
    assert.equal(percent(5, 0), 0);
  });
});

describe("content types", () => {
  it("keeps an allowlisted File.type and falls back to the extension when the browser gives none", () => {
    assert.equal(contentTypeFor({ name: "a.png", type: "image/png" }), "image/png");
    assert.equal(contentTypeFor({ name: "IMG_0001.HEIC", type: "" }), "image/heic");
    assert.equal(contentTypeFor({ name: "song.flac", type: "" }), "audio/flac");
    assert.equal(contentTypeFor({ name: "clip.mov", type: "video/quicktime" }), "video/quicktime");
    assert.equal(contentTypeFor({ name: "notes.txt", type: "text/plain" }), "text/plain");
    assert.equal(contentTypeFor({ name: "blob", type: "" }), "application/octet-stream");
    assert.equal(isAllowedType("text/plain"), false);
    assert.equal(isAllowedType("image/webp"), true);
  });

  it("accepts the allowlisted types and extensions in the file picker", () => {
    for (const value of ["image/png", "image/heic", "video/mp4", "audio/flac", ".heic", ".mov"]) {
      assert.ok(ACCEPT_ATTRIBUTE.split(",").includes(value), value);
    }
    assert.equal(mediaKind("video/webm"), "video");
    assert.equal(mediaKind("application/pdf"), "other");
  });
});
