import { expect, test, type Page } from "@playwright/test";
import {
  REFRESH_TOKEN_KEY,
  accountBody,
  apiError,
  mockAccountsApi,
  tokenBody,
  withStoredSession,
} from "./support/mock-accounts-api";
import { sessionBody } from "./support/mock-account-settings";
import { accountRoutes, signInWithReturn } from "../src/modules/accounts/routes";

/**
 * Account pages (sign-up, sign-in, account, password reset, email
 * verification) in a real browser. The accounts API is mocked at the
 * browser level (page.route) with the agreed contract, so these tests need
 * no live backend account; they check rendering, accessible labels,
 * client-side validation, error display and focus management.
 */

const storedToken = (page: Page) => page.evaluate((key) => localStorage.getItem(key), REFRESH_TOKEN_KEY);

test.describe("sign-in", () => {
  test("renders an accessible form and validates it on the client", async ({ page }) => {
    const api = await mockAccountsApi(page, {});
    await page.goto(accountRoutes.signIn);
    await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
    const form = page.getByRole("form", { name: "Sign in" });
    const email = form.getByLabel("Email", { exact: true });
    const password = form.getByLabel("Password", { exact: true });
    await expect(email).toHaveAttribute("autocomplete", "email");
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveAttribute("autocomplete", "current-password");

    await form.getByRole("button", { name: "Sign in" }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(email).toHaveAccessibleDescription(/Enter your email address/);
    await expect(password).toHaveAccessibleDescription(/Enter your password/);

    await email.fill("not-an-email");
    await password.fill("x");
    await form.getByRole("button", { name: "Sign in" }).click();
    await expect(email).toHaveAccessibleDescription(/valid email address/);
    expect(api.calls).toHaveLength(0);
  });

  test("the password can be shown and hidden with a 44 px toggle", async ({ page }) => {
    await page.goto(accountRoutes.signIn);
    const password = page.getByLabel("Password", { exact: true });
    await password.fill("secret value");
    const toggle = page.getByRole("button", { name: "Show password" });
    const box = await toggle.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(page.getByRole("button", { name: "Hide password" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");
  });

  test("shows invalid credentials and focuses the error", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/sessions": apiError(401, "invalid_credentials", "Invalid email or password."),
    });
    await page.goto(accountRoutes.signIn);
    await page.getByLabel("Email", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Password", { exact: true }).fill("wrong password");
    await page.getByRole("button", { name: "Sign in" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Sign-in failed" });
    await expect(alert).toContainText("The email address or password is incorrect.");
    await expect(alert).toBeFocused();
    expect(api.callsTo("POST", "/api/v1/auth/sessions")[0].body).toEqual({
      email: "ada@example.com",
      password: "wrong password",
    });
  });

  test("states the retry delay after too many attempts", async ({ page }) => {
    await mockAccountsApi(page, {
      "POST /api/v1/auth/sessions": apiError(429, "too_many_attempts", "Too many attempts.", { "Retry-After": "90" }),
    });
    await page.goto(accountRoutes.signIn);
    await page.getByLabel("Email", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Password", { exact: true }).fill("wrong password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Sign-in failed" })).toContainText(
      "Too many attempts. For your security, try again in 2 minutes.",
    );
  });

  test("explains a network failure", async ({ page }) => {
    await mockAccountsApi(page, { "POST /api/v1/auth/sessions": "abort" });
    await page.goto(accountRoutes.signIn);
    await page.getByLabel("Email", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Password", { exact: true }).fill("some password");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Sign-in failed" })).toContainText(
      "We could not reach the server.",
    );
  });

  test("signs in, keeps only the refresh token and opens the account page", async ({ page }) => {
    await mockAccountsApi(page, { "POST /api/v1/auth/sessions": { status: 201, body: tokenBody("1") } });
    await page.goto(signInWithReturn(accountRoutes.settings));
    await page.getByLabel("Email", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Password", { exact: true }).fill("correct horse battery");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(new RegExp(`${accountRoutes.settings}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Your account" })).toBeVisible();
    await expect(page.getByTestId("me-header").getByText("ada@example.com", { exact: true })).toBeVisible();
    expect(await storedToken(page)).toBe("refresh-1");
    const persisted = await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }));
    expect(persisted).not.toContain("access-1");
  });

  test("fields are read-only until the page is interactive, so early typing is never lost", async ({ page, request }) => {
    // Seen with WebKit in CI: React erased text typed into the server-rendered form
    // before hydration. The server HTML now marks the fields read-only...
    const html = await (await request.get(accountRoutes.signIn)).text();
    expect(html).toMatch(/<input[^>]*name="email"[^>]*readOnly|<input[^>]*readOnly[^>]*name="email"/i);
    // ...and they become editable once React has hydrated.
    await page.goto(accountRoutes.signIn);
    await expect(page.getByLabel("Email", { exact: true })).toBeEditable();
    await expect(page.getByLabel("Password", { exact: true })).toBeEditable();
  });
});

