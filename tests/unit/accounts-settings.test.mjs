// Unit tests for the account settings: API parsers and helpers
// (src/services/auth/account-settings.ts), the SessionManager calls for
// sessions, email change and export, validation and display helpers.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const settings = await import("../../src/services/auth/account-settings.ts");
const { createApiClient } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");
const validation = await import("../../src/modules/accounts/validation.ts");
const format = await import("../../src/modules/accounts/settings-format.ts");
const { describeAccountError } = await import("../../src/modules/accounts/error-messages.ts");
const { ApiError } = await import("../../src/services/api/client.ts");

const session = (overrides = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  device_label: "Safari on iPhone",
  user_agent: "Mozilla/5.0 (iPhone)",
  created_at: "2026-12-01T10:00:00Z",
  last_used_at: "2026-12-08T09:00:00Z",
  current: false,
  ...overrides,
});

async function signedIn() {
  const fake = createFakeFetch();
  const store = createMemoryTokenStore(null);
  const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
  const manager = new SessionManager({ client, store });
  fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
  await manager.signIn("ada@example.com", "correct horse battery");
  return { fake, store, manager };
}

describe("account settings parsers", () => {
  it("parses a session list and refuses unexpected shapes", () => {
    const items = settings.parseSessionList({ items: [session(), session({ user_agent: null, current: true })] });
    assert.equal(items.length, 2);
    assert.equal(items[1].user_agent, null);
    assert.throws(() => settings.parseSessionList({ items: [{ ...session(), current: "yes" }] }));
    assert.throws(() => settings.parseSessionList([session()]));
    assert.throws(() => settings.parseSessionList({ items: [{ ...session(), last_used_at: "never" }] }));
  });

  it("never keeps unexpected fields of a session (such as a token)", () => {
    const [item] = settings.parseSessionList({ items: [{ ...session(), access_token: "secret" }] });
    assert.equal("access_token" in item, false);
  });

  it("parses revocation, email change and export envelopes", () => {
    assert.deepEqual(settings.parseSessionsRevoked({ revoked: 2 }), { revoked: 2 });
    assert.throws(() => settings.parseSessionsRevoked({ revoked: -1 }));
    assert.throws(() => settings.parseSessionsRevoked({ revoked: 1.5 }));
    assert.deepEqual(
      settings.parseEmailChangeResponse({ new_email: "a@b.org", expires_at: "2026-12-09T10:00:00Z" }),
      { new_email: "a@b.org", expires_at: "2026-12-09T10:00:00Z" },
    );
    assert.throws(() => settings.parseEmailChangeResponse({ new_email: "a@b.org" }));
    const envelope = {
      format: settings.EXPORT_FORMAT,
      format_version: 1,
      exported_at: "2026-12-08T10:00:00Z",
      account: {},
      sessions: [],
      projects: [],
      media: [],
      generations: [],
    };
    assert.equal(settings.parseAccountExport(envelope), envelope);
    assert.throws(() => settings.parseAccountExport({ ...envelope, format: "other" }));
    assert.throws(() => settings.parseAccountExport({ ...envelope, media: null }));
  });

  it("sorts sessions: current first, then most recently used", () => {
    const sorted = settings.sortSessions([
      session({ id: "a", last_used_at: "2026-12-01T00:00:00Z" }),
      session({ id: "b", last_used_at: "2026-12-07T00:00:00Z" }),
      session({ id: "c", current: true, last_used_at: "2026-11-01T00:00:00Z" }),
    ]);
    assert.deepEqual(sorted.map((item) => item.id), ["c", "b", "a"]);
  });

  it("names export files by date and encodes session ids in paths", () => {
    assert.equal(settings.exportFileName("2026-12-08T23:30:00Z"), "creative-ai-studio-export-2026-12-08.json");
    assert.equal(settings.exportFileName("nope"), "creative-ai-studio-export-export.json");
    assert.equal(settings.accountSettingsPaths.session("a/b"), "/api/v1/auth/sessions/a%2Fb");
  });
});

