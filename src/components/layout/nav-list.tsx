import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { moduleStatusLabels } from "@/config/modules";
import { isActivePath, navigation } from "@/config/navigation";
import { cn } from "@/lib/cn";

interface NavListProps {
  /** Current pathname, or null while it is not yet known (prerender fallback). */
  activePath: string | null;
  onNavigate?: () => void;
  /**
   * Desktop sidebar: follows <html data-sidebar="collapsed"> (icons only, the
   * label stays the accessible name). The mobile drawer never collapses.
   */
  collapsible?: boolean;
}

/** Presentational navigation list shared by the desktop sidebar and the mobile drawer. */
export function NavList({ activePath, onNavigate, collapsible = false }: NavListProps) {
  const hideWhenCollapsed = collapsible ? "sidebar-collapsed:sr-only" : "";
  return (
    <div className="flex flex-col gap-5">
      {navigation.map((section) => (
        <div key={section.id} className="flex flex-col">
          {section.id !== "workspace" && (
            <p
              className={cn(
                "px-3 pb-1.5 text-2xs font-semibold tracking-eyebrow text-fg-subtle uppercase",
                collapsible && "sidebar-collapsed:px-0 sidebar-collapsed:text-center",
              )}
            >
              <span className={hideWhenCollapsed}>{section.label}</span>
              {collapsible && (
                <span aria-hidden className="mx-auto hidden h-px w-6 bg-line sidebar-collapsed:block" />
              )}
            </p>
          )}
          <ul className="flex flex-col gap-px">
            {section.items.map((item) => {
              const active = activePath !== null && isActivePath(activePath, item.href);
              const notStarted = item.status === "not_started";
              const inProgress = item.status === "in_progress";
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    title={collapsible ? item.label : undefined}
                    className={cn(
                      "group relative flex min-h-10 items-center gap-3 rounded-md px-3 text-sm pointer-coarse:min-h-11",
                      "transition-colors duration-(--duration-fast) ease-standard",
                      collapsible && "sidebar-collapsed:justify-center sidebar-collapsed:px-0",
                      active
                        ? "bg-accent-soft font-medium text-fg"
                        : notStarted
                          ? "text-fg-subtle hover:bg-surface-hover hover:text-fg-muted"
                          : "text-fg-muted hover:bg-surface-hover hover:text-fg",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "absolute top-2 bottom-2 left-0 w-0.5 rounded-full bg-accent transition-opacity",
                        active ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <Icon
                      name={item.icon}
                      size={18}
                      className={cn(
                        "shrink-0",
                        active ? "text-accent-fg" : "text-fg-subtle group-hover:text-fg-muted",
                      )}
                    />
                    <span className={cn("flex-1 truncate", hideWhenCollapsed)}>{item.label}</span>
                    {notStarted && (
                      <span
                        className={cn(
                          "rounded-sm border border-line px-1 text-[10px] font-medium tracking-wide text-fg-subtle uppercase",
                          hideWhenCollapsed,
                        )}
                      >
                        <span className="sr-only">Status: </span>Bientôt
                      </span>
                    )}
                    {inProgress && (
                      <span
                        className={cn(
                          "size-1.5 rounded-full bg-warning",
                          collapsible && "sidebar-collapsed:absolute sidebar-collapsed:top-2 sidebar-collapsed:right-3",
                        )}
                        title={moduleStatusLabels.in_progress}
                      >
                        <span className="sr-only">Status: {moduleStatusLabels.in_progress}</span>
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}
