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
    await expect(page.getByRole("heading", { level: 1, name: "Se connecter" })).toBeVisible();
    const form = page.getByRole("form", { name: "Se connecter" });
    const email = form.getByLabel("E-mail", { exact: true });
    const password = form.getByLabel("Mot de passe", { exact: true });
    await expect(email).toHaveAttribute("autocomplete", "email");
    await expect(password).toHaveAttribute("type", "password");
    await expect(password).toHaveAttribute("autocomplete", "current-password");

    await form.getByRole("button", { name: "Se connecter" }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(email).toHaveAccessibleDescription(/Saisis ton adresse e-mail\./);
    await expect(password).toHaveAccessibleDescription(/Saisis ton mot de passe/);

    await email.fill("not-an-email");
    await password.fill("x");
    await form.getByRole("button", { name: "Se connecter" }).click();
    await expect(email).toHaveAccessibleDescription(/Saisis une adresse e-mail valide, comme nom@exemple\.com\./);
    expect(api.calls).toHaveLength(0);
  });

  test("the password can be shown and hidden with a 44 px toggle", async ({ page }) => {
    await page.goto(accountRoutes.signIn);
    const password = page.getByLabel("Mot de passe", { exact: true });
    await password.fill("secret value");
    const toggle = page.getByRole("button", { name: "Afficher le mot de passe" });
    const box = await toggle.boundingBox();
    expect(box!.width).toBeGreaterThanOrEqual(44);
    expect(box!.height).toBeGreaterThanOrEqual(44);
    await toggle.click();
    await expect(password).toHaveAttribute("type", "text");
    await expect(page.getByRole("button", { name: "Masquer le mot de passe" })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Masquer le mot de passe" }).click();
    await expect(password).toHaveAttribute("type", "password");
  });

  test("shows invalid credentials and focuses the error", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/sessions": apiError(401, "invalid_credentials", "Invalid email or password."),
    });
    await page.goto(accountRoutes.signIn);
    await page.getByLabel("E-mail", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Mot de passe", { exact: true }).fill("wrong password");
    await page.getByRole("button", { name: "Se connecter" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "La connexion a échoué" });
    await expect(alert).toContainText("L'adresse e-mail ou le mot de passe est incorrect.");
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
    await page.getByLabel("E-mail", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Mot de passe", { exact: true }).fill("wrong password");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "La connexion a échoué" })).toContainText(
      "Trop de tentatives. Pour ta sécurité, réessaie dans 2 minutes.",
    );
  });

  test("explains a network failure", async ({ page }) => {
    await mockAccountsApi(page, { "POST /api/v1/auth/sessions": "abort" });
    await page.goto(accountRoutes.signIn);
    await page.getByLabel("E-mail", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Mot de passe", { exact: true }).fill("some password");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "La connexion a échoué" })).toContainText(
      "Impossible de joindre le serveur. Vérifie ta connexion et réessaie.",
    );
  });

  test("signs in, keeps only the refresh token and opens the account page", async ({ page }) => {
    await mockAccountsApi(page, { "POST /api/v1/auth/sessions": { status: 201, body: tokenBody("1") } });
    await page.goto(signInWithReturn(accountRoutes.settings));
    await page.getByLabel("E-mail", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Mot de passe", { exact: true }).fill("correct horse battery");
    await page.getByRole("button", { name: "Se connecter" }).click();
    await expect(page).toHaveURL(new RegExp(`${accountRoutes.settings}$`));
    await expect(page.getByRole("heading", { level: 1, name: "Ton compte" })).toBeVisible();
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
    await expect(page.getByLabel("E-mail", { exact: true })).toBeEditable();
    await expect(page.getByLabel("Mot de passe", { exact: true })).toBeEditable();
  });
});

