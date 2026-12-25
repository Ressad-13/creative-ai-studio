import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { mockPhotoApi, photoProject } from "./support/mock-photo-api";
import { gradientPng } from "./support/png";
import { photoRoutes } from "../src/modules/photo-studio/routes";

/**
 * Photo Studio in a real browser (desktop and mobile), with the projects and
 * media APIs mocked at the browser level (support/mock-photo-api.ts,
 * support/mock-media-api.ts): project choice and creation, photo source from
 * the library or an upload, decoding of the original, viewer (zoom, 100 %,
 * fit, before/after), tools (adjust, crop, rotate, flip), commits with
 * client_operation_id, undo/redo with keyboard shortcuts, conflicts.
 * e2e/photo-studio-live.spec.ts runs the main flow against the real backend.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const IMAGE = gradientPng(320, 240);
const project = photoProject(1, { name: "Lisbon" });

async function setup(page: Page, options: Parameters<typeof mockPhotoApi>[1] & { media?: ReturnType<typeof mediaItem>[] } = {}) {
  const photo = await mockPhotoApi(page, { projects: [project, photoProject(2, { name: "Clip", kind: "video" })], ...options });
  const media = await mockMediaApi(page, {
    fallbackOthers: true,
    items: options.media ?? [mediaItem(1, { filename: "tram.png", width: 320, height: 240 }), mediaItem(2, { filename: "clip.mp4", content_type: "video/mp4" })],
    fileBody: (item) => (item.content_type === "image/heic" ? Buffer.from("not really an image") : IMAGE),
  });
  return { photo, media };
}

const viewerCanvas = (page: Page) => page.getByTestId("photo-viewer").locator("canvas");

/** Size and mean RGB of the preview canvas. */
async function canvasStats(page: Page) {
  return viewerCanvas(page).evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d")!;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    for (let i = 0; i < data.length; i += 4) sum += data[i] + data[i + 1] + data[i + 2];
    return { width: canvas.width, height: canvas.height, mean: sum / (3 * (data.length / 4)) };
  });
}

