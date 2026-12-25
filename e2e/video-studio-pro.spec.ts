import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { mockVideoApi, videoProject } from "./support/mock-video-api";
import { videoRoutes } from "../src/modules/video-studio/routes";

/**
 * Video Studio multitrack features in a real browser, with the projects and
 * media APIs mocked at the browser level and real WebM files (e2e/fixtures:
 * 2 s red and 3 s blue VP8 videos, a 2 s 440 Hz Opus tone made with ffmpeg):
 * audio tracks and track settings, titles, SRT import and WebVTT export,
 * transitions, colour grading, keyframes, the canvas preview and the export
 * recorded by the browser (MediaRecorder) and saved to the media library.
 */
const RED = readFileSync(path.join(__dirname, "fixtures", "clip-red-2s.webm"));
const BLUE = readFileSync(path.join(__dirname, "fixtures", "clip-blue-3s.webm"));
const TONE = readFileSync(path.join(__dirname, "fixtures", "tone-2s.webm"));
const project = videoProject(1, { name: "Lisbon trip" });

const media = [
  mediaItem(1, { filename: "red.webm", content_type: "video/webm", width: 160, height: 90 }),
  mediaItem(2, { filename: "blue.webm", content_type: "video/webm", width: 160, height: 90 }),
  mediaItem(3, { filename: "tone.webm", content_type: "audio/webm" }),
];

async function setup(page: Page) {
  const video = await mockVideoApi(page, { projects: [project] });
  const library = await mockMediaApi(page, {
    fallbackOthers: true,
    items: media,
    fileBody: (item) => (item.filename === "red.webm" ? RED : item.filename === "blue.webm" ? BLUE : TONE),
  });
  return { video, library };
}

const clips = (page: Page) => page.getByTestId("timeline-clip");
const saved = (page: Page) => expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
const ops = (video: Awaited<ReturnType<typeof mockVideoApi>>, type: string) => video.appends(project.id).filter((body) => body.type === type);

async function open(page: Page) {
  const apis = await setup(page);
  await page.goto(videoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Ajouter red.webm" }).click();
  await expect(clips(page)).toHaveCount(1);
  await expect(page.getByTestId("clip-length")).toContainText("0:02.0");
  await saved(page);
  return apis;
}

test("puts a sound file on an audio track and sets track volume and mute", async ({ page }) => {
  const { video } = await open(page);
  await page.getByRole("button", { name: "Ajouter un clip" }).click();
  await page.getByRole("button", { name: "Ajouter tone.webm" }).click();
  await expect(clips(page)).toHaveCount(2);
  await saved(page);
  expect(ops(video, "video.clip_add")[1].parameters).toMatchObject({ media_id: media[2].id, track: 8 });
  await expect(page.getByTestId("clip-track")).toHaveText("A1");
  await expect(page.locator('[data-testid="timeline-track"][data-track="8"]').getByTestId("timeline-clip")).toHaveCount(1);
  // An audio clip cannot go up to a video track with the keyboard.
  await clips(page).nth(1).focus();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByTestId("clip-track")).toHaveText("A1");

  await page.locator('[data-testid="timeline-track"][data-track="8"]').getByTestId("track-label").click();
  const inspector = page.getByTestId("track-inspector");
  await expect(inspector).toContainText("Piste audio 1");
  await inspector.getByLabel("Volume de la piste").fill("-12");
  await inspector.getByRole("switch", { name: "Couper le son de la piste" }).click();
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).tracks[8]).toMatchObject({ gain_db: -12, muted: true });
  await expect(page.locator('[data-testid="timeline-track"][data-track="8"]').getByTestId("track-label")).toContainText("son coupé");
});

