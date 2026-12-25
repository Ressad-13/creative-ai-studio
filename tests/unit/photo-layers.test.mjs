// Unit tests for the photo adjustment layers: operation validation (same
// rules as backend/app/schemas/operations_photo.py), application (mirroring
// backend/app/services/projects_photo.py), queue merging, mask rasterization
// through the render geometry, and the blended pixels.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const state = await import("../../src/modules/photo-studio/model/state.ts");
const ops = await import("../../src/modules/photo-studio/model/operations.ts");
const layers = await import("../../src/modules/photo-studio/model/layers.ts");
const render = await import("../../src/modules/photo-studio/model/render.ts");
const rl = await import("../../src/modules/photo-studio/model/render-layers.ts");
const geometry = await import("../../src/modules/photo-studio/model/geometry.ts");

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

function apply(edit, type, parameters) {
  assert.deepEqual(ops.validatePhotoOperation(type, parameters), [], `${type} ${JSON.stringify(parameters)}`);
  return ops.applyPhotoOperation(edit, { type, parameters });
}

function grey(width, height, value = 100) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
  return { data, width, height };
}

const at = (buf, x, y) => buf.data[(y * buf.width + x) * 4];

function renderBuffer(edit, buf) {
  const plan = render.createRenderPlan(edit, buf);
  render.applyPixelSteps(buf, edit, plan.pixelSteps, { geometry: plan.geometry, scale: 1 });
  return plan;
}

describe("layer operations", () => {
  it("add, update, move, mask, stroke and remove like the backend", () => {
    let edit = state.emptyEditState();
    edit = apply(edit, "photo.layer_add", { layer_id: A, name: " Sky " });
    edit = apply(edit, "photo.layer_add", { layer_id: B, name: "Ground" });
    edit = apply(edit, "photo.layer_update", { layer_id: A, opacity: 0.5, adjust: { exposure: -1 } });
    edit = apply(edit, "photo.layer_update", { layer_id: A, adjust: { saturation: 20 } });
    edit = apply(edit, "photo.layer_move", { layer_id: B, index: 0 });
    edit = apply(edit, "photo.layer_mask", { layer_id: B, kind: "brush", invert: true });
    edit = apply(edit, "photo.mask_stroke", { layer_id: B, mode: "paint", size: 0.1, hardness: 0.5, flow: 1, points: [[0.1, 0.1]] });
    assert.deepEqual(edit.layers.map((layer) => layer.name), ["Ground", "Sky"]);
    const sky = edit.layers[1];
    assert.equal(sky.opacity, 0.5);
    assert.equal(sky.adjust.exposure, -1);
    assert.equal(sky.adjust.saturation, 20);
    assert.equal(edit.layers[0].mask.strokes.length, 1);
    // A new mask clears the strokes.
    edit = apply(edit, "photo.layer_mask", { layer_id: B, kind: "radial", radial: { cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.2 } });
    assert.equal(edit.layers[0].mask.strokes.length, 0);
    assert.equal(edit.layers[0].mask.radial.feather, 50);
    edit = apply(edit, "photo.layer_remove", { layer_id: A });
    assert.deepEqual(edit.layers.map((layer) => layer.id), [B]);
  });

  it("refuses what the backend refuses, and ignores operations that do not apply", () => {
    const invalid = [
      ["photo.layer_add", { layer_id: "x", name: "a" }],
      ["photo.layer_add", { layer_id: A, name: "  " }],
      ["photo.layer_update", { layer_id: A }],
      ["photo.layer_update", { layer_id: A, opacity: 1.5 }],
      ["photo.layer_update", { layer_id: A, adjust: { clarity: 1 } }],
      ["photo.layer_move", { layer_id: A, index: 8 }],
      ["photo.layer_mask", { layer_id: A, kind: "linear" }],
      ["photo.layer_mask", { layer_id: A, kind: "full", radial: { cx: 0, cy: 0, rx: 1, ry: 1 } }],
      ["photo.layer_mask", { layer_id: A, kind: "linear", linear: { x1: 0, y1: 0, x2: 0, y2: 0 } }],
      ["photo.mask_stroke", { layer_id: A, mode: "smudge", size: 0.1, points: [[0, 0]] }],
      ["photo.mask_stroke", { layer_id: A, mode: "paint", size: 0, points: [[0, 0]] }],
      ["photo.mask_stroke", { layer_id: A, mode: "paint", size: 0.1, points: [[1.5, 0]] }],
    ];
    for (const [type, parameters] of invalid) assert.notDeepEqual(ops.validatePhotoOperation(type, parameters), [], JSON.stringify(parameters));
    const edit = state.emptyEditState();
    assert.equal(layers.layerProblem(edit.layers, "photo.layer_update", { layer_id: A, visible: false }), "layer_not_found");
    const one = apply(edit, "photo.layer_add", { layer_id: A, name: "a" });
    assert.equal(layers.layerProblem(one.layers, "photo.layer_add", { layer_id: A, name: "b" }), "layer_exists");
    assert.equal(layers.layerProblem(one.layers, "photo.mask_stroke", { layer_id: A }), "mask_not_brush");
    // Not applicable: the state is unchanged.
    assert.equal(ops.applyPhotoOperation(edit, { type: "photo.layer_remove", parameters: { layer_id: A } }), edit);
  });

  it("merges queued updates of one layer only; structural operations never merge", () => {
    const a1 = { type: "photo.layer_update", parameters: { layer_id: A, adjust: { exposure: 1 } } };
    const a2 = { type: "photo.layer_update", parameters: { layer_id: A, adjust: { contrast: 5 }, opacity: 0.4 } };
    assert.equal(ops.canMergePhotoOperations(a1, a2), true);
    assert.deepEqual(ops.mergePhotoOperations(a1, a2).parameters, { layer_id: A, adjust: { exposure: 1, contrast: 5 }, opacity: 0.4 });
    assert.equal(ops.canMergePhotoOperations(a1, { type: "photo.layer_update", parameters: { layer_id: B, visible: false } }), false);
    const stroke = { type: "photo.mask_stroke", parameters: {} };
    assert.equal(ops.canMergePhotoOperations(stroke, stroke), false);
    assert.equal(ops.canMergePhotoOperations({ type: "photo.adjust", parameters: {} }, { type: "photo.adjust", parameters: {} }), true);
  });

  it("normalizes stroke points (rounded, clamped, deduplicated, at most 2000)", () => {
    assert.deepEqual(layers.normalizeStrokePoints([[0.123456, 1.2], [0.12346, 1.3], [-1, 0.5]]), [[0.1235, 1], [0, 0.5]]);
    const many = Array.from({ length: 5000 }, (_, i) => [i / 5000, 0.5]);
    const reduced = layers.normalizeStrokePoints(many);
    assert.equal(reduced.length, 2000);
    assert.deepEqual(reduced.at(-1), [0.9998, 0.5]);
  });
});

