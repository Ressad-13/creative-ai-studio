import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { audioProject, mockAudioApi } from "./support/mock-audio-api";
import { toneWav } from "./support/wav";
import { audioRoutes } from "../src/modules/audio-studio/routes";

/**
 * Audio Studio multitrack mix in a real browser, with the projects and media
 * APIs mocked at the browser level. The recording is a real WAV decoded by the
 * browser (Web Audio): tracks, clips, mute/solo, split/join, effects, the
 * master, playback, analysis and the WAV export are all computed client-side.
 */
const WAV = toneWav({ seconds: 2, toneSeconds: 1 });
const project = audioProject(1, { name: "Interview" });

async function openMix(page: Page) {
  const audio = await mockAudioApi(page, { projects: [project] });
  const media = await mockMediaApi(page, {
    fallbackOthers: true,
    items: [mediaItem(1, { filename: "voice.wav", content_type: "audio/wav", width: null, height: null })],
    fileBody: () => WAV,
  });
  await page.goto(audioRoutes.editor(project.id));
  await page.getByRole("button", { name: "Modifier voice.wav" }).click();
  await expect(page.getByTestId("playhead")).toHaveText(/\/ 0:02\.00$/);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await page.getByRole("radio", { name: "Multipiste" }).click();
  await expect(page.getByTestId("mix-editor")).toBeVisible();
  return { audio, media };
}

const types = (audio: Awaited<ReturnType<typeof mockAudioApi>>) => audio.appends(project.id).map((body) => String(body.type));

