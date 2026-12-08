import Link from "next/link";
import { appConfig } from "@/config/app";
import { cn } from "@/lib/cn";

/** Logo mark and name. `collapsible`: hides the name when the desktop sidebar is collapsed. */
export function Brand({ collapsible = false }: { collapsible?: boolean }) {
  return (
    <Link
      href="/"
      className="flex min-h-11 items-center gap-2.5 rounded-md pr-2"
      aria-label={`${appConfig.name}, dashboard`}
    >
      <span
        aria-hidden
        className="grid size-7 shrink-0 place-items-center rounded-[8px] bg-linear-135 from-accent to-highlight shadow-[0_1px_0_0_rgb(255_255_255/0.25)_inset]"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" focusable="false">
          <path
            d="M11.6 4.2A4.9 4.9 0 1 0 11.6 11.8"
            fill="none"
            stroke="var(--accent-contrast)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <circle cx="12" cy="8" r="1.4" fill="var(--accent-contrast)" />
        </svg>
      </span>
      <span className={cn("flex flex-col leading-none", collapsible && "sidebar-collapsed:hidden")}>
        <span className="text-[13px] font-semibold tracking-tight text-fg">{appConfig.name}</span>
        <span className="mt-1 font-mono text-[10px] text-fg-subtle">v{appConfig.version}</span>
      </span>
    </Link>
  );
}
