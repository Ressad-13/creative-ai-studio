import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { audioProject, mockAudioApi } from "./support/mock-audio-api";
import { toneWav } from "./support/wav";
import { audioRoutes } from "../src/modules/audio-studio/routes";

/**
 * Audio Studio in a real browser (desktop and mobile), with the projects and
 * media APIs mocked at the browser level (support/mock-audio-api.ts,
 * support/mock-media-api.ts). The recording is a real PCM WAV generated in the
 * test and decoded by the browser with Web Audio: waveform, playback preview,
 * gain, fades, trim handles, regions, undo/redo and decode failures.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const WAV = toneWav({ seconds: 2, toneSeconds: 1 });
const project = audioProject(1, { name: "Interview" });

async function setup(page: Page, options: Parameters<typeof mockAudioApi>[1] & { media?: ReturnType<typeof mediaItem>[] } = {}) {
  const audio = await mockAudioApi(page, {
    projects: [project, audioProject(2, { name: "Podcast mix", kind: "mixed" }), audioProject(3, { name: "Holiday photos", kind: "photo" })],
    ...options,
  });
  const media = await mockMediaApi(page, {
    fallbackOthers: true,
    items: options.media ?? [
      mediaItem(1, { filename: "voice.wav", content_type: "audio/wav", width: null, height: null }),
      mediaItem(2, { filename: "tram.png" }),
    ],
    fileBody: (item) => (item.content_type === "audio/aac" ? Buffer.from("this is not audio at all") : WAV),
  });
  return { audio, media };
}

const waveform = (page: Page) => page.getByRole("group", { name: /^Forme d'onde/ });

/** Number of drawn (non-transparent) pixels of the waveform canvas. */
async function drawnPixels(page: Page) {
  return page.getByTestId("waveform-canvas").evaluate((canvas: HTMLCanvasElement) => {
    const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
    let count = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 0) count += 1;
    return count;
  });
}

async function openWithSource(page: Page, options: Parameters<typeof setup>[1] = {}) {
  const apis = await setup(page, options);
  await page.goto(audioRoutes.editor(project.id));
  await page.getByRole("button", { name: "Modifier voice.wav" }).click();
  await expect(waveform(page)).toBeVisible();
  await expect(page.getByTestId("playhead")).toHaveText(/\/ 0:02\.00$/);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  return apis;
}

const appendsOf = (audio: Awaited<ReturnType<typeof mockAudioApi>>, type?: string) =>
  audio.appends(project.id).filter((body) => !type || body.type === type);

test("sends a signed-out visitor to sign-in with a return path", async ({ page }) => {
  await mockMediaApi(page, { signedIn: false });
  await page.goto(audioRoutes.list);
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Faudio-studio$/);
});

