// Unit tests for the media services around the upload engine: error mapping
// (errors.ts), job polling (job-polling.ts), response parsers, the fetch chunk
// transport, the API paths and the thumbnail helper (fetch is mocked).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { BASE, createFakeMediaServer } from "./support/fake-media-server.mjs";

const { ApiError, createApiClient } = await import("../../src/services/api/client.ts");
const { describeMediaError, describeJobError, isTransientError } = await import("../../src/services/media/errors.ts");
const { pollJob } = await import("../../src/services/media/job-polling.ts");
const { parseMedia, parseJob, parseUploadStatus, parseMediaList } = await import("../../src/services/media/parsers.ts");
const { createFetchTransport } = await import("../../src/services/media/chunk-transport.ts");
const { createMediaApi, listQueryString } = await import("../../src/services/media/media-api.ts");
const { fetchThumbnailUrl } = await import("../../src/services/media/media-files.ts");
const { MediaUpload } = await import("../../src/services/media/upload.ts");
const { UploadQueue } = await import("../../src/services/media/upload-queue.ts");

const http = (status, code) => new ApiError("http", "server text", { status, code });

function mediaBody(overrides = {}) {
  return {
    id: "m1",
    project_id: null,
    filename: "a.png",
    content_type: "image/png",
    size_bytes: 10,
    checksum_sha256: "a".repeat(64),
    status: "ready",
    received_bytes: 10,
    width: 4,
    height: 3,
    duration_ms: null,
    thumbnail_available: true,
    created_at: "2026-12-06T12:00:00Z",
    updated_at: "2026-12-06T12:00:00Z",
    version: 2,
    ...overrides,
  };
}

function jobBody(status, overrides = {}) {
  return {
    id: "j1",
    type: "media.thumbnail",
    status,
    progress: 0,
    attempts: 1,
    max_attempts: 3,
    result: null,
    error: null,
    created_at: "2026-12-06T12:00:00Z",
    updated_at: "2026-12-06T12:00:00Z",
    ...overrides,
  };
}

describe("describeMediaError", () => {
  it("maps every media error code to a message and a retry decision", () => {
    const cases = {
      unsupported_media_type: [415, false],
      file_too_large: [413, false],
      offset_mismatch: [409, true],
      checksum_mismatch: [422, false],
      content_type_mismatch: [422, false],
      upload_incomplete: [409, true],
      invalid_signature: [403, true],
      media_not_ready: [409, true],
      thumbnail_not_ready: [404, true],
      upload_closed: [409, false],
      invalid_content_range: [400, false],
      version_conflict: [409, false],
      not_found: [404, false],
    };
    for (const [code, [status, retryable]] of Object.entries(cases)) {
      const info = describeMediaError(http(status, code));
      assert.equal(info.code, code);
      assert.equal(info.retryable, retryable, code);
      assert.ok(info.message.length > 10, code);
      assert.notEqual(info.message, "server text");
    }
  });

  it("explains network, timeout, 401, 429 and 5xx without showing server text", () => {
    assert.equal(describeMediaError(new ApiError("network", "x")).code, "network");
    assert.equal(describeMediaError(new ApiError("timeout", "x")).retryable, true);
    assert.equal(describeMediaError(http(401, "unauthorized")).message, "Ta session est terminée. Reconnecte-toi.");
    assert.match(describeMediaError(new ApiError("http", "x", { status: 429, retryAfter: 12 })).message, /12 s/);
    const server = describeMediaError(http(500, "internal_error"));
    assert.equal(server.code, "server_error");
    assert.ok(!server.message.includes("server text"));
    assert.equal(describeMediaError(new Error("boom")).code, "unexpected");
  });

  it("maps job errors and classifies transient errors", () => {
    assert.equal(describeJobError({ code: "file_missing", message: "x" }).code, "file_missing");
    assert.equal(describeJobError(null).code, "job_failed");
    assert.equal(describeJobError({ code: "decoder_error", message: "x" }).code, "decoder_error");
    assert.equal(isTransientError(new ApiError("network", "x")), true);
    assert.equal(isTransientError(http(503)), true);
    assert.equal(isTransientError(http(429)), true);
    assert.equal(isTransientError(http(409, "offset_mismatch")), false);
    assert.equal(isTransientError(new Error("x")), false);
  });
});

