"use client";

import { useId, useState, type HTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon } from "./icon";

/**
 * Tool panel of a studio (inspector, layers, history): a flat surface with a
 * compact header. Cards are for dashboard content; panels for workspaces.
 */
export function Panel({
  title,
  actions,
  className,
  children,
  ...props
}: Omit<HTMLAttributes<HTMLElement>, "title"> & { title?: string; actions?: ReactNode }) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={title ? titleId : undefined}
      className={cn("flex flex-col rounded-lg border border-line bg-surface", className)}
      {...props}
    >
      {title && (
        <header className="flex min-h-11 items-center justify-between gap-2 border-b border-line pr-1.5 pl-3.5">
          <h2 id={titleId} className="text-2xs font-semibold tracking-eyebrow text-fg-muted uppercase">
            {title}
          </h2>
          {actions && <div className="flex items-center gap-0.5">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/**
 * Collapsible inspector section (disclosure pattern): the header is a button
 * with aria-expanded; the content is removed from the tab order when closed.
 */
export function InspectorSection({
  title,
  defaultOpen = true,
  meta,
  children,
}: {
  title: string;
  defaultOpen?: boolean;
  /** Short value shown on the right of the header (e.g. "3 edits"). */
  meta?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const contentId = useId();
  return (
    <div className="border-b border-line last:border-b-0">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-11 w-full items-center gap-2 px-3.5 text-left text-sm font-medium text-fg hover:bg-surface-hover/60"
        >
          <Icon
            name="chevronRight"
            size={14}
            className={cn("text-fg-subtle transition-transform duration-(--duration-fast) ease-standard", open && "rotate-90")}
          />
          <span className="flex-1">{title}</span>
          {meta && <span className="text-xs font-normal text-fg-subtle">{meta}</span>}
        </button>
      </h3>
      <div id={contentId} hidden={!open} className="flex flex-col gap-3 px-3.5 pt-1 pb-4">
        {children}
      </div>
    </div>
  );
}
