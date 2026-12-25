import { Pill, type PillTone } from "@/components/ui/pill";
import type { NodeStatus, RunStatus } from "@/services/workflows/types";

export const runStatusLabels: Record<RunStatus, string> = {
  queued: "En file d'attente",
  running: "En cours",
  succeeded: "Réussie",
  failed: "Échec",
  cancelled: "Annulé",
};

export const nodeStatusLabels: Record<NodeStatus, string> = {
  pending: "En attente",
  running: "En cours",
  succeeded: "Terminé",
  failed: "Échec",
  skipped: "Ignorée",
  cancelled: "Annulé",
};

const tones: Record<RunStatus | NodeStatus, PillTone> = {
  queued: "neutral",
  pending: "neutral",
  running: "info",
  succeeded: "success",
  failed: "danger",
  cancelled: "warning",
  skipped: "neutral",
};

/** Status of a run as the server reports it; the text always states it (not only the color). */
export function RunStatusPill({ status }: { status: RunStatus }) {
  return (
    <Pill tone={tones[status]} pulse={status === "running"}>
      {runStatusLabels[status]}
    </Pill>
  );
}

export function NodeStatusPill({ status }: { status: NodeStatus }) {
  return (
    <Pill tone={tones[status]} pulse={status === "running"}>
      {nodeStatusLabels[status]}
    </Pill>
  );
}
