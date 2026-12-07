/**
 * Viewer maths (pure): fit-to-screen, zoom around a point, pan, 100 %.
 * The image is `image.width`×`image.height` in source pixels; scale 1 is the
 * 100 % view (one source pixel per CSS pixel). x and y are the position of
 * the image's top-left corner in the viewer, in CSS pixels.
 */
export interface Size {
  width: number;
  height: number;
}

export interface ViewState {
  scale: number;
  x: number;
  y: number;
}

export const MAX_SCALE = 8;
export const ZOOM_STEP = 1.25;

export function fitScale(container: Size, image: Size): number {
  if (image.width <= 0 || image.height <= 0 || container.width <= 0 || container.height <= 0) return 1;
  return Math.min(container.width / image.width, container.height / image.height);
}

/** Smallest scale allowed: the fit scale (or 100 % for images smaller than the viewer). */
export function minScale(container: Size, image: Size): number {
  return Math.min(1, fitScale(container, image));
}

/** Keeps the image in view: centred on an axis where it is smaller than the viewer, otherwise no empty edge. */
export function clampView(view: ViewState, container: Size, image: Size): ViewState {
  const scale = Math.min(MAX_SCALE, Math.max(minScale(container, image), view.scale));
  const width = image.width * scale;
  const height = image.height * scale;
  const axis = (position: number, size: number, room: number) =>
    size <= room ? (room - size) / 2 : Math.min(0, Math.max(room - size, position));
  return { scale, x: axis(view.x, width, container.width), y: axis(view.y, height, container.height) };
}

export function fitView(container: Size, image: Size): ViewState {
  return clampView({ scale: fitScale(container, image), x: 0, y: 0 }, container, image);
}

/** Zooms to `scale` keeping the viewer point `at` (default: the centre) over the same image point. */
export function zoomTo(view: ViewState, scale: number, container: Size, image: Size, at?: { x: number; y: number }): ViewState {
  const point = at ?? { x: container.width / 2, y: container.height / 2 };
  const target = Math.min(MAX_SCALE, Math.max(minScale(container, image), scale));
  const ratio = target / view.scale;
  return clampView(
    { scale: target, x: point.x - (point.x - view.x) * ratio, y: point.y - (point.y - view.y) * ratio },
    container,
    image,
  );
}

export function zoomBy(view: ViewState, factor: number, container: Size, image: Size, at?: { x: number; y: number }): ViewState {
  return zoomTo(view, view.scale * factor, container, image, at);
}

/** The 100 % view, centred on the viewer point `at` (default: the centre). */
export function actualSizeView(view: ViewState, container: Size, image: Size, at?: { x: number; y: number }): ViewState {
  return zoomTo(view, 1, container, image, at);
}

export function panBy(view: ViewState, dx: number, dy: number, container: Size, image: Size): ViewState {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, container, image);
}

/** Zoom factor of a wheel event (trackpad pinch arrives as ctrl+wheel with small deltas). */
export function wheelZoomFactor(deltaY: number, deltaMode = 0): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-200, Math.min(200, pixels)) * 0.002);
}

/** One step of a two-finger pinch: zoom by the distance ratio around the midpoint, pan by its movement. */
export function pinchStep(
  view: ViewState,
  previous: [{ x: number; y: number }, { x: number; y: number }],
  current: [{ x: number; y: number }, { x: number; y: number }],
  container: Size,
  image: Size,
): ViewState {
  const distance = (points: typeof previous) => Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  const middle = (points: typeof previous) => ({ x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 });
  const before = middle(previous);
  const after = middle(current);
  const factor = distance(previous) > 0 ? distance(current) / distance(previous) : 1;
  const zoomed = zoomBy(view, factor, container, image, before);
  return panBy(zoomed, after.x - before.x, after.y - before.y, container, image);
}
