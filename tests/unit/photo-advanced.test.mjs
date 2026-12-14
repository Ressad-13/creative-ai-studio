// Unit tests for the advanced photo adjustments: operation registry
// (photo.curves, photo.levels, photo.hsl, photo.detail, photo.vignette;
// validation identical to backend/app/schemas/operations_photo.py, apply,
// diff, merge) and their pixel steps on real RGBA buffers.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const state = await import("../../src/modules/photo-studio/model/state.ts");
const ops = await import("../../src/modules/photo-studio/model/operations.ts");
const render = await import("../../src/modules/photo-studio/model/render.ts");
const adv = await import("../../src/modules/photo-studio/model/render-advanced.ts");

/** A width×height buffer filled by fill(x, y) -> [r, g, b]. */
function buffer(width, height, fill) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = fill(x, y);
      data.set([r, g, b, 255], (y * width + x) * 4);
    }
  }
  return { data, width, height };
}

const pixel = (buf, x, y) => Array.from(buf.data.slice((y * buf.width + x) * 4, (y * buf.width + x) * 4 + 3));

function renderState(edit, buf) {
  const plan = render.createRenderPlan(edit, buf);
  render.applyPixelSteps(buf, edit, plan.pixelSteps);
  return plan;
}

const withState = (patch) => ({ ...state.emptyEditState(), ...patch });

