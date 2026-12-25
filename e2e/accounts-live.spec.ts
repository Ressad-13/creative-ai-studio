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
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(email);
  await signUp.getByLabel("Nom affiché").fill("Ada");
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();

  await expect(page).toHaveURL(/\/account\/settings$/);
  await expect(page.getByRole("heading", { level: 1, name: "Ton compte" })).toBeVisible();
  await expect(page.getByTestId("me-header").getByText(email)).toBeVisible();

  const profile = page.getByRole("form", { name: "Profil" });
  await profile.getByLabel("Nom affiché").fill("Ada Lovelace");
  await profile.getByRole("button", { name: "Enregistrer le profil" }).click();
  await expect(page.getByText("Profil enregistré.")).toBeVisible();

  await page
    .getByRole("region", { name: "Sessions" })
    .getByRole("button", { name: "Se déconnecter de cet appareil" })
    .click();
  await expect(page.getByText("Tu es déconnecté. Connecte-toi pour gérer ton compte.")).toBeVisible();
  await page.goto("/account/sign-in");
  const signIn = page.getByRole("form", { name: "Se connecter" });
  await signIn.getByLabel("E-mail", { exact: true }).fill(email);
  await signIn.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signIn.getByRole("button", { name: "Se connecter" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);
  await expect(page.getByRole("form", { name: "Profil" }).getByLabel("Nom affiché")).toHaveValue(
    "Ada Lovelace",
  );
});
