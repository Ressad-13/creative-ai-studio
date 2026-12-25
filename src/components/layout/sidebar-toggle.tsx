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
      aria-label={collapsed ? "Déplier la barre latérale" : "Réduire la barre latérale"}
      aria-pressed={collapsed}
      title={collapsed ? "Déplier la barre latérale" : "Réduire la barre latérale"}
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
      className={buttonClasses({ variant: "ghost", size: "icon" })}
    >
      <Icon name="sidebar" size={18} />
    </button>
  );
}