describe("SessionManager: sessions, email change, export", () => {
  it("lists sessions with the access token", async () => {
    const { fake, manager } = await signedIn();
    fake.on("GET", "/api/v1/auth/sessions", jsonResponse(200, { items: [session({ current: true })] }));
    const items = await manager.listSessions();
    assert.equal(items[0].current, true);
    assert.equal(fake.calls.at(-1).headers.Authorization, "Bearer access-1");
  });

  it("revokes another session and stays signed in", async () => {
    const { fake, manager, store } = await signedIn();
    fake.on("DELETE", "/api/v1/auth/sessions/22222222-2222-4222-8222-222222222222", jsonResponse(204));
    await manager.revokeSession({ id: "22222222-2222-4222-8222-222222222222", current: false });
    assert.equal(manager.getSnapshot().status, "signed_in");
    assert.equal(store.get(), "refresh-1");
  });

  it("revoking the current session signs out locally", async () => {
    const { fake, manager, store } = await signedIn();
    fake.on("DELETE", "/api/v1/auth/sessions/11111111-1111-4111-8111-111111111111", jsonResponse(204));
    await manager.revokeSession({ id: "11111111-1111-4111-8111-111111111111", current: true });
    assert.equal(manager.getSnapshot().status, "signed_out");
    assert.equal(store.get(), null);
  });

  it("a session_not_found error is not mistaken for an ended session", async () => {
    const { fake, manager } = await signedIn();
    fake.on("DELETE", "/api/v1/auth/sessions/x", errorResponse(404, "session_not_found"));
    await assert.rejects(manager.revokeSession({ id: "x", current: false }), (error) => error.code === "session_not_found");
    assert.equal(manager.getSnapshot().status, "signed_in");
  });

  it("signs out the other sessions and returns the count", async () => {
    const { fake, manager } = await signedIn();
    fake.on("DELETE", "/api/v1/auth/sessions/others", jsonResponse(200, { revoked: 3 }));
    assert.equal(await manager.signOutOtherSessions(), 3);
    assert.equal(manager.getSnapshot().status, "signed_in");
  });

  it("requests an email change with the current password; a wrong password keeps the session", async () => {
    const { fake, manager } = await signedIn();
    fake.on("POST", "/api/v1/accounts/me/email-change", errorResponse(401, "invalid_credentials"));
    await assert.rejects(manager.requestEmailChange("new@example.org", "wrong"), (e) => e.code === "invalid_credentials");
    assert.equal(manager.getSnapshot().status, "signed_in");
    fake.on(
      "POST",
      "/api/v1/accounts/me/email-change",
      jsonResponse(202, { new_email: "new@example.org", expires_at: "2026-12-09T10:00:00Z" }),
    );
    const result = await manager.requestEmailChange("new@example.org", "correct horse battery");
    assert.equal(result.new_email, "new@example.org");
    assert.deepEqual(fake.calls.at(-1).body, { new_email: "new@example.org", current_password: "correct horse battery" });
    // The account shown does not change before the link is confirmed.
    assert.equal(manager.getSnapshot().account.email, "ada@example.com");
  });

  it("exports the data", async () => {
    const { fake, manager } = await signedIn();
    fake.on(
      "GET",
      "/api/v1/accounts/me/export",
      jsonResponse(200, {
        format: "creative-ai-studio.account-export",
        format_version: 1,
        exported_at: "2026-12-08T10:00:00Z",
        account: { email: "ada@example.com" },
        sessions: [],
        projects: [],
        media: [],
        generations: [],
      }),
    );
    const data = await manager.exportData();
    assert.equal(data.account.email, "ada@example.com");
  });
});

describe("settings validation and messages", () => {
  it("validates a new email address", () => {
    assert.match(validation.validateNewEmail("", "ada@example.com"), /Saisis la nouvelle adresse e-mail\./);
    assert.match(validation.validateNewEmail("nope", "ada@example.com"), /Saisis une adresse e-mail valide, comme nom@exemple\.com\./);
    assert.match(validation.validateNewEmail(" ADA@example.com ", "ada@example.com"), /autre adresse/);
    assert.equal(validation.validateNewEmail("new@example.org", "ada@example.com"), null);
  });

  it("requires the exact deletion phrase", () => {
    assert.match(validation.validateDeleteConfirmation(""), /Tape DELETE/);
    assert.match(validation.validateDeleteConfirmation("delete"), /en majuscules, exactement comme affiché\./);
    assert.equal(validation.validateDeleteConfirmation(" DELETE "), null);
  });

  it("maps the new error codes", () => {
    const unchanged = describeAccountError(new ApiError("http", "x", { status: 422, code: "email_unchanged" }), "email_change");
    assert.ok(unchanged.fieldErrors.new_email);
    const wrong = describeAccountError(new ApiError("http", "x", { status: 401, code: "invalid_credentials" }), "email_change");
    assert.ok(wrong.fieldErrors.current_password);
    const ended = describeAccountError(new ApiError("http", "x", { status: 404, code: "session_not_found" }), "sessions");
    assert.match(ended.message, /Cette session est déjà terminée\. La liste a été actualisée\./);
    const taken = describeAccountError(new ApiError("http", "x", { status: 409, code: "email_taken" }), "verify_email");
    assert.match(taken.message, /Un autre compte utilise maintenant cette adresse, ton adress/);
  });

  it("formats relative times and revocation counts", () => {
    const now = Date.parse("2026-12-08T10:00:00Z");
    assert.equal(format.formatRelativeTime("2026-12-08T09:59:30Z", now), "à l'instant");
    assert.equal(format.formatRelativeTime("2026-12-08T09:55:00Z", now), "il y a 5 minutes");
    assert.equal(format.formatRelativeTime("2026-12-08T09:00:00Z", now), "il y a 1 heure");
    assert.equal(format.formatRelativeTime("2026-12-05T10:00:00Z", now), "il y a 3 jours");
    assert.match(format.formatRelativeTime("2026-01-01T10:00:00Z", now), /2026/);
    assert.equal(format.formatRelativeTime("bad", now), "inconnue");
    assert.equal(format.describeRevoked(0), "Aucune autre session n'était connectée.");
    assert.equal(format.describeRevoked(1), "1 autre session a été déconnectée.");
    assert.equal(format.describeRevoked(4), "4 autres sessions ont été déconnectées.");
  });
});
