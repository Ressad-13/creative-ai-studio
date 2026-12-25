"use client";

import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { CURVE_CHANNEL_LABELS, CURVE_MAX_POINTS, LEVELS_PARAMETERS, normalizeCurve } from "../model/operations";
import { curveLut } from "../model/render-advanced";
import {
  CURVE_CHANNELS,
  copyCurve,
  IDENTITY_CURVE,
  isIdentityCurve,
  isNeutralLevels,
  NEUTRAL_LEVELS,
  type CurveChannel,
  type CurvePoint,
  type PhotoEditState,
} from "../model/state";
import { Slider } from "./slider";
import type { PhotoTool, PhotoToolProps } from "./types";

const CHANNEL_COLORS: Record<CurveChannel, string> = {
  rgb: "var(--fg)",
  red: "#e5484d",
  green: "#30a46c",
  blue: "#3e63dd",
};

/** Smallest x gap between two curve points (the backend wants strictly increasing x). */
const MIN_GAP = 1;
const SIZE = 255;

/** Where a new point goes for keyboard users: the middle of the widest gap, on the curve. */
export function pointForWidestGap(points: readonly CurvePoint[]): CurvePoint | null {
  if (points.length >= CURVE_MAX_POINTS) return null;
  let best = -1;
  let at = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const gap = points[i + 1][0] - points[i][0];
    if (gap > best) {
      best = gap;
      at = i;
    }
  }
  if (best < 2 * MIN_GAP + 1) return null;
  const x = Math.round((points[at][0] + points[at + 1][0]) / 2);
  return [x, curveLut(points)[x]];
}

/** Moves point `index` to (x, y), kept between its neighbours and inside 0..255. */
export function movePoint(points: readonly CurvePoint[], index: number, x: number, y: number): CurvePoint[] {
  const next = copyCurve(points);
  const low = index === 0 ? 0 : points[index - 1][0] + MIN_GAP;
  const high = index === points.length - 1 ? SIZE : points[index + 1][0] - MIN_GAP;
  next[index] = [Math.round(Math.min(high, Math.max(low, x))), Math.round(Math.min(SIZE, Math.max(0, y)))];
  return next;
}

interface CurveEditorProps {
  channel: CurveChannel;
  points: readonly CurvePoint[];
  disabled: boolean;
  onPreview: (points: CurvePoint[]) => void;
  onCommit: (points: CurvePoint[]) => void;
}

/**
 * Point curve editor (SVG). Tap or click the graph to add a point and drag
 * it; drag points to move them; each point is focusable: arrow keys move it
 * (Shift: by 10), Delete or Backspace removes it. End points cannot be
 * removed. Points have 44 px touch targets.
 */
function CurveEditor({ channel, points, disabled, onPreview, onCommit }: CurveEditorProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; points: CurvePoint[] } | null>(null);
  const [selected, setSelected] = useState<number | null>(null);
  const table = useMemo(() => curveLut(points), [points]);
  const path = useMemo(() => Array.from(table, (y, x) => `${x === 0 ? "M" : "L"}${x} ${SIZE - y}`).join(""), [table]);
  const color = CHANNEL_COLORS[channel];

  const toCurve = (event: PointerEvent): [number, number] => {
    const box = svgRef.current!.getBoundingClientRect();
    return [((event.clientX - box.left) / box.width) * SIZE, SIZE - ((event.clientY - box.top) / box.height) * SIZE];
  };

  const startDrag = (event: PointerEvent<SVGElement>, index: number, current: CurvePoint[]) => {
    event.preventDefault();
    event.stopPropagation();
    drag.current = { index, points: current };
    setSelected(index);
    // Capture keeps the drag when the finger leaves the graph; some engines (WebKit) throw for
    // pointers they do not track, and the drag must still work without it.
    try {
      svgRef.current?.setPointerCapture?.(event.pointerId);
    } catch {
      /* drag continues without capture */
    }
  };

  const onBackgroundDown = (event: PointerEvent<SVGSVGElement>) => {
    if (disabled || (event.pointerType === "mouse" && event.button !== 0)) return;
    const [x, y] = toCurve(event);
    const rounded = Math.round(x);
    if (points.length >= CURVE_MAX_POINTS || points.some((point) => Math.abs(point[0] - rounded) < MIN_GAP + 1)) return;
    const added = normalizeCurve([...points, [rounded, y]]) as CurvePoint[];
    const index = added.findIndex((point) => point[0] === rounded);
    onPreview(added);
    startDrag(event, index, added);
  };

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const current = drag.current;
    if (!current) return;
    const [x, y] = toCurve(event);
    current.points = movePoint(current.points, current.index, x, y);
    onPreview(current.points);
  };

  const onUp = () => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    onCommit(current.points);
  };

  const remove = (index: number) => {
    if (index === 0 || index === points.length - 1) return;
    const next = points.filter((_, i) => i !== index);
    setSelected(null);
    onCommit(next);
  };

  const onPointKey = (event: KeyboardEvent<SVGGElement>, index: number) => {
    if (disabled) return;
    const step = event.shiftKey ? 10 : 1;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (moves[event.key]) {
      event.preventDefault();
      const [dx, dy] = moves[event.key];
      onCommit(movePoint(points, index, points[index][0] + dx, points[index][1] + dy));
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      remove(index);
    }
  };

  const selectedPoint = selected !== null ? points[selected] : undefined;

  return (
    <div className="flex flex-col gap-2">
      <svg
        ref={svgRef}
        viewBox={`-8 -8 ${SIZE + 16} ${SIZE + 16}`}
        className="aspect-square w-full touch-none rounded-md border border-line bg-surface-sunken select-none"
        role="group"
        aria-label={`Courbe ${CURVE_CHANNEL_LABELS[channel]}, ${points.length} points. Touche le graphique pour ajouter un point.`}
        data-testid="curve-editor"
        onPointerDown={onBackgroundDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {[64, 128, 192].map((v) => (
          <g key={v} stroke="var(--line)" strokeWidth={0.75}>
            <line x1={v} y1={0} x2={v} y2={SIZE} />
            <line x1={0} y1={v} x2={SIZE} y2={v} />
          </g>
        ))}
        <rect x={0} y={0} width={SIZE} height={SIZE} fill="none" stroke="var(--line-strong)" strokeWidth={1} />
        <line x1={0} y1={SIZE} x2={SIZE} y2={0} stroke="var(--line-strong)" strokeDasharray="3 4" strokeWidth={0.75} />
        <path d={path} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
        {points.map((point, index) => {
          const end = index === 0 || index === points.length - 1;
          return (
            <g
              key={index}
              role="button"
              tabIndex={disabled ? -1 : 0}
              aria-label={`Point ${index + 1} sur ${points.length} : entrée ${point[0]}, sortie ${point[1]}. Les flèches le déplacent${end ? "" : ", Suppr le retire"}.`}
              aria-pressed={selected === index}
              className="cursor-grab outline-none focus-visible:[&>circle:last-child]:stroke-[var(--focus-ring)]"
              onPointerDown={(event) => !disabled && startDrag(event, index, copyCurve(points))}
              onDoubleClick={() => !disabled && remove(index)}
              onFocus={() => setSelected(index)}
              onKeyDown={(event) => onPointKey(event, index)}
            >
              {/* 44 px touch target at the usual panel width */}
              <circle cx={point[0]} cy={SIZE - point[1]} r={20} fill="transparent" />
              <circle
                cx={point[0]}
                cy={SIZE - point[1]}
                r={selected === index ? 7 : 5.5}
                fill={selected === index ? color : "var(--surface)"}
                stroke={color}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            </g>
          );
        })}
      </svg>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-mono text-xs text-fg-muted tabular-nums" aria-live="polite">
          {selectedPoint ? `Entrée ${selectedPoint[0]} → sortie ${selectedPoint[1]}` : "Sélectionne un point pour le déplacer"}
        </span>
        <div className="flex gap-1">
          <Button
            variant="ghost"
            size="sm"
            className="h-11"
            disabled={disabled || pointForWidestGap(points) === null}
            onClick={() => {
              const point = pointForWidestGap(points);
              if (!point) return;
              const next = normalizeCurve([...points, point]) as CurvePoint[];
              setSelected(next.findIndex((p) => p[0] === point[0]));
              onCommit(next);
            }}
          >
            Ajouter un point
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-11"
            disabled={disabled || selected === null || selected === 0 || selected === points.length - 1}
            onClick={() => selected !== null && remove(selected)}
          >
            Retirer le point
          </Button>
        </div>
      </div>
    </div>
  );
}

