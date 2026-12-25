import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";

const backendUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const healthUrl = `${backendUrl}/health`;

/** The backend card lives in the closed "Détails techniques" section of the Outils page. */
async function openDetails(page: import("@playwright/test").Page) {
  await page.getByTestId("technical-details").locator("summary").click();
}

test.describe("frontend ↔ backend communication", () => {
  test("the Outils page displays the live /health response", async ({ page }) => {
    const responsePromise = page.waitForResponse(healthUrl);
    await page.goto("/tools");
    const response = await responsePromise;
    await openDetails(page);

    // The browser really called the backend, and CORS allowed it.
    expect(response.status()).toBe(200);
    expect(response.headers()["access-control-allow-origin"]).toBe(`http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`);
    const body = await response.json();

    const card = page.getByRole("region", { name: "API du serveur" });
    const expectedLabel = body.status === "ok" ? "Connecté" : "Dégradé";
    await expect(card.getByText(expectedLabel, { exact: true })).toBeVisible();
    await expect(card.getByText(body.version, { exact: true })).toBeVisible();
    await expect(card.getByText(body.environment, { exact: true })).toBeVisible();
  });

  test("“Check again” performs a new request", async ({ page }) => {
    await page.goto("/tools");
    await page.waitForResponse(healthUrl);
    await openDetails(page);
    const button = page.getByRole("button", { name: "Vérifier à nouveau" });
    await expect(button).toBeEnabled();

    const second = page.waitForResponse(healthUrl);
    await button.click();
    expect((await second).status()).toBe(200);
    await expect(button).toBeEnabled();
  });

  test("shows an error state when the backend cannot be reached", async ({ page }) => {
    // Fails the connection at the browser level (no fake response is returned).
    await page.route(healthUrl, (route) => route.abort("connectionrefused"));
    await page.goto("/tools");
    await openDetails(page);

    const card = page.getByRole("region", { name: "API du serveur" });
    await expect(card.getByText("Injoignable", { exact: true })).toBeVisible();
    await expect(card.getByRole("alert")).toContainText("Impossible de joindre le serveur.");

    // Recovery: once the connection works again, a retry succeeds.
    await page.unroute(healthUrl);
    const retry = page.waitForResponse(healthUrl);
    await page.getByRole("button", { name: "Vérifier à nouveau" }).click();
    expect((await retry).status()).toBe(200);
    await expect(card.getByText("Injoignable", { exact: true })).toBeHidden();
  });
});

test("an HTML error page from a gateway is reported as an HTTP error", async ({ page }) => {
  // A real HTTP server answering like a failing reverse proxy (HTML 502). The
  // browser's /health request is redirected to it; nothing is faked in the app.
  const gateway: Server = createServer((_request, response) => {
    response.writeHead(502, {
      "Content-Type": "text/html",
      "Access-Control-Allow-Origin": `http://localhost:${process.env.E2E_FRONTEND_PORT ?? "3000"}`,
    });
    response.end("<html><body><h1>502 Bad Gateway</h1></body></html>");
  });
  await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
  const { port } = gateway.address() as AddressInfo;
  try {
    await page.route(healthUrl, (route) => route.continue({ url: `http://127.0.0.1:${port}/health` }));
    await page.goto("/tools");
    await openDetails(page);

    const card = page.getByRole("region", { name: "API du serveur" });
    const alert = card.getByRole("alert");
    // Before the fix this was classified as "non-JSON response".
    await expect(alert).toContainText("Le serveur a répondu avec l'erreur HTTP 502.");
    await expect(alert).toContainText("HTTP 502.");
    await expect(alert).not.toContainText("non-JSON");
  } finally {
    await new Promise((resolve) => gateway.close(resolve));
  }
});

test("an unknown page returns a real 404 on the first request", async ({ page }) => {
  const path = `/unknown-module-${Date.now()}`;
  const response = await page.goto(path);

  expect(response?.status()).toBe(404);
  await expect(page.getByRole("heading", { level: 1, name: "Page introuvable" })).toBeVisible();
});

test("module pages are reachable from the navigation", async ({ page, isMobile }) => {
  await page.goto(isMobile ? "/tools" : "/");
  const container = isMobile ? page.getByRole("main") : page.locator("aside");
  // A module that cannot be built yet (the others have their own pages).
  await container.getByRole("link", { name: isMobile ? /Vidéo IA/ : /Vidéo IA/ }).click();
  await expect(page).toHaveURL(/\/video-generation$/);
  await expect(page.getByRole("heading", { level: 1, name: "Vidéo IA" })).toBeVisible();
  await expect(page.getByText("Indisponible", { exact: true })).toBeVisible();
  await expect(page.getByTestId("module-blocker")).toContainText("reste fermé plutôt que d'afficher de faux résultats");
});
