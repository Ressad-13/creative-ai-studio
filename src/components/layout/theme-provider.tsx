"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import {
  DARK_QUERY,
  THEME_STORAGE_KEY,
  applyTheme,
  parseThemePreference,
  readStoredPreference,
  resolveTheme,
  storePreference,
  type ResolvedTheme,
  type ThemePreference,
} from "@/lib/theme";

/*
 * The theme lives on <html> (set before first paint by the boot script of the
 * root layout). This tiny store reads it back for React and re-applies it when
 * the system setting changes or another tab changes the preference.
 */
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

function systemPrefersDark(): boolean {
  try {
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return true;
  }
}

function apply(preference: ThemePreference) {
  applyTheme(document.documentElement, preference, resolveTheme(preference, systemPrefersDark()));
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function snapshot(): string {
  const root = document.documentElement;
  return `${parseThemePreference(root.getAttribute("data-theme-preference"))}:${root.getAttribute("data-theme") === "light" ? "light" : "dark"}`;
}

const serverSnapshot = () => "system:dark";

export function setThemePreference(preference: ThemePreference): void {
  storePreference(safeStorage(), preference);
  apply(preference);
}

function safeStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export interface ThemeState {
  preference: ThemePreference;
  resolved: ResolvedTheme;
  /** False during server rendering and hydration: show a neutral state then. */
  ready: boolean;
  setPreference: (preference: ThemePreference) => void;
}

export function useTheme(): ThemeState {
  const value = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const ready = useSyncExternalStore(subscribe, () => true, () => false);
  const [preference, resolved] = value.split(":") as [ThemePreference, ResolvedTheme];
  return { preference, resolved, ready, setPreference: setThemePreference };
}

/** Keeps the theme in sync with the system setting and with other tabs. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const media = window.matchMedia?.(DARK_QUERY);
    const onSystemChange = () => {
      if (readStoredPreference(safeStorage()) === "system") apply("system");
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === THEME_STORAGE_KEY) apply(readStoredPreference(safeStorage()));
    };
    media?.addEventListener?.("change", onSystemChange);
    window.addEventListener("storage", onStorage);
    return () => {
      media?.removeEventListener?.("change", onSystemChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);
  return children;
}
