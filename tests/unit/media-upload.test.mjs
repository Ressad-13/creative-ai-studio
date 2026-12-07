// Unit tests for src/services/media/upload.ts and upload-queue.ts: the whole
// upload flow against an in-memory media API (support/fake-media-server.mjs)
// through the real API client and the fetch chunk transport. Delays are
// replaced by an instant sleep that records the requested durations.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { BASE, createFakeMediaServer } from "./support/fake-media-server.mjs";

const { createApiClient } = await import("../../src/services/api/client.ts");
const { createMediaApi } = await import("../../src/services/media/media-api.ts");
const { createFetchTransport } = await import("../../src/services/media/chunk-transport.ts");
const { MediaUpload } = await import("../../src/services/media/upload.ts");
const { UploadQueue } = await import("../../src/services/media/upload-queue.ts");

const bytesOf = (text) => new TextEncoder().encode(text);

function file(text = "0123456789", name = "photo.png", type = "image/png") {
  return new File([bytesOf(text)], name, { type });
}

function setup({ chunkSize = 4, jobStatuses, ...options } = {}) {
  const server = createFakeMediaServer({ chunkSize, jobStatuses });
  const client = createApiClient({ baseUrl: BASE, timeoutMs: 1000, fetch: server.fetch });
  const api = createMediaApi((path, opts) => client.request(path, { ...opts, accessToken: "access-1" }));
  const sleeps = [];
  const deps = {
    api,
    transport: createFetchTransport(server.fetch),
    sleep: async (ms, signal) => {
      sleeps.push(ms);
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      await Promise.resolve();
    },
    now: () => server.now(),
    ...options,
  };
  return { server, api, deps, sleeps };
}

function phases(upload) {
  const seen = [upload.getSnapshot().phase];
  upload.subscribe(() => {
    const phase = upload.getSnapshot().phase;
    if (seen.at(-1) !== phase) seen.push(phase);
  });
  return seen;
}

const stored = (server) => new TextDecoder().decode([...server.media.values()][0].bytes);

describe("MediaUpload: success", () => {
  it("hashes, declares, uploads every chunk with Content-Range, completes and waits for the thumbnail job", async () => {
    const { server, deps } = setup();
    const upload = new MediaUpload(file(), { ...deps, projectId: "11111111-2222-4333-8444-555555555555" });
    const seen = phases(upload);
    await upload.start();

    const snapshot = upload.getSnapshot();
    assert.equal(snapshot.phase, "done", JSON.stringify(snapshot.error));
    assert.equal(snapshot.media.status, "ready");
    assert.equal(snapshot.media.thumbnail_available, true);
    assert.equal(snapshot.job.status, "succeeded");
    assert.equal(snapshot.sentBytes, 10);
    assert.deepEqual(seen, ["queued", "hashing", "creating", "uploading", "completing", "processing", "done"]);

    const create = server.calls.find((call) => call.method === "POST" && call.path === "/api/v1/media");
    assert.deepEqual(create.body, {
      filename: "photo.png",
      content_type: "image/png",
      size_bytes: 10,
      checksum_sha256: createHash("sha256").update("0123456789").digest("hex"),
      project_id: "11111111-2222-4333-8444-555555555555",
    });
    assert.equal(create.headers.Authorization, "Bearer access-1");
    assert.deepEqual(
      server.puts().map((call) => call.contentRange),
      ["bytes 0-3/10", "bytes 4-7/10", "bytes 8-9/10"],
    );
    // The signed URL needs no bearer token, and must not receive one.
    assert.ok(server.puts().every((call) => !("Authorization" in call.headers)));
    assert.equal(stored(server), "0123456789");
  });

  it("declares the type from the extension when the browser gives none", async () => {
    const { server, deps } = setup({ chunkSize: 100 });
    const upload = new MediaUpload(file("x", "IMG_1.HEIC", ""), deps);
    await upload.start();
    assert.equal(server.calls[0].body.content_type, "image/heic");
  });
});