test.describe("sign-up", () => {
  test("validates the password policy and the confirmation", async ({ page }) => {
    const api = await mockAccountsApi(page, {});
    await page.goto(accountRoutes.signUp);
    await expect(page.getByRole("heading", { level: 1, name: "Create an account" })).toBeVisible();
    const password = page.getByLabel("Password", { exact: true });
    await expect(password).toHaveAccessibleDescription(/10 to 128 characters/);
    await expect(page.getByLabel("Display name (optional)")).toBeVisible();

    await page.getByLabel("Email", { exact: true }).fill("ada@example.com");
    await password.fill("short");
    await page.getByLabel("Confirm password", { exact: true }).fill("different");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(password).toBeFocused();
    await expect(password).toHaveAccessibleDescription(/at least 10 characters \(5 so far\)/);
    await expect(page.getByLabel("Confirm password", { exact: true })).toHaveAccessibleDescription(
      /passwords do not match/,
    );
    expect(api.calls).toHaveLength(0);
  });

  test("maps email_taken to the email field", async ({ page }) => {
    await mockAccountsApi(page, {
      "POST /api/v1/accounts": apiError(409, "email_taken", "Email already registered."),
    });
    await page.goto(accountRoutes.signUp);
    const email = page.getByLabel("Email", { exact: true });
    await email.fill("ada@example.com");
    await page.getByLabel("Password", { exact: true }).fill("correct horse battery");
    await page.getByLabel("Confirm password", { exact: true }).fill("correct horse battery");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(email).toHaveAccessibleDescription(/already in use/);
    await expect(page.getByRole("alert").filter({ hasText: "could not be created" })).toBeVisible();
  });

  test("creates the account, signs in and opens the account page", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/accounts": { status: 201, body: accountBody({ display_name: "Ada" }) },
      "POST /api/v1/auth/sessions": { status: 201, body: tokenBody("1") },
    });
    await page.goto(accountRoutes.signUp);
    await page.getByLabel("Email", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Display name (optional)").fill("  Ada  ");
    await page.getByLabel("Password", { exact: true }).fill("correct horse battery");
    await page.getByLabel("Confirm password", { exact: true }).fill("correct horse battery");
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(new RegExp(`${accountRoutes.settings}$`));
    expect(api.callsTo("POST", "/api/v1/accounts")[0].body).toEqual({
      email: "ada@example.com",
      password: "correct horse battery",
      display_name: "Ada",
    });
  });
});

