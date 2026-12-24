import { expect, test, type Page } from "@playwright/test";
import { mockAccountsApi, type MockHandler } from "./support/mock-accounts-api";
import { mediaItem, mockMediaApi, type MockMedia } from "./support/mock-media-api";
import { projectRoutes } from "../src/modules/projects/routes";

/**
 * Dashboard "Recent projects" (DSH) and the project page's "Media" section,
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

const recent = (page: Page) => page.getByRole("list", { name: "Recent projects" });

test.describe("dashboard recent projects", () => {
  test("signed out: the projects card invites to sign in", async ({ page }) => {
    await mockAccountsApi(page, {});
    await page.goto("/");
    await expect(page.getByRole("heading", { level: 2, name: "Projects", exact: true })).toBeVisible();
    await expect(page.getByText("Sign in to see your projects")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Recent projects" })).toHaveCount(0);
  });

  test("signed in: latest projects with links, a cover for a ready image and an icon otherwise", async ({ page }) => {
    const { mediaApi } = await signedIn(
      page,
      {
        "GET /api/v1/projects": {
          status: 200,
          body: {
            items: [
              project(P2, "Older", "2026-12-03T10:00:00Z"),
              project(P1, "Newest", "2026-12-05T10:00:00Z"),
              project(P3, "Pending only", "2026-12-04T10:00:00Z"),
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
    await expect(page.getByRole("heading", { name: "Recent projects" })).toBeVisible();
    const links = recent(page).getByRole("link");
    await expect(links).toHaveCount(3);
    await expect(links.nth(0)).toContainText("Newest");
    await expect(links.nth(1)).toContainText("Pending only");
    await expect(links.nth(2)).toContainText("Older");
    await expect(links.nth(0)).toHaveAttribute("href", projectRoutes.detail(P1));

    // Covers load only near the viewport; on short phones (iPhone 15) the
    // quick-create block pushes the list below the fold, so scroll to it.
    await recent(page).scrollIntoViewIfNeeded();
    const cover = links.nth(0).getByTestId("project-cover");
    await expect(cover).toHaveAttribute("data-cover", "image");
    await expect(cover.locator("img")).toHaveAttribute("src", /^blob:/);
    await expect(links.nth(1).getByTestId("project-cover")).toHaveAttribute("data-cover", "icon");
    await expect(links.nth(2).getByTestId("project-cover")).toHaveAttribute("data-cover", "icon");

    // Cover lookups carry a project_id (the "Media library" card lists the latest files without one).
    // The lookups start as each card nears the viewport: wait for all three.
    const coverQueriesNow = () =>
      mediaApi
        .callsTo("GET", /^\/api\/v1\/media$/)
        .map((call) => new URLSearchParams(call.search))
        .filter((query) => query.has("project_id"));
    await expect.poll(() => coverQueriesNow().length).toBeGreaterThanOrEqual(3);
    const coverQueries = coverQueriesNow();
    for (const query of coverQueries) {
      expect(query.get("limit")).toBe("1");
      expect(query.get("status")).toBe("ready");
    }
    // Only the project with a ready image asks for a thumbnail.
    expect(mediaApi.callsTo("GET", /\/thumbnail$/)).toHaveLength(1);

    for (const link of await links.all()) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);

    await links.nth(0).click();
    await expect(page).toHaveURL(projectRoutes.detail(P1));
  });

  test("signed in without projects: an empty state linking to project creation", async ({ page }) => {
    await signedIn(page, { "GET /api/v1/projects": { status: 200, body: { items: [], next_cursor: null } } });
    await page.goto("/");
    await expect(page.getByText("No projects yet")).toBeVisible();
    await expect(page.getByRole("link", { name: "Create a project" })).toHaveAttribute("href", projectRoutes.list);
  });

  test("a load error is explained without server text and can be retried", async ({ page }) => {
    await signedIn(page, {
      "GET /api/v1/projects": [
        { status: 500, body: { error: { code: "internal_error", message: "Traceback raw" } } },
        { status: 200, body: { items: [project(P1, "Back", "2026-12-05T10:00:00Z")], next_cursor: null } },
      ],
    });
    await page.goto("/");
    const alert = page.getByRole("alert").filter({ hasText: "Your projects could not be loaded." });
    await expect(alert).toContainText("The server ran into a problem");
    await expect(alert).not.toContainText("Traceback");
    await alert.getByRole("button", { name: "Try again" }).click();
    await expect(recent(page).getByRole("link", { name: /Back/ })).toBeVisible();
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
    const alert = page.getByRole("alert").filter({ hasText: "Your projects could not be loaded." });
    // Two 429 in a row: one automatic retry, then the message with the delay.
    await expect(alert).toContainText("Too many requests. Wait 1 s and try again.");
    expect(projects.callsTo("GET", "/api/v1/projects")).toHaveLength(2);
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(alert).toContainText("Wait 90 s and try again.");
    await expect(page.getByRole("button", { name: "Try again" })).toBeFocused();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(recent(page).getByRole("link", { name: /Later/ })).toBeVisible();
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
    const section = page.getByRole("region", { name: "Media" });
    const list = section.getByRole("list", { name: "Project files" });
    await expect(list.getByRole("listitem")).toHaveCount(2);
    await expect(list.getByRole("listitem").filter({ hasText: "a.png" }).locator("img")).toHaveAttribute("src", /^blob:/);
    await expect(list.getByRole("listitem").filter({ hasText: "clip.mp4" })).toContainText("Processing");
    expect(new URLSearchParams(mediaApi.callsTo("GET", /^\/api\/v1\/media$/)[0].search).get("project_id")).toBe(P1);

    const add = section.getByRole("link", { name: "Add files" });
    await expect(add).toHaveAttribute("href", `/media-library?project_id=${P1}`);
    expect((await add.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await add.click();
    await expect(page).toHaveURL(`/media-library?project_id=${P1}`);
    await expect(page.getByText("Filtered by project")).toBeVisible();
    await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(2);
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
    const section = page.getByRole("region", { name: "Media" });
    await expect(section).toContainText("The project's files could not be loaded.");
    await section.getByRole("button", { name: "Try again" }).click();
    await expect(section.getByText("No files in this project yet.")).toBeVisible();
    await expect(section.getByRole("link", { name: "Add files in the media library" })).toHaveAttribute(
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
    const form = page.getByRole("form", { name: "Rename project" });
    await form.getByLabel("Project name").fill("Holiday 2");
    await form.getByRole("button", { name: "Save name" }).click();
    await expect(page.getByText(/too large for the server\. Use a shorter name/)).toBeVisible();
    await expect(page.getByText("raw body limit")).toHaveCount(0);
  });
});

test("on a phone: four tabs at the bottom and large create buttons on the home screen", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "desktop", "the tab bar and the quick create grid are for phones and tablets");
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "Main tabs" });
  await expect(tabs.getByRole("link")).toHaveText(["Create", "AI Lab", "Library", "Me"]);
  await expect(tabs.getByRole("link", { name: "Create" })).toHaveAttribute("aria-current", "page");
  for (const link of await tabs.getByRole("link").all()) {
    expect((await link.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  const create = page.getByTestId("quick-create");
  await expect(create.getByRole("link", { name: /New video/ })).toHaveAttribute("href", "/video-studio");
  await expect(create.getByRole("link", { name: /Edit a photo/ })).toHaveAttribute("href", "/photo-studio");
  await tabs.getByRole("link", { name: "AI Lab" }).click();
  await expect(page).toHaveURL(/\/ai-assistant/);
});
