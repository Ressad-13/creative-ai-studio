"use client";

import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/cn";
import { PhotoIcon } from "../components/photo-icons";
import {
  cropForRatio,
  cropFromOriented,
  dragCrop,
  fitRatio,
  orientRect,
  orientedSize,
  parseAspectRatio,
  type CropHandle,
  type Rect,
} from "../model/geometry";
import { isFullCrop, type PhotoEditState } from "../model/state";
import type { PhotoTool, PhotoToolOverlayProps, PhotoToolProps } from "./types";

/** Aspect ratio presets (W:H of the photo as seen, after rotation). */
export const CROP_PRESETS: { label: string; value: string | null }[] = [
  { label: "Libre", value: null },
  { label: "1:1", value: "1:1" },
  { label: "4:5", value: "4:5" },
  { label: "3:2", value: "3:2" },
  { label: "4:3", value: "4:3" },
  { label: "16:9", value: "16:9" },
];

function swapRatio(value: string): string {
  const [width, height] = value.split(":");
  return `${height}:${width}`;
}

function frameOf(state: PhotoEditState, source: { width: number; height: number }) {
  return orientedSize(source.width, source.height, state.rotation.quarter_turns);
}

/** The state with an oriented-frame crop rectangle. */
function withCrop(state: PhotoEditState, rect: Rect, aspectRatio: string | null): PhotoEditState {
  return { ...state, crop: cropFromOriented(rect, aspectRatio, state.flip, state.rotation.quarter_turns) };
}

function CropPanel({ state, source, disabled, commit }: PhotoToolProps) {
  const current = state.crop.aspect_ratio;
  const active = (value: string | null) => (value === null ? current === null : current === value || current === swapRatio(value));
  const choose = (value: string | null) => {
    if (!source) return;
    const frame = frameOf(state, source);
    const oriented = orientRect(state.crop, state.flip, state.rotation.quarter_turns);
    if (value === null) {
      commit(withCrop(state, oriented, null));
      return;
    }
    // Follow the photo's orientation: 4:3 on a portrait photo becomes 3:4 (Swap orientation changes it).
    const ratio = parseAspectRatio(value)!;
    const portrait = frame.height > frame.width;
    const orientedValue = ratio !== 1 && portrait === ratio > 1 ? swapRatio(value) : value;
    commit(withCrop(state, cropForRatio(parseAspectRatio(orientedValue), frame.width, frame.height), orientedValue));
  };
  const swap = () => {
    if (!source || !current) return;
    const frame = frameOf(state, source);
    const swapped = swapRatio(current);
    commit(withCrop(state, fitRatio({ x: 0, y: 0, width: 1, height: 1 }, parseAspectRatio(swapped)!, frame.width, frame.height), swapped));
  };
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-fg-muted">Fais glisser le cadre ou ses coins sur la photo. Les flèches déplacent le cadre sélectionné ; Maj + flèches le redimensionnent.</p>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Format</legend>
        <div className="grid grid-cols-3 gap-2">
          {CROP_PRESETS.map((preset) => (
            <Button
              key={preset.label}
              variant="secondary"
              aria-pressed={active(preset.value)}
              disabled={disabled || !source}
              className="aria-pressed:border-accent aria-pressed:text-accent"
              onClick={() => choose(preset.value)}
            >
              {preset.label}
            </Button>
          ))}
        </div>
        <Button variant="ghost" disabled={disabled || !current || current === "1:1"} onClick={swap}>
          <PhotoIcon name="rotate" />
          Swap orientation{current && current !== "1:1" ? ` (${swapRatio(current)})` : ""}
        </Button>
      </fieldset>
      <Button
        variant="ghost"
        disabled={disabled || (isFullCrop(state.crop) && current === null)}
        onClick={() => commit({ ...state, crop: { x: 0, y: 0, width: 1, height: 1, aspect_ratio: null } })}
      >
        <PhotoIcon name="reset" />
        Réinitialiser le recadrage
      </Button>
    </div>
  );
}

