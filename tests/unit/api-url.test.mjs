// Unit tests for src/config/api-url.ts (review finding L4).
// Run with `npm run test:unit` (Node >= 22.18: TypeScript type stripping).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiUrlError, DEVELOPMENT_API_URL, apiOrigin, resolveApiBaseUrl } from "../../src/config/api-url.ts";

describe("resolveApiBaseUrl", () => {
  it("fails a production build when NEXT_PUBLIC_API_URL is missing or blank", () => {
    // Before the fix, production silently fell back to http://localhost:8000.
    for (const value of [undefined, "", "   "]) {
      assert.throws(() => resolveApiBaseUrl(value), ApiUrlError);
    }
  });

  it("an explicit value wins over the development fallback", () => {
    assert.equal(resolveApiBaseUrl("https://api.example.com", DEVELOPMENT_API_URL), "https://api.example.com");
  });

  it("uses the development fallback only when one is given", () => {
    assert.equal(resolveApiBaseUrl(undefined, DEVELOPMENT_API_URL), DEVELOPMENT_API_URL);
    assert.equal(resolveApiBaseUrl("  ", DEVELOPMENT_API_URL), DEVELOPMENT_API_URL);
  });

  it("uses the configured URL and strips trailing slashes", () => {
    assert.equal(resolveApiBaseUrl(" https://api.example.com/ "), "https://api.example.com");
    assert.equal(resolveApiBaseUrl("https://example.com/api//"), "https://example.com/api");
  });

  it("rejects invalid or unsafe values", () => {
    for (const value of [
      "api.example.com",
      "ftp://api.example.com",
      "javascript:alert(1)",
      "https://user:secret@api.example.com",
      "https://api.example.com/?token=x",
      "https://api.example.com/#x",
    ]) {
      assert.throws(() => resolveApiBaseUrl(value), ApiUrlError, value);
    }
  });
});

describe("apiOrigin", () => {
  it("returns scheme, host and port only", () => {
    assert.equal(apiOrigin("https://example.com:8443/api"), "https://example.com:8443");
  });
});
