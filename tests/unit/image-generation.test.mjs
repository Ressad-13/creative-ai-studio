// Unit tests for the generation client (src/services/generation): payload
// parsers, form validation with the backend's rules
// (backend/app/schemas/generation.py), the API requests and error messages.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";
import { createFakeFetch, errorResponse, jsonResponse, tokens } from "./support/fake-fetch.mjs";

const parsers = await import("../../src/services/generation/parsers.ts");
const validation = await import("../../src/services/generation/validation.ts");
const { createGenerationService, describeGenerationError, generationPaths, listPath } = await import("../../src/services/generation/generation-api.ts");
const { createApiClient, ApiError } = await import("../../src/services/api/client.ts");
const { SessionManager } = await import("../../src/services/auth/session-manager.ts");
const { createMemoryTokenStore } = await import("../../src/services/auth/token-storage.ts");

const GEN_ID = "aaaaaaaa-0000-4000-8000-000000000001";

function generation(overrides = {}) {
  return {
    id: GEN_ID,
    kind: "image",
    prompt: "A lighthouse at dusk",
    parameters: { aspect_ratio: "16:9" },
    input_media_ids: [],
    project_id: null,
    engine: "local-engine",
    status: "queued",
    progress: 0,
    result_media_id: null,
    error: null,
    job_id: "bbbbbbbb-0000-4000-8000-000000000001",
    created_at: "2026-12-07T10:00:00Z",
    updated_at: "2026-12-07T10:00:00Z",
    ...overrides,
  };
}

const form = (overrides = {}) => ({ ...validation.emptyImageForm(), prompt: "A lighthouse at dusk", ...overrides });

describe("generation parsers", () => {
  it("parses the capabilities, empty by default, and drops unknown kinds", () => {
    assert.deepEqual(parsers.parseCapabilities({ available_kinds: [], engines: [] }), { available_kinds: [], engines: [] });
    const parsed = parsers.parseCapabilities({ available_kinds: ["image", "audio"], engines: [{ name: "x", kinds: ["image", "audio"] }] });
    assert.deepEqual(parsed, { available_kinds: ["image"], engines: [{ name: "x", kinds: ["image"] }] });
    assert.throws(() => parsers.parseCapabilities({ available_kinds: "image", engines: [] }));
    assert.throws(() => parsers.parseCapabilities({ available_kinds: [], engines: [{ kinds: [] }] }));
  });

  it("parses a generation and a list; rejects unknown statuses", () => {
    const parsed = parsers.parseGeneration(generation({ status: "failed", error: { code: "engine_error", message: "Out of memory" }, extra: 1 }));
    assert.equal(parsed.status, "failed");
    assert.deepEqual(parsed.error, { code: "engine_error", message: "Out of memory" });
    assert.equal("extra" in parsed, false);
    assert.throws(() => parsers.parseGeneration(generation({ status: "done" })));
    assert.throws(() => parsers.parseGeneration(generation({ kind: "audio" })));
    assert.throws(() => parsers.parseGeneration(generation({ progress: "50%" })));
    const list = parsers.parseGenerationList({ items: [generation()], next_cursor: "c1" });
    assert.equal(list.items.length, 1);
    assert.equal(list.next_cursor, "c1");
    assert.throws(() => parsers.parseGenerationList({ items: {}, next_cursor: null }));
  });

  it("marks queued and running generations as active", () => {
    assert.equal(parsers.isActiveGeneration({ status: "queued" }), true);
    assert.equal(parsers.isActiveGeneration({ status: "running" }), true);
    for (const status of ["succeeded", "failed", "cancelled"]) assert.equal(parsers.isActiveGeneration({ status }), false);
  });
});

