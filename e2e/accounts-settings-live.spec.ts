import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

/**
 * Account settings against the real backend and database (no mocked route):
 * sessions (list, sign out another device, sign out everywhere else), email
 * change request and data export. Skipped when the backend has no database.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";

test("sessions, email change request and export work through the real API", async ({ page, request }, testInfo) => {
  const probe = await request.get(`${apiUrl}/api/v1/accounts/me`);
  test.skip(probe.status() === 503, "backend without database");

  const email = `e2e-settings-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Create an account" });
  await signUp.getByLabel("Email", { exact: true }).fill(email);
  await signUp.getByLabel("Password", { exact: true }).fill(password);
  await signUp.getByLabel("Confirm password").fill(password);
  await signUp.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  // Two other devices sign in through the API.
  const signIn = (userAgent: string) =>
    request.post(`${apiUrl}/api/v1/auth/sessions`, { data: { email, password }, headers: { "User-Agent": userAgent } });
  const phone = await signIn("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1");
  expect(phone.status()).toBe(201);
  const tablet = await signIn("Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1");
  expect(tablet.status()).toBe(201);
  const phoneToken = (await phone.json()).access_token as string;

  await page.reload();
  const sessions = page.getByRole("region", { name: "Sessions" });
  const list = sessions.getByRole("list", { name: "Signed-in devices" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await expect(list.getByRole("listitem").first()).toContainText("This device");

  await sessions.getByRole("button", { name: "Sign out Safari on iPhone" }).click();
  await expect(sessions.getByText("Safari on iPhone was signed out.")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(2);
  const me = await request.get(`${apiUrl}/api/v1/accounts/me`, { headers: { Authorization: `Bearer ${phoneToken}` } });
  expect(me.status()).toBe(401);

  await sessions.getByRole("button", { name: "Sign out everywhere else" }).click();
  await expect(sessions.getByText("1 other session was signed out.")).toBeVisible();
  await expect(list.getByRole("listitem")).toHaveCount(1);

  // Email change request: the link goes to the new address (logged by the backend).
  const emailSection = page.getByRole("region", { name: "Email" });
  await emailSection.getByRole("button", { name: "Change email address…" }).click();
  await emailSection.getByLabel("New email address").fill(`new-${email}`);
  await emailSection.getByLabel("Current password", { exact: true }).fill(password);
  await emailSection.getByRole("button", { name: "Send the confirmation link" }).click();
  await expect(emailSection.getByText("Check the new mailbox.")).toBeVisible();
  await expect(emailSection.getByText(email, { exact: true })).toBeVisible();

  // Data export.
  const download = page.waitForEvent("download");
  await page.getByRole("region", { name: "Your data" }).getByRole("button", { name: "Download my data" }).click();
  const file = await download;
  const content = JSON.parse(await readFile((await file.path())!, "utf8"));
  expect(content.format).toBe("creative-ai-studio.account-export");
  expect(content.account.email).toBe(email);
  expect(content.sessions).toHaveLength(3);
  expect(JSON.stringify(content)).not.toContain(phoneToken);
});
