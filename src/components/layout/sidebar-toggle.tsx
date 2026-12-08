"use client";

import { useSyncExternalStore } from "react";
import { Icon } from "@/components/ui/icon";
import { buttonClasses } from "@/components/ui/button";
import { isSidebarCollapsed, setSidebarCollapsed } from "@/lib/sidebar";

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Desktop button that collapses the sidebar to icons (state persisted, applied before paint). */
export function SidebarToggle() {
  const collapsed = useSyncExternalStore(
    subscribe,
    () => isSidebarCollapsed(document.documentElement),
    () => false,
  );
  return (
    <button
      type="button"
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      aria-pressed={collapsed}
      title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      onClick={() => {
        let storage: Storage | null = null;
        try {
          storage = window.localStorage;
        } catch {
          storage = null;
        }
        setSidebarCollapsed(document.documentElement, storage, !collapsed);
        listeners.forEach((listener) => listener());
      }}
      className={buttonClasses({ variant: "ghost", size: "icon" }, "hidden lg:inline-flex")}
    >
      <Icon name="sidebar" size={18} />
    </button>
  );
}