test.describe("sign-up", () => {
  test("validates the password policy and the confirmation", async ({ page }) => {
    const api = await mockAccountsApi(page, {});
    await page.goto(accountRoutes.signUp);
    await expect(page.getByRole("heading", { level: 1, name: "Créer un compte" })).toBeVisible();
    const password = page.getByLabel("Mot de passe", { exact: true });
    await expect(password).toHaveAccessibleDescription(/De 10 à 128 caractères/);
    await expect(page.getByLabel("Nom affiché (facultatif)")).toBeVisible();

    await page.getByLabel("E-mail", { exact: true }).fill("ada@example.com");
    await password.fill("short");
    await page.getByLabel("Confirme le mot de passe", { exact: true }).fill("different");
    await page.getByRole("button", { name: "Créer le compte" }).click();
    await expect(password).toBeFocused();
    await expect(password).toHaveAccessibleDescription(/au moins 10 caractères \(5 pour l'instant\)/);
    await expect(page.getByLabel("Confirme le mot de passe", { exact: true })).toHaveAccessibleDescription(
      /Les mots de passe ne correspondent pas\./,
    );
    expect(api.calls).toHaveLength(0);
  });

  test("maps email_taken to the email field", async ({ page }) => {
    await mockAccountsApi(page, {
      "POST /api/v1/accounts": apiError(409, "email_taken", "Email already registered."),
    });
    await page.goto(accountRoutes.signUp);
    const email = page.getByLabel("E-mail", { exact: true });
    await email.fill("ada@example.com");
    await page.getByLabel("Mot de passe", { exact: true }).fill("correct horse battery");
    await page.getByLabel("Confirme le mot de passe", { exact: true }).fill("correct horse battery");
    await page.getByRole("button", { name: "Créer le compte" }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAttribute("aria-invalid", "true");
    await expect(email).toHaveAccessibleDescription(/Cette adresse e-mail est déjà utilisée\. Connecte-toi ou réinitialise t/);
    await expect(page.getByRole("alert").filter({ hasText: "Le compte n'a pas pu être créé" })).toBeVisible();
  });

  test("creates the account, signs in and opens the account page", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/accounts": { status: 201, body: accountBody({ display_name: "Ada" }) },
      "POST /api/v1/auth/sessions": { status: 201, body: tokenBody("1") },
    });
    await page.goto(accountRoutes.signUp);
    await page.getByLabel("E-mail", { exact: true }).fill("ada@example.com");
    await page.getByLabel("Nom affiché (facultatif)").fill("  Ada  ");
    await page.getByLabel("Mot de passe", { exact: true }).fill("correct horse battery");
    await page.getByLabel("Confirme le mot de passe", { exact: true }).fill("correct horse battery");
    await page.getByRole("button", { name: "Créer le compte" }).click();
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
    await expect(page.getByText("Tu es déconnecté. Connecte-toi pour gérer ton compte.")).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Se connecter" })).toHaveAttribute(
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
    const emailSection = page.getByRole("region", { name: "E-mail" });
    await expect(emailSection.getByText("ada@example.com", { exact: true })).toBeVisible();
    await expect(emailSection.getByText("Non vérifiée")).toBeVisible();
    const profile = page.getByRole("region", { name: "Profil" });

    const name = profile.getByLabel("Nom affiché (facultatif)");
    await expect(name).toHaveValue("Ada");
    await name.fill("Countess");
    await profile.getByRole("button", { name: "Enregistrer le profil" }).click();
    await expect(profile.getByRole("status").filter({ hasText: "n'a pas été enregistré" })).toContainText(
      "Ton profil a été modifié ailleurs (un autre onglet ou appareil). La dernière version est affichée : vérifie-la et enregistre à nouveau.",
    );
    await expect(name).toHaveValue("Ada L.");
    expect(api.callsTo("PATCH", "/api/v1/accounts/me")[0].headers["if-match"]).toBe("1");
    expect(api.callsTo("PATCH", "/api/v1/accounts/me")[0].headers.authorization).toBe("Bearer access-1");

    await name.fill("Countess");
    await profile.getByRole("button", { name: "Enregistrer le profil" }).click();
    await expect(profile.getByText("Profil enregistré.")).toBeVisible();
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
    const section = page.getByRole("region", { name: "Mot de passe" });
    const current = section.getByLabel("Mot de passe actuel", { exact: true });
    await section.getByRole("button", { name: "Changer le mot de passe" }).click();
    await expect(current).toBeFocused();

    await current.fill("wrong password");
    await section.getByLabel("Nouveau mot de passe", { exact: true }).fill("a brand new password");
    await section.getByLabel("Confirme le nouveau mot de passe", { exact: true }).fill("a brand new password");
    await section.getByRole("button", { name: "Changer le mot de passe" }).click();
    await expect(current).toBeFocused();
    await expect(current).toHaveAccessibleDescription(/mot de passe est incorrect/);
    // A wrong password is not mistaken for an expired token: no refresh, still signed in.
    expect(api.callsTo("POST", "/api/v1/auth/refresh")).toHaveLength(1);

    await current.fill("correct horse battery");
    await section.getByRole("button", { name: "Changer le mot de passe" }).click();
    await expect(section.getByText("Ton mot de passe a été changé.")).toBeVisible();
    await expect(current).toHaveValue("");
  });

  test("deletes the account only after an explicit confirmation", async ({ page }) => {
    await withStoredSession(page);
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": { status: 200, body: tokenBody("1") },
      "POST /api/v1/accounts/me/deletion": { status: 204 },
    });
    await page.goto(accountRoutes.settings);
    const section = page.getByRole("region", { name: "Zone sensible" });
    await section.getByRole("button", { name: "Supprimer mon compte…" }).click();
    const confirmForm = section.getByRole("form", { name: "Confirmer la suppression du compte" });
    const password = confirmForm.getByLabel("Mot de passe", { exact: true });
    await expect(password).toBeFocused();

    // Cancel returns to the first step.
    await confirmForm.getByRole("button", { name: "Annuler" }).click();
    await expect(section.getByRole("button", { name: "Supprimer mon compte…" })).toBeFocused();

    await section.getByRole("button", { name: "Supprimer mon compte…" }).click();
    await section.getByRole("button", { name: "Supprimer définitivement mon compte" }).click();
    await expect(password).toHaveAccessibleDescription(/Saisis ton mot de passe pour confirmer\./);
    const phrase = confirmForm.getByLabel("Tape DELETE pour confirmer");
    await expect(phrase).toHaveAccessibleDescription(/Tape DELETE pour confirmer/);
    expect(api.callsTo("POST", "/api/v1/accounts/me/deletion")).toHaveLength(0);

    // The typed confirmation must match exactly.
    await password.fill("correct horse battery");
    await phrase.fill("delete");
    await section.getByRole("button", { name: "Supprimer définitivement mon compte" }).click();
    await expect(phrase).toBeFocused();
    await expect(phrase).toHaveAccessibleDescription(/en majuscules, exactement comme affiché\./);
    expect(api.callsTo("POST", "/api/v1/accounts/me/deletion")).toHaveLength(0);

    await phrase.fill("DELETE");
    await section.getByRole("button", { name: "Supprimer définitivement mon compte" }).click();
    await expect(page.getByText("Ton compte a été supprimé.")).toBeVisible();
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
      .getByRole("button", { name: "Se déconnecter de cet appareil" })
      .click();
    await expect(page.getByText("Tu es déconnecté. Connecte-toi pour gérer ton compte.")).toBeVisible();
    expect(await storedToken(page)).toBeNull();
  });

  test("an expired stored session ends cleanly", async ({ page }) => {
    await withStoredSession(page);
    await mockAccountsApi(page, {
      "POST /api/v1/auth/refresh": apiError(401, "invalid_refresh_token", "Invalid refresh token."),
    });
    await page.goto(accountRoutes.settings);
    await expect(page.getByText("Tu es déconnecté. Connecte-toi pour gérer ton compte.")).toBeVisible();
    expect(await storedToken(page)).toBeNull();
  });
});

