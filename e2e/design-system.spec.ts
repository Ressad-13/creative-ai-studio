import { expect, test, type Page } from "@playwright/test";
import { contrastRatio } from "../src/lib/contrast";

/**
 * Design system: theme switch (system / light / dark, persisted, applied
 * before paint), layout without horizontal scrolling, visible focus, reduced
 * motion, contrast of the key tokens in both themes, accessible menus and the
 * collapsible sidebar. No backend data is needed (signed out).
 */
/** "180ms", ".18s" (minified) → 180. */
const toMs = (value: string) => (value.endsWith("ms") ? parseFloat(value) : Math.round(parseFloat(value) * 1000));

const CANVAS = { dark: "rgb(11, 11, 12)", light: "rgb(246, 245, 242)" };

async function theme(page: Page) {
  return page.evaluate(() => ({
    theme: document.documentElement.getAttribute("data-theme"),
    preference: document.documentElement.getAttribute("data-theme-preference"),
    stored: window.localStorage.getItem("cas.theme"),
    body: getComputedStyle(document.body).backgroundColor,
  }));
}

async function chooseTheme(page: Page, name: "Système" | "Clair" | "Sombre") {
  await page.getByRole("button", { name: /^(Thème|Theme)/ }).click();
  const menu = page.getByRole("menu", { name: "Thème" });
  await expect(menu).toBeVisible();
  await menu.getByRole("menuitemradio", { name }).click();
  await expect(menu).toBeHidden();
}

test.describe("theme switch", () => {
  test("light and dark choices apply at once and persist across reloads", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    expect(await theme(page)).toMatchObject({ theme: "dark", preference: "dark", stored: null, body: CANVAS.dark });

    await chooseTheme(page, "Clair");
    await expect.poll(async () => (await theme(page)).body).toBe(CANVAS.light);
    expect(await theme(page)).toMatchObject({ theme: "light", preference: "light", stored: "light" });
    await expect(page.getByRole("button", { name: "Thème : Clair" })).toBeVisible();

    await page.reload();
    expect(await theme(page)).toMatchObject({ theme: "light", preference: "light", body: CANVAS.light });

    // Another page and the menu reflect the stored choice.
    await page.goto("/design");
    await page.getByRole("button", { name: /^(Thème|Theme)/ }).click();
    await expect(page.getByRole("menuitemradio", { name: "Clair" })).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    await chooseTheme(page, "Sombre");
    expect(await theme(page)).toMatchObject({ theme: "dark", stored: "dark" });
  });

  test("the stored theme is applied before the page is interactive (no flash)", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.addInitScript(() => window.localStorage.setItem("cas.theme", "light"));
    // Inspect the document as soon as it is parsed, before hydration.
    await page.goto("/", { waitUntil: "domcontentloaded" });
    const early = await page.evaluate(() => ({
      theme: document.documentElement.getAttribute("data-theme"),
      inlineBoot: [...document.head.querySelectorAll("script:not([src])")].some((s) => s.textContent?.includes("cas.theme")),
    }));
    expect(early).toEqual({ theme: "light", inlineBoot: true });
  });

  test("system follows the operating system setting, live", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/");
    // Dark by default, whatever the system says.
    expect((await theme(page)).theme).toBe("dark");
    await chooseTheme(page, "Système");
    expect(await theme(page)).toMatchObject({ theme: "light", preference: "system", stored: "system" });
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(async () => (await theme(page)).theme).toBe("dark");
  });

  test("the theme menu works with the keyboard and Escape returns focus", async ({ page }) => {
    await page.goto("/");
    const trigger = page.getByRole("button", { name: /^(Thème|Theme)/ });
    await trigger.focus();
    await page.keyboard.press("ArrowDown");
    const items = page.getByRole("menu", { name: "Thème" }).getByRole("menuitemradio");
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(1)).toBeFocused();
    await page.keyboard.press("End");
    await expect(items.nth(2)).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(items.nth(0)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "Thème" })).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute("aria-expanded", "false");
  });
});

for (const scheme of ["dark", "light"] as const) {
  test(`key tokens meet WCAG AA contrast (${scheme})`, async ({ page }) => {
    await page.addInitScript((value) => window.localStorage.setItem("cas.theme", value), scheme);
    await page.goto("/design");
    const tokens = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      const names = ["canvas", "surface", "surface-raised", "fg", "fg-muted", "fg-subtle", "accent", "accent-fg", "accent-contrast", "danger", "success", "warning", "info", "focus-ring"];
      return Object.fromEntries(names.map((name) => [name, style.getPropertyValue(`--${name}`).trim()]));
    });
    for (const text of ["fg", "fg-muted", "fg-subtle", "accent-fg", "danger", "success", "warning", "info"]) {
      for (const surface of ["canvas", "surface", "surface-raised"]) {
        expect(contrastRatio(tokens[text], tokens[surface]), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrastRatio(tokens["accent-contrast"], tokens.accent), "primary button").toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(tokens["focus-ring"], tokens.canvas), "focus ring").toBeGreaterThanOrEqual(3);
  });
}