describe("pollJob", () => {
  it("polls until the job reaches a final status, with growing intervals", async () => {
    const statuses = ["queued", "running", "running", "succeeded"];
    const sleeps = [];
    const updates = [];
    const result = await pollJob(async () => jobBody(statuses.shift()), "j1", {
      intervalsMs: [10, 20, 40],
      sleep: async (ms) => sleeps.push(ms),
      onUpdate: (job) => updates.push(job.status),
    });
    assert.equal(result.job.status, "succeeded");
    assert.equal(result.timedOut, false);
    assert.deepEqual(sleeps, [10, 20, 40]);
    assert.deepEqual(updates, ["queued", "running", "running", "succeeded"]);
  });

  it("treats failed and cancelled as final", async () => {
    for (const status of ["failed", "cancelled"]) {
      const result = await pollJob(async () => jobBody(status), "j1", { sleep: async () => {} });
      assert.equal(result.job.status, status);
    }
  });

  it("tolerates transient failures, but not too many in a row", async () => {
    const answers = [new ApiError("network", "x"), http(502), jobBody("succeeded")];
    const result = await pollJob(
      async () => {
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return next;
      },
      "j1",
      { sleep: async () => {} },
    );
    assert.equal(result.job.status, "succeeded");

    await assert.rejects(
      pollJob(async () => Promise.reject(new ApiError("network", "x")), "j1", { sleep: async () => {}, maxConsecutiveFailures: 2 }),
      (error) => error.kind === "network",
    );
    await assert.rejects(pollJob(async () => Promise.reject(http(404, "not_found")), "j1", { sleep: async () => {} }));
  });

  it("gives up after maxDurationMs without failing", async () => {
    let clock = 0;
    const result = await pollJob(async () => jobBody("running"), "j1", {
      intervalsMs: [1000],
      maxDurationMs: 3000,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });
    assert.equal(result.timedOut, true);
    assert.equal(result.job.status, "running");
  });

  it("stops when aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(pollJob(async () => jobBody("running"), "j1", { signal: controller.signal }));
  });
});

describe("parsers", () => {
  it("accept the contract shapes and refuse others", () => {
    assert.equal(parseMedia(mediaBody()).id, "m1");
    assert.throws(() => parseMedia(mediaBody({ status: "weird" })));
    assert.throws(() => parseMedia(mediaBody({ size_bytes: "10" })));
    assert.equal(parseJob(jobBody("failed", { error: { code: "c", message: "m" } })).error.code, "c");
    assert.throws(() => parseJob(jobBody("unknown")));
    assert.equal(parseUploadStatus({ received_bytes: 1, size_bytes: 2, upload: null }).upload, null);
    assert.throws(() =>
      parseUploadStatus({ received_bytes: 1, size_bytes: 2, upload: { url: "u", method: "PUT", expires_at: "x", chunk_size: 0 } }),
    );
    assert.equal(parseMediaList({ items: [mediaBody()], next_cursor: "abc" }).next_cursor, "abc");
  });
});