const handles: { id: Exclude<CropHandle, "move">; label: string; className: string }[] = [
  { id: "nw", label: "Coin supérieur gauche", className: "-top-5 -left-5 cursor-nwse-resize" },
  { id: "ne", label: "Coin supérieur droit", className: "-top-5 -right-5 cursor-nesw-resize" },
  { id: "sw", label: "Coin inférieur gauche", className: "-bottom-5 -left-5 cursor-nesw-resize" },
  { id: "se", label: "Coin inférieur droit", className: "-right-5 -bottom-5 cursor-nwse-resize" },
];

function CropOverlay({ state, source, frame, disabled, preview, commit, cancelPreview }: PhotoToolOverlayProps) {
  const drag = useRef<{ handle: CropHandle; startX: number; startY: number; rect: Rect; pointerId: number } | null>(null);
  if (!source) return null;
  const pixels = frameOf(state, source);
  const ratio = parseAspectRatio(state.crop.aspect_ratio);
  const rect = orientRect(state.crop, state.flip, state.rotation.quarter_turns);
  const options = { ratio, frameWidth: pixels.width, frameHeight: pixels.height };

  const start = (event: PointerEvent<HTMLElement>) => {
    if (disabled) return;
    const handle = (event.currentTarget.dataset.handle ?? "move") as CropHandle;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { handle, startX: event.clientX, startY: event.clientY, rect, pointerId: event.pointerId };
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    event.stopPropagation();
    const dx = (event.clientX - current.startX) / frame.width;
    const dy = (event.clientY - current.startY) / frame.height;
    preview(withCrop(state, dragCrop(current.rect, current.handle, dx, dy, options), state.crop.aspect_ratio));
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    if (!drag.current || drag.current.pointerId !== event.pointerId) return;
    event.stopPropagation();
    drag.current = null;
    if (event.type === "pointercancel") cancelPreview();
    else commit();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = 0.01;
    const deltas: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const delta = deltas[event.key];
    if (!delta || disabled) return;
    event.preventDefault();
    event.stopPropagation();
    preview(withCrop(state, dragCrop(rect, event.shiftKey ? "se" : "move", delta[0], delta[1], options), state.crop.aspect_ratio));
  };
  const onKeyUp = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key.startsWith("Arrow")) commit();
  };

  const percent = (value: number) => `${(value * 100).toFixed(4)}%`;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ width: frame.width, height: frame.height }}>
      <div
        role="group"
        tabIndex={disabled ? -1 : 0}
        aria-label={`Cadre de recadrage, ${Math.round(rect.width * 100)} % sur ${Math.round(rect.height * 100)} % de la photo. Les flèches le déplacent, Maj + flèches le redimensionnent.`}
        data-testid="crop-frame"
        className={cn(
          "pointer-events-auto absolute cursor-move touch-none border-2 border-white/90 outline-none",
          "shadow-[0_0_0_9999px_rgb(0_0_0/0.55)] focus-visible:border-[var(--focus-ring)]",
        )}
        style={{ left: percent(rect.x), top: percent(rect.y), width: percent(rect.width), height: percent(rect.height) }}
        data-handle="move"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onKeyDown={onKeyDown}
        onKeyUp={onKeyUp}
      >
        <div aria-hidden className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
          {Array.from({ length: 9 }, (_, index) => (
            <span key={index} className="border border-white/20" />
          ))}
        </div>
        {handles.map((handle) => (
          <span
            key={handle.id}
            aria-hidden
            data-handle={handle.id}
            title={handle.label}
            className={cn("absolute flex h-11 w-11 touch-none items-center justify-center", handle.className)}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
          >
            <span className="h-4 w-4 rounded-sm border-2 border-canvas bg-white" />
          </span>
        ))}
      </div>
    </div>
  );
}

export const cropTool: PhotoTool = { id: "crop", label: "Recadrer", icon: "crop", viewer: "crop", Panel: CropPanel, Overlay: CropOverlay };