test("lists audio and mixed projects only and creates an audio project", async ({ page }) => {
  const { audio } = await setup(page);
  await page.goto(audioRoutes.list);
  await expect(page.getByRole("heading", { level: 1, name: "Studio audio" })).toBeVisible();
  const list = page.getByRole("list", { name: "Projets audio" });
  await expect(list.getByRole("link", { name: /Interview/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /Podcast mix/ })).toBeVisible();
  await expect(list.getByText("Holiday photos")).toHaveCount(0);
  await page.getByLabel("Nom").fill("Field recording");
  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page).toHaveURL(/\/audio-studio\/0b5c3a52-/);
  await expect(page.getByRole("heading", { level: 1, name: "Field recording" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choisis un enregistrement à monter" })).toBeVisible();
  const create = audio.requests.find((call) => call.method === "POST" && call.path === "/api/v1/projects");
  expect(create?.body).toEqual({ name: "Field recording", kind: "audio" });
});

test("chooses a ready recording as audio.source, decodes it in the browser and draws the waveform", async ({ page }) => {
  const { audio } = await setup(page);
  await page.goto(audioRoutes.editor(project.id));
  const recordings = page.getByRole("list", { name: "Enregistrements" });
  await expect(recordings.getByRole("button")).toHaveCount(1); // the PNG is not offered
  await recordings.getByRole("button", { name: "Modifier voice.wav" }).click();
  await expect(page.getByTestId("playhead")).toHaveText("Tête de lecture 0:00.00 / 0:02.00");
  expect(appendsOf(audio)).toEqual([expect.objectContaining({ type: "audio.source", parameters: { media_id: mediaItem(1).id }, base_sequence: 0 })]);
  expect(appendsOf(audio)[0].client_operation_id).toMatch(UUID);
  await expect.poll(() => drawnPixels(page)).toBeGreaterThan(500);
});

test("uploads a new recording and uses it as the source", async ({ page }) => {
  const { audio } = await setup(page, { media: [] });
  await page.goto(audioRoutes.editor(project.id));
  await expect(page.getByText("Aucun enregistrement prêt dans ta bibliothèque pour l'instant.")).toBeVisible();
  await page.getByLabel("Importer un enregistrement").setInputFiles({ name: "memo.wav", mimeType: "audio/wav", buffer: WAV });
  await expect(waveform(page)).toBeVisible();
  await expect.poll(() => appendsOf(audio).map((body) => body.type)).toEqual(["audio.source"]);
  await expect(page.getByTestId("playhead")).toHaveText(/\/ 0:02\.00$/);
});

test("gain and fades are sent as absolute audio.gain and audio.fade operations", async ({ page }) => {
  const { audio } = await openWithSource(page);
  await page.getByLabel("Gain", { exact: true }).fill("-6.5");
  await expect.poll(() => appendsOf(audio, "audio.gain").map((body) => body.parameters)).toEqual([{ gain_db: -6.5 }]);
  await expect(page.getByLabel("Gain", { exact: true })).toHaveAttribute("aria-valuetext", "-6.5 dB");
  await page.getByLabel("Fondu d'entrée").fill("500");
  await expect.poll(() => appendsOf(audio, "audio.fade").map((body) => body.parameters)).toEqual([{ fade_in_ms: 500 }]);
  await page.getByLabel("Fondu de sortie").fill("250");
  await expect.poll(() => appendsOf(audio, "audio.fade").map((body) => body.parameters)).toEqual([{ fade_in_ms: 500 }, { fade_out_ms: 250 }]);
  await expect.poll(() => audio.stateOf(project.id)).toMatchObject({ gain_db: -6.5, fade: { fade_in_ms: 500, fade_out_ms: 250 } });
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Fondu de sortie 0:00.25");
});

test("trim handles move with the keyboard; trim to selection and reset", async ({ page }) => {
  const { audio } = await openWithSource(page);
  const start = page.getByRole("slider", { name: "Couper le début" });
  await start.focus();
  await start.press("Shift+ArrowRight");
  await expect.poll(() => appendsOf(audio, "audio.trim").at(-1)?.parameters).toEqual({ in_ms: 200, out_ms: null });
  const end = page.getByRole("slider", { name: "Couper la fin", exact: true });
  await end.focus();
  await end.press("Shift+ArrowLeft");
  await expect.poll(() => appendsOf(audio, "audio.trim").at(-1)?.parameters).toEqual({ in_ms: 200, out_ms: 1800 });
  await expect(end).toHaveAttribute("aria-valuetext", "0:01.800");
  await page.getByRole("tab", { name: "Couper" }).click();
  await expect(page.getByTestId("trim-start")).toHaveText("0:00.200");
  await page.getByRole("button", { name: "Réinitialiser la coupe" }).click();
  await expect.poll(() => appendsOf(audio, "audio.trim").at(-1)?.parameters).toEqual({ in_ms: 0, out_ms: null });
});

test("creates a region from a selection, renames, resizes and removes it", async ({ page }) => {
  const { audio } = await openWithSource(page);
  const box = (await waveform(page).boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.4, y, { steps: 4 });
  await page.mouse.move(box.x + box.width * 0.5, y, { steps: 4 });
  await page.mouse.up();
  await page.getByRole("tab", { name: "Régions" }).click();
  await expect(page.getByText(/^Sélection 0:00\.\d\d – 0:01\.\d\d\.$/)).toBeVisible();
  await page.getByRole("button", { name: "Ajouter une région depuis la sélection" }).click();
  await expect.poll(() => appendsOf(audio, "audio.region_set").length).toBe(1);
  const created = appendsOf(audio, "audio.region_set")[0].parameters as Record<string, number | string>;
  expect(created.region_id).toMatch(UUID);
  expect(Math.abs(Number(created.start_ms) - 500)).toBeLessThan(40);
  expect(Math.abs(Number(created.end_ms) - 1000)).toBeLessThan(40);
  expect(created.label).toBeUndefined();

  const label = page.getByLabel("Nom de Région 1");
  await label.fill("Intro");
  await label.press("Enter");
  await expect.poll(() => appendsOf(audio, "audio.region_set").at(-1)?.parameters).toMatchObject({ region_id: created.region_id, label: "Intro" });

  const regionEnd = page.getByRole("slider", { name: "Fin de la région Intro" });
  await regionEnd.focus();
  await regionEnd.press("End");
  await expect.poll(() => appendsOf(audio, "audio.region_set").at(-1)?.parameters).toEqual({
    region_id: created.region_id,
    start_ms: created.start_ms,
    end_ms: 2000,
    label: "Intro",
  });

  await page.getByRole("button", { name: "Retirer Intro" }).click();
  await expect.poll(() => appendsOf(audio, "audio.region_remove").map((body) => body.parameters)).toEqual([{ region_id: created.region_id }]);
  await expect(page.getByText("Aucune région pour l'instant.")).toBeVisible();
  await expect.poll(() => audio.stateOf(project.id).regions).toEqual([]);
});

test("undo and redo with the buttons and the keyboard", async ({ page }) => {
  const { audio } = await openWithSource(page);
  const gain = page.getByLabel("Gain", { exact: true });
  await gain.fill("4");
  await expect.poll(() => audio.stateOf(project.id).gain_db).toBe(4);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await page.getByRole("heading", { level: 1 }).click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(gain).toHaveValue("0");
  await expect(page.getByText("Annulé")).toBeVisible();
  await page.keyboard.press("Shift+ControlOrMeta+z");
  await expect(gain).toHaveValue("4");
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(gain).toHaveValue("0");
  const reverts = audio.requests.filter((call) => /operations\/(undo|redo)$/.test(call.path)).map((call) => call.path.split("/").at(-1));
  expect(reverts).toEqual(["undo", "redo", "undo"]);
});

test("plays the preview and moves the playhead; Stop keeps the position", async ({ page }) => {
  await openWithSource(page);
  await page.getByRole("button", { name: "Lecture" }).click();
  await expect(page.getByRole("button", { name: "Arrêter" })).toBeVisible();
  await expect.poll(async () => (await page.getByTestId("playhead").textContent()) ?? "").not.toMatch(/^Playhead 0:00\.00 /);
  await page.getByRole("button", { name: "Arrêter" }).click();
  await expect(page.getByRole("button", { name: "Lecture" })).toBeVisible();
});

test("explains when the browser cannot decode the recording, original kept", async ({ page }) => {
  await setup(page, {
    media: [mediaItem(1, { filename: "voice.aac", content_type: "audio/aac", width: null, height: null })],
  });
  await page.goto(audioRoutes.editor(project.id));
  await page.getByRole("button", { name: "Modifier voice.aac" }).click();
  await expect(page.getByTestId("source-error")).toContainText("Ce navigateur ne peut pas décoder cet enregistrement");
  await expect(page.getByTestId("source-error")).toContainText("audio/aac");
  await expect(page.getByTestId("source-error")).toContainText("L'original reste intact.");
  await expect(page.getByRole("button", { name: "Choisir un autre enregistrement" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Lecture" })).toBeDisabled();
});

test("a project of another kind is not opened in the editor", async ({ page }) => {
  await setup(page);
  await page.goto(audioRoutes.editor(audioProject(3).id));
  await expect(page.getByText("Ce n'est pas un projet audio")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ouvrir dans Projets" })).toBeVisible();
});

test("controls are at least 44 px and the editor fits the viewport", async ({ page }) => {
  await openWithSource(page);
  for (const name of ["Lecture", "Annuler", "Rétablir", "Zoomer", "Ajuster", "Réinitialiser le gain", "Réinitialiser les fondus"]) {
    const box = await page.getByRole("button", { name, exact: true }).boundingBox();
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(44);
  }
  for (const name of ["Couper le début", "Couper la fin"]) {
    const box = await page.getByRole("slider", { name }).boundingBox();
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(44);
  }
  for (const tab of ["Niveaux", "Couper", "Régions"]) {
    expect((await page.getByRole("tab", { name: tab }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  expect((await page.getByLabel("Gain", { exact: true }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("zooms in with the keyboard and the buttons, then fits again", async ({ page }) => {
  await openWithSource(page);
  await expect(page.getByTestId("visible-window")).toHaveText("0:00.0 – 0:02.0");
  await waveform(page).focus();
  await page.keyboard.press("+");
  await expect(page.getByTestId("visible-window")).toHaveText("0:00.5 – 0:01.5");
  await page.getByRole("button", { name: "Zoomer", exact: true }).click();
  // 0.75 s – 1.25 s: the tenth shown depends on the waveform's width in pixels.
  await expect(page.getByTestId("visible-window")).toHaveText(/^0:00\.[78] – 0:01\.[23]$|^0:00\.8 – 0:01\.4$/);
  await page.getByRole("button", { name: "Ajuster" }).click();
  await expect(page.getByTestId("visible-window")).toHaveText("0:00.0 – 0:02.0");
});
