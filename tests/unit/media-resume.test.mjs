// Unit tests for resuming uploads after a page reload (MED-016,
// src/services/media/resume.ts and the `resumeFrom` entry of upload.ts), the
// project cover lookup of the dashboard (project-cover.ts) and the ?status=
// list parameter. The upload runs against the in-memory media API
// (support/fake-media-server.mjs) through the real API client.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { BASE, createFakeMediaServer } from "./support/fake-media-server.mjs";
import { createFakeFetch, jsonResponse } from "./support/fake-fetch.mjs";

const { createApiClient } = await import("../../src/services/api/client.ts");
const { createMediaApi, listQueryString } = await import("../../src/services/media/media-api.ts");
const { createFetchTransport } = await import("../../src/services/media/chunk-transport.ts");
const { MediaUpload } = await import("../../src/services/media/upload.ts");
const { UploadQueue } = await import("../../src/services/media/upload-queue.ts");
const { checkResumeFile, listPendingUploads, PENDING_PAGE_SIZE } = await import("../../src/services/media/resume.ts");
const { findProjectCover, isCoverCandidate } = await import("../../src/services/media/project-cover.ts");
const { resumeMismatchMessage } = await import("../../src/modules/media/resume-messages.ts");

const bytesOf = (text) => new TextEncoder().encode(text);
const sha256 = (text) => createHash("sha256").update(bytesOf(text)).digest("hex");
const file = (text = "0123456789", name = "photo.png", type = "image/png") => new File([bytesOf(text)], name, { type });

function setup({ chunkSize = 4 } = {}) {
  const server = createFakeMediaServer({ chunkSize });
  const client = createApiClient({ baseUrl: BASE, timeoutMs: 1000, fetch: server.fetch });
  const api = createMediaApi((path, opts) => client.request(path, { ...opts, accessToken: "access-1" }));
  const deps = {
    api,
    transport: createFetchTransport(server.fetch),
    sleep: async (_ms, signal) => {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      await Promise.resolve();
    },
    now: () => server.now(),
  };
  return { server, api, deps };
}

/** Uploads the first chunk of `text` in a "first page load", then stops it (page reloaded). */
async function partialUpload(deps, text) {
  const first = new MediaUpload(file(text), deps);
  let stopped = false;
  first.subscribe(() => {
    if (!stopped && first.getSnapshot().sentBytes >= 4 && first.getSnapshot().phase === "uploading") {
      stopped = true;
      first.stop();
    }
  });
  await first.start();
  return first.getSnapshot().media;
}

