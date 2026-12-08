import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";

/**
 * Media library screen (/media-library) in a real browser, desktop and mobile.
 * The media API is mocked at the browser level (support/mock-media-api.ts) to
 * reach every UI state deterministically: upload progress and states,
 * automatic resume, pause/resume, errors, grid, filters, pagination, detail
 * panel, download and deletion. e2e/media-live.spec.ts covers the real backend.
 */

function pngFile(name = "sunset.png", size = 3000) {
  const buffer = Buffer.alloc(size, 7);
  return { name, mimeType: "image/png", buffer };
}

async function chooseFiles(page: Page, files: ReturnType<typeof pngFile>[]) {
  await page.getByLabel("Choose files").setInputFiles(files);
}

const uploads = (page: Page) => page.getByRole("list", { name: "Uploads" });
const files = (page: Page) => page.getByRole("list", { name: "Files" });

test("signed-out visitors are sent to the sign-in page and back", async ({ page }) => {
  await mockMediaApi(page, { signedIn: false });
  await page.goto("/media-library");
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Fmedia-library$/);
});

test("an empty library explains what to do and accepts the allowlisted types", async ({ page }) => {
  await mockMediaApi(page);
  await page.goto("/media-library");
  await expect(page.getByRole("heading", { level: 1, name: "Media Library" })).toBeVisible();
  await expect(page.getByText("No files yet.")).toBeVisible();
  const input = page.getByLabel("Choose files");
  await expect(input).toHaveAttribute("multiple", "");
  const accept = (await input.getAttribute("accept")) ?? "";
  for (const type of ["image/png", "image/heic", "video/mp4", "audio/flac", ".heic"]) expect(accept).toContain(type);
});

test("uploads a file in chunks with Content-Range, announces progress and shows the thumbnail", async ({ page }) => {
  const api = await mockMediaApi(page, { chunkSize: 1024 });
  await page.goto("/media-library");
  await expect(page.getByText("No files yet.")).toBeVisible();
  await chooseFiles(page, [pngFile("sunset.png", 3000)]);

  const row = uploads(page).getByRole("listitem", { name: "sunset.png" });
  await expect(row.getByText("Uploaded with thumbnail.")).toBeVisible();
  await expect(row.getByRole("progressbar", { name: "sunset.png" })).toHaveAttribute("aria-valuenow", "100");
  await expect(page.getByTestId("upload-announcer")).toContainText("sunset.png: Uploaded with thumbnail.");

  const puts = api.callsTo("PUT", /\/content$/);
  expect(puts.map((call) => call.headers["content-range"])).toEqual([
    "bytes 0-1023/3000",
    "bytes 1024-2047/3000",
    "bytes 2048-2999/3000",
  ]);
  expect(puts.every((call) => !call.headers.authorization)).toBe(true);
  const create = api.callsTo("POST", /^\/api\/v1\/media$/)[0];
  expect(create.headers.authorization).toMatch(/^Bearer /);

  const card = files(page).getByRole("button", { name: /^sunset\.png, Ready/ });
  await expect(card).toBeVisible();
  await expect(card.locator("img")).toHaveAttribute("src", /^blob:/);
});

test("resumes automatically after a lost connection", async ({ page }) => {
  const api = await mockMediaApi(page, {
    chunkSize: 1024,
    hooks: { put: (_request, index) => (index === 1 ? "abort" : undefined) },
  });
  await page.goto("/media-library");
  await chooseFiles(page, [pngFile("beach.png", 3000)]);
  const row = uploads(page).getByRole("listitem", { name: "beach.png" });
  await expect(row.getByText("Uploaded with thumbnail.")).toBeVisible({ timeout: 15_000 });
  expect(api.callsTo("GET", /\/upload-status$/).length).toBeGreaterThan(0);
  expect(api.callsTo("PUT", /\/content$/).map((call) => call.headers["content-range"])).toEqual([
    "bytes 0-1023/3000",
    "bytes 1024-2047/3000",
    "bytes 1024-2047/3000",
    "bytes 2048-2999/3000",
  ]);
});

test("an upload can be paused and resumed", async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await mockMediaApi(page, {
    chunkSize: 1024,
    hooks: {
      // The second chunk hangs until the test releases it (it is aborted by the pause anyway).
      put: async (_request, index) => {
        if (index === 1) {
          await held;
          return "abort";
        }
        return undefined;
      },
    },
  });
  await page.goto("/media-library");
  await chooseFiles(page, [pngFile("river.png", 3000)]);
  const row = uploads(page).getByRole("listitem", { name: "river.png" });
  const pause = row.getByRole("button", { name: "Pause upload of river.png" });
  await expect(pause).toBeVisible();
  const box = await pause.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await pause.click();
  await expect(row.getByText("Paused", { exact: true })).toBeVisible();
  release();
  await row.getByRole("button", { name: "Resume upload of river.png" }).click();
  await expect(row.getByText("Uploaded with thumbnail.")).toBeVisible();
});

