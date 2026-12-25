"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Button } from "@/components/ui/button";
import type { DecodedRecording } from "../audio-engine";
import { formatTime, spokenTime } from "../model/operations";
import { gainAt, playbackPlan } from "../model/playback";
import { sortRegions, type AudioEditState, type AudioRegion } from "../model/state";
import {
  clampViewport,
  fitViewport,
  gridIntervalMs,
  keyboardStepMs,
  revealTime,
  scrollViewport,
  timeToX,
  visibleEnd,
  xToTime,
  zoomViewport,
  ZOOM_FACTOR,
  type Viewport,
} from "../model/timeline";
import { bucketMs, resamplePeaks } from "../model/waveform";
import { AudioIcon } from "./audio-icons";

export interface Selection {
  startMs: number;
  endMs: number;
}

/** Shortest trimmed length and region (ms). */
export const MIN_LENGTH_MS = 10;
const DRAG_THRESHOLD_PX = 4;

interface WaveformViewProps {
  recording: DecodedRecording;
  /** Editable length (ms). */
  durationMs: number;
  state: AudioEditState;
  disabled: boolean;
  playheadMs: number;
  playing: boolean;
  onSeek: (ms: number) => void;
  onTogglePlay: () => void;
  selection: Selection | null;
  onSelectionChange: (selection: Selection | null) => void;
  selectedRegionId: string | null;
  onSelectRegion: (id: string | null) => void;
  preview: (state: AudioEditState) => void;
  commit: (state: AudioEditState) => void;
  cancelPreview: () => void;
}

type Drag =
  | { kind: "pending"; pointerId: number; x: number; timeMs: number; regionId: string | null }
  | { kind: "select"; pointerId: number; anchorMs: number }
  | { kind: "move"; pointerId: number; region: AudioRegion; x: number; lastState: AudioEditState | null };

function cssVar(element: Element, name: string, fallback: string): string {
  return getComputedStyle(element).getPropertyValue(name).trim() || fallback;
}

/** Sets the region `id` in `state` (kept sorted). */
function withRegion(state: AudioEditState, region: AudioRegion): AudioEditState {
  return { ...state, regions: sortRegions([...state.regions.filter((item) => item.id !== region.id), region]) };
}

/**
 * Waveform of the recording (canvas) with the edits drawn on it: the trimmed
 * parts dimmed, the gain and fades applied to the drawn peaks, regions,
 * selection and playhead. Trim and region handles are focusable sliders
 * (arrows, Shift for larger steps, Home/End); dragging on the waveform
 * selects a range, a tap moves the playhead or selects a region. Zoom with
 * the buttons, Ctrl/⌘ + wheel or + and −; scroll with the position slider or
 * a horizontal wheel.
 */