describe("advanced operations: validation (same rules as the backend)", () => {
  it("accepts valid parameters", () => {
    assert.deepEqual(ops.validatePhotoOperation("photo.curves", { rgb: [[0, 0], [128, 150], [255, 255]] }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.levels", { black: 10, white: 245, gamma: 1.2 }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.levels", { black: 0, white: 1, gamma: 9.99, output_black: 20, output_white: 200 }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.hsl", { red: { hue: 10 }, blue: { saturation: -100, luminance: 100 } }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.detail", { sharpness: 40 }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.vignette", { amount: -30, roundness: 50 }), []);
  });

  it("refuses what the backend refuses", () => {
    const invalid = [
      ["photo.curves", {}],
      ["photo.curves", { rgb: [[0, 0]] }],
      ["photo.curves", { rgb: [[0, 0], [0, 10]] }],
      ["photo.curves", { rgb: [[10, 0], [5, 10]] }],
      ["photo.curves", { rgb: [[0, 0], [256, 10]] }],
      ["photo.curves", { rgb: [[0, 0], [255, 1.5]] }],
      ["photo.curves", { rgb: Array.from({ length: 17 }, (_, i) => [i, i]) }],
      ["photo.curves", { alpha: [[0, 0], [255, 255]] }],
      ["photo.levels", { black: 10, white: 10, gamma: 1 }],
      ["photo.levels", { black: 10, white: 200 }],
      ["photo.levels", { black: 0, white: 255, gamma: 0.05 }],
      ["photo.levels", { black: 0.5, white: 255, gamma: 1 }],
      ["photo.hsl", {}],
      ["photo.hsl", { red: {} }],
      ["photo.hsl", { red: { hue: 101 } }],
      ["photo.hsl", { pink: { hue: 1 } }],
      ["photo.hsl", { red: { value: 1 } }],
      ["photo.detail", { sharpness: -1 }],
      ["photo.detail", { clarity: 101 }],
      ["photo.vignette", { amount: -101 }],
      ["photo.vignette", { roundness: true }],
    ];
    for (const [type, parameters] of invalid) {
      assert.notDeepEqual(ops.validatePhotoOperation(type, parameters), [], `${type} ${JSON.stringify(parameters)}`);
    }
  });
});

describe("advanced operations: apply, diff and merge", () => {
  it("diffs only what changed and applies it back", () => {
    const from = state.emptyEditState();
    const to = structuredClone(from);
    to.curves.red = [[0, 20], [128, 140], [255, 255]];
    to.levels = { black: 10, white: 240, gamma: 1.25, output_black: 0, output_white: 255 };
    to.hsl.blue.saturation = -40;
    to.detail.clarity = 30;
    to.vignette.amount = -25;
    const operations = ops.diffEditStates(from, to);
    assert.deepEqual(
      operations.map((operation) => operation.type),
      ["photo.curves", "photo.levels", "photo.hsl", "photo.detail", "photo.vignette"],
    );
    assert.deepEqual(operations[0].parameters, { red: [[0, 20], [128, 140], [255, 255]] });
    assert.deepEqual(operations[2].parameters, { blue: { saturation: -40 } });
    assert.deepEqual(operations[3].parameters, { clarity: 30 });
    for (const operation of operations) assert.deepEqual(ops.validatePhotoOperation(operation.type, operation.parameters), []);
    const replayed = operations.reduce((current, operation) => ops.applyPhotoOperation(current, operation), from);
    assert.equal(state.editStatesEqual(replayed, to), true);
  });

  it("levels replace the whole setting; outputs default when omitted", () => {
    const edited = ops.applyPhotoOperation(withState({ levels: { black: 5, white: 200, gamma: 2, output_black: 30, output_white: 220 } }), {
      type: "photo.levels",
      parameters: { black: 12, white: 230, gamma: 0.8 },
    });
    assert.deepEqual(edited.levels, { black: 12, white: 230, gamma: 0.8, output_black: 0, output_white: 255 });
  });

  it("merges hsl per range and per field; normalizes curves", () => {
    const merged = ops.mergePhotoOperations(
      { type: "photo.hsl", parameters: { red: { hue: 10, saturation: 5 } } },
      { type: "photo.hsl", parameters: { red: { saturation: -5 }, blue: { luminance: 3 } } },
    );
    assert.deepEqual(merged.parameters, { red: { hue: 10, saturation: -5 }, blue: { luminance: 3 } });
    assert.deepEqual(ops.normalizeCurve([[255.4, 300], [10.2, -4], [10.4, 9]]), [[10, 0], [255, 255]]);
  });

  it("describes the operations for the history", () => {
    assert.equal(ops.describePhotoOperation({ type: "photo.curves", parameters: { rgb: [[0, 0], [255, 255]], blue: [[0, 0], [255, 255]] } }), "Curves (RGB, Blue)");
    assert.equal(ops.describePhotoOperation({ type: "photo.hsl", parameters: { blue: { saturation: -40 } } }), "Blue saturation -40");
    assert.equal(ops.describePhotoOperation({ type: "photo.detail", parameters: { sharpness: 40 } }), "Sharpness 40");
    assert.equal(ops.describePhotoOperation({ type: "photo.levels", parameters: { black: 10, white: 240, gamma: 1.2 } }), "Levels 10–240, gamma 1.20");
  });
});

describe("pixel steps: neutral settings leave the pixels unchanged", () => {
  it("skips every advanced step for the neutral state", () => {
    const plan = render.createRenderPlan(state.emptyEditState(), { width: 10, height: 10 });
    assert.deepEqual(plan.pixelSteps, []);
    // vignette midpoint/feather alone do nothing without an amount
    const shaped = withState({ vignette: { amount: 0, midpoint: 10, feather: 90, roundness: 100 } });
    assert.deepEqual(render.createRenderPlan(shaped, { width: 10, height: 10 }).pixelSteps, []);
  });

  it("identity tables are exact", () => {
    const identity = adv.curveLut([[0, 0], [255, 255]]);
    const levels = adv.levelsLut(state.NEUTRAL_LEVELS);
    for (let i = 0; i < 256; i++) {
      assert.equal(identity[i], i);
      assert.equal(levels[i], i);
    }
  });
});

describe("pixel steps: curves and levels", () => {
  it("curves pass through their points, stay monotone and flat outside", () => {
    const table = adv.curveLut([[30, 10], [128, 180], [220, 240]]);
    assert.equal(table[0], 10);
    assert.equal(table[30], 10);
    assert.equal(table[128], 180);
    assert.equal(table[220], 240);
    assert.equal(table[255], 240);
    for (let i = 1; i < 256; i++) assert.ok(table[i] >= table[i - 1], `monotone at ${i}`);
    const inverted = adv.curveLut([[0, 255], [255, 0]]);
    assert.equal(inverted[0], 255);
    assert.equal(inverted[255], 0);
  });

  it("a channel curve then the RGB curve", () => {
    const curves = state.identityCurves();
    curves.red = [[0, 0], [255, 128]];
    curves.rgb = [[0, 0], [128, 255], [255, 255]];
    const [red, green] = adv.curvesLuts(curves);
    assert.equal(red[255], 255); // 255 -> 128 (red) -> 255 (rgb)
    assert.equal(green[64] > 64, true);
    const buf = buffer(1, 1, () => [200, 100, 50]);
    renderState(withState({ curves }), buf);
    const [r, g, b] = pixel(buf, 0, 0);
    assert.ok(r > 150 && g > 150 && b > 80, `${r},${g},${b}`);
  });

  it("levels stretch the input range and apply gamma and the output range", () => {
    assert.equal(adv.levelsValue(20, { black: 20, white: 220, gamma: 1, output_black: 0, output_white: 255 }), 0);
    assert.equal(adv.levelsValue(220, { black: 20, white: 220, gamma: 1, output_black: 0, output_white: 255 }), 255);
    assert.equal(Math.round(adv.levelsValue(120, { black: 20, white: 220, gamma: 1, output_black: 0, output_white: 255 })), 128);
    assert.ok(adv.levelsValue(128, { black: 0, white: 255, gamma: 2, output_black: 0, output_white: 255 }) > 170);
    assert.equal(adv.levelsValue(255, { black: 0, white: 255, gamma: 1, output_black: 10, output_white: 200 }), 200);
    const buf = buffer(2, 1, (x) => (x === 0 ? [20, 20, 20] : [220, 220, 220]));
    renderState(withState({ levels: { black: 20, white: 220, gamma: 1, output_black: 0, output_white: 255 } }), buf);
    assert.deepEqual(pixel(buf, 0, 0), [0, 0, 0]);
    assert.deepEqual(pixel(buf, 1, 0), [255, 255, 255]);
  });
});

describe("pixel steps: colour mixer", () => {
  it("hue weights add up to 1 around the wheel and peak at each centre", () => {
    for (let hue = 0; hue < 360; hue += 7) {
      const total = Object.values(adv.hueWeights(hue)).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(total - 1) < 1e-9, `hue ${hue}`);
    }
    for (const [name, centre] of Object.entries(adv.HSL_RANGE_HUES)) assert.ok(Math.abs(adv.hueWeights(centre)[name] - 1) < 1e-9);
  });

  it("acts on the chosen hues only and never on greys", () => {
    const hsl = state.neutralHsl();
    hsl.red.saturation = -100;
    hsl.blue.luminance = -100;
    const buf = buffer(3, 1, (x) => [[220, 30, 30], [30, 30, 220], [128, 128, 128]][x]);
    renderState(withState({ hsl }), buf);
    const [r, g, b] = pixel(buf, 0, 0);
    assert.ok(Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1, `red desaturated to grey: ${r},${g},${b}`);
    const blue = pixel(buf, 1, 0);
    assert.ok(blue[2] < 220 && blue[2] > blue[0], `blue darker but still blue: ${blue}`);
    assert.deepEqual(pixel(buf, 2, 0), [128, 128, 128]);
  });

  it("shifts the hue of a range", () => {
    const hsl = state.neutralHsl();
    hsl.red.hue = 100; // towards orange (+30°)
    const buf = buffer(1, 1, () => [220, 30, 30]);
    renderState(withState({ hsl }), buf);
    const [r, g, b] = pixel(buf, 0, 0);
    assert.ok(g > 100 && r > g && b < 40, `${r},${g},${b}`);
  });
});

describe("pixel steps: detail and vignette", () => {
  const edge = () => buffer(16, 4, (x) => (x < 8 ? [100, 100, 100] : [150, 150, 150]));

  it("sharpness increases the contrast across an edge, flat areas stay flat", () => {
    const buf = edge();
    renderState(withState({ detail: { sharpness: 100, clarity: 0 } }), buf);
    assert.ok(pixel(buf, 7, 1)[0] < 100, `dark side darker: ${pixel(buf, 7, 1)}`);
    assert.ok(pixel(buf, 8, 1)[0] > 150, `light side lighter: ${pixel(buf, 8, 1)}`);
    assert.deepEqual(pixel(buf, 1, 1), [100, 100, 100]);
    assert.deepEqual(pixel(buf, 14, 1), [150, 150, 150]);
  });

  it("negative clarity softens an edge, positive clarity strengthens it", () => {
    const softened = edge();
    renderState(withState({ detail: { sharpness: 0, clarity: -100 } }), softened);
    assert.ok(pixel(softened, 7, 1)[0] > 100);
    const stronger = edge();
    renderState(withState({ detail: { sharpness: 0, clarity: 100 } }), stronger);
    assert.ok(pixel(stronger, 7, 1)[0] < 100);
    assert.equal(adv.clarityRadius(1000, 500), 10);
  });

  it("blur keeps a constant image constant", () => {
    const flat = new Float32Array(25).fill(42);
    const blurred = adv.blurChannel(flat, 5, 5, 2);
    for (const value of blurred) assert.ok(Math.abs(value - 42) < 1e-4);
  });

  it("a negative vignette darkens the corners and leaves the centre", () => {
    const buf = buffer(41, 41, () => [200, 200, 200]);
    renderState(withState({ vignette: { amount: -100, midpoint: 50, feather: 50, roundness: 0 } }), buf);
    assert.deepEqual(pixel(buf, 20, 20), [200, 200, 200]);
    assert.ok(pixel(buf, 0, 0)[0] < 60, `corner ${pixel(buf, 0, 0)}`);
    assert.ok(adv.vignetteStrength(0, 0, 41, 41, { amount: -100, midpoint: 0, feather: 0, roundness: 0 }) > 0.99);
  });

  it("a positive vignette lightens the corners", () => {
    const buf = buffer(21, 21, () => [50, 50, 50]);
    renderState(withState({ vignette: { amount: 100, midpoint: 0, feather: 50, roundness: 100 } }), buf);
    assert.ok(pixel(buf, 0, 0)[0] > 200);
    assert.deepEqual(pixel(buf, 10, 10), [50, 50, 50]);
  });
});
