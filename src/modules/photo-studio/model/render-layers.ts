import { outputToSource, type RenderGeometry } from "./geometry";
import type { PixelBuffer, RenderContext, RenderStep } from "./render";
import { layerHasEffect, type PhotoEditState, type PhotoLayer, type PhotoLayerMask } from "./state";

/**
 * Adjustment layers (pure, unit-tested): each visible layer renders its own
 * sliders on a copy of the image and is blended back through its mask times
 * its opacity, bottom layer first. Masks are stored in the original's
 * normalized coordinates and rasterized here in buffer pixels through the
 * render geometry, so they follow crop, rotation and flips.
 */

/** Affine map from buffer pixels to original pixels: source = origin + x * dx + y * dy. */
export interface BufferMapping {
  origin: [number, number];
  dx: [number, number];
  dy: [number, number];
  /** Original size in pixels. */
  source: { width: number; height: number };
  /** Buffer pixels per original pixel (preview scale × straighten fill). */
  scale: number;
}

export function bufferMapping(geometry: RenderGeometry, scale: number): BufferMapping {
  // Pixel centres: buffer pixel x covers output [x, x + 1) / scale.
  const at = (x: number, y: number) => outputToSource(geometry, (x + 0.5) / scale, (y + 0.5) / scale);
  const o = at(0, 0);
  const ax = at(1, 0);
  const ay = at(0, 1);
  return {
    origin: [o.x, o.y],
    dx: [ax.x - o.x, ax.y - o.y],
    dy: [ay.x - o.x, ay.y - o.y],
    source: geometry.source,
    scale: scale * geometry.fillScale,
  };
}

/** The buffer pixel (fractional) showing original pixel (sx, sy): the inverse of the mapping. */
export function sourceToBuffer(mapping: BufferMapping, sx: number, sy: number): [number, number] {
  const [a, c] = mapping.dx;
  const [b, d] = mapping.dy;
  const det = a * d - b * c;
  const rx = sx - mapping.origin[0];
  const ry = sy - mapping.origin[1];
  return [(d * rx - b * ry) / det, (-c * rx + a * ry) / det];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Paints the brush strokes into `mask` (0..1), in order: paint adds, erase removes. */
function rasterizeStrokes(mask: Float32Array, width: number, height: number, strokes: PhotoLayerMask["strokes"], mapping: BufferMapping) {
  const long = Math.max(mapping.source.width, mapping.source.height);
  const stroke = new Float32Array(width * height);
  for (const { mode, size, hardness, flow, points } of strokes) {
    const radius = Math.max(0.5, (size * long * mapping.scale) / 2);
    const inner = radius * Math.min(0.999, Math.max(0, hardness));
    const centres = points.map((point) => sourceToBuffer(mapping, point[0] * mapping.source.width, point[1] * mapping.source.height));
    // Stamps every quarter radius along the path.
    const stamps: [number, number][] = [centres[0]];
    for (let i = 1; i < centres.length; i++) {
      const [x0, y0] = centres[i - 1];
      const [x1, y1] = centres[i];
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(0.5, radius / 4)));
      for (let s = 1; s <= steps; s++) stamps.push([x0 + ((x1 - x0) * s) / steps, y0 + ((y1 - y0) * s) / steps]);
    }
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    for (const [cx, cy] of stamps) {
      const x0 = Math.max(0, Math.floor(cx - radius));
      const x1 = Math.min(width - 1, Math.ceil(cx + radius));
      const y0 = Math.max(0, Math.floor(cy - radius));
      const y1 = Math.min(height - 1, Math.ceil(cy + radius));
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
          if (d >= radius) continue;
          const a = flow * (1 - smoothstep(inner, radius, d));
          const i = y * width + x;
          if (a > stroke[i]) stroke[i] = a; // one stroke never builds up over itself
        }
      }
      minX = Math.min(minX, x0);
      minY = Math.min(minY, y0);
      maxX = Math.max(maxX, x1);
      maxY = Math.max(maxY, y1);
    }
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const i = y * width + x;
        const a = stroke[i];
        if (a === 0) continue;
        mask[i] = mode === "paint" ? mask[i] + (1 - mask[i]) * a : mask[i] * (1 - a);
        stroke[i] = 0;
      }
    }
  }
}

