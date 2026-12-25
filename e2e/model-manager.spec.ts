import { expect, test } from "@playwright/test";

/**
 * AI Model Manager without downloading anything (the real models run in
 * model-manager-live.spec.ts): the catalogue with licences and sizes, the
 * device check, and tools that ask for their model first.
 */

test("lists the free models with licence and size, and downloads nothing by itself", async ({ page }) => {
  const modelRequests: string[] = [];
  page.on("request", (request) => {
    if (/hf\.co|huggingface\.co|jsdelivr/.test(request.url())) modelRequests.push(request.url());
  });
  await page.goto("/model-manager");
  await expect(page.getByRole("heading", { level: 1, name: "Outils sur l'appareil" })).toBeVisible();
  const cards = page.getByTestId("model-card");
  await expect(cards).toHaveCount(3);
  await expect(cards.filter({ hasText: "Détourage (MODNet)" })).toContainText("Apache-2.0");
  await expect(cards.filter({ hasText: "Sous-titres automatiques (Whisper tiny)" })).toContainText("environ 42.4 MB, gratuit");
  for (const card of await cards.all()) {
    await expect(card.getByTestId("model-status")).toHaveText("Non installé");
    await expect(card.getByRole("button", { name: "Télécharger" })).toBeEnabled();
    await expect(card.getByRole("link")).toHaveAttribute("href", /^https:\/\/huggingface\.co\//);
  }
  await expect(page.getByTestId("device-verdict")).not.toBeEmpty();
  await expect(page.getByTestId("tool-background")).toContainText("Télécharge « Détourage (MODNet) » ci-dessus pour utiliser cet outil.");
  await expect(page.getByTestId("tool-upscale")).toContainText("Télécharge « Agrandissement ×2 (Swin2SR) » ci-dessus");
  await expect(page.getByTestId("tool-subtitles")).toContainText("Télécharge « Sous-titres automatiques (Whisper tiny) » ci-dessus");
  expect(modelRequests).toEqual([]);
});

test("a failed download says so and can be retried", async ({ page }) => {
  await page.route(/huggingface\.co|hf\.co/, (route) => route.abort("internetdisconnected"));
  await page.goto("/model-manager");
  const card = page.locator('[data-testid="model-card"][data-model="background"]');
  await expect(card.getByTestId("model-status")).toHaveText("Non installé");
  await card.getByRole("button", { name: "Télécharger" }).click();
  await expect(card.getByRole("alert")).toContainText("Le téléchargement a échoué", { timeout: 30_000 });
  await expect(card.getByRole("button", { name: "Télécharger" })).toBeEnabled();
  await expect(card).toHaveAttribute("data-installed", "no");
});

test("model manager controls are at least 44 px and fit a phone screen", async ({ page }) => {
  await page.goto("/model-manager");
  await expect(page.getByTestId("model-card")).toHaveCount(3);
  for (const control of await page.locator("main button:visible, main a[href^='https://huggingface']:visible").all()) {
    if ((await control.evaluate((el) => el.tagName)) === "A") continue;
    // Sub-pixel layout can give 43.9999 for a 44 px control.
    expect(Math.round((await control.boundingBox())!.height)).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
