import { expect, test } from "@playwright/test";

/*
 * Installable web app (PWA): manifest, icons, iPhone home-screen metadata,
 * offline fallback through the service worker, and the install card.
 */

test("the manifest makes the app installable", async ({ request }) => {
  const response = await request.get("/manifest.webmanifest");
  expect(response.ok()).toBe(true);
  const manifest = await response.json();
  expect(manifest).toMatchObject({ name: "Creative AI Studio", start_url: "/", display: "standalone", scope: "/" });
  const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
  expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  expect(manifest.icons.some((icon: { purpose?: string }) => icon.purpose === "maskable")).toBe(true);
  for (const icon of manifest.icons as { src: string }[]) {
    const image = await request.get(icon.src);
    expect(image.ok(), icon.src).toBe(true);
    expect(image.headers()["content-type"]).toBe("image/png");
  }
});

test("pages carry the iPhone home-screen metadata", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "/manifest.webmanifest");
  await expect(page.locator('meta[name="mobile-web-app-capable"]')).toHaveAttribute("content", "yes");
  await expect(page.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content", "Creative AI");
  const appleIcon = await page.locator('link[rel="apple-touch-icon"]').getAttribute("href");
  expect(appleIcon).toBeTruthy();
  expect((await page.request.get(appleIcon!)).ok()).toBe(true);
});

test("offline, the service worker serves the offline page", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "service worker offline emulation is checked on Chromium");
  await page.goto("/offline");
  await expect(page.getByRole("heading", { name: "Tu es hors ligne" })).toBeVisible();
  // Registered by hand: the app registers it in production builds only.
  await page.evaluate(async () => {
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await context.setOffline(true);
  await page.goto("/design");
  await expect(page.getByRole("heading", { name: "Tu es hors ligne" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
  await context.setOffline(false);
});

test.describe("install card on iPhone", () => {
  test.use({
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  });

  test("explains Add to Home Screen and can be dismissed", async ({ page }) => {
    await page.goto("/");
    const card = page.getByTestId("install-card");
    await expect(card).toContainText("Sur l'écran d'accueil");
    await card.getByRole("button", { name: "Plus tard" }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByTestId("install-card")).toHaveCount(0);
  });
});

test("the install card stays hidden on a desktop browser without an install prompt", async ({ page, isMobile }) => {
  test.skip(isMobile, "desktop only");
  await page.goto("/");
  await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("install-card")).toHaveCount(0);
});
