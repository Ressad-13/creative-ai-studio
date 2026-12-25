"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { cn } from "@/lib/cn";
import { PhotoIcon } from "../components/photo-icons";
import { computeRenderGeometry, outputToSource } from "../model/geometry";
import { applyLayerOperation, normalizeStrokePoints } from "../model/layers";
import { ADJUST_PARAMETERS, type PhotoOperationInput } from "../model/operations";
import { bufferMapping, sourceToBuffer } from "../model/render-layers";
import { ADJUST_KEYS, MAX_LAYERS, MAX_STROKES, type AdjustKey, type PhotoEditState, type PhotoLayer, type PhotoLayerMask } from "../model/state";
import { formatAdjust } from "./adjust-tool";
import { Slider } from "./slider";
import type { PhotoTool, PhotoToolOverlayProps, PhotoToolProps } from "./types";

type MaskKind = PhotoLayerMask["kind"];
type BrushMode = "paint" | "erase";

export interface LayersUi {
  activeLayerId: string | null;
  brushMode: BrushMode;
  /** Brush diameter as a fraction of the original's long edge. */
  brushSize: number;
  brushHardness: number;
  brushFlow: number;
  showMask: boolean;
}

const DEFAULT_UI: LayersUi = { activeLayerId: null, brushMode: "paint", brushSize: 0.08, brushHardness: 0.5, brushFlow: 1, showMask: false };

export function layersUi(toolUi: Record<string, unknown>): LayersUi {
  return { ...DEFAULT_UI, ...(toolUi.layers as Partial<LayersUi> | undefined) };
}

function activeLayer(state: PhotoEditState, ui: LayersUi): PhotoLayer | null {
  return state.layers.find((layer) => layer.id === ui.activeLayerId) ?? state.layers.at(-1) ?? null;
}

const MASK_KINDS: { value: MaskKind; label: string }[] = [
  { value: "full", label: "Entier" },
  { value: "brush", label: "Pinceau" },
  { value: "linear", label: "Linéaire" },
  { value: "radial", label: "Radial" },
];

/** Default gradient of a new mask, in the original's normalized coordinates. */
export function defaultMask(kind: MaskKind): Omit<PhotoLayerMask, "strokes" | "invert"> {
  return {
    kind,
    linear: kind === "linear" ? { x1: 0.5, y1: 0.15, x2: 0.5, y2: 0.6 } : null,
    radial: kind === "radial" ? { cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.3, feather: 50 } : null,
  };
}

/** The photo.layer_mask parameters for a mask (strokes are not part of it). */
export function maskParameters(layerId: string, mask: Omit<PhotoLayerMask, "strokes">): Record<string, unknown> {
  const round = (value: number) => Math.round(value * 10_000) / 10_000;
  const parameters: Record<string, unknown> = { layer_id: layerId, kind: mask.kind, invert: mask.invert };
  if (mask.kind === "linear" && mask.linear) {
    const { x1, y1, x2, y2 } = mask.linear;
    parameters.linear = { x1: round(x1), y1: round(y1), x2: round(x2), y2: round(y2) };
  }
  if (mask.kind === "radial" && mask.radial) {
    const { cx, cy, rx, ry, feather } = mask.radial;
    parameters.radial = { cx: round(cx), cy: round(cy), rx: Math.max(0.0001, round(rx)), ry: Math.max(0.0001, round(ry)), feather: Math.round(feather) };
  }
  return parameters;
}

function withMask(state: PhotoEditState, layerId: string, mask: Omit<PhotoLayerMask, "strokes">): PhotoEditState {
  return applyLayerOperation(state, "photo.layer_mask", maskParameters(layerId, mask));
}

