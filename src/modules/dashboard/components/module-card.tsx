import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";
import type { ModuleDefinition } from "@/types/module";

export function ModuleCard({ module }: { module: ModuleDefinition }) {
  return (
    <Link
      href={`/${module.id}`}
      className="group flex h-full flex-col gap-4 rounded-lg border border-line bg-surface p-5 shadow-panel transition-[border-color,background-color,transform] duration-200 hover:-translate-y-0.5 hover:border-line-strong hover:bg-surface-raised"
    >
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-10 place-items-center rounded-md border border-line bg-surface-raised text-fg-muted transition-colors group-hover:text-accent">
          <Icon name={module.icon} />
        </span>
        <StatusBadge status={module.status} />
      </div>
      <div className="flex-1">
        <h3 className="text-sm font-semibold text-fg">{module.name}</h3>
        <p className="mt-1 text-sm leading-relaxed text-fg-muted">{module.summary}</p>
      </div>
      <div className="flex items-center justify-between text-xs text-fg-subtle">
        <span>Roadmap phase {module.roadmapPhase}</span>
        <Icon
          name="arrowRight"
          size={16}
          className="transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-fg-muted"
        />
      </div>
    </Link>
  );
}