test.describe("account", () => {
  test("invites a signed-out visitor to sign in", async ({ page }) => {
    await page.goto(accountRoutes.settings);
    await expect(page.getByText("You are signed out.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      signInWithReturn(accountRoutes.settings),
    );
  });

  test("restores a stored session and handles a version conflict with If-Match", async ({ page }) => {
    await withStoredSession(page);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": { status: 200, body: tokenBody("1") },
      "PATCH /api/v1/accounts/me": [
        apiError(409, "version_conflict", "Outdated version."),
        { status: 200, body: accountBody({ display_name: "Countess", version: 3 }) },
      ],
      "GET /api/v1/accounts/me": { status: 200, body: accountBody({ display_name: "Ada L.", version: 2 }) },
    });
    await page.goto(accountRoutes.settings);
    const emailSection = page.getByRole("region", { name: "Email" });
    await expect(emailSection.getByText("ada@example.com", { exact: true })).toBeVisible();
    await expect(emailSection.getByText("Not verified")).toBeVisible();
    const profile = page.getByRole("region", { name: "Profile" });

    const name = profile.getByLabel("Display name (optional)");
    await expect(name).toHaveValue("Ada");
    await name.fill("Countess");
    await profile.getByRole("button", { name: "Save profile" }).click();
    await expect(profile.getByRole("status").filter({ hasText: "was not saved" })).toContainText(
      "changed somewhere else",
    );
    await expect(name).toHaveValue("Ada L.");
    expect(api.callsTo("PATCH", "/api/v1/accounts/me")[0].headers["if-match"]).toBe("1");
    expect(api.callsTo("PATCH", "/api/v1/accounts/me")[0].headers.authorization).toBe("Bearer access-1");

    await name.fill("Countess");
    await profile.getByRole("button", { name: "Save profile" }).click();
    await expect(profile.getByText("Profile saved.")).toBeVisible();
    expect(api.callsTo("PATCH", "/api/v1/accounts/me")[1].headers["if-match"]).toBe("2");
  });

  test("validates and submits a password change", async ({ page }) => {
    await withStoredSession(page);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": { status: 200, body: tokenBody("1") },
      "POST /api/v1/accounts/me/password": [
        apiError(401, "invalid_credentials", "Wrong password."),
        { status: 204 },
      ],
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Password" });
    const current = section.getByLabel("Current password", { exact: true });
    await section.getByRole("button", { name: "Change password" }).click();
    await expect(current).toBeFocused();

    await current.fill("wrong password");
    await section.getByLabel("New password", { exact: true }).fill("a brand new password");
    await section.getByLabel("Confirm new password", { exact: true }).fill("a brand new password");
    await section.getByRole("button", { name: "Change password" }).click();
    await expect(current).toBeFocused();
    await expect(current).toHaveAccessibleDescription(/password is incorrect/);
    // A wrong password is not mistaken for an expired token: no refresh, still signed in.
    expect(api.callsTo("POST", "/api/v1/auth/refresh")).toHaveLength(1);

    await current.fill("correct horse battery");
    await section.getByRole("button", { name: "Change password" }).click();
    await expect(section.getByText("Your password has been changed.")).toBeVisible();
    await expect(current).toHaveValue("");
  });

  test("deletes the account only after an explicit confirmation", async ({ page }) => {
    await withStoredSession(page);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": { status: 200, body: tokenBody("1") },
      "POST /api/v1/accounts/me/deletion": { status: 204 },
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Danger zone" });
    await section.getByRole("button", { name: "Delete my account…" }).click();
    const confirmForm = section.getByRole("form", { name: "Confirm account deletion" });
    const password = confirmForm.getByLabel("Password", { exact: true });
    await expect(password).toBeFocused();

    // Cancel returns to the first step.
    await confirmForm.getByRole("button", { name: "Cancel" }).click();
    await expect(section.getByRole("button", { name: "Delete my account…" })).toBeFocused();

    await section.getByRole("button", { name: "Delete my account…" }).click();
    await section.getByRole("button", { name: "Permanently delete my account" }).click();
    await expect(password).toHaveAccessibleDescription(/Enter your password to confirm/);
    const phrase = confirmForm.getByLabel("Type DELETE to confirm");
    await expect(phrase).toHaveAccessibleDescription(/Type DELETE to confirm/);
    expect(api.callsTo("POST", "/api/v1/accounts/me/deletion")).toHaveLength(0);

    // The typed confirmation must match exactly.
    await password.fill("correct horse battery");
    await phrase.fill("delete");
    await section.getByRole("button", { name: "Permanently delete my account" }).click();
    await expect(phrase).toBeFocused();
    await expect(phrase).toHaveAccessibleDescription(/capital letters/);
    expect(api.callsTo("POST", "/api/v1/accounts/me/deletion")).toHaveLength(0);

    await phrase.fill("DELETE");
    await section.getByRole("button", { name: "Permanently delete my account" }).click();
    await expect(page.getByText("Your account has been deleted.")).toBeVisible();
    expect(api.callsTo("POST", "/api/v1/accounts/me/deletion")[0].body).toEqual({
      password: "correct horse battery",
    });
    expect(await storedToken(page)).toBeNull();
  });

  test("sign-out clears the session even when the server cannot be reached", async ({ page }) => {
    await withStoredSession(page);
    await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": { status: 200, body: tokenBody("1") },
      "DELETE /api/v1/auth/sessions/current": "abort",
      "GET /api/v1/auth/sessions": { status: 200, body: { items: [sessionBody({ current: true })] } },
    });
    await page.goto(accountRoutes.settings);
    await page
      .getByRole("region", { name: "Sessions" })
      .getByRole("button", { name: "Sign out of this device" })
      .click();
    await expect(page.getByText("You are signed out.")).toBeVisible();
    expect(await storedToken(page)).toBeNull();
  });

  test("an expired stored session ends cleanly", async ({ page }) => {
    await withStoredSession(page);
    await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": apiError(401, "invalid_refresh_token", "Invalid refresh token."),
    });
    await page.goto(accountRoutes.settings);
    await expect(page.getByText("You are signed out.")).toBeVisible();
    expect(await storedToken(page)).toBeNull();
  });
});

