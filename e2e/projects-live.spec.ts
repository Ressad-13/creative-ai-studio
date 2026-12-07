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
  const signUp = page.getByRole("form", { name: "Create an account" });
  await signUp.getByLabel("Email", { exact: true }).fill(email);
  await signUp.getByLabel("Password", { exact: true }).fill(password);
  await signUp.getByLabel("Confirm password").fill(password);
  await signUp.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  // Create a project.
  await page.goto(projectRoutes.list);
  await expect(page.getByText("No projects yet")).toBeVisible();
  await page.getByRole("button", { name: "New project" }).click();
  const dialog = page.getByRole("dialog", { name: "New project" });
  await dialog.getByLabel("Name").fill("Live project");
  await dialog.getByLabel("Kind").selectOption("photo");
  await dialog.getByRole("button", { name: "Create project" }).click();
  await expect(page).toHaveURL(/\/project-management\/[0-9a-f-]{36}$/);
  const projectId = page.url().split("/").at(-1)!;
  await expect(page.getByRole("heading", { level: 1, name: "Live project" })).toBeVisible();

  // Rename.
  const rename = page.getByRole("form", { name: "Rename project" });
  await rename.getByLabel("Project name").fill("Live project renamed");
  await rename.getByRole("button", { name: "Save name" }).click();
  await expect(rename.getByText("Name saved.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Live project renamed" })).toBeVisible();

  // Two operations appended through the API by another client.
  const token = await apiToken(request, email);
  await appendOperation(request, token, projectId, { ev: 0.3 });
  await appendOperation(request, token, projectId, { ev: 0.6 });
  const history = page.getByRole("region", { name: "History" });
  await history.getByRole("button", { name: "Refresh the history" }).click();
  const operations = history.getByRole("list", { name: "Operations, newest first" });
  await expect(operations.getByRole("listitem")).toHaveCount(2);
  await expect(operations.getByRole("listitem").first()).toContainText("E2E API client");
  await expect(history.getByText("Current state: #2.")).toBeVisible();

  // Undo and redo from the UI.
  await expect(history.getByRole("button", { name: "Redo" })).toBeDisabled();
  await history.getByRole("button", { name: "Undo" }).click();
  await expect(history.getByText("Undone")).toBeVisible();
  await expect(operations.getByRole("listitem").first()).toContainText("History: back to state #1");
  await history.getByRole("button", { name: "Redo" }).click();
  await expect(history.getByText("Redone")).toBeVisible();
  await expect(operations.getByRole("listitem").first()).toContainText("History: back to state #2");
  await expect(history.getByText("Current state: #4.")).toBeVisible();
  await history.getByRole("button", { name: "Redo" }).click();
  await expect(history.getByText("There is nothing to redo.")).toBeVisible();
  await expect(history.getByRole("button", { name: "Redo" })).toBeDisabled();

  // Named version, then a newer edit, then restore the version.
  const versions = page.getByRole("region", { name: "Versions" });
  await versions.getByLabel("Version name").fill("Before the big edit");
  await versions.getByRole("button", { name: "Save version" }).click();
  await expect(versions.getByText('"Before the big edit" points to state #4.')).toBeVisible();
  await appendOperation(request, token, projectId, { ev: 2 });
  // The page is behind (head 4 vs 5): the restore gets sequence_conflict and reloads.
  await versions.getByRole("button", { name: "Restore version Before the big edit" }).click();
  await expect(versions.getByText("The history changed")).toBeVisible();
  await expect(history.getByText("Current state: #5.")).toBeVisible();
  await versions.getByRole("button", { name: "Restore version Before the big edit" }).click();
  await expect(versions.getByText("Version restored")).toBeVisible();
  await expect(history.getByText("Current state: #6.")).toBeVisible();
  await expect(operations.getByRole("listitem").first()).toContainText("History: back to state #4");

  // Move to the trash from the detail page, restore from the trash view.
  await page.getByRole("button", { name: "Move to trash" }).click();
  await page.getByRole("group", { name: /Move this project to the trash/ }).getByRole("button", { name: "Move to trash" }).click();
  await expect(page.getByText("This project is in the trash")).toBeVisible();
  await page.getByRole("link", { name: "All projects" }).click();
  await expect(page.getByText("No projects yet")).toBeVisible();
  await page.getByRole("button", { name: "Trash" }).click();
  await page.getByRole("button", { name: "Restore Live project renamed" }).click();
  await expect(page.getByText('"Live project renamed" was restored to your projects.')).toBeVisible();
  await page.getByRole("button", { name: "Projects", exact: true }).click();
  await expect(page.getByRole("link", { name: /Live project renamed/ })).toBeVisible();
});
