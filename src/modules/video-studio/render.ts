import { applyLut, lutFromBase64, type Lut3d } from "@/lib/color/grading";
import { cssFilter, gradePixels, isNeutralGrade, temperatureColor } from "./model/effects";
import type { Frame, VideoLayer } from "./model/compose";
import type { TextLayer } from "./model/timeline";

/**
 * Draws a composed frame (model/compose.ts) on a 2D canvas: the picture
 * layers fitted into the frame with their keyframed scale, position and
 * opacity, their colour grading and fades, then the text layers. Used by the
 * preview and by the export, so that what is exported is what was previewed.
 */
export interface LayerSource {
  image: CanvasImageSource;
  width: number;
  height: number;
}

export interface DrawOptions {
  width: number;
  height: number;
  /** The picture of a clip at its current time, or null when it is not ready (drawn as nothing). */
  sourceFor: (layer: VideoLayer) => LayerSource | null;
  /** An offscreen canvas of the same size, for graded layers. */
  scratch: HTMLCanvasElement | OffscreenCanvas;
  /** CanvasRenderingContext2D.filter is applied (else grading is done on the pixels). */
  filterSupported: boolean;
}

type Context2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

let filterSupport: boolean | null = null;

/** Whether this browser applies CanvasRenderingContext2D.filter (Safari did not for a long time). */
export function canvasFilterSupported(): boolean {
  if (filterSupport !== null) return filterSupport;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx || typeof ctx.filter !== "string") return (filterSupport = false);
    ctx.fillStyle = "rgb(100, 100, 100)";
    ctx.filter = "brightness(2)";
    ctx.fillRect(0, 0, 1, 1);
    filterSupport = ctx.getImageData(0, 0, 1, 1).data[0] > 150;
  } catch {
    filterSupport = false;
  }
  return filterSupport;
}

/** Rectangle of a source fitted (contain) in the frame, then scaled and offset. */
export function layerRect(layer: Pick<VideoLayer, "scale" | "x" | "y">, source: { width: number; height: number }, width: number, height: number) {
  const fit = Math.min(width / Math.max(1, source.width), height / Math.max(1, source.height));
  const w = source.width * fit * layer.scale;
  const h = source.height * fit * layer.scale;
  const cx = width / 2 + layer.x * width;
  const cy = height / 2 + layer.y * height;
  return { x: cx - w / 2, y: cy - h / 2, width: w, height: h };
}

export function drawFrame(ctx: Context2D, frame: Frame, options: DrawOptions): void {
  const { width, height } = options;
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, width, height);
  for (const layer of frame.layers) drawLayer(ctx, layer, options);
  ctx.restore();
  for (const text of frame.texts) drawText(ctx, text, width, height);
}

/** Decoded clip LUTs by their base64 text (decoded once, not per frame). */
const decodedLooks = new Map<string, Lut3d | null>();

export function lookTable(look: VideoLayer["look"] | undefined): Lut3d | null {
  if (!look || look.data === null || look.intensity <= 0) return null;
  const key = `${look.size}:${look.data}`;
  if (!decodedLooks.has(key)) {
    if (decodedLooks.size > 16) decodedLooks.clear();
    decodedLooks.set(key, lutFromBase64(look.size, look.data));
  }
  return decodedLooks.get(key) ?? null;
}

