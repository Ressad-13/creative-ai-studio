// Unit tests for the AI Creative Director client (src/services/assistant/assistant-api.ts).
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const assistant = await import("../../src/services/assistant/assistant-api.ts");
const { createApiClient } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");

const CONV = "dddddddd-0000-4000-8000-000000000001";
const action = (overrides = {}) => ({ id: "a1", tool: "open_studio", arguments: { studio: "photo-studio" }, summary: "Open Photo Studio", status: "proposed", result: null, error: null, ...overrides });
const message = (overrides = {}) => ({ id: "m1", role: "assistant", content: "Plan", provider: "ollama", actions: [action()], created_at: "2026-12-07T10:00:00Z", ...overrides });

describe("assistant parsers", () => {
  it("parses the status and drops unknown agents", () => {
    const status = assistant.parseStatus({
      configured: false,
      providers: [],
      message: "The assistant is not configured on this server.",
      agents: [{ id: "director", name: "Creative Director", description: "d", tools: [{ name: "create_project", description: "x" }] }, { id: "future", name: "x", description: "x", tools: [] }],
      setup: ["ASSISTANT_OLLAMA_URL", "ASSISTANT_OLLAMA_MODEL"],
    });
    assert.equal(status.configured, false);
    assert.deepEqual(status.agents.map((item) => item.id), ["director"]);
    assert.throws(() => assistant.parseStatus({ configured: "yes" }));
  });

  it("parses messages and actions strictly", () => {
    assert.equal(assistant.parseMessage(message()).actions[0].status, "proposed");
    assert.throws(() => assistant.parseAction(action({ status: "simulated" })));
    assert.throws(() => assistant.parseMessage(message({ role: "system" })));
  });

  it("only follows same-origin studio links", () => {
    assert.equal(assistant.actionLink(action({ status: "done", result: { href: "/photo-studio" } })), "/photo-studio");
    assert.equal(assistant.actionLink(action({ status: "done", result: { href: "https://evil.example" } })), null);
    assert.equal(assistant.actionLink(action({ status: "done", result: { href: "//evil.example" } })), null);
  });
});

describe("assistant service", () => {
  async function setup() {
    const fake = createFakeFetch();
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store: createMemoryTokenStore() });
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    await manager.signIn("ada@example.com", "correct horse battery");
    fake.calls.length = 0;
    return { fake, service: assistant.createAssistantService(manager) };
  }

  it("starts, sends and decides with the API's data", async () => {
    const { fake, service } = await setup();
    const conversation = { id: CONV, title: "Creative Director", agent: "director", created_at: "t", updated_at: "t" };
    fake.on("POST", assistant.assistantPaths.conversations, jsonResponse(201, conversation));
    assert.equal((await service.start("director")).id, CONV);
    assert.deepEqual(fake.calls[0].body, { agent: "director" });

    fake.on("POST", assistant.assistantPaths.messages(CONV), jsonResponse(201, { user_message: message({ id: "u", role: "user", provider: null, actions: [] }), reply: message() }));
    const exchange = await service.send(CONV, "Hello");
    assert.equal(exchange.reply.actions.length, 1);

    fake.on("POST", assistant.assistantPaths.decide(CONV, "a1", "confirm"), jsonResponse(200, message({ actions: [action({ status: "done", result: { href: "/photo-studio" } })] })));
    const decided = await service.decide(CONV, "a1", "confirm");
    assert.equal(decided.actions[0].status, "done");
  });

  it("describes 'not configured' honestly", async () => {
    const { fake, service } = await setup();
    fake.on("POST", assistant.assistantPaths.conversations, errorResponse(503, "assistant_unavailable", "x"));
    let failure;
    await service.start("photo").catch((error) => (failure = error));
    const view = assistant.describeAssistantError(failure);
    assert.equal(view.unavailable, true);
    assert.match(view.message, /not configured/);
  });
});
