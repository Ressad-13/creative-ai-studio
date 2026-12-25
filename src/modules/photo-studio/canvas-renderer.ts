import { applyPixelSteps, createRenderPlan, DEFAULT_PIXEL_STEPS, type RenderPlan, type RenderStep } from "./model/render";
import { overlayMask } from "./model/render-layers";
import { FULL_CROP, type PhotoEditState } from "./model/state";

/**
 * Canvas side of the render pipeline (browser only): draws the original
 * through the plan's geometry with Canvas 2D transforms, then runs the pixel
 * steps on the ImageData. The original (an ImageBitmap or <img>) is only
 * read, never changed.
 */
export interface DecodedImage {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** Frees the decoded pixels (and the blob: URL of an <img>). */
  release: () => void;
}

export function renderToCanvas(
  canvas: HTMLCanvasElement,
  source: Pick<DecodedImage, "image" | "width" | "height">,
  state: PhotoEditState,
  {
    maxEdge,
    steps = DEFAULT_PIXEL_STEPS,
    maskOverlay,
  }: { maxEdge?: number; steps?: readonly RenderStep[]; /** Layer whose mask is shown in red (editing aid). */ maskOverlay?: string | null } = {},
): RenderPlan {
  const plan = createRenderPlan(state, source, { maxEdge, steps });
  const { geometry: g, output } = plan;
  if (canvas.width !== output.width) canvas.width = output.width;
  if (canvas.height !== output.height) canvas.height = output.height;
  const overlay = maskOverlay ? state.layers.some((layer) => layer.id === maskOverlay) : false;
  const context = canvas.getContext("2d", { willReadFrequently: plan.pixelSteps.length > 0 || overlay });
  if (!context) return plan;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, output.width, output.height);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  // Read from the innermost step: flip, quarter turns + straighten (zoomed to fill), then the crop window.
  context.scale(output.scale, output.scale);
  context.translate(-g.crop.x, -g.crop.y);
  context.translate(g.frame.width / 2, g.frame.height / 2);
  context.rotate(g.rotation);
  context.scale(g.fillScale * g.flipX, g.fillScale * g.flipY);
  context.drawImage(source.image, -source.width / 2, -source.height / 2, source.width, source.height);
  context.setTransform(1, 0, 0, 1, 0, 0);
  if (plan.pixelSteps.length > 0 || overlay) {
    const pixels = context.getImageData(0, 0, output.width, output.height);
    const buffer = { data: pixels.data, width: pixels.width, height: pixels.height };
    const renderContext = { geometry: g, scale: output.scale };
    applyPixelSteps(buffer, state, plan.pixelSteps, renderContext);
    if (overlay && maskOverlay) overlayMask(buffer, state, renderContext, maskOverlay);
    context.putImageData(pixels, 0, 0);
  }
  return plan;
}

/** The state shown while cropping: the whole frame (flipped, turned and straightened), not cropped. */
export function cropModeState(state: PhotoEditState): PhotoEditState {
  return { ...state, crop: { ...FULL_CROP } };
}

/** Decodes an image file in the browser (ImageBitmap, or <img> where createImageBitmap refuses it). */
export async function decodeImage(blob: Blob): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(blob);
      return { image: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
    } catch {
      // Fall back to <img> (some engines decode more formats there, e.g. HEIC in Safari).
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error("Image vide.");
    return { image, width: image.naturalWidth, height: image.naturalHeight, release: () => URL.revokeObjectURL(url) };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

/**
 * Renders the edited photo at export size (full resolution unless the
 * browser's canvas limit is lower, see model/export.ts) and encodes it.
 * Runs in the browser only; the original is only read.
 */
export async function renderExportBlob(
  source: Pick<DecodedImage, "image" | "width" | "height">,
  state: PhotoEditState,
  { format, quality, maxEdge }: { format: string; quality: number; maxEdge: number },
): Promise<Blob> {
  const canvas = document.createElement("canvas");
  try {
    renderToCanvas(canvas, source, state, { maxEdge });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, format, quality));
    if (!blob || blob.size === 0) throw new Error("Le navigateur n'a pas pu encoder l'image.");
    if (blob.type && blob.type !== format) throw new Error(`Le navigateur ne sait pas encoder en ${format}.`);
    return blob;
  } finally {
    // Frees the pixel memory at once (matters for large photos on phones).
    canvas.width = 0;
    canvas.height = 0;
  }
}
