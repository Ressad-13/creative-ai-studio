import { expect, test, type Page } from "@playwright/test";
import { mockAccountsApi, type MockHandler } from "./support/mock-accounts-api";
import { mediaItem, mockMediaApi, type MockMedia } from "./support/mock-media-api";
import { projectRoutes } from "../src/modules/projects/routes";
import { photoRoutes } from "../src/modules/photo-studio/routes";

/**
 * Home screen (DSH: the project to resume and the recent ones) and the project page's "Média" section,
 * with the projects and media APIs mocked at the browser level: projects by
 * mockAccountsApi handlers, media by mockMediaApi (which lets the projects
 * requests fall through to the first mock).
 */
const P1 = "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10";
const P2 = "1b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a11";
const P3 = "2b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a12";

function project(id: string, name: string, updated: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    kind: "photo",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: updated,
    version: 1,
    head_sequence: 0,
    deleted_at: null,
    ...overrides,
  };
}

async function signedIn(page: Page, handlers: Record<string, MockHandler | MockHandler[]>, media: MockMedia[] = []) {
  const projects = await mockAccountsApi(page, handlers);
  const mediaApi = await mockMediaApi(page, { items: media, fallbackOthers: true });
  return { projects, mediaApi };
}

const recent = (page: Page) => page.getByRole("list", { name: "Projets récents" });
const resume = (page: Page) => page.getByTestId("home-resume");