describe("image request validation (backend rules)", () => {
  it("builds the minimal request with the stripped prompt and the engine defaults", () => {
    const result = validation.buildImageRequest(form({ prompt: "  A lighthouse  " }), ["image"]);
    assert.deepEqual(result, { ok: true, request: { kind: "image", prompt: "A lighthouse", parameters: {} } });
  });

  it("refuses when the server cannot generate images", () => {
    const result = validation.buildImageRequest(form(), []);
    assert.equal(result.ok, false);
    assert.match(result.errors.kind, /pas disponible sur ce serveur/);
    assert.equal(validation.buildImageRequest(form({ kind: "video" }), ["image", "video"]).ok, false);
  });

  it("checks the prompt length in characters (1 to 2000 after stripping)", () => {
    assert.match(validation.buildImageRequest(form({ prompt: "   " }), ["image"]).errors.prompt, /Décris/);
    assert.equal(validation.buildImageRequest(form({ prompt: "x".repeat(2000) }), ["image"]).ok, true);
    assert.match(validation.buildImageRequest(form({ prompt: "x".repeat(2001) }), ["image"]).errors.prompt, /au maximum 2000/);
    // Code points, like the server (an emoji is one character, two UTF-16 units).
    assert.equal(validation.buildImageRequest(form({ prompt: "\u{1F600}".repeat(2000) }), ["image"]).ok, true);
    assert.equal(validation.promptLength("  ab  "), 2);
  });

  it("sends either an aspect ratio or width and height, never both", () => {
    const ratio = validation.buildImageRequest(form({ sizeMode: "aspect_ratio", aspectRatio: "16:9", width: "512" }), ["image"]);
    assert.deepEqual(ratio.request.parameters, { aspect_ratio: "16:9" });
    const custom = validation.buildImageRequest(form({ sizeMode: "custom", width: "768", height: "512" }), ["image"]);
    assert.deepEqual(custom.request.parameters, { width: 768, height: 512 });
    assert.match(validation.buildImageRequest(form({ sizeMode: "aspect_ratio", aspectRatio: "5:4" }), ["image"]).errors.aspect_ratio, /Choisis un des formats proposés\./);
  });

  it("checks the size range and the multiple of 8", () => {
    const errors = (width, height) => validation.buildImageRequest(form({ sizeMode: "custom", width, height }), ["image"]).errors ?? {};
    assert.match(errors("60", "512").width, /entre 64 et 2048/);
    assert.match(errors("2056", "512").width, /entre 64 et 2048/);
    assert.match(errors("513", "512").width, /multiple de 8/);
    assert.match(errors("512", "abc").height, /nombre entier/);
    assert.match(errors("512.0", "512").width, /nombre entier/);
    assert.deepEqual(errors("64", "2048"), {});
  });

  it("checks steps, seed and guidance; empty optional fields are omitted", () => {
    const ok = validation.buildImageRequest(form({ steps: "30", seed: "4294967295", guidance: "7.5", negativePrompt: " blurry " }), ["image"]);
    assert.deepEqual(ok.request.parameters, { steps: 30, seed: 4294967295, guidance_scale: 7.5, negative_prompt: "blurry" });
    const bad = validation.buildImageRequest(form({ steps: "0", seed: "4294967296", guidance: "30.5" }), ["image"]);
    assert.deepEqual(Object.keys(bad.errors).sort(), ["guidance_scale", "seed", "steps"]);
    assert.match(validation.buildImageRequest(form({ steps: "1.5" }), ["image"]).errors.steps, /de 1 à 150/);
    assert.match(validation.buildImageRequest(form({ seed: "-1" }), ["image"]).errors.seed, /de 0 à/);
    assert.match(validation.buildImageRequest(form({ negativePrompt: "x".repeat(1001) }), ["image"]).errors.negative_prompt, /1000/);
  });

  it("maps API error locations to form fields", () => {
    assert.equal(validation.fieldOfLocation(["body", "image", "parameters", "width"]), "width");
    assert.equal(validation.fieldOfLocation(["body", "prompt"]), "prompt");
    assert.equal(validation.fieldOfLocation(["body", "image", "parameters"]), null);
  });
});

describe("generation service", () => {
  async function setup() {
    const fake = createFakeFetch();
    const client = createApiClient({ baseUrl: "https://api.test.invalid", timeoutMs: 1000, fetch: fake.fetch });
    const manager = new SessionManager({ client, store: createMemoryTokenStore() });
    fake.on("POST", "/api/v1/auth/sessions", jsonResponse(201, tokens("1")));
    await manager.signIn("ada@example.com", "correct horse battery");
    fake.calls.length = 0;
    return { fake, service: createGenerationService(manager) };
  }

  it("reads the engines with the bearer token", async () => {
    const { fake, service } = await setup();
    fake.on("GET", generationPaths.engines, jsonResponse(200, { available_kinds: [], engines: [] }));
    assert.deepEqual(await service.capabilities(), { available_kinds: [], engines: [] });
    assert.equal(fake.calls[0].headers.Authorization, "Bearer access-1");
  });

  it("lists with filters and creates and cancels with the API's own data", async () => {
    const { fake, service } = await setup();
    assert.equal(listPath({ kind: "image", cursor: "c2", limit: 500 }), "/api/v1/generations?kind=image&limit=200&cursor=c2");
    fake.on("GET", "/api/v1/generations", jsonResponse(200, { items: [generation({ status: "running", progress: 40 })], next_cursor: null }));
    const page = await service.list({ kind: "image" });
    assert.equal(page.items[0].progress, 40);
    assert.match(fake.calls[0].url, /\?kind=image&limit=20$/);

    fake.on("POST", "/api/v1/generations", (call) => jsonResponse(201, generation({ prompt: call.body.prompt })));
    const created = await service.createImage({ kind: "image", prompt: "Dunes", parameters: { seed: 1 } });
    assert.equal(created.prompt, "Dunes");
    assert.deepEqual(fake.calls[1].body, { kind: "image", prompt: "Dunes", parameters: { seed: 1 } });
    assert.equal(fake.calls[1].headers["Idempotency-Key"], undefined, "not allowed by the backend's CORS policy");

    fake.on("POST", generationPaths.cancel(GEN_ID), jsonResponse(200, generation({ status: "cancelled" })));
    assert.equal((await service.cancel(GEN_ID)).status, "cancelled");
  });

  it("describes the errors without inventing anything", async () => {
    const { fake, service } = await setup();
    fake.on("POST", "/api/v1/generations", errorResponse(503, "generation_engine_unavailable", "No generation engine is configured on this server."));
    let failure;
    await service.createImage({ kind: "image", prompt: "x" }).catch((error) => (failure = error));
    const described = describeGenerationError(failure, "create");
    assert.equal(described.engineUnavailable, true);
    assert.match(described.message, /pas disponible sur ce serveur/);

    const notCancellable = describeGenerationError(new ApiError("http", "x", { status: 409, code: "generation_not_cancellable" }), "cancel");
    assert.match(notCancellable.message, /déjà terminée/);
    const invalid = describeGenerationError(
      new ApiError("http", "x", { status: 422, code: "validation_error", details: [{ location: ["body", "image", "parameters", "width"], message: "Input should be a multiple of 8" }] }),
      "create",
    );
    assert.deepEqual(invalid.fieldErrors, { width: "Input should be a multiple of 8" });
    assert.match(describeGenerationError(new ApiError("network", "x"), "list").message, /Impossible de joindre le serveur\. Vérifie ta connexion et ré/);
    assert.equal(describeGenerationError(new ApiError("http", "x", { status: 401, code: "unauthorized" }), "list").sessionEnded, true);
  });
});
