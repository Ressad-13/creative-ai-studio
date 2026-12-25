import Link from "next/link";
import { cn } from "@/lib/cn";

const TABS = [
  { id: "projects", href: "/project-management", label: "Projets" },
  { id: "files", href: "/media-library", label: "Fichiers" },
] as const;

/** The Library tab of the app: projects and files side by side, one tap apart. */
export function LibraryTabs({ current }: { current: (typeof TABS)[number]["id"] }) {
  return (
    <nav aria-label="Bibliothèque" className="-mb-2 flex gap-6 border-b border-line">
      {TABS.map((tab) => (
        <Link
          key={tab.id}
          href={tab.href}
          aria-current={tab.id === current ? "page" : undefined}
          className={cn(
            "-mb-px flex min-h-11 min-w-11 items-center justify-center border-b-2 px-1 text-sm font-medium transition-colors duration-(--duration-fast)",
            tab.id === current ? "border-accent text-fg" : "border-transparent text-fg-muted hover:text-fg",
          )}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
