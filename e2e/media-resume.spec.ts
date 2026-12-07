import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";

/**
 * Resuming uploads after a page reload (MED-016) and the media API limits
 * (429 Retry-After), with the media API mocked at the browser level. The live
 * test (media-resume-live.spec.ts) runs the same flow against the real backend.
 */
const CONTENT = Buffer.alloc(3000, 7);
const sha256 = (buffer: Buffer) => createHash("sha256").update(buffer).digest("hex");

function pending(overrides: Parameters<typeof mediaItem>[1] = {}) {
  return mediaItem(1, {
    filename: "sunset.png",
    size_bytes: CONTENT.length,
    received_bytes: 1024,
    checksum_sha256: sha256(CONTENT),
    status: "pending_upload",
    thumbnail_available: false,
    width: null,
    height: null,
    version: 1,
    ...overrides,
  });
}

const unfinished = (page: Page) => page.getByRole("list", { name: "Unfinished uploads" });
const resumeInput = (page: Page, name: string) => page.getByLabel(`Resume upload of ${name}: pick the same file`);

test("lists an unfinished upload, refuses other files and resumes the right one from received_bytes", async ({ page }) => {
  const api = await mockMediaApi(page, { items: [pending(), mediaItem(2)], chunkSize: 1024 });
  await page.goto("/media-library");

  await expect(page.getByRole("heading", { name: "Unfinished uploads (1)" })).toBeVisible();
  const row = unfinished(page).getByRole("listitem", { name: "sunset.png" });
  await expect(row.getByText(/1\.0 KB of 2\.9 KB received \(34%\)/)).toBeVisible();
  await expect(row.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "34");
  const listCall = api.callsTo("GET", /^\/api\/v1\/media$/).find((call) => call.search.includes("status=pending_upload"));
  expect(listCall).toBeTruthy();

  // Another name, another size, then the same name and size with another content.
  await resumeInput(page, "sunset.png").setInputFiles({ name: "beach.png", mimeType: "image/png", buffer: CONTENT });
  await expect(row.getByRole("alert")).toContainText('you picked "beach.png", the unfinished upload is "sunset.png"');
  await resumeInput(page, "sunset.png").setInputFiles({ name: "sunset.png", mimeType: "image/png", buffer: Buffer.alloc(2000, 7) });
  await expect(row.getByRole("alert")).toContainText("2000 bytes");
  await resumeInput(page, "sunset.png").setInputFiles({ name: "sunset.png", mimeType: "image/png", buffer: Buffer.alloc(3000, 8) });
  await expect(row.getByRole("alert")).toContainText("different content");
  expect(api.callsTo("PUT", /\/content$/)).toHaveLength(0);

  await resumeInput(page, "sunset.png").setInputFiles({ name: "sunset.png", mimeType: "image/png", buffer: CONTENT });
  await expect(unfinished(page)).toHaveCount(0);
  const upload = page.getByRole("list", { name: "Uploads" }).getByRole("listitem", { name: "sunset.png" });
  await expect(upload.getByText("Uploaded with thumbnail.")).toBeVisible();

  expect(api.callsTo("POST", /^\/api\/v1\/media$/)).toHaveLength(0);
  expect(api.callsTo("GET", /\/upload-status$/).length).toBeGreaterThan(0);
  expect(api.callsTo("PUT", /\/content$/).map((call) => call.headers["content-range"])).toEqual([
    "bytes 1024-2047/3000",
    "bytes 2048-2999/3000",
  ]);
  await expect(page.getByRole("list", { name: "Files" }).getByRole("button", { name: /^sunset\.png, Ready/ })).toBeVisible();
});

test("finds unfinished uploads when the backend ignores ?status=", async ({ page }) => {
  await mockMediaApi(page, {
    items: [mediaItem(2), pending(), mediaItem(3, { status: "processing" })],
    honorStatusFilter: false,
  });
  await page.goto("/media-library");
  await expect(unfinished(page).getByRole("listitem")).toHaveCount(1);
  await expect(unfinished(page).getByRole("listitem", { name: "sunset.png" })).toBeVisible();
});

test("discarding asks first, deletes with If-Match and keeps the focus in place", async ({ page }) => {
  const api = await mockMediaApi(page, { items: [pending({ version: 4 }), pending({ id: mediaItem(9).id, filename: "other.png" })] });
  await page.goto("/media-library");
  const discard = page.getByRole("button", { name: "Discard upload of sunset.png" });
  await discard.click();
  const keep = page.getByRole("group", { name: "Discard sunset.png?" }).getByRole("button", { name: "Keep" });
  await expect(keep).toBeFocused();
  await keep.click();
  await expect(discard).toBeFocused();
  expect(api.callsTo("DELETE", /\/media\//)).toHaveLength(0);

  await discard.click();
  await page.getByRole("button", { name: "Discard upload", exact: true }).click();
  await expect(unfinished(page).getByRole("listitem")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Unfinished uploads (1)" })).toBeFocused();
  const deletion = api.callsTo("DELETE", /\/media\//);
  expect(deletion).toHaveLength(1);
  expect(deletion[0].headers["if-match"]).toBe("4");
  await expect(page.getByRole("list", { name: "Files" }).getByRole("button", { name: /^sunset\.png/ })).toHaveCount(0);
});

test("a 429 on the library shows the wait; a short Retry-After is retried automatically", async ({ page }) => {
  let libraryCalls = 0;
  await mockMediaApi(page, {
    items: [mediaItem(2)],
    list: (_request, url) => {
      if (url.searchParams.has("status")) return { status: 429, body: { error: { code: "too_many_requests", message: "x" } }, headers: { "Retry-After": "1" } };
      libraryCalls += 1;
      if (libraryCalls === 1) {
        return { status: 429, body: { error: { code: "too_many_requests", message: "raw server text" } }, headers: { "Retry-After": "30" } };
      }
      return undefined;
    },
  });
  await page.goto("/media-library");
  const alert = page.getByRole("alert").filter({ hasText: "Your files could not be loaded." });
  await expect(alert).toContainText("Too many requests. Wait 30 s and try again.");
  await expect(alert).not.toContainText("raw server text");
  // The unfinished-uploads check got 429 with Retry-After: 1 twice (one automatic retry), then reports it.
  await expect(page.getByRole("status").filter({ hasText: "Unfinished uploads could not be checked." })).toContainText("Wait 1 s");
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("list", { name: "Files" }).getByRole("listitem")).toHaveCount(1);
});

test("resume controls are at least 44 px and the page does not overflow", async ({ page }) => {
  await mockMediaApi(page, { items: [pending()] });
  await page.goto("/media-library");
  const row = unfinished(page).getByRole("listitem", { name: "sunset.png" });
  for (const control of [row.locator("label").filter({ hasText: "Resume" }), row.getByRole("button", { name: /Discard/ })]) {
    const box = await control.boundingBox();
    expect(box!.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
