// Unit tests of the colour grading maths (src/lib/color): colour wheels,
// 3D LUTs (.cube parsing, resampling, trilinear application), scopes, and
// the photo.grade / photo.lut operations of the photo studio.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "./support/register-ts-paths.mjs";

const grading = await import("../../src/lib/color/grading.ts");
const scopes = await import("../../src/lib/color/scopes.ts");
const state = await import("../../src/modules/photo-studio/model/state.ts");
const ops = await import("../../src/modules/photo-studio/model/operations.ts");
const render = await import("../../src/modules/photo-studio/model/render.ts");

const wheel = (hue = 0, amount = 0, luminance = 0) => ({ hue, amount, luminance });
const neutral = () => ({ shadows: wheel(), midtones: wheel(), highlights: wheel(), balance: 0 });
const solid = (r, g, b, n = 4) => ({ data: Uint8ClampedArray.from({ length: n * 4 }, (_, i) => [r, g, b, 255][i % 4]), width: n, height: 1 });
const first = (buf) => Array.from(buf.data.slice(0, 3));

function cube(size, transform = (r, g, b) => [r, g, b], header = "") {
  const lines = [header, `LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) lines.push(transform(r / (size - 1), g / (size - 1), b / (size - 1)).map((v) => v.toFixed(6)).join(" "));
  return lines.join("\n");
}

describe("colour wheels", () => {
  it("a neutral grade leaves the pixels unchanged", () => {
    const buf = solid(120, 80, 40);
    grading.applyGrade(buf, neutral());
    assert.deepEqual(first(buf), [120, 80, 40]);
  });

  it("a blue shadow wheel tints dark pixels more than bright ones, keeping their luma", () => {
    const grade = { ...neutral(), shadows: wheel(240, 100) };
    const dark = solid(40, 40, 40);
    const bright = solid(230, 230, 230);
    grading.applyGrade(dark, grade);
    grading.applyGrade(bright, grade);
    const [r, g, b] = first(dark);
    assert.ok(b - r > 20, `dark pixel should turn blue: ${[r, g, b]}`);
    assert.ok(Math.abs(grading.luma(r, g, b) - 40) <= 2);
    const [br, , bb] = first(bright);
    assert.ok(bb - br < 3, `bright pixel barely changes: ${first(bright)}`);
  });

  it("highlight luminance brightens bright pixels only", () => {
    const grade = { ...neutral(), highlights: wheel(0, 0, 100) };
    const dark = solid(20, 20, 20);
    const bright = solid(200, 200, 200);
    grading.applyGrade(dark, grade);
    grading.applyGrade(bright, grade);
    assert.ok(first(bright)[0] > 220);
    assert.ok(first(dark)[0] < 23);
  });

  it("the weights cover the tonal range and the balance moves the split", () => {
    const [s0, , h0] = grading.gradeWeights(0, 0);
    const [, m5] = grading.gradeWeights(0.5, 0);
    const [, , h1] = grading.gradeWeights(1, 0);
    assert.equal(s0, 1);
    assert.equal(h0, 0);
    assert.equal(m5, 1);
    assert.equal(h1, 1);
    assert.ok(grading.gradeWeights(0.6, 100)[2] > grading.gradeWeights(0.6, 0)[2]);
  });
});

describe("3D LUTs", () => {
  it("parses a .cube file, honours the domain and applies it with interpolation", () => {
    const text = cube(5, (r, g, b) => [1 - r, 1 - g, 1 - b], 'TITLE "Invert"\n# comment');
    const { title, lut } = grading.parseCubeLut(text);
    assert.equal(title, "Invert");
    assert.equal(lut.size, 5);
    const buf = solid(10, 128, 250);
    grading.applyLut(buf, lut);
    assert.deepEqual(first(buf).map((v) => Math.round(v / 2)), [245, 127, 5].map((v) => Math.round(v / 2)));
  });

  it("an identity LUT leaves the pixels unchanged and intensity mixes", () => {
    const { lut } = grading.parseCubeLut(cube(9));
    const buf = solid(33, 66, 199);
    grading.applyLut(buf, lut);
    assert.deepEqual(first(buf), [33, 66, 199]);
    const invert = grading.parseCubeLut(cube(2, (r, g, b) => [1 - r, 1 - g, 1 - b])).lut;
    const half = solid(0, 0, 0);
    grading.applyLut(half, invert, 50);
    assert.ok(Math.abs(first(half)[0] - 128) <= 1);
  });

  it("resamples a large table to 17 points and keeps its effect", () => {
    const { lut } = grading.parseCubeLut(cube(33, (r, g, b) => [r * 0.5, g, b]), 17);
    assert.equal(lut.size, 17);
    assert.equal(lut.data.length, 17 ** 3 * 3);
    const buf = solid(200, 100, 50);
    grading.applyLut(buf, lut);
    const [r, g, b] = first(buf);
    assert.ok(Math.abs(r - 100) <= 2 && Math.abs(g - 100) <= 2 && Math.abs(b - 50) <= 2, `${[r, g, b]}`);
  });

  it("refuses 1D tables, a missing size and a wrong number of lines", () => {
    assert.throws(() => grading.parseCubeLut("LUT_1D_SIZE 4\n0 0 0"), grading.LutFormatError);
    assert.throws(() => grading.parseCubeLut("0 0 0\n1 1 1"), /LUT_3D_SIZE/);
    assert.throws(() => grading.parseCubeLut("LUT_3D_SIZE 2\n0 0 0"), /contenir 8 couleurs/);
  });

  it("base64 round trip, and built-in looks are real tables", () => {
    const look = grading.lutFromFunction(17, grading.BUILT_IN_LOOKS.find((l) => l.id === "black-white").transform);
    const back = grading.lutFromBase64(17, grading.lutToBase64(look));
    assert.deepEqual(back.data, look.data);
    const buf = solid(200, 30, 30);
    grading.applyLut(buf, back);
    const [r, g, b] = first(buf);
    assert.ok(Math.abs(r - g) <= 1 && Math.abs(g - b) <= 1, "black and white removes colour");
    assert.equal(grading.lutFromBase64(17, "AAAA"), null);
  });
});

describe("scopes", () => {
  it("histogram counts and clipping", () => {
    const buf = { data: Uint8ClampedArray.from([0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 255, 128, 128, 128, 255]), width: 4, height: 1 };
    const h = scopes.histogram(buf);
    assert.equal(h.total, 4);
    assert.equal(h.luma[128], 2);
    assert.deepEqual(scopes.clipping(h), { shadows: 0.25, highlights: 0.25 });
  });

  it("waveform puts a left-dark right-bright image in the right cells; vectorscope centres grey", () => {
    const buf = { data: Uint8ClampedArray.from([0, 0, 0, 255, 255, 255, 255, 255]), width: 2, height: 1 };
    const wave = scopes.waveform(buf, 2, 4);
    assert.equal(wave[0 * 4 + 0], 1);
    assert.equal(wave[1 * 4 + 3], 1);
    const vec = scopes.vectorscope(solid(128, 128, 128, 1), 8);
    assert.equal(vec[4 * 8 + 4], 1);
  });
});

describe("photo.grade and photo.lut", () => {
  const table = grading.lutToBase64(grading.lutFromFunction(2, (r, g, b) => [r, g, b]));

  it("validates like the backend", () => {
    assert.deepEqual(ops.validatePhotoOperation("photo.grade", { shadows: { hue: 200, amount: 40 } }), []);
    assert.equal(ops.validatePhotoOperation("photo.grade", {}).length, 1);
    assert.equal(ops.validatePhotoOperation("photo.grade", { shadows: { hue: 361 } }).length, 1);
    assert.ok(ops.validatePhotoOperation("photo.grade", { lift: { hue: 1 } }).some((p) => p.includes("lift")));
    assert.deepEqual(ops.validatePhotoOperation("photo.lut", { lut: { name: "A", size: 2, data: table } }), []);
    assert.deepEqual(ops.validatePhotoOperation("photo.lut", { lut: null }), []);
    assert.equal(ops.validatePhotoOperation("photo.lut", { lut: { name: "A", size: 3, data: table } }).length, 1);
    assert.equal(ops.validatePhotoOperation("photo.lut", { intensity: 101 }).length, 1);
  });

  it("diff sends only what changed, apply replays it, merge keeps both wheels", () => {
    const from = state.emptyEditState();
    const to = { ...from, grade: { ...from.grade, shadows: { hue: 200, amount: 30, luminance: 0 } }, lut: { name: "A", size: 2, data: table, intensity: 70 } };
    const operations = ops.diffEditStates(from, to);
    assert.deepEqual(operations, [
      { type: "photo.grade", parameters: { shadows: { hue: 200, amount: 30 } } },
      { type: "photo.lut", parameters: { lut: { name: "A", size: 2, data: table }, intensity: 70 } },
    ]);
    const replayed = operations.reduce((s, op) => ops.applyPhotoOperation(s, op), from);
    assert.ok(state.editStatesEqual(replayed, to));
    const merged = ops.mergePhotoOperations(
      { type: "photo.grade", parameters: { shadows: { hue: 10 } } },
      { type: "photo.grade", parameters: { shadows: { amount: 5 }, highlights: { hue: 30 }, balance: 4 } },
    );
    assert.deepEqual(merged.parameters, { shadows: { hue: 10, amount: 5 }, highlights: { hue: 30 }, balance: 4 });
    const removed = ops.diffEditStates(to, { ...to, lut: { ...state.NO_LUT, intensity: 70 } });
    assert.deepEqual(removed, [{ type: "photo.lut", parameters: { lut: null } }]);
  });

  it("the render plan includes the grade and LUT steps only when they change pixels", () => {
    const edit = state.emptyEditState();
    const ids = (s) => render.createRenderPlan(s, { width: 4, height: 1 }).pixelSteps.map((step) => step.id);
    assert.deepEqual(ids(edit), []);
    const graded = { ...edit, grade: { ...edit.grade, midtones: { hue: 30, amount: 50, luminance: 0 } }, lut: { name: "A", size: 2, data: table, intensity: 100 } };
    assert.deepEqual(ids(graded), ["grade", "lut"]);
    assert.equal(state.hasNoPixelEdits(graded), false);
  });
});
