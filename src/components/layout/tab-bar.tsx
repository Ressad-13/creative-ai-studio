"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";

const TABS: readonly {
  href: string;
  label: string;
  icon: IconName;
  match: RegExp;
}[] = [
  {
    href: "/",
    label: "Create",
    icon: "plus",
    match:
      /^\/$|^\/(photo|video|audio|workflow)-studio(\/|$)|^\/project-management(\/|$)/,
  },
  {
    href: "/ai-assistant",
    label: "AI Lab",
    icon: "sparkles",
    match: /^\/(ai-assistant|image-generation)(\/|$)/,
  },
  {
    href: "/media-library",
    label: "Library",
    icon: "library",
    match: /^\/media-library(\/|$)/,
  },
  {
    href: "/account/settings",
    label: "Me",
    icon: "user",
    match: /^\/account(\/|$)/,
  },
];

/** Editors use the whole screen: no tab bar inside a photo, video or audio project. */
const EDITOR = /^\/(photo|video|audio)-studio\/[^/]+/;

/**
 * Phone and tablet navigation: four tabs at the bottom of the screen, within
 * reach of the thumb (the drawer of the top bar still lists every page).
 */
export function TabBar() {
  const pathname = (usePathname() ?? "/").replace(/\/$/, "") || "/";
  if (EDITOR.test(pathname)) return null;
  return (
    <>
      {/* Keeps the end of the page above the tab bar. */}
      <div
        aria-hidden
        className="h-[calc(3.5rem+env(safe-area-inset-bottom))] shrink-0 lg:hidden"
      />
      <nav
        aria-label="Main tabs"
        data-testid="tab-bar"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden"
      >
        <ul className="mx-auto grid max-w-xl grid-cols-4">
          {TABS.map((tab) => {
            const active = tab.match.test(pathname);
            return (
              <li key={tab.href}>
                <Link
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center gap-0.5 text-2xs font-medium transition-colors duration-(--duration-fast)",
                    active ? "text-accent-fg" : "text-fg-subtle hover:text-fg",
                  )}
                >
                  <Icon name={tab.icon} size={22} />
                  {tab.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
