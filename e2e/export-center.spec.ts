import { expect, test, type Download, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { mockPhotoApi, photoProject } from "./support/mock-photo-api";
import { gradientPng } from "./support/png";
import { toneWav } from "./support/wav";

/**
 * Export Center, in a real browser with the projects and media APIs mocked:
 * the files are really rendered and encoded by the page, then checked.
 */

const IMAGE = gradientPng(1200, 900);
const WAV = toneWav({ seconds: 1, sampleRate: 8000 });

async function setup(page: Page) {
  const project = photoProject(1, { name: "Été à Porto" });
  const photo = await mockPhotoApi(page, { projects: [project] });
  const media = await mockMediaApi(page, {
    fallbackOthers: true,
    items: [
      mediaItem(1, { filename: "river.png", width: 1200, height: 900 }),
      mediaItem(2, { filename: "voice.wav", content_type: "audio/wav", width: null, height: null, duration_ms: 1000 }),
    ],
    fileBody: (item) => (item.content_type.startsWith("audio/") ? WAV : IMAGE),
  });
  return { project, photo, media };
}

async function bytesOf(download: Download) {
  return readFile((await download.path())!);
}

const pngSize = (bytes: Buffer) => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) });

function jpegSize(bytes: Buffer) {
  let offset = 2;
  while (offset < bytes.length) {
    const marker = bytes[offset + 1];
    const length = bytes.readUInt16BE(offset + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
    offset += 2 + length;
  }
  return null;
}

test("a photo project with its edits is exported as JPEG at the preset size and downloaded", async ({ page }) => {
  const { project, photo } = await setup(page);
  // The project has a photo, rotated a quarter turn (the export must follow the edits).
  photo.seed(project.id, [
    { type: "photo.source", parameters: { media_id: mediaItem(1).id } },
    { type: "photo.rotate", parameters: { quarter_turns: 1 } },
  ]);
  await page.goto("/export-center");
  await expect(page.getByRole("heading", { level: 1, name: "Export Center" })).toBeVisible();
  await page.getByLabel("Été à Porto").check();
  await page.getByLabel("Preset", { exact: true }).selectOption({ label: "Thumbnail, 512 px JPEG" });
  await expect(page.getByTestId("preset-summary")).toHaveText("JPEG 80 %, longest edge 512 px");
  await page.getByRole("button", { name: "Export 1 item" }).click();
  const job = page.getByTestId("export-job").first();
  await expect(job).toHaveAttribute("data-status", /done|failed/);
  await expect(job).toHaveAttribute("data-status", "done");
  const [download] = await Promise.all([page.waitForEvent("download"), job.getByRole("link", { name: /Download ete-a-porto-thumbnail-512-px-jpeg\.jpg/ }).click()]);
  const bytes = await bytesOf(download);
  expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  expect(jpegSize(bytes)).toEqual({ width: 384, height: 512 });
});

test("library images become PNG; sounds become WAV at the preset rate and channels; results can be saved", async ({ page }) => {
  const { media } = await setup(page);
  await page.goto("/export-center");
  await page.getByLabel("Source", { exact: true }).selectOption("image-file");
  await page.getByLabel("river.png").check();
  await page.getByLabel("Preset", { exact: true }).selectOption({ label: "Full size PNG (lossless)" });
  await page.getByRole("switch", { name: /Also save the results/ }).click();
  await page.getByRole("button", { name: "Export 1 item" }).click();
  const imageJob = page.getByTestId("export-job").first();
  await expect(imageJob).toHaveAttribute("data-status", "done");
  await expect(imageJob.getByTestId("export-job-detail")).toHaveText("Done, saved to the library");
  expect(media.callsTo("POST", /\/api\/v1\/media$/).length).toBe(1);
  const [png] = await Promise.all([page.waitForEvent("download"), imageJob.getByRole("link", { name: /Download river-full-size-png-lossless\.png/ }).click()]);
  expect(pngSize(await bytesOf(png))).toEqual({ width: 1200, height: 900 });

  await page.getByRole("switch", { name: /Also save the results/ }).click();
  await page.getByLabel("Source", { exact: true }).selectOption("audio-file");
  await page.getByLabel("voice.wav").check();
  await page.getByLabel("Preset", { exact: true }).selectOption({ label: "WAV 44.1 kHz, 16-bit stereo (CD)" });
  await page.getByRole("button", { name: "Export 1 item" }).click();
  const audioJob = page.getByTestId("export-job").nth(1);
  await expect(audioJob).toHaveAttribute("data-status", "done");
  const [wav] = await Promise.all([page.waitForEvent("download"), audioJob.getByRole("link", { name: /Download voice-wav-44-1-khz/ }).click()]);
  const bytes = await bytesOf(wav);
  expect(bytes.subarray(0, 4).toString("ascii")).toBe("RIFF");
  expect(bytes.readUInt16LE(22)).toBe(2); // channels
  expect(bytes.readUInt32LE(24)).toBe(44_100); // sample rate
  expect(bytes.readUInt16LE(34)).toBe(16); // bits per sample
  expect(media.callsTo("POST", /\/api\/v1\/media$/).length).toBe(1);
});

test("my own preset is validated, kept on the device and used", async ({ page }) => {
  await setup(page);
  await page.goto("/export-center");
  await page.getByLabel("Source", { exact: true }).selectOption("image-file");
  await page.getByRole("button", { name: "New preset" }).click();
  const form = page.getByTestId("new-preset");
  await form.getByLabel("Name").fill("Tiny");
  await form.getByLabel("Longest edge (px, 0 = full size)").fill("5");
  await form.getByRole("button", { name: "Save preset" }).click();
  await expect(form.getByRole("alert")).toContainText("longest edge");
  await form.getByLabel("Longest edge (px, 0 = full size)").fill("100");
  await form.getByRole("button", { name: "Save preset" }).click();
  await expect(page.getByTestId("preset-summary")).toHaveText("JPEG 85 %, longest edge 100 px");
  await page.reload();
  await page.getByLabel("Source", { exact: true }).selectOption("image-file");
  await page.getByLabel("Preset", { exact: true }).selectOption({ label: "Tiny (yours)" });
  await page.getByLabel("river.png").check();
  await page.getByRole("button", { name: "Export 1 item" }).click();
  const job = page.getByTestId("export-job").first();
  await expect(job).toHaveAttribute("data-status", "done");
  const [download] = await Promise.all([page.waitForEvent("download"), job.getByRole("link", { name: /Download river-tiny\.jpg/ }).click()]);
  expect(jpegSize(await bytesOf(download))).toEqual({ width: 100, height: 75 });
  await page.getByRole("button", { name: "Delete this preset" }).click();
  await expect(page.getByLabel("Preset", { exact: true })).not.toContainText("Tiny");
});

test("a photo project without a photo fails with a clear message; finished jobs can be cleared", async ({ page }) => {
  await setup(page);
  await page.goto("/export-center");
  await page.getByLabel("Été à Porto").check();
  await page.getByRole("button", { name: "Export 1 item" }).click();
  const job = page.getByTestId("export-job").first();
  await expect(job).toHaveAttribute("data-status", "failed");
  await expect(job.getByTestId("export-job-detail")).toHaveText("This photo project has no photo yet.");
  await page.getByRole("button", { name: "Clear finished" }).click();
  await expect(page.getByTestId("export-job")).toHaveCount(0);
});

test("export center controls are at least 44 px and fit a phone screen", async ({ page }) => {
  await setup(page);
  await page.goto("/export-center");
  await expect(page.getByLabel("Été à Porto")).toBeVisible();
  const centre = page.getByTestId("export-center");
  for (const control of await centre.locator("button:visible, select:visible, li label:visible").all()) {
    const box = (await control.boundingBox())!;
    expect(box.height, await control.evaluate((el) => el.outerHTML.slice(0, 80))).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("a video project is recorded at the vertical preset and downloaded as a real video file", async ({ page }) => {
  test.setTimeout(90_000);
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { mockVideoApi, videoProject } = await import("./support/mock-video-api");
  const { videoRoutes } = await import("../src/modules/video-studio/routes");
  const RED = readFileSync(path.join(__dirname, "fixtures", "clip-red-2s.webm"));
  const project = videoProject(1, { name: "Lisbon trip" });
  await mockVideoApi(page, { projects: [project] });
  await mockMediaApi(page, { fallbackOthers: true, items: [mediaItem(1, { filename: "red.webm", content_type: "video/webm", width: 160, height: 90 })], fileBody: () => RED });
  await page.goto(videoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Add red.webm" }).click();
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");

  await page.goto("/export-center");
  await page.getByLabel("Source", { exact: true }).selectOption("video-project");
  if (!(await page.evaluate(() => typeof window.MediaRecorder === "function"))) {
    await expect(page.getByText("Video export is not available in this browser")).toBeVisible();
    return;
  }
  await page.getByLabel("Lisbon trip").check();
  await page.getByLabel("Preset", { exact: true }).selectOption({ label: "Vertical for stories and reels (1080 × 1920)" });
  await page.getByRole("button", { name: "Export 1 item" }).click();
  const job = page.getByTestId("export-job").first();
  await expect(job.getByTestId("export-job-detail")).toContainText(/Recording|Preparing|Loading|Finishing|Done/);
  await expect(job).toHaveAttribute("data-status", "done", { timeout: 45_000 });
  const [download] = await Promise.all([page.waitForEvent("download"), job.getByRole("link", { name: /Download lisbon-trip-vertical/ }).click()]);
  const bytes = await bytesOf(download);
  expect(bytes.length).toBeGreaterThan(1000);
  // WebM (EBML) in Chromium and Firefox, MP4 (ftyp) in Safari.
  expect(["1a45dfa3", "66747970"]).toContain(bytes.subarray(0, 4).toString("hex") === "1a45dfa3" ? "1a45dfa3" : bytes.subarray(4, 8).toString("hex"));
});
