import { execFileSync } from "node:child_process";
import path from "node:path";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

/**
 * Video Studio against the real backend, database, storage and worker (no
 * mocked route): sign-up -> new video project -> upload a real WebM from the
 * editor (the worker makes it ready) -> video.clip_add -> the length is read
 * from the video metadata (the server does not decode video) -> split at the
 * playhead and mute as video.* operations -> GET video-state reflects them ->
 * undo/redo through the API.
 *
 * The page's Content-Security-Policy allows media from the API origin
 * (media-src in src/config/security-headers.ts), so the <video> element loads
 * the signed file URL with the real policy.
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


test("a video project is edited through the real API: add, split, mute, undo and redo", async ({ page, request }, testInfo) => {
  test.setTimeout(150_000);
  const probe = await request.get(`${apiUrl}/api/v1/projects`);
  test.skip(probe.status() === 503, "backend without database");
  test.skip(!externalWorker && !workerDatabaseUrl, "set E2E_WORKER_DATABASE_URL (or DATABASE_URL), or E2E_EXTERNAL_WORKER=1");

  const email = `video-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(email);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  await page.goto("/video-studio");
  await page.getByLabel("Nom").fill("Live video");
  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Live video" })).toBeVisible();
  const projectId = new URL(page.url()).pathname.split("/").at(-1)!;

  let token = "";
  page.on("request", (sent) => {
    const header = sent.headers().authorization;
    if (header?.startsWith("Bearer ")) token = header.slice(7);
  });
  const videoState = async () => {
    const response = await request.get(`${apiUrl}/api/v1/projects/${projectId}/video-state`, { headers: { Authorization: `Bearer ${token}` } });
    expect(response.status()).toBe(200);
    return response.json();
  };

  const file = readFileSync(path.join(__dirname, "fixtures", "clip-red-2s.webm"));
  await page.getByLabel("Importer une vidéo").setInputFiles({ name: "live.webm", mimeType: "video/webm", buffer: file });
  const clips = page.getByTestId("timeline-clip");
  await expect
    .poll(
      async () => {
        runWorker();
        return clips.count();
      },
      { timeout: 60_000, intervals: [500, 1000, 2000] },
    )
    .toBe(1);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  // The server stores no length for video; the browser read it from the metadata.
  await expect(page.getByTestId("clip-length")).toContainText("0:02.0");
  const added = await videoState();
  expect(added.clips).toHaveLength(1);
  expect(added.clips[0]).toMatchObject({ track: 0, start_ms: 0, in_ms: 0, out_ms: null, duration_ms: null });

  await page.getByTestId("timeline-ruler").click({ position: { x: 40, y: 10 } });
  await clips.first().click();
  await page.getByRole("button", { name: "Couper", exact: true }).click();
  await expect(clips).toHaveCount(2);
  await page.getByRole("button", { name: "Couper le son", exact: true }).click();
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(async () => (await videoState()).clips.map((clip: { in_ms: number; muted: boolean }) => [clip.in_ms, clip.muted])).toEqual([
    [0, false],
    [1000, true],
  ]);
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Clip coupé à 0:01.0 de la source");

  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("Annulé", { exact: true })).toBeVisible();
  await expect.poll(async () => (await videoState()).clips[1]?.muted).toBe(false);
  await page.getByRole("button", { name: "Rétablir" }).click();
  await expect(page.getByText("Rétabli", { exact: true })).toBeVisible();
  await expect.poll(async () => (await videoState()).clips[1]?.muted).toBe(true);
});
