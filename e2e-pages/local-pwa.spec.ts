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
  const signUp = page.getByRole("form", { name: "Create an account" });
  await signUp.getByLabel("Email", { exact: true }).fill(`me-${Date.now()}@device.example`);
  await signUp.getByLabel("Password", { exact: true }).fill(password);
  await signUp.getByLabel("Confirm password").fill(password);
  await signUp.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account\/settings\/?$/, { timeout: 60_000 });

  await page.goto(`${BASE}/media-library/`);
  await expect(page.getByText("No files yet.")).toBeVisible({ timeout: 60_000 });
  await page.getByLabel("Choose files").setInputFiles({ name: "gradient.png", mimeType: "image/png", buffer: gradientPng(96, 64) });
  const row = page.getByRole("list", { name: "Uploads" }).getByRole("listitem", { name: "gradient.png" });
  await expect(row.getByText("Uploaded with thumbnail.")).toBeVisible({ timeout: 90_000 });

  // Photo Studio: a project, a photo, an edit; then the project URL opened directly
  // (one prerendered page serves every project through the service worker).
  await page.goto(`${BASE}/photo-studio/`);
  await page.getByLabel("Name").fill("Device photo");
  await page.getByRole("button", { name: "Create and open" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Device photo" })).toBeVisible({ timeout: 60_000 });
  const projectUrl = page.url();
  expect(projectUrl).toMatch(/\/photo-studio\/[0-9a-f-]{36}\/?$/);
  await page.getByLabel("Upload a photo").setInputFiles({ name: "photo.png", mimeType: "image/png", buffer: gradientPng(120, 80) });
  const canvas = page.getByTestId("photo-viewer").locator("canvas");
  await expect(canvas).toBeVisible({ timeout: 90_000 });
  await expect.poll(() => canvas.evaluate((element: HTMLCanvasElement) => element.width)).toBe(120);
  await page.getByLabel("Exposure").fill("0.75");
  await expect(page.getByRole("list", { name: "Recent edits" })).toContainText("Exposure +0.75 EV");
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved", { timeout: 30_000 });

  await openApp(page, new URL(projectUrl).pathname.slice(BASE.length));
  await expect(page.getByRole("heading", { level: 1, name: "Device photo" })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("list", { name: "Recent edits" })).toContainText("Exposure +0.75 EV", { timeout: 60_000 });

  // Everything is still there after a reload (browser storage).
  await openApp(page, "/media-library/");
  await expect(page.getByText("gradient.png").first()).toBeVisible({ timeout: 60_000 });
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