describe("MediaUpload: resume after a page reload", () => {
  it("continues from the server's received_bytes with a fresh signed URL, without hashing or declaring again", async () => {
    const { server, api, deps } = setup();
    const declared = await partialUpload(deps, "0123456789");
    assert.ok(declared, "the first page load declared the media");
    const record = server.media.get(declared.id);
    assert.equal(record.bytes.length, 4);
    assert.equal(record.status, "pending_upload");

    // New page load: the pending media comes from the list, the file is picked again.
    const pending = await api.get(declared.id);
    let hashed = 0;
    const callsBefore = server.calls.length;
    const upload = new MediaUpload(file("0123456789"), {
      ...deps,
      hash: async () => {
        hashed += 1;
        return "unused";
      },
      resumeFrom: { media: pending, checksum: sha256("0123456789") },
    });
    assert.equal(upload.getSnapshot().sentBytes, 4);
    assert.equal(upload.getSnapshot().media.id, declared.id);
    await upload.start();

    assert.equal(upload.getSnapshot().phase, "done");
    assert.equal(hashed, 0);
    assert.equal(new TextDecoder().decode(record.bytes), "0123456789");
    const calls = server.calls.slice(callsBefore);
    assert.equal(calls.filter((call) => call.method === "POST" && call.path === "/api/v1/media").length, 0);
    assert.equal(calls[0].path, `/api/v1/media/${declared.id}/upload-status`);
    assert.deepEqual(
      calls.filter((call) => call.method === "PUT").map((call) => call.contentRange),
      ["bytes 4-7/10", "bytes 8-9/10"],
    );
    // The first signed URL was not reused: upload-status gave a new one.
    const signatures = calls.filter((call) => call.method === "PUT").map((call) => new URLSearchParams(call.search).get("signature"));
    assert.ok(signatures.every((signature) => signature !== "sig1"));
  });

  it("a resumed upload whose media was completed meanwhile ends without uploading again", async () => {
    const { server, api, deps } = setup();
    const done = new MediaUpload(file("abcdefgh"), deps);
    await done.start();
    const stale = { ...(await api.get(done.getSnapshot().media.id)), status: "pending_upload", received_bytes: 4 };
    const putsBefore = server.puts().length;
    const upload = new MediaUpload(file("abcdefgh"), { ...deps, resumeFrom: { media: stale, checksum: sha256("abcdefgh") } });
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.equal(server.puts().length, putsBefore);
  });

  it("the queue runs a resumed upload and knows which media it holds", async () => {
    const { server, api, deps } = setup();
    const declared = await partialUpload(deps, "resume-me!");
    const pending = await api.get(declared.id);
    const queue = new UploadQueue(deps);
    assert.equal(queue.hasMedia(declared.id), false);
    const finished = new Promise((resolve) => queue.onFinish(resolve));
    const item = queue.addResumed(file("resume-me!"), { media: pending, checksum: sha256("resume-me!") });
    assert.equal(queue.hasMedia(declared.id), true);
    const result = await finished;
    assert.equal(result.id, item.id);
    assert.equal(result.snapshot.phase, "done");
    assert.equal(new TextDecoder().decode(server.media.get(declared.id).bytes), "resume-me!");
  });
});

describe("checkResumeFile", () => {
  const media = { filename: "photo.png", size_bytes: 10, checksum_sha256: sha256("0123456789") };

  it("accepts the same file and returns its checksum (real SHA-256)", async () => {
    const result = await checkResumeFile(file("0123456789"), media);
    assert.deepEqual(result, { ok: true, checksum: sha256("0123456789") });
  });

  it("refuses another name or size before reading the file", async () => {
    let hashed = 0;
    const hash = async () => {
      hashed += 1;
      return media.checksum_sha256;
    };
    assert.deepEqual(await checkResumeFile(file("0123456789", "other.png"), media, { hash }), {
      ok: false,
      reason: "name",
      expected: "photo.png",
      actual: "other.png",
    });
    assert.deepEqual(await checkResumeFile(file("01234567890"), media, { hash }), {
      ok: false,
      reason: "size",
      expected: 10,
      actual: 11,
    });
    assert.equal(hashed, 0);
  });

  it("refuses a file with the same name and size but another content", async () => {
    assert.deepEqual(await checkResumeFile(file("abcdefghij"), media), { ok: false, reason: "checksum" });
  });

  it("compares checksums without regard to case and reports hashing progress", async () => {
    const progress = [];
    const result = await checkResumeFile(file("0123456789"), { ...media, checksum_sha256: media.checksum_sha256.toUpperCase() }, {
      onProgress: (bytes) => progress.push(bytes),
    });
    assert.equal(result.ok, true);
    assert.ok(progress.length > 0);
  });

  it("explains every refusal clearly (no raw server text)", () => {
    assert.match(resumeMismatchMessage({ ok: false, reason: "name", expected: "a.png", actual: "b.png" }), /pas le même fichier.*« b\.png ».*« a\.png »/);
    assert.match(resumeMismatchMessage({ ok: false, reason: "size", expected: 10, actual: 11 }), /11 octets.*10 octets/);
    assert.match(resumeMismatchMessage({ ok: false, reason: "checksum" }), /Ce fichier a le même nom et la même taille mais un contenu d/);
  });
});