describe("mask rasterization", () => {
  const plain = (w, h) => rl.bufferMapping(geometry.computeRenderGeometry(state.emptyEditState(), w, h), 1);

  it("maps buffer pixels to the original and back", () => {
    const turned = { ...state.emptyEditState(), rotation: { quarter_turns: 1, angle: 0 }, flip: { horizontal: true, vertical: false } };
    const mapping = rl.bufferMapping(geometry.computeRenderGeometry(turned, 40, 20), 0.5);
    const sx = mapping.origin[0] + 3 * mapping.dx[0] + 7 * mapping.dy[0];
    const sy = mapping.origin[1] + 3 * mapping.dx[1] + 7 * mapping.dy[1];
    const [bx, by] = rl.sourceToBuffer(mapping, sx, sy);
    assert.ok(Math.abs(bx - 3) < 1e-9 && Math.abs(by - 7) < 1e-9);
  });

  it("linear: full at the start, none past the end; invert flips it", () => {
    const mask = { kind: "linear", invert: false, linear: { x1: 0, y1: 0.5, x2: 1, y2: 0.5 }, radial: null, strokes: [] };
    const values = rl.rasterizeMask(mask, 20, 4, plain(20, 4));
    assert.ok(values[0] > 0.95 && values[19] < 0.05 && values[10] > 0.3 && values[10] < 0.7);
    const inverted = rl.rasterizeMask({ ...mask, invert: true }, 20, 4, plain(20, 4));
    assert.ok(Math.abs(inverted[0] + values[0] - 1) < 1e-6);
  });

  it("radial: full inside, none outside, follows a quarter turn", () => {
    const mask = { kind: "radial", invert: false, linear: null, radial: { cx: 0.25, cy: 0.5, rx: 0.2, ry: 0.4, feather: 0 }, strokes: [] };
    const values = rl.rasterizeMask(mask, 40, 20, plain(40, 20));
    assert.equal(values[10 * 40 + 10], 1);
    assert.equal(values[10 * 40 + 35], 0);
    // Turned clockwise, the left of the original is at the top of the buffer (20 wide, 40 high).
    const turned = { ...state.emptyEditState(), rotation: { quarter_turns: 1, angle: 0 } };
    const mapping = rl.bufferMapping(geometry.computeRenderGeometry(turned, 40, 20), 1);
    const rotated = rl.rasterizeMask(mask, 20, 40, mapping);
    assert.equal(rotated[10 * 20 + 10], 1);
    assert.equal(rotated[35 * 20 + 10], 0);
  });

  it("brush: paint adds along the path, erase removes, flow limits", () => {
    const stroke = { mode: "paint", size: 0.1, hardness: 1, flow: 1, points: [[0.1, 0.5], [0.9, 0.5]] };
    const mask = { kind: "brush", invert: false, linear: null, radial: null, strokes: [stroke] };
    const values = rl.rasterizeMask(mask, 100, 50, plain(100, 50));
    assert.ok(values[25 * 100 + 50] > 0.99, "on the path");
    assert.equal(values[5 * 100 + 50], 0, "off the path");
    const erased = rl.rasterizeMask({ ...mask, strokes: [stroke, { ...stroke, mode: "erase", points: [[0.5, 0.5]] }] }, 100, 50, plain(100, 50));
    assert.ok(erased[25 * 100 + 50] < 0.01 && erased[25 * 100 + 20] > 0.99);
    const light = rl.rasterizeMask({ ...mask, strokes: [{ ...stroke, flow: 0.3 }] }, 100, 50, plain(100, 50));
    assert.ok(Math.abs(light[25 * 100 + 50] - 0.3) < 0.01, "one stroke does not build up over itself");
  });
});

