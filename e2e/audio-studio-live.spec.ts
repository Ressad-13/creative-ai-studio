import { execFileSync } from "node:child_process";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { toneWav } from "./support/wav";

/**
 * Audio Studio against the real backend, database, storage and worker (no
 * mocked route): sign-up -> new audio project -> upload a real WAV from the
 * editor (the worker makes it ready) -> audio.source -> the recording is
 * decoded by the browser -> gain, trim and a region are committed as audio.*
 * operations -> GET audio-state reflects them -> undo/redo through the API.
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

test("an audio project is edited through the real API: source, gain, trim, region, undo and redo", async ({ page, request }, testInfo) => {
  test.setTimeout(150_000);
  const probe = await request.get(`${apiUrl}/api/v1/projects`);
  test.skip(probe.status() === 503, "backend without database");
  test.skip(!externalWorker && !workerDatabaseUrl, "set E2E_WORKER_DATABASE_URL (or DATABASE_URL), or E2E_EXTERNAL_WORKER=1");

  const email = `audio-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(email);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  await page.goto("/audio-studio");
  await page.getByLabel("Nom").fill("Live audio");
  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Live audio" })).toBeVisible();
  const projectId = new URL(page.url()).pathname.split("/").at(-1)!;

  let token = "";
  page.on("request", (sent) => {
    const header = sent.headers().authorization;
    if (header?.startsWith("Bearer ")) token = header.slice(7);
  });
  const audioState = async () => {
    const response = await request.get(`${apiUrl}/api/v1/projects/${projectId}/audio-state`, { headers: { Authorization: `Bearer ${token}` } });
    expect(response.status()).toBe(200);
    return response.json();
  };

  await page.getByLabel("Importer un enregistrement").setInputFiles({ name: "live.wav", mimeType: "audio/wav", buffer: toneWav({ seconds: 2, toneSeconds: 1 }) });
  const playhead = page.getByTestId("playhead");
  await expect
    .poll(
      async () => {
        runWorker();
        return playhead.isVisible();
      },
      { timeout: 60_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);
  await expect(playhead).toHaveText(/\/ 0:02\.00$/);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  expect((await audioState()).source_media_id).toMatch(/^[0-9a-f-]{36}$/);

  await page.getByLabel("Gain", { exact: true }).fill("-3");
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Gain -3.0 dB");
  const trimStart = page.getByRole("slider", { name: "Couper le début" });
  await trimStart.focus();
  await trimStart.press("Shift+ArrowRight");
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(async () => (await audioState()).trim).toEqual({ in_ms: 200, out_ms: null });
  expect((await audioState()).gain_db).toBe(-3);

  const surface = page.getByRole("group", { name: /^Forme d'onde/ });
  const box = (await surface.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("tab", { name: "Régions" }).click();
  await page.getByRole("button", { name: "Ajouter une région depuis la sélection" }).click();
  await page.getByLabel("Nom de Région 1").fill("Chorus");
  await page.getByLabel("Nom de Région 1").press("Enter");
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(async () => (await audioState()).regions.map((region: { label: string | null }) => region.label)).toEqual(["Chorus"]);

  // The region and its label were committed within the debounce: one merged audio.region_set, undone at once.
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("Annulé", { exact: true })).toBeVisible();
  await expect.poll(async () => (await audioState()).regions).toEqual([]);
  await page.getByRole("button", { name: "Rétablir" }).click();
  await expect(page.getByText("Rétabli", { exact: true })).toBeVisible();
  await expect.poll(async () => (await audioState()).regions.map((region: { label: string | null }) => region.label)).toEqual(["Chorus"]);
});
