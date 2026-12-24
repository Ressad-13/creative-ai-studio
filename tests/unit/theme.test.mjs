// Unit tests for src/lib/theme.ts (theme preference, boot script, storage).
import "./support/register-ts-paths.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  THEME_STORAGE_KEY,
  applyTheme,
  parseThemePreference,
  readStoredPreference,
  resolveTheme,
  storePreference,
  themeBootScript,
} from "../../src/lib/theme.ts";

function fakeStorage(initial = {}, { fail = false } = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => {
      if (fail) throw new Error("SecurityError");
      return data.has(k) ? data.get(k) : null;
    },
    setItem: (k, v) => {
      if (fail) throw new Error("QuotaExceededError");
      data.set(k, String(v));
    },
    removeItem: (k) => {
      if (fail) throw new Error("SecurityError");
      data.delete(k);
    },
  };
}

function fakeRoot() {
  const attributes = {};
  return { attributes, style: { colorScheme: "" }, setAttribute: (k, v) => (attributes[k] = v) };
}

/** Runs the inline boot script against fake browser globals. */
function boot({ stored, systemDark = true, storageFails = false, noMatchMedia = false }) {
  const root = fakeRoot();
  const window = {
    localStorage: fakeStorage(stored === undefined ? {} : { [THEME_STORAGE_KEY]: stored }, { fail: storageFails }),
    matchMedia: noMatchMedia
      ? undefined
      : (query) => {
          assert.equal(query, "(prefers-color-scheme: dark)");
          return { matches: systemDark };
        },
  };
  const document = { documentElement: root };
  new Function("window", "document", themeBootScript())(window, document);
  return root;
}

describe("theme preference", () => {
  it("parses only known values, defaulting to system", () => {
    assert.equal(parseThemePreference("light"), "light");
    assert.equal(parseThemePreference("dark"), "dark");
    assert.equal(parseThemePreference("system"), "system");
    for (const value of [null, undefined, "", "Dark", "blue", 1, {}]) assert.equal(parseThemePreference(value), "system");
  });

  it("resolves system from the media query and keeps explicit choices", () => {
    assert.equal(resolveTheme("system", true), "dark");
    assert.equal(resolveTheme("system", false), "light");
    assert.equal(resolveTheme("light", true), "light");
    assert.equal(resolveTheme("dark", false), "dark");
  });

  it("stores every choice, system included, and defaults to dark", () => {
    const storage = fakeStorage();
    assert.equal(readStoredPreference(storage), "dark");
    assert.equal(storePreference(storage, "light"), true);
    assert.equal(storage.data.get(THEME_STORAGE_KEY), "light");
    assert.equal(readStoredPreference(storage), "light");
    assert.equal(storePreference(storage, "system"), true);
    assert.equal(storage.data.get(THEME_STORAGE_KEY), "system");
    assert.equal(readStoredPreference(storage), "system");
  });

  it("survives blocked storage", () => {
    const storage = fakeStorage({}, { fail: true });
    assert.equal(storePreference(storage, "dark"), false);
    assert.equal(storePreference(null, "dark"), false);
    assert.equal(readStoredPreference(storage), "dark");
    assert.equal(readStoredPreference(undefined), "dark");
  });

  it("applies the resolved theme to the root element", () => {
    const root = fakeRoot();
    applyTheme(root, "system", "light");
    assert.deepEqual(root.attributes, { "data-theme": "light", "data-theme-preference": "system" });
    assert.equal(root.style.colorScheme, "light");
  });
});

describe("theme boot script", () => {
  it("is a self-contained expression", () => {
    const source = themeBootScript();
    assert.match(source, /^\(.*\)\("cas\.theme","\(prefers-color-scheme: dark\)","dark"\);$/s);
    assert.ok(!source.includes("</script"), "must be safe inside an inline <script>");
  });

  it("applies a stored explicit choice regardless of the system", () => {
    const root = boot({ stored: "light", systemDark: true });
    assert.equal(root.attributes["data-theme"], "light");
    assert.equal(root.attributes["data-theme-preference"], "light");
    assert.equal(root.style.colorScheme, "light");
    assert.equal(boot({ stored: "dark", systemDark: false }).attributes["data-theme"], "dark");
  });

  it("is dark without a stored value or with an invalid one, and follows the system when asked", () => {
    assert.equal(boot({ systemDark: false }).attributes["data-theme"], "dark");
    const invalid = boot({ stored: "neon", systemDark: false });
    assert.equal(invalid.attributes["data-theme"], "dark");
    assert.equal(invalid.attributes["data-theme-preference"], "dark");
    assert.equal(boot({ stored: "system", systemDark: false }).attributes["data-theme"], "light");
    assert.equal(boot({ stored: "system", systemDark: true }).attributes["data-theme"], "dark");
  });

  it("keeps the dark default when storage throws, and dark for system without matchMedia", () => {
    assert.equal(boot({ stored: "light", storageFails: true, systemDark: false }).attributes["data-theme"], "dark");
    assert.equal(boot({ stored: "system", noMatchMedia: true }).attributes["data-theme"], "dark");
  });
});

describe("sidebar preference", async () => {
  const { SIDEBAR_STORAGE_KEY, isSidebarCollapsed, setSidebarCollapsed, sidebarBootScript } = await import("../../src/lib/sidebar.ts");

  it("persists and applies the collapsed state", () => {
    const attributes = new Map();
    const root = {
      setAttribute: (k, v) => attributes.set(k, v),
      removeAttribute: (k) => attributes.delete(k),
      getAttribute: (k) => attributes.get(k) ?? null,
    };
    const storage = fakeStorage();
    setSidebarCollapsed(root, storage, true);
    assert.equal(isSidebarCollapsed(root), true);
    assert.equal(storage.data.get(SIDEBAR_STORAGE_KEY), "collapsed");
    setSidebarCollapsed(root, storage, false);
    assert.equal(isSidebarCollapsed(root), false);
    assert.equal(storage.data.has(SIDEBAR_STORAGE_KEY), false);
    setSidebarCollapsed(root, fakeStorage({}, { fail: true }), true);
    assert.equal(isSidebarCollapsed(root), true);
  });

  it("boot script restores it and tolerates blocked storage", () => {
    const run = (storage) => {
      const root = fakeRoot();
      new Function("localStorage", "document", sidebarBootScript())(storage, { documentElement: root });
      return root.attributes["data-sidebar"];
    };
    assert.equal(run(fakeStorage({ [SIDEBAR_STORAGE_KEY]: "collapsed" })), "collapsed");
    assert.equal(run(fakeStorage()), undefined);
    assert.equal(run(fakeStorage({}, { fail: true })), undefined);
  });
});
