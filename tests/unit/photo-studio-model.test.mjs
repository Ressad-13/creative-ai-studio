// Unit tests for the photo studio edit model (src/modules/photo-studio/model):
// the edit state mirroring the backend photo state, the operation registry
// (validation identical to backend/app/schemas/operations_photo.py, apply,
// diff, merge, descriptions), the render geometry, the pixel steps and the
// viewer maths. Pure functions: no DOM, no network.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const state = await import("../../src/modules/photo-studio/model/state.ts");
const ops = await import("../../src/modules/photo-studio/model/operations.ts");
const geometry = await import("../../src/modules/photo-studio/model/geometry.ts");
const render = await import("../../src/modules/photo-studio/model/render.ts");
const viewport = await import("../../src/modules/photo-studio/model/viewport.ts");

const MEDIA_ID = "00000000-0000-4000-8000-000000000001";

export function photoState(overrides = {}) {
  return {
    schema_version: 1,
    project_id: "0b5c3a52-6a4e-4d1c-9a43-3f2e8f1d7a10",
    head_sequence: 0,
    source_media_id: null,
    adjust: { exposure: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, temperature: 0, tint: 0, vibrance: 0, saturation: 0 },
    crop: { x: 0, y: 0, width: 1, height: 1, aspect_ratio: null },
    rotation: { quarter_turns: 0, angle: 0 },
    flip: { horizontal: false, vertical: false },
    curves: { rgb: [[0, 0], [255, 255]], red: [[0, 0], [255, 255]], green: [[0, 0], [255, 255]], blue: [[0, 0], [255, 255]] },
    levels: { black: 0, white: 255, gamma: 1, output_black: 0, output_white: 255 },
    hsl: Object.fromEntries(["red", "orange", "yellow", "green", "aqua", "blue", "purple", "magenta"].map((name) => [name, { hue: 0, saturation: 0, luminance: 0 }])),
    detail: { sharpness: 0, clarity: 0 },
    vignette: { amount: 0, midpoint: 50, feather: 50, roundness: 0 },
    applied_sequences: [],
    ignored_sequences: [],
    ...overrides,
  };
}

const close = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `expected ${actual} to be close to ${expected}`);

describe("photo edit state", () => {
  it("mirrors the backend photo state and starts neutral", () => {
    const edit = state.fromPhotoState(photoState({ source_media_id: MEDIA_ID, adjust: { ...photoState().adjust, exposure: 1.5 } }));
    assert.equal(edit.sourceMediaId, MEDIA_ID);
    assert.equal(edit.adjust.exposure, 1.5);
    assert.equal(state.hasNoEdits(state.emptyEditState()), true);
    assert.equal(state.hasNoEdits(edit), false);
    assert.equal(state.editStatesEqual(edit, state.fromPhotoState(photoState({ source_media_id: MEDIA_ID, adjust: { ...photoState().adjust, exposure: 1.5 } }))), true);
  });

  it("copies the backend state so local changes never alter it", () => {
    const backend = photoState();
    const edit = state.fromPhotoState(backend);
    edit.adjust.contrast = 50;
    edit.crop.x = 0.5;
    assert.equal(backend.adjust.contrast, 0);
    assert.equal(backend.crop.x, 0);
  });
});

