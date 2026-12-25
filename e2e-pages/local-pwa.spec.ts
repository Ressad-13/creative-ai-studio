import { expect, test, type Page } from "@playwright/test";
import { gradientPng } from "../e2e/support/png";

/*
 * The GitHub Pages build works with no server: the FastAPI backend runs on the
 * device (Pyodide), data stays in the browser storage and survives a reload.
 */
const BASE = "/creative-ai-studio";
const password = "a-long-device-password-42";

async function openApp(page: Page, path = "/") {
  await page.goto(`${BASE}${path}`);
  // First visit: the page reloads once the service worker controls it.
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 60_000 });
  await page.waitForLoadState("load");
  await expect(page.getByTestId("local-runtime-status")).toHaveCount(0, { timeout: 180_000 });
}

test("sign up, upload a photo, edit it and find everything again after a reload", async ({ page }) => {
  await openApp(page);
  const health = await page.evaluate(async (base) => (await fetch(`${base}/__api/health`)).json(), BASE);
  expect(health.checks.database.status).toBe("ok");
  expect(health.status).toBe("ok");

  await page.goto(`${BASE}/account/sign-up/`);
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(`me-${Date.now()}@device.example`);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings\/?$/, { timeout: 60_000 });

  await page.goto(`${BASE}/media-library/`);
  await expect(page.getByText(/^Aucun fichier pour l'instant\./)).toBeVisible({ timeout: 60_000 });
  await page.getByLabel("Choisir des fichiers").setInputFiles({ name: "gradient.png", mimeType: "image/png", buffer: gradientPng(96, 64) });
  const row = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name: "gradient.png" });
  await expect(row.getByText("Envoyé avec miniature.")).toBeVisible({ timeout: 90_000 });

  // Photo Studio: a project, a photo, an edit; then the project URL opened directly
  // (one prerendered page serves every project through the service worker).
  await page.goto(`${BASE}/photo-studio/`);
  await page.getByLabel("Nom").fill("Device photo");
  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Device photo" })).toBeVisible({ timeout: 60_000 });
  const projectUrl = page.url();
  expect(projectUrl).toMatch(/\/photo-studio\/[0-9a-f-]{36}\/?$/);
  await page.getByLabel("Importer une photo").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: gradientPng(120, 80) });
  const canvas = page.getByTestId("photo-viewer").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 90_000 });
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width)).toBe(120);
  await page.getByLabel("Exposition").fill("0.75");
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Exposition +0.75 EV");
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré", { timeout: 30_000 });

  await openApp(page, new URL(projectUrl).pathname.slice(BASE.length));
  await expect(page.getByRole("heading", { level: 1, name: "Device photo" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Exposition +0.75 EV", { timeout: 60_000 });

  // Everything is still there after a reload (browser storage).
  await openApp(page, "/media-library/");
  await expect(page.getByText("gradient.png").first()).toBeVisible({ timeout: 60_000 });
});

test("the home tiles open the studio lists, not the shared project page", async ({ page }) => {
  // Regression: the worker took the list page's route files (/<studio>/__next.*.txt) for a
  // project id and served the editor with the placeholder id "_" (422 from the API).
  const refused: string[] = [];
  page.on("response", (response) => {
    if (response.url().includes("/__api/") && response.status() === 422) refused.push(response.url());
  });
  await openApp(page);
  for (const [tile, heading] of [["Photo", "Studio photo"], ["Vidéo", "Studio vidéo"], ["Audio", "Studio audio"]]) {
    await page.goto(`${BASE}/`);
    await page.getByRole("link", { name: tile, exact: true }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: heading })).toBeVisible({ timeout: 60_000 });
    expect(new URL(page.url()).pathname).not.toMatch(/\/_\/?$/);
    await expect(page.getByText("Le projet n'a pas pu être chargé")).toHaveCount(0);
  }
  expect(refused).toEqual([]);
});

test("once loaded, the app and its engine start without a connection", async ({ page, context }) => {
  await openApp(page);
  // Second launch fills the caches of the engine files fetched by the worker.
  await openApp(page);
  await context.setOffline(true);
  await page.reload();
  await page.waitForLoadState("load");
  await expect(page.getByTestId("local-runtime-status")).toHaveCount(0, { timeout: 180_000 });
  const health = await page.evaluate(async (base) => (await fetch(`${base}/__api/health`)).status, BASE);
  expect(health).toBe(200);
  await context.setOffline(false);
});

test("the assistant answers through the user's own AI service key, saved on the device only", async ({ page, context }) => {
  // Stand-in for an OpenAI-compatible service: the device engine calls it straight from the browser.
  const seen: { path: string; auth: string | undefined; body: unknown }[] = [];
  await context.route("https://ai.example.test/v1/**", async (route) => {
    const request = route.request();
    const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type", "Access-Control-Allow-Methods": "GET, POST" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(request.url()).pathname;
    seen.push({ path, auth: request.headers()["authorization"], body: request.postDataJSON?.() ?? null });
    if (path.endsWith("/models")) return route.fulfill({ status: 200, headers: cors, contentType: "application/json", body: JSON.stringify({ data: [{ id: "free-chat" }] }) });
    return route.fulfill({
      status: 200,
      headers: cors,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Bonjour from your own service." } }] }),
    });
  });
  await openApp(page);
  await page.goto(`${BASE}/account/sign-up/`);
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(`ai-${Date.now()}@device.example`);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings\/?$/, { timeout: 60_000 });

  await page.goto(`${BASE}/ai-assistant/`);
  const settings = page.getByTestId("device-ai-settings");
  await expect(settings).toBeVisible({ timeout: 60_000 });
  await settings.getByLabel("Service").selectOption("other");
  await settings.getByLabel("Adresse de l'API").fill("https://ai.example.test/v1");
  await settings.getByLabel("Clé API").fill("my-free-key");
  await settings.getByRole("button", { name: "Voir les modèles de cette clé" }).click();
  await settings.getByLabel("Modèle pour l'assistant").selectOption("free-chat");
  await settings.getByRole("button", { name: "Enregistrer sur cet appareil" }).click();
  // Saved: the assistant is now available and the setup form gives way to it.
  await expect(page.getByRole("button", { name: "Début" })).toBeVisible({ timeout: 60_000 });
  // The page never gets the key back.
  const stored = await page.evaluate(async (base) => (await fetch(`${base}/__api/__device/ai`)).json(), BASE);
  expect(stored).toMatchObject({ configured: true, has_key: true, chat_model: "free-chat" });
  expect(JSON.stringify(stored)).not.toContain("my-free-key");

  await page.reload();
  await page.getByRole("button", { name: "Début" }).click({ timeout: 60_000 });
  await page.getByLabel("Message", { exact: true }).fill("Plan a portrait series");
  await page.getByRole("button", { name: "Envoyer" }).click();
  await expect(page.getByTestId("message-assistant")).toContainText("Bonjour from your own service.", { timeout: 60_000 });
  const chat = seen.find((call) => call.path.endsWith("/chat/completions"));
  expect(chat?.auth).toBe("Bearer my-free-key");
  expect(JSON.stringify(chat?.body)).toContain("Plan a portrait series");
});