test("a cancelled upload is deleted on the server", async ({ page }) => {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  const api = await mockMediaApi(page, {
    chunkSize: 1024,
    hooks: { put: async (_request, index) => (index === 0 ? (await held, "abort") : undefined) },
  });
  await page.goto("/media-library");
  await chooseFiles(page, [pngFile("draft.png", 3000)]);
  const row = uploads(page).getByRole("listitem", { name: "draft.png" });
  await row.getByRole("button", { name: "Cancel upload of draft.png" }).click();
  await expect(row.getByText("Cancelled", { exact: true })).toBeVisible();
  release();
  await expect.poll(() => api.callsTo("DELETE", /^\/api\/v1\/media\/[^/]+$/).length).toBe(1);
  expect(api.media.size).toBe(0);
});

test("refused files show the server's reason and are not uploaded", async ({ page }) => {
  const api = await mockMediaApi(page, {
    hooks: { complete: () => ({ status: 422, body: { error: { code: "checksum_mismatch", message: "x" } } }) },
  });
  await page.goto("/media-library");
  await chooseFiles(page, [
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") },
    pngFile("broken.png", 500),
  ]);
  const text = uploads(page).getByRole("listitem", { name: "notes.txt" });
  await expect(text.getByRole("alert")).toContainText("This file type is not supported.");
  const broken = uploads(page).getByRole("listitem", { name: "broken.png" });
  await expect(broken.getByRole("alert")).toContainText("does not match its checksum");
  await expect(broken.getByRole("button", { name: /Retry/ })).toHaveCount(0);
  expect(api.callsTo("PUT", /\/content$/)).toHaveLength(1); // only broken.png was sent
});

