"use client";

import { useRef, useState, type DragEvent, type KeyboardEvent, type PointerEvent } from "react";
import { cn } from "@/lib/cn";
import { NODE_WIDTH, type Catalog } from "@/services/workflows/graph";
import type { GraphNode, NodeStatus, PortSpec, ValidationIssue, WorkflowGraph } from "@/services/workflows/types";
import { NodeStatusPill } from "./run-status";

/**
 * Visual node editor: nodes are positioned cards, connections are SVG curves.
 *
 * - Move a node by dragging its title bar (mouse, pen or touch: pointer events),
 *   or with the arrow keys when it has focus (Shift: larger steps).
 * - Connect by dragging from an output port to an input port, or by activating
 *   an output port then an input port (click, tap, Enter or Space). Escape cancels.
 * - Drop a node type from the palette onto the canvas to add it there.
 * Port targets are 44 × 44 px (the visible dot is smaller).
 */
export const PORT_SPACING = 44;
const HEADER = 56;

export function nodeHeight(inputs: number, outputs: number): number {
  return HEADER + Math.max(1, inputs, outputs) * PORT_SPACING + 8;
}

function portY(node: GraphNode, index: number): number {
  return node.position.y + HEADER + index * PORT_SPACING + PORT_SPACING / 2;
}

interface PendingLink {
  source: string;
  port: string;
  type: PortSpec["type"];
  /** Pointer position while dragging (canvas coordinates); null for click-to-connect. */
  at: { x: number; y: number } | null;
  /** The pointer moved since it was pressed on the output port (a drag, not a tap). */
  moved?: boolean;
}

export interface NodeCanvasProps {
  graph: WorkflowGraph;
  catalog: Catalog;
  issues: readonly ValidationIssue[];
  selected: string | null;
  nodeStatuses: ReadonlyMap<string, NodeStatus>;
  onSelect: (nodeId: string | null) => void;
  onMove: (nodeId: string, position: { x: number; y: number }) => void;
  onConnect: (source: string, sourcePort: string, target: string, targetPort: string) => void;
  onRemove: (nodeId: string) => void;
  onDropType: (type: string, position: { x: number; y: number }) => void;
}

export const PALETTE_MIME = "application/x-workflow-node-type";