function CurvesPanel({ state, disabled, preview, commit }: PhotoToolProps) {
  const [channel, setChannel] = useState<CurveChannel>("rgb");
  const withCurve = (points: CurvePoint[]): PhotoEditState => ({ ...state, curves: { ...state.curves, [channel]: points } });
  const levels = state.levels;
  const setLevels = (patch: Partial<typeof levels>): PhotoEditState => {
    const next = { ...levels, ...patch };
    // Input white stays above input black.
    if (patch.black !== undefined && next.white <= next.black) next.white = Math.min(255, next.black + 1);
    if (patch.white !== undefined && next.white <= next.black) next.black = Math.max(0, next.white - 1);
    return { ...state, levels: next };
  };
  const curve = state.curves[channel] as CurvePoint[];

  return (
    <div className="flex flex-col gap-6">
      <fieldset className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <legend className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Courbes</legend>
          <Button
            variant="ghost"
            size="sm"
            className="h-11"
            disabled={disabled || isIdentityCurve(curve)}
            onClick={() => commit(withCurve(copyCurve(IDENTITY_CURVE)))}
          >
            Réinitialiser {CURVE_CHANNEL_LABELS[channel]}
          </Button>
        </div>
        <SegmentedControl
          label="Canal de la courbe"
          value={channel}
          onValueChange={setChannel}
          options={CURVE_CHANNELS.map((value) => ({ value, label: CURVE_CHANNEL_LABELS[value] }))}
          className="self-start"
        />
        <CurveEditor
          key={channel}
          channel={channel}
          points={curve}
          disabled={disabled}
          onPreview={(points) => preview(withCurve(points))}
          onCommit={(points) => commit(withCurve(points))}
        />
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <legend className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Niveaux</legend>
          <Button variant="ghost" size="sm" className="h-11" disabled={disabled || isNeutralLevels(levels)} onClick={() => commit({ ...state, levels: { ...NEUTRAL_LEVELS } })}>
            Réinitialiser les niveaux
          </Button>
        </div>
        {(Object.keys(LEVELS_PARAMETERS) as (keyof typeof LEVELS_PARAMETERS)[]).map((key) => {
          const spec = LEVELS_PARAMETERS[key];
          return (
            <Slider
              key={key}
              label={spec.label}
              value={levels[key]}
              min={spec.min}
              max={spec.max}
              step={spec.step}
              defaultValue={spec.defaultValue}
              disabled={disabled}
              format={(value) => (key === "gamma" ? value.toFixed(2) : String(Math.round(value)))}
              onInput={(value) => preview(setLevels({ [key]: value }))}
              onCommit={() => commit()}
            />
          );
        })}
      </fieldset>
    </div>
  );
}

export const curvesTool: PhotoTool = { id: "curves", label: "Courbes", icon: "curves", viewer: "result", Panel: CurvesPanel };
