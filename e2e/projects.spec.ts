import { expect, test, type Page, type Request } from "@playwright/test";
import { apiError, mockAccountsApi, tokenBody, withStoredSession, type MockHandler } from "./support/mock-accounts-api";
import { projectRoutes } from "../src/modules/projects/routes";

/**
 * Project pages in a real browser, with the projects API mocked at the
 * browser level (page.route): rendering, accessible names, pending and error
 * states, conflict handling and focus. The live suite (projects-live.spec.ts)
 * runs the same flows against the real backend.
 */

const PROJECT_ID = "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10";
const projectPath = `/api/v1/projects/${PROJECT_ID}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function project(overrides: Record<string, unknown> = {}) {
  return {
    id: PROJECT_ID,
    name: "Holiday",
    kind: "photo",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-02T10:00:00Z",
    version: 3,
    head_sequence: 2,
    deleted_at: null,
    ...overrides,
  };
}

function operation(sequence: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    project_id: PROJECT_ID,
    sequence,
    type: "photo.adjust_exposure",
    parameters: { ev: 0.5 },
    client_operation_id: `10000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
    author_device: "iPhone",
    created_at: "2026-12-02T10:00:00Z",
    ...overrides,
  };
}

const pageOf = (items: unknown[], next_cursor: string | null = null) => ({ status: 200, body: { items, next_cursor } });

async function signedIn(page: Page, handlers: Record<string, MockHandler | MockHandler[]>) {
  await withStoredSession(page);
  return mockAccountsApi(page, { "POST /api/v1/auth/refresh": { status: 200, body: tokenBody("1") }, ...handlers });
}

const searchParam = (request: Request, name: string) => new URL(request.url()).searchParams.get(name);

