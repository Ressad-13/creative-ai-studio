import { HISTORY_REVERT_TYPE, type ProjectOperation } from "@/types/projects";
import { describeVideoOperation } from "../model/operations";

export function describeVideoHistoryEntry(operation: Pick<ProjectOperation, "type" | "parameters">): string {
  if (operation.type === HISTORY_REVERT_TYPE) {
    const target = operation.parameters.to_sequence;
    if (typeof operation.parameters.version_id === "string") return `Version restaurée (état n° ${String(target)})`;
    return typeof target === "number" ? `Annuler/rétablir : retour à l'état n° ${target}` : "Undo/redo";
  }
  return describeVideoOperation(operation);
}

/** Short list of the latest operations, newest first (the head is marked). */
export function VideoHistoryList({ items, head }: { items: readonly ProjectOperation[]; head: number }) {
  if (items.length === 0) return <p className="text-sm text-fg-muted">Aucune retouche pour l&apos;instant.</p>;
  return (
    <ol aria-label="Dernières retouches" className="flex flex-col gap-1">
      {items.map((operation) => (
        <li
          key={operation.id}
          aria-current={operation.sequence === head ? "step" : undefined}
          className="flex items-baseline gap-2 rounded-md px-2 py-1.5 text-sm text-fg-muted aria-[current=step]:bg-surface-raised aria-[current=step]:text-fg"
        >
          <span className="w-8 shrink-0 font-mono text-xs text-fg-subtle tabular-nums">#{operation.sequence}</span>
          <span className="min-w-0 break-words">{describeVideoHistoryEntry(operation)}</span>
        </li>
      ))}
    </ol>
  );
}
