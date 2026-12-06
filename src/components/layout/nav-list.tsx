import Link from "next/link";
import { Icon } from "@/components/ui/icon";
import { isActivePath, navigation } from "@/config/navigation";
import { cn } from "@/lib/cn";

interface NavListProps {
  /** Current pathname, or null while it is not yet known (prerender fallback). */
  activePath: string | null;
  onNavigate?: () => void;
}

/** Presentational navigation list shared by the desktop sidebar and the mobile drawer. */
export function NavList({ activePath, onNavigate }: NavListProps) {
  return (
    <div className="flex flex-col gap-6">
      {navigation.map((section) => (
        <div key={section.id}>
          {section.id !== "workspace" && (
            <p className="px-3 pb-2 text-[11px] font-semibold tracking-[0.08em] text-fg-subtle uppercase">
              {section.label}
            </p>
          )}
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => {
              const active = activePath !== null && isActivePath(activePath, item.href);
              const unavailable = item.status !== undefined && item.status !== "completed";
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "group relative flex min-h-11 items-center gap-3 rounded-md px-3 text-sm transition-colors duration-150",
                      active
                        ? "bg-accent-soft text-fg"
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
                      className={cn(active ? "text-accent" : "text-fg-subtle group-hover:text-fg-muted")}
                    />
                    <span className="flex-1 truncate">{item.label}</span>
                    {unavailable && (
                      <span className="text-[10px] font-medium tracking-wide text-fg-subtle uppercase">
                        <span className="sr-only">Status: </span>Soon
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
