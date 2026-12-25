import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { photoProject } from "./support/mock-photo-api";
import { mockVideoApi, videoProject } from "./support/mock-video-api";
import { videoRoutes } from "../src/modules/video-studio/routes";

/**
 * Video Studio in a real browser (desktop and mobile), with the projects and
 * media APIs mocked at the browser level (support/mock-video-api.ts,
 * support/mock-media-api.ts) and two real WebM files (e2e/fixtures, made with
 * ffmpeg: 2 s red, 3 s blue, VP8, which Chromium decodes): project choice,
 * clips from the library (lengths read from the video metadata, the media
 * records carry duration_ms null like the real server), timeline edits sent as
 * video.* operations with absolute values and client_operation_id, keyboard,
 * drag and trim, split at the playhead, volume, undo/redo, playback of the cut,
 * an undecodable clip, conflicts.
 *
 * The app's Content-Security-Policy (src/config/security-headers.ts) allows
 * media from the API origin (media-src), so these tests run with the real
 * policy: reading a clip's length proves <video> loaded the signed file URL.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const RED = readFileSync(path.join(__dirname, "fixtures", "clip-red-2s.webm"));
const BLUE = readFileSync(path.join(__dirname, "fixtures", "clip-blue-3s.webm"));
const project = videoProject(1, { name: "Lisbon trip" });

const media = [
  mediaItem(1, { filename: "red.webm", content_type: "video/webm", width: 160, height: 90 }),
  mediaItem(2, { filename: "blue.webm", content_type: "video/webm", width: 160, height: 90 }),
  mediaItem(3, { filename: "broken.mp4", content_type: "video/mp4" }),
  mediaItem(4, { filename: "tram.png" }),
];

async function setup(page: Page, options: Parameters<typeof mockVideoApi>[1] = {}) {
  const video = await mockVideoApi(page, {
    projects: [project, videoProject(2, { name: "Mixed reel", kind: "mixed" }), photoProject(3, { name: "Stills" })],
    videoMedia: (id) => id !== media[3].id,
    ...options,
  });
  const library = await mockMediaApi(page, {
    fallbackOthers: true,
    items: media,
    fileBody: (item) => (item.filename === "red.webm" ? RED : item.filename === "blue.webm" ? BLUE : Buffer.from("not a video at all")),
  });
  return { video, library };
}

const clips = (page: Page) => page.getByTestId("timeline-clip");
const saved = (page: Page) => expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");

/** Opens the editor of `project` and adds red.webm (its length is read from the metadata). */
async function openWithClip(page: Page, options: Parameters<typeof setup>[1] = {}) {
  const apis = await setup(page, options);
  await page.goto(videoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Ajouter red.webm" }).click();
  await expect(clips(page)).toHaveCount(1);
  await expect(page.getByTestId("clip-length")).toContainText("0:02.0");
  await saved(page);
  return apis;
}

test.describe("with media playback allowed", () => {

  test("adds a ready video of the library as video.clip_add with a client UUID and reads its length", async ({ page }) => {
    const { video, library } = await openWithClip(page);
    const [add] = video.appends(project.id);
    expect(add).toMatchObject({ type: "video.clip_add", base_sequence: 0, parameters: { media_id: media[0].id, track: 0, start_ms: 0, in_ms: 0 } });
    expect(String((add.parameters as Record<string, unknown>).clip_id)).toMatch(UUID);
    expect(String(add.client_operation_id)).toMatch(UUID);
    expect(add.parameters).not.toHaveProperty("out_ms");
    // Only ready media were listed; the photo was filtered out.
    expect(library.callsTo("GET", /^\/api\/v1\/media$/)[0].search).toContain("status=ready");
    await page.getByRole("button", { name: "Ajouter un clip" }).click();
    await expect(page.getByRole("button", { name: "Add tram.png" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Ajouter blue.webm" })).toBeVisible();
    // The second clip goes right after the first one (its end is known from the metadata).
    await page.getByRole("button", { name: "Ajouter blue.webm" }).click();
    await expect(clips(page)).toHaveCount(2);
    await saved(page);
    expect(video.appends(project.id)[1]).toMatchObject({ type: "video.clip_add", base_sequence: 1, parameters: { start_ms: 2000, track: 0 } });
    await expect(page.getByTestId("timecode")).toContainText("/ 0:05.0");
    await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Clip ajouté à 0:02.0 sur la piste 1");
  });

  test("moves the selected clip with the keyboard (merged into one absolute move) and across tracks", async ({ page }) => {
    const { video } = await openWithClip(page);
    const clip = clips(page).first();
    await clip.focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Shift+ArrowRight");
    await page.keyboard.press("ArrowDown");
    await saved(page);
    await expect.poll(() => video.stateOf(project.id).clips[0]).toMatchObject({ start_ms: 1200, track: 1 });
    const moves = video.appends(project.id).filter((body) => body.type === "video.clip_move");
    expect(moves.length).toBeLessThanOrEqual(2);
    for (const move of moves) expect(move.parameters).not.toHaveProperty("delta");
    await expect(page.getByTestId("clip-start")).toHaveText("0:01.2");
    await expect(page.getByTestId("clip-track")).toHaveText("V2");
    await expect(clips(page).first()).toBeFocused();
  });

  test("drags a clip with the mouse (snapping to the playhead) and trims its end with the handle", async ({ page, isMobile }) => {
    test.skip(isMobile, "mouse drag");
    const { video } = await openWithClip(page);
    // Playhead at 3 s (ruler: 40 px per second at the default zoom).
    await page.getByTestId("timeline-ruler").click({ position: { x: 120, y: 10 } });
    await expect(page.getByTestId("timecode")).toContainText("0:03.0");
    const box = (await clips(page).first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 6 });
    await page.mouse.move(box.x + box.width / 2 + 117, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await saved(page);
    // 117 px = 2.925 s, snapped to the playhead (3 s).
    await expect.poll(() => video.stateOf(project.id).clips[0].start_ms).toBe(3000);

    const handle = page.getByTestId("trim-end");
    const grip = (await handle.boundingBox())!;
    await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
    await page.mouse.down();
    await page.mouse.move(grip.x + grip.width / 2 - 20, grip.y + grip.height / 2, { steps: 5 });
    await page.mouse.up();
    await saved(page);
    const trim = video.appends(project.id).find((body) => body.type === "video.clip_trim");
    expect(trim?.parameters).toMatchObject({ in_ms: 0, out_ms: 1500 });
    await expect(page.getByTestId("clip-length")).toContainText("0:01.5");
  });

  test("trims with the keyboard on a handle and to the playhead", async ({ page }) => {
    const { video } = await openWithClip(page);
    await page.getByTestId("trim-start").focus();
    await page.keyboard.press("Shift+ArrowRight");
    await saved(page);
    await expect.poll(() => video.stateOf(project.id).clips[0]).toMatchObject({ in_ms: 1000, start_ms: 1000 });
    await expect(page.getByTestId("trim-start")).toBeFocused();
    await page.getByTestId("timeline-ruler").focus();
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+ArrowRight");
    for (let i = 0; i < 5; i += 1) await page.keyboard.press("ArrowRight");
    await expect(page.getByTestId("timecode")).toContainText("0:01.5");
    await page.getByRole("button", { name: "Couper la fin", exact: true }).click();
    await saved(page);
    await expect.poll(() => video.stateOf(project.id).clips[0]).toMatchObject({ in_ms: 1000, out_ms: 1500 });
  });

  test("splits at the playhead with S, removes with Delete, undoes and redoes with the keyboard", async ({ page }) => {
    const { video } = await openWithClip(page);
    await page.getByTestId("timeline-ruler").click({ position: { x: 40, y: 10 } });
    await clips(page).first().click();
    await page.keyboard.press("s");
    await expect(clips(page)).toHaveCount(2);
    await saved(page);
    const split = video.appends(project.id).find((body) => body.type === "video.clip_split")!;
    expect(split.parameters).toMatchObject({ at_ms: 1000 });
    expect(String((split.parameters as Record<string, unknown>).new_clip_id)).toMatch(UUID);
    expect(video.stateOf(project.id).clips.map((clip) => [clip.start_ms, clip.in_ms, clip.out_ms])).toEqual([
      [0, 0, 1000],
      [1000, 1000, null],
    ]);

    // The part after the cut is selected: remove it.
    await page.keyboard.press("Delete");
    await expect(clips(page)).toHaveCount(1);
    await saved(page);
    expect(video.stateOf(project.id).clips).toHaveLength(1);

    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByText("Annulé", { exact: true })).toBeVisible();
    await expect(clips(page)).toHaveCount(2);
    expect(video.requests.find((call) => call.path.endsWith("/operations/undo"))?.body).toMatchObject({ base_sequence: 3 });
    await expect(page.getByRole("button", { name: "Rétablir" })).toBeEnabled();
    await page.keyboard.press("Shift+ControlOrMeta+z");
    await expect(page.getByText("Rétabli", { exact: true })).toBeVisible();
    await expect(clips(page)).toHaveCount(1);
  });

  test("changes the volume and mutes a clip", async ({ page }) => {
    const { video } = await openWithClip(page);
    await page.getByLabel("Volume").fill("-6");
    await expect(page.getByTestId("clip-gain")).toHaveText("-6.0 dB");
    await page.getByRole("button", { name: "Couper le son", exact: true }).click();
    await expect(page.getByRole("button", { name: "Son coupé", exact: true })).toHaveAttribute("aria-pressed", "true");
    await saved(page);
    await expect.poll(() => video.stateOf(project.id).clips[0]).toMatchObject({ gain_db: -6, muted: true });
    const volumes = video.appends(project.id).filter((body) => body.type === "video.clip_volume");
    expect(volumes.length).toBeGreaterThanOrEqual(1);
    // The preview plays the clip's media element muted.
    await expect.poll(() => page.getByTestId("preview-media").locator("video").first().evaluate((video: HTMLVideoElement) => video.muted)).toBe(true);
  });

  test("plays the timeline: the preview loads the clip through its signed URL and the playhead runs to the end", async ({ page }) => {
    await openWithClip(page);
    await page.getByRole("button", { name: "Ajouter un clip" }).click();
    await page.getByRole("button", { name: "Ajouter blue.webm" }).click();
    await expect(clips(page)).toHaveCount(2);
    await saved(page);
    // Paused at 0: the preview shows the first clip, loaded through its signed URL.
    const sources = () => page.getByTestId("preview-media").locator("video").evaluateAll((videos: HTMLVideoElement[]) => videos.map((video) => video.currentSrc).join(" "));
    await expect.poll(sources).toContain(`/api/v1/media/${media[0].id}/file`);
    await page.getByRole("button", { name: "Lecture", exact: true }).click();
    await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
    // Into the second clip: the source switches to blue.webm.
    await expect.poll(sources, { timeout: 10_000 }).toContain(`/api/v1/media/${media[1].id}/file`);
    await expect(page.getByRole("button", { name: "Lecture", exact: true })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("timecode")).toContainText("0:05.0 / 0:05.0");
    await expect(page.getByTestId("preview-gap")).toBeVisible();
  });

  test("a clip the browser cannot decode shows a clear message; the original is kept", async ({ page }) => {
    await setup(page);
    await page.goto(videoRoutes.editor(project.id));
    await page.getByRole("button", { name: "Ajouter broken.mp4" }).click();
    await expect(clips(page)).toHaveCount(1);
    await expect(page.getByTestId("clip-problem")).toContainText("Ce navigateur ne peut pas lire ce clip");
    await expect(page.getByTestId("clip-problem")).toContainText("fichier d'origine reste intact");
    await expect(page.getByTestId("clip-length")).toContainText("Inconnue");
    await expect(clips(page).first()).toHaveAccessibleName(/durée inconnue, illisible dans ce navigateur/);
  });

  test("rebases an edit after a sequence_conflict from another device", async ({ page }) => {
    const holder: { video?: Awaited<ReturnType<typeof mockVideoApi>> } = {};
    const apis = await openWithClip(page, {
      hooks: {
        append: (body, index) => {
          if (index === 1) holder.video?.external(project.id, "video.clip_volume", { clip_id: (body.parameters as Record<string, unknown>).clip_id, muted: true });
          return undefined;
        },
      },
    });
    holder.video = apis.video;
    const { video } = apis;
    await clips(page).first().focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByText("Cette timeline a changé dans un autre onglet ou sur un autre appareil")).toBeVisible();
    await expect(page.getByText("ta modification a été appliquée par-dessus")).toBeVisible();
    await saved(page);
    expect(video.stateOf(project.id).clips[0]).toMatchObject({ track: 1, muted: true });
  });
});

test("sends a signed-out visitor to sign-in with a return path", async ({ page }) => {
  await mockMediaApi(page, { signedIn: false });
  await page.goto(videoRoutes.list);
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Fvideo-studio$/);
});

test("lists video and mixed projects only and creates a video project", async ({ page }) => {
  const { video } = await setup(page);
  await page.goto(videoRoutes.list);
  await expect(page.getByRole("heading", { level: 1, name: "Studio vidéo" })).toBeVisible();
  const list = page.getByRole("list", { name: "Projets vidéo" });
  await expect(list.getByRole("link", { name: /Lisbon trip/ })).toBeVisible();
  await expect(list.getByRole("link", { name: /Mixed reel/ })).toContainText("Mixte");
  await expect(list.getByText("Stills")).toHaveCount(0);
  await page.getByLabel("Nom").fill("Porto");
  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page).toHaveURL(/\/video-studio\/0b5c3a52-/);
  await expect(page.getByRole("heading", { level: 1, name: "Porto" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Ajouter un clip" })).toBeVisible();
  expect(video.requests.find((call) => call.method === "POST" && call.path === "/api/v1/projects")?.body).toEqual({ name: "Porto", kind: "video" });
});

test("explains that a photo project is not edited here", async ({ page }) => {
  await setup(page);
  await page.goto(videoRoutes.editor(photoProject(3).id));
  await expect(page.getByText("Ce n'est pas un projet vidéo")).toBeVisible();
});

test("the app's security policy lets the preview load clips from the API", async ({ page }) => {
  const { video } = await setup(page);
  await page.goto(videoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Ajouter red.webm" }).click();
  await expect(page.getByTestId("clip-length")).toContainText("0:02.0");
  await expect(page.getByText("La lecture vidéo est bloquée par les réglages de sécurité de l'app")).toHaveCount(0);
  await saved(page);
  expect(video.stateOf(project.id).clips).toHaveLength(1);
});

test("touch targets of the editor are at least 44 px", async ({ page }) => {
  await setup(page);
  await page.goto(videoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Ajouter red.webm" }).click();
  await clips(page).first().click();
  for (const locator of [
    page.getByRole("button", { name: "Lecture", exact: true }),
    page.getByRole("button", { name: "Zoomer", exact: true }),
    page.getByRole("button", { name: "Couper", exact: true }),
    page.getByTestId("trim-start"),
    page.getByRole("button", { name: "Descendre d'une piste" }),
    clips(page).first(),
  ]) {
    const box = (await locator.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.width).toBeGreaterThanOrEqual(44);
  }
});