async function openWithSource(page: Page, options: Parameters<typeof setup>[1] = {}) {
  const apis = await setup(page, options);
  await page.goto(photoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Retoucher tram.png" }).click();
  await expect(viewerCanvas(page)).toBeVisible();
  await expect.poll(async () => (await canvasStats(page)).width).toBe(320);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  return apis;
}

test("sends a signed-out visitor to sign-in with a return path", async ({ page }) => {
  await mockMediaApi(page, { signedIn: false });
  await page.goto(photoRoutes.list);
  await expect(page).toHaveURL(/\/account\/sign-in\?next=%2Fphoto-studio$/);
});

test("lists photo projects only and creates one, then opens the editor", async ({ page }) => {
  const { photo } = await setup(page);
  await page.goto(photoRoutes.list);
  await expect(page.getByRole("heading", { level: 1, name: "Studio photo" })).toBeVisible();
  const list = page.getByRole("list", { name: "Projets photo" });
  await expect(list.getByRole("link", { name: /Lisbon/ })).toBeVisible();
  await expect(list.getByText("Clip")).toHaveCount(0);

  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page.getByLabel("Nom")).toHaveAccessibleDescription(/Saisis un nom de projet/);
  await page.getByLabel("Nom").fill("Porto at night");
  await page.getByRole("button", { name: "Créer et ouvrir" }).click();
  await expect(page).toHaveURL(/\/photo-studio\/0b5c3a52-/);
  await expect(page.getByRole("heading", { level: 1, name: "Porto at night" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Choisis une photo à retoucher" })).toBeVisible();
  const create = photo.requests.find((call) => call.method === "POST" && call.path === "/api/v1/projects");
  expect(create?.body).toEqual({ name: "Porto at night", kind: "photo" });
});

test("chooses a ready image from the library as photo.source and shows the decoded original", async ({ page }) => {
  const { photo, media } = await openWithSource(page);
  const [source] = photo.appends(project.id);
  expect(source).toMatchObject({ type: "photo.source", parameters: { media_id: mediaItem(1).id }, base_sequence: 0 });
  expect(String(source.client_operation_id)).toMatch(UUID);
  // Only ready images were offered (the video was filtered out).
  expect(media.callsTo("GET", /^\/api\/v1\/media$/)[0].search).toContain("status=ready");
  await expect(page.getByRole("img", { name: "Photo retouchée" })).toBeVisible();
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Photo choisie");
});

test("adjusts exposure locally, commits on release with a client_operation_id, and renders brighter", async ({ page }) => {
  const { photo } = await openWithSource(page);
  const before = await canvasStats(page);
  await page.getByLabel("Exposition").fill("1.5");
  await expect(page.getByText("+1.50 EV")).toBeVisible();
  await expect.poll(() => photo.appends(project.id).length).toBe(2);
  const adjust = photo.appends(project.id)[1];
  expect(adjust).toMatchObject({ type: "photo.adjust", parameters: { exposure: 1.5 }, base_sequence: 1 });
  expect(String(adjust.client_operation_id)).toMatch(UUID);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await expect.poll(async () => (await canvasStats(page)).mean).toBeGreaterThan(before.mean + 10);
  expect(photo.stateOf(project.id).adjust.exposure).toBe(1.5);
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Exposition +1.50 EV");
});

test("undo and redo with the keyboard call the API and reload the state", async ({ page }) => {
  const { photo } = await openWithSource(page);
  await page.getByLabel("Saturation").fill("-100");
  await expect.poll(() => photo.appends(project.id).length).toBe(2);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");

  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("Annulé", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Saturation")).toHaveValue("0");
  const undo = photo.requests.find((call) => call.path.endsWith("/operations/undo"));
  expect(undo?.body).toMatchObject({ base_sequence: 2 });
  expect(String(undo?.body?.client_operation_id)).toMatch(UUID);

  await expect(page.getByRole("button", { name: "Rétablir" })).toBeEnabled();
  await page.keyboard.press("Shift+ControlOrMeta+z");
  await expect(page.getByText("Rétabli", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Saturation")).toHaveValue("-100");
  // Nothing left to redo: the API answers nothing_to_redo and the button is disabled until the head moves.
  await page.getByRole("button", { name: "Rétablir" }).click();
  await expect(page.getByText("Il n'y a rien à rétablir.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Rétablir" })).toBeDisabled();
});

test("nothing_to_undo disables Undo; a conflict on append reloads and rebases the edit", async ({ page }) => {
  let conflicts = 0;
  const { photo } = await openWithSource(page, {
    hooks: {
      undo: () => ({ status: 409, body: { error: { code: "nothing_to_undo", message: "x" } } }),
      append: (body) => {
        if (body.type === "photo.adjust" && conflicts === 0) {
          conflicts += 1;
          return { status: 409, body: { error: { code: "sequence_conflict", message: "x" } } };
        }
        return undefined;
      },
    },
  });
  await page.getByLabel("Contraste").fill("30");
  await expect(page.getByText("Cette photo a changé dans un autre onglet ou sur un autre appareil")).toBeVisible();
  await expect(page.getByText("ta retouche a été appliquée par-dessus")).toBeVisible();
  await expect.poll(() => photo.stateOf(project.id).adjust.contrast).toBe(30);
  const adjusts = photo.appends(project.id).filter((body) => body.type === "photo.adjust");
  expect(adjusts).toHaveLength(2);
  expect(adjusts[0].client_operation_id).not.toBe(adjusts[1].client_operation_id);

  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(page.getByText("Il n'y a rien à annuler.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Annuler" })).toBeDisabled();
});

test("rotates, flips and crops to an aspect ratio; the preview follows", async ({ page }) => {
  const { photo } = await openWithSource(page);
  await page.getByRole("tab", { name: "Rotation" }).click();
  await page.getByRole("button", { name: "Pivoter à droite" }).click();
  await expect.poll(async () => [(await canvasStats(page)).width, (await canvasStats(page)).height]).toEqual([240, 320]);
  await page.getByRole("button", { name: "Miroir horizontal" }).click();
  await expect(page.getByRole("button", { name: "Miroir horizontal" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => photo.stateOf(project.id).flip.horizontal).toBe(true);
  expect(photo.stateOf(project.id).rotation.quarter_turns).toBe(1);
  // Both clicks fell within the debounce: one operation per type.
  expect(photo.appends(project.id).map((body) => body.type)).toEqual(["photo.source", "photo.rotate", "photo.flip"]);

  await page.getByRole("tab", { name: "Recadrer" }).click();
  await expect(page.getByRole("img", { name: "Photo entière, pour le recadrage" })).toBeVisible();
  await page.getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(() => photo.stateOf(project.id).crop.aspect_ratio).toBe("1:1");
  const crop = photo.stateOf(project.id).crop;
  expect(crop.width * 320).toBeCloseTo(crop.height * 240, 3);
  await expect(page.getByTestId("crop-frame")).toBeVisible();
  await page.getByRole("tab", { name: "Réglages" }).click();
  await expect.poll(async () => {
    const stats = await canvasStats(page);
    return stats.width === stats.height;
  }).toBe(true);
});

test("the crop frame moves with the keyboard and is committed on key release", async ({ page }) => {
  const { photo } = await openWithSource(page);
  await page.getByRole("tab", { name: "Recadrer" }).click();
  await page.getByRole("button", { name: "4:3", exact: true }).click();
  await expect.poll(() => photo.stateOf(project.id).crop.aspect_ratio).toBe("4:3");
  await page.getByRole("button", { name: "Swap orientation (3:4)" }).click();
  await expect.poll(() => photo.stateOf(project.id).crop.aspect_ratio).toBe("3:4");
  const startX = photo.stateOf(project.id).crop.x;
  await page.getByTestId("crop-frame").focus();
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => photo.stateOf(project.id).crop.x).toBeGreaterThan(startX);
});

test("zooms, shows 100 %, fits again and toggles before/after", async ({ page }) => {
  await openWithSource(page);
  const zoom = page.getByTestId("zoom-level");
  const fitted = await zoom.textContent();
  await page.getByRole("button", { name: "Zoomer", exact: true }).click();
  await expect(zoom).not.toHaveText(fitted!);
  await page.getByRole("button", { name: "100%" }).click();
  await expect(zoom).toHaveText("100%");
  await page.getByRole("button", { name: "Ajuster" }).click();
  await expect(zoom).toHaveText(fitted!);
  await page.getByTestId("photo-viewer").focus();
  await page.keyboard.press("1");
  await expect(zoom).toHaveText("100%");
  await page.keyboard.press("0");
  await expect(zoom).toHaveText(fitted!);

  await page.getByLabel("Exposition").fill("-2");
  await page.getByRole("button", { name: "Avant / après" }).click();
  await expect(page.getByRole("img", { name: "Photo d'origine, sans retouche" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Avant / après" })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("\\");
  await expect(page.getByRole("img", { name: "Photo retouchée" })).toBeVisible();
});

test("explains when the browser cannot decode the original (HEIC) and keeps it", async ({ page }) => {
  await setup(page, { media: [mediaItem(5, { filename: "IMG_0001.HEIC", content_type: "image/heic", thumbnail_available: false })] });
  await page.goto(photoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Retoucher IMG_0001.HEIC" }).click();
  const error = page.getByTestId("source-error");
  await expect(error).toContainText("Ce navigateur ne peut pas afficher cette photo");
  await expect(error).toContainText("HEIC");
  await expect(error).toContainText("L'original reste intact.");
  await expect(error.getByRole("button", { name: "Choisir une autre photo" })).toBeVisible();
});

test("uploads a new photo and uses it as the source", async ({ page }) => {
  const { photo } = await setup(page, { media: [] });
  await page.goto(photoRoutes.editor(project.id));
  await expect(page.getByText("Aucune image prête dans ta bibliothèque pour l'instant.")).toBeVisible();
  await page.getByLabel("Importer une photo").setInputFiles({ name: "harbour.png", mimeType: "image/png", buffer: IMAGE });
  await expect(viewerCanvas(page)).toBeVisible();
  await expect.poll(() => photo.appends(project.id).map((body) => body.type)).toEqual(["photo.source"]);
  await expect.poll(async () => (await canvasStats(page)).width).toBe(320);
});

test("a project of another kind is not opened in the editor", async ({ page }) => {
  await setup(page);
  await page.goto(photoRoutes.editor(photoProject(2).id));
  await expect(page.getByText("Ce n'est pas un projet photo")).toBeVisible();
  await expect(page.getByRole("link", { name: "Ouvrir dans Projets" })).toBeVisible();
});

test("controls are at least 44 px and the editor fits the viewport", async ({ page }) => {
  await openWithSource(page);
  for (const name of ["Annuler", "Rétablir", "Avant / après", "Zoomer", "Dézoomer", "Ajuster", "100%", "Réinitialiser lumière"]) {
    const box = await page.getByRole("button", { name, exact: true }).boundingBox();
    expect(box?.height ?? 0, name).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0, name).toBeGreaterThanOrEqual(44);
  }
  for (const tab of ["Réglages", "Recadrer", "Rotation"]) {
    expect((await page.getByRole("tab", { name: tab }).boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  expect((await page.getByLabel("Exposition").boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});
