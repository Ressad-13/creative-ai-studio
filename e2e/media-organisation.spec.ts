import { expect, test } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";

/**
 * Organising the media library (/media-library): search by file name, type
 * filter, sort order, combined with the status filter and pagination, all kept
 * in the page URL; the "no results" state; camera RAW files without preview.
 * The media API is mocked at the browser level (support/mock-media-api.ts).
 */

const files = (page: import("@playwright/test").Page) => page.getByRole("list", { name: "Files" });
const library = [
  mediaItem(1, { filename: "Beach.jpg", content_type: "image/jpeg", size_bytes: 300 }),
  mediaItem(2, { filename: "beach-video.mp4", content_type: "video/mp4", size_bytes: 900, thumbnail_available: false }),
  mediaItem(3, { filename: "alps.png", size_bytes: 100 }),
  mediaItem(4, { filename: "song.mp3", content_type: "audio/mpeg", size_bytes: 500, thumbnail_available: false }),
  mediaItem(5, { filename: "beach-2.png", size_bytes: 200, status: "failed", thumbnail_available: false }),
];

test("searches by file name after a pause in typing and keeps the search in the URL", async ({ page }) => {
  const api = await mockMediaApi(page, { items: library });
  await page.goto("/media-library");
  await expect(files(page).getByRole("listitem")).toHaveCount(5);
  const search = page.getByRole("searchbox", { name: "Search by file name" });
  const before = api.callsTo("GET", /^\/api\/v1\/media$/).length;
  await search.pressSequentially("BEACH", { delay: 30 });
  await expect(files(page).getByRole("listitem")).toHaveCount(3);
  await expect(page).toHaveURL(/\/media-library\?q=BEACH$/);
  // Debounced: one request for the whole word, not one per letter.
  const searches = api.callsTo("GET", /^\/api\/v1\/media$/).slice(before).filter((call) => call.search.includes("q="));
  expect(searches.map((call) => new URLSearchParams(call.search).get("q"))).toEqual(["BEACH"]);
  await expect(page.getByTestId("library-results")).toHaveText("3 files shown.");

  // Reloading the page keeps the search.
  await page.reload();
  await expect(page.getByRole("searchbox", { name: "Search by file name" })).toHaveValue("BEACH");
  await expect(files(page).getByRole("listitem")).toHaveCount(3);
});

test("combines search, type, status and sort, all from and to the URL", async ({ page }) => {
  const api = await mockMediaApi(page, { items: library, pageSize: 1 });
  await page.goto("/media-library?q=beach&kind=image&sort=size_desc");
  await expect(page.getByRole("searchbox", { name: "Search by file name" })).toHaveValue("beach");
  await expect(page.getByRole("combobox", { name: "Sort by" })).toHaveValue("size_desc");
  const types = page.getByRole("group", { name: "Filter by type" });
  await expect(types.getByRole("button", { name: "Images" })).toHaveAttribute("aria-pressed", "true");
  // Largest image matching "beach" first, then the next page with the same query.
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
  await expect(files(page).getByRole("button", { name: /^Beach\.jpg/ })).toBeVisible();
  await page.getByRole("button", { name: "Load more files" }).press("Enter");
  await expect(files(page).getByRole("listitem")).toHaveCount(2);
  await expect(files(page).getByRole("listitem").nth(1)).toContainText("beach-2.png");
  const last = new URLSearchParams(api.callsTo("GET", /^\/api\/v1\/media$/).at(-1)?.search);
  expect(Object.fromEntries(last)).toMatchObject({ q: "beach", kind: "image", sort: "size_desc", cursor: "1" });

  await page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name: "Failed" }).click();
  await expect(page).toHaveURL(/\?q=beach&kind=image&status=failed&sort=size_desc$/);
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
  await expect(files(page).getByRole("button", { name: /^beach-2\.png, Failed/ })).toBeVisible();

  await page.getByRole("combobox", { name: "Sort by" }).selectOption("name_asc");
  await types.getByRole("button", { name: "All" }).click();
  await page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name: "All" }).click();
  await expect(page).toHaveURL(/\?q=beach&sort=name_asc$/);
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
  await expect(files(page).getByRole("listitem").first()).toContainText("beach-2.png");
});

test("the type filter keeps videos or audio only", async ({ page }) => {
  await mockMediaApi(page, { items: library });
  await page.goto("/media-library");
  const types = page.getByRole("group", { name: "Filter by type" });
  await types.getByRole("button", { name: "Videos" }).click();
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
  await expect(files(page).getByRole("button", { name: /^beach-video\.mp4/ })).toBeVisible();
  await types.getByRole("button", { name: "Audio" }).click();
  await expect(page).toHaveURL(/\?kind=audio$/);
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
  await expect(files(page).getByRole("button", { name: /^song\.mp3/ })).toBeVisible();
});

test("no results explains why and clears the search and filters", async ({ page }) => {
  await mockMediaApi(page, { items: library });
  await page.goto("/media-library?q=volcano&kind=video&sort=name_asc");
  await expect(page.getByText("No files match “volcano” with these filters.")).toBeVisible();
  await expect(page.getByText("No files yet.")).toHaveCount(0);
  await expect(page.getByTestId("library-results")).toHaveText("No files match.");
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(page).toHaveURL(/\/media-library\?sort=name_asc$/);
  await expect(page.getByRole("searchbox", { name: "Search by file name" })).toHaveValue("");
  await expect(files(page).getByRole("listitem")).toHaveCount(5);
  await expect(files(page).getByRole("listitem").first()).toContainText("alps.png");
});

test("the toolbar fits small screens and its controls are at least 44 px tall", async ({ page }) => {
  await mockMediaApi(page, { items: library });
  await page.goto("/media-library");
  await expect(files(page).getByRole("listitem")).toHaveCount(5);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const controls = [
    page.getByRole("searchbox", { name: "Search by file name" }),
    page.getByRole("combobox", { name: "Sort by" }),
    page.getByRole("group", { name: "Filter by type" }).getByRole("button", { name: "Images" }),
  ];
  for (const control of controls) {
    await expect.poll(async () => (await control.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

test("camera RAW photos say that no preview is made and keep the original", async ({ page }) => {
  await mockMediaApi(page, {
    items: [
      mediaItem(1, {
        filename: "DSC_0042.NEF",
        content_type: "image/x-nikon-nef",
        thumbnail_available: false,
        width: null,
        height: null,
      }),
    ],
  });
  await page.goto("/media-library");
  const card = files(page).getByRole("button", { name: /^DSC_0042\.NEF/ });
  await expect(card.getByText("No preview", { exact: true })).toBeVisible();
  await card.click();
  const dialog = page.getByRole("dialog", { name: "DSC_0042.NEF" });
  await expect(dialog.getByTestId("preview-unavailable")).toHaveText(
    "Preview unavailable for RAW photos. The original is kept.",
  );
  await expect(dialog.getByRole("button", { name: "Download" })).toBeEnabled();
});