test("lists files with thumbnails or placeholders, filters by status and loads more pages", async ({ page }) => {
  const items = [
    mediaItem(1),
    mediaItem(2, { status: "processing", thumbnail_available: false, filename: "clip.mp4", content_type: "video/mp4" }),
    mediaItem(3, { status: "failed", thumbnail_available: false, filename: "bad.png" }),
    mediaItem(4),
    mediaItem(5, { filename: "last.png" }),
  ];
  const api = await mockMediaApi(page, { items, pageSize: 4 });
  await page.goto("/media-library");
  await expect(files(page).getByRole("listitem")).toHaveCount(4);
  await expect(files(page).getByRole("button", { name: /^clip\.mp4, Processing/ }).getByTestId("thumbnail-placeholder")).toBeVisible();

  // Keyboard activation: in development the Next.js badge can cover the end of the page on a phone.
  await page.getByRole("button", { name: "Load more files" }).press("Enter");
  await expect(files(page).getByRole("listitem")).toHaveCount(5);
  await expect(page.getByRole("button", { name: "Load more files" })).toHaveCount(0);
  // The library pages (the unfinished-uploads check asks with ?status=pending_upload separately).
  const libraryPages = api.callsTo("GET", /^\/api\/v1\/media$/).filter((call) => !new URLSearchParams(call.search).has("status"));
  expect(libraryPages.map((call) => new URLSearchParams(call.search).get("cursor"))).toEqual([
    null,
    "4",
  ]);

  const filters = page.getByRole("group", { name: "Filter by status" });
  await filters.getByRole("button", { name: "Failed" }).click();
  await expect(filters.getByRole("button", { name: "Failed" })).toHaveAttribute("aria-pressed", "true");
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
  await expect(files(page).getByRole("button", { name: /^bad\.png, Failed/ })).toBeVisible();
  // The status filter is applied by the server and kept in the URL.
  await expect(page).toHaveURL(/\/media-library\?status=failed$/);
  const failedPage = api.callsTo("GET", /^\/api\/v1\/media$/).at(-1);
  expect(new URLSearchParams(failedPage?.search).get("status")).toBe("failed");
  await filters.getByRole("button", { name: "All" }).click();
  await expect(page).toHaveURL(/\/media-library$/);
  // Back to the first page of every file.
  await expect(files(page).getByRole("listitem")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Load more files" })).toBeVisible();
});

test("filters by project with ?project_id= and uploads into that project", async ({ page }) => {
  const projectId = "11111111-2222-4333-8444-555555555555";
  const api = await mockMediaApi(page, { items: [mediaItem(1, { project_id: projectId }), mediaItem(2)] });
  await page.goto(`/media-library?project_id=${projectId}`);
  await expect(page.getByText("Filtered by project")).toBeVisible();
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
  expect(new URLSearchParams(api.callsTo("GET", /^\/api\/v1\/media$/)[0].search).get("project_id")).toBe(projectId);
});

test("the detail panel shows metadata, downloads through a signed link and deletes after confirmation", async ({ page, browserName }) => {
  const api = await mockMediaApi(page, { items: [mediaItem(1, { filename: "portrait.png" }), mediaItem(2)] });
  await page.goto("/media-library");
  const card = files(page).getByRole("button", { name: /^portrait\.png/ });
  await card.click();

  const dialog = page.getByRole("dialog", { name: "portrait.png" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("640 × 480 px")).toBeVisible();
  await expect(dialog.getByText("image/png")).toBeVisible();

  if (browserName === "webkit") {
    // Playwright's WebKit iPhone profile emits no "download" event for an attachment
    // link (the server sends Content-Disposition: attachment; the download itself is a
    // manual check on a real iPhone). The signed link request is checked here. The
    // link, and the page loses its content after the click; it is reloaded to go on.
    await dialog.getByRole("button", { name: "Download" }).click();
    await expect.poll(() => api.callsTo("GET", /\/download$/).length).toBe(1);
    await page.goto("/media-library");
    await card.click();
    await expect(dialog).toBeVisible();
  } else {
    const download = page.waitForEvent("download");
    await dialog.getByRole("button", { name: "Download" }).click();
    expect((await download).suggestedFilename()).toBe("portrait.png");
    expect(api.callsTo("GET", /\/download$/)).toHaveLength(1);
  }

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(card).toBeFocused();

  await card.click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  const confirm = dialog.getByRole("button", { name: "Delete permanently" });
  await expect(confirm).toBeFocused();
  await dialog.getByRole("button", { name: "Keep the file" }).click();
  await expect(dialog.getByRole("button", { name: "Delete", exact: true })).toBeFocused();
  expect(api.callsTo("DELETE", /^\/api\/v1\/media\//)).toHaveLength(0);

  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await confirm.click();
  await expect(dialog).toBeHidden();
  await expect(files(page).getByRole("button", { name: /^portrait\.png/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Your files" })).toBeFocused();
  const deletion = api.callsTo("DELETE", /^\/api\/v1\/media\//)[0];
  expect(deletion.headers["if-match"]).toBe("2");
});

test("a library error can be retried", async ({ page }) => {
  let failures = 1;
  await mockMediaApi(page, { items: [mediaItem(1)] });
  await page.route((url) => url.pathname === "/api/v1/media", (route) => (failures-- > 0 ? route.abort("connectionrefused") : route.fallback()));
  await page.goto("/media-library");
  await expect(page.getByRole("region", { name: "Your files" }).getByRole("alert")).toContainText(
    "Your files could not be loaded.",
  );
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(files(page).getByRole("listitem")).toHaveCount(1);
});

test("the library fits the viewport and its controls are at least 44 px tall", async ({ page }) => {
  await mockMediaApi(page, { items: [mediaItem(1), mediaItem(2)] });
  await page.goto("/media-library");
  await expect(files(page).getByRole("listitem")).toHaveCount(2);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const name of ["All", "Ready", "Failed"]) {
    // Poll: under load the dev server can apply the stylesheet after first paint.
    const button = page.getByRole("group", { name: "Filter by status" }).getByRole("button", { name });
    await expect.poll(async () => (await button.boundingBox())?.height ?? 0, { message: name }).toBeGreaterThanOrEqual(44);
  }
  const chooser = page.getByText("Choose files");
  await expect.poll(async () => (await chooser.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
});

test("files without a server preview say so and keep the original downloadable", async ({ page }) => {
  await mockMediaApi(page, {
    items: [
      mediaItem(1, { filename: "IMG_0001.HEIC", content_type: "image/heic", thumbnail_available: false, width: null, height: null }),
      mediaItem(2, { filename: "clip.mov", content_type: "video/quicktime", thumbnail_available: false, width: null, height: null }),
      mediaItem(3, { filename: "voice.m4a", content_type: "audio/mp4", thumbnail_available: false, width: null, height: null }),
    ],
  });
  await page.goto("/media-library");
  const expectations: [string, RegExp][] = [
    ["IMG_0001.HEIC", /Preview unavailable for HEIC photos\. The original is kept\./],
    ["clip.mov", /Preview unavailable for videos\. The original is kept\./],
    ["voice.m4a", /Preview unavailable for audio files\. The original is kept\./],
  ];
  for (const [filename, message] of expectations) {
    const card = files(page).getByRole("button", { name: new RegExp(`^${filename.replace(".", "\\.")}`) });
    await expect(card.getByText("No preview", { exact: true })).toBeVisible();
    await card.click();
    const dialog = page.getByRole("dialog", { name: filename });
    await expect(dialog.getByTestId("preview-unavailable")).toHaveText(message);
    await expect(dialog.getByRole("button", { name: "Download" })).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
  }
});
