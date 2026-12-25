import { expect, test } from "@playwright/test";
import { gradientPng } from "./support/png";

/**
 * Resume after a page reload (MED-016) against the real backend, database and
 * storage: a project is created, a real PNG upload into it stops after part of
 * the file (the first chunk is cut to its first bytes and later chunks fail),
 * the page is reloaded, the unfinished upload is listed, a different file is
 * refused, the same file is picked again and the upload completes from the
 * server's received_bytes. The project page then lists the file and the
 * dashboard lists the project. Skipped when the backend has no database (503).
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";
const PART = 1000;

test("an upload stopped by a reload is resumed with the same file and completes", async ({ page, request }, testInfo) => {
  test.setTimeout(120_000);
  const probe = await request.get(`${apiUrl}/api/v1/media`);
  test.skip(probe.status() === 503, "backend without database");

  const email = `resume-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(email);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  // A project to upload into.
  await page.goto("/project-management");
  await page.getByRole("button", { name: "Nouveau projet" }).first().click();
  const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
  await dialog.getByLabel("Nom").fill("Resume trip");
  await dialog.getByRole("button", { name: "Créer le projet" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Resume trip" })).toBeVisible();
  const projectId = page.url().split("/").at(-1)!;
  const mediaSection = page.getByRole("region", { name: "Média" });
  await expect(mediaSection.getByText("Aucun fichier dans ce projet pour l'instant.")).toBeVisible();
  await mediaSection.getByRole("link", { name: "Ajouter des fichiers dans la bibliothèque" }).click();
  await expect(page).toHaveURL(`/media-library?project_id=${projectId}`);
  await expect(page.getByText("Filtré par projet")).toBeVisible();

  const filename = `resume-${testInfo.project.name}.png`;
  const png = gradientPng(160, 120);
  expect(png.length).toBeGreaterThan(PART * 2);

  // First page load: the server really receives only the first PART bytes, then the connection fails.
  let puts = 0;
  await page.route("**/api/v1/media/*/content?*", async (route) => {
    puts += 1;
    if (puts > 1) return route.abort("connectionreset");
    const original = route.request();
    const headers: Record<string, string> = { ...original.headers(), "content-range": `bytes 0-${PART - 1}/${png.length}` };
    delete headers["content-length"];
    // The first PUT starts at byte 0, so its first PART bytes are the file's. (WebKit does
    // not expose a Blob request body to Playwright, so it is taken from the file itself.)
    const response = await route.fetch({ postData: png.subarray(0, PART), headers });
    return route.fulfill({ response });
  });
  await page.getByLabel("Choisir des fichiers").setInputFiles({ name: filename, mimeType: "image/png", buffer: png });
  const uploadRow = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name: filename });
  await expect(uploadRow.getByText("Connexion perdue, nouvel essai", { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(puts).toBeGreaterThanOrEqual(2);
  await page.unroute("**/api/v1/media/*/content?*");

  // Reload: the upload is gone from the page but listed as unfinished.
  await page.reload();
  const pendingRow = page.getByRole("list", { name: "Envois inachevés" }).getByRole("listitem", { name: filename });
  await expect(pendingRow).toBeVisible();
  await expect(pendingRow.getByRole("progressbar")).toHaveAttribute("aria-valuenow", String(Math.round((PART / png.length) * 100)));
  const input = page.getByLabel(`Reprendre l'envoi de ${filename} : choisis le même fichier`);

  // Same name and size, other content: refused, nothing sent.
  const tampered = Buffer.from(png);
  tampered[tampered.length - 20] ^= 0xff;
  await input.setInputFiles({ name: filename, mimeType: "image/png", buffer: tampered });
  await expect(pendingRow.getByRole("alert")).toContainText("Ce fichier a le même nom et la même taille mais un contenu différent (sa somme SHA-256 ne correspond pas). Rien n'a été envoyé : choisis le fichier d'origine.");

  // The right file: continues from the server's received_bytes and completes.
  const contentRanges: string[] = [];
  page.on("request", (sent) => {
    if (sent.method() === "PUT" && sent.url().includes("/content?")) contentRanges.push(sent.headers()["content-range"]);
  });
  await input.setInputFiles({ name: filename, mimeType: "image/png", buffer: png });
  const resumed = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name: filename });
  await expect(resumed).toHaveAttribute("data-phase", /processing|done/, { timeout: 30_000 });
  expect(contentRanges[0]).toBe(`bytes ${PART}-${png.length - 1}/${png.length}`);
  await expect(page.getByRole("list", { name: "Envois inachevés" })).toHaveCount(0);

  // After another reload nothing is unfinished; the project page lists the file; the dashboard lists the project.
  await page.reload();
  await expect(page.getByRole("list", { name: "Fichiers" }).getByRole("button", { name: new RegExp(`^${filename.replace(".", "\\.")}`) })).toBeVisible();
  await expect(page.getByRole("list", { name: "Envois inachevés" })).toHaveCount(0);
  await page.goto(`/project-management/${projectId}`);
  await expect(page.getByRole("list", { name: "Fichiers du projet" }).getByText(filename)).toBeVisible();
  await page.goto("/");
  // The home screen offers to resume the latest project (opened in its studio, or its page for mixed projects).
  await expect(page.getByTestId("home-resume")).toContainText("Resume trip");
});