test.describe("dashboard recent projects", () => {
  test("signed out: a welcome with sign in and sign up, and the ways to start", async ({ page }) => {
    await mockAccountsApi(page, {});
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: /Retouche, monte et mixe/ })).toBeVisible();
    await expect(page.getByRole("main").getByRole("link", { name: "Se connecter" })).toHaveAttribute("href", "/account/sign-in");
    await expect(page.getByRole("link", { name: "Créer un compte" })).toHaveAttribute("href", "/account/sign-up");
    await expect(page.getByTestId("home-new").getByRole("link")).toHaveText(["Photo", "Vidéo", "Audio"]);
    await expect(resume(page)).toHaveCount(0);
  });

  test("signed in: the latest project to resume, the others as a grid, covers for ready images", async ({ page }) => {
    const { mediaApi } = await signedIn(
      page,
      {
        "GET /api/v1/projects": {
          status: 200,
          body: {
            items: [
              project(P2, "Older", "2026-12-03T10:00:00Z"),
              project(P1, "Newest", "2026-12-05T10:00:00Z"),
              project(P3, "Pending only", "2026-12-04T10:00:00Z", { kind: "mixed" }),
            ],
            next_cursor: null,
          },
        },
      },
      [
        mediaItem(1, { project_id: P1 }),
        mediaItem(2, { project_id: P3, status: "pending_upload", thumbnail_available: false }),
      ],
    );
    await page.goto("/");
    await expect(resume(page)).toContainText("Newest");
    await expect(resume(page)).toContainText("Continuer");
    // A photo project opens in the photo editor; a mixed one on its project page.
    await expect(resume(page)).toHaveAttribute("href", photoRoutes.editor(P1));
    const links = recent(page).getByRole("link");
    await expect(links).toHaveCount(2);
    await expect(links.nth(0)).toHaveAccessibleName(/^Pending only, Multimédia · modifié/);
    await expect(links.nth(0)).toHaveAttribute("href", projectRoutes.detail(P3));
    await expect(links.nth(1)).toHaveAccessibleName(/^Older, Photo · modifié/);

    const cover = resume(page).getByTestId("project-cover");
    await expect(cover).toHaveAttribute("data-cover", "image");
    await expect(cover.locator("img")).toHaveAttribute("src", /^blob:/);
    // Covers load only near the viewport: bring the grid in.
    await recent(page).scrollIntoViewIfNeeded();
    await expect(links.nth(0)).toHaveAttribute("data-cover", "icon");
    await expect(links.nth(1)).toHaveAttribute("data-cover", "icon");

    // Cover lookups carry a project_id. The lookups start as each tile nears the viewport: wait for all three.
    const coverQueriesNow = () =>
      mediaApi
        .callsTo("GET", /^\/api\/v1\/media$/)
        .map((call) => new URLSearchParams(call.search))
        .filter((query) => query.has("project_id"));
    await expect.poll(() => coverQueriesNow().length).toBeGreaterThanOrEqual(3);
    for (const query of coverQueriesNow()) {
      expect(query.get("limit")).toBe("1");
      expect(query.get("status")).toBe("ready");
    }
    // Only the project with a ready image asks for a thumbnail.
    expect(mediaApi.callsTo("GET", /\/thumbnail$/)).toHaveLength(1);

    for (const link of await links.all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await links.nth(0).click();
    await expect(page).toHaveURL(projectRoutes.detail(P3));
  });

  test("signed in without projects: an invitation to start the first one", async ({ page }) => {
    await signedIn(page, { "GET /api/v1/projects": { status: 200, body: { items: [], next_cursor: null } } });
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 1, name: /Ton premier projet/ })).toBeVisible();
    await expect(page.getByTestId("home-new").getByRole("link", { name: "Photo" })).toHaveAttribute("href", "/photo-studio");
  });

  test("a load error is explained without server text and can be retried", async ({ page }) => {
    await signedIn(page, {
      "GET /api/v1/projects": [
        { status: 500, body: { error: { code: "internal_error", message: "Traceback raw" } } },
        { status: 200, body: { items: [project(P1, "Back", "2026-12-05T10:00:00Z")], next_cursor: null } },
      ],
    });
    await page.goto("/");
    const alert = page.getByRole("alert").filter({ hasText: "Tes projets n'ont pas pu être chargés." });
    await expect(alert).toContainText("Le serveur a rencontré un problème. Réessaie dans un instant.");
    await expect(alert).not.toContainText("Traceback");
    await alert.getByRole("button", { name: "Réessayer" }).click();
    await expect(resume(page)).toContainText("Back");
  });

  test("a 429 with a short Retry-After is retried automatically, a long one is explained", async ({ page }) => {
    const { projects } = await signedIn(page, {
      "GET /api/v1/projects": [
        { status: 429, body: { error: { code: "too_many_requests", message: "x" } }, headers: { "Retry-After": "1" } },
        { status: 429, body: { error: { code: "too_many_requests", message: "x" } }, headers: { "Retry-After": "1" } },
        { status: 429, body: { error: { code: "too_many_requests", message: "x" } }, headers: { "Retry-After": "90" } },
        { status: 200, body: { items: [project(P1, "Later", "2026-12-05T10:00:00Z")], next_cursor: null } },
      ],
    });
    await page.goto("/");
    const alert = page.getByRole("alert").filter({ hasText: "Tes projets n'ont pas pu être chargés." });
    // Two 429 in a row: one automatic retry, then the message with the delay.
    await expect(alert).toContainText("Trop de demandes. Attends 1 s et réessaie.");
    expect(projects.callsTo("GET", "/api/v1/projects")).toHaveLength(2);
    await page.getByRole("button", { name: "Réessayer" }).click();
    await expect(alert).toContainText("Attends 90 s et réessaie.");
    await expect(page.getByRole("button", { name: "Réessayer" })).toBeFocused();
    await page.getByRole("button", { name: "Réessayer" }).click();
    await expect(resume(page)).toContainText("Later");
  });
});