test.describe("password reset", () => {
  test("requests a reset link", async ({ page }) => {
    const api = await mockAccountsApi(page, { "POST /api/v1/auth/password-reset": { status: 202 } });
    await page.goto(accountRoutes.resetPassword);
    await expect(page.getByRole("heading", { level: 1, name: "Réinitialiser ton mot de passe" })).toBeVisible();
    const email = page.getByLabel("E-mail", { exact: true });
    await page.getByRole("button", { name: "Envoyer le lien" }).click();
    await expect(email).toBeFocused();
    await expect(email).toHaveAccessibleDescription(/Saisis ton adresse e-mail\./);

    await email.fill("ada@example.com");
    await page.getByRole("button", { name: "Envoyer le lien" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Regarde ta boîte mail" })).toContainText(
      "Si un compte existe pour ada@example.com",
    );
    expect(api.callsTo("POST", "/api/v1/auth/password-reset")[0].body).toEqual({ email: "ada@example.com" });
  });

  test("an invalid or expired token is explained", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/auth/password-reset/confirm": apiError(400, "invalid_token", "Invalid token."),
    });
    await page.goto(`${accountRoutes.resetPassword}?token=abc123`);
    await expect(page.getByRole("heading", { level: 1, name: "Choisis un nouveau mot de passe" })).toBeVisible();
    const password = page.getByLabel("Nouveau mot de passe", { exact: true });
    await password.fill("short");
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await expect(password).toHaveAccessibleDescription(/au moins 10 caractères/);

    await password.fill("a brand new password");
    await page.getByLabel("Confirme le nouveau mot de passe", { exact: true }).fill("a brand new password");
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    const alert = page.getByRole("alert").filter({ hasText: "Le mot de passe n'a pas pu être changé" });
    await expect(alert).toContainText("Ce lien est invalide ou a expiré. Demande un nouveau lien ci-dessous.");
    await expect(alert).toBeFocused();
    await expect(alert.getByRole("link", { name: "Demander un nouveau lien" })).toHaveAttribute("href", accountRoutes.resetPassword);
    expect(api.callsTo("POST", "/api/v1/auth/password-reset/confirm")[0].body).toEqual({
      token: "abc123",
      new_password: "a brand new password",
    });
  });

  test("sets a new password with a valid token", async ({ page }) => {
    await mockAccountsApi(page, { "POST /api/v1/auth/password-reset/confirm": { status: 204 } });
    await page.goto(`${accountRoutes.resetPassword}?token=valid-token`);
    await page.getByLabel("Nouveau mot de passe", { exact: true }).fill("a brand new password");
    await page.getByLabel("Confirme le nouveau mot de passe", { exact: true }).fill("a brand new password");
    await page.getByRole("button", { name: "Changer le mot de passe" }).click();
    await expect(page.getByText("Ton mot de passe a été changé.")).toBeVisible();
  });
});

