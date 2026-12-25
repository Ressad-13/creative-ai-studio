"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { cropModeState, renderToCanvas, type DecodedImage } from "../canvas-renderer";
import { computeRenderGeometry } from "../model/geometry";
import { emptyEditState, type PhotoEditState } from "../model/state";
import {
  actualSizeView,
  clampView,
  fitView,
  panBy,
  pinchStep,
  wheelZoomFactor,
  zoomBy,
  ZOOM_STEP,
  type Size,
  type ViewState,
} from "../model/viewport";
import { PhotoIcon } from "./photo-icons";

export type ViewerMode = "result" | "crop" | "before";

interface PhotoViewerProps {
  decoded: DecodedImage;
  state: PhotoEditState;
  mode: ViewerMode;
  /** Lower preview resolution while a control moves (keeps the per-pixel work interactive). */
  fast: boolean;
  /** Drawn over the image box (e.g. the crop frame), given its size in CSS pixels. */
  overlay?: (frame: Size) => ReactNode;
  /** Layer whose mask is shown in red over the result (editing aid). */
  maskOverlay?: string | null;
}

type Point = { x: number; y: number };

/**
 * Viewer: fit-to-screen, zoom (buttons, keyboard, wheel or trackpad, pinch),
 * pan (drag, arrow keys), 100 % view. The canvas shows the preview derived
 * from the original and the state (or the untouched original in "before").
 */
