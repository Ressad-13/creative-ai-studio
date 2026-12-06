import { expect, test } from "@playwright/test";

const backendUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const healthUrl = `${backendUrl}/health`;

test.describe("frontend ↔ backend communication", () => {
  test("dashboard displays the live /health response", async ({ page }) => {
    const responsePromise = page.waitForResponse(healthUrl);
    await page.goto("/");
    const response = await responsePromise;

    // The browser really called the backend, and CORS allowed it.
    expect(response.status()).toBe(200);
    expect(response.headers()["access-control-allow-origin"]).toBe("http://localhost:3000");
    const body = await response.json();

    const card = page.getByRole("region", { name: "Backend API" });
    const expectedLabel = body.status === "ok" ? "Connected" : "Degraded";
    await expect(card.getByText(expectedLabel, { exact: true })).toBeVisible();
    await expect(card.getByText(body.version, { exact: true })).toBeVisible();
    await expect(card.getByText(body.environment, { exact: true })).toBeVisible();
  });

  test("“Check again” performs a new request", async ({ page }) => {
    await page.goto("/");
    await page.waitForResponse(healthUrl);
    const button = page.getByRole("button", { name: "Check again" });
    await expect(button).toBeEnabled();

    const second = page.waitForResponse(healthUrl);
    await button.click();
    expect((await second).status()).toBe(200);
    await expect(button).toBeEnabled();
  });

  test("shows an error state when the backend cannot be reached", async ({ page }) => {
    // Fails the connection at the browser level (no fake response is returned).
    await page.route(healthUrl, (route) => route.abort("connectionrefused"));
    await page.goto("/");

    const card = page.getByRole("region", { name: "Backend API" });
    await expect(card.getByText("Unreachable", { exact: true })).toBeVisible();
    await expect(card.getByRole("alert")).toContainText("The backend could not be reached.");

    // Recovery: once the connection works again, a retry succeeds.
    await page.unroute(healthUrl);
    const retry = page.waitForResponse(healthUrl);
    await page.getByRole("button", { name: "Check again" }).click();
    expect((await retry).status()).toBe(200);
    await expect(card.getByText("Unreachable", { exact: true })).toBeHidden();
  });
});

test("module pages are reachable from the navigation", async ({ page, isMobile }) => {
  await page.goto("/");
  let container = page.locator("aside");
  if (isMobile) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    container = page.getByRole("dialog", { name: "Navigation" });
    await expect(container).toBeVisible();
  }
  await container.getByRole("link", { name: /Photo Studio/ }).click();
  await expect(page).toHaveURL(/\/photo-studio$/);
  await expect(page.getByRole("heading", { level: 1, name: "Photo Studio" })).toBeVisible();
  await expect(page.getByText("Not available", { exact: true })).toBeVisible();
});
