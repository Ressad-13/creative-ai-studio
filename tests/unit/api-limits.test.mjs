// Unit tests for the API limits in the web clients: 413 request_too_large
// and 429 with Retry-After on the project and media calls
// (src/services/api/rate-limit.ts, projects-api.ts, media-api.ts, both error
// mappers). Delays are replaced by a recording wait.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse } from "./support/fake-fetch.mjs";

const { ApiError, createApiClient } = await import("../../src/services/api/client.ts");
const { withRateLimitRetry, waitAdvice, isRequestTooLarge, isRateLimited, MAX_AUTOMATIC_WAIT_SECONDS } = await import(
  "../../src/services/api/rate-limit.ts"
);
const { createProjectsService } = await import("../../src/services/projects/projects-api.ts");
const { describeProjectError } = await import("../../src/services/projects/errors.ts");
const { createMediaApi } = await import("../../src/services/media/media-api.ts");
const { describeMediaError } = await import("../../src/services/media/errors.ts");

const BASE = "https://api.test.invalid";
const http = (status, code, options = {}) => new ApiError("http", "raw server text", { status, code, ...options });
const tooMany = (seconds) =>
  errorResponse(429, "too_many_requests", "raw server text", seconds === undefined ? {} : { "Retry-After": String(seconds) });

function recordingWait() {
  const waits = [];
  return { waits, wait: async (ms) => void waits.push(ms) };
}

describe("withRateLimitRetry", () => {
  it("waits for a short Retry-After and tries once more", async () => {
    const { waits, wait } = recordingWait();
    let calls = 0;
    const result = await withRateLimitRetry(
      async () => {
        calls += 1;
        if (calls === 1) throw http(429, "too_many_requests", { retryAfter: 3 });
        return "ok";
      },
      { wait },
    );
    assert.equal(result, "ok");
    assert.equal(calls, 2);
    assert.deepEqual(waits, [3000]);
  });

  it("gives the error to the caller for a long or missing Retry-After, a second 429 and any other error", async () => {
    const { waits, wait } = recordingWait();
    for (const error of [
      http(429, "too_many_requests", { retryAfter: MAX_AUTOMATIC_WAIT_SECONDS + 1 }),
      http(429, "too_many_requests"),
      http(413, "request_too_large"),
      http(500, undefined),
      new ApiError("network", "x"),
    ]) {
      let calls = 0;
      await assert.rejects(
        withRateLimitRetry(async () => {
          calls += 1;
          throw error;
        }, { wait }),
        (thrown) => thrown === error,
      );
      assert.equal(calls, 1);
    }
    assert.deepEqual(waits, []);

    let calls = 0;
    await assert.rejects(
      withRateLimitRetry(async () => {
        calls += 1;
        throw http(429, "too_many_requests", { retryAfter: 1 });
      }, { wait }),
      (thrown) => thrown.status === 429,
    );
    assert.equal(calls, 2);
  });

  it("does not wait when the caller already gave up", async () => {
    const controller = new AbortController();
    controller.abort();
    const { waits, wait } = recordingWait();
    await assert.rejects(
      withRateLimitRetry(async () => {
        throw http(429, "too_many_requests", { retryAfter: 1 });
      }, { wait, signal: controller.signal }),
    );
    assert.deepEqual(waits, []);
  });

  it("states the wait in seconds or minutes", () => {
    assert.equal(waitAdvice(http(429, "x", { retryAfter: 12 })), "Attends 12 s et réessaie.");
    assert.equal(waitAdvice(http(429, "x", { retryAfter: 600 })), "Attends environ 10 min et réessaie.");
    assert.equal(waitAdvice(http(429, "x")), "Attends un instant et réessaie.");
    assert.equal(isRequestTooLarge(http(413, "request_too_large")), true);
    assert.equal(isRequestTooLarge(http(413, "file_too_large")), false);
    assert.equal(isRateLimited(http(429, "x")), true);
  });
});

function projectsService(fake, wait) {
  const client = createApiClient({ baseUrl: BASE, timeoutMs: 1000, fetch: fake.fetch });
  const requester = { authorizedRequest: (path, options) => client.request(path, { ...options, accessToken: "access-1" }) };
  return createProjectsService(requester, { wait, newId: () => "id-1" });
}