test("adds a title, edits it, moves it with the keyboard and undoes", async ({ page }) => {
  const { video } = await open(page);
  await page.getByTestId("add-title").click();
  await expect(page.getByTestId("timeline-text")).toHaveCount(1);
  const inspector = page.getByTestId("text-inspector");
  await inspector.getByLabel("Texte").fill("Bom dia Lisboa");
  await inspector.getByLabel("Texte").blur();
  await inspector.getByRole("switch", { name: "Italique" }).click();
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).texts[0]).toMatchObject({ kind: "title", text: "Bom dia Lisboa", italic: true, start_ms: 0, duration_ms: 3000 });
  await page.getByTestId("timeline-text").focus();
  await page.keyboard.press("Shift+ArrowRight");
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).texts[0].start_ms).toBe(1000);
  await page.getByRole("button", { name: "Annuler" }).click();
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).texts[0].start_ms).toBe(0);
  await page.getByTestId("timeline-text").click();
  await page.getByTestId("text-inspector").getByRole("button", { name: "Retirer le texte" }).click();
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).texts).toEqual([]);
});

test("imports an SRT file as one step and exports WebVTT", async ({ page }) => {
  const { video } = await open(page);
  await page.getByRole("radio", { name: "Sous-titres" }).click();
  const srt = "1\r\n00:00:00,500 --> 00:00:01,500\r\n<i>Olá</i>\r\n\r\n2\r\n00:00:02,000 --> 00:00:03,250\r\nTwo\r\nlines\r\n\r\nbroken block\r\n";
  await page.getByTestId("subtitles-file").setInputFiles({ name: "lisbon.srt", mimeType: "application/x-subrip", buffer: Buffer.from(srt) });
  await expect(page.getByText("2 sous-titres importés depuis SRT")).toBeVisible();
  await expect(page.getByText("1 bloc a été ignoré")).toBeVisible();
  await saved(page);
  const [imported] = ops(video, "video.subtitles_import");
  expect((imported.parameters as { items: unknown[] }).items).toHaveLength(2);
  await expect.poll(() => video.stateOf(project.id).texts.map((text) => [text.kind, text.start_ms, text.duration_ms, text.text])).toEqual([
    ["subtitle", 500, 1000, "Olá"],
    ["subtitle", 2000, 1250, "Two\nlines"],
  ]);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Exporter en WebVTT" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("Lisbon trip.vtt");
  const text = readFileSync((await file.path())!, "utf8");
  expect(text).toBe("WEBVTT\n\n00:00:00.500 --> 00:00:01.500\nOlá\n\n00:00:02.000 --> 00:00:03.250\nTwo\nlines\n");
});

test("sets transitions, colour and keyframes of a clip", async ({ page, browserName }) => {
  const { video } = await open(page);
  await clips(page).first().click();
  await page.getByTestId("transition-in").selectOption("fade");
  await page.getByTestId("grade-saturation").fill("-100");
  await page.getByTestId("grade-brightness").fill("25");
  // Keyframes at the playhead (0) and at 1 s.
  const opacity = page.getByTestId("keyframes-opacity");
  await opacity.getByRole("button", { name: "Image clé ici" }).click();
  await page.getByTestId("timeline-ruler").focus();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press("ArrowRight");
  await opacity.getByRole("slider").fill("0.3");
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).clips[0]).toMatchObject({
    transition_in: { kind: "fade", duration_ms: 500 },
    effects: { saturation: -100, brightness: 25 },
    keyframes: {
      opacity: [
        { at_ms: 0, value: 1 },
        { at_ms: 1000, value: 0.3 },
      ],
    },
  });
  // Consecutive slider moves were merged before sending.
  expect(ops(video, "video.clip_effects").length).toBeLessThanOrEqual(3);
  // Saturation -100: the red clip is drawn grey on the canvas. Playwright's WebKit on Linux
  // treats the CORS video as cross-origin and forbids reading the canvas: noted, not hidden.
  const readable = await centrePixel(page).then(
    () => true,
    (error: Error) => (browserName === "webkit" && /insecure|SecurityError/i.test(error.message) ? false : Promise.reject(error)),
  );
  if (!readable) {
    test.info().annotations.push({ type: "limit", description: "WebKit (Linux) forbids reading the preview canvas: the grade is checked in the project state only" });
    return;
  }
  await expect.poll(async () => {
    const [r, g, b] = await centrePixel(page);
    return r > 5 && Math.abs(r - g) < 12 && Math.abs(r - b) < 12;
  }).toBe(true);
});