test.describe("password reset", () => {
  test("requests a reset link", async ({ page }) => {
    const api = await mockAccountsApi(page, { "POST /api/v1/auth/password-reset": { status: 202 } });
    await page.goto(accountRoutes.resetPassword);
    await expect(page.getByRole("heading", { level: 1, name: "Reset your password" })).toBeVisible();
    const email = page.getByLabel("Email", { exact: true });
    await page.getByRole("button", { name: "Send the reset link" }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAccessibleDescription(/Enter your email address/);

    await email.fill("ada@example.com");
    await page.getByRole("button", { name: "Send the reset link" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Check your inbox" })).toContainText(
      "If an account exists for ada@example.com",
    );
    expect(api.callsTo("POST", "/api/v1/auth/password-reset")[0].body).toEqual({ email: "ada@example.com" });
  });

  test("an invalid or expired token is explained", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/password-reset/confirm": apiError(400, "invalid_token", "Invalid token."),
    });
    await page.goto(`${accountRoutes.resetPassword}?token=abc123`);
    await expect(page.getByRole("heading", { level: 1, name: "Choose a new password" })).toBeVisible();
    const password = page.getByLabel("New password", { exact: true });
    await password.fill("short");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(password).toHaveAccessibleDescription(/at least 10 characters/);

    await password.fill("a brand new password");
    await page.getByLabel("Confirm new password", { exact: true }).fill("a brand new password");
    await page.getByRole("button", { name: "Change password" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "could not be changed" });
    await expect(alert).toContainText("This reset link is invalid or has expired.");
    await expect(alert).toBeFocused();
    await expect(alert.getByRole("link", { name: "Request a new link" })).toHaveAttribute("href", accountRoutes.resetPassword);
    expect(api.callsTo("POST", "/api/v1/auth/password-reset/confirm")[0].body).toEqual({
      token: "abc123",
      new_password: "a brand new password",
    });
  });

  test("sets a new password with a valid token", async ({ page }) => {
    await mockAccountsApi(page, { "POST /api/v1/auth/password-reset/confirm": { status: 204 } });
    await page.goto(`${accountRoutes.resetPassword}?token=valid-token`);
    await page.getByLabel("New password", { exact: true }).fill("a brand new password");
    await page.getByLabel("Confirm new password", { exact: true }).fill("a brand new password");
    await page.getByRole("button", { name: "Change password" }).click();
    await expect(page.getByText("Your password has been changed.")).toBeVisible();
  });
});

test.describe("email verification", () => {
  test("without a token, explains where the link comes from", async ({ page }) => {
    await page.goto(accountRoutes.verifyEmail);
    await expect(page.getByRole("heading", { level: 1, name: "Verify your email address" })).toBeVisible();
    await expect(page.getByText("This page needs the link from your email.")).toBeVisible();
  });

  test("verifies only after confirmation, and explains an invalid token", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/accounts/email-verification": [apiError(400, "invalid_token", "Invalid token."), { status: 204 }],
    });
    await page.goto(`${accountRoutes.verifyEmail}?token=tok-1`);
    const button = page.getByRole("button", { name: "Verify my email address" });
    await expect(button).toBeVisible();
    expect(api.calls).toHaveLength(0); // Nothing is sent before the user confirms.

    await button.click();
    await expect(page.getByRole("alert").filter({ hasText: "Verification failed" })).toContainText(
      "This verification link is invalid or has expired.",
    );
    await button.click();
    await expect(page.getByText("Your email address is verified.")).toBeVisible();
    expect(api.callsTo("POST", "/api/v1/accounts/email-verification")[1].body).toEqual({ token: "tok-1" });
  });
});

test("account pages fit the viewport without horizontal scrolling", async ({ page }) => {
  for (const path of Object.values(accountRoutes)) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});