describe("operation registry: validation (same rules as the backend)", () => {
  it("accepts every registered type with valid parameters", () => {
    assert.deepEqual(ops.validatePhotoOperation("photo.source", { media_id: MEDIA_ID }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.adjust", { exposure: -5, saturation: 100 }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.crop", { x: 0.1, y: 0.2, width: 0.9, height: 0.8, aspect_ratio: "4:3" }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.crop", { x: 0, y: 0, width: 1, height: 1 }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.rotate", { quarter_turns: 3, angle: -45 }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.flip", { vertical: true }), []);
  });

  it("refuses unknown types, unknown fields, empty subsets and out-of-range values", () => {
    assert.match(ops.validatePhotoOperation("photo.blur", {})[0], /Type d'opération photo inconnu/);
    assert.match(ops.validatePhotoOperation("photo.adjust", { sharpness: 3 }).join(" "), /Paramètre inconnu : sharpness/);
    assert.match(ops.validatePhotoOperation("photo.adjust", {}).join(" "), /Au moins un paramètre/);
    assert.match(ops.validatePhotoOperation("photo.adjust", { exposure: 5.01 }).join(" "), /entre -5 et 5/);
    assert.match(ops.validatePhotoOperation("photo.adjust", { contrast: -101 }).join(" "), /entre -100 et 100/);
    assert.match(ops.validatePhotoOperation("photo.adjust", { contrast: "10" }).join(" "), /doit être un nombre/);
    assert.match(ops.validatePhotoOperation("photo.adjust", { contrast: Number.NaN }).join(" "), /doit être un nombre/);
    assert.match(ops.validatePhotoOperation("photo.rotate", { quarter_turns: 1.5 }).join(" "), /nombre entier/);
    assert.match(ops.validatePhotoOperation("photo.rotate", { quarter_turns: 4 }).join(" "), /entre 0 et 3/);
    assert.match(ops.validatePhotoOperation("photo.rotate", { angle: 46 }).join(" "), /entre -45 et 45/);
    assert.match(ops.validatePhotoOperation("photo.flip", { horizontal: 1 }).join(" "), /vrai ou faux/);
    assert.match(ops.validatePhotoOperation("photo.source", { media_id: "nope" }).join(" "), /identifiant de média/);
    assert.match(ops.validatePhotoOperation("photo.source", {}).join(" "), /Paramètre manquant : media_id/);
    assert.match(ops.validatePhotoOperation("photo.adjust", null).join(" "), /doivent être un objet/);
  });

  it("checks the crop rectangle like the backend", () => {
    assert.match(ops.validatePhotoOperation("photo.crop", { x: 0.5, y: 0, width: 0.6, height: 1 }).join(" "), /rester dans l'image/);
    assert.match(ops.validatePhotoOperation("photo.crop", { x: 0, y: 0, width: 0, height: 1 }).join(" "), /width doit être compris entre/);
    assert.match(ops.validatePhotoOperation("photo.crop", { x: 0, y: 0, width: 1 }).join(" "), /Paramètre manquant : height/);
    assert.match(ops.validatePhotoOperation("photo.crop", { x: 0, y: 0, width: 1, height: 1, aspect_ratio: "0:3" }).join(" "), /4:3/);
    assert.match(ops.validatePhotoOperation("photo.crop", { x: 0, y: 0, width: 1, height: 1, aspect_ratio: "1000:1" }).join(" "), /4:3/);
    // The backend tolerance for float rounding (1e-9).
    assert.deepEqual(ops.validatePhotoOperation("photo.crop", { x: 0.3, y: 0, width: 0.7000000000001, height: 1 }), []);
  });
});

describe("operation registry: apply, diff and merge", () => {
  it("applies absolute values field by field and ignores unknown or invalid operations", () => {
    let edit = state.emptyEditState();
    edit = ops.applyPhotoOperation(edit, { type: "photo.adjust", parameters: { exposure: 1, contrast: 20 } });
    edit = ops.applyPhotoOperation(edit, { type: "photo.adjust", parameters: { contrast: -10 } });
    assert.equal(edit.adjust.exposure, 1);
    assert.equal(edit.adjust.contrast, -10);
    edit = ops.applyPhotoOperation(edit, { type: "photo.rotate", parameters: { quarter_turns: 1 } });
    edit = ops.applyPhotoOperation(edit, { type: "photo.rotate", parameters: { angle: 2.5 } });
    assert.deepEqual(edit.rotation, { quarter_turns: 1, angle: 2.5 });
    edit = ops.applyPhotoOperation(edit, { type: "photo.flip", parameters: { horizontal: true } });
    assert.deepEqual(edit.flip, { horizontal: true, vertical: false });
    edit = ops.applyPhotoOperation(edit, { type: "photo.crop", parameters: { x: 0.1, y: 0.1, width: 0.5, height: 0.5, aspect_ratio: "1:1" } });
    edit = ops.applyPhotoOperation(edit, { type: "photo.crop", parameters: { x: 0, y: 0, width: 1, height: 1 } });
    assert.deepEqual(edit.crop, { x: 0, y: 0, width: 1, height: 1, aspect_ratio: null }, "a new crop replaces the whole crop");
    const before = edit;
    assert.equal(ops.applyPhotoOperation(edit, { type: "video.trim", parameters: {} }), before);
    assert.equal(ops.applyPhotoOperation(edit, { type: "photo.adjust", parameters: { exposure: 9 } }), before);
    edit = ops.applyPhotoOperation(edit, { type: "photo.source", parameters: { media_id: MEDIA_ID } });
    assert.equal(edit.sourceMediaId, MEDIA_ID);
  });

  it("turns a state difference into one valid operation per changed type, in registry order", () => {
    const from = state.emptyEditState();
    const to = {
      ...from,
      sourceMediaId: MEDIA_ID,
      adjust: { ...from.adjust, exposure: 0.30000000000000004, saturation: 12.4 },
      rotation: { quarter_turns: 1, angle: 0 },
      flip: { horizontal: false, vertical: true },
    };
    const operations = ops.diffEditStates(from, to);
    assert.deepEqual(operations, [
      { type: "photo.source", parameters: { media_id: MEDIA_ID } },
      { type: "photo.adjust", parameters: { exposure: 0.3, saturation: 12 } },
      { type: "photo.rotate", parameters: { quarter_turns: 1 } },
      { type: "photo.flip", parameters: { vertical: true } },
    ]);
    for (const operation of operations) assert.deepEqual(ops.validatePhotoOperation(operation.type, operation.parameters), []);
    assert.deepEqual(ops.diffEditStates(to, to), []);
    // Replaying the operations reaches the target state.
    const replayed = operations.reduce((current, operation) => ops.applyPhotoOperation(current, operation), from);
    assert.equal(replayed.adjust.exposure, 0.3);
    assert.equal(replayed.flip.vertical, true);
  });

  it("sends a whole crop kept inside the image", () => {
    const from = state.emptyEditState();
    const to = { ...from, crop: { x: 0.2000000001, y: 0.1, width: 0.8000000004, height: 0.5, aspect_ratio: "16:9" } };
    const [operation] = ops.diffEditStates(from, to);
    assert.equal(operation.type, "photo.crop");
    assert.deepEqual(operation.parameters, { x: 0.2, y: 0.1, width: 0.8, height: 0.5, aspect_ratio: "16:9" });
    assert.deepEqual(ops.validatePhotoOperation("photo.crop", operation.parameters), []);
  });

  it("clamps slider values to the backend ranges before sending", () => {
    const from = state.emptyEditState();
    const [operation] = ops.diffEditStates(from, { ...from, adjust: { ...from.adjust, exposure: 7, contrast: -150 } });
    assert.deepEqual(operation.parameters, { exposure: 5, contrast: -100 });
  });

  it("merges back-to-back operations of one type: the later value wins per field", () => {
    assert.deepEqual(
      ops.mergePhotoOperations({ type: "photo.adjust", parameters: { exposure: 1, contrast: 5 } }, { type: "photo.adjust", parameters: { contrast: 9 } }),
      { type: "photo.adjust", parameters: { exposure: 1, contrast: 9 } },
    );
    const crop = { type: "photo.crop", parameters: { x: 0, y: 0, width: 0.5, height: 0.5 } };
    assert.equal(ops.mergePhotoOperations({ type: "photo.crop", parameters: { x: 0.1, y: 0, width: 0.2, height: 0.2, aspect_ratio: "1:1" } }, crop), crop);
    assert.throws(() => ops.mergePhotoOperations({ type: "photo.adjust", parameters: {} }, crop));
  });

  it("describes operations for the history list", () => {
    assert.equal(ops.describePhotoOperation({ type: "photo.adjust", parameters: { exposure: 0.5, contrast: -10 } }), "Exposition +0.50 EV, Contraste -10");
    assert.equal(ops.describePhotoOperation({ type: "photo.crop", parameters: { x: 0, y: 0, width: 1, height: 1, aspect_ratio: null } }), "Recadrage retiré");
    assert.equal(ops.describePhotoOperation({ type: "photo.crop", parameters: { x: 0, y: 0, width: 0.5, height: 1, aspect_ratio: "4:5" } }), "Recadrage 4:5");
    assert.equal(ops.describePhotoOperation({ type: "photo.rotate", parameters: { quarter_turns: 2, angle: -1.5 } }), "Rotation 180°, Redressement -1.5°");
    assert.equal(ops.describePhotoOperation({ type: "photo.flip", parameters: { horizontal: true } }), "Miroir horizontal");
    assert.equal(ops.describePhotoOperation({ type: "photo.source", parameters: { media_id: MEDIA_ID } }), "Photo choisie");
    assert.equal(ops.describePhotoOperation({ type: "video.trim", parameters: {} }), "video.trim");
  });
});

describe("render geometry", () => {
  it("turns the frame first, then applies the crop (stored normalized to the original) inside it", () => {
    const plan = geometry.computeRenderGeometry(
      { crop: { x: 0, y: 0, width: 0.5, height: 1, aspect_ratio: null }, rotation: { quarter_turns: 1, angle: 0 }, flip: { horizontal: true, vertical: false } },
      400,
      200,
    );
    assert.deepEqual(plan.frame, { width: 200, height: 400 });
    // The left half of the original, flipped (right half), turned clockwise: the bottom half of the frame.
    for (const [key, value] of Object.entries({ x: 0, y: 200, width: 200, height: 200 })) close(plan.crop[key], value);
    assert.equal(plan.width, 200);
    assert.equal(plan.height, 200);
    close(plan.rotation, Math.PI / 2);
    assert.equal(plan.fillScale, 1);
    assert.equal(plan.flipX, -1);
    assert.equal(plan.flipY, 1);
  });

  it("pins the order of the geometry (iOS core): flip, quarter turns, straighten zoomed to fill, crop", () => {
    const at = (state, x, y) => geometry.outputToSource(geometry.computeRenderGeometry(state, 400, 200), x, y);
    const base = { crop: { x: 0, y: 0, width: 1, height: 1, aspect_ratio: null }, rotation: { quarter_turns: 0, angle: 0 }, flip: { horizontal: false, vertical: false } };
    const point = (actual, x, y) => {
      close(actual.x, x, 1e-6);
      close(actual.y, y, 1e-6);
    };
    // Flip then a clockwise quarter turn: the output's top-right corner shows the original's top-right corner
    // (flip: top-left; clockwise turn: top-left goes to top-right). Turning before flipping would show another corner.
    const flippedTurned = { ...base, flip: { horizontal: true, vertical: false }, rotation: { quarter_turns: 1, angle: 0 } };
    point(at(flippedTurned, 200, 0), 400, 0);
    point(at(flippedTurned, 0, 0), 400, 200);
    // The crop is applied last, in the turned frame: output (0, 0) of the left-half crop is the frame's (0, 200).
    point(at({ ...flippedTurned, crop: { x: 0, y: 0, width: 0.5, height: 1, aspect_ratio: null } }, 0, 0), 200, 200);
    // Straightening turns around the frame's centre and zooms so every output corner shows the photo.
    const straight = { ...base, rotation: { quarter_turns: 0, angle: 12 } };
    point(at(straight, 200, 100), 200, 100);
    for (const [x, y] of [[0, 0], [400, 0], [0, 200], [400, 200]]) {
      const source = at(straight, x, y);
      assert.ok(source.x >= -1e-6 && source.x <= 400 + 1e-6 && source.y >= -1e-6 && source.y <= 200 + 1e-6, `corner ${x},${y} -> ${source.x},${source.y}`);
    }
    // ...and the crop comes after the straightening: a centred half crop keeps the centre on the centre.
    const croppedStraight = { ...straight, crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5, aspect_ratio: null } };
    point(at(croppedStraight, 100, 50), 200, 100);
  });

  it("scales a straightened image up just enough to cover its frame", () => {
    assert.equal(geometry.straightenScale(300, 200, 0), 1);
    const scale = geometry.straightenScale(300, 200, 10);
    const theta = (10 * Math.PI) / 180;
    close(scale, Math.max(Math.cos(theta) + (200 / 300) * Math.sin(theta), (300 / 200) * Math.sin(theta) + Math.cos(theta)));
    assert.equal(geometry.straightenScale(300, 200, -10), scale);
  });

  it("limits the preview to a maximum edge", () => {
    assert.deepEqual(geometry.previewSize(4000, 3000, 2000), { width: 2000, height: 1500, scale: 0.5 });
    assert.deepEqual(geometry.previewSize(800, 600, 2000), { width: 800, height: 600, scale: 1 });
  });

  it("converts crop rectangles between the original and the oriented frame", () => {
    const rect = { x: 0.1, y: 0.2, width: 0.3, height: 0.4 };
    const flip = { horizontal: true, vertical: false };
    for (let turns = 0; turns < 4; turns++) {
      const oriented = geometry.orientRect(rect, flip, turns);
      const back = geometry.unorientRect(oriented, flip, turns);
      for (const key of ["x", "y", "width", "height"]) close(back[key], rect[key]);
    }
    // One clockwise quarter turn: the left edge becomes the top edge.
    const turned = geometry.orientRect(rect, { horizontal: false, vertical: false }, 1);
    for (const [key, value] of Object.entries({ x: 0.4, y: 0.1, width: 0.4, height: 0.3 })) close(turned[key], value);
    assert.deepEqual(geometry.orientedSize(400, 200, 3), { width: 200, height: 400 });
  });

  it("builds aspect-ratio crops and keeps dragged crops inside the frame at their ratio", () => {
    assert.equal(geometry.parseAspectRatio("16:9"), 16 / 9);
    assert.equal(geometry.parseAspectRatio(null), null);
    assert.equal(geometry.parseAspectRatio("x"), null);
    const square = geometry.cropForRatio(1, 400, 200);
    for (const [key, value] of Object.entries({ x: 0.25, y: 0, width: 0.5, height: 1 })) close(square[key], value);
    assert.deepEqual(geometry.cropForRatio(null, 400, 200), { x: 0, y: 0, width: 1, height: 1 });

    const moved = geometry.dragCrop(square, "move", 0.5, 0.2, { ratio: 1, frameWidth: 400, frameHeight: 200 });
    for (const [key, value] of Object.entries({ x: 0.5, y: 0, width: 0.5, height: 1 })) close(moved[key], value);

    const shrunk = geometry.dragCrop(square, "se", -0.1, 0, { ratio: 1, frameWidth: 400, frameHeight: 200 });
    close((shrunk.width * 400) / (shrunk.height * 200), 1);
    close(shrunk.x, 0.25);
    close(shrunk.y, 0);

    const free = geometry.dragCrop({ x: 0.2, y: 0.2, width: 0.5, height: 0.5 }, "nw", -0.5, 0.1, { ratio: null, frameWidth: 100, frameHeight: 100 });
    for (const [key, value] of Object.entries({ x: 0, y: 0.3, width: 0.7, height: 0.4 })) close(free[key], value);
    const tiny = geometry.dragCrop({ x: 0.2, y: 0.2, width: 0.5, height: 0.5 }, "se", -1, -1, { ratio: null, frameWidth: 100, frameHeight: 100 });
    close(tiny.width, 0.05);
    close(tiny.height, 0.05);
  });

  it("stores a crop drawn on the rotated photo in the original's coordinates", () => {
    const crop = geometry.cropFromOriented({ x: 0.4, y: 0.1, width: 0.4, height: 0.3 }, "4:3", { horizontal: false, vertical: false }, 1);
    for (const [key, value] of Object.entries({ x: 0.1, y: 0.2, width: 0.3, height: 0.4 })) close(crop[key], value);
    assert.equal(crop.aspect_ratio, "4:3");
  });
});

describe("render pipeline: pixel steps", () => {
  const buffer = (...pixels) => ({ data: Uint8ClampedArray.from(pixels.flat()), width: pixels.length, height: 1 });
  const withAdjust = (adjust) => ({ ...state.emptyEditState(), adjust: { ...state.NEUTRAL_ADJUST, ...adjust } });
  const run = (pixels, adjust) => {
    const target = buffer(...pixels);
    const edit = withAdjust(adjust);
    render.applyPixelSteps(target, edit, render.createRenderPlan(edit, { width: pixels.length, height: 1 }).pixelSteps);
    return [...target.data];
  };

  it("skips every step for neutral adjustments and leaves the pixels unchanged", () => {
    const plan = render.createRenderPlan(state.emptyEditState(), { width: 10, height: 10 });
    assert.deepEqual(plan.pixelSteps, []);
    assert.deepEqual(run([[10, 128, 250, 255]], {}), [10, 128, 250, 255]);
  });

  it("lists only the steps an adjustment needs, in pipeline order", () => {
    const plan = render.createRenderPlan(withAdjust({ saturation: 10, exposure: 1 }), { width: 10, height: 10 });
    assert.deepEqual(plan.pixelSteps.map((step) => step.id), ["exposure-white-balance", "color"]);
  });

  it("brightens with positive exposure (one stop doubles linear light) and keeps alpha", () => {
    const [r, g, b, a] = run([[100, 100, 100, 200]], { exposure: 1 });
    assert.ok(r > 100 && r === g && g === b);
    assert.equal(a, 200);
    // sRGB 100 is about 0.127 linear; doubled, about 0.254, which is sRGB ~137.
    assert.ok(Math.abs(r - 137) <= 1, `got ${r}`);
    assert.ok(run([[100, 100, 100, 255]], { exposure: -1 })[0] < 100);
  });

  it("warms with temperature and shifts green with tint", () => {
    const [r, , b] = run([[128, 128, 128, 255]], { temperature: 50 });
    assert.ok(r > 128 && b < 128);
    const [, g] = run([[128, 128, 128, 255]], { tint: 50 });
    assert.ok(g < 128, "positive tint goes towards magenta");
  });

  it("applies contrast around mid-grey, whites, blacks, highlights and shadows", () => {
    const [dark, , , , light] = run([[64, 64, 64, 255], [192, 192, 192, 255]], { contrast: 50 });
    assert.ok(dark < 64 && light > 192);
    // Mid-grey stays (within rounding: 128/255 is just above 0.5).
    assert.ok(Math.abs(run([[128, 128, 128, 255]], { contrast: 100 })[0] - 128) <= 1);
    assert.ok(run([[200, 200, 200, 255]], { whites: 50 })[0] > 200);
    assert.ok(run([[20, 20, 20, 255]], { blacks: 50 })[0] > 20);
    assert.ok(run([[30, 30, 30, 255]], { shadows: 80 })[0] > 30);
    assert.ok(run([[220, 220, 220, 255]], { highlights: -80 })[0] < 220);
    close(render.toneCurve(0.5, { contrast: 0, whites: 0, blacks: 0 }), 0.5);
  });

  it("desaturates fully at saturation -100 and boosts muted colours more with vibrance", () => {
    const [r, g, b] = run([[200, 100, 50, 255]], { saturation: -100 });
    assert.ok(Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1);
    const muted = run([[140, 128, 120, 255]], { vibrance: 100 });
    const vivid = run([[250, 20, 20, 255]], { vibrance: 100 });
    assert.ok(muted[0] - muted[2] > 20, "the muted colour got more saturated");
    assert.ok(vivid[0] >= 250 && vivid[1] <= 20);
  });

  it("accepts extra render steps (the interface for advanced tools)", () => {
    const invert = { id: "invert", label: "Invert", isIdentity: () => false, prepare: () => ({ data }) => data.forEach((v, i) => { if (i % 4 !== 3) data[i] = 255 - v; }) };
    const plan = render.createRenderPlan(state.emptyEditState(), { width: 1, height: 1 }, { steps: [...render.DEFAULT_PIXEL_STEPS, invert] });
    assert.deepEqual(plan.pixelSteps.map((step) => step.id), ["invert"]);
    const target = buffer([0, 10, 255, 255]);
    render.applyPixelSteps(target, state.emptyEditState(), plan.pixelSteps);
    assert.deepEqual([...target.data], [255, 245, 0, 255]);
  });
});

describe("viewer maths", () => {
  const container = { width: 400, height: 300 };
  const image = { width: 1600, height: 900 };

  it("fits the image and centres it", () => {
    const view = viewport.fitView(container, image);
    close(view.scale, 0.25);
    close(view.x, 0);
    close(view.y, (300 - 225) / 2);
  });

  it("zooms around a point, clamps between fit and 800 %, and shows 100 %", () => {
    const fit = viewport.fitView(container, image);
    const zoomed = viewport.zoomBy(fit, 2, container, image, { x: 0, y: 0 });
    close(zoomed.scale, 0.5);
    close(zoomed.x, 0);
    assert.equal(viewport.zoomBy(fit, 0.1, container, image).scale, fit.scale);
    assert.equal(viewport.zoomTo(fit, 100, container, image).scale, viewport.MAX_SCALE);
    const actual = viewport.actualSizeView(fit, container, image);
    assert.equal(actual.scale, 1);
    // Centred: the image centre stays under the viewer centre.
    close((200 - actual.x) / actual.scale, 800);
    close((150 - actual.y) / actual.scale, 450);
  });

  it("pans without leaving empty edges, and keeps small images at 100 % centred", () => {
    const actual = viewport.actualSizeView(viewport.fitView(container, image), container, image);
    const panned = viewport.panBy(actual, 10_000, -10_000, container, image);
    assert.equal(panned.x, 0);
    assert.equal(panned.y, 300 - 900);
    const small = viewport.fitView(container, { width: 100, height: 50 });
    assert.equal(small.scale, 4);
    assert.equal(viewport.minScale(container, { width: 100, height: 50 }), 1);
    const zoomedOut = viewport.zoomTo(small, 0.1, container, { width: 100, height: 50 });
    assert.deepEqual(zoomedOut, { scale: 1, x: 150, y: 125 });
  });

  it("zooms with the wheel and with a two-finger pinch", () => {
    assert.ok(viewport.wheelZoomFactor(-100) > 1);
    assert.ok(viewport.wheelZoomFactor(100) < 1);
    close(viewport.wheelZoomFactor(1, 1), viewport.wheelZoomFactor(16));
    const fit = viewport.fitView(container, image);
    const pinched = viewport.pinchStep(fit, [{ x: 150, y: 150 }, { x: 250, y: 150 }], [{ x: 100, y: 150 }, { x: 300, y: 150 }], container, image);
    close(pinched.scale, 0.5);
  });
});
