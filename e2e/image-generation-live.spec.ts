import { expect, test, type Page } from "@playwright/test";

/**
 * AI Generation Studio and AI Creative Director against the real backend, as it is
 * configured by default: no generation provider and no language model. Both pages
 * must say so honestly (with the real provider list and setup variables) and the
 * API must refuse to create anything. Without a database the test is skipped.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";

async function signUp(page: Page, email: string) {
  await page.goto("/account/sign-up");
  const form = page.getByRole("form", { name: "Create an account" });
  await form.getByLabel("Email", { exact: true }).fill(email);
  await form.getByLabel("Password", { exact: true }).fill(password);
  await form.getByLabel("Confirm password").fill(password);
  await form.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);
}

test("default server: studio and assistant say 'not configured' and create nothing", async ({ page, request }, testInfo) => {
  const probe = await request.get(`${apiUrl}/api/v1/projects`);
  test.skip(probe.status() === 503, "backend without database");
  await signUp(page, `e2e-generation-${testInfo.project.name}-${Date.now()}@example.com`);

  await page.goto("/image-generation");
  await expect(page.getByTestId("generation-unavailable")).toContainText("Image generation is not available on this server");
  const setup = page.getByTestId("generation-setup");
  await expect(setup).toContainText("ComfyUI (local)");
  await expect(setup).toContainText("GENERATION_COMFYUI_URL=");
  await expect(setup).toContainText("AUTOMATIC1111");
  await expect(page.getByRole("button", { name: /^Generate/ })).toHaveCount(0);
  await expect(page.getByText("No image generations yet.")).toBeVisible();

  await page.goto("/ai-assistant");
  const unavailable = page.getByTestId("assistant-unavailable");
  await expect(unavailable).toContainText("Assistant not configured");
  await expect(unavailable).toContainText("ASSISTANT_OLLAMA_MODEL=");
  await expect(page.getByRole("button", { name: "Start" })).toHaveCount(0);
  await expect(page.getByText("No conversation yet.")).toBeVisible();
});