describe("layer rendering", () => {
  it("applies the layer's settings through its mask and opacity", () => {
    let edit = apply(state.emptyEditState(), "photo.layer_add", { layer_id: A, name: "Gauche" });
    edit = apply(edit, "photo.layer_update", { layer_id: A, adjust: { exposure: 1 } });
    edit = apply(edit, "photo.layer_mask", { layer_id: A, kind: "radial", radial: { cx: 0.25, cy: 0.5, rx: 0.2, ry: 0.4, feather: 0 } });
    const buf = grey(40, 20);
    const plan = renderBuffer(edit, buf);
    assert.ok(plan.pixelSteps.some((step) => step.id === "layers"));
    assert.ok(at(buf, 10, 10) > 120, `inside brighter: ${at(buf, 10, 10)}`);
    assert.equal(at(buf, 35, 10), 100);

    const half = apply(edit, "photo.layer_update", { layer_id: A, opacity: 0.5 });
    const halfBuf = grey(40, 20);
    renderBuffer(half, halfBuf);
    assert.ok(Math.abs(at(halfBuf, 10, 10) - (100 + at(buf, 10, 10)) / 2) <= 1);
  });

  it("hidden, transparent or neutral layers do nothing", () => {
    let edit = apply(state.emptyEditState(), "photo.layer_add", { layer_id: A, name: "a" });
    assert.equal(state.hasNoEdits(edit), true);
    assert.deepEqual(render.createRenderPlan(edit, { width: 4, height: 4 }).pixelSteps, []);
    edit = apply(edit, "photo.layer_update", { layer_id: A, adjust: { exposure: 1 }, visible: false });
    assert.deepEqual(render.createRenderPlan(edit, { width: 4, height: 4 }).pixelSteps, []);
  });

  it("the mask overlay tints the masked area only", () => {
    let edit = apply(state.emptyEditState(), "photo.layer_add", { layer_id: A, name: "a" });
    edit = apply(edit, "photo.layer_mask", { layer_id: A, kind: "linear", linear: { x1: 0, y1: 0.5, x2: 0.5, y2: 0.5 } });
    const buf = grey(20, 2);
    rl.overlayMask(buf, edit, { geometry: geometry.computeRenderGeometry(edit, 20, 2), scale: 1 }, A);
    assert.ok(buf.data[0] > 150 && buf.data[2] < 90, "red where masked");
    assert.equal(at(buf, 19, 0), 100);
  });
});
