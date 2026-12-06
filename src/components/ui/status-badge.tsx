import { moduleStatusLabels } from "@/config/modules";
import { cn } from "@/lib/cn";
import type { ModuleStatus } from "@/types/module";

const tone: Record<ModuleStatus, string> = {
  not_started: "text-fg-subtle border-line bg-surface-raised",
  in_progress: "text-warning border-warning/30 bg-warning/10",
  implemented: "text-info border-info/30 bg-info/10",
  testing: "text-info border-info/30 bg-info/10",
  completed: "text-success border-success/30 bg-success/10",
  blocked: "text-danger border-danger/30 bg-danger/10",
};

export function StatusBadge({ status, className }: { status: ModuleStatus; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-medium tracking-wide uppercase",
        tone[status],
        className,
      )}
    >
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {moduleStatusLabels[status]}
    </span>
  );
}