describe("MediaUpload: automatic resume", () => {
  it("resumes after a network error from the size the server reports (upload-status)", async () => {
    const { server, deps, sleeps } = setup();
    server.inject("PUT", "/content", { kind: "network" });
    const upload = new MediaUpload(file(), deps);
    const seen = phases(upload);
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.ok(seen.includes("retrying"));
    assert.deepEqual(sleeps.slice(0, 1), [1000]);
    assert.ok(server.calls.some((call) => call.path.endsWith("/upload-status")));
    assert.equal(stored(server), "0123456789");
  });

  it("does not resend the bytes the server kept from an interrupted chunk", async () => {
    const { server, deps } = setup();
    server.inject("PUT", "/content", { kind: "partial-then-network", keep: 3 });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.deepEqual(
      server.puts().map((call) => call.contentRange),
      ["bytes 0-3/10", "bytes 3-6/10", "bytes 7-9/10"],
    );
    assert.equal(stored(server), "0123456789");
  });

  it("resynchronizes on offset_mismatch instead of guessing", async () => {
    const { server, deps } = setup();
    server.inject("PUT", "/content", {
      kind: "response",
      response: () => new Response(JSON.stringify({ error: { code: "offset_mismatch", message: "x", received_bytes: 0 } }), { status: 409 }),
    });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.equal(stored(server), "0123456789");
  });

  it("gets a fresh signed URL from upload-status when the URL was refused as expired", async () => {
    const { server, deps } = setup();
    const upload = new MediaUpload(file(), deps);
    let expired = false;
    upload.subscribe(() => {
      if (!expired && upload.getSnapshot().sentBytes === 4) {
        expired = true;
        server.expireSignatures();
      }
    });
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    const signatures = new Set(server.puts().map((call) => new URLSearchParams(call.search).get("signature")));
    assert.ok(signatures.size >= 2, "a new signature was used after the refusal");
    assert.equal(stored(server), "0123456789");
  });

  it("renews the signed URL before it expires", async () => {
    const { server, deps } = setup();
    server.inject("POST", "/api/v1/media", { kind: "none", ttlMs: 60_000 });
    const upload = new MediaUpload(file(), deps);
    let advanced = false;
    upload.subscribe(() => {
      if (!advanced && upload.getSnapshot().sentBytes === 4) {
        advanced = true;
        server.advance(45_000); // 15 s left: within the 30 s renewal margin
      }
    });
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    const secondPut = server.calls.findIndex((call, index) => call.method === "PUT" && index > server.calls.findIndex((c) => c.method === "PUT"));
    assert.ok(server.calls.slice(0, secondPut).some((call) => call.path.endsWith("/upload-status")));
    const signatures = new Set(server.puts().map((call) => new URLSearchParams(call.search).get("signature")));
    assert.equal(signatures.size, 2);
  });

  it("does not loop on renewals when the local clock is ahead of the server", async () => {
    const { server, deps } = setup();
    deps.now = () => server.now() + 3600_000; // phone clock one hour ahead
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.equal(server.calls.filter((call) => call.path.endsWith("/upload-status")).length, 0);
  });

  it("backs off exponentially and stops as a retryable failure after maxRetries, then can be retried", async () => {
    const { server, deps, sleeps } = setup({ maxRetries: 3 });
    for (let i = 0; i < 4; i++) server.inject("PUT", "/content", { kind: "network" });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    const failed = upload.getSnapshot();
    assert.equal(failed.phase, "failed");
    assert.equal(failed.error.code, "network");
    assert.equal(failed.error.retryable, true);
    assert.deepEqual(sleeps, [1000, 2000, 4000]);
    assert.equal(upload.canResume, true);

    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.equal(stored(server), "0123456789");
  });

  it("waits for Retry-After on 429 and retries 5xx", async () => {
    const { server, deps, sleeps } = setup();
    server.inject("PUT", "/content", {
      kind: "response",
      response: () =>
        new Response(JSON.stringify({ error: { code: "too_many_requests", message: "x" } }), {
          status: 429,
          headers: { "Retry-After": "7" },
        }),
    });
    server.inject("PUT", "/content", { kind: "response", response: () => new Response("oops", { status: 502 }) });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.deepEqual(sleeps.slice(0, 2), [7000, 2000]);
  });
});

describe("MediaUpload: pause, resume, cancel", () => {
  it("pauses by aborting the chunk in flight and resumes from the server's size", async () => {
    const { server, deps } = setup();
    const upload = new MediaUpload(file(), deps);
    let paused = false;
    upload.subscribe(() => {
      if (!paused && upload.getSnapshot().sentBytes === 4) {
        paused = true;
        upload.pause();
      }
    });
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "paused");
    assert.equal(upload.canResume, true);
    const putsBefore = server.puts().length;
    assert.ok(stored(server).length < 10);

    upload.requeue();
    assert.equal(upload.getSnapshot().phase, "queued");
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.ok(server.puts().length > putsBefore);
    const lastStatus = server.calls.findLastIndex((call) => call.path.endsWith("/upload-status"));
    assert.ok(lastStatus > -1, "resume asked upload-status first");
    assert.equal(stored(server), "0123456789");
  });

  it("cancel aborts and deletes the media (and its partial file)", async () => {
    const { server, deps } = setup();
    const upload = new MediaUpload(file(), deps);
    let cancelled;
    upload.subscribe(() => {
      if (!cancelled && upload.getSnapshot().sentBytes === 4) cancelled = upload.cancel();
    });
    await upload.start();
    await cancelled;
    assert.equal(upload.getSnapshot().phase, "cancelled");
    assert.equal(server.media.size, 0);
    assert.ok(server.calls.some((call) => call.method === "DELETE"));
    assert.equal(upload.canResume, false);
  });
});

