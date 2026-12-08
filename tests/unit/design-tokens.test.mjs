// WCAG AA contrast of the design tokens in src/app/globals.css, in both themes,
// plus unit tests of src/lib/contrast.ts.
import "./support/register-ts-paths.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { contrastRatio, meetsAA, mix, parseColor } from "../../src/lib/contrast.ts";
import { THEME_CANVAS } from "../../src/lib/theme.ts";

const css = readFileSync(new URL("../../src/app/globals.css", import.meta.url), "utf8");

function tokens(selector) {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, `block ${selector} not found`);
  const body = css.slice(start, css.indexOf("}", start));
  return Object.fromEntries([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

const themes = { dark: tokens('[data-theme="dark"]'), light: tokens('[data-theme="light"]') };

/** Body text pairs (4.5:1). Backgrounds: the opaque surfaces text sits on. */
const surfaces = ["canvas", "surface", "surface-raised", "surface-hover"];
const textTokens = ["fg", "fg-muted", "fg-subtle", "accent", "accent-fg", "success", "warning", "danger", "info"];

describe("contrast helpers", () => {
  it("parses colors and computes known ratios", () => {
    assert.deepEqual(parseColor("#fff"), [255, 255, 255]);
    assert.deepEqual(parseColor("rgb(1 2 3 / 0.5)"), [1, 2, 3]);
    assert.equal(parseColor("hsl(1 2 3)"), null);
    assert.equal(Math.round(contrastRatio("#000000", "#ffffff") * 10) / 10, 21);
    assert.equal(contrastRatio("#777777", "#777777"), 1);
    assert.deepEqual(mix([255, 255, 255], [0, 0, 0], 0.5), [128, 128, 128]);
    assert.equal(meetsAA(4.5), true);
    assert.equal(meetsAA(4.4), false);
    assert.equal(meetsAA(3, "ui"), true);
  });
});

for (const [name, t] of Object.entries(themes)) {
  describe(`${name} theme tokens (WCAG AA)`, () => {
    it("the canvas matches the theme-color constant", () => {
      assert.equal(t.canvas, THEME_CANVAS[name]);
    });

    for (const text of textTokens) {
      it(`${text} is readable on every surface`, () => {
        for (const surface of surfaces) {
          const ratio = contrastRatio(t[text], t[surface]);
          assert.ok(meetsAA(ratio), `${text} on ${surface}: ${ratio.toFixed(2)}`);
        }
      });
    }

    it("accent-contrast on accent (primary buttons) and danger buttons", () => {
      assert.ok(meetsAA(contrastRatio(t["accent-contrast"], t.accent)), "accent-contrast on accent");
      assert.ok(meetsAA(contrastRatio(t["accent-contrast"], t["accent-hover"])), "accent-contrast on accent-hover");
      assert.ok(meetsAA(contrastRatio(t["accent-contrast"], t.danger)), "accent-contrast on danger");
    });

    it("tinted status pills (tone at 10 % over the surface) keep their text readable", () => {
      for (const tone of ["success", "warning", "danger", "info"]) {
        const background = mix(parseColor(t[tone]), parseColor(t.surface), 0.1);
        const ratio = contrastRatio(t[tone], background);
        assert.ok(meetsAA(ratio), `${tone} pill: ${ratio.toFixed(2)}`);
      }
    });

    it("the focus ring and the accent stand out from the surfaces (3:1, non-text)", () => {
      for (const surface of ["canvas", "surface", "surface-raised"]) {
        assert.ok(meetsAA(contrastRatio(t["focus-ring"], t[surface]), "ui"), `focus-ring on ${surface}`);
        assert.ok(meetsAA(contrastRatio(t.accent, t[surface]), "ui"), `accent on ${surface}`);
      }
    });
  });
}
