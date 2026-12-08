import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { REFRESH_TOKEN_KEY, accountBody, apiError, mockAccountsApi, tokenBody, withStoredSession } from "./support/mock-accounts-api";
import { exportBody, sessionBody } from "./support/mock-account-settings";
import { accountRoutes } from "../src/modules/accounts/routes";

/**
 * Account settings (sessions, email change, data export) with the API
 * mocked at the browser level: rendering, accessible names, feedback and the
 * exact requests sent.
 */
const refresh = { status: 200, body: tokenBody("1") };
const current = sessionBody({ id: "11111111-1111-4111-8111-111111111111", current: true });
const phone = sessionBody({
  id: "22222222-2222-4222-8222-222222222222",
  device_label: "Safari on iPhone",
  last_used_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
});
const tablet = sessionBody({ id: "33333333-3333-4333-8333-333333333333", device_label: "Safari on iPad" });

/**
 * GET /auth/sessions answered from a mutable list (React may load it twice in
 * development, so a fixed queue of replies would be consumed unpredictably).
 */
function sessionStore(initial: ReturnType<typeof sessionBody>[]) {
  let items = [...initial];
  return {
    list: () => ({ status: 200, body: { items } }),
    remove: (id: string) => {
      items = items.filter((item) => item.id !== id);
    },
    keepCurrent: () => {
      items = items.filter((item) => item.current);
    },
  };
}

test.describe("sessions", () => {
  test("lists the devices, signs out one and then every other", async ({ page }) => {
    await withStoredSession(page);
    const store = sessionStore([phone, current, tablet]);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": refresh,
      "GET /api/v1/auth/sessions": () => store.list(),
      [`DELETE /api/v1/auth/sessions/${phone.id}`]: () => {
        store.remove(phone.id);
        return { status: 204 };
      },
      "DELETE /api/v1/auth/sessions/others": () => {
        store.keepCurrent();
        return { status: 200, body: { revoked: 1 } };
      },
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Sessions" });
    const list = section.getByRole("list", { name: "Signed-in devices" });
    await expect(list.getByRole("listitem")).toHaveCount(3);
    // The current device comes first and is labeled.
    await expect(list.getByRole("listitem").first()).toContainText("This device");
    // Then the most recently used first.
    await expect(list.getByRole("listitem").nth(1)).toContainText("Safari on iPad");
    await expect(list.getByRole("listitem").nth(2)).toContainText("Safari on iPhone");
    await expect(list.getByRole("listitem").nth(2)).toContainText("Last active 3 hours ago");

    await section.getByRole("button", { name: "Sign out Safari on iPhone" }).click();
    await expect(section.getByText("Safari on iPhone was signed out.")).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(2);
    expect(api.callsTo("DELETE", `/api/v1/auth/sessions/${phone.id}`)[0].headers.authorization).toBe(
      "Bearer access-1",
    );

    await section.getByRole("button", { name: "Sign out everywhere else" }).click();
    await expect(section.getByText("1 other session was signed out.")).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(1);
    await expect(section.getByRole("button", { name: "Sign out everywhere else" })).toHaveCount(0);
    // Still signed in here.
    expect(await page.evaluate((key) => localStorage.getItem(key), REFRESH_TOKEN_KEY)).toBe("refresh-1");
  });

  test("an already ended session is explained and the list refreshed", async ({ page }) => {
    await withStoredSession(page);
    const store = sessionStore([current, phone]);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": refresh,
      "GET /api/v1/auth/sessions": () => store.list(),
      [`DELETE /api/v1/auth/sessions/${phone.id}`]: () => {
        store.remove(phone.id); // Ended elsewhere in the meantime.
        return apiError(404, "session_not_found");
      },
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Sessions" });
    await section.getByRole("button", { name: "Sign out Safari on iPhone" }).click();
    await expect(section.getByRole("alert")).toContainText("This session has already ended.");
    await expect(section.getByRole("listitem")).toHaveCount(1);
    expect(api.callsTo("DELETE", `/api/v1/auth/sessions/${phone.id}`)).toHaveLength(1);
  });

  test("a failed list can be retried", async ({ page }) => {
    await withStoredSession(page);
    let failing = true;
    await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": refresh,
      "GET /api/v1/auth/sessions": () =>
        failing ? apiError(500, "internal_error") : { status: 200, body: { items: [current] } },
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Sessions" });
    await expect(section.getByRole("alert")).toContainText("The server ran into a problem");
    failing = false;
    await section.getByRole("button", { name: "Try again" }).click();
    await expect(section.getByRole("listitem")).toHaveCount(1);
  });
});

