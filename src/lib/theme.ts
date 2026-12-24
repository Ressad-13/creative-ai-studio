/**
 * Theme preference (system / light / dark), shared by the inline boot script
 * of the root layout and the theme switch.
 *
 * - The preference is stored in localStorage under THEME_STORAGE_KEY.
 * - <html data-theme="light|dark"> carries the resolved theme (CSS tokens in
 *   globals.css), <html data-theme-preference> the stored choice.
 * - The boot script runs before first paint (inline <script> in <head>, allowed
 *   by the CSP script-src 'unsafe-inline' of src/config/security-headers.ts), so
 *   there is no flash of the wrong theme.
 *
 * Dependency-free: the unit tests import it directly.
 */
export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "cas.theme";
export const THEME_PREFERENCES: readonly ThemePreference[] = ["system", "light", "dark"];
export const DARK_QUERY = "(prefers-color-scheme: dark)";
/**
 * Preference used when nothing (or something invalid) is stored: the app is
 * designed dark first (photo-first editing screens, docs/design/mockups v3).
 * "system" is an explicit choice and is stored like the others.
 */
export const DEFAULT_PREFERENCE: ThemePreference = "dark";

/** Browser colors of the canvas token per theme (theme-color meta, kept in sync with globals.css). */
export const THEME_CANVAS: Record<ResolvedTheme, string> = { dark: "#0b0b0c", light: "#f6f5f2" };

export function parseThemePreference(value: unknown): ThemePreference {
  return value === "light" || value === "dark" || value === "system" ? value : "system";
}

export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === "system") return systemPrefersDark ? "dark" : "light";
  return preference;
}

/**
 * Self-contained boot function, serialized into the inline script. It must not
 * reference anything outside its body. Storage access can throw (Safari private
 * mode, blocked storage): the system preference is used then.
 */
function bootTheme(key: string, query: string, fallback: string) {
  let preference = fallback;
  try {
    const stored = window.localStorage.getItem(key);
    if (stored === "light" || stored === "dark" || stored === "system") preference = stored;
  } catch {
    // Storage unavailable: keep the default.
  }
  let dark = true;
  try {
    dark = window.matchMedia(query).matches;
  } catch {
    // No matchMedia: keep the dark default.
  }
  const resolved = preference === "system" ? (dark ? "dark" : "light") : preference;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-preference", preference);
  root.style.colorScheme = resolved;
}

/** Source of the inline <script> placed in <head> by the root layout. */
export function themeBootScript(): string {
  return `(${bootTheme.toString()})(${JSON.stringify(THEME_STORAGE_KEY)},${JSON.stringify(DARK_QUERY)},${JSON.stringify(DEFAULT_PREFERENCE)});`;
}

export function readStoredPreference(storage: Pick<Storage, "getItem"> | null | undefined): ThemePreference {
  try {
    const value = storage?.getItem(THEME_STORAGE_KEY);
    return value === "light" || value === "dark" || value === "system" ? value : DEFAULT_PREFERENCE;
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

/** Persists a preference ("system" included). Returns false when storage refused it. */
export function storePreference(
  storage: Pick<Storage, "setItem" | "removeItem"> | null | undefined,
  preference: ThemePreference,
): boolean {
  if (!storage) return false;
  try {
    storage.setItem(THEME_STORAGE_KEY, preference);
    return true;
  } catch {
    return false;
  }
}

/** Applies a resolved theme to a root element (the <html> element in the browser). */
export function applyTheme(
  root: Pick<HTMLElement, "setAttribute"> & { style: { colorScheme: string } },
  preference: ThemePreference,
  resolved: ResolvedTheme,
): void {
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-preference", preference);
  root.style.colorScheme = resolved;
}
