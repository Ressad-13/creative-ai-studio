// Unit tests for src/services/auth/session-manager.ts: single in-flight
// refresh, retry once on 401, sign-out on refresh failure, sign-out that
// always clears the local session (fetch is mocked).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { account, createFakeFetch, errorResponse, jsonResponse, tick, tokens } from "./support/fake-fetch.mjs";

const { createApiClient } = await import("../../src/services/api/client.ts");
const { SessionManager, isTokenRejection } = await import("../../src/services/auth/session-manager.ts");
const { createLocalStorageTokenStore, createMemoryTokenStore, REFRESH_TOKEN_STORAGE_KEY } = await import(
  "../../src/services/auth/token-storage.ts"
);

function setup({ storedToken = null, now } = {}) {
  const fake = createFakeFetch();
  const store = createMemoryTokenStore(storedToken);
  const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
  const manager = new SessionManager({ client, store, ...(now ? { now } : {}) });
  return { fake, store, manager };
}

async function signedIn(options) {
  const context = setup(options);
  context.fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
  await context.manager.signIn("ada@example.com", "correct horse battery");
  return context;
}

describe("SessionManager: restore", () => {
  it("is signed out without a stored refresh token, without any request", async () => {
    const { fake, manager } = setup();
    assert.equal(manager.getSnapshot().status, "loading");
    await manager.restore();
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(fake.calls.length, 0);
  });

  it("restores the session from the stored refresh token and rotates it", async () => {
    const { fake, store, manager } = setup({ storedToken: "refresh-0" });
    fake.on("POST", "/api/v1/auth/refresh", jsonResponse(200, tokens("1")));
    const seen = [];
    manager.subscribe(() => seen.push(manager.getSnapshot().status));
    await manager.restore();
    assert.equal(manager.getSnapshot().status, "signed_in");
    assert.equal(manager.getSnapshot().account.email, "ada@example.com");
    assert.deepEqual(fake.calls[0].body, { refresh_token: "refresh-0" });
    assert.equal(store.get(), "refresh-1");
    assert.deepEqual(seen, ["loading", "signed_in"]);
  });

  it("clears an invalid stored token", async () => {
    const { fake, store, manager } = setup({ storedToken: "refresh-0" });
    fake.on("POST", "/api/v1/auth/refresh", errorResponse(401, "invalid_refresh_token"));
    await manager.restore();
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(manager.getSnapshot().restoreError, null);
    assert.equal(store.get(), null);
  });

  it("keeps the stored token and reports the error when the backend is unreachable", async () => {
    const { fake, store, manager } = setup({ storedToken: "refresh-0" });
    fake.on("POST", "/api/v1/auth/refresh", () => {
      throw new TypeError("Failed to fetch");
    });
    await manager.restore();
    const snapshot = manager.getSnapshot();
    assert.equal(snapshot.status, "signed_out");
    assert.equal(snapshot.restoreError.kind, "network");
    assert.equal(store.get(), "refresh-0");

    // Retry once the backend is back.
    fake.on("POST", "/api/v1/auth/refresh", jsonResponse(200, tokens("1")));
    await manager.restore();
    assert.equal(manager.getSnapshot().status, "signed_in");
    assert.equal(manager.getSnapshot().restoreError, null);
  });

  it("start() restores only once", async () => {
    const { fake, manager } = setup({ storedToken: "refresh-0" });
    fake.on("POST", "/api/v1/auth/refresh", jsonResponse(200, tokens("1")));
    manager.start();
    manager.start();
    await tick();
    await tick();
    assert.equal(fake.calls.length, 1);
    assert.equal(manager.getSnapshot().status, "signed_in");
  });
});

