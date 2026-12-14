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
  await page.getByRole("button", { name: "Edit voice.wav" }).click();
  await expect(page.getByTestId("playhead")).toHaveText(/\/ 0:02\.00$/);
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
  await page.getByRole("radio", { name: "Multitrack" }).click();
  await expect(page.getByTestId("mix-editor")).toBeVisible();
  return { audio, media };
}

const types = (audio: Awaited<ReturnType<typeof mockAudioApi>>) => audio.appends(project.id).map((body) => String(body.type));

test("builds a multitrack mix: track, clip, mute, split, join, effects, master and undo", async ({ page }) => {
  const { audio } = await openMix(page);
  await page.getByRole("button", { name: "Add the edited recording" }).click();
  const clip = page.getByRole("button", { name: /^Clip voice\.wav on Track 1/ });
  await expect(clip).toBeVisible();
  await expect(page.getByTestId("mix-playhead")).toHaveText(/0:00\.00 \/ 0:02\.00$/);
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
  expect(types(audio)).toEqual(expect.arrayContaining(["audio.track_set", "audio.clip_set"]));
  expect(audio.stateOf(project.id).clips).toHaveLength(1);

  // Keyboard move: one step right is 100 ms.
  await clip.focus();
  await clip.press("ArrowRight");
  await expect(page.getByTestId("clip-start")).toHaveText("0:00.10");

  // Split at the playhead, then join back.
  await page.getByRole("slider", { name: "Mix position" }).fill("1000");
  await page.getByRole("button", { name: "Split at playhead" }).click();
  await expect(page.getByRole("button", { name: /^Clip voice\.wav/ })).toHaveCount(2);
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
  await expect.poll(() => audio.stateOf(project.id).clips?.length).toBe(2);
  await page.getByRole("button", { name: /^Clip voice\.wav on Track 1, 0:00\.10/ }).click();
  await page.getByRole("button", { name: "Join with next" }).click();
  await expect(page.getByRole("button", { name: /^Clip voice\.wav/ })).toHaveCount(1);
  await expect(page.getByTestId("clip-length")).toHaveText("0:02.00");

  // Track: mute, effects preset.
  await page.getByRole("button", { name: "Mute Track 1" }).click();
  await expect(page.getByRole("button", { name: "Mute Track 1" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Track 1", exact: false }).first().click();
  await page.getByRole("button", { name: "Voice preset" }).click();
  await expect(page.getByTestId("eq-band")).toHaveCount(2);
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
  await expect.poll(() => (audio.stateOf(project.id).tracks?.[0] as { effects: { eq: unknown[] } }).effects.eq.length).toBe(2);
  await page.getByRole("button", { name: "Mute Track 1" }).click();

  // Playback of the mix (Web Audio) starts and stops.
  await page.getByRole("button", { name: "Play mix" }).click();
  await expect(page.getByRole("button", { name: "Stop mix" })).toBeVisible();
  await page.getByRole("button", { name: "Stop mix" }).click();

  // Loudness normalization: rendered offline, measured, set on the master with the limiter.
  await page.getByRole("button", { name: "Measure and normalize" }).click();
  await expect(page.getByTestId("loudness-result")).toContainText(/LUFS/);
  await expect(page.getByTestId("save-status")).toHaveText("All changes saved");
  await expect.poll(() => audio.stateOf(project.id).master?.limiter).toEqual({ ceiling_db: -1, release_ms: 100 });
  expect(audio.stateOf(project.id).master?.gain_db).not.toBe(0);

  // Undo goes through the same journal.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Undone", { exact: true })).toBeVisible();
  await expect(page.getByRole("switch", { name: /^Limiter/ })).toHaveAttribute("aria-checked", "false");
});

test("estimates tempo and key, cleans the voice with a noise profile and saves a new recording", async ({ page }) => {
  const { audio } = await openMix(page);
  await page.getByRole("radio", { name: "Recording" }).click();
  await page.getByRole("tab", { name: "Clean" }).click();
  await page.getByRole("button", { name: "Estimate tempo and key" }).click();
  await expect(page.getByTestId("estimated-key")).not.toBeEmpty();
  await expect(page.getByTestId("analysis-result")).toContainText("Estimated tempo");

  const clean = page.getByRole("button", { name: "Clean up and save as a new recording" });
  await expect(clean).toBeDisabled();
  const surface = page.getByRole("group", { name: /^Waveform/ });
  const box = (await surface.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.6, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.9, y, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId("noise-profile")).toContainText(/0:01\.\d\d – 0:01\.\d\d/);
  await clean.click();
  await expect(page.getByText("Cleaned recording saved")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => audio.appends(project.id).filter((body) => body.type === "audio.source").length).toBe(2);
  await expect(page.getByTestId("playhead")).toHaveText(/\/ 0:02\.00$/);
});
