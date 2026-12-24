// Unit tests for src/config/security-headers.ts (review finding L5).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { contentSecurityPolicy, securityHeaders } from "../../src/config/security-headers.ts";

const directives = (csp) =>
  Object.fromEntries(csp.split("; ").map((d) => [d.split(" ")[0], d.split(" ").slice(1)]));

describe("securityHeaders", () => {
  it("sets the expected headers", () => {
    const headers = Object.fromEntries(
      securityHeaders({ apiOrigin: "https://api.example.com", development: false }).map((h) => [h.key, h.value]),
    );
    assert.equal(headers["X-Content-Type-Options"], "nosniff");
    assert.equal(headers["X-Frame-Options"], "DENY");
    assert.equal(headers["Referrer-Policy"], "strict-origin-when-cross-origin");
    assert.match(headers["Permissions-Policy"], /camera=\(\)/);
    assert.ok(headers["Content-Security-Policy"]);
  });

  it("production CSP allows only the app and the configured backend", () => {
    const csp = directives(contentSecurityPolicy({ apiOrigin: "https://api.example.com", development: false }));
    assert.deepEqual(csp["connect-src"], ["'self'", "https://api.example.com", "https://huggingface.co", "https://*.hf.co"]);
    assert.deepEqual(csp["media-src"], ["'self'", "https://api.example.com", "blob:"]);
    assert.deepEqual(csp["default-src"], ["'self'"]);
    assert.deepEqual(csp["object-src"], ["'none'"]);
    assert.deepEqual(csp["frame-ancestors"], ["'none'"]);
    assert.ok(!csp["script-src"].includes("'unsafe-eval'"));
    assert.ok(!Object.values(csp).flat().includes("*"));
    assert.ok(!JSON.stringify(csp).includes("localhost"));
  });

  it("development CSP adds only what the dev server needs", () => {
    const csp = directives(contentSecurityPolicy({ apiOrigin: "http://localhost:8000", development: true }));
    assert.ok(csp["script-src"].includes("'unsafe-eval'"));
    assert.ok(csp["connect-src"].includes("ws:"));
  });
});
