import { moduleStatusLabels } from "@/config/modules";
import type { ModuleStatus } from "@/types/module";
import { Pill, type PillTone } from "./pill";

const tone: Record<ModuleStatus, PillTone> = {
  not_started: "neutral",
  in_progress: "warning",
  implemented: "info",
  testing: "info",
  completed: "success",
  blocked: "danger",
};

export function StatusBadge({ status, className }: { status: ModuleStatus; className?: string }) {
  return (
    <Pill tone={tone[status]} className={className}>
      {moduleStatusLabels[status]}
    </Pill>
  );
}