function media(index, overrides = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
    project_id: null,
    filename: `photo-${index}.png`,
    content_type: "image/png",
    size_bytes: 100,
    checksum_sha256: "a".repeat(64),
    status: "ready",
    received_bytes: 100,
    width: 1,
    height: 1,
    duration_ms: null,
    thumbnail_available: true,
    created_at: "2026-12-06T12:00:00Z",
    updated_at: "2026-12-06T12:00:00Z",
    version: 1,
    error: null,
    preview: { status: "available", reason: null },
    metadata_source: "server",
    ...overrides,
  };
}

function listApi(pages) {
  const fake = createFakeFetch();
  for (const page of pages) fake.on("GET", "/api/v1/media", jsonResponse(200, page));
  const client = createApiClient({ baseUrl: BASE, timeoutMs: 1000, fetch: fake.fetch });
  return { fake, api: createMediaApi((path, opts) => client.request(path, opts)) };
}

describe("listPendingUploads", () => {
  it("asks for ?status=pending_upload with the largest page", async () => {
    const pending = media(1, { status: "pending_upload", received_bytes: 40 });
    const { fake, api } = listApi([{ items: [pending], next_cursor: null }]);
    const result = await listPendingUploads(api, { projectId: "11111111-2222-4333-8444-555555555555" });
    assert.deepEqual(result, { items: [pending], complete: true });
    const query = new URL(fake.calls[0].url).searchParams;
    assert.equal(query.get("status"), "pending_upload");
    assert.equal(query.get("limit"), String(PENDING_PAGE_SIZE));
    assert.equal(query.get("project_id"), "11111111-2222-4333-8444-555555555555");
  });

  it("filters on status itself when the backend ignores the parameter, across pages", async () => {
    const { fake, api } = listApi([
      { items: [media(1), media(2, { status: "pending_upload" }), media(3, { status: "processing" })], next_cursor: "c1" },
      { items: [media(4, { status: "pending_upload" }), media(5, { status: "failed" })], next_cursor: null },
    ]);
    const result = await listPendingUploads(api);
    assert.deepEqual(result.items.map((item) => item.id), [media(2).id, media(4).id]);
    assert.equal(result.complete, true);
    assert.equal(new URL(fake.calls[1].url).searchParams.get("cursor"), "c1");
  });

  it("stops after maxPages and says the scan is incomplete", async () => {
    const { fake, api } = listApi([
      { items: [media(1)], next_cursor: "c1" },
      { items: [media(2, { status: "pending_upload" })], next_cursor: "c2" },
    ]);
    const result = await listPendingUploads(api, { maxPages: 2 });
    assert.equal(result.items.length, 1);
    assert.equal(result.complete, false);
    assert.equal(fake.calls.length, 2);
  });

  it("listQueryString adds status only when given", () => {
    assert.equal(listQueryString({ status: "ready", limit: 1 }), "?status=ready&limit=1");
    assert.equal(listQueryString({ limit: 5 }), "?limit=5");
  });
});

describe("project cover (dashboard)", () => {
  const PROJECT = "11111111-2222-4333-8444-555555555555";

  it("is the most recent ready image with a thumbnail, asked with project_id, status=ready and limit=1", async () => {
    const cover = media(1, { project_id: PROJECT });
    const { fake, api } = listApi([{ items: [cover], next_cursor: "more" }]);
    assert.deepEqual(await findProjectCover(api, PROJECT), cover);
    const query = new URL(fake.calls[0].url).searchParams;
    assert.equal(query.get("project_id"), PROJECT);
    assert.equal(query.get("status"), "ready");
    assert.equal(query.get("limit"), "1");
  });

  it("is null without media, for a pending, failed, thumbnail-less or non-image media", async () => {
    for (const items of [
      [],
      [media(1, { project_id: PROJECT, status: "pending_upload" })],
      [media(1, { project_id: PROJECT, status: "failed" })],
      [media(1, { project_id: PROJECT, thumbnail_available: false })],
      [media(1, { project_id: PROJECT, content_type: "video/mp4" })],
      [media(1, { project_id: "another" })],
    ]) {
      const { api } = listApi([{ items, next_cursor: null }]);
      assert.equal(await findProjectCover(api, PROJECT), null);
    }
    assert.equal(isCoverCandidate(media(1)), true);
  });
});
