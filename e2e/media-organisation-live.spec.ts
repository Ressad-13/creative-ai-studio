import { expect, test } from "@playwright/test";
import { gradientPng } from "./support/png";

/**
 * Library search, type filter and sort against the real backend (no mocked
 * route), with a camera RAW file declared from its extension. Needs a backend
 * with DATABASE_URL and the migrations applied; skipped otherwise. No worker is
 * needed: the uploaded files are listed while they are being processed.
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";

/** The first bytes of a DNG (a TIFF container) followed by padding: never decoded by the server. */
const DNG = Buffer.concat([Buffer.from("49492a0008000000", "hex"), Buffer.alloc(2048, 1)]);

test("searches, filters and sorts the real library; a RAW photo keeps its original", async ({ page, request }, testInfo) => {
  test.setTimeout(120_000);
  const probe = await request.get(`${apiUrl}/api/v1/media`);
  test.skip(probe.status() === 503, "backend without database");

  const email = `organise-${testInfo.project.name}-${Date.now()}@example.com`;
  await page.goto("/account/sign-up");
  const signUp = page.getByRole("form", { name: "Create an account" });
  await signUp.getByLabel("Email", { exact: true }).fill(email);
  await signUp.getByLabel("Password", { exact: true }).fill(password);
  await signUp.getByLabel("Confirm password").fill(password);
  await signUp.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account\/settings$/);

  await page.goto("/media-library");
  await expect(page.getByText("No files yet.")).toBeVisible();
  const uploads = [
    { name: "Beach_100%.png", mimeType: "image/png", buffer: gradientPng(40, 30) },
    { name: "alps.png", mimeType: "image/png", buffer: gradientPng(200, 100) },
    // Browsers rarely know RAW types: the extension declares it.
    { name: "IMG_0001.DNG", mimeType: "", buffer: DNG },
  ];
  await page.getByLabel("Choose files").setInputFiles(uploads);
  for (const file of uploads) {
    const row = page.getByRole("list", { name: "Uploads" }).getByRole("listitem", { name: file.name });
    await expect(row.getByText(/Making thumbnail|Uploaded/)).toBeVisible({ timeout: 30_000 });
  }

  await page.goto("/media-library?q=beach_100%25");
  const files = page.getByRole("list", { name: "Files" });
  await expect(files.getByRole("listitem")).toHaveCount(1);
  await expect(files.getByRole("button", { name: /^Beach_100%\.png/ })).toBeVisible();

  // "_" and "%" are literal for the server: "alps_" matches nothing.
  const search = page.getByRole("searchbox", { name: "Search by file name" });
  await search.fill("alps_");
  await expect(page.getByText("No files match “alps_”.")).toBeVisible();
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(files.getByRole("listitem")).toHaveCount(3);

  await page.getByRole("combobox", { name: "Sort by" }).selectOption("size_desc");
  await expect(page).toHaveURL(/\?sort=size_desc$/);
  await expect(files.getByRole("listitem").first()).toContainText(/IMG_0001\.DNG|alps\.png/);
  await page.getByRole("combobox", { name: "Sort by" }).selectOption("name_asc");
  await expect(files.getByRole("listitem").first()).toContainText("alps.png");
  await expect(files.getByRole("listitem").last()).toContainText("IMG_0001.DNG");

  const raw = files.getByRole("button", { name: /^IMG_0001\.DNG/ });
  await raw.click();
  const dialog = page.getByRole("dialog", { name: "IMG_0001.DNG" });
  await expect(dialog.getByTestId("preview-unavailable")).toHaveText(
    "Preview unavailable for RAW photos. The original is kept.",
  );
  await page.keyboard.press("Escape");

  await page.getByRole("group", { name: "Filter by type" }).getByRole("button", { name: "Videos" }).click();
  await expect(page).toHaveURL(/\?kind=video&sort=name_asc$/);
  await expect(page.getByText("No files match these filters.")).toBeVisible();
});
