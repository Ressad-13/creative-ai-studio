import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { mockPhotoApi, photoProject } from "./support/mock-photo-api";
import { gradientPng } from "./support/png";
import { photoRoutes } from "../src/modules/photo-studio/routes";

/**
 * Colour grading in the photo studio (photo.grade, photo.lut and the scopes),
 * with the projects and media APIs mocked at the browser level and the real
 * pixels of the preview checked.
 */

const IMAGE = gradientPng(320, 240);
const project = photoProject(1, { name: "Porto" });

async function open(page: Page, path = photoRoutes.editor(project.id)) {
  const photo = await mockPhotoApi(page, { projects: [project] });
  await mockMediaApi(page, {
    fallbackOthers: true,
    items: [mediaItem(1, { filename: "river.png", width: 320, height: 240 })],
    fileBody: () => IMAGE,
  });
  await page.goto(path);
  await page.getByRole("button", { name: "Retoucher river.png" }).click();
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  return photo;
}

/** Mean red and blue of the preview canvas. */
function means(page: Page) {
  return page
    .getByTestId("photo-viewer")
    .locator("canvas")
    .evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      let red = 0;
      let blue = 0;
      let spread = 0;
      for (let i = 0; i < data.length; i += 4) {
        red += data[i];
        blue += data[i + 2];
        spread += Math.abs(data[i] - data[i + 1]) + Math.abs(data[i + 1] - data[i + 2]);
      }
      const count = data.length / 4;
      return { red: red / count, blue: blue / count, spread: spread / count, width: canvas.width };
    });
}

const appendsOf = (photo: Awaited<ReturnType<typeof open>>, type: string) => photo.appends(project.id).filter((body) => body.type === type);

/** Parameters of the last photo.lut sent once `match` holds for it. */
async function lastLut(photo: Awaited<ReturnType<typeof open>>, match: (parameters: Record<string, unknown>) => boolean) {
  await expect.poll(() => appendsOf(photo, "photo.lut").some((body) => match(body.parameters as Record<string, unknown>))).toBe(true);
  return appendsOf(photo, "photo.lut").at(-1)!.parameters as Record<string, unknown>;
}

test("colour wheels: a blue midtone wheel is sent as photo.grade and turns the preview bluer", async ({ page }) => {
  const photo = await open(page);
  await expect.poll(async () => (await means(page)).width).toBe(320);
  const before = await means(page);
  await page.getByRole("tab", { name: "Étalonner" }).click();
  await page.getByRole("button", { name: "Tons moyens", exact: true }).click();
  const hue = page.getByRole("slider", { name: "Teinte Tons moyens" });
  await hue.fill("240");
  await hue.dispatchEvent("change");
  const amount = page.getByRole("slider", { name: "Intensité Tons moyens" });
  await amount.fill("80");
  await amount.dispatchEvent("change");
  await expect.poll(() => appendsOf(photo, "photo.grade").length).toBeGreaterThan(0);
  const sent = appendsOf(photo, "photo.grade").map((body) => body.parameters as Record<string, Record<string, number>>);
  expect(sent.some((parameters) => parameters.midtones?.amount === 80)).toBe(true);
  await expect.poll(async () => (await means(page)).blue - (await means(page)).red).toBeGreaterThan(before.blue - before.red + 5);

  // The wheel itself answers the keyboard.
  const wheel = page.getByRole("slider", { name: "Roue Hautes lumières" });
  await wheel.focus();
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => appendsOf(photo, "photo.grade").some((body) => (body.parameters as Record<string, Record<string, number>>).highlights?.amount === 2)).toBe(true);
});

