import { expect, test, type Page, type Route } from "@playwright/test";
import { backendUrl } from "./support/mock-accounts-api";
import { generationItem, mockGenerationApi } from "./support/mock-generation-api";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";

/**
 * AI Generation Studio with the providers, batch and presets endpoints mocked at
 * the browser level (these mocks exist only in the tests): the multi-model panel,
 * variations, reference images, presets and the gallery. Without a model the page
 * explains how to configure one locally and offers no generation button.
 */
const route = "/image-generation";
const frontendOrigin = `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`;
const cors = {
  "Access-Control-Allow-Origin": frontendOrigin,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match",
};

type Provider = Record<string, unknown>;

function provider(name: string, overrides: Provider = {}): Provider {
  return {
    name,
    label: { a1111: "AUTOMATIC1111 / SD WebUI (local)", comfyui: "ComfyUI (local)", ollama: "Ollama (LLM local)", openai_compatible: "API compatible OpenAI (clé du propriétaire)" }[name],
    location: name === "openai_compatible" ? "remote" : "local",
    capabilities: name === "ollama" ? ["text"] : ["image_to_image", "text_to_image"],
    status: "not_configured",
    message: "Non configuré sur ce serveur.",
    quality: null,
    cost: null,
    setup: [`GENERATION_${name.toUpperCase()}_URL`],
    note: `Note for ${name}.`,
    ...overrides,
  };
}

async function setup(page: Page, { kinds = [] as ("image" | "video")[], providers = [] as Provider[], media = [] as ReturnType<typeof mediaItem>[], items = [] as ReturnType<typeof generationItem>[] } = {}) {
  const generation = await mockGenerationApi(page, { kinds, items });
  await mockMediaApi(page, { fallbackOthers: true, items: media });
  const calls: { method: string; path: string; body: unknown }[] = [];
  const presets: Record<string, unknown>[] = [];
  const json = (r: Route, status: number, body?: unknown) => r.fulfill({ status, headers: cors, contentType: "application/json", body: body === undefined ? "" : JSON.stringify(body) });
  await page.route(`${backendUrl}/api/v1/generations/providers`, (r) =>
    r.request().method() === "OPTIONS"
      ? r.fulfill({ status: 204, headers: cors })
      : json(r, 200, { providers, selection: "cost", order: [], quota: { limit: 50, used: 1, remaining: 49 } }),
  );
  await page.route(`${backendUrl}/api/v1/generations/batch`, (r) => {
    if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    const body = r.request().postDataJSON();
    calls.push({ method: "POST", path: "/batch", body });
    const now = new Date().toISOString();
    const batchItems = Array.from({ length: body.count }, (_, index) =>
      generationItem(700 + index, { prompt: body.request.prompt, status: "queued", progress: 0, engine: "auto", parameters: { seed: 10 + index }, created_at: now, updated_at: now }),
    );
    return json(r, 201, { batch_id: "cccccccc-0000-4000-8000-000000000001", items: batchItems });
  });
  await page.route(`${backendUrl}/api/v1/generation-presets**`, (r) => {
    const request = r.request();
    if (request.method() === "OPTIONS") return r.fulfill({ status: 204, headers: cors });
    if (request.method() === "GET") return json(r, 200, { items: presets });
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      calls.push({ method: "POST", path: "/presets", body });
      const preset = { id: `p${presets.length + 1}`, kind: "image", created_at: "2026-12-07T10:00:00Z", updated_at: "2026-12-07T10:00:00Z", ...body };
      presets.push(preset);
      return json(r, 201, preset);
    }
    return json(r, 204);
  });
  return { generation, calls };
}

