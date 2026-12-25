// Unit tests for the media preview status: parsing the API field, the fallback
// for a backend without it, and the messages shown when there is no preview.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const { parseMedia, derivePreview } = await import("../../src/services/media/parsers.ts");
const { previewUnavailableMessage } = await import("../../src/modules/media/preview.ts");

function body(overrides = {}) {
  return {
    id: "m1",
    project_id: null,
    filename: "IMG_0001.HEIC",
    content_type: "image/heic",
    size_bytes: 10,
    checksum_sha256: "a".repeat(64),
    status: "ready",
    received_bytes: 10,
    width: null,
    height: null,
    duration_ms: null,
    thumbnail_available: false,
    created_at: "2026-12-07T10:00:00Z",
    updated_at: "2026-12-07T10:00:00Z",
    version: 2,
    error: null,
    ...overrides,
  };
}

describe("media preview", () => {
  it("parses the preview the server sends", () => {
    const media = parseMedia(body({ preview: { status: "unavailable", reason: "heic" } }));
    assert.deepEqual(media.preview, { status: "unavailable", reason: "heic" });
  });

  it("accepts the raw reason of a camera RAW photo", () => {
    const media = parseMedia(
      body({ content_type: "image/x-nikon-nef", preview: { status: "unavailable", reason: "raw" } }),
    );
    assert.deepEqual(media.preview, { status: "unavailable", reason: "raw" });
  });

  it("refuses unknown preview values", () => {
    assert.throws(() => parseMedia(body({ preview: { status: "maybe", reason: null } })), /preview\.status/);
    assert.throws(() => parseMedia(body({ preview: { status: "unavailable", reason: "gif" } })), /preview\.reason/);
  });

  it("derives the preview like the server when the field is missing", () => {
    assert.deepEqual(parseMedia(body()).preview, { status: "unavailable", reason: "heic" });
    const cases = [
      [["image/jpeg", "ready", true], { status: "available", reason: null }],
      [["image/png", "processing", false], { status: "pending", reason: null }],
      [["image/jpeg", "failed", false], { status: "failed", reason: "processing_failed" }],
      [["image/tiff", "ready", false], { status: "unavailable", reason: "not_generated" }],
      [["image/heif", "processing", false], { status: "unavailable", reason: "heic" }],
      [["image/x-adobe-dng", "ready", false], { status: "unavailable", reason: "raw" }],
      [["image/x-fuji-raf", "processing", false], { status: "unavailable", reason: "raw" }],
      [["video/mp4", "ready", false], { status: "unavailable", reason: "video" }],
      [["audio/aac", "ready", false], { status: "unavailable", reason: "audio" }],
      [["application/pdf", "ready", false], { status: "unavailable", reason: "unsupported_format" }],
    ];
    for (const [args, expected] of cases) assert.deepEqual(derivePreview(...args), expected, args.join(" "));
  });

  it("explains a missing preview and says the original is kept", () => {
    const message = (status, reason) => previewUnavailableMessage({ preview: { status, reason } });
    assert.match(message("unavailable", "heic"), /Pas d'aperçu pour les photos HEIC\. L'original est conservé\./);
    assert.equal(message("unavailable", "raw"), "Pas d'aperçu pour les photos RAW. L'original est conservé.");
    assert.match(message("unavailable", "video"), /Pas d'aperçu pour les vidéos\. L'original est conservé\./);
    assert.match(message("unavailable", "audio"), /Pas d'aperçu pour les sons\. L'original est conservé\./);
    assert.match(message("unavailable", "unsupported_format"), /Pas d'aperçu pour ce format\. L'original est conservé\./);
    assert.equal(message("available", null), null);
    assert.equal(message("pending", null), null);
    assert.equal(message("failed", "processing_failed"), null);
  });
});