describe("SessionManager: refresh", () => {
  it("shares a single in-flight refresh between concurrent callers", async () => {
    const { fake, manager } = setup({ storedToken: "refresh-0" });
    let release;
    fake.on("POST", "/api/v1/auth/refresh", () => new Promise((resolve) => (release = resolve)));
    const results = Promise.all([manager.refresh(), manager.refresh(), manager.refresh()]);
    await tick();
    release(jsonResponse(200, tokens("1")));
    assert.deepEqual(await results, ["access-1", "access-1", "access-1"]);
    assert.equal(fake.calls.length, 1);
  });

  it("concurrent requests rejected with 401 trigger one refresh and are retried once", async () => {
    const { fake, manager } = await signedIn();
    let release;
    fake.on("GET", "/api/v1/accounts/me", errorResponse(401, "unauthorized"));
    fake.on("GET", "/api/v1/accounts/me", errorResponse(401, "unauthorized"));
    fake.on("POST", "/api/v1/auth/refresh", () => new Promise((resolve) => (release = resolve)));
    fake.on("GET", "/api/v1/accounts/me", jsonResponse(200, account({ version: 2 })), { persistent: true });

    const requests = Promise.all([manager.reloadAccount(), manager.reloadAccount()]);
    await tick();
    await tick();
    release(jsonResponse(200, tokens("2")));
    const [first, second] = await requests;
    assert.equal(first.version, 2);
    assert.equal(second.version, 2);

    const refreshCalls = fake.calls.filter((call) => call.url.endsWith("/auth/refresh"));
    assert.equal(refreshCalls.length, 1);
    assert.deepEqual(refreshCalls[0].body, { refresh_token: "refresh-1" });
    const retried = fake.calls.filter((call) => call.url.endsWith("/accounts/me")).slice(2);
    assert.equal(retried.length, 2);
    for (const call of retried) assert.equal(call.headers.Authorization, "Bearer access-2");
  });

  it("retries only once: a second rejection ends the session", async () => {
    const { fake, store, manager } = await signedIn();
    fake.on("GET", "/api/v1/accounts/me", errorResponse(401, "unauthorized"));
    fake.on("POST", "/api/v1/auth/refresh", jsonResponse(200, tokens("2")));
    fake.on("GET", "/api/v1/accounts/me", errorResponse(401, "unauthorized"));
    await assert.rejects(manager.reloadAccount(), (error) => error.status === 401);
    assert.equal(fake.calls.filter((call) => call.url.endsWith("/accounts/me")).length, 2);
    assert.equal(fake.calls.filter((call) => call.url.endsWith("/auth/refresh")).length, 1);
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(store.get(), null);
  });

  it("signs out when the refresh fails with 401", async () => {
    const { fake, store, manager } = await signedIn();
    fake.on("GET", "/api/v1/accounts/me", errorResponse(401, "unauthorized"));
    fake.on("POST", "/api/v1/auth/refresh", errorResponse(401, "invalid_refresh_token"));
    await assert.rejects(manager.reloadAccount(), (error) => error.code === "invalid_refresh_token");
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(manager.getSnapshot().account, null);
    assert.equal(store.get(), null);
  });

  it("keeps the session when the refresh fails because of the network", async () => {
    const { fake, store, manager } = await signedIn();
    fake.on("GET", "/api/v1/accounts/me", errorResponse(401, "unauthorized"));
    fake.on("POST", "/api/v1/auth/refresh", () => {
      throw new TypeError("Failed to fetch");
    });
    await assert.rejects(manager.reloadAccount(), (error) => error.kind === "network");
    assert.equal(manager.getSnapshot().status, "signed_in");
    assert.equal(store.get(), "refresh-1");
  });

  it("does not refresh on a 401 that is not a token rejection (wrong password)", async () => {
    const { fake, manager } = await signedIn();
    fake.on("POST", "/api/v1/accounts/me/password", errorResponse(401, "invalid_credentials"));
    await assert.rejects(manager.changePassword("wrong", "a new long password"), (error) => error.code === "invalid_credentials");
    assert.equal(fake.calls.filter((call) => call.url.endsWith("/auth/refresh")).length, 0);
    assert.equal(manager.getSnapshot().status, "signed_in");
    assert.equal(isTokenRejection(new Error("x")), false);
  });

  it("renews an expired access token before the request", async () => {
    let now = Date.now();
    const { fake, manager } = await signedIn({ now: () => now });
    now += 60 * 60_000; // The access token (15 min) has expired.
    fake.on("POST", "/api/v1/auth/refresh", jsonResponse(200, tokens("2")));
    fake.on("GET", "/api/v1/accounts/me", jsonResponse(200, account()));
    await manager.reloadAccount();
    const me = fake.calls.find((call) => call.url.endsWith("/accounts/me"));
    assert.equal(me.headers.Authorization, "Bearer access-2");
  });

  it("retries with the token rotated by another tab", async () => {
    const { fake, store, manager } = setup({ storedToken: "refresh-old" });
    fake.on("POST", "/api/v1/auth/refresh", () => {
      store.set("refresh-from-other-tab"); // The other tab rotated it meanwhile.
      return errorResponse(401, "invalid_refresh_token");
    });
    fake.on("POST", "/api/v1/auth/refresh", jsonResponse(200, tokens("3")));
    assert.equal(await manager.refresh(), "access-3");
    const bodies = fake.calls.map((call) => call.body.refresh_token);
    assert.deepEqual(bodies, ["refresh-old", "refresh-from-other-tab"]);
  });
});