export function WaveformView(props: WaveformViewProps) {
  const { recording, durationMs, state, disabled, playheadMs, playing, selection, selectedRegionId } = props;
  const surfaceRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [width, setWidth] = useState(0);
  const [userViewport, setUserViewport] = useState<Viewport | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const minMsPerPx = Math.max(1, bucketMs(recording.peaks));
  const viewport: Viewport =
    width === 0 ? fitViewport(durationMs, 1) : userViewport ? clampViewport(userViewport, durationMs, width, minMsPerPx) : fitViewport(durationMs, width);
  const zoomed = userViewport !== null && viewport.msPerPx < fitViewport(durationMs, Math.max(1, width)).msPerPx - 1e-9;
  const propsRef = useRef(props);
  useEffect(() => {
    propsRef.current = props;
  });

  useLayoutEffect(() => {
    const element = surfaceRef.current;
    if (!element) return;
    const measure = () => setWidth(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Keep the playhead visible while playing (jumps by half a window, no smooth scrolling).
  if (playing && userViewport && width > 0) {
    const next = revealTime(userViewport, playheadMs, durationMs, width, minMsPerPx);
    if (next !== userViewport) setUserViewport(next);
  }

  // Drawing.
  useEffect(() => {
    const canvas = canvasRef.current;
    const surface = surfaceRef.current;
    if (!canvas || !surface || width === 0) return;
    const height = surface.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext("2d");
    if (!context) return;
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    const accent = cssVar(surface, "--accent", "#8b7cff");
    const muted = cssVar(surface, "--fg-subtle", "#7f8698");
    const line = cssVar(surface, "--line-strong", "#383f50");
    const highlight = cssVar(surface, "--highlight", "#ff9f5a");
    const end = visibleEnd(viewport, width);
    const columns = Math.max(1, Math.floor(width));
    const { min, max } = resamplePeaks(recording.peaks, viewport.startMs, end, columns);
    const plan = playbackPlan(state, durationMs);
    const labelHeight = 16;
    const top = labelHeight;
    const middle = top + (height - top) / 2;
    const half = (height - top) / 2 - 2;

    // Time grid.
    const interval = gridIntervalMs(viewport.msPerPx);
    context.font = "11px ui-monospace, monospace";
    context.fillStyle = muted;
    context.strokeStyle = line;
    context.lineWidth = 1;
    for (let t = Math.ceil(viewport.startMs / interval) * interval; t <= end; t += interval) {
      const x = Math.round(timeToX(viewport, t)) + 0.5;
      context.beginPath();
      context.moveTo(x, top);
      context.lineTo(x, height);
      context.globalAlpha = 0.35;
      context.stroke();
      context.globalAlpha = 1;
      context.fillText(formatTime(t, interval < 1000 ? 2 : 0), x + 3, 11);
    }

    // Regions.
    for (const region of state.regions) {
      const x0 = timeToX(viewport, region.startMs);
      const x1 = timeToX(viewport, region.endMs);
      if (x1 < 0 || x0 > width) continue;
      const selected = region.id === selectedRegionId;
      context.fillStyle = highlight;
      context.globalAlpha = selected ? 0.28 : 0.14;
      context.fillRect(x0, top, x1 - x0, height - top);
      context.globalAlpha = 1;
      if (region.label) {
        context.fillStyle = highlight;
        context.fillText(region.label, Math.max(2, x0 + 3), top + 12, Math.max(0, x1 - x0 - 6));
      }
    }

    // Selection.
    if (selection) {
      const x0 = timeToX(viewport, selection.startMs);
      const x1 = timeToX(viewport, selection.endMs);
      context.fillStyle = accent;
      context.globalAlpha = 0.18;
      context.fillRect(x0, top, x1 - x0, height - top);
      context.globalAlpha = 1;
    }

    // Peaks: the original faintly, the edited level (gain, fades, trim) on top.
    for (let column = 0; column < columns; column += 1) {
      const low = min[column];
      const high = max[column];
      if (low === 0 && high === 0) continue;
      const t = viewport.startMs + (column + 0.5) * viewport.msPerPx;
      context.fillStyle = muted;
      context.globalAlpha = 0.35;
      context.fillRect(column, middle - high * half, 1, Math.max(1, (high - low) * half));
      const gain = gainAt(plan, t);
      if (gain > 0) {
        const editedHigh = Math.min(1, high * gain);
        const editedLow = Math.max(-1, low * gain);
        context.fillStyle = gain > 1 && (high * gain > 1 || low * gain < -1) ? highlight : accent;
        context.globalAlpha = 1;
        context.fillRect(column, middle - editedHigh * half, 1, Math.max(1, (editedHigh - editedLow) * half));
      }
    }
    context.globalAlpha = 1;

    // Trimmed-out parts.
    context.fillStyle = cssVar(surface, "--canvas", "#0b0d12");
    context.globalAlpha = 0.55;
    const inX = timeToX(viewport, plan.startMs);
    const outX = timeToX(viewport, plan.endMs);
    if (inX > 0) context.fillRect(0, top, Math.min(width, inX), height - top);
    if (outX < width) context.fillRect(Math.max(0, outX), top, width - Math.max(0, outX), height - top);
    context.globalAlpha = 1;

    // Playhead.
    const playX = timeToX(viewport, playheadMs);
    if (playX >= 0 && playX <= width) {
      context.fillStyle = cssVar(surface, "--fg", "#eceef3");
      context.fillRect(Math.round(playX) - 1, 0, 2, height);
    }
  }, [recording, durationMs, state, selection, selectedRegionId, playheadMs, viewport.startMs, viewport.msPerPx, width]); // eslint-disable-line react-hooks/exhaustive-deps

  // Wheel: Ctrl/⌘ zooms around the pointer, a horizontal wheel (or Shift) scrolls.
  useEffect(() => {
    const element = surfaceRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const rect = element.getBoundingClientRect();
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        const factor = event.deltaY < 0 ? 1.25 : 0.8;
        setUserViewport((current) => zoomViewport(current ?? fitViewport(durationMs, rect.width), factor, event.clientX - rect.left, durationMs, rect.width, minMsPerPx));
        return;
      }
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.shiftKey ? event.deltaY : 0;
      if (delta === 0) return;
      event.preventDefault();
      setUserViewport((current) => scrollViewport(current ?? fitViewport(durationMs, rect.width), delta, durationMs, rect.width, minMsPerPx));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [durationMs, minMsPerPx]);

  const zoom = (factor: number, anchorX = width / 2) =>
    setUserViewport((current) => zoomViewport(current ?? fitViewport(durationMs, width), factor, anchorX, durationMs, width, minMsPerPx));
  const timeAt = (clientX: number) => {
    const rect = surfaceRef.current!.getBoundingClientRect();
    return xToTime(viewport, clientX - rect.left, durationMs);
  };
  const regionAt = (timeMs: number): AudioRegion | null => {
    const hits = state.regions.filter((region) => timeMs >= region.startMs && timeMs <= region.endMs);
    return hits.find((region) => region.id === selectedRegionId) ?? hits.at(-1) ?? null;
  };

  // --- Surface gestures ------------------------------------------------------

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || dragRef.current) return;
    const timeMs = timeAt(event.clientX);
    const hit = regionAt(timeMs);
    event.currentTarget.setPointerCapture(event.pointerId);
    if (hit && hit.id === selectedRegionId && !disabled) {
      dragRef.current = { kind: "move", pointerId: event.pointerId, region: hit, x: event.clientX, lastState: null };
      return;
    }
    dragRef.current = { kind: "pending", pointerId: event.pointerId, x: event.clientX, timeMs, regionId: hit?.id ?? null };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const current = propsRef.current;
    if (drag.kind === "pending") {
      if (Math.abs(event.clientX - drag.x) < DRAG_THRESHOLD_PX) return;
      dragRef.current = { kind: "select", pointerId: drag.pointerId, anchorMs: drag.timeMs };
    }
    const active = dragRef.current!;
    if (active.kind === "select") {
      const timeMs = timeAt(event.clientX);
      current.onSelectionChange({ startMs: Math.min(active.anchorMs, timeMs), endMs: Math.max(active.anchorMs, timeMs) });
      current.onSelectRegion(null);
    } else if (active.kind === "move") {
      const length = active.region.endMs - active.region.startMs;
      const delta = Math.round((event.clientX - active.x) * viewport.msPerPx);
      const startMs = Math.min(Math.max(0, active.region.startMs + delta), durationMs - length);
      const next = withRegion(current.state, { ...active.region, startMs, endMs: startMs + length });
      active.lastState = next;
      current.preview(next);
    }
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    const current = propsRef.current;
    if (drag.kind === "pending") {
      if (drag.regionId) {
        current.onSelectRegion(drag.regionId);
      } else {
        current.onSelectRegion(null);
        current.onSelectionChange(null);
        current.onSeek(drag.timeMs);
      }
    } else if (drag.kind === "select") {
      const selectionNow = current.selection;
      if (selectionNow && selectionNow.endMs - selectionNow.startMs < MIN_LENGTH_MS) current.onSelectionChange(null);
    } else if (drag.kind === "move") {
      if (drag.lastState) current.commit(drag.lastState);
    }
  };

  const onPointerCancel = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.kind === "move") propsRef.current.cancelPreview();
  };

  const onSurfaceKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    const step = keyboardStepMs(viewport, Math.max(1, width), event.shiftKey);
    switch (event.key) {
      case "ArrowLeft":
        props.onSeek(Math.max(0, playheadMs - step));
        break;
      case "ArrowRight":
        props.onSeek(Math.min(durationMs, playheadMs + step));
        break;
      case "Home":
        props.onSeek(0);
        break;
      case "End":
        props.onSeek(durationMs);
        break;
      case " ":
        props.onTogglePlay();
        break;
      case "+":
      case "=":
        zoom(ZOOM_FACTOR);
        break;
      case "-":
        zoom(1 / ZOOM_FACTOR);
        break;
      case "0":
        setUserViewport(null);
        break;
      case "Escape":
        props.onSelectionChange(null);
        props.onSelectRegion(null);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  // --- Handles -----------------------------------------------------------------

  const outMs = state.trim.outMs ?? durationMs;
  const selectedRegion = state.regions.find((region) => region.id === selectedRegionId) ?? null;

  const trimState = (inMs: number, out: number): AudioEditState => ({
    ...state,
    trim: { inMs, outMs: out >= durationMs ? null : out },
  });
  const setTrimIn = (value: number) => trimState(Math.min(Math.max(0, value), outMs - MIN_LENGTH_MS), outMs);
  const setTrimOut = (value: number) => trimState(state.trim.inMs, Math.max(Math.min(durationMs, value), state.trim.inMs + MIN_LENGTH_MS));
  const setRegionStart = (value: number) =>
    selectedRegion ? withRegion(state, { ...selectedRegion, startMs: Math.min(Math.max(0, value), selectedRegion.endMs - MIN_LENGTH_MS) }) : state;
  const setRegionEnd = (value: number) =>
    selectedRegion ? withRegion(state, { ...selectedRegion, endMs: Math.max(Math.min(durationMs, value), selectedRegion.startMs + MIN_LENGTH_MS) }) : state;

  const handles: HandleSpec[] = [
    { id: "trim-in", label: "Couper le début", valueMs: state.trim.inMs, min: 0, max: outMs - MIN_LENGTH_MS, tone: "trim", update: setTrimIn },
    { id: "trim-out", label: "Couper la fin", valueMs: outMs, min: state.trim.inMs + MIN_LENGTH_MS, max: durationMs, tone: "trim", update: setTrimOut },
    ...(selectedRegion
      ? ([
          {
            id: "region-start",
            label: `Début de la région ${selectedRegion.label ?? ""}`.trim(),
            valueMs: selectedRegion.startMs,
            min: 0,
            max: selectedRegion.endMs - MIN_LENGTH_MS,
            tone: "region",
            update: setRegionStart,
          },
          {
            id: "region-end",
            label: `Fin de la région ${selectedRegion.label ?? ""}`.trim(),
            valueMs: selectedRegion.endMs,
            min: selectedRegion.startMs + MIN_LENGTH_MS,
            max: durationMs,
            tone: "region",
            update: setRegionEnd,
          },
        ] satisfies HandleSpec[])
      : []),
  ];

  const scrollMax = Math.max(0, durationMs - viewport.msPerPx * width);

  return (
    <div className="flex flex-col gap-2" data-testid="waveform">
      <div
        ref={surfaceRef}
        role="group"
        tabIndex={0}
        aria-label={`Forme d'onde, durée ${spokenTime(durationMs)}. Tête de lecture à ${spokenTime(playheadMs)}. Les flèches déplacent la tête de lecture, Espace lit ou met en pause, plus et moins zooment. Fais glisser pour sélectionner un passage.`}
        aria-describedby="waveform-help"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onKeyDown={onSurfaceKeyDown}
        className="relative h-44 w-full touch-none overflow-hidden rounded-lg border border-line bg-surface select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:h-56"
      >
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" data-testid="waveform-canvas" />
        {width > 0 &&
          handles.map((handle) => (
            <TimeHandle
              key={handle.id}
              spec={handle}
              x={timeToX(viewport, handle.valueMs)}
              width={width}
              disabled={disabled}
              stepMs={(large) => keyboardStepMs(viewport, width, large)}
              msPerPx={viewport.msPerPx}
              preview={props.preview}
              commit={props.commit}
              cancelPreview={props.cancelPreview}
            />
          ))}
      </div>
      <p id="waveform-help" className="sr-only">
        Les poignées de coupe et de région sont des curseurs : utilise les flèches, Maj pour de grands pas, Début et Fin.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="icon" aria-label="Dézoomer" disabled={!zoomed} onClick={() => zoom(1 / ZOOM_FACTOR)}>
          <AudioIcon name="zoomOut" size={18} />
        </Button>
        <Button
          variant="secondary"
          size="icon"
          aria-label="Zoomer"
          disabled={viewport.msPerPx <= minMsPerPx + 1e-9}
          onClick={() => zoom(ZOOM_FACTOR)}
        >
          <AudioIcon name="zoomIn" size={18} />
        </Button>
        <Button variant="secondary" disabled={!zoomed} onClick={() => setUserViewport(null)}>
          Ajuster
        </Button>
        <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-sm text-fg-muted">
          <span className="shrink-0">Position</span>
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.round(scrollMax))}
            step={1}
            value={Math.round(viewport.startMs)}
            disabled={!zoomed}
            aria-valuetext={`${formatTime(viewport.startMs, 1)} to ${formatTime(visibleEnd(viewport, width), 1)}`}
            onChange={(event) => setUserViewport({ ...viewport, startMs: Number(event.target.value) })}
            className="h-11 min-w-0 flex-1 cursor-pointer accent-[var(--accent)] disabled:cursor-not-allowed"
          />
        </label>
        <span className="font-mono text-xs text-fg-muted tabular-nums" data-testid="visible-window">
          {formatTime(viewport.startMs, 1)} – {formatTime(Math.min(durationMs, visibleEnd(viewport, width)), 1)}
        </span>
      </div>
    </div>
  );
}