function LayersPanel(props: PhotoToolProps) {
  const { state, disabled, preview, commitOperations, toolUi, setToolUi } = props;
  const ui = layersUi(toolUi);
  const setUi = (patch: Partial<LayersUi>) => setToolUi({ layers: { ...ui, ...patch } });
  const layer = activeLayer(state, ui);
  const pending = useRef<Record<string, number>>({});
  const [name, setName] = useState<{ id: string; value: string } | null>(null);
  const send = (operation: PhotoOperationInput) => commitOperations([operation]);

  const addLayer = () => {
    const id = globalThis.crypto.randomUUID();
    const used = new Set(state.layers.map((item) => item.name));
    let index = state.layers.length + 1;
    while (used.has(`Calque ${index}`)) index += 1;
    send({ type: "photo.layer_add", parameters: { layer_id: id, name: `Calque ${index}` } });
    setUi({ activeLayerId: id });
  };

  // Top layer first, as in every editor.
  const ordered = [...state.layers].reverse();

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Calques de réglage</h3>
        <Button variant="secondary" size="sm" className="h-11" disabled={disabled || state.layers.length >= MAX_LAYERS} onClick={addLayer}>
          <PhotoIcon name="layers" size={18} />
          Ajouter un calque
        </Button>
      </div>
      {state.layers.length === 0 ? (
        <p className="text-sm text-fg-muted">
          Un calque applique ses propres réglages de lumière et de couleur à travers un masque : toute la photo, un pinceau, ou un dégradé linéaire ou radial. Jusqu&apos;à {MAX_LAYERS} calques.
        </p>
      ) : (
        <ul aria-label="Calques" className="flex flex-col gap-1">
          {ordered.map((item) => {
            const index = state.layers.indexOf(item);
            const selected = item.id === layer?.id;
            return (
              <li key={item.id} className={cn("flex items-center gap-1 rounded-md border px-1", selected ? "border-line-strong bg-surface-raised" : "border-transparent")}>
                <button
                  type="button"
                  aria-pressed={selected}
                  aria-label={`Modifier ${item.name}`}
                  onClick={() => setUi({ activeLayerId: item.id })}
                  className={cn("min-h-11 min-w-0 flex-1 truncate px-2 text-left text-sm", selected ? "text-fg" : "text-fg-muted", !item.visible && "line-through")}
                >
                  {item.name}
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={item.visible ? `Masquer ${item.name}` : `Afficher ${item.name}`}
                  aria-pressed={!item.visible}
                  disabled={disabled}
                  onClick={() => send({ type: "photo.layer_update", parameters: { layer_id: item.id, visible: !item.visible } })}
                >
                  <PhotoIcon name={item.visible ? "eye" : "eyeOff"} size={18} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Monter ${item.name}`}
                  disabled={disabled || index === state.layers.length - 1}
                  onClick={() => send({ type: "photo.layer_move", parameters: { layer_id: item.id, index: index + 1 } })}
                >
                  <PhotoIcon name="arrowUp" size={18} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Descendre ${item.name}`}
                  disabled={disabled || index === 0}
                  onClick={() => send({ type: "photo.layer_move", parameters: { layer_id: item.id, index: index - 1 } })}
                >
                  <PhotoIcon name="arrowDown" size={18} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Supprimer ${item.name}`}
                  disabled={disabled}
                  onClick={() => send({ type: "photo.layer_remove", parameters: { layer_id: item.id } })}
                >
                  <PhotoIcon name="trash" size={18} />
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {layer && (
        <div className="flex flex-col gap-5" data-testid="layer-editor">
          <label className="flex flex-col gap-1 text-sm text-fg">
            Nom du calque
            <Input
              value={name?.id === layer.id ? name.value : layer.name}
              maxLength={60}
              disabled={disabled}
              onChange={(event) => setName({ id: layer.id, value: event.target.value })}
              onBlur={() => {
                const value = name?.id === layer.id ? name.value.trim() : layer.name;
                setName(null);
                if (value && value !== layer.name) send({ type: "photo.layer_update", parameters: { layer_id: layer.id, name: value } });
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") event.currentTarget.blur();
              }}
            />
          </label>
          <Slider
            label="Opacité du calque"
            value={Math.round(layer.opacity * 100)}
            min={0}
            max={100}
            step={1}
            defaultValue={100}
            disabled={disabled}
            format={(value) => `${Math.round(value)} %`}
            onInput={(value) => {
              pending.current.opacity = value / 100;
              preview(applyLayerOperation(state, "photo.layer_update", { layer_id: layer.id, opacity: value / 100 }));
            }}
            onCommit={() => {
              const opacity = pending.current.opacity ?? layer.opacity;
              delete pending.current.opacity;
              send({ type: "photo.layer_update", parameters: { layer_id: layer.id, opacity } });
            }}
          />

          <MaskEditor {...props} layer={layer} ui={ui} setUi={setUi} />

          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Réglages du calque</legend>
            {ADJUST_KEYS.map((key: AdjustKey) => {
              const spec = ADJUST_PARAMETERS[key];
              return (
                <Slider
                  key={`${layer.id}-${key}`}
                  label={`Calque, ${spec.label.toLowerCase()}`}
                  value={layer.adjust[key]}
                  min={spec.min}
                  max={spec.max}
                  step={spec.step}
                  disabled={disabled}
                  format={(value) => formatAdjust(key, value)}
                  onInput={(value) => {
                    pending.current[key] = value;
                    preview(applyLayerOperation(state, "photo.layer_update", { layer_id: layer.id, adjust: { [key]: value } }));
                  }}
                  onCommit={() => {
                    const value = pending.current[key] ?? layer.adjust[key];
                    delete pending.current[key];
                    send({ type: "photo.layer_update", parameters: { layer_id: layer.id, adjust: { [key]: value } } });
                  }}
                />
              );
            })}
          </fieldset>
        </div>
      )}
    </div>
  );
}

function MaskEditor({
  state,
  disabled,
  preview,
  commitOperations,
  layer,
  ui,
  setUi,
}: PhotoToolProps & { layer: PhotoLayer; ui: LayersUi; setUi: (patch: Partial<LayersUi>) => void }) {
  const mask = layer.mask;
  const featherRef = useRef<number | null>(null);
  const setMask = (next: Omit<PhotoLayerMask, "strokes">) => commitOperations([{ type: "photo.layer_mask", parameters: maskParameters(layer.id, next) }]);
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-1 text-xs font-medium tracking-[0.08em] text-fg-muted uppercase">Masque</legend>
      <SegmentedControl
        label="Type de masque"
        value={mask.kind}
        options={MASK_KINDS}
        onValueChange={(kind) => {
          if (disabled || kind === mask.kind) return;
          setMask({ ...defaultMask(kind), invert: mask.invert });
        }}
        className="self-start"
      />
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          className="h-11"
          aria-pressed={mask.invert}
          disabled={disabled}
          onClick={() => setMask({ ...mask, invert: !mask.invert })}
        >
          Inverser le masque
        </Button>
        <Button variant="secondary" size="sm" className="h-11" aria-pressed={ui.showMask} onClick={() => setUi({ showMask: !ui.showMask })}>
          Afficher le masque
        </Button>
      </div>
      {mask.kind === "brush" && (
        <div className="flex flex-col gap-2">
          <p className="text-sm text-fg-muted">Peins sur la photo pour choisir où le calque s&apos;applique ; Gommer le retire.</p>
          <SegmentedControl
            label="Pinceau"
            value={ui.brushMode}
            options={[
              { value: "paint", label: "Peindre" },
              { value: "erase", label: "Gommer" },
            ]}
            onValueChange={(brushMode) => setUi({ brushMode })}
            className="self-start"
          />
          <Slider label="Taille du pinceau" value={Math.round(ui.brushSize * 1000) / 10} min={0.5} max={30} step={0.5} defaultValue={8} format={(v) => `${v.toFixed(1)} %`} onInput={(v) => setUi({ brushSize: v / 100 })} onCommit={() => undefined} />
          <Slider label="Dureté du pinceau" value={Math.round(ui.brushHardness * 100)} min={0} max={100} step={1} defaultValue={50} format={(v) => `${Math.round(v)} %`} onInput={(v) => setUi({ brushHardness: v / 100 })} onCommit={() => undefined} />
          <Slider label="Flux du pinceau" value={Math.round(ui.brushFlow * 100)} min={5} max={100} step={1} defaultValue={100} format={(v) => `${Math.round(v)} %`} onInput={(v) => setUi({ brushFlow: v / 100 })} onCommit={() => undefined} />
          <div className="flex items-center justify-between gap-2 text-sm text-fg-muted">
            <span>
              {mask.strokes.length} / {MAX_STROKES} strokes
            </span>
            <Button variant="ghost" size="sm" className="h-11" disabled={disabled || mask.strokes.length === 0} onClick={() => setMask({ ...mask })}>
              Effacer le masque
            </Button>
          </div>
        </div>
      )}
      {mask.kind === "linear" && <p className="text-sm text-fg-muted">Fais glisser les deux poignées sur la photo : effet complet à la poignée pleine, aucun après la poignée creuse.</p>}
      {mask.kind === "radial" && mask.radial && (
        <>
          <p className="text-sm text-fg-muted">Fais glisser le centre et les deux poignées de bord sur la photo.</p>
          <Slider
            label="Contour du masque"
            value={mask.radial.feather}
            min={0}
            max={100}
            step={1}
            defaultValue={50}
            disabled={disabled}
            format={(v) => String(Math.round(v))}
            onInput={(feather) => {
              featherRef.current = feather;
              preview(withMask(state, layer.id, { ...mask, radial: { ...mask.radial!, feather } }));
            }}
            onCommit={() => {
              const feather = featherRef.current ?? mask.radial!.feather;
              featherRef.current = null;
              setMask({ ...mask, radial: { ...mask.radial!, feather } });
            }}
          />
        </>
      )}
    </fieldset>
  );
}

// --- Overlay: brush strokes and gradient handles ---------------------------

interface FrameMapping {
  /** Frame (CSS px) -> original normalized coordinates. */
  toSource: (x: number, y: number) => [number, number];
  /** Original normalized coordinates -> frame (CSS px). */
  toFrame: (u: number, v: number) => [number, number];
  /** CSS px per original pixel. */
  scale: number;
  long: number;
}

function frameMapping(state: PhotoEditState, source: { width: number; height: number }, frame: { width: number; height: number }): FrameMapping {
  const geometry = computeRenderGeometry(state, source.width, source.height);
  const k = frame.width / geometry.width;
  const mapping = bufferMapping(geometry, k);
  return {
    toSource: (x, y) => {
      const s = outputToSource(geometry, x / k, y / k);
      return [s.x / source.width, s.y / source.height];
    },
    toFrame: (u, v) => {
      const [bx, by] = sourceToBuffer(mapping, u * source.width, v * source.height);
      return [bx + 0.5, by + 0.5];
    },
    scale: mapping.scale,
    long: Math.max(source.width, source.height),
  };
}

function LayersOverlay(props: PhotoToolOverlayProps) {
  const { state, source, frame, disabled, toolUi } = props;
  const ui = layersUi(toolUi);
  const layer = activeLayer(state, ui);
  if (!source || !layer || disabled) return null;
  const mapping = frameMapping(state, source, frame);
  if (layer.mask.kind === "brush") return <BrushOverlay {...props} layer={layer} ui={ui} mapping={mapping} />;
  if (layer.mask.kind === "linear" || layer.mask.kind === "radial") return <GradientOverlay {...props} layer={layer} mapping={mapping} />;
  return null;
}

function BrushOverlay({ state, preview, commitOperations, cancelPreview, layer, ui, mapping }: PhotoToolOverlayProps & { layer: PhotoLayer; ui: LayersUi; mapping: FrameMapping }) {
  const points = useRef<[number, number][] | null>(null);
  /** The state when the stroke started (the preview adds the stroke to it, once). */
  const base = useRef<PhotoEditState>(state);
  const [cursor, setCursor] = useState<[number, number] | null>(null);
  const radius = (ui.brushSize * mapping.long * mapping.scale) / 2;
  const full = layer.mask.strokes.length >= MAX_STROKES;

  const local = (event: PointerEvent<HTMLDivElement>): [number, number] => {
    const box = event.currentTarget.getBoundingClientRect();
    return [event.clientX - box.left, event.clientY - box.top];
  };
  const stroke = (list: [number, number][]) => ({
    layer_id: layer.id,
    mode: ui.brushMode,
    size: Math.min(0.5, Math.max(0.001, Math.round(ui.brushSize * 10_000) / 10_000)),
    hardness: ui.brushHardness,
    flow: ui.brushFlow,
    points: normalizeStrokePoints(list),
  });
  const onDown = (event: PointerEvent<HTMLDivElement>) => {
    if (full || (event.pointerType === "mouse" && event.button !== 0)) return;
    event.stopPropagation();
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const [x, y] = local(event);
    base.current = state;
    points.current = [mapping.toSource(x, y)];
    preview(applyLayerOperation(base.current, "photo.mask_stroke", stroke(points.current)));
  };
  const onMove = (event: PointerEvent<HTMLDivElement>) => {
    const [x, y] = local(event);
    setCursor([x, y]);
    if (!points.current) return;
    event.stopPropagation();
    points.current.push(mapping.toSource(x, y));
    preview(applyLayerOperation(base.current, "photo.mask_stroke", stroke(points.current)));
  };
  const onUp = (event: PointerEvent<HTMLDivElement>) => {
    const list = points.current;
    points.current = null;
    if (!list) return;
    event.stopPropagation();
    commitOperations([{ type: "photo.mask_stroke", parameters: stroke(list) }]);
  };
  return (
    <div
      data-testid="brush-surface"
      aria-hidden
      className={cn("absolute inset-0 touch-none", full ? "cursor-not-allowed" : "cursor-crosshair")}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerCancel={() => {
        points.current = null;
        cancelPreview();
      }}
      onPointerLeave={() => setCursor(null)}
    >
      {cursor && (
        <span
          className="pointer-events-none absolute rounded-full border border-white/90 shadow-[0_0_0_1px_rgb(0_0_0/0.6)]"
          style={{ left: cursor[0] - radius, top: cursor[1] - radius, width: radius * 2, height: radius * 2 }}
        />
      )}
    </div>
  );
}

type Handle = "start" | "end" | "centre" | "rx" | "ry";

function GradientOverlay({ state, preview, commitOperations, layer, mapping }: PhotoToolOverlayProps & { layer: PhotoLayer; mapping: FrameMapping }) {
  const drag = useRef<{ handle: Handle; mask: Omit<PhotoLayerMask, "strokes"> } | null>(null);
  const mask = layer.mask;

  const moved = (current: Omit<PhotoLayerMask, "strokes">, handle: Handle, u: number, v: number): Omit<PhotoLayerMask, "strokes"> => {
    const clamp = (value: number) => Math.min(2, Math.max(-1, value));
    if (current.kind === "linear" && current.linear) {
      const linear = { ...current.linear };
      if (handle === "start") Object.assign(linear, { x1: clamp(u), y1: clamp(v) });
      if (handle === "end") Object.assign(linear, { x2: clamp(u), y2: clamp(v) });
      if (Math.abs(linear.x1 - linear.x2) < 0.001 && Math.abs(linear.y1 - linear.y2) < 0.001) return current;
      return { ...current, linear };
    }
    if (current.kind === "radial" && current.radial) {
      const radial = { ...current.radial };
      if (handle === "centre") Object.assign(radial, { cx: clamp(u), cy: clamp(v) });
      if (handle === "rx") radial.rx = Math.min(2, Math.max(0.01, Math.abs(u - radial.cx)));
      if (handle === "ry") radial.ry = Math.min(2, Math.max(0.01, Math.abs(v - radial.cy)));
      return { ...current, radial };
    }
    return current;
  };

  const handles: { id: Handle; u: number; v: number; label: string; filled: boolean }[] = [];
  if (mask.kind === "linear" && mask.linear) {
    handles.push({ id: "start", u: mask.linear.x1, v: mask.linear.y1, label: "Début du dégradé (effet complet)", filled: true });
    handles.push({ id: "end", u: mask.linear.x2, v: mask.linear.y2, label: "Fin du dégradé (sans effet)", filled: false });
  } else if (mask.kind === "radial" && mask.radial) {
    const { cx, cy, rx, ry } = mask.radial;
    handles.push({ id: "centre", u: cx, v: cy, label: "Centre radial", filled: true });
    handles.push({ id: "rx", u: cx + rx, v: cy, label: "Largeur radiale", filled: false });
    handles.push({ id: "ry", u: cx, v: cy + ry, label: "Hauteur radiale", filled: false });
  }

  const outline =
    mask.kind === "radial" && mask.radial
      ? Array.from({ length: 49 }, (_, i) => {
          const angle = (i / 48) * Math.PI * 2;
          return mapping.toFrame(mask.radial!.cx + mask.radial!.rx * Math.cos(angle), mask.radial!.cy + mask.radial!.ry * Math.sin(angle)).join(",");
        }).join(" ")
      : null;
  const line = mask.kind === "linear" && mask.linear ? [mapping.toFrame(mask.linear.x1, mask.linear.y1), mapping.toFrame(mask.linear.x2, mask.linear.y2)] : null;

  const commit = (next: Omit<PhotoLayerMask, "strokes">) => commitOperations([{ type: "photo.layer_mask", parameters: maskParameters(layer.id, next) }]);

  const onKey = (event: KeyboardEvent<SVGGElement>, handle: Handle, u: number, v: number) => {
    const step = event.shiftKey ? 0.05 : 0.01;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    event.stopPropagation();
    // Arrow keys move in the original's coordinates (the stored frame).
    commit(moved(mask, handle, u + move[0], v + move[1]));
  };

  return (
    <svg className="absolute inset-0 h-full w-full overflow-visible" data-testid="gradient-handles">
      {line && (
        <line x1={line[0][0]} y1={line[0][1]} x2={line[1][0]} y2={line[1][1]} stroke="white" strokeWidth={1.5} strokeDasharray="5 4" style={{ filter: "drop-shadow(0 0 1px rgb(0 0 0 / 0.8))" }} />
      )}
      {outline && <polyline points={outline} fill="none" stroke="white" strokeWidth={1.5} strokeDasharray="5 4" style={{ filter: "drop-shadow(0 0 1px rgb(0 0 0 / 0.8))" }} />}
      {handles.map((handle) => {
        const [x, y] = mapping.toFrame(handle.u, handle.v);
        return (
          <g
            key={handle.id}
            role="button"
            tabIndex={0}
            aria-label={`${handle.label}. Les flèches le déplacent.`}
            className="cursor-grab touch-none outline-none focus-visible:[&>circle:last-child]:stroke-[var(--focus-ring)]"
            data-handle={handle.id}
            onPointerDown={(event) => {
              event.stopPropagation();
              event.preventDefault();
              (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
              drag.current = { handle: handle.id, mask: { ...mask } };
            }}
            onPointerMove={(event) => {
              if (!drag.current) return;
              event.stopPropagation();
              const box = (event.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
              const [u, v] = mapping.toSource(event.clientX - box.left, event.clientY - box.top);
              drag.current.mask = moved(drag.current.mask, drag.current.handle, u, v);
              preview(withMask(state, layer.id, drag.current.mask));
            }}
            onPointerUp={(event) => {
              const current = drag.current;
              drag.current = null;
              if (!current) return;
              event.stopPropagation();
              commit(current.mask);
            }}
            onKeyDown={(event) => onKey(event, handle.id, handle.u, handle.v)}
          >
            <circle cx={x} cy={y} r={22} fill="transparent" />
            <circle cx={x} cy={y} r={8} fill={handle.filled ? "white" : "rgb(0 0 0 / 0.35)"} stroke="white" strokeWidth={2} style={{ filter: "drop-shadow(0 0 1px rgb(0 0 0 / 0.8))" }} />
          </g>
        );
      })}
    </svg>
  );
}

export const layersTool: PhotoTool = {
  id: "layers",
  label: "Calques",
  icon: "layers",
  viewer: "result",
  Panel: LayersPanel,
  Overlay: LayersOverlay,
  maskOverlay: ({ state, toolUi }) => {
    const ui = layersUi(toolUi);
    return ui.showMask ? (activeLayer(state, ui)?.id ?? null) : null;
  },
};
