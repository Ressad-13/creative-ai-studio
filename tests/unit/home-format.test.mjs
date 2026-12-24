import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { homeKindLabels, projectOpenHref, relativeDate } from "../../src/modules/dashboard/home-format.ts";

describe("home screen formatting", () => {
  it("opens a project in its studio, a mixed one on its page", () => {
    assert.equal(projectOpenHref({ id: "a b", kind: "photo" }), "/photo-studio/a%20b");
    assert.equal(projectOpenHref({ id: "v", kind: "video" }), "/video-studio/v");
    assert.equal(projectOpenHref({ id: "s", kind: "audio" }), "/audio-studio/s");
    assert.equal(projectOpenHref({ id: "m", kind: "mixed" }), "/project-management/m");
  });

  it("labels kinds in French", () => {
    assert.deepEqual(Object.values(homeKindLabels), ["Photo", "Vidéo", "Audio", "Multimédia"]);
  });

  it("writes dates relative to now, then as a short date", () => {
    const now = new Date("2026-12-24T12:00:00Z");
    assert.equal(relativeDate("2026-12-24T11:59:40Z", now), "à l'instant");
    assert.equal(relativeDate("2026-12-24T11:30:00Z", now), "il y a 30 minutes");
    assert.equal(relativeDate("2026-12-24T10:00:00Z", now), "il y a 2 heures");
    assert.equal(relativeDate("2026-12-23T09:00:00Z", now), "hier");
    assert.equal(relativeDate("2026-12-20T12:00:00Z", now), "il y a 4 jours");
    assert.equal(relativeDate("2026-12-01T12:00:00Z", now), "1 déc.");
    assert.equal(relativeDate("2025-03-01T12:00:00Z", now), "1 mars 2025");
    assert.equal(relativeDate("not a date", now), "not a date");
  });
});
