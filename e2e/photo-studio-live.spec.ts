import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { gradientPng } from "./support/png";

/**
 * Photo Studio against the real backend, database, storage and worker (no
 * mocked route): sign-up -> new photo project -> upload a real PNG from the
 * editor (the worker makes it ready) -> photo.source -> the original is
 * decoded -> exposure and rotation are committed as photo.* operations ->
 * GET photo-state reflects them -> undo/redo through the API.
 *
 * Needs a backend with DATABASE_URL and the migrations applied (skipped
 * otherwise) and E2E_WORKER_DATABASE_URL or DATABASE_URL to run the worker
 * (or E2E_EXTERNAL_WORKER=1), like e2e/media-live.spec.ts.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const workerDatabaseUrl = process.env.E2E_WORKER_DATABASE_URL ?? process.env.DATABASE_URL;
const externalWorker = process.env.E2E_EXTERNAL_WORKER === "1";
const password = "correct horse battery";

const WORKER_SCRIPT = `
from app.core.config import get_settings
from app.core.database import Database
from app.models import load_all_models
from app.workers.jobs import run_once
load_all_models()
settings = get_settings()
database = Database(settings.database_url)
while run_once(database, settings) is not None:
    pass
database.dispose()
`;

function runWorker() {
  if (externalWorker) return;
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: workerDatabaseUrl };
  if (process.env.E2E_MEDIA_STORAGE_PATH) env.MEDIA_STORAGE_PATH = process.env.E2E_MEDIA_STORAGE_PATH;
  execFileSync(".venv/bin/python", ["-c", WORKER_SCRIPT], { cwd: path.join(process.cwd(), "backend"), env, timeout: 60_000 });
}

test("a photo project is edited through the real API: source, adjust, rotate, undo and redo", async ({ page, request }, testInfo) => {
  test.setTimeout(150_000);
  const probe = await request.get(`${apiUrl}/api/v1/projects`);
  test.skip(probe.status() === 503, "backend without database");
  test.skip(!externalWorker && !workerDatabaseUrl, "set E2E_WORKER_DATABASE_URL (or DATABASE_URL), or E2E_EXTERNAL_WORKER=1");

  const email = `photo-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(email);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  await page.goto("/photo-studio");
  await page.getByLabel("Nom").fill("Live photo");
  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Live photo" })).toBeVisible();
  const projectId = new URL(page.url()).pathname.split("/").at(-1)!;

  // Captures the bearer token the app uses, to read the photo state directly.
  let token = "";
  page.on("request", (sent) => {
    const header = sent.headers().authorization;
    if (header?.startsWith("Bearer ")) token = header.slice(7);
  });
  const photoState = async () => {
    const response = await request.get(`${apiUrl}/api/v1/projects/${projectId}/photo-state`, { headers: { Authorization: `Bearer ${token}` } });
    expect(response.status()).toBe(200);
    return response.json();
  };

  await page.getByLabel("Importer une photo").setInputFiles({ name: "live.png", mimeType: "image/png", buffer: gradientPng(120, 80) });
  const canvas = page.getByTestId("photo-viewer").locator("canvas");
  await expect
    .poll(
      async () => {
        runWorker();
        return canvas.isVisible();
      },
      { timeout: 60_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width)).toBe(120);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  expect((await photoState()).source_media_id).toMatch(/^[0-9a-f-]{36}$/);

  await page.getByLabel("Exposition").fill("0.75");
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Exposition +0.75 EV");
  await page.getByRole("tab", { name: "Rotation" }).click();
  await page.getByRole("button", { name: "Pivoter à droite" }).click();
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width)).toBe(80);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(async () => (await photoState()).rotation.quarter_turns).toBe(1);
  expect((await photoState()).adjust.exposure).toBe(0.75);

  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("Annulé", { exact: true })).toBeVisible();
  await expect.poll(async () => (await photoState()).rotation.quarter_turns).toBe(0);
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width)).toBe(120);
  await page.getByRole("button", { name: "Rétablir" }).click();
  await expect(page.getByText("Rétabli", { exact: true })).toBeVisible();
  await expect.poll(async () => (await photoState()).rotation.quarter_turns).toBe(1);
});