test.describe("email verification", () => {
  test("without a token, explains where the link comes from", async ({ page }) => {
    await page.goto(accountRoutes.verifyEmail);
    await expect(page.getByRole("heading", { level: 1, name: "Vérifie ton adresse e-mail" })).toBeVisible();
    await expect(page.getByText("Cette page a besoin du lien reçu par e-mail.")).toBeVisible();
  });

  test("verifies only after confirmation, and explains an invalid token", async ({ page }) => {
    const api = await mockAccountsApi(page, {
      "POST /api/v1/accounts/email-verification": [apiError(400, "invalid_token", "Invalid token."), { status: 204 }],
    });
    await page.goto(`${accountRoutes.verifyEmail}?token=tok-1`);
    const button = page.getByRole("button", { name: "Vérifier mon adresse e-mail" });
    await expect(button).toBeVisible();
    expect(api.calls).toHaveLength(0); // Nothing is sent before the user confirms.

    await button.click();
    await expect(page.getByRole("alert").filter({ hasText: "La vérification a échoué" })).toContainText(
      "Ce lien de vérification est invalide ou a expiré. Demandes-en un nouveau depuis la page de ton compte.",
    );
    await button.click();
    await expect(page.getByText("Ton adresse e-mail est vérifiée.")).toBeVisible();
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