test("builds a multitrack mix: track, clip, mute, split, join, effects, master and undo", async ({ page }) => {
  const { audio } = await openMix(page);
  await page.getByRole("button", { name: "Ajouter l'enregistrement monté" }).click();
  const clip = page.getByRole("button", { name: /^Clip voice\.wav sur Piste 1/ });
  await expect(clip).toBeVisible();
  await expect(page.getByTestId("mix-playhead")).toHaveText(/0:00\.00 \/ 0:02\.00$/);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  expect(types(audio)).toEqual(expect.arrayContaining(["audio.track_set", "audio.clip_set"]));
  expect(audio.stateOf(project.id).clips).toHaveLength(1);

  // Keyboard move: one step right is 100 ms.
  await clip.focus();
  await clip.press("ArrowRight");
  await expect(page.getByTestId("clip-start")).toHaveText("0:00.10");

  // Split at the playhead, then join back.
  await page.getByRole("slider", { name: "Position dans le mix" }).fill("1000");
  await page.getByRole("button", { name: "Couper à la tête de lecture" }).click();
  await expect(page.getByRole("button", { name: /^Clip voice\.wav/ })).toHaveCount(2);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(() => audio.stateOf(project.id).clips?.length).toBe(2);
  await page.getByRole("button", { name: /^Clip voice\.wav sur Piste 1, de 0:00\.10/ }).click();
  await page.getByRole("button", { name: "Joindre au suivant" }).click();
  await expect(page.getByRole("button", { name: /^Clip voice\.wav/ })).toHaveCount(1);
  await expect(page.getByTestId("clip-length")).toHaveText("0:02.00");

  // Track: mute, effects preset.
  await page.getByRole("button", { name: "Couper Piste 1" }).click();
  await expect(page.getByRole("button", { name: "Couper Piste 1" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Piste 1", exact: false }).first().click();
  await page.getByRole("button", { name: "Préréglage voix" }).click();
  await expect(page.getByTestId("eq-band")).toHaveCount(2);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(() => (audio.stateOf(project.id).tracks?.[0] as { effects: { eq: unknown[] } }).effects.eq.length).toBe(2);
  await page.getByRole("button", { name: "Couper Piste 1" }).click();

  // Playback of the mix (Web Audio) starts and stops.
  await page.getByRole("button", { name: "Lire le mix" }).click();
  await expect(page.getByRole("button", { name: "Arrêter le mix" })).toBeVisible();
  await page.getByRole("button", { name: "Arrêter le mix" }).click();

  // Loudness normalization: rendered offline, measured, set on the master with the limiter.
  await page.getByRole("button", { name: "Mesurer et normaliser" }).click();
  await expect(page.getByTestId("loudness-result")).toContainText(/LUFS/);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(() => audio.stateOf(project.id).master?.limiter).toEqual({ ceiling_db: -1, release_ms: 100 });
  expect(audio.stateOf(project.id).master?.gain_db).not.toBe(0);

  // Undo goes through the same journal.
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("Annulé", { exact: true })).toBeVisible();
  await expect(page.getByRole("switch", { name: /^Limiteur/ })).toHaveAttribute("aria-checked", "false");
});

test("estimates tempo and key, cleans the voice with a noise profile and saves a new recording", async ({ page }) => {
  const { audio } = await openMix(page);
  await page.getByRole("radio", { name: "Enregistrement" }).click();
  await page.getByRole("tab", { name: "Nettoyer" }).click();
  await page.getByRole("button", { name: "Estimer le tempo et la tonalité" }).click();
  await expect(page.getByTestId("estimated-key")).not.toBeEmpty();
  await expect(page.getByTestId("analysis-result")).toContainText("Tempo estimé");

  const clean = page.getByRole("button", { name: "Nettoyer et enregistrer comme nouvel enregistrement" });
  await expect(clean).toBeDisabled();
  const surface = page.getByRole("group", { name: /^Forme d'onde/ });
  await surface.scrollIntoViewIfNeeded();
  const box = (await surface.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.6, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.9, y, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("noise-profile")).toContainText(/0:01\.\d\d – 0:01\.\d\d/);
  await clean.click();
  await expect(page.getByText("Enregistrement nettoyé sauvegardé")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => audio.appends(project.id).filter((body) => body.type === "audio.source").length).toBe(2);
  await expect(page.getByTestId("playhead")).toHaveText(/\/ 0:02\.00$/);
});

test("records a microphone take as a clip and exports the mix as a real WAV file", async ({ page }) => {
  // A generated tone stands in for the microphone: getUserMedia answers with a Web Audio stream.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      oscillator.frequency.value = 330;
      const destination = context.createMediaStreamDestination();
      oscillator.connect(destination);
      oscillator.start();
      return destination.stream;
    };
  });
  const { audio } = await openMix(page);
  await page.getByRole("button", { name: "Ajouter l'enregistrement monté" }).click();
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");

  // Some engines (Playwright's WebKit on Linux) have no MediaRecorder: the page must say so, and the mix still exports.
  const canRecord = await page.evaluate(() => typeof window.MediaRecorder === "function");
  if (!canRecord) {
    await expect(page.getByText("L'enregistrement au micro n'est pas disponible dans ce navigateur.")).toBeVisible();
  } else {
    await page.getByRole("button", { name: "Enregistrer au micro" }).click();
    await expect(page.getByTestId("take-elapsed")).toHaveText(/0:01\.\d/, { timeout: 5000 });
    await page.getByRole("button", { name: "Arrêter l'enregistrement" }).click();
    await expect(page.getByRole("button", { name: /^Clip take-.*\.wav sur Piste 1/ })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
    await expect.poll(() => audio.stateOf(project.id).clips?.length).toBe(2);
    const take = (audio.stateOf(project.id).clips as { start_ms: number; in_ms: number; out_ms: number }[])[1];
    expect(take.start_ms).toBe(2000);
    expect(take.out_ms - take.in_ms).toBeGreaterThan(800);
  }

  await page.getByLabel("Profondeur").selectOption("24");
  const exportButton = page.getByRole("button", { name: "Exporter en WAV" });
  // On a phone the Next.js dev badge (dev server only) covers the last button of the page.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const downloading = page.waitForEvent("download");
  await exportButton.click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("Interview-mix.wav");
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    download.createReadStream().then((stream) => {
      const parts: Buffer[] = [];
      stream.on("data", (part: Buffer) => parts.push(part));
      stream.on("end", () => resolve(Buffer.concat(parts)));
      stream.on("error", reject);
    }, reject);
  });
  expect(bytes.toString("ascii", 0, 4)).toBe("RIFF");
  expect(bytes.toString("ascii", 8, 12)).toBe("WAVE");
  expect(bytes.readUInt16LE(22)).toBe(2);
  expect(bytes.readUInt32LE(24)).toBe(48_000);
  expect(bytes.readUInt16LE(34)).toBe(24);
  const seconds = bytes.readUInt32LE(40) / (48_000 * 2 * 3);
  expect(seconds).toBeGreaterThan(canRecord ? 2.8 : 1.8);
  await expect(page.getByTestId("export-result")).toContainText("Enregistré dans ta bibliothèque.", { timeout: 15_000 });
});