export function NodeCanvas({ graph, catalog, issues, selected, nodeStatuses, onSelect, onMove, onConnect, onRemove, onDropType }: NodeCanvasProps) {
  const surface = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; dx: number; dy: number; x: number; y: number } | null>(null);
  const [pending, setPending] = useState<PendingLink | null>(null);
  // The click that follows a tap on an output port must not toggle the link off again.
  const skipClick = useRef(false);

  const toCanvas = (clientX: number, clientY: number) => {
    const rect = surface.current?.getBoundingClientRect();
    return { x: clientX - (rect?.left ?? 0), y: clientY - (rect?.top ?? 0) };
  };
  const position = (node: GraphNode) => (drag?.id === node.id ? { x: drag.x, y: drag.y } : node.position);
  const placed = graph.nodes.map((node) => ({ ...node, position: position(node) }));
  const byId = new Map(placed.map((node) => [node.id, node]));
  const errorCount = (nodeId: string) => issues.filter((item) => item.node_id === nodeId && item.severity === "error").length;

  const width = Math.max(640, ...placed.map((node) => node.position.x + NODE_WIDTH + 80));
  const height = Math.max(420, ...placed.map((node) => node.position.y + 260));

  function startMove(event: PointerEvent<HTMLDivElement>, node: GraphNode) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const at = toCanvas(event.clientX, event.clientY);
    setDrag({ id: node.id, dx: at.x - node.position.x, dy: at.y - node.position.y, x: node.position.x, y: node.position.y });
    onSelect(node.id);
  }

  function continueMove(event: PointerEvent<HTMLDivElement>) {
    if (!drag) return;
    const at = toCanvas(event.clientX, event.clientY);
    setDrag({ ...drag, x: Math.max(0, at.x - drag.dx), y: Math.max(0, at.y - drag.dy) });
  }

  function endMove() {
    if (!drag) return;
    const node = graph.nodes.find((item) => item.id === drag.id);
    if (node && (node.position.x !== drag.x || node.position.y !== drag.y)) onMove(drag.id, { x: drag.x, y: drag.y });
    setDrag(null);
  }

  function onNodeKey(event: KeyboardEvent<HTMLDivElement>, node: GraphNode) {
    if (event.target !== event.currentTarget) return;
    const step = event.shiftKey ? 40 : 8;
    const moves: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (event.key in moves) {
      event.preventDefault();
      const [dx, dy] = moves[event.key];
      onMove(node.id, { x: node.position.x + dx, y: node.position.y + dy });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      onRemove(node.id);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelect(node.id);
    }
  }

  function startLink(event: PointerEvent<HTMLButtonElement>, node: GraphNode, port: PortSpec) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.stopPropagation();
    // Released elsewhere than on an input port: falls back to click-to-connect.
    (event.target as HTMLElement).releasePointerCapture?.(event.pointerId);
    setPending({ source: node.id, port: port.name, type: port.type, at: toCanvas(event.clientX, event.clientY), moved: false });
  }

  function finishLinkAt(clientX: number, clientY: number) {
    if (!pending?.at) return;
    if (!pending.moved) {
      // A tap: keep the source selected, the next tap on an input connects.
      skipClick.current = true;
      setPending({ ...pending, at: null });
      return;
    }
    const element = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>("[data-input-port]");
    if (element?.dataset.node && element.dataset.inputPort) {
      onConnect(pending.source, pending.port, element.dataset.node, element.dataset.inputPort);
    }
    setPending(null);
  }

  function clickInput(node: GraphNode, port: PortSpec) {
    if (!pending) {
      onSelect(node.id);
      return;
    }
    onConnect(pending.source, pending.port, node.id, port.name);
    setPending(null);
  }

  const pendingFrom = pending ? byId.get(pending.source) : undefined;
  const pendingSpec = pendingFrom ? catalog.get(pendingFrom.type) : undefined;
  const pendingIndex = pendingSpec?.outputs.findIndex((port) => port.name === pending?.port) ?? -1;

  return (
    <div
      className="relative h-[60vh] min-h-96 overflow-auto rounded-lg border border-line bg-surface-sunken"
      onKeyDown={(event) => {
        if (event.key === "Escape" && pending) {
          event.preventDefault();
          setPending(null);
        }
      }}
    >
      <div
        ref={surface}
        role="application"
        aria-label="Canevas de l'automatisation"
        aria-roledescription="éditeur d'étapes"
        className="relative"
        style={{
          width,
          height,
          backgroundImage: "radial-gradient(var(--color-line) 1px, transparent 1px)",
          backgroundSize: "24px 24px",
        }}
        onPointerMove={(event) => {
          if (drag) continueMove(event);
          if (pending?.at) setPending({ ...pending, at: toCanvas(event.clientX, event.clientY), moved: true });
        }}
        onPointerUp={(event) => {
          endMove();
          if (pending?.at) finishLinkAt(event.clientX, event.clientY);
        }}
        onPointerDown={(event) => {
          if (event.target === event.currentTarget) onSelect(null);
        }}
        onDragOver={(event: DragEvent<HTMLDivElement>) => {
          if (event.dataTransfer.types.includes(PALETTE_MIME)) event.preventDefault();
        }}
        onDrop={(event: DragEvent<HTMLDivElement>) => {
          const type = event.dataTransfer.getData(PALETTE_MIME);
          if (!type) return;
          event.preventDefault();
          const at = toCanvas(event.clientX, event.clientY);
          onDropType(type, { x: Math.max(0, at.x - NODE_WIDTH / 2), y: Math.max(0, at.y - 20) });
        }}
      >
        <svg className="pointer-events-none absolute inset-0" width={width} height={height} aria-hidden="true">
          {graph.edges.map((edge) => {
            const source = byId.get(edge.source);
            const target = byId.get(edge.target);
            const sourceSpec = source && catalog.get(source.type);
            const targetSpec = target && catalog.get(target.type);
            if (!source || !target || !sourceSpec || !targetSpec) return null;
            const out = sourceSpec.outputs.findIndex((port) => port.name === edge.source_port);
            const input = targetSpec.inputs.findIndex((port) => port.name === edge.target_port);
            if (out < 0 || input < 0) return null;
            const x1 = source.position.x + NODE_WIDTH;
            const y1 = portY(source, out);
            const x2 = target.position.x;
            const y2 = portY(target, input);
            const bend = Math.max(40, Math.abs(x2 - x1) / 2);
            const broken = issues.some((item) => item.edge_id === edge.id && item.severity === "error");
            return (
              <path
                key={edge.id}
                d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`}
                fill="none"
                strokeWidth={2}
                className={broken ? "stroke-danger" : sourceSpec.outputs[out].type === "text" ? "stroke-info" : "stroke-accent"}
                strokeDasharray={broken ? "6 4" : undefined}
              />
            );
          })}
          {pendingFrom && pending?.at && pendingIndex >= 0 && (
            <path
              d={`M ${pendingFrom.position.x + NODE_WIDTH} ${portY(pendingFrom, pendingIndex)} L ${pending.at.x} ${pending.at.y}`}
              fill="none"
              strokeWidth={2}
              strokeDasharray="4 4"
              className="stroke-fg-muted"
            />
          )}
        </svg>
        {placed.map((node) => {
          const spec = catalog.get(node.type);
          const errors = errorCount(node.id);
          const status = nodeStatuses.get(node.id);
          const label = spec?.label ?? node.type;
          return (
            <div
              key={node.id}
              role="group"
              tabIndex={0}
              aria-label={`${label} (${node.id})${errors ? `, ${errors} problème${errors > 1 ? "s" : ""}` : ""}`}
              data-node-id={node.id}
              className={cn(
                "absolute flex flex-col rounded-lg border bg-surface-raised shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                selected === node.id ? "border-accent ring-1 ring-accent" : errors ? "border-danger" : "border-line",
                spec && !spec.available && "opacity-80",
              )}
              style={{ left: node.position.x, top: node.position.y, width: NODE_WIDTH, height: nodeHeight(spec?.inputs.length ?? 0, spec?.outputs.length ?? 0) }}
              onKeyDown={(event) => onNodeKey(event, node)}
              onFocus={(event) => {
                if (event.target === event.currentTarget) onSelect(node.id);
              }}
            >
              <div
                className="flex h-14 cursor-grab touch-none items-center gap-2 border-b border-line px-3 select-none active:cursor-grabbing"
                onPointerDown={(event) => startMove(event, node)}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{label}</span>
                  <span className="block truncate text-2xs text-fg-subtle">{node.id}</span>
                </span>
                {status ? (
                  <NodeStatusPill status={status} />
                ) : errors ? (
                  <span className="rounded-full bg-danger/15 px-2 text-2xs font-semibold text-danger">{errors}</span>
                ) : null}
              </div>
              {(spec?.inputs ?? []).map((port, index) => (
                <button
                  key={`in-${port.name}`}
                  type="button"
                  data-input-port={port.name}
                  data-node={node.id}
                  aria-label={`${label} ${node.id}: entrée ${port.label} (${port.type})${pending ? ", relier ici" : ""}`}
                  className={cn(
                    "absolute -left-[22px] flex h-11 w-11 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
                    pending && pending.type !== port.type && "opacity-30",
                  )}
                  style={{ top: HEADER + index * PORT_SPACING }}
                  onClick={() => clickInput(node, port)}
                  onPointerUp={(event) => {
                    if (pending?.at && pending.moved) {
                      event.stopPropagation();
                      onConnect(pending.source, pending.port, node.id, port.name);
                      setPending(null);
                    }
                  }}
                >
                  <span className={cn("h-3.5 w-3.5 rounded-full border-2 bg-surface", port.type === "text" ? "border-info" : "border-accent")} />
                  <span className="pointer-events-none absolute left-11 text-2xs whitespace-nowrap text-fg-muted">
                    {port.label}
                    {!port.required && " (facultatif)"}
                  </span>
                </button>
              ))}
              {(spec?.outputs ?? []).map((port, index) => (
                <button
                  key={`out-${port.name}`}
                  type="button"
                  aria-pressed={pending?.source === node.id && pending.port === port.name}
                  aria-label={`${label} ${node.id}: sortie ${port.label} (${port.type}), relier à partir d'ici`}
                  className="absolute -right-[22px] flex h-11 w-11 touch-none items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-focus-ring aria-pressed:bg-accent-soft"
                  style={{ top: HEADER + index * PORT_SPACING }}
                  onPointerDown={(event) => startLink(event, node, port)}
                  onClick={() => {
                    if (skipClick.current) {
                      skipClick.current = false;
                      return;
                    }
                    if (pending?.source === node.id && pending.port === port.name) setPending(null);
                    else setPending({ source: node.id, port: port.name, type: port.type, at: null });
                  }}
                >
                  <span className={cn("h-3.5 w-3.5 rounded-full", port.type === "text" ? "bg-info" : "bg-accent")} />
                </button>
              ))}
            </div>
          );
        })}
      </div>
      {pending && !pending.at && (
        <p role="status" className="sticky bottom-2 left-2 m-2 inline-block rounded-md bg-surface-raised px-3 py-2 text-sm shadow">
          Choisis une entrée à relier ({pending.type}). Échap annule.
        </p>
      )}
    </div>
  );
}
