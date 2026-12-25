import { expect, test, type Page } from "@playwright/test";
import { mediaItem, mockMediaApi } from "./support/mock-media-api";
import { mockPhotoApi, photoProject } from "./support/mock-photo-api";
import { gradientPng } from "./support/png";
import { photoRoutes } from "../src/modules/photo-studio/routes";

/**
 * Photo Studio, advanced tools, in a real browser with the projects and media
 * APIs mocked at the browser level: curves (pointer and keyboard), levels,
 * colour mixer, detail and vignette (photo.* operations and real pixels).
 */

const IMAGE = gradientPng(320, 240);
const project = photoProject(1, { name: "Lisbon" });

async function open(page: Page) {
  const photo = await mockPhotoApi(page, { projects: [project] });
  const media = await mockMediaApi(page, {
    fallbackOthers: true,
    items: [mediaItem(1, { filename: "tram.png", width: 320, height: 240 })],
    fileBody: () => IMAGE,
  });
  await page.goto(photoRoutes.editor(project.id));
  await page.getByRole("button", { name: "Retoucher tram.png" }).click();
  await expect.poll(async () => (await canvasStats(page)).width).toBe(320);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  return { photo, media };
}

const viewerCanvas = (page: Page) => page.getByTestId("photo-viewer").locator("canvas");

async function canvasStats(page: Page) {
  return viewerCanvas(page).evaluate((canvas: HTMLCanvasElement) => {
    const context = canvas.getContext("2d")!;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    let sum = 0;
    let blue = 0;
    for (let i = 0; i < data.length; i += 4) {
      sum += data[i] + data[i + 1] + data[i + 2];
      blue += data[i + 2];
    }
    const count = data.length / 4;
    const at = (x: number, y: number) => Array.from(context.getImageData(x, y, 1, 1).data.slice(0, 3));
    return { width: canvas.width, height: canvas.height, mean: sum / (3 * count), blue: blue / count, corner: at(1, 1), centre: at(160, 120) };
  });
}

const lastOf = async (photo: Awaited<ReturnType<typeof open>>["photo"], type: string) => {
  await expect.poll(() => photo.appends(project.id).some((body) => body.type === type)).toBe(true);
  return photo.appends(project.id).filter((body) => body.type === type).at(-1)!;
};

test("curves: tap and drag adds a point, the keyboard moves it, the preview brightens", async ({ page, browserName }) => {
  const { photo } = await open(page);
  const before = await canvasStats(page);
  await page.getByRole("tab", { name: "Courbes" }).click();
  const editor = page.getByTestId("curve-editor");
  // On phones the graph sits below the tool tabs: bring it on screen before dragging.
  await editor.scrollIntoViewIfNeeded();
  const box = (await editor.boundingBox())!;
  // The graph spans -8..263 in its viewBox: x=128 is at (128+8)/271 of the width.
  const at = (x: number, y: number) => ({ x: box.x + ((x + 8) / 271) * box.width, y: box.y + ((255 - y + 8) / 271) * box.height });
  const start = at(128, 128);
  const end = at(128, 190);
  if (browserName === "webkit") {
    // Playwright's WebKit in iPhone mode does not turn its mouse into pointer events: drive the
    // graph with the pointer events of a finger instead (pointerType "touch", as on an iPhone).
    await editor.evaluate(
      (svg, points) => {
        const fire = (type: string, x: number, y: number) =>
          svg.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: "touch", isPrimary: true, clientX: x, clientY: y, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
        fire("pointerdown", points.start.x, points.start.y);
        for (let i = 1; i <= 4; i += 1) fire("pointermove", points.start.x, points.start.y + ((points.end.y - points.start.y) * i) / 4);
        fire("pointerup", points.end.x, points.end.y);
      },
      { start, end },
    );
  } else {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
    await page.mouse.move(end.x, end.y, { steps: 4 });
    await page.mouse.up();
  }
  const curves = await lastOf(photo, "photo.curves");
  const rgb = (curves.parameters as { rgb: number[][] }).rgb;
  expect(rgb).toHaveLength(3);
  expect(Math.abs(rgb[1][0] - 128)).toBeLessThanOrEqual(3);
  expect(rgb[1][1]).toBeGreaterThan(175);
  await expect.poll(async () => (await canvasStats(page)).mean).toBeGreaterThan(before.mean + 10);

  const point = page.getByRole("button", { name: /^Point 2 sur 3/ });
  await point.focus();
  const y = rgb[1][1];
  await page.keyboard.press("Shift+ArrowUp");
  await expect.poll(() => (photo.stateOf(project.id).curves as { rgb: number[][] }).rgb[1][1]).toBe(Math.min(255, y + 10));
  await page.keyboard.press("Delete");
  await expect.poll(() => (photo.stateOf(project.id).curves as { rgb: number[][] }).rgb).toEqual([
    [0, 0],
    [255, 255],
  ]);

  // A channel curve is sent for its channel only.
  await page.getByRole("radio", { name: "Bleu" }).click();
  await page.getByRole("button", { name: "Ajouter un point" }).click();
  await page.getByRole("button", { name: /^Point 2 sur 3/ }).focus();
  await page.keyboard.press("Shift+ArrowDown");
  await expect.poll(() => (photo.stateOf(project.id).curves as { blue: number[][] }).blue.length).toBe(3);
  await expect.poll(async () => (await canvasStats(page)).blue).toBeLessThan(before.blue - 2);
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Courbes (Bleu)");
});