test("no model configured: explains how to configure one locally, no generation button", async ({ page }) => {
  await setup(page, { providers: ["a1111", "comfyui", "ollama", "openai_compatible"].map((name) => provider(name)) });
  await page.goto(route);
  await expect(page.getByRole("heading", { level: 1, name: "Génération d'images" })).toBeVisible();
  const unavailable = page.getByTestId("generation-unavailable");
  await expect(unavailable).toContainText("La génération d'images n'est pas disponible sur ce serveur");
  const steps = page.getByTestId("generation-setup");
  await expect(steps).toContainText("ComfyUI (local)");
  await expect(steps).toContainText("GENERATION_A1111_URL=");
  await expect(steps).not.toContainText("Ollama");
  await expect(page.getByRole("button", { name: /^Générer/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Vérifier à nouveau" })).toBeVisible();
});

test("with models: provider panel, variations as a batch, preferred model", async ({ page }) => {
  const { generation, calls } = await setup(page, {
    kinds: ["image"],
    providers: [provider("a1111", { status: "available", cost: 0, quality: 3 }), provider("comfyui", { status: "available", cost: 0, quality: 3 }), provider("ollama")],
  });
  await page.goto(route);
  const panel = page.getByTestId("providers-panel");
  await expect(panel).toContainText("2 disponible(s)");
  await panel.locator("summary").click();
  await expect(panel.getByTestId("provider-row")).toHaveCount(2);
  await expect(panel).toContainText("Gratuit (tourne sur ton serveur)");

  await page.getByLabel("Description", { exact: true }).fill("A lighthouse at dusk");
  await page.getByLabel("Variantes").selectOption("3");
  await page.getByLabel("Modèle").selectOption("comfyui");
  await page.getByRole("button", { name: "Générer 3" }).click();
  await expect(page.getByText("3 variantes demandées.")).toBeVisible();
  expect(calls).toEqual([{ method: "POST", path: "/batch", body: { request: { kind: "image", prompt: "A lighthouse at dusk", parameters: {}, provider: "comfyui" }, count: 3 } }]);
  expect(generation.posts()).toEqual([]);
  await expect(page.getByTestId("generation-item")).toHaveCount(3);
});

test("image to image: picks a reference from the library and sends the strength", async ({ page }) => {
  const { generation } = await setup(page, {
    kinds: ["image"],
    providers: [provider("a1111", { status: "available", cost: 0, quality: 3 })],
    media: [mediaItem(1), mediaItem(2)],
  });
  await page.goto(route);
  await page.getByLabel("Description", { exact: true }).fill("Same scene, in winter");
  await page.getByTestId("reference-options").locator("summary").click();
  await page.getByTestId("reference-picker").locator("label").first().click();
  await expect(page.getByLabel("Image de référence : photo-1.png")).toBeChecked();
  await page.getByLabel("Force").fill("0.35");
  await expect(page.getByTestId("style-picker")).toHaveCount(0);
  await page.getByRole("button", { name: "Générer", exact: true }).click();
  await expect(page.getByText(/Demande envoyée à/)).toBeVisible();
  expect(generation.posts()).toEqual([
    { kind: "image", prompt: "Same scene, in winter", parameters: { strength: 0.35 }, input_media_ids: ["00000000-0000-4000-8000-000000000001"] },
  ]);
});

test("presets: save the current prompt, then apply it; gallery reuses a creation", async ({ page }) => {
  const { calls } = await setup(page, {
    kinds: ["image"],
    providers: [provider("a1111", { status: "available", cost: 0, quality: 3 })],
    media: [mediaItem(9)],
    items: [generationItem(1, { prompt: "A red fox in snow", status: "succeeded", result_media_id: "00000000-0000-4000-8000-000000000009", parameters: { steps: 22 } })],
  });
  await page.goto(route);
  await expect(page.getByTestId("gallery-item")).toHaveCount(1);
  await page.getByRole("button", { name: "Réutiliser la description « A red fox in snow »" }).click();
  await expect(page.getByLabel("Description", { exact: true })).toHaveValue("A red fox in snow");

  await page.getByLabel("Description", { exact: true }).fill("Moody portrait, low key");
  await page.getByTestId("presets").locator("summary").click();
  await page.getByLabel("Nom du préréglage").fill("Moody");
  await page.getByRole("button", { name: "Enregistrer le préréglage" }).click();
  await expect(page.getByText("Préréglage « Moody » enregistré.")).toBeVisible();
  expect(calls.at(-1)).toEqual({ method: "POST", path: "/presets", body: { name: "Moody", kind: "image", prompt: "Moody portrait, low key", parameters: { steps: 22 } } });

  await page.getByLabel("Description", { exact: true }).fill("Something else");
  await page.getByRole("button", { name: "Utiliser le préréglage Moody" }).click();
  await expect(page.getByLabel("Description", { exact: true })).toHaveValue("Moody portrait, low key");
});

test("studio controls are at least 44 px and fit an iPhone-size viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page, { kinds: ["image"], providers: [provider("a1111", { status: "available", cost: 0 }), provider("comfyui", { status: "available", cost: 0 })] });
  await page.goto(route);
  await expect(page.getByLabel("Variantes")).toBeVisible();
  for (const locator of [page.getByLabel("Variantes"), page.getByLabel("Modèle"), page.getByRole("button", { name: "Générer", exact: true })]) {
    expect((await locator.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