const project = {
  id: "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10",
  name: "Holiday",
  kind: "photo",
  created_at: "2026-12-01T10:00:00Z",
  updated_at: "2026-12-02T10:00:00Z",
  version: 3,
  head_sequence: 0,
  deleted_at: null,
};

describe("projects client and API limits", () => {
  it("retries a list once after a short Retry-After", async () => {
    const fake = createFakeFetch();
    fake.on("GET", "/api/v1/projects", tooMany(2));
    fake.on("GET", "/api/v1/projects", jsonResponse(200, { items: [project], next_cursor: null }));
    const { waits, wait } = recordingWait();
    const page = await projectsService(fake, wait).listProjects({ limit: 6 });
    assert.equal(page.items.length, 1);
    assert.deepEqual(waits, [2000]);
    assert.equal(fake.calls.length, 2);
  });

  it("never resends a write on 429 or 413", async () => {
    const fake = createFakeFetch();
    fake.on("POST", "/api/v1/projects", tooMany(1));
    const { waits, wait } = recordingWait();
    const service = projectsService(fake, wait);
    await assert.rejects(service.createProject({ name: "A", kind: "photo" }), (error) => error.status === 429);
    fake.on("PATCH", `/api/v1/projects/${project.id}`, errorResponse(413, "request_too_large", "raw server text"));
    await assert.rejects(service.renameProject(project.id, "B", 3), (error) => error.status === 413);
    assert.deepEqual(waits, []);
    assert.equal(fake.calls.length, 2);
  });

  it("describes 413 and 429 clearly, never with the server's text", () => {
    const tooLarge = describeProjectError(http(413, "request_too_large"), "rename");
    assert.match(tooLarge.message, /Cette demande est trop grosse pour le serveur\. Utilise un no/);
    assert.equal(tooLarge.code, "request_too_large");
    assert.match(describeProjectError(http(413, "request_too_large"), "trash").message, /trop grosse.*Rien n'a été modifié/);
    const limited = describeProjectError(http(429, "too_many_requests", { retryAfter: 30 }), "list");
    assert.equal(limited.message, "Trop de demandes. Attends 30 s et réessaie.");
    assert.equal(limited.retryAfter, 30);
    for (const info of [tooLarge, limited]) assert.doesNotMatch(info.message, /raw server text/);
  });
});

describe("media client and API limits", () => {
  function mediaApi(fake, wait) {
    const client = createApiClient({ baseUrl: BASE, timeoutMs: 1000, fetch: fake.fetch });
    return createMediaApi((path, options) => client.request(path, options), { wait });
  }

  it("retries a list once after a short Retry-After, not a deletion", async () => {
    const fake = createFakeFetch();
    fake.on("GET", "/api/v1/media", tooMany(1));
    fake.on("GET", "/api/v1/media", jsonResponse(200, { items: [], next_cursor: null }));
    fake.on("DELETE", "/api/v1/media/m1", tooMany(1));
    const { waits, wait } = recordingWait();
    const api = mediaApi(fake, wait);
    assert.deepEqual(await api.list({ limit: 1 }), { items: [], next_cursor: null });
    await assert.rejects(api.remove("m1", 1), (error) => error.status === 429);
    assert.deepEqual(waits, [1000]);
    assert.equal(fake.calls.length, 3);
  });

  it("describes 413 request_too_large apart from file_too_large, and 429 with its delay", () => {
    const tooLarge = describeMediaError(http(413, "request_too_large"));
    assert.equal(tooLarge.code, "request_too_large");
    assert.equal(tooLarge.retryable, false);
    assert.match(tooLarge.message, /trop grosse/);
    // A 413 without a known code is the body limit too.
    assert.equal(describeMediaError(http(413, undefined)).code, "request_too_large");
    assert.match(describeMediaError(http(413, "file_too_large")).message, /Ce fichier dépasse la taille maximale d'envoi\./);
    const limited = describeMediaError(http(429, "too_many_requests", { retryAfter: 4 }));
    assert.equal(limited.message, "Trop de demandes. Attends 4 s et réessaie.");
    assert.equal(limited.retryable, true);
    for (const info of [tooLarge, limited]) assert.doesNotMatch(info.message, /raw server text/);
  });
});