export function PhotoViewer({ decoded, state, mode, fast, overlay, maskOverlay = null }: PhotoViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [container, setContainer] = useState<Size>({ width: 0, height: 0 });
  /** The user's zoom and pan; null while fitted to the viewer. */
  const [userView, setUserView] = useState<ViewState | null>(null);
  const pointers = useRef(new Map<number, Point>());

  const renderState = useMemo(
    () => (mode === "before" ? emptyEditState() : mode === "crop" ? cropModeState(state) : state),
    [mode, state],
  );
  const geometry = computeRenderGeometry(renderState, decoded.width, decoded.height);
  const imageWidth = geometry.width;
  const imageHeight = geometry.height;
  const image = useMemo(() => ({ width: imageWidth, height: imageHeight }), [imageWidth, imageHeight]);

  // Viewer size.
  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => setContainer({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Fitted until the user zooms or pans; always kept in bounds when the image or the viewer changes size.
  const fitted = userView === null;
  const view: ViewState | null =
    container.width === 0 ? null : userView ? clampView(userView, container, image) : fitView(container, image);
  /** Changes the view from the current one (the fitted view when not zoomed yet). */
  const update = (change: (current: ViewState, size: Size) => ViewState) =>
    setUserView((current) => {
      const size = containerRef.current ? sizeOf(containerRef.current) : container;
      const base = current ? clampView(current, size, image) : fitView(size, image);
      const next = change(base, size);
      // A pan that cannot move a fitted image keeps it fitted.
      const same = Math.abs(next.scale - base.scale) < 1e-9 && Math.abs(next.x - base.x) < 0.01 && Math.abs(next.y - base.y) < 0.01;
      return same && current === null ? null : next;
    });

  // Render the preview (on the next frame, so slider moves are coalesced).
  const shown = view !== null;
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const frame = requestAnimationFrame(() => {
      renderToCanvas(canvas, decoded, renderState, { maxEdge: fast ? 1024 : 2048, maskOverlay: mode === "result" ? maskOverlay : null });
    });
    return () => cancelAnimationFrame(frame);
  }, [decoded, renderState, fast, shown, maskOverlay, mode]);

  // Wheel / trackpad zoom (non-passive so the page does not scroll).
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const box = element.getBoundingClientRect();
      const at = { x: event.clientX - box.left, y: event.clientY - box.top };
      setUserView((current) => {
        const size = sizeOf(element);
        const base = current ? clampView(current, size, image) : fitView(size, image);
        return zoomBy(base, wheelZoomFactor(event.deltaY, event.deltaMode), size, image, at);
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [image]);

  const zoom = (factor: number) => update((current, size) => zoomBy(current, factor, size, image));
  const fit = () => setUserView(null);
  const actual = () => update((current, size) => actualSizeView(current, size, image));

  const local = (event: PointerEvent): Point => {
    const box = containerRef.current!.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.currentTarget.setPointerCapture?.(event.pointerId);
    pointers.current.set(event.pointerId, local(event));
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const point = local(event);
    const others = [...pointers.current.entries()].filter(([id]) => id !== event.pointerId);
    if (others.length === 1) {
      const other = others[0][1];
      update((current, size) => pinchStep(current, [previous, other], [point, other], size, image));
    } else if (others.length === 0) {
      if (point.x !== previous.x || point.y !== previous.y) {
        update((current, size) => panBy(current, point.x - previous.x, point.y - previous.y, size, image));
      }
    }
    pointers.current.set(event.pointerId, point);
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(event.pointerId);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const pan: Record<string, [number, number]> = { ArrowLeft: [40, 0], ArrowRight: [-40, 0], ArrowUp: [0, 40], ArrowDown: [0, -40] };
    if (event.key === "+" || event.key === "=") zoom(ZOOM_STEP);
    else if (event.key === "-") zoom(1 / ZOOM_STEP);
    else if (event.key === "0") fit();
    else if (event.key === "1") actual();
    else if (pan[event.key]) update((current, size) => panBy(current, pan[event.key][0], pan[event.key][1], size, image));
    else return;
    event.preventDefault();
  };

  const percent = view ? Math.round(view.scale * 100) : 100;
  const frame = view ? { width: image.width * view.scale, height: image.height * view.scale } : null;
  const label = mode === "before" ? "Photo d'origine, sans retouche" : mode === "crop" ? "Photo entière, pour le recadrage" : "Photo retouchée";

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div
        ref={containerRef}
        tabIndex={0}
        role="group"
        aria-label={`Visionneuse photo, ${percent} %. Plus et moins zooment, 0 ajuste, 1 affiche à 100 %, les flèches déplacent.`}
        data-testid="photo-viewer"
        className="relative min-h-56 flex-1 touch-none overflow-hidden bg-surface-sunken outline-none select-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] lg:rounded-2xl"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        onDoubleClick={() => (fitted ? actual() : fit())}
      >
        {view && frame && (
          <div className="absolute top-0 left-0" style={{ width: frame.width, height: frame.height, transform: `translate(${view.x}px, ${view.y}px)` }}>
            <canvas
              ref={canvasRef}
              role="img"
              aria-label={label}
              data-mode={mode}
              className="block h-full w-full"
              style={{ imageRendering: view.scale >= 2 ? "pixelated" : "auto" }}
            />
            {overlay?.(frame)}
          </div>
        )}
        {mode === "before" && (
          <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-canvas/75 px-3 py-1 text-xs font-semibold text-fg backdrop-blur-md">Avant</span>
        )}
      </div>
      {/* Floats over the photo so the image keeps the whole height. */}
      <div
        role="toolbar"
        aria-label="Zoom"
        className="absolute right-2 bottom-2 flex items-center rounded-full bg-canvas/75 px-1 text-fg backdrop-blur-md"
      >
        <Button variant="ghost" size="icon" aria-label="Dézoomer" onClick={() => zoom(1 / ZOOM_STEP)}>
          <PhotoIcon name="zoomOut" />
        </Button>
        <span className="min-w-11 text-center text-xs font-semibold text-fg-muted tabular-nums" data-testid="zoom-level">
          {percent}%
        </span>
        <Button variant="ghost" size="icon" aria-label="Zoomer" onClick={() => zoom(ZOOM_STEP)}>
          <PhotoIcon name="zoomIn" />
        </Button>
        <Button variant="ghost" size="sm" className="h-11 px-2.5 aria-pressed:text-fg" aria-pressed={fitted} onClick={fit}>
          <PhotoIcon name="fit" />
          <span className="max-sm:sr-only">Ajuster</span>
        </Button>
        <Button variant="ghost" size="sm" className="h-11 px-2.5 aria-pressed:text-fg" aria-pressed={!fitted && percent === 100} onClick={actual}>
          <PhotoIcon name="actualSize" />
          <span className="max-sm:sr-only">100%</span>
        </Button>
      </div>
    </div>
  );
}

function sizeOf(element: HTMLElement): Size {
  return { width: element.clientWidth, height: element.clientHeight };
}