test.describe("email change", () => {
  test("validates, then sends the link to the new address", async ({ page }) => {
    await withStoredSession(page);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": refresh,
      "GET /api/v1/auth/sessions": { status: 200, body: { items: [current] } },
      "POST /api/v1/accounts/me/email-change": [
        apiError(401, "invalid_credentials"),
        { status: 202, body: { new_email: "ada.new@example.org", expires_at: "2026-12-09T10:00:00Z" } },
      ],
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Email" });
    await section.getByRole("button", { name: "Change email address…" }).click();
    const form = section.getByRole("form", { name: "Change email address" });
    const email = form.getByLabel("New email address");
    const password = form.getByLabel("Current password", { exact: true });
    await expect(email).toBeFocused();

    await email.fill("ADA@example.com");
    await form.getByRole("button", { name: "Send the confirmation link" }).click();
    await expect(email).toHaveAccessibleDescription(/different email address/);
    await expect(password).toHaveAccessibleDescription(/Enter your current password/);
    expect(api.callsTo("POST", "/api/v1/accounts/me/email-change")).toHaveLength(0);

    await email.fill("ada.new@example.org");
    await password.fill("wrong password");
    await form.getByRole("button", { name: "Send the confirmation link" }).click();
    await expect(password).toBeFocused();
    await expect(password).toHaveAccessibleDescription(/password is incorrect/);

    await password.fill("correct horse battery");
    await form.getByRole("button", { name: "Send the confirmation link" }).click();
    await expect(section.getByText("Check the new mailbox.")).toBeVisible();
    await expect(section).toContainText("ada.new@example.org");
    // The address shown is unchanged until the link is opened.
    await expect(section.getByText("ada@example.com", { exact: true })).toBeVisible();
    expect(api.callsTo("POST", "/api/v1/accounts/me/email-change")[1].body).toEqual({
      new_email: "ada.new@example.org",
      current_password: "correct horse battery",
    });
  });

  test("states the retry delay when rate limited", async ({ page }) => {
    await withStoredSession(page);
    await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": refresh,
      "GET /api/v1/auth/sessions": { status: 200, body: { items: [current] } },
      "POST /api/v1/accounts/me/email-change": apiError(429, "too_many_requests", "Too many", {
        "Retry-After": "120",
      }),
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Email" });
    await section.getByRole("button", { name: "Change email address…" }).click();
    await section.getByLabel("New email address").fill("new@example.org");
    await section.getByLabel("Current password", { exact: true }).fill("correct horse battery");
    await section.getByRole("button", { name: "Send the confirmation link" }).click();
    await expect(section.getByRole("alert")).toContainText("Try again in 2 minutes.");
  });

  test("the confirmation link of an email change is accepted on the verification page", async ({ page }) => {
    await mockAccountsApi(page, {
      "POST /api/v1/accounts/email-verification": [apiError(409, "email_taken"), { status: 204 }],
    });
    await page.goto(`${accountRoutes.verifyEmail}?token=tok-change`);
    await page.getByRole("button", { name: "Verify my email address" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Verification failed" })).toContainText(
      "Another account now uses this email address",
    );
  });
});

test.describe("data export", () => {
  test("downloads the export as a JSON file", async ({ page }) => {
    await withStoredSession(page);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": refresh,
      "GET /api/v1/auth/sessions": { status: 200, body: { items: [current] } },
      "GET /api/v1/accounts/me/export": { status: 200, body: exportBody() },
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Your data" });
    const download = page.waitForEvent("download");
    await section.getByRole("button", { name: "Download my data" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe("creative-ai-studio-export-2026-12-08.json");
    const content = JSON.parse(await readFile((await file.path())!, "utf8"));
    expect(content.account.email).toBe("ada@example.com");
    await expect(section.getByText("Your data is ready.")).toBeVisible();
    expect(api.callsTo("GET", "/api/v1/accounts/me/export")[0].headers.authorization).toBe("Bearer access-1");
  });

  test("explains a rate limit", async ({ page }) => {
    await withStoredSession(page);
    await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": refresh,
      "GET /api/v1/auth/sessions": { status: 200, body: { items: [current] } },
      "GET /api/v1/accounts/me/export": apiError(429, "too_many_requests", "Too many", { "Retry-After": "3600" }),
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Your data" });
    await section.getByRole("button", { name: "Download my data" }).click();
    await expect(section.getByRole("alert")).toContainText("Try again in 1 hour.");
  });
});

test("settings sections are in order and fit a phone screen", async ({ page }) => {
  await withStoredSession(page);
  await mockAccountsApi(page, {
    "POST /api/v1/auth/refresh": { status: 200, body: tokenBody("1", accountBody({ email_verified: true })) },
    "GET /api/v1/auth/sessions": { status: 200, body: { items: [current, phone] } },
  });
  await page.goto(accountRoutes.settings);
  await expect(page.getByRole("region", { name: "Sessions" }).getByRole("listitem")).toHaveCount(2);
  const titles = await page.getByRole("region").evaluateAll((regions) =>
    regions.map((region) => document.getElementById(region.getAttribute("aria-labelledby") ?? "")?.textContent),
  );
  expect(titles).toEqual(["Profile", "Email", "Password", "Sessions", "Your data", "Danger zone"]);
  await expect(page.getByRole("region", { name: "Email" }).getByText("Verified", { exact: true })).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const name of ["Sign out Safari on iPhone", "Sign out everywhere else", "Download my data"]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    expect(box!.height, name).toBeGreaterThanOrEqual(44);
  }
});