describe("media API and transport", () => {
  it("builds list queries with the project filter and cursor", () => {
    assert.equal(listQueryString(), "");
    assert.equal(listQueryString({ projectId: "p1", limit: 24, cursor: "c+/=" }), "?project_id=p1&limit=24&cursor=c%2B%2F%3D");
  });

  it("deletes with If-Match when a version is given", async () => {
    const calls = [];
    const client = createApiClient({
      baseUrl: BASE,
      timeoutMs: 1000,
      fetch: async (url, init) => {
        calls.push({ url: String(url), init });
        return new Response(null, { status: 204 });
      },
    });
    const api = createMediaApi((path, options) => client.request(path, options));
    await api.remove("m1", 3);
    assert.equal(calls[0].init.method, "DELETE");
    assert.equal(calls[0].init.headers["If-Match"], "3");
  });

  it("the fetch transport sends Content-Range and maps errors to ApiError with the backend code", async () => {
    const seen = [];
    const transport = createFetchTransport(async (url, init) => {
      seen.push(init);
      if (seen.length === 1) return new Response(JSON.stringify({ received_bytes: 4 }), { status: 200 });
      if (seen.length === 2)
        return new Response(JSON.stringify({ error: { code: "invalid_signature", message: "x" } }), { status: 403 });
      throw new TypeError("Failed to fetch");
    });
    const controller = new AbortController();
    const body = new Blob(["abcd"]);
    assert.deepEqual(await transport({ url: `${BASE}/u`, body, contentRange: "bytes 0-3/10", signal: controller.signal }), {
      received_bytes: 4,
    });
    assert.equal(seen[0].method, "PUT");
    assert.equal(seen[0].headers["Content-Range"], "bytes 0-3/10");
    assert.equal(seen[0].headers.Authorization, undefined);
    await assert.rejects(
      transport({ url: `${BASE}/u`, body, contentRange: "bytes 4-7/10", signal: controller.signal }),
      (error) => error.kind === "http" && error.status === 403 && error.code === "invalid_signature",
    );
    await assert.rejects(
      transport({ url: `${BASE}/u`, body, contentRange: "bytes 4-7/10", signal: controller.signal }),
      (error) => error.kind === "network",
    );
  });

  it("the fetch transport times out a chunk that never ends", async () => {
    const transport = createFetchTransport(
      (url, init) =>
        new Promise((resolve, reject) => init.signal.addEventListener("abort", () => reject(new DOMException("a", "AbortError")))),
      20,
    );
    await assert.rejects(
      transport({ url: `${BASE}/u`, body: new Blob(["a"]), contentRange: "bytes 0-0/1", signal: new AbortController().signal }),
      (error) => error.kind === "timeout",
    );
  });

  it("loads a thumbnail through its signed link as a blob URL", async () => {
    const fetched = [];
    const api = { thumbnailLink: async () => ({ url: `${BASE}/thumb?signature=s`, expires_at: "x" }) };
    const url = await fetchThumbnailUrl(api, "m1", {
      fetchImpl: async (input) => {
        fetched.push(String(input));
        return new Response(new Blob([new Uint8Array([0xff, 0xd8])], { type: "image/jpeg" }));
      },
    });
    assert.match(url, /^blob:/);
    assert.deepEqual(fetched, [`${BASE}/thumb?signature=s`]);
    URL.revokeObjectURL(url);
    await assert.rejects(
      fetchThumbnailUrl(api, "m1", { fetchImpl: async () => new Response(null, { status: 404 }) }),
      (error) => error.code === "thumbnail_not_ready",
    );
  });
});

describe("UploadQueue: pause and resume", () => {
  it("a paused upload resumed through the queue completes", async () => {
    const server = createFakeMediaServer({ chunkSize: 4 });
    const client = createApiClient({ baseUrl: BASE, timeoutMs: 1000, fetch: server.fetch });
    const api = createMediaApi((path, options) => client.request(path, { ...options, accessToken: "t" }));
    let finish;
    const finished = new Promise((resolve) => (finish = resolve));
    const queue = new UploadQueue({
      api,
      transport: createFetchTransport(server.fetch),
      sleep: async () => {},
      onFinished: (item) => finish(item),
    });
    const [item] = queue.add([new File(["0123456789"], "a.png", { type: "image/png" })]);
    let paused = false;
    item.upload.subscribe(() => {
      if (!paused && item.upload.getSnapshot().sentBytes === 4) {
        paused = true;
        queue.pause(item.id);
        queue.resume(item.id); // resumed at once, while the aborted run unwinds
      }
    });
    const result = await finished;
    assert.equal(result.snapshot.phase, "done");
    assert.ok(paused);
    assert.ok(item.upload instanceof MediaUpload);
  });
});
