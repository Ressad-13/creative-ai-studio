import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { StatusBadge } from "@/components/ui/status-badge";
import { cn } from "@/lib/cn";
import type { ModuleDefinition } from "@/types/module";

/**
 * Studio tile of the dashboard. The status comes from src/config/modules.ts;
 * a module that is not started says so instead of inviting the user in.
 */
export function ModuleCard({ module, featured = false }: { module: ModuleDefinition; featured?: boolean }) {
  const notStarted = module.status === "not_started";
  return (
    <Link
      href={`/${module.id}`}
      className={cn(
        "group relative flex h-full flex-col gap-4 overflow-hidden rounded-lg border bg-surface p-5 shadow-panel",
        "transition-[border-color,background-color,transform,box-shadow] duration-(--duration-base) ease-standard",
        "hover:-translate-y-0.5 hover:border-line-strong hover:shadow-raised",
        featured ? "border-accent/35" : "border-line",
      )}
    >
      {featured && (
        <span
          aria-hidden
          className="pointer-events-none absolute -top-24 -right-16 size-56 rounded-full bg-accent/15 blur-3xl"
        />
      )}
      <div className="relative flex items-start justify-between gap-3">
        <span
          className={cn(
            "grid size-10 place-items-center rounded-md border transition-colors",
            featured
              ? "border-accent/40 bg-accent-soft text-accent-fg"
              : "border-line bg-surface-raised text-fg-muted group-hover:text-accent-fg",
          )}
        >
          <Icon name={module.icon} />
        </span>
        <StatusBadge status={module.status} />
      </div>
      <div className="relative flex-1">
        <h3 className="text-sm font-semibold text-fg">{module.name}</h3>
        <p className="mt-1 text-sm leading-relaxed text-fg-muted">{module.summary}</p>
      </div>
      <div className="relative flex items-center justify-between text-xs text-fg-subtle">
        <span>{notStarted ? `Not available yet · roadmap phase ${module.roadmapPhase}` : "Open"}</span>
        <Icon
          name="arrowRight"
          size={16}
          className="transition-transform duration-(--duration-base) group-hover:translate-x-0.5 group-hover:text-fg-muted"
        />
      </div>
    </Link>
  );
}