test.describe("projects list", () => {
  test("sends a signed-out visitor to sign-in with a return path", async ({ page }) => {
    await mockAccountsApi(page, {});
    await page.goto(projectRoutes.list);
    await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Fproject-management$/);
  });

  test("shows the empty state, validates and creates a project, then opens it", async ({ page }) => {
    let created = false;
    const api = await signedIn(page, {
      "GET /api/v1/projects": () => pageOf(created ? [project({ head_sequence: 0 })] : []),
      "POST /api/v1/projects": () => {
        created = true;
        return { status: 201, body: project({ head_sequence: 0, version: 1 }) };
      },
      [`GET ${projectPath}`]: { status: 200, body: project({ head_sequence: 0, version: 1 }) },
      [`GET ${projectPath}/versions`]: pageOf([]),
    });
    await page.goto(projectRoutes.list);
    await expect(page.getByRole("heading", { level: 1, name: "Projets" })).toBeVisible();
    await expect(page.getByText("Aucun projet pour l'instant")).toBeVisible();

    await page.getByRole("button", { name: "Nouveau projet" }).click();
    const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
    const name = dialog.getByLabel("Nom");
    await expect(name).toBeFocused();
    await dialog.getByRole("button", { name: "Créer le projet" }).click();
    await expect(name).toHaveAccessibleDescription(/Saisis un nom de projet/);
    expect(api.callsTo("POST", "/api/v1/projects")).toHaveLength(0);

    await name.fill("  Holiday ");
    await dialog.getByLabel("Type").selectOption("video");
    await dialog.getByRole("button", { name: "Créer le projet" }).click();
    await expect(page).toHaveURL(projectRoutes.detail(PROJECT_ID));
    await expect(page.getByRole("heading", { level: 1, name: "Holiday" })).toBeVisible();
    expect(api.callsTo("POST", "/api/v1/projects")[0].body).toEqual({ name: "Holiday", kind: "video" });
    expect(api.callsTo("GET", "/api/v1/projects")[0].headers.authorization).toBe("Bearer access-1");
  });

  test("closes the dialog with Escape and returns the focus", async ({ page }) => {
    await signedIn(page, { "GET /api/v1/projects": pageOf([]) });
    await page.goto(projectRoutes.list);
    const opener = page.getByRole("button", { name: "Nouveau projet" });
    await opener.click();
    await expect(page.getByRole("dialog", { name: "Nouveau projet" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test("loads more projects with the cursor", async ({ page }) => {
    const api = await signedIn(page, {
      "GET /api/v1/projects": (request) =>
        searchParam(request, "cursor") === "next-1"
          ? pageOf([project({ id: "p-3", name: "Third" })])
          : pageOf([project({ id: "p-1", name: "First" }), project({ id: "p-2", name: "Second" })], "next-1"),
    });
    await page.goto(projectRoutes.list);
    const list = page.getByRole("list", { name: "Projets" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await page.getByRole("button", { name: "Afficher plus" }).click();
    await expect(list.getByRole("listitem")).toHaveCount(3);
    await expect(page.getByRole("button", { name: "Afficher plus" })).toBeHidden();
    await expect(list.getByRole("link", { name: /Third/ })).toHaveAttribute("href", projectRoutes.detail("p-3"));
    expect(api.callsTo("GET", "/api/v1/projects")).toHaveLength(2);
  });

  test("shows a load error with a retry", async ({ page }) => {
    await signedIn(page, {
      "GET /api/v1/projects": [apiError(500, "internal_error", "Traceback secret"), pageOf([project()])],
    });
    await page.goto(projectRoutes.list);
    const alert = page.getByRole("alert").filter({ hasText: "Les projets n'ont pas pu être chargés" });
    await expect(alert).toContainText("Le serveur a rencontré un problème. Réessaie dans un instant.");
    await expect(alert).not.toContainText("Traceback");
    await page.getByRole("button", { name: "Réessayer" }).click();
    await expect(page.getByRole("link", { name: /Holiday/ })).toBeVisible();
  });

  test("the trash restores a project and deletes another permanently after confirmation", async ({ page }) => {
    const trashed = (id: string, name: string) => project({ id, name, deleted_at: "2026-12-03T10:00:00Z" });
    const api = await signedIn(page, {
      "GET /api/v1/projects": (request) =>
        searchParam(request, "only_deleted") === "true" ? pageOf([trashed("t-1", "Old"), trashed("t-2", "Older")]) : pageOf([]),
      "POST /api/v1/projects/t-1/restore": { status: 200, body: project({ id: "t-1", name: "Old" }) },
      "DELETE /api/v1/projects/t-2": { status: 204 },
    });
    await page.goto(projectRoutes.list);
    await page.getByRole("button", { name: "Corbeille" }).click();
    await expect(page.getByRole("button", { name: "Corbeille" })).toHaveAttribute("aria-pressed", "true");
    const list = page.getByRole("list", { name: "Projets dans la corbeille" });
    await expect(list.getByRole("listitem")).toHaveCount(2);

    await page.getByRole("button", { name: "Restaurer Old", exact: true }).click();
    await expect(page.getByText("« Old » a été restauré dans tes projets.")).toBeVisible();
    await expect(list.getByRole("listitem")).toHaveCount(1);

    await page.getByRole("button", { name: "Supprimer définitivement Older" }).click();
    const cancel = page.getByRole("button", { name: "Annuler" });
    await expect(cancel).toBeFocused();
    expect(api.callsTo("DELETE", "/api/v1/projects/t-2")).toHaveLength(0);
    await page.getByRole("button", { name: "Supprimer définitivement" }).click();
    await expect(page.getByText("« Older » a été supprimé définitivement.")).toBeVisible();
    await expect(page.getByText("La corbeille est vide")).toBeVisible();
    const deletion = api.callsTo("DELETE", "/api/v1/projects/t-2")[0];
    expect(deletion).toBeTruthy();
    expect(api.calls.find((call) => call.method === "DELETE")).toBeTruthy();
  });
});

test.describe("project detail", () => {
  test("renames with If-Match and recovers from a version conflict", async ({ page }) => {
    let current = project();
    const api = await signedIn(page, {
      [`GET ${projectPath}`]: () => ({ status: 200, body: current }),
      [`PATCH ${projectPath}`]: [
        () => {
          // Another device renamed the project meanwhile.
          current = project({ name: "Renamed elsewhere", version: 4 });
          return apiError(409, "version_conflict");
        },
        () => {
          current = project({ name: "Summer", version: 5 });
          return { status: 200, body: current };
        },
      ],
      [`GET ${projectPath}/operations`]: pageOf([operation(2), operation(1)]),
      [`GET ${projectPath}/versions`]: pageOf([]),
    });
    await page.goto(projectRoutes.detail(PROJECT_ID));
    const form = page.getByRole("form", { name: "Renommer le projet" });
    const name = form.getByLabel("Nom du projet");
    await expect(name).toHaveValue("Holiday");

    await name.fill("Summer");
    await form.getByRole("button", { name: "Enregistrer le nom" }).click();
    const warning = form.getByRole("status").filter({ hasText: "Le projet n'a pas été renommé" });
    await expect(warning).toContainText("modifié dans un autre onglet ou sur un autre appareil");
    await expect(warning).toBeFocused();
    await expect(name).toHaveValue("Renamed elsewhere");
    await expect(page.getByRole("heading", { level: 1, name: "Renamed elsewhere" })).toBeVisible();

    await name.fill("Summer");
    await form.getByRole("button", { name: "Enregistrer le nom" }).click();
    await expect(form.getByText("Nom enregistré.")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1, name: "Summer" })).toBeVisible();
    const patches = api.callsTo("PATCH", projectPath);
    expect(patches.map((call) => call.headers["if-match"])).toEqual(['"3"', '"4"']);
    expect(patches[1].body).toEqual({ name: "Summer" });
  });

  test("lists the history and handles undo, redo and their conflicts", async ({ page }) => {
    let current = project({ head_sequence: 2 });
    const revert = (sequence: number, to: number) => operation(sequence, { type: "history.revert", parameters: { to_sequence: to }, author_device: "Web · Linux" });
    let log = [operation(2), operation(1, { author_device: null })];
    const api = await signedIn(page, {
      [`GET ${projectPath}`]: () => ({ status: 200, body: current }),
      [`GET ${projectPath}/operations`]: () => pageOf(log),
      [`GET ${projectPath}/versions`]: pageOf([]),
      [`POST ${projectPath}/operations/undo`]: [
        () => {
          // Another device appended an operation: the head moved to 3.
          log = [operation(3), ...log];
          current = project({ head_sequence: 3, version: 4 });
          return apiError(409, "sequence_conflict");
        },
        () => {
          log = [revert(4, 2), ...log];
          current = project({ head_sequence: 4, version: 5 });
          return { status: 201, body: log[0] };
        },
      ],
      [`POST ${projectPath}/operations/redo`]: [
        () => {
          log = [revert(5, 3), ...log];
          current = project({ head_sequence: 5, version: 6 });
          return { status: 201, body: log[0] };
        },
        apiError(409, "nothing_to_redo"),
      ],
    });
    await page.goto(projectRoutes.detail(PROJECT_ID));
    const history = page.getByRole("region", { name: "Historique" });
    const operations = history.getByRole("list", { name: "Opérations, les plus récentes d'abord" });
    await expect(operations.getByRole("listitem")).toHaveCount(2);
    await expect(operations.getByRole("listitem").first()).toContainText("#2");
    await expect(operations.getByRole("listitem").first()).toContainText("photo.adjust_exposure");
    await expect(operations.getByRole("listitem").first()).toContainText("iPhone");
    await expect(operations.getByRole("listitem").last()).toContainText("Appareil inconnu");
    const undo = history.getByRole("button", { name: "Annuler" });
    const redo = history.getByRole("button", { name: "Rétablir" });
    await expect(redo).toBeDisabled();

    await undo.click();
    await expect(history.getByText("L'historique a changé")).toBeVisible();
    await expect(operations.getByRole("listitem")).toHaveCount(3);
    await expect(history.getByText("État actuel : n° 3.")).toBeVisible();

    await undo.click();
    await expect(history.getByText("Annulé")).toBeVisible();
    await expect(operations.getByRole("listitem").first()).toContainText("Historique : retour à l'état n° 2");
    await expect(redo).toBeEnabled();

    await redo.click();
    await expect(history.getByText("Rétabli", { exact: true })).toBeVisible();
    await expect(history.getByText("État actuel : n° 5.")).toBeVisible();
    await redo.click();
    await expect(history.getByText("Il n'y a rien à rétablir.")).toBeVisible();
    await expect(redo).toBeDisabled();

    const undos = api.callsTo("POST", `${projectPath}/operations/undo`);
    expect(undos.map((call) => (call.body as { base_sequence: number }).base_sequence)).toEqual([2, 3]);
    const ids = [...undos, ...api.callsTo("POST", `${projectPath}/operations/redo`)].map(
      (call) => (call.body as { client_operation_id: string }).client_operation_id,
    );
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("disables Undo after nothing_to_undo", async ({ page }) => {
    await signedIn(page, {
      [`GET ${projectPath}`]: { status: 200, body: project({ head_sequence: 1 }) },
      [`GET ${projectPath}/operations`]: pageOf([operation(1)]),
      [`GET ${projectPath}/versions`]: pageOf([]),
      [`POST ${projectPath}/operations/undo`]: apiError(409, "nothing_to_undo"),
    });
    await page.goto(projectRoutes.detail(PROJECT_ID));
    const undo = page.getByRole("button", { name: "Annuler" });
    await undo.click();
    await expect(page.getByText("Il n'y a rien à annuler.")).toBeVisible();
    await expect(undo).toBeDisabled();
  });

  test("creates, restores and deletes named versions", async ({ page }) => {
    let current = project({ head_sequence: 2 });
    const saved = { id: "v-1", project_id: PROJECT_ID, name: "Draft", sequence: 2, created_at: "2026-12-02T11:00:00Z" };
    const api = await signedIn(page, {
      [`GET ${projectPath}`]: () => ({ status: 200, body: current }),
      [`GET ${projectPath}/operations`]: pageOf([operation(2), operation(1)]),
      [`GET ${projectPath}/versions`]: pageOf([]),
      [`POST ${projectPath}/versions`]: { status: 201, body: saved },
      [`POST ${projectPath}/versions/v-1/restore`]: () => {
        current = project({ head_sequence: 3, version: 4 });
        return { status: 201, body: operation(3, { type: "history.revert", parameters: { to_sequence: 2 } }) };
      },
      [`DELETE ${projectPath}/versions/v-1`]: { status: 204 },
    });
    await page.goto(projectRoutes.detail(PROJECT_ID));
    const versions = page.getByRole("region", { name: "Versions" });
    await expect(versions.getByText("Aucune version enregistrée pour l'instant.")).toBeVisible();
    const form = versions.getByRole("form", { name: "Nouvelle version" });
    await form.getByRole("button", { name: "Enregistrer la version" }).click();
    await expect(form.getByLabel("Nom de la version")).toBeFocused();
    await form.getByLabel("Nom de la version").fill("Draft");
    await form.getByRole("button", { name: "Enregistrer la version" }).click();
    await expect(versions.getByText("« Draft » renvoie à l'état n° 2.")).toBeVisible();

    await versions.getByRole("button", { name: "Restaurer la version Draft" }).click();
    await expect(versions.getByText("Version restaurée")).toBeVisible();
    await expect(page.getByText("État actuel : n° 3.")).toBeVisible();
    expect(api.callsTo("POST", `${projectPath}/versions/v-1/restore`)[0].body).toMatchObject({ base_sequence: 2 });

    await versions.getByRole("button", { name: "Supprimer la version Draft" }).click();
    await versions.getByRole("button", { name: "Supprimer la version" }).click();
    await expect(versions.getByText("Version supprimée")).toBeVisible();
    await expect(versions.getByText("Aucune version enregistrée pour l'instant.")).toBeVisible();
  });

  test("duplicates, moves to the trash and restores", async ({ page }) => {
    let current = project();
    await signedIn(page, {
      [`GET ${projectPath}`]: () => ({ status: 200, body: current }),
      [`GET ${projectPath}/operations`]: pageOf([operation(2), operation(1)]),
      [`GET ${projectPath}/versions`]: pageOf([]),
      [`POST ${projectPath}/duplicate`]: { status: 201, body: project({ id: "copy-1", name: "Holiday (copy)" }) },
      [`DELETE ${projectPath}`]: () => {
        current = project({ deleted_at: "2026-12-03T10:00:00Z", version: 4 });
        return { status: 204 };
      },
      [`POST ${projectPath}/restore`]: () => {
        current = project({ version: 5 });
        return { status: 200, body: current };
      },
    });
    await page.goto(projectRoutes.detail(PROJECT_ID));
    await page.getByRole("button", { name: "Dupliquer" }).click();
    await expect(page.getByRole("link", { name: "Ouvrir la copie" })).toHaveAttribute("href", projectRoutes.detail("copy-1"));

    await page.getByRole("button", { name: "Mettre à la corbeille" }).click();
    await page.getByRole("group", { name: /Mettre ce projet à la corbeille \? Tu pourras le restaurer plus tard\./ }).getByRole("button", { name: "Mettre à la corbeille" }).click();
    const banner = page.getByRole("status").filter({ hasText: "Ce projet est dans la corbeille" });
    await expect(banner).toBeFocused();
    await expect(page.getByRole("form", { name: "Renommer le projet" })).toBeHidden();
    await expect(page.getByRole("button", { name: "Annuler" })).toBeDisabled();

    await page.getByRole("button", { name: "Restaurer le projet" }).click();
    await expect(page.getByRole("form", { name: "Renommer le projet" })).toBeVisible();
    await expect(page.getByText("Ce projet est dans la corbeille")).toBeHidden();
  });

  test("an unknown project shows a not-found state", async ({ page }) => {
    await signedIn(page, { [`GET ${projectPath}`]: apiError(404, "not_found") });
    await page.goto(projectRoutes.detail(PROJECT_ID));
    await expect(page.getByRole("heading", { level: 1, name: "Projet introuvable" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Retour à tes projets" })).toHaveAttribute("href", projectRoutes.list);
  });

  test("controls are at least 44 px and the page fits the viewport", async ({ page }) => {
    await signedIn(page, {
      [`GET ${projectPath}`]: { status: 200, body: project() },
      [`GET ${projectPath}/operations`]: pageOf([operation(2), operation(1)]),
      [`GET ${projectPath}/versions`]: pageOf([]),
    });
    await page.goto(projectRoutes.detail(PROJECT_ID));
    await expect(page.getByRole("button", { name: "Annuler" })).toBeVisible();
    for (const name of ["Annuler", "Rétablir", "Dupliquer", "Mettre à la corbeille", "Enregistrer le nom", "Enregistrer la version", "Actualiser l'historique"]) {
      // Poll: under load the dev server can apply the stylesheet after first paint.
      const button = page.getByRole("button", { name, exact: true });
      await expect.poll(async () => (await button.boundingBox())?.height ?? 0, { message: name }).toBeGreaterThanOrEqual(44);
      await expect.poll(async () => (await button.boundingBox())?.width ?? 0, { message: name }).toBeGreaterThanOrEqual(44);
    }
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