/** The mask of a layer (0..1 per buffer pixel). */
export function rasterizeMask(mask: PhotoLayerMask, width: number, height: number, mapping: BufferMapping): Float32Array {
  const values = new Float32Array(width * height);
  const { width: sw, height: sh } = mapping.source;
  if (mask.kind === "full") values.fill(1);
  else if (mask.kind === "brush") rasterizeStrokes(values, width, height, mask.strokes, mapping);
  else if (mask.kind === "linear" && mask.linear) {
    const { x1, y1, x2, y2 } = mask.linear;
    const ax = x1 * sw;
    const ay = y1 * sh;
    const vx = x2 * sw - ax;
    const vy = y2 * sh - ay;
    const length2 = vx * vx + vy * vy || 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const sx = mapping.origin[0] + x * mapping.dx[0] + y * mapping.dy[0];
        const sy = mapping.origin[1] + x * mapping.dx[1] + y * mapping.dy[1];
        const t = ((sx - ax) * vx + (sy - ay) * vy) / length2;
        values[y * width + x] = 1 - smoothstep(0, 1, t);
      }
    }
  } else if (mask.kind === "radial" && mask.radial) {
    const { cx, cy, rx, ry, feather } = mask.radial;
    const inner = 1 - Math.min(1, Math.max(0, feather / 100));
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const sx = mapping.origin[0] + x * mapping.dx[0] + y * mapping.dy[0];
        const sy = mapping.origin[1] + x * mapping.dx[1] + y * mapping.dy[1];
        const d = Math.hypot((sx / sw - cx) / rx, (sy / sh - cy) / ry);
        values[y * width + x] = 1 - smoothstep(inner, 1, d);
      }
    }
  }
  if (mask.invert) for (let i = 0; i < values.length; i++) values[i] = 1 - values[i];
  return values;
}

function contextMapping(buffer: PixelBuffer, context: RenderContext): BufferMapping {
  return bufferMapping(context.geometry, context.scale);
}

/**
 * The layers step. `adjustSteps` gives the steps that render a layer's
 * sliders (exposure/white balance, tone, colour), passed lazily to avoid an
 * import cycle with render.ts.
 */
export function createLayersStep(adjustSteps: () => readonly RenderStep[]): RenderStep {
  return {
    id: "layers",
    label: "Calques de réglage",
    isIdentity: (state) => !state.layers.some(layerHasEffect),
    prepare: (state, context) => (buffer) => {
      let mapping: BufferMapping | null = null;
      for (const layer of state.layers) {
        if (!layerHasEffect(layer)) continue;
        mapping ??= contextMapping(buffer, context);
        applyLayer(buffer, state, layer, mapping, context, adjustSteps());
      }
    },
  };
}

function applyLayer(buffer: PixelBuffer, state: PhotoEditState, layer: PhotoLayer, mapping: BufferMapping, context: RenderContext, steps: readonly RenderStep[]) {
  const mask = rasterizeMask(layer.mask, buffer.width, buffer.height, mapping);
  const adjusted: PixelBuffer = { data: Uint8ClampedArray.from(buffer.data), width: buffer.width, height: buffer.height };
  const layerState: PhotoEditState = { ...state, adjust: layer.adjust };
  for (const step of steps) if (!step.isIdentity(layerState)) step.prepare(layerState, context)(adjusted);
  const { data } = buffer;
  const opacity = layer.opacity;
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    const a = mask[p] * opacity;
    if (a === 0) continue;
    data[i] += (adjusted.data[i] - data[i]) * a;
    data[i + 1] += (adjusted.data[i + 1] - data[i + 1]) * a;
    data[i + 2] += (adjusted.data[i + 2] - data[i + 2]) * a;
  }
}

/** Shows a layer's mask over the image in translucent red (editing aid, never exported). */
export function overlayMask(buffer: PixelBuffer, state: PhotoEditState, context: RenderContext, layerId: string): void {
  const layer = state.layers.find((item) => item.id === layerId);
  if (!layer) return;
  const mask = rasterizeMask(layer.mask, buffer.width, buffer.height, contextMapping(buffer, context));
  const { data } = buffer;
  for (let p = 0, i = 0; p < mask.length; p++, i += 4) {
    const a = mask[p] * 0.5;
    if (a === 0) continue;
    data[i] += (230 - data[i]) * a;
    data[i + 1] += (40 - data[i + 1]) * a;
    data[i + 2] += (60 - data[i + 2]) * a;
  }
}
