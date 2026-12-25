import { expect, test, type Page } from "@playwright/test";
import { backendUrl } from "./support/mock-accounts-api";
import { mockMediaApi } from "./support/mock-media-api";
import { generationItem, mockGenerationApi } from "./support/mock-generation-api";

/**
 * Image Generation page with the generation API mocked at the browser level
 * (support/mock-generation-api.ts): without an engine (the server default) the
 * page says so and offers no form; with an engine, the form is validated like
 * the backend, the request is sent, and the list shows the statuses the API
 * reports (nothing is simulated), with cancellation.
 */
const route = "/image-generation";
const presetCors = {
  "Access-Control-Allow-Origin": `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`,
  "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, If-Match",
};

async function setup(page: Page, options: Parameters<typeof mockGenerationApi>[1] = {}) {
  const generation = await mockGenerationApi(page, options);
  await mockMediaApi(page, { fallbackOthers: true });
  // The form's presets bar must not reach the real backend with the mocked session.
  await page.route(`${backendUrl}/api/v1/generation-presets**`, (route) =>
    route.request().method() === "OPTIONS"
      ? route.fulfill({ status: 204, headers: presetCors })
      : route.fulfill({ status: 200, headers: presetCors, contentType: "application/json", body: JSON.stringify({ items: [] }) }),
  );
  return generation;
}

test("without an engine: says image generation is not available and shows no form", async ({ page }) => {
  const api = await setup(page, { kinds: [] });
  await page.goto(route);
  await expect(page.getByRole("heading", { level: 1, name: "Génération d'images" })).toBeVisible();
  await expect(page.getByTestId("generation-unavailable")).toContainText("La génération d'images n'est pas disponible sur ce serveur");
  await expect(page.getByRole("form", { name: "Demande de génération d'image" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Générer" })).toHaveCount(0);
  await expect(page.getByText("Aucune génération d'image pour l'instant.")).toBeVisible();
  expect(api.posts()).toEqual([]);
  expect(api.requests.some((call) => call.path === "/api/v1/generations/engines")).toBe(true);
});

test("an engine that only makes videos does not enable the image form", async ({ page }) => {
  await setup(page, { kinds: ["video"] });
  await page.goto(route);
  await expect(page.getByTestId("generation-unavailable")).toBeVisible();
  await expect(page.getByRole("button", { name: "Générer" })).toHaveCount(0);
});

test("with an engine: validates like the backend, then sends the request", async ({ page }) => {
  const api = await setup(page, { kinds: ["image"] });
  await page.goto(route);
  await expect(page.getByText("Moteur de ce serveur : test-engine")).toBeVisible();
  await page.getByRole("button", { name: "Générer" }).click();
  await expect(page.getByLabel("Description", { exact: true })).toHaveAccessibleDescription(/Décris l'image à générer\./);
  expect(api.posts()).toEqual([]);

  await page.getByLabel("Description", { exact: true }).fill("  A lighthouse at dusk, oil painting  ");
  await page.getByLabel("Largeur × hauteur").check();
  await page.getByLabel("Largeur (px)").fill("1000");
  await page.getByText("Plus d'options").click();
  await page.getByLabel("Graine").fill("-3");
  await page.getByRole("button", { name: "Générer" }).click();
  await expect(page.getByLabel("Largeur (px)")).toHaveAccessibleDescription(/, multiple de 8/);
  await expect(page.getByLabel("Graine")).toHaveAccessibleDescription(/de 0 à 4294967295/);
  expect(api.posts()).toEqual([]);

  await page.getByLabel("Largeur (px)").fill("1024");
  await page.getByLabel("Hauteur (px)").fill("576");
  await page.getByLabel("Graine").fill("42");
  await page.getByLabel("Étapes").fill("30");
  await page.getByRole("button", { name: "Générer" }).click();
  await expect(page.getByText("Demande envoyée à test-engine.")).toBeVisible();
  expect(api.posts()).toEqual([
    { kind: "image", prompt: "A lighthouse at dusk, oil painting", parameters: { width: 1024, height: 576, steps: 30, seed: 42 } },
  ]);
  const item = page.getByTestId("generation-item").first();
  await expect(item).toContainText("En file d'attente");
  await expect(item).toContainText("A lighthouse at dusk, oil painting");
});

test("shows the statuses reported by the API and cancels an active generation", async ({ page }) => {
  const running = generationItem(1, { prompt: "Dunes at noon", status: "running", progress: 40 });
  const api = await setup(page, {
    kinds: ["image"],
    items: [
      running,
      generationItem(2, { prompt: "A red fox", status: "succeeded", result_media_id: "00000000-0000-4000-8000-000000000009" }),
      generationItem(3, { prompt: "A storm", status: "failed", progress: 0, error: { code: "engine_error", message: "The engine ran out of memory." } }),
    ],
  });
  await page.goto(route);
  const items = page.getByTestId("generation-item");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("En cours");
  await expect(items.nth(0)).toContainText("40 % (indiqué par le moteur)");
  await expect(items.nth(1)).toContainText("Réussie");
  await expect(items.nth(1).getByRole("link", { name: "Enregistrée dans ta bibliothèque" })).toBeVisible();
  await expect(items.nth(2)).toContainText("The engine ran out of memory.");
  await expect(items.nth(1).getByRole("button", { name: /Annuler/ })).toHaveCount(0);

  // The page re-reads the active generation: a change made by the engine appears.
  api.advance(running.id, { progress: 70 });
  await expect(items.nth(0)).toContainText("70 % (indiqué par le moteur)", { timeout: 10_000 });

  await items.nth(0).getByRole("button", { name: /Annuler la génération «/ }).click();
  await expect(items.nth(0)).toContainText("Annulé");
  expect(api.requests.some((call) => call.method === "POST" && call.path === `/api/v1/generations/${running.id}/cancel`)).toBe(true);
});

test("a server that loses its engine answers 503: the page says so and re-checks", async ({ page }) => {
  const api = await setup(page, { kinds: ["image"] });
  await page.goto(route);
  await page.getByLabel("Description", { exact: true }).fill("A quiet harbour");
  await page.route("**/api/v1/generations", (request) =>
    request.request().method() === "POST"
      ? request.fulfill({
          status: 503,
          headers: { "Access-Control-Allow-Origin": `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}` },
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "generation_engine_unavailable", message: "Aucun moteur de génération n'est configuré sur ce serveur." } }),
        })
      : request.fallback(),
  );
  await page.getByRole("button", { name: "Générer" }).click();
  const engineChecks = () => api.requests.filter((call) => call.path === "/api/v1/generations/engines").length;
  await expect.poll(engineChecks).toBe(2);
  await expect(page.getByTestId("generation-item")).toHaveCount(0);
});

test("controls are at least 44 px and the page fits the viewport", async ({ page }) => {
  await setup(page, { kinds: ["image"], items: [generationItem(1, { status: "queued", progress: 0 })] });
  await page.goto(route);
  for (const name of ["Générer", "Actualiser"]) {
    expect((await page.getByRole("button", { name, exact: true }).boundingBox())?.height ?? 0, name).toBeGreaterThanOrEqual(44);
  }
  expect((await page.getByRole("button", { name: /Annuler la génération «/ }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect((await page.getByLabel("Valeur par défaut du moteur").boundingBox())?.height ?? 0).toBeGreaterThan(0);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