describe("MediaUpload: errors", () => {
  it("unsupported_media_type stops before any upload", async () => {
    const { server, deps } = setup();
    const upload = new MediaUpload(file("text", "notes.txt", "text/plain"), deps);
    await upload.start();
    const { phase, error } = upload.getSnapshot();
    assert.equal(phase, "failed");
    assert.equal(error.code, "unsupported_media_type");
    assert.equal(error.retryable, false);
    assert.equal(server.puts().length, 0);
  });

  it("file_too_large stops before any upload", async () => {
    const { deps } = setup();
    const upload = new MediaUpload(file("x".repeat(1001)), deps);
    await upload.start();
    assert.equal(upload.getSnapshot().error.code, "file_too_large");
  });

  it("checksum_mismatch is final (the server deleted the file)", async () => {
    const { deps } = setup({ hash: async () => "0".repeat(64) });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    const { phase, error } = upload.getSnapshot();
    assert.equal(phase, "failed");
    assert.equal(error.code, "checksum_mismatch");
    assert.equal(error.retryable, false);
    assert.equal(upload.canResume, false);
  });

  it("content_type_mismatch is final", async () => {
    const { server, deps } = setup();
    server.inject("POST", "/complete", {
      kind: "response",
      response: () => new Response(JSON.stringify({ error: { code: "content_type_mismatch", message: "x" } }), { status: 422 }),
    });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    assert.equal(upload.getSnapshot().error.code, "content_type_mismatch");
  });

  it("upload_incomplete on complete resumes the upload, then completes", async () => {
    const { server, deps } = setup();
    server.inject("POST", "/complete", {
      kind: "response",
      response: () => {
        // Simulates bytes lost on the server side: drop the last 2 bytes.
        const record = [...server.media.values()][0];
        record.bytes = record.bytes.subarray(0, 8);
        return new Response(JSON.stringify({ error: { code: "upload_incomplete", message: "x" } }), { status: 409 });
      },
    });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    assert.equal(upload.getSnapshot().phase, "done");
    assert.equal(server.puts().at(-1).contentRange, "bytes 8-9/10");
  });

  it("a lost answer to complete is recovered from the media status, then follows the media", async () => {
    const { server, deps } = setup();
    server.inject("POST", "/complete", { kind: "lost-answer" });
    const upload = new MediaUpload(file(), deps);
    // The thumbnail is made while the client follows the media.
    upload.subscribe(() => {
      if (upload.getSnapshot().phase === "processing") {
        const record = [...server.media.values()][0];
        record.status = "ready";
      }
    });
    await upload.start();
    const snapshot = upload.getSnapshot();
    assert.equal(snapshot.phase, "done", JSON.stringify(snapshot.error));
    assert.equal(snapshot.media.status, "ready");
    assert.equal(server.calls.filter((call) => call.path.endsWith("/complete")).length, 1);
  });

  it("a failed thumbnail job ends as failed with the job's error", async () => {
    const { deps } = setup({ jobStatuses: ["running", "failed"] });
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    const { phase, error, media } = upload.getSnapshot();
    assert.equal(phase, "failed");
    assert.equal(error.code, "file_missing");
    assert.equal(media.status, "failed");
  });

  it("stops waiting for processing after maxPollMs and reports it", async () => {
    const { server, deps } = setup({ jobStatuses: ["queued"], maxPollMs: 3000 });
    deps.sleep = async (ms) => server.advance(ms);
    const upload = new MediaUpload(file(), deps);
    await upload.start();
    const snapshot = upload.getSnapshot();
    assert.equal(snapshot.phase, "done");
    assert.equal(snapshot.processingTimedOut, true);
    assert.equal(snapshot.media.status, "processing");
  });
});

describe("UploadQueue", () => {
  it("uploads one file at a time, in order, and reports each finished upload once", async () => {
    const { server, deps } = setup({ chunkSize: 100 });
    const finished = [];
    let done;
    const allDone = new Promise((resolve) => (done = resolve));
    const queue = new UploadQueue({
      ...deps,
      onFinished: (item) => {
        finished.push(item.snapshot.filename);
        if (finished.length === 2) done();
      },
    });
    let maxActive = 0;
    queue.subscribe(() => {
      const active = queue.getSnapshot().filter((item) => ["hashing", "creating", "uploading", "completing"].includes(item.snapshot.phase));
      maxActive = Math.max(maxActive, active.length);
    });
    queue.add([file("aaaa", "a.png"), file("bbbb", "b.png")]);
    await allDone;
    assert.deepEqual(finished, ["a.png", "b.png"]);
    assert.equal(maxActive, 1);
    assert.equal(server.media.size, 2);
    queue.clearFinished();
    assert.equal(queue.getSnapshot().length, 0);
  });
});