describe("SessionManager: actions", () => {
  it("sign-in stores the refresh token and exposes the account", async () => {
    const { store, manager } = await signedIn();
    assert.equal(manager.getSnapshot().status, "signed_in");
    assert.equal(store.get(), "refresh-1");
  });

  it("sign-up creates the account then signs in", async () => {
    const { fake, manager } = setup();
    fake.on("POST", "/api/v1/accounts", jsonResponse(201, account()));
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    const result = await manager.signUp({ email: "ada@example.com", password: "correct horse battery" });
    assert.equal(result.signedIn, true);
    assert.deepEqual(fake.calls[0].body, { email: "ada@example.com", password: "correct horse battery" });
    assert.equal(manager.getSnapshot().status, "signed_in");
  });

  it("sign-up reports an account created without session when sign-in fails", async () => {
    const { fake, manager } = setup();
    fake.on("POST", "/api/v1/accounts", jsonResponse(201, account()));
    fake.on("POST", "/api/v1/auth/sessions", errorResponse(429, "too_many_requests", "x", { "Retry-After": "30" }));
    const result = await manager.signUp({ email: "ada@example.com", password: "correct horse battery" });
    assert.equal(result.signedIn, false);
    assert.equal(result.signInError.retryAfter, 30);
  });

  it("sign-out revokes the session on the server and clears everything", async () => {
    const { fake, store, manager } = await signedIn();
    fake.on("DELETE", "/api/v1/auth/sessions/current", new Response(null, { status: 204 }));
    await manager.signOut();
    const call = fake.calls.at(-1);
    assert.equal(call.method, "DELETE");
    assert.equal(call.headers.Authorization, "Bearer access-1");
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(store.get(), null);
  });

  it("sign-out clears everything even when the network call fails", async () => {
    const { fake, store, manager } = await signedIn();
    fake.on("DELETE", "/api/v1/auth/sessions/current", () => {
      throw new TypeError("Failed to fetch");
    });
    await manager.signOut();
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(manager.getSnapshot().account, null);
    assert.equal(store.get(), null);
    // No token is left in memory: an authenticated call now fails locally.
    await assert.rejects(manager.reloadAccount(), (error) => error.status === 401);
    assert.equal(fake.calls.filter((c) => c.url.endsWith("/accounts/me")).length, 0);
  });

  it("profile update sends If-Match with the version", async () => {
    const { fake, manager } = await signedIn();
    fake.on("PATCH", "/api/v1/accounts/me", jsonResponse(200, account({ display_name: "Countess", version: 2 })));
    const updated = await manager.updateDisplayName("Countess", 1);
    const call = fake.calls.at(-1);
    assert.equal(call.headers["If-Match"], "1");
    assert.deepEqual(call.body, { display_name: "Countess" });
    assert.equal(updated.version, 2);
    assert.equal(manager.getSnapshot().account.display_name, "Countess");
  });

  it("profile update surfaces version_conflict without changing the session", async () => {
    const { fake, manager } = await signedIn();
    fake.on("PATCH", "/api/v1/accounts/me", errorResponse(409, "version_conflict"));
    await assert.rejects(manager.updateDisplayName("Countess", 1), (error) => error.code === "version_conflict");
    assert.equal(manager.getSnapshot().status, "signed_in");
  });

  it("account deletion clears the local session", async () => {
    const { fake, store, manager } = await signedIn();
    fake.on("POST", "/api/v1/accounts/me/deletion", new Response(null, { status: 204 }));
    await manager.deleteAccount("correct horse battery");
    assert.deepEqual(fake.calls.at(-1).body, { password: "correct horse battery" });
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(store.get(), null);
  });

  it("follows a sign-out in another tab", async () => {
    const fakeWindow = new EventTarget();
    const storage = new Map();
    const storageLike = {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: (key) => storage.delete(key),
    };
    const store = createLocalStorageTokenStore(storageLike, fakeWindow);
    const fake = createFakeFetch();
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store });
    const stop = manager.watchOtherTabs();
    await manager.signIn("ada@example.com", "correct horse battery");
    assert.equal(storage.get(REFRESH_TOKEN_STORAGE_KEY), "refresh-1");

    const event = new Event("storage");
    Object.assign(event, { key: REFRESH_TOKEN_STORAGE_KEY, newValue: null, storageArea: storageLike });
    storage.delete(REFRESH_TOKEN_STORAGE_KEY);
    fakeWindow.dispatchEvent(event);
    assert.equal(manager.getSnapshot().status, "signed_out");
    stop();
  });
});

describe("createLocalStorageTokenStore", () => {
  it("falls back to memory when storage throws", () => {
    const throwing = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("QuotaExceededError");
      },
      removeItem() {
        throw new Error("SecurityError");
      },
    };
    const store = createLocalStorageTokenStore(throwing);
    assert.equal(store.get(), null);
    store.set("refresh-1");
    assert.equal(store.get(), "refresh-1");
    store.clear();
    assert.equal(store.get(), null);
  });
});
