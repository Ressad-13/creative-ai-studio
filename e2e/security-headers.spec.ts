import { expect, test } from "@playwright/test";

/**
 * Security headers and CSP on the running frontend (review finding L5).
 * The dev server adds 'unsafe-eval' and ws: for React debugging and HMR;
 * the production policy is checked by npm run verify:phase1 (F5).
 */
test("pages are served with security headers and without X-Powered-By", async ({ page }) => {
  const response = await page.goto("/");
  const headers = response!.headers();

  expect(headers["x-powered-by"]).toBeUndefined();
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["content-security-policy"]).toContain("object-src 'none'");
});

test("the CSP allows the app and its backend, and nothing is blocked", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
  });

  const backendUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
  const health = page.waitForResponse(`${backendUrl}/health`);
  await page.goto("/tools");
  expect((await health).status()).toBe(200);
  await page.getByTestId("technical-details").locator("summary").click();
  await expect(page.getByRole("region", { name: "API du serveur" }).getByText(/^(Connecté|Dégradé)$/)).toBeVisible();

  // Navigation (client-side, RSC requests) must not be blocked either.
  await page.goto("/photo-studio");
  await expect(page.getByRole("heading", { level: 1, name: "Studio photo" })).toBeVisible();
  expect(violations).toEqual([]);
});

test("a script from another origin is blocked by the CSP", async ({ page }) => {
  // Real browser enforcement: a script from another origin must not run.
  await page.goto("/");
  const blocked = await page.evaluate(
    () =>
      new Promise<boolean>((resolve) => {
        document.addEventListener("securitypolicyviolation", () => resolve(true), { once: true });
        const script = document.createElement("script");
        script.src = "https://cdn.example.invalid/evil.js";
        document.head.appendChild(script);
        setTimeout(() => resolve(false), 3000);
      }),
  );
  expect(blocked).toBe(true);
});
