/**
 * Export of the edited photo (pure part, unit-tested): output size, file name
 * and format. The pixels are rendered on the client from (original, edit
 * state) by the same pipeline as the preview, at full resolution; the
 * original is never changed (the export is a new file).
 */
export type ExportFormat = "image/jpeg" | "image/png";

export interface ExportOptions {
  format: ExportFormat;
  /** JPEG quality 0.5..1 (ignored for PNG). */
  quality: number;
}

export const EXPORT_FORMATS: readonly { value: ExportFormat; label: string; extension: string }[] = [
  { value: "image/jpeg", label: "JPEG", extension: "jpg" },
  { value: "image/png", label: "PNG", extension: "png" },
];

export const DEFAULT_EXPORT: ExportOptions = { format: "image/jpeg", quality: 0.92 };
export const QUALITY_RANGE = { min: 0.5, max: 1, step: 0.01 } as const;

/**
 * Largest canvas the export uses: Safari on iPhone refuses canvases above
 * 16 777 216 pixels (4096 × 4096), and most browsers above 16 384 px a side.
 */
export const MAX_EXPORT_PIXELS = 16_777_216;
export const MAX_EXPORT_EDGE = 16_384;

export interface ExportSize {
  width: number;
  height: number;
  /** Long edge, the value given to the renderer as maxEdge. */
  maxEdge: number;
  /** True when the full resolution had to be reduced to fit the browser's canvas limit. */
  reduced: boolean;
}

/** The export size of an output of width×height source pixels: full resolution unless the browser cannot hold it. */
export function exportSize(width: number, height: number, { maxPixels = MAX_EXPORT_PIXELS, maxEdge = MAX_EXPORT_EDGE } = {}): ExportSize {
  const fullWidth = Math.max(1, Math.round(width));
  const fullHeight = Math.max(1, Math.round(height));
  const scale = Math.min(1, Math.sqrt(maxPixels / (fullWidth * fullHeight)), maxEdge / Math.max(fullWidth, fullHeight));
  if (scale >= 1) return { width: fullWidth, height: fullHeight, maxEdge: Math.max(fullWidth, fullHeight), reduced: false };
  const w = Math.max(1, Math.floor(fullWidth * scale));
  const h = Math.max(1, Math.floor(fullHeight * scale));
  return { width: w, height: h, maxEdge: Math.max(w, h), reduced: true };
}

export function clampQuality(quality: number): number {
  if (!Number.isFinite(quality)) return DEFAULT_EXPORT.quality;
  return Math.round(Math.min(QUALITY_RANGE.max, Math.max(QUALITY_RANGE.min, quality)) * 100) / 100;
}

/** "Lisbon at night" + JPEG -> "lisbon-at-night-edited.jpg" (ASCII, safe on every system). */
export function exportFilename(name: string, format: ExportFormat): string {
  const extension = EXPORT_FORMATS.find((entry) => entry.value === format)?.extension ?? "jpg";
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "photo";
  return `${base}-edited.${extension}`;
}