function drawLayer(ctx: Context2D, layer: VideoLayer, options: DrawOptions) {
  if (layer.opacity <= 0) return;
  const source = options.sourceFor(layer);
  if (!source) return;
  const rect = layerRect(layer, source, options.width, options.height);
  const lut = lookTable(layer.look);
  const plain = isNeutralGrade(layer.grade) && layer.black <= 0 && !lut;
  if (plain) {
    ctx.globalAlpha = layer.opacity;
    ctx.drawImage(source.image, rect.x, rect.y, rect.width, rect.height);
    ctx.globalAlpha = 1;
    return;
  }
  const scratch = options.scratch;
  const sctx = scratch.getContext("2d", { willReadFrequently: !options.filterSupported }) as Context2D | null;
  if (!sctx) return;
  sctx.save();
  sctx.globalCompositeOperation = "source-over";
  sctx.globalAlpha = 1;
  sctx.clearRect(0, 0, options.width, options.height);
  const filter = cssFilter(layer.grade);
  if (options.filterSupported && filter !== "none") sctx.filter = filter;
  sctx.drawImage(source.image, rect.x, rect.y, rect.width, rect.height);
  sctx.filter = "none";
  const box = {
    x: Math.max(0, Math.floor(rect.x)),
    y: Math.max(0, Math.floor(rect.y)),
    width: Math.min(options.width, Math.ceil(rect.x + rect.width)) - Math.max(0, Math.floor(rect.x)),
    height: Math.min(options.height, Math.ceil(rect.y + rect.height)) - Math.max(0, Math.floor(rect.y)),
  };
  if (box.width > 0 && box.height > 0) {
    if (!options.filterSupported && !isNeutralGrade(layer.grade)) {
      // A canvas the browser considers cross-origin (tainted) cannot be read: the frame is then
      // drawn without the grade instead of failing the whole preview.
      try {
        const pixels = sctx.getImageData(box.x, box.y, box.width, box.height);
        gradePixels(pixels.data, layer.grade);
        sctx.putImageData(pixels, box.x, box.y);
      } catch {
        /* ungraded frame */
      }
    } else {
      const tint = temperatureColor(layer.grade);
      if (tint) {
        sctx.globalCompositeOperation = "multiply";
        sctx.fillStyle = tint;
        sctx.fillRect(rect.x, rect.y, rect.width, rect.height);
      }
    }
    if (lut) {
      // The LUT works on the pixels (after the grade). A tainted canvas cannot be read: the frame
      // is then drawn without the look instead of failing the preview.
      try {
        const pixels = sctx.getImageData(box.x, box.y, box.width, box.height);
        applyLut(pixels, lut, layer.look.intensity);
        sctx.putImageData(pixels, box.x, box.y);
      } catch {
        /* frame without the look */
      }
    }
    if (layer.black > 0) {
      sctx.globalCompositeOperation = "source-atop";
      sctx.globalAlpha = layer.black;
      sctx.fillStyle = "#000";
      sctx.fillRect(rect.x, rect.y, rect.width, rect.height);
    }
  }
  sctx.restore();
  ctx.globalAlpha = layer.opacity;
  ctx.drawImage(scratch, 0, 0);
  ctx.globalAlpha = 1;
}

/**
 * Lines of a text wrapped to `maxWidth` (explicit line breaks kept; a word
 * longer than the width stays on its own line).
 */
export function wrapLines(text: string, maxWidth: number, measure: (value: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = words[0];
    for (const word of words.slice(1)) {
      const candidate = `${line} ${word}`;
      if (measure(candidate) <= maxWidth) line = candidate;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** "#RRGGBBAA" -> "rgba(...)" for the canvas (also accepts "#RRGGBB"). */
export function cssColor(hex: string): string {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  const a = value.length === 8 ? parseInt(value.slice(6, 8), 16) / 255 : 1;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

export function textFont(text: Pick<TextLayer, "size" | "bold" | "italic">, height: number): { font: string; px: number } {
  const px = Math.max(4, (text.size * height) / 1080);
  return { px, font: `${text.italic ? "italic " : ""}${text.bold ? 700 : 400} ${px}px Inter, "Helvetica Neue", Arial, sans-serif` };
}

export function drawText(ctx: Context2D, text: TextLayer, width: number, height: number): void {
  const { font, px } = textFont(text, height);
  ctx.save();
  ctx.font = font;
  ctx.textBaseline = "middle";
  const maxWidth = width * 0.9;
  const lines = wrapLines(text.text, maxWidth, (value) => ctx.measureText(value).width);
  const lineHeight = px * 1.25;
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width), 0);
  const pad = px * 0.35;
  const blockHeight = lines.length * lineHeight;
  const cx = text.x * width;
  const top = Math.min(Math.max(text.y * height - blockHeight / 2, pad), height - blockHeight - pad);
  const anchor = text.align === "left" ? cx - widest / 2 : text.align === "right" ? cx + widest / 2 : cx;
  ctx.textAlign = text.align;
  if (text.background) {
    ctx.fillStyle = cssColor(text.background);
    lines.forEach((line, index) => {
      if (!line) return;
      const w = ctx.measureText(line).width;
      const left = text.align === "left" ? anchor : text.align === "right" ? anchor - w : anchor - w / 2;
      ctx.fillRect(left - pad, top + index * lineHeight, w + pad * 2, lineHeight);
    });
  } else {
    // A soft shadow keeps a title readable on any picture.
    ctx.shadowColor = "rgba(0, 0, 0, 0.6)";
    ctx.shadowBlur = px * 0.15;
    ctx.shadowOffsetY = px * 0.04;
  }
  ctx.fillStyle = cssColor(text.color);
  lines.forEach((line, index) => ctx.fillText(line, anchor, top + index * lineHeight + lineHeight / 2));
  ctx.restore();
}
