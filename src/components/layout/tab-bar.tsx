"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/cn";
import { CreateSheet } from "./create-sheet";

type Tab = { href: string; label: string; icon: IconName; match: RegExp };

const LEFT: readonly Tab[] = [
  { href: "/", label: "Accueil", icon: "home", match: /^\/$/ },
  {
    href: "/media-library",
    label: "Projets",
    icon: "grid",
    match: /^\/(media-library|project-management|photo-studio|video-studio|audio-studio|workflow-studio)(\/|$)/,
  },
];
const RIGHT: readonly Tab[] = [
  {
    href: "/tools",
    label: "Outils",
    icon: "wand",
    match: /^\/(tools|model-manager|ai-assistant|image-generation|color-grading|export-center|video-generation)(\/|$)/,
  },
  { href: "/account/settings", label: "Profil", icon: "user", match: /^\/account(\/|$)/ },
];

/** Editors use the whole screen: no tab bar inside a photo, video or audio project. */
const EDITOR = /^\/(photo|video|audio)-studio\/[^/]+/;

/**
 * Phone and tablet navigation: four tabs and a central (+) button that opens
 * the "Créer" sheet, within reach of the thumb.
 */
export function TabBar() {
  const pathname = (usePathname() ?? "/").replace(/\/$/, "") || "/";
  const [creating, setCreating] = useState(false);
  if (EDITOR.test(pathname)) return null;
  const tab = (item: Tab) => {
    const active = item.match.test(pathname);
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          aria-current={active ? "page" : undefined}
          className={cn(
            "flex min-h-14 flex-col items-center justify-center gap-1 text-2xs font-medium transition-colors duration-(--duration-fast)",
            active ? "text-fg" : "text-fg-subtle hover:text-fg",
          )}
        >
          <Icon name={item.icon} size={22} />
          {item.label}
        </Link>
      </li>
    );
  };
  return (
    <>
      {/* Keeps the end of the page above the tab bar. */}
      <div aria-hidden className="h-[calc(4rem+env(safe-area-inset-bottom))] shrink-0 lg:hidden" />
      <nav
        aria-label="Main tabs"
        data-testid="tab-bar"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-canvas/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl lg:hidden"
      >
        <ul className="mx-auto grid max-w-xl grid-cols-5 items-center px-2 pt-1">
          {LEFT.map(tab)}
          <li className="flex justify-center">
            <button
              type="button"
              onClick={() => setCreating(true)}
              aria-haspopup="dialog"
              aria-label="Créer"
              className="grid size-12 place-items-center rounded-full bg-fg text-canvas transition-transform duration-(--duration-fast) active:scale-95"
            >
              <Icon name="plus" size={24} strokeWidth={2.25} />
            </button>
          </li>
          {RIGHT.map(tab)}
        </ul>
      </nav>
      <CreateSheet open={creating} onClose={() => setCreating(false)} />
    </>
  );
}
