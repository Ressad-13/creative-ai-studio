import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "./icon";

interface EmptyStateProps {
  icon?: IconName;
  title: string;
  description?: ReactNode;
  /** Buttons or links (real actions only). */
  actions?: ReactNode;
  /** "dashed": placeholder inside a card; "plain": no border. */
  variant?: "dashed" | "plain";
  className?: string;
}

/** Empty or unavailable content: says what is missing and, when there is one, the next real step. */
export function EmptyState({ icon = "file", title, description, actions, variant = "dashed", className }: EmptyStateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-3 px-6 py-10 text-center",
        variant === "dashed" && "rounded-lg border border-dashed border-line-strong/70 bg-surface-sunken/40",
        className,
      )}
    >
      <span className="grid size-11 place-items-center rounded-full border border-line bg-surface-raised text-fg-subtle">
        <Icon name={icon} />
      </span>
      <div className="flex max-w-sm flex-col gap-1">
        <p className="font-medium text-fg">{title}</p>
        {description && <div className="text-sm text-fg-muted">{description}</div>}
      </div>
      {actions && <div className="flex flex-wrap justify-center gap-2">{actions}</div>}
    </div>
  );
}