test("levels: input black and gamma are sent as photo.levels and the preview darkens", async ({ page }) => {
  const { photo } = await open(page);
  const before = await canvasStats(page);
  await page.getByRole("tab", { name: "Courbes" }).click();
  await page.getByLabel("Noir d'entrée").fill("80");
  const levels = await lastOf(photo, "photo.levels");
  expect(levels.parameters).toMatchObject({ black: 80, white: 255, gamma: 1 });
  await expect.poll(async () => (await canvasStats(page)).mean).toBeLessThan(before.mean - 10);
  await page.getByRole("button", { name: "Réinitialiser les niveaux" }).click();
  await expect.poll(() => photo.stateOf(project.id).levels).toMatchObject({ black: 0, white: 255, gamma: 1 });
});

test("color mixer: blue saturation -100 is sent per range and removes the blue cast", async ({ page }) => {
  const { photo } = await open(page);
  await page.getByRole("tab", { name: "Mélangeur" }).click();
  await page.getByRole("radio", { name: "Bleu" }).click();
  await expect(page.getByRole("radio", { name: "Bleu" })).toHaveAttribute("aria-checked", "true");
  await page.getByLabel("Bleu saturation").fill("-100");
  const hsl = await lastOf(photo, "photo.hsl");
  expect(hsl.parameters).toEqual({ blue: { saturation: -100 } });
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Bleu saturation -100");
  // Keyboard: arrows move between the colour ranges.
  await page.getByRole("radio", { name: "Bleu" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("radio", { name: "Violet" })).toHaveAttribute("aria-checked", "true");
});

test("detail and vignette: a dark vignette darkens the corners, not the centre", async ({ page }) => {
  const { photo } = await open(page);
  const before = await canvasStats(page);
  await page.getByLabel("Vignette intensité").fill("-100");
  const vignette = await lastOf(photo, "photo.vignette");
  expect(vignette.parameters).toEqual({ amount: -100 });
  await expect.poll(async () => (await canvasStats(page)).corner[2]).toBeLessThan(before.corner[2] - 60);
  const after = await canvasStats(page);
  expect(Math.abs(after.centre[2] - before.centre[2])).toBeLessThanOrEqual(2);

  await page.getByLabel("Clarté").fill("50");
  const detail = await lastOf(photo, "photo.detail");
  expect(detail.parameters).toEqual({ clarity: 50 });
  // Double-click restores the default (the midpoint's is 50, not 0).
  await page.getByLabel("Vignette point médian").fill("20");
  await expect.poll(() => photo.stateOf(project.id).vignette.midpoint).toBe(20);
  await page.getByLabel("Vignette point médian").dblclick();
  await expect.poll(() => photo.stateOf(project.id).vignette.midpoint).toBe(50);
});

test("advanced tool controls are at least 44 px", async ({ page }) => {
  await open(page);
  await page.getByRole("tab", { name: "Courbes" }).click();
  for (const name of ["Ajouter un point", "Réinitialiser les niveaux"]) {
    const box = (await page.getByRole("button", { name }).boundingBox())!;
    expect(box.height, name).toBeGreaterThanOrEqual(44);
  }
  for (const radio of await page.getByRole("radiogroup", { name: "Canal de la courbe" }).getByRole("radio").all()) {
    expect((await radio.boundingBox())!.height).toBeGreaterThanOrEqual(40);
  }
  await page.getByRole("tab", { name: "Mélangeur" }).click();
  for (const radio of await page.getByRole("radiogroup", { name: "Plage de couleur" }).getByRole("radio").all()) {
    expect((await radio.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

/** Width and height of a PNG file (IHDR). */
function pngSize(bytes: Buffer) {
  expect(bytes.subarray(1, 4).toString("ascii")).toBe("PNG");
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

test("export: downloads a full-resolution PNG of the edits and saves a JPEG as a new media", async ({ page }) => {
  const { photo, media } = await open(page);
  await page.getByRole("tab", { name: "Recadrer" }).click();
  await page.getByRole("button", { name: "1:1", exact: true }).click();
  await expect.poll(() => photo.stateOf(project.id).crop.aspect_ratio).toBe("1:1");

  await page.getByRole("button", { name: "Exporter" }).click();
  const dialog = page.getByTestId("export-dialog");
  await expect(dialog).toBeVisible();
  await expect(page.getByTestId("export-size")).toContainText("240 × 240 px");
  await dialog.getByRole("radio", { name: "PNG" }).click();
  await expect(dialog.getByLabel("Qualité")).toHaveCount(0);
  const downloadEvent = page.waitForEvent("download");
  await dialog.getByRole("button", { name: "Télécharger" }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toBe("lisbon-edited.png");
  const chunks: Buffer[] = [];
  for await (const chunk of (await download.createReadStream())!) chunks.push(chunk as Buffer);
  expect(pngSize(Buffer.concat(chunks))).toEqual({ width: 240, height: 240 });
  await expect(page.getByTestId("export-status")).toContainText("lisbon-edited.png téléchargée");

  await dialog.getByRole("radio", { name: "JPEG" }).click();
  await dialog.getByLabel("Qualité").fill("0.8");
  await dialog.getByRole("button", { name: "Enregistrer dans la bibliothèque" }).click();
  await expect(page.getByTestId("export-status")).toContainText("Enregistrée dans ta bibliothèque sous lisbon-edited.jpg", { timeout: 15_000 });
  const created = [...media.media.values()].find((item) => item.filename === "lisbon-edited.jpg")!;
  expect(created).toMatchObject({ content_type: "image/jpeg", project_id: project.id });
  expect(created.size_bytes).toBeGreaterThan(500);
  // The original is untouched and still the source of the edits.
  expect(media.media.get(mediaItem(1).id)).toMatchObject({ filename: "tram.png", status: "ready" });
  expect(photo.stateOf(project.id).source_media_id).toBe(mediaItem(1).id);
  await dialog.getByRole("button", { name: "Fermer" }).click();
  await expect(dialog).toBeHidden();
});

const pixelAt = (page: Page, x: number, y: number) =>
  viewerCanvas(page).evaluate((canvas: HTMLCanvasElement, [px, py]) => Array.from(canvas.getContext("2d")!.getImageData(px, py, 1, 1).data.slice(0, 3)), [x, y]);

test("layers: a layer with a radial mask, then a brush mask painted on the photo", async ({ page }) => {
  const { photo } = await open(page);
  const corner = await pixelAt(page, 5, 5);
  const centre = await pixelAt(page, 160, 120);
  await page.getByRole("tab", { name: "Calques" }).click();
  await page.getByRole("button", { name: "Ajouter un calque" }).click();
  const add = await lastOf(photo, "photo.layer_add");
  expect(add.parameters).toMatchObject({ name: "Calque 1" });
  const layerId = String((add.parameters as { layer_id: string }).layer_id);
  expect(layerId).toMatch(/^[0-9a-f-]{36}$/);

  await page.getByLabel("Calque, exposition").fill("2");
  const update = await lastOf(photo, "photo.layer_update");
  expect(update.parameters).toEqual({ layer_id: layerId, adjust: { exposure: 2 } });
  await expect.poll(async () => (await pixelAt(page, 5, 5))[1]).toBeGreaterThan(corner[1] + 5);

  // Radial: the centre stays brighter, the corners go back to the original.
  await page.getByRole("radio", { name: "Radial" }).click();
  const mask = await lastOf(photo, "photo.layer_mask");
  expect(mask.parameters).toMatchObject({ layer_id: layerId, kind: "radial", radial: { cx: 0.5, cy: 0.5 } });
  await expect.poll(async () => (await pixelAt(page, 5, 5))[1]).toBe(corner[1]);
  expect((await pixelAt(page, 160, 120))[2]).toBeGreaterThan(centre[2] + 5);

  // Drag the centre handle to the left.
  const handle = page.locator('[data-handle="centre"]');
  // Mouse coordinates are in the viewport: bring the photo into view first (the panel scrolled the page).
  await page.getByTestId("photo-viewer").scrollIntoViewIfNeeded();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 60, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect.poll(() => (photo.stateOf(project.id).layers[0].mask.radial?.cx ?? 1)).toBeLessThan(0.45);
  // Keyboard: arrow keys move a handle.
  const before = photo.stateOf(project.id).layers[0].mask.radial!.cy;
  await handle.focus();
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => photo.stateOf(project.id).layers[0].mask.radial!.cy).toBeCloseTo(before + 0.01, 3);

  // Brush: paint a horizontal stroke across the top.
  await page.getByRole("radio", { name: "Pinceau" }).click();
  await expect.poll(() => photo.stateOf(project.id).layers[0].mask.kind).toBe("brush");
  await page.getByTestId("photo-viewer").scrollIntoViewIfNeeded();
  const surface = (await page.getByTestId("brush-surface").boundingBox())!;
  const y = surface.y + surface.height * 0.2;
  await page.mouse.move(surface.x + surface.width * 0.1, y);
  await page.mouse.down();
  await page.mouse.move(surface.x + surface.width * 0.9, y, { steps: 8 });
  await page.mouse.up();
  const stroke = await lastOf(photo, "photo.mask_stroke");
  const parameters = stroke.parameters as { mode: string; points: number[][]; size: number };
  expect(parameters.mode).toBe("paint");
  expect(parameters.points.length).toBeGreaterThan(2);
  expect(parameters.points[0][1]).toBeCloseTo(0.2, 1);
  const stats = await canvasStats(page);
  const painted = await pixelAt(page, 160, Math.round(stats.height * 0.2));
  const original = await pixelAt(page, 160, Math.round(stats.height * 0.8));
  expect(painted[2]).toBeGreaterThan(150 + 5);
  expect(original[2]).toBeLessThanOrEqual(161);

  // Show mask tints the painted area red (an editing aid only).
  await page.getByRole("button", { name: "Afficher le masque" }).click();
  await expect.poll(async () => (await pixelAt(page, 160, Math.round(stats.height * 0.2)))[1]).toBeLessThan(painted[1] - 30);

  // Hide, then delete the layer.
  await page.getByRole("button", { name: "Masquer Calque 1" }).click();
  await expect.poll(() => photo.stateOf(project.id).layers[0].visible).toBe(false);
  await page.getByRole("button", { name: "Supprimer Calque 1" }).click();
  await expect.poll(() => photo.stateOf(project.id).layers.length).toBe(0);
  await expect(page.getByRole("list", { name: "Dernières retouches" })).toContainText("Calque supprimé");
});

test("layers: order buttons and the undo of a stroke", async ({ page }) => {
  const { photo } = await open(page);
  await page.getByRole("tab", { name: "Calques" }).click();
  await page.getByRole("button", { name: "Ajouter un calque" }).click();
  await expect.poll(() => photo.stateOf(project.id).layers.length).toBe(1);
  await page.getByRole("button", { name: "Ajouter un calque" }).click();
  await expect.poll(() => photo.stateOf(project.id).layers.length).toBe(2);
  await page.getByRole("button", { name: "Descendre Calque 2" }).click();
  await expect.poll(() => photo.stateOf(project.id).layers.map((layer) => layer.name)).toEqual(["Calque 2", "Calque 1"]);
  for (const name of ["Ajouter un calque", "Descendre Calque 1", "Masquer Calque 1", "Supprimer Calque 1", "Modifier Calque 1"]) {
    expect((await page.getByRole("button", { name }).boundingBox())!.height, name).toBeGreaterThanOrEqual(44);
  }
  await page.getByRole("button", { name: "Modifier Calque 2" }).click();
  await page.getByRole("radio", { name: "Pinceau" }).click();
  await expect.poll(() => photo.stateOf(project.id).layers[0].mask.kind).toBe("brush");
  await page.getByTestId("photo-viewer").scrollIntoViewIfNeeded();
  const surface = (await page.getByTestId("brush-surface").boundingBox())!;
  await page.mouse.click(surface.x + surface.width / 2, surface.y + surface.height / 2);
  await expect.poll(() => photo.stateOf(project.id).layers[0].mask.strokes.length).toBe(1);
  await expect(page.getByTestId("save-status")).toHaveText("Tout est enregistré");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => photo.stateOf(project.id).layers[0].mask.strokes.length).toBe(0);
});
