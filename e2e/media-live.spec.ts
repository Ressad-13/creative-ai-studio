import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { gradientPng } from "./support/png";

/**
 * Media library end to end against the real backend, database and storage
 * (no mocked route): sign-up -> upload a real PNG made in the test (chunked
 * PUT to the signed URL, complete) -> the thumbnail job is run by the real
 * worker (or, with E2E_EXTERNAL_WORKER=1, a deployed worker such as the CI Compose
 * service) -> the thumbnail appears -> download -> delete.
 *
 * Needs a backend with DATABASE_URL and the migrations applied; without a
 * database the backend answers 503 and the test is skipped. The worker is run
 * from backend/ with its own explicit DATABASE_URL: E2E_WORKER_DATABASE_URL
 * (or DATABASE_URL), and E2E_MEDIA_STORAGE_PATH when the API was started with
 * a MEDIA_STORAGE_PATH other than the default.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const workerDatabaseUrl = process.env.E2E_WORKER_DATABASE_URL ?? process.env.DATABASE_URL;
// E2E_EXTERNAL_WORKER=1: a deployed worker (the Docker Compose service in CI) runs the
// jobs, so the test only waits for the result and never runs the worker code itself.
const externalWorker = process.env.E2E_EXTERNAL_WORKER === "1";
const password = "correct horse battery";

const WORKER_SCRIPT = `
from app.core.config import get_settings
from app.core.database import Database
from app.models import load_all_models
from app.workers.jobs import run_once
load_all_models()  # every table must be known before the first flush (media -> users)
settings = get_settings()
database = Database(settings.database_url)
count = 0
while run_once(database, settings) is not None:
    count += 1
database.dispose()
print(count)
`;

/** Runs every due job once with the real worker code; returns how many ran. */
function runWorker(): number {
  if (externalWorker) return 0;
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: workerDatabaseUrl };
  if (process.env.E2E_MEDIA_STORAGE_PATH) env.MEDIA_STORAGE_PATH = process.env.E2E_MEDIA_STORAGE_PATH;
  const output = execFileSync(".venv/bin/python", ["-c", WORKER_SCRIPT], {
    cwd: path.join(process.cwd(), "backend"),
    env,
    encoding: "utf8",
    timeout: 60_000,
  });
  return Number.parseInt(output.trim().split("\n").at(-1) ?? "0", 10);
}

test("a real image is uploaded, gets a thumbnail from the worker, is downloaded and deleted", async ({
  page,
  browserName,
  request,
}, testInfo) => {
  test.setTimeout(120_000);
  const probe = await request.get(`${apiUrl}/api/v1/media`);
  test.skip(probe.status() === 503, "backend without database");
  test.skip(
    !externalWorker && !workerDatabaseUrl,
    "set E2E_WORKER_DATABASE_URL (or DATABASE_URL) so the test can run the worker, or E2E_EXTERNAL_WORKER=1",
  );

  const email = `media-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(email);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  await page.goto("/media-library");
  await expect(page.getByText("Aucun fichier pour l'instant. Importe une photo, une vidéo ou un son pour commencer ta bibliothèque.")).toBeVisible();

  const filename = `gradient-${testInfo.project.name}.png`;
  const png = gradientPng(96, 64);
  await page.getByLabel("Choisir des fichiers").setInputFiles({ name: filename, mimeType: "image/png", buffer: png });

  const row = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name: filename });
  // Uploaded and verified by the server: the thumbnail job is queued.
  await expect(row.getByText("Création de la miniature", { exact: true })).toBeVisible({ timeout: 30_000 });

  // The real worker makes the thumbnail (other tests' jobs may run too).
  await expect
    .poll(
      async () => {
        runWorker();
        return row.getByText("Envoyé avec miniature.").isVisible();
      },
      { timeout: 60_000, intervals: [500, 1000, 2000] },
    )
    .toBe(true);

  const card = page.getByRole("list", { name: "Fichiers" }).getByRole("button", { name: new RegExp(`^${filename.replace(".", "\\.")}, Ready`) });
  await expect(card).toBeVisible();
  await expect(card.locator("img")).toHaveAttribute("src", /^blob:/);
  // The thumbnail really decoded (a JPEG made by the worker from the PNG).
  await expect.poll(() => card.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  await card.click();
  const dialog = page.getByRole("dialog", { name: filename });
  await expect(dialog.getByText("96 × 64 px")).toBeVisible();
  if (browserName === "webkit") {
    // Playwright's WebKit iPhone profile emits no "download" event and the page loses its
    // content after the click (a real iPhone is a manual check). The signed link the app
    // received is fetched instead, checking the bytes and the attachment header.
    const linkResponse = page.waitForResponse((r) => /\/api\/v1\/media\/[^/]+\/download$/.test(new URL(r.url()).pathname));
    await dialog.getByRole("button", { name: "Télécharger" }).click();
    const { url } = (await (await linkResponse).json()) as { url: string };
    const file = await request.get(url);
    expect(file.status()).toBe(200);
    expect(file.headers()["content-disposition"]).toContain(`filename="${filename}"`);
    expect((await file.body()).equals(png)).toBe(true);
    await page.goto("/media-library");
    await card.click();
    await expect(dialog).toBeVisible();
  } else {
    const downloadEvent = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Télécharger" }).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toBe(filename);
    expect(readFileSync((await download.path())!).equals(png)).toBe(true);
  }

  await dialog.getByRole("button", { name: "Supprimer", exact: true }).click();
  await dialog.getByRole("button", { name: "Supprimer définitivement" }).click();
  await expect(dialog).toBeHidden();
  await expect(card).toHaveCount(0);

  await page.reload();
  await expect(page.getByText("Aucun fichier pour l'instant. Importe une photo, une vidéo ou un son pour commencer ta bibliothèque.")).toBeVisible();
});