test("a look (LUT) on a clip: a built-in look, a .cube file and its intensity, then removed", async ({ page, browserName }) => {
  const { video } = await open(page);
  await clips(page).first().click();
  const look = page.getByTestId("clip-look");
  await look.getByRole("button", { name: "Noir et blanc" }).click();
  await expect(look.getByTestId("clip-look-current")).toHaveText("Appliquée : Noir et blanc");
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).clips[0].look).toMatchObject({ name: "Noir et blanc", size: 17 });
  const readable = await centrePixel(page).then(
    () => true,
    (error: Error) => (browserName === "webkit" && /insecure|SecurityError/i.test(error.message) ? false : Promise.reject(error)),
  );
  if (readable) {
    // The red clip is drawn grey through the black-and-white table.
    await expect.poll(async () => {
      const [r, g, b] = await centrePixel(page);
      return Math.abs(r - g) < 10 && Math.abs(r - b) < 10;
    }).toBe(true);
  }

  const lines = ['TITLE "Swap RB"', "LUT_3D_SIZE 2"];
  for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) lines.push(`${b} ${g} ${r}`);
  await look.getByLabel("Importer un fichier .cube pour ce clip").setInputFiles({ name: "swap.cube", mimeType: "text/plain", buffer: Buffer.from(lines.join("\n")) });
  await expect(look.getByTestId("clip-look-current")).toHaveText("Appliquée : Swap RB");
  if (readable) {
    // Red becomes blue.
    await expect.poll(async () => {
      const [r, , b] = await centrePixel(page);
      return b > 120 && r < 80;
    }).toBe(true);
  }
  await look.getByLabel("Intensité du look").fill("30");
  await saved(page);
  await expect.poll(() => video.stateOf(project.id).clips[0].look).toMatchObject({ name: "Swap RB", size: 2, intensity: 30 });
  await look.getByRole("button", { name: "Retirer le look" }).click();
  await expect(look.getByTestId("clip-look-current")).toHaveText("Aucune LUT sur ce clip.");
  await expect.poll(() => video.stateOf(project.id).clips[0].look?.data).toBeNull();
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Look retiré");
});

test("exports the timeline in the browser and saves it to the media library", async ({ page }) => {
  test.setTimeout(60_000);
  const { library } = await open(page);
  await page.getByRole("radio", { name: "Exporter" }).click();
  // Engines without MediaRecorder (Playwright's WebKit on Linux) cannot record a canvas: the page must say so.
  if (!(await page.evaluate(() => typeof window.MediaRecorder === "function"))) {
    await expect(page.getByText("L'export n'est pas disponible dans ce navigateur")).toBeVisible();
    return;
  }
  await expect(page.getByTestId("export-panel")).toContainText("jamais sur le serveur");
  await page.getByLabel("Résolution").selectOption("480p");
  await page.getByTestId("export-start").click();
  await expect(page.getByTestId("export-done")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("export-done")).toContainText("Lisbon trip (export).webm");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger" }).click();
  const file = await download;
  const bytes = readFileSync((await file.path())!);
  // A WebM (EBML) file encoded by the browser.
  expect(bytes.subarray(0, 4).toString("hex")).toBe("1a45dfa3");
  expect(bytes.length).toBeGreaterThan(1000);
  await page.getByTestId("export-save").click();
  await expect(page.getByTestId("export-upload-status")).toContainText("Enregistrée dans ta bibliothèque", { timeout: 20_000 });
  const created = library.callsTo("POST", /^\/api\/v1\/media$/);
  expect(created).toHaveLength(1);
});

test("points to on-device automatic subtitles and says what is not available", async ({ page }) => {
  await open(page);
  await expect(page.getByText("Outils IA pour la vidéo")).toBeVisible();
  await expect(page.getByRole("link", { name: "Outils sur l'appareil", exact: true })).toHaveAttribute("href", "/model-manager");
  await expect(page.getByText("rien n'est simulé")).toBeVisible();
});

/** RGB of the centre pixel of the preview canvas. */
function centrePixel(page: Page): Promise<number[]> {
  return page.getByTestId("preview-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const ctx = canvas.getContext("2d")!;
    const [r, g, b] = ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
    return [r, g, b];
  });
}
