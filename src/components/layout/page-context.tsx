"use client";

import { usePathname } from "next/navigation";
import { isActivePath, navigation } from "@/config/navigation";

/** Section and page of the current route, from the navigation registry (top bar). */
export function PageContext() {
  const pathname = usePathname();
  for (const section of navigation) {
    const item = section.items.find((entry) => isActivePath(pathname, entry.href));
    if (item) {
      return (
        <p className="flex min-w-0 items-center gap-2 text-sm">
          {section.id !== "workspace" && (
            <>
              <span className="text-fg-subtle">{section.label}</span>
              <span aria-hidden className="text-line-strong">
                /
              </span>
            </>
          )}
          <span className="truncate font-medium text-fg">{item.label}</span>
        </p>
      );
    }
  }
  if (pathname.startsWith("/account")) return <p className="text-sm font-medium text-fg">Compte</p>;
  if (pathname === "/design") return <p className="text-sm font-medium text-fg">Système de design</p>;
  return null;
}
