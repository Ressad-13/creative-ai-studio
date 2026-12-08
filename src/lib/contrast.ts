/**
 * WCAG 2.x contrast helpers, used by the design-token tests and the /design
 * page. Dependency-free.
 */
export type Rgb = readonly [number, number, number];

/** Parses #rgb, #rrggbb and rgb(r g b) / rgb(r, g, b) (alpha ignored). Null if unsupported. */
export function parseColor(value: string): Rgb | null {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(text);
  if (hex) {
    const digits = hex[1].length === 3 ? [...hex[1]].map((d) => d + d).join("") : hex[1];
    return [0, 2, 4].map((i) => parseInt(digits.slice(i, i + 2), 16)) as unknown as Rgb;
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/.exec(text);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  return null;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** Contrast ratio between two colors, from 1 to 21. */
export function contrastRatio(a: Rgb | string, b: Rgb | string): number {
  const ca = typeof a === "string" ? parseColor(a) : a;
  const cb = typeof b === "string" ? parseColor(b) : b;
  if (!ca || !cb) throw new Error(`Unsupported color: ${String(ca ? b : a)}`);
  const [hi, lo] = [relativeLuminance(ca), relativeLuminance(cb)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** Composites a foreground color with opacity over an opaque background. */
export function mix(foreground: Rgb, background: Rgb, alpha: number): Rgb {
  return foreground.map((value, i) => Math.round(value * alpha + background[i] * (1 - alpha))) as unknown as Rgb;
}

/** WCAG AA minimum: 4.5 for body text, 3 for large text and UI components. */
export function meetsAA(ratio: number, kind: "text" | "large" | "ui" = "text"): boolean {
  return ratio >= (kind === "text" ? 4.5 : 3);
}
