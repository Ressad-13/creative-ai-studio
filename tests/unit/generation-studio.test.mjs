// Unit tests for the AI Generation Studio client (src/services/generation/studio-api.ts)
// and the studio options of the form (validation.ts): providers, batches, presets.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const studio = await import("../../src/services/generation/studio-api.ts");
const validation = await import("../../src/services/generation/validation.ts");
const { describeGenerationError } = await import("../../src/services/generation/generation-api.ts");
const { createApiClient, ApiError } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");

function provider(overrides = {}) {
  return {
    name: "a1111",
    label: "AUTOMATIC1111 / SD WebUI (local)",
    location: "local",
    capabilities: ["image_to_image", "text_to_image"],
    status: "not_configured",
    message: "Not configured on this server.",
    quality: null,
    cost: null,
    setup: ["GENERATION_A1111_URL"],
    note: "",
    ...overrides,
  };
}

function generation(overrides = {}) {
  return {
    id: "aaaaaaaa-0000-4000-8000-000000000001",
    kind: "image",
    prompt: "x",
    parameters: {},
    input_media_ids: [],
    project_id: null,
    engine: "auto",
    status: "queued",
    progress: 0,
    result_media_id: null,
    error: null,
    job_id: "bbbbbbbb-0000-4000-8000-000000000001",
    batch_id: "cccccccc-0000-4000-8000-000000000001",
    created_at: "2026-12-07T10:00:00Z",
    updated_at: "2026-12-07T10:00:00Z",
    ...overrides,
  };
}

describe("studio parsers", () => {
  it("parses providers, drops unknown capabilities and keeps the quota", () => {
    const parsed = studio.parseProviders({
      providers: [provider({ capabilities: ["text_to_image", "hologram"], status: "available", cost: 0, quality: 3 })],
      selection: "cost",
      order: [],
      quota: { limit: 50, used: 2, remaining: 48 },
    });
    assert.deepEqual(parsed.providers[0].capabilities, ["text_to_image"]);
    assert.deepEqual(parsed.quota, { limit: 50, used: 2, remaining: 48 });
    assert.throws(() => studio.parseProviders({ providers: [{ name: 1 }], quota: { used: 0 } }));
    assert.throws(() => studio.parseProvider(provider({ status: "simulated" })));
  });

  it("only counts available providers as usable", () => {
    const list = [provider({ status: "available" }), provider({ name: "comfyui", status: "unreachable" }), provider({ name: "ollama", capabilities: ["text"], status: "available" })];
    assert.deepEqual(studio.usableImageProviders(list).map((item) => item.name), ["a1111"]);
    assert.equal(studio.hasCapability(list, "image_to_image"), true);
    assert.equal(studio.hasCapability(list, "style_reference"), false);
  });

  it("describes declared costs without guessing", () => {
    assert.match(studio.describeCost({ cost: 0, location: "local" }), /Gratuit/);
    assert.match(studio.describeCost({ cost: null, location: "remote" }), /Coût non annoncé : peut être facturé au propriétaire du serv/);
    assert.match(studio.describeCost({ cost: 0.04, location: "remote" }), /0.04/);
  });

  it("parses presets and batches", () => {
    const preset = { id: "p1", name: "Moody", kind: "image", prompt: "x", parameters: { steps: 3 }, created_at: "t", updated_at: "t" };
    assert.deepEqual(studio.parsePresetList({ items: [preset] }), [preset]);
    const batch = studio.parseBatch({ batch_id: "b", items: [generation()] });
    assert.equal(batch.items[0].batch_id, "cccccccc-0000-4000-8000-000000000001");
  });
});

describe("studio options", () => {
  const base = { kind: "image", prompt: "x", parameters: { seed: 1 } };
  it("adds references, style images, provider and strength", () => {
    const result = validation.applyStudioOptions(base, { referenceIds: ["r1"], styleIds: ["s1", "r1"], provider: "comfyui", strength: "0.4" });
    assert.deepEqual(result, {
      ok: true,
      request: { kind: "image", prompt: "x", parameters: { seed: 1, strength: 0.4 }, input_media_ids: ["r1"], style_reference_ids: ["s1"], provider: "comfyui" },
    });
  });
  it("leaves the request unchanged with the defaults", () => {
    assert.deepEqual(validation.applyStudioOptions(base, { referenceIds: [], styleIds: [], provider: "auto", strength: "0.3" }), { ok: true, request: base });
  });
  it("refuses out-of-range values like the backend", () => {
    assert.equal(validation.applyStudioOptions(base, { referenceIds: ["r"], styleIds: [], provider: "auto", strength: "2" }).ok, false);
    assert.equal(validation.applyStudioOptions(base, { referenceIds: [], styleIds: ["a", "b", "c"], provider: "auto", strength: "" }).ok, false);
  });
  it("turns saved parameters back into the form", () => {
    const form = validation.formFromPreset("Dunes", { aspect_ratio: "16:9", steps: 20, seed: 5, negative_prompt: "blur", unknown: true });
    assert.equal(form.sizeMode, "aspect_ratio");
    assert.equal(form.aspectRatio, "16:9");
    assert.equal(form.steps, "20");
    assert.equal(form.seed, "5");
    assert.equal(form.negativePrompt, "blur");
    assert.equal(validation.formFromPreset("x", { width: 512, height: 768 }).sizeMode, "custom");
  });
});

describe("studio service", () => {
  async function setup() {
    const fake = createFakeFetch();
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store: createMemoryTokenStore() });
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    await manager.signIn("ada@example.com", "correct horse battery");
    fake.calls.length = 0;
    return { fake, service: studio.createStudioService(manager) };
  }

  it("reads providers, sends batches and manages presets", async () => {
    const { fake, service } = await setup();
    fake.on("GET", studio.studioPaths.providers, jsonResponse(200, { providers: [provider()], selection: "cost", order: [], quota: { limit: null, used: 0, remaining: null } }));
    const providers = await service.providers();
    assert.equal(providers.providers[0].status, "not_configured");
    assert.equal(fake.calls[0].headers.Authorization, "Bearer access-1");

    fake.on("POST", studio.studioPaths.batch, (call) => jsonResponse(201, { batch_id: "b", items: Array.from({ length: call.body.count }, (_, i) => generation({ id: `g${i}` })) }));
    const batch = await service.batch({ request: { kind: "image", prompt: "x" }, count: 3 });
    assert.equal(batch.items.length, 3);

    fake.on("POST", studio.studioPaths.presets, errorResponse(409, "preset_name_taken"));
    let failure;
    await service.savePreset({ name: "A", kind: "image", prompt: "x", parameters: {} }).catch((error) => (failure = error));
    assert.match(studio.describePresetError(failure), /Tu as déjà un préréglage avec ce nom\./);
    fake.on("DELETE", studio.studioPaths.preset("p1"), new Response(null, { status: 204 }));
    await service.deletePreset("p1");
  });

  it("explains the quota error", () => {
    const described = describeGenerationError(new ApiError("http", "x", { status: 429, code: "generation_quota_exceeded" }), "create");
    assert.match(described.message, /quota/);
  });
});
