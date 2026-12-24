import Link from "next/link";
import { appConfig } from "@/config/app";
import { cn } from "@/lib/cn";

/**
 * Wordmark: the first word of the name in full ink, the rest muted (no logo
 * gradient). `collapsible`: only a solid monogram when the desktop sidebar is collapsed.
 */
export function Brand({ collapsible = false }: { collapsible?: boolean }) {
  const [first, ...rest] = appConfig.name.split(" ");
  return (
    <Link href="/" className="flex min-h-11 items-center gap-2.5 rounded-md pr-2" aria-label={`${appConfig.name}, accueil`}>
      {collapsible && (
        <span
          aria-hidden
          className="hidden size-8 shrink-0 place-items-center rounded-lg bg-fg font-display text-lg leading-none text-canvas sidebar-collapsed:grid"
        >
          {first.charAt(0)}
        </span>
      )}
      <span
        aria-hidden
        className={cn("text-[17px] font-semibold tracking-tight whitespace-nowrap text-fg", collapsible && "sidebar-collapsed:hidden")}
      >
        {first} <span className="font-medium text-fg-subtle">{rest.join(" ")}</span>
      </span>
    </Link>
  );
}
