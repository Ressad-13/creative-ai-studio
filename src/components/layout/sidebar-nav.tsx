"use client";

import { usePathname } from "next/navigation";
import { NavList } from "./nav-list";

/** Client wrapper that highlights the active route. Render inside <Suspense>. */
export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return <NavList activePath={pathname} onNavigate={onNavigate} />;
}