test("looks and .cube import: a built-in LUT and an imported table are sent as photo.lut, then removed", async ({ page }) => {
  const photo = await open(page);
  await expect.poll(async () => (await means(page)).width).toBe(320);
  await page.getByRole("tab", { name: "Étalonner" }).click();
  await page.getByRole("button", { name: "Noir et blanc" }).click();
  await expect(page.getByTestId("lut-current")).toHaveText("Appliquée : Noir et blanc");
  await expect.poll(async () => (await means(page)).spread).toBeLessThan(3);
  const look = await lastLut(photo, (parameters) => (parameters.lut as { name?: string } | undefined)?.name === "Noir et blanc");
  expect(look.lut).toMatchObject({ name: "Noir et blanc", size: 17 });

  // A real 2-point .cube that swaps red and blue.
  const lines = ['TITLE "Swap"', "LUT_3D_SIZE 2"];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${b} ${g} ${r}`);
  await page.getByLabel("Importer un fichier .cube").setInputFiles({ name: "swap.cube", mimeType: "text/plain", buffer: Buffer.from(lines.join("\n")) });
  await expect(page.getByTestId("lut-current")).toHaveText("Appliquée : Swap");
  const swap = await lastLut(photo, (parameters) => (parameters.lut as { name?: string } | undefined)?.name === "Swap");
  expect(swap.lut).toMatchObject({ name: "Swap", size: 2 });

  const intensity = page.getByRole("slider", { name: "Intensité de la LUT" });
  await intensity.fill("40");
  await intensity.dispatchEvent("change");
  await expect.poll(() => appendsOf(photo, "photo.lut").some((body) => (body.parameters as { intensity?: number }).intensity === 40)).toBe(true);

  await page.getByLabel("Importer un fichier .cube").setInputFiles({ name: "bad.cube", mimeType: "text/plain", buffer: Buffer.from("LUT_1D_SIZE 2\n0 0 0\n1 1 1") });
  await expect(page.getByRole("tabpanel").getByRole("alert")).toContainText("LUT 1D");

  await page.getByRole("button", { name: "Retirer la LUT" }).click();
  await expect(page.getByTestId("lut-current")).toHaveText("Aucune LUT appliquée.");
  await lastLut(photo, (parameters) => parameters.lut === null);
});

test("scopes are computed from the preview and switch between histogram, waveform and vectorscope", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Étalonner" }).click();
  const scopes = page.getByTestId("color-scopes");
  await expect(scopes.getByTestId("scope-summary")).toContainText("Clipped shadows");
  const lit = () =>
    scopes.getByTestId("scope-canvas").evaluate((canvas: HTMLCanvasElement) => {
      const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
      let bright = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] > 120) bright++;
      return bright;
    });
  await expect.poll(lit).toBeGreaterThan(50);
  await scopes.getByRole("radio", { name: "Forme d'onde" }).click();
  await expect(scopes.getByTestId("scope-summary")).toContainText("Luminance de gauche à droite");
  await scopes.getByRole("radio", { name: "Vecteurscope" }).click();
  await expect(scopes.getByTestId("scope-summary")).toContainText("Répartition des couleurs");
  await expect.poll(lit).toBeGreaterThan(5);
});

test("the Color Grading page lists photo projects and opens the editor on the Grade tool", async ({ page }) => {
  await mockPhotoApi(page, { projects: [project] });
  await mockMediaApi(page, { fallbackOthers: true, items: [mediaItem(1, { filename: "river.png", width: 320, height: 240 })], fileBody: () => IMAGE });
  await page.goto("/color-grading");
  await expect(page.getByRole("heading", { level: 1, name: "Étalonnage" })).toBeVisible();
  await page.getByRole("link", { name: /Porto/ }).click();
  await expect(page).toHaveURL(/tool=grade/);
  await page.getByRole("button", { name: "Retoucher river.png" }).click();
  await expect(page.getByRole("tab", { name: "Étalonner" })).toHaveAttribute("aria-selected", "true");
});

test("grade controls are at least 44 px and the panel fits a phone screen", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Étalonner" }).click();
  const panel = page.getByRole("tabpanel");
  for (const control of await panel.locator("button:visible, [role=slider]:visible, label:has(input[type=file]):visible").all()) {
    const box = (await control.boundingBox())!;
    expect(box.height, await control.evaluate((el) => el.outerHTML.slice(0, 80))).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