interface HandleSpec {
  id: string;
  label: string;
  valueMs: number;
  min: number;
  max: number;
  tone: "trim" | "region";
  update: (valueMs: number) => AudioEditState;
}

function TimeHandle({
  spec,
  x,
  width,
  disabled,
  stepMs,
  msPerPx,
  preview,
  commit,
  cancelPreview,
}: {
  spec: HandleSpec;
  x: number;
  width: number;
  disabled: boolean;
  stepMs: (large: boolean) => number;
  msPerPx: number;
  preview: (state: AudioEditState) => void;
  commit: (state: AudioEditState) => void;
  cancelPreview: () => void;
}) {
  const drag = useRef<{ pointerId: number; x: number; startMs: number; last: AudioEditState | null } | null>(null);
  if (x < -22 || x > width + 22) return null;
  const tone = spec.tone === "trim" ? "bg-fg" : "bg-highlight";
  return (
    <div
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={spec.label}
      aria-valuemin={Math.max(0, Math.round(spec.min))}
      aria-valuemax={Math.round(spec.max)}
      aria-valuenow={Math.round(spec.valueMs)}
      aria-valuetext={formatTime(spec.valueMs)}
      aria-disabled={disabled || undefined}
      data-testid={`handle-${spec.id}`}
      style={{ left: `${x - 22}px` }}
      className="group absolute top-0 bottom-0 z-10 flex w-11 cursor-ew-resize touch-none justify-center outline-none aria-disabled:cursor-not-allowed"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (disabled || event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.focus();
        drag.current = { pointerId: event.pointerId, x: event.clientX, startMs: spec.valueMs, last: null };
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        event.stopPropagation();
        const next = spec.update(Math.round(current.startMs + (event.clientX - current.x) * msPerPx));
        current.last = next;
        preview(next);
      }}
      onPointerUp={(event) => {
        const current = drag.current;
        if (!current || current.pointerId !== event.pointerId) return;
        event.stopPropagation();
        drag.current = null;
        if (current.last) commit(current.last);
      }}
      onPointerCancel={(event) => {
        event.stopPropagation();
        drag.current = null;
        cancelPreview();
      }}
      onKeyDown={(event) => {
        if (disabled) return;
        const step = stepMs(event.shiftKey);
        let value: number | null = null;
        if (event.key === "ArrowLeft" || event.key === "ArrowDown") value = spec.valueMs - step;
        else if (event.key === "ArrowRight" || event.key === "ArrowUp") value = spec.valueMs + step;
        else if (event.key === "Home") value = spec.min;
        else if (event.key === "End") value = spec.max;
        if (value === null) return;
        event.preventDefault();
        event.stopPropagation();
        commit(spec.update(value));
      }}
    >
      <span className={`pointer-events-none h-full w-0.5 ${tone} opacity-80 group-focus-visible:w-1 group-focus-visible:opacity-100`} />
      <span
        className={`pointer-events-none absolute top-1/2 h-8 w-3 -translate-y-1/2 rounded-sm ${tone} shadow group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-[var(--focus-ring)]`}
      />
    </div>
  );
}