test.describe("project media section", () => {
  const detail = (overrides: Record<string, unknown> = {}) => ({
    [`GET /api/v1/projects/${P1}`]: { status: 200, body: project(P1, "Holiday", "2026-12-05T10:00:00Z", overrides) },
    [`GET /api/v1/projects/${P1}/versions`]: { status: 200, body: { items: [], next_cursor: null } },
  });

  test("lists the project's files with thumbnails and links to the library filtered on the project", async ({ page }) => {
    const { mediaApi } = await signedIn(page, detail(), [
      mediaItem(1, { project_id: P1, filename: "a.png" }),
      mediaItem(2, { project_id: P1, filename: "clip.mp4", content_type: "video/mp4", status: "processing", thumbnail_available: false }),
      mediaItem(3, { project_id: P2, filename: "elsewhere.png" }),
    ]);
    await page.goto(projectRoutes.detail(P1));
    const section = page.getByRole("region", { name: "Média" });
    const list = section.getByRole("list", { name: "Fichiers du projet" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list.getByRole("listitem").filter({ hasText: "a.png" }).locator("img")).toHaveAttribute("src", /^blob:/);
    await expect(list.getByRole("listitem").filter({ hasText: "clip.mp4" })).toContainText("En traitement");
    expect(new URLSearchParams(mediaApi.callsTo("GET", /^\/api\/v1\/media$/)[0].search).get("project_id")).toBe(P1);

    const add = section.getByRole("link", { name: "Ajouter des fichiers" });
    await expect(add).toHaveAttribute("href", `/media-library?project_id=${P1}`);
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await add.click();
    await expect(page).toHaveURL(`/media-library?project_id=${P1}`);
    await expect(page.getByText("Filtré par projet")).toBeVisible();
    await expect(page.getByRole("list", { name: "Fichiers" }).getByRole("listitem")).toHaveCount(2);
  });

  test("an empty project offers to add files; an error can be retried", async ({ page }) => {
    let fail = true;
    const projects = await mockAccountsApi(page, detail());
    await mockMediaApi(page, {
      fallbackOthers: true,
      list: () => {
        if (!fail) return undefined;
        fail = false;
        return { status: 503, body: { error: { code: "service_unavailable", message: "raw" } } };
      },
    });
    void projects;
    await page.goto(projectRoutes.detail(P1));
    const section = page.getByRole("region", { name: "Média" });
    await expect(section).toContainText("Les fichiers du projet n'ont pas pu être chargés.");
    await section.getByRole("button", { name: "Réessayer" }).click();
    await expect(section.getByText("Aucun fichier dans ce projet pour l'instant.")).toBeVisible();
    await expect(section.getByRole("link", { name: "Ajouter des fichiers dans la bibliothèque" })).toHaveAttribute(
      "href",
      `/media-library?project_id=${P1}`,
    );
  });

  test("a rename refused with 413 request_too_large gets a clear message", async ({ page }) => {
    await signedIn(page, {
      ...detail(),
      [`PATCH /api/v1/projects/${P1}`]: { status: 413, body: { error: { code: "request_too_large", message: "raw body limit" } } },
    });
    await page.goto(projectRoutes.detail(P1));
    const form = page.getByRole("form", { name: "Renommer le projet" });
    await form.getByLabel("Nom du projet").fill("Holiday 2");
    await form.getByRole("button", { name: "Enregistrer le nom" }).click();
    await expect(page.getByText(/Cette demande est trop grosse pour le serveur\. Utilise un nom plus cou/)).toBeVisible();
    await expect(page.getByText("raw body limit")).toHaveCount(0);
  });
});

test("on a phone: four tabs and a (+) button that opens the Créer sheet", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the tab bar is for phones and tablets");
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "Main tabs" });
  await expect(tabs.getByRole("link")).toHaveText(["Accueil", "Projets", "Outils", "Profil"]);
  await expect(tabs.getByRole("link", { name: "Accueil" })).toHaveAttribute("aria-current", "page");
  for (const control of [...(await tabs.getByRole("link").all()), tabs.getByRole("button", { name: "Créer" })]) {
    expect((await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // No navigation drawer on phones any more.
  await expect(page.getByRole("button", { name: "Ouvrir la navigation" })).toHaveCount(0);

  await tabs.getByRole("button", { name: "Créer" }).click();
  const sheet = page.getByRole("dialog", { name: "Créer" });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole("link")).toHaveText([
    /Retoucher une photo/,
    /Monter une vidéo/,
    /Travailler un son/,
    /Générer une image/,
    /Importer des fichiers/,
  ]);
  await sheet.getByRole("link", { name: /Monter une vidéo/ }).click();
  await expect(page).toHaveURL(/\/video-studio$/);
  await expect(sheet).toBeHidden();
  await expect(tabs.getByRole("link", { name: "Projets" })).toHaveAttribute("aria-current", "page");

  await tabs.getByRole("link", { name: "Outils" }).click();
  await expect(page).toHaveURL(/\/tools$/);
  await expect(page.getByRole("heading", { level: 1, name: "Outils" })).toBeVisible();
});
