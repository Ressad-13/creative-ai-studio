import { expect, test, type APIRequestContext } from "@playwright/test";
import { projectRoutes } from "../src/modules/projects/routes";

/**
 * Projects end to end against the real backend and database (no mocked
 * route): sign-up, create, rename, operations appended through the API,
 * undo/redo from the UI, named version create and restore, trash and
 * restore. Needs a backend with DATABASE_URL and the migrations applied
 * (CI: Docker Compose). Without a database the backend answers 503 and the
 * test is skipped.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";

async function apiToken(request: APIRequestContext, email: string): Promise<string> {
  const response = await request.post(`${apiUrl}/api/v1/auth/sessions`, { data: { email, password } });
  expect(response.status()).toBe(201);
  return (await response.json()).access_token as string;
}

async function appendOperation(request: APIRequestContext, token: string, projectId: string, parameters: Record<string, unknown>) {
  const headers = { Authorization: `Bearer ${token}` };
  const project = await (await request.get(`${apiUrl}/api/v1/projects/${projectId}`, { headers })).json();
  const response = await request.post(`${apiUrl}/api/v1/projects/${projectId}/operations`, {
    headers,
    data: {
      type: "photo.adjust_exposure",
      parameters,
      base_sequence: project.head_sequence,
      client_operation_id: crypto.randomUUID(),
      author_device: "E2E API client",
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).sequence as number;
}

test("projects can be created, edited, versioned and trashed through the real API", async ({ page, request }, testInfo) => {
  const probe = await request.get(`${apiUrl}/api/v1/projects`);
  test.skip(probe.status() === 503, "backend without database");

  // Sign up (automatic sign-in).
  const email = `e2e-projects-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Créer un compte" });
  await signUp.getByLabel("E-mail", { exact: true }).fill(email);
  await signUp.getByLabel("Mot de passe", { exact: true }).fill(password);
  await signUp.getByLabel("Confirme le mot de passe").fill(password);
  await signUp.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  // Create a project.
  await page.goto(projectRoutes.list);
  await expect(page.getByText("Aucun projet pour l'instant")).toBeVisible();
  await page.getByRole("button", { name: "Nouveau projet" }).click();
  const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
  await dialog.getByLabel("Nom").fill("Live project");
  await dialog.getByLabel("Type").selectOption("photo");
  await dialog.getByRole("button", { name: "Créer le projet" }).click();
  await expect(page).toHaveURL(/\/project-management\/[0-9a-f-]{36}$/);
  const projectId = page.url().split("/").at(-1)!;
  await expect(page.getByRole("heading", { level: 1, name: "Live project" })).toBeVisible();

  // Rename.
  const rename = page.getByRole("form", { name: "Renommer le projet" });
  await rename.getByLabel("Nom du projet").fill("Live project renamed");
  await rename.getByRole("button", { name: "Enregistrer le nom" }).click();
  await expect(rename.getByText("Nom enregistré.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Live project renamed" })).toBeVisible();

  // Two operations appended through the API by another client.
  const token = await apiToken(request, email);
  await appendOperation(request, token, projectId, { ev: 0.3 });
  await appendOperation(request, token, projectId, { ev: 0.6 });
  const history = page.getByRole("region", { name: "Historique" });
  await history.getByRole("button", { name: "Actualiser l'historique" }).click();
  const operations = history.getByRole("list", { name: "Opérations, les plus récentes d'abord" });
  await expect(operations.getByRole("listitem")).toHaveCount(2);
  await expect(operations.getByRole("listitem").first()).toContainText("E2E API client");
  await expect(history.getByText("État actuel : n° 2.")).toBeVisible();

  // Undo and redo from the UI.
  await expect(history.getByRole("button", { name: "Rétablir" })).toBeDisabled();
  await history.getByRole("button", { name: "Annuler" }).click();
  await expect(history.getByText("Annulé")).toBeVisible();
  await expect(operations.getByRole("listitem").first()).toContainText("Historique : retour à l'état n° 1");
  await history.getByRole("button", { name: "Rétablir" }).click();
  await expect(history.getByText("Rétabli", { exact: true })).toBeVisible();
  await expect(operations.getByRole("listitem").first()).toContainText("Historique : retour à l'état n° 2");
  await expect(history.getByText("État actuel : n° 4.")).toBeVisible();
  await history.getByRole("button", { name: "Rétablir" }).click();
  await expect(history.getByText("Il n'y a rien à rétablir.")).toBeVisible();
  await expect(history.getByRole("button", { name: "Rétablir" })).toBeDisabled();

  // Named version, then a newer edit, then restore the version.
  const versions = page.getByRole("region", { name: "Versions" });
  await versions.getByLabel("Nom de la version").fill("Before the big edit");
  await versions.getByRole("button", { name: "Enregistrer la version" }).click();
  await expect(versions.getByText("« Before the big edit » renvoie à l'état n° 4.")).toBeVisible();
  await appendOperation(request, token, projectId, { ev: 2 });
  // The page is behind (head 4 vs 5): the restore gets sequence_conflict and reloads.
  await versions.getByRole("button", { name: "Restaurer la version Before the big edit" }).click();
  await expect(versions.getByText("L'historique a changé")).toBeVisible();
  await expect(history.getByText("État actuel : n° 5.")).toBeVisible();
  await versions.getByRole("button", { name: "Restaurer la version Before the big edit" }).click();
  await expect(versions.getByText("Version restaurée")).toBeVisible();
  await expect(history.getByText("État actuel : n° 6.")).toBeVisible();
  await expect(operations.getByRole("listitem").first()).toContainText("Historique : retour à l'état n° 4");

  // Move to the trash from the detail page, restore from the trash view.
  await page.getByRole("button", { name: "Mettre à la corbeille" }).click();
  await page.getByRole("group", { name: /Mettre ce projet à la corbeille \? Tu pourras le restaurer plus tard\./ }).getByRole("button", { name: "Mettre à la corbeille" }).click();
  await expect(page.getByText("Ce projet est dans la corbeille")).toBeVisible();
  await page.getByRole("link", { name: "Tous les projets" }).click();
  await expect(page.getByText("Aucun projet pour l'instant")).toBeVisible();
  await page.getByRole("button", { name: "Corbeille" }).click();
  await page.getByRole("button", { name: "Restaurer Live project renamed" }).click();
  await expect(page.getByText("« Live project renamed » a été restauré dans tes projets.")).toBeVisible();
  await page.getByRole("button", { name: "Projets", exact: true }).click();
  await expect(page.getByRole("link", { name: /Live project renamed/ })).toBeVisible();
});