test("pages fit the viewport without horizontal scrolling in both themes", async ({ page }) => {
  for (const scheme of ["dark", "light"]) {
    await page.addInitScript((value) => window.localStorage.setItem("cas.theme", value), scheme);
    for (const path of ["/", "/design", "/photo-studio", "/video-studio", "/ai-assistant"]) {
      await page.goto(path);
      // Signed out, the studios and the assistant redirect to the sign-in page once the session
      // check is done: wait for that redirect so the next goto does not interrupt it.
      if (path !== "/" && path !== "/design") await page.waitForURL(/\/account\/sign-in/);
      await page.waitForLoadState("networkidle");
      // By role: Next.js keeps the previous route hidden in the DOM after the redirect.
      await expect(page.getByRole("main").getByRole("heading", { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, `${scheme} ${path}`).toBeLessThanOrEqual(0);
    }
  }
});

test("keyboard focus is clearly visible", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Aller au contenu" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  // Move on to a shell control and check its focus outline.
  const trigger = page.getByRole("button", { name: /^(Thème|Theme)/ });
  for (let i = 0; i < 40 && !(await trigger.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(trigger).toBeFocused();
  const outline = await trigger.evaluate((el) => {
    const style = getComputedStyle(el);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth), visible: el.matches(":focus-visible") };
  });
  expect(outline.visible).toBe(true);
  expect(outline.style).not.toBe("none");
  expect(outline.width).toBeGreaterThanOrEqual(2);
});

test("reduced motion stops animations and transitions", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/design");
  // The showcase renders on the client: wait for the elements before reading styles.
  await expect(page.locator(".animate-spin").first()).toBeAttached();
  await expect(page.locator("main button").first()).toBeVisible();
  const motion = await page.evaluate(() => {
    const spinner = document.querySelector(".animate-spin")!;
    const button = document.querySelector("main button")!;
    return {
      duration: getComputedStyle(document.documentElement).getPropertyValue("--duration-base").trim(),
      spinner: parseFloat(getComputedStyle(spinner).animationDuration),
      iterations: getComputedStyle(spinner).animationIterationCount,
      transition: Math.max(...getComputedStyle(button).transitionDuration.split(",").map((v) => parseFloat(v))),
    };
  });
  expect(toMs(motion.duration)).toBe(0);
  expect(motion.spinner).toBeLessThanOrEqual(0.001);
  expect(motion.iterations).toBe("1");
  expect(motion.transition).toBeLessThanOrEqual(0.001);

  await page.emulateMedia({ reducedMotion: "no-preference" });
  const normal = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--duration-base").trim());
  expect(toMs(normal)).toBe(180);
});

test("the desktop sidebar collapses to icons and remembers it", async ({ page, isMobile }) => {
  test.skip(isMobile, "the sidebar is a drawer on phones");
  await page.goto("/");
  const sidebar = page.locator("aside");
  const before = (await sidebar.boundingBox())!.width;
  await page.getByRole("button", { name: "Réduire la barre latérale" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThan(before / 2);
  // Labels stay the accessible names of the icon links.
  await expect(sidebar.getByRole("link", { name: /Studio photo/ })).toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-sidebar", "collapsed");
  await page.getByRole("button", { name: "Déplier la barre latérale" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-sidebar", "collapsed");
  expect(await page.evaluate(() => window.localStorage.getItem("cas.sidebar"))).toBeNull();
});

test("design showcase: segmented control, tabs and toasts are accessible", async ({ page }) => {
  await page.goto("/design");
  const tool = page.getByRole("radiogroup", { name: "Outil" });
  await tool.getByRole("radio", { name: "Recadrer" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tool.getByRole("radio", { name: "Réglages" })).toBeFocused();
  await expect(tool.getByRole("radio", { name: "Réglages" })).toHaveAttribute("aria-checked", "true");

  const tabs = page.getByRole("tablist", { name: "Onglets d'inspecteur d'exemple" });
  await tabs.getByRole("tab", { name: "Réglages" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(tabs.getByRole("tab", { name: "Calques" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel", { name: "Calques" })).toBeVisible();

  await page.getByRole("button", { name: "Notification d'erreur" }).click();
  const errors = page.getByRole("alert", { name: "Notifications d'erreur" });
  await expect(errors).toContainText("Erreur d'exemple");
  await errors.getByRole("button", { name: /^Fermer/ }).click();
  await expect(errors).not.toContainText("Erreur d'exemple");
  await page.getByRole("button", { name: "Notification de succès" }).click();
  await expect(page.getByRole("status", { name: "Notifications" })).toContainText("Enregistré (exemple)");
});

test("design showcase controls are 44 px touch targets on phones", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone viewports only");
  await page.goto("/design");
  await expect(page.locator("main h1")).toBeVisible();
  const small = await page.evaluate(() => {
    const out: string[] = [];
    for (const el of document.querySelectorAll<HTMLElement>('button, a[href], select, input:not([type="hidden"]), [role="radio"], [role="tab"]')) {
      // Layout size, not the painted box: an entrance animation's transform would shrink it.
      const box = { width: el.offsetWidth, height: el.offsetHeight };
      if (box.width === 0 || box.height === 0 || el.closest("[aria-hidden='true'], .sr-only")) continue;
      if (box.width < 44 || box.height < 44) out.push(`${el.tagName} "${(el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(box.width)}x${Math.round(box.height)}`);
    }
    return out;
  });
  expect(small).toEqual([]);
});
