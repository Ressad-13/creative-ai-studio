import { expect, test } from "@playwright/test";

/**
 * End to end against the real backend and database (no mocked route):
 * sign-up -> automatic sign-in -> account page -> profile update ->
 * sign-out -> sign-in again. Needs a backend with DATABASE_URL and the
 * migrations applied (CI: Docker Compose). Without a database the backend
 * answers 503 and the test is skipped.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";

test("an account can be created, used and signed into again through the real API", async ({
  page,
  request,
}, testInfo) => {
  const probe = await request.get(`${apiUrl}/api/v1/accounts/me`);
  test.skip(probe.status() === 503, "backend without database");

  const email = `e2e-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Create an account" });
  await signUp.getByLabel("Email", { exact: true }).fill(email);
  await signUp.getByLabel("Display name").fill("Ada");
  await signUp.getByLabel("Password", { exact: true }).fill(password);
  await signUp.getByLabel("Confirm password").fill(password);
  await signUp.getByRole("button", { name: "Create account" }).click();

  await expect(page).toHaveURL(/\/account\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
  await expect(page.getByTestId("me-header").getByText(email)).toBeVisible();

  const profile = page.getByRole("form", { name: "Profile" });
  await profile.getByLabel("Display name").fill("Ada Lovelace");
  await profile.getByRole("button", { name: "Save profile" }).click();
  await expect(page.getByText("Profile saved.")).toBeVisible();

  await page
    .getByRole("region", { name: "Sessions" })
    .getByRole("button", { name: "Sign out of this device" })
    .click();
  await expect(page.getByText("You are signed out.")).toBeVisible();
  await page.goto("/account/sign-in");
  const signIn = page.getByRole("form", { name: "Sign in" });
  await signIn.getByLabel("Email", { exact: true }).fill(email);
  await signIn.getByLabel("Password", { exact: true }).fill(password);
  await signIn.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);
  await expect(page.getByRole("form", { name: "Profile" }).getByLabel("Display name")).toHaveValue(
    "Ada Lovelace",
  );
});
