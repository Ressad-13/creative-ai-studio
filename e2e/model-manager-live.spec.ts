import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test, type Page } from "@playwright/test";

/**
 * AI Model Manager with the real models: downloads them from Hugging Face
 * (about 72 MB) and runs them in the browser on real samples (the
 * transformers.js documentation files: a portrait, and the JFK speech).
 * Opt-in (E2E_MODELS=1): it needs the network and a few minutes.
 * E2E_MODELS_CURL=1 downloads through curl instead of the browser, for
 * sandboxes whose proxy only lets some Hugging Face CDN hosts through.
 */
test.skip(!process.env.E2E_MODELS, "Set E2E_MODELS=1 to download and run the real models.");
test.describe.configure({ mode: "serial" });

const SAMPLES = "https://huggingface.co/datasets/Xenova/transformers.js-docs/resolve/main";

const run = promisify(execFile);
const viaCurl = Boolean(process.env.E2E_MODELS_CURL);

async function curl(url: string): Promise<Buffer> {
  const { stdout } = await run("curl", ["-sfL", "--max-time", "600", url], { encoding: "buffer", maxBuffer: 512 * 1024 * 1024 });
  return stdout;
}

async function sample(page: Page, name: string): Promise<Buffer> {
  if (viaCurl) return curl(`${SAMPLES}/${name}`);
  const response = await page.request.get(`${SAMPLES}/${name}`);
  expect(response.ok()).toBe(true);
  return response.body();
}

async function routeModelsThroughCurl(page: Page) {
  await page.route("https://huggingface.co/**", async (route) => {
    try {
      const body = await curl(route.request().url());
      await route.fulfill({ status: 200, body, headers: { "access-control-allow-origin": "*", "content-length": String(body.length), "content-type": "application/octet-stream" } });
    } catch {
      await route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
    }
  });
}

async function install(page: Page, id: string) {
  const card = page.locator(`[data-testid="model-card"][data-model="${id}"]`);
  await card.getByRole("button", { name: "Télécharger" }).click();
  await expect(card).toHaveAttribute("data-installed", "yes", { timeout: 240_000 });
  await expect(card.getByTestId("model-status")).toContainText("Installed");
}

/** Pixel data of the result image: [width, height, transparent pixel ratio]. */
function resultStats(page: Page, tool: string) {
  return page.getByTestId(tool).getByTestId("tool-result").evaluate(async (img: HTMLImageElement) => {
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    const context = canvas.getContext("2d")!;
    context.drawImage(img, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let transparent = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 16) transparent += 1;
    return [canvas.width, canvas.height, transparent / (data.length / 4)];
  });
}

test("downloads the models, runs them on this device and deletes one", async ({ page }) => {
  test.setTimeout(900_000);
  if (viaCurl) await routeModelsThroughCurl(page);
  const portrait = await sample(page, "portrait-of-woman_small.jpg");
  const speech = await sample(page, "jfk.wav");
  const scriptHosts = new Set<string>();
  page.on("request", (request) => {
    if (["script", "fetch"].includes(request.resourceType()) && request.url().includes("ort-wasm")) scriptHosts.add(new URL(request.url()).host);
  });
  await page.goto("/model-manager");
  await expect(page.getByTestId("device-verdict")).toBeVisible();

  await install(page, "background");
  await page.getByTestId("tool-background").locator('input[type="file"]').setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: portrait });
  await expect(page.getByTestId("tool-background").getByTestId("tool-result")).toBeVisible({ timeout: 180_000 });
  const [width, height, transparent] = await resultStats(page, "tool-background");
  expect(width).toBeGreaterThan(0);
  expect(height).toBeGreaterThan(0);
  // The background is cut out, the subject is kept.
  expect(transparent).toBeGreaterThan(0.15);
  expect(transparent).toBeLessThan(0.9);

  await install(page, "upscale");
  await page.getByTestId("tool-upscale").locator('input[type="file"]').setInputFiles({ name: "portrait.jpg", mimeType: "image/jpeg", buffer: portrait });
  await expect(page.getByTestId("tool-upscale").getByTestId("tool-result")).toBeVisible({ timeout: 300_000 });
  const size = await page.getByTestId("tool-upscale").getByTestId("tool-result-size").textContent();
  const [outW, outH] = (size ?? "").match(/\d+/g)!.map(Number);
  const original = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)]));
    return [bitmap.width, bitmap.height];
  }, [...portrait]);
  const scale = Math.min(1, 768 / Math.max(...original));
  expect(outW).toBe(Math.round(original[0] * scale) * 2);
  expect(outH).toBe(Math.round(original[1] * scale) * 2);

  await install(page, "subtitles");
  await page.getByTestId("tool-subtitles").getByLabel("Langue parlée").selectOption("english");
  await page.getByTestId("tool-subtitles").locator('input[type="file"]').setInputFiles({ name: "jfk.wav", mimeType: "audio/wav", buffer: speech });
  const cues = page.getByTestId("subtitle-cues");
  await expect(cues).toBeVisible({ timeout: 300_000 });
  await expect(cues).toContainText(/ask not what your country can/i);
  await expect(cues).toContainText(/ask what you can do for your country/i);
  const [srt] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Télécharger le SRT" }).click()]);
  const text = await (await import("node:fs/promises")).readFile((await srt.path())!, "utf8");
  expect(text).toMatch(/^1\n00:00:0\d,\d{3} --> 00:00:\d\d,\d{3}\n/);

  // The engine came from the app itself, never from a CDN.
  expect([...scriptHosts].every((host) => host === new URL(page.url()).host)).toBe(true);

  // Offline use after download: a reload still finds the models installed.
  await page.reload();
  await expect(page.locator('[data-testid="model-card"][data-installed="yes"]')).toHaveCount(3);
  const background = page.locator('[data-testid="model-card"][data-model="background"]');
  await background.getByRole("button", { name: "Supprimer de cet appareil" }).click();
  await expect(background).toHaveAttribute("data-installed", "no");
  await expect(page.getByTestId("tool-background")).toContainText("Download “Background removal (MODNet)” above");
});
