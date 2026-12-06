// Unit tests for src/services/api/client.ts: error parsing, timeout,
// Retry-After, network errors and request construction (fetch is mocked).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse } from "./support/fake-fetch.mjs";

const { ApiError, createApiClient, parseErrorBody, parseRetryAfter } = await import("../../src/services/api/client.ts");

const baseUrl = "https://api.test.invalid";

function client(fake, timeoutMs = 1000) {
  return createApiClient({ baseUrl, timeoutMs, fetch: fake.fetch });
}

describe("parseRetryAfter", () => {
  it("reads delta-seconds", () => {
    assert.equal(parseRetryAfter("120"), 120);
    assert.equal(parseRetryAfter(" 0 "), 0);
  });

  it("reads an HTTP date relative to now, never negative", () => {
    const now = Date.parse("2026-12-06T10:00:00Z");
    assert.equal(parseRetryAfter("Sun, 06 Dec 2026 10:01:30 GMT", now), 90);
    assert.equal(parseRetryAfter("Sun, 06 Dec 2026 09:00:00 GMT", now), 0);
  });

  it("ignores missing or invalid values", () => {
    for (const value of [null, undefined, "", "soon", "-5", "1.5"]) assert.equal(parseRetryAfter(value), undefined);
  });
});

describe("parseErrorBody", () => {
  it("reads code, message and well-formed details", () => {
    const parsed = parseErrorBody({
      error: {
        code: "validation_error",
        message: "Invalid request.",
        details: [{ location: ["body", "email"], message: "Not an email." }, { nope: true }],
      },
    });
    assert.deepEqual(parsed, {
      code: "validation_error",
      message: "Invalid request.",
      details: [{ location: ["body", "email"], message: "Not an email." }],
    });
  });

  it("tolerates any other shape", () => {
    for (const body of [undefined, null, "oops", { detail: "x" }, { error: "x" }]) {
      assert.deepEqual(parseErrorBody(body), { details: [] });
    }
  });
});

describe("createApiClient", () => {
  it("sends JSON with the bearer token in the header only", async () => {
    const fake = createFakeFetch();
    fake.on("PATCH", "/api/v1/accounts/me", jsonResponse(200, { ok: true }));
    const result = await client(fake).request("/api/v1/accounts/me", {
      method: "PATCH",
      body: { display_name: "Ada" },
      headers: { "If-Match": "3" },
      accessToken: "secret-token",
      parse: (body) => body,
    });
    assert.deepEqual(result.data, { ok: true });
    assert.equal(result.status, 200);
    const [call] = fake.calls;
    assert.equal(call.url, `${baseUrl}/api/v1/accounts/me`);
    assert.ok(!call.url.includes("secret-token"));
    assert.equal(call.headers.Authorization, "Bearer secret-token");
    assert.equal(call.headers["Content-Type"], "application/json");
    assert.equal(call.headers["If-Match"], "3");
    assert.deepEqual(call.body, { display_name: "Ada" });
  });

  it("ignores the body of 202/204 responses when no parser is given", async () => {
    const fake = createFakeFetch();
    fake.on("DELETE", "/api/v1/auth/sessions/current", new Response(null, { status: 204 }));
    const result = await client(fake).request("/api/v1/auth/sessions/current", { method: "DELETE" });
    assert.equal(result.status, 204);
    assert.equal(result.data, undefined);
    assert.equal(fake.calls[0].headers["Content-Type"], undefined);
  });

  it("turns an error body into an ApiError with status, code, message, details and retryAfter", async () => {
    const fake = createFakeFetch();
    fake.on(
      "POST",
      "/api/v1/auth/sessions",
      errorResponse(429, "too_many_attempts", "Too many attempts.", { "Retry-After": "42" }, [
        { location: ["body", "email"], message: "x" },
      ]),
    );
    await assert.rejects(client(fake).request("/api/v1/auth/sessions", { method: "POST", body: {} }), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.kind, "http");
      assert.equal(error.status, 429);
      assert.equal(error.code, "too_many_attempts");
      assert.equal(error.message, "Too many attempts.");
      assert.equal(error.retryAfter, 42);
      assert.deepEqual(error.details, [{ location: ["body", "email"], message: "x" }]);
      return true;
    });
  });

  it("classifies a non-JSON error page by its status", async () => {
    const fake = createFakeFetch();
    fake.on("GET", "/health", new Response("<html>Bad gateway</html>", { status: 502 }));
    await assert.rejects(client(fake).request("/health", { parse: (b) => b }), (error) => {
      assert.equal(error.kind, "http");
      assert.equal(error.status, 502);
      assert.equal(error.code, undefined);
      assert.equal(error.retryAfter, undefined);
      return true;
    });
  });

  it("distinguishes network errors from API errors", async () => {
    const fake = createFakeFetch();
    fake.on("GET", "/health", () => {
      throw new TypeError("Failed to fetch");
    });
    await assert.rejects(client(fake).request("/health"), (error) => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.kind, "network");
      assert.equal(error.status, undefined);
      return true;
    });
  });

  it("aborts with a timeout error when the server does not answer", async () => {
    const fake = createFakeFetch();
    let aborted = false;
    fake.on(
      "GET",
      "/slow",
      (call) =>
        new Promise((_resolve, reject) => {
          call.signal.addEventListener("abort", () => {
            aborted = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        }),
    );
    const started = Date.now();
    await assert.rejects(client(fake, 50).request("/slow"), (error) => {
      assert.equal(error.kind, "timeout");
      return true;
    });
    assert.ok(aborted, "the request was aborted");
    assert.ok(Date.now() - started < 1000);
  });

  it("rethrows a cancellation by the caller as is", async () => {
    const fake = createFakeFetch();
    fake.on(
      "GET",
      "/slow",
      (call) =>
        new Promise((_resolve, reject) => {
          call.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    const controller = new AbortController();
    const promise = client(fake).request("/slow", { signal: controller.signal });
    controller.abort();
    await assert.rejects(promise, (error) => {
      assert.ok(!(error instanceof ApiError));
      assert.equal(error.name, "AbortError");
      return true;
    });
  });

  it("reports invalid JSON and unexpected shapes as invalid_response", async () => {
    const fake = createFakeFetch();
    fake.on("GET", "/a", new Response("not json", { status: 200 }));
    fake.on("GET", "/b", jsonResponse(200, { unexpected: true }));
    const parse = (body) => {
      if (!body.expected) throw new TypeError("bad");
      return body;
    };
    await assert.rejects(client(fake).request("/a", { parse }), (error) => error.kind === "invalid_response");
    await assert.rejects(client(fake).request("/b", { parse }), (error) => error.kind === "invalid_response");
  });
});
