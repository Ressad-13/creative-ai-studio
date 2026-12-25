import { createHash } from "node:crypto";
import { expect, test, type APIRequestContext, type Page, type Request } from "@playwright/test";
import { projectRoutes } from "../src/modules/projects/routes";

/**
 * Safari on iPhone risks, written for the WebKit project "iphone" (E2E_WEBKIT=1,
 * WebKit installed with `npx playwright install webkit`) and run on every project:
 * the file input and chunked upload (Blob slicing), crypto.subtle SHA-256, the
 * session kept in localStorage, the native <dialog>, the dynamic viewport layout
 * and touch targets of at least 44 px. Against the real backend (skipped on 503).
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";
const MiB = 1024 * 1024;

async function signedIn(page: Page, request: APIRequestContext, label: string) {
  const email = `webkit-${label}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
  expect((await request.post(`${apiUrl}/api/v1/accounts`, { data: { email, password } })).status()).toBe(201);
  const session = await request.post(`${apiUrl}/api/v1/auth/sessions`, { data: { email, password } });
  expect(session.status()).toBe(201);
  const refresh = (await session.json()).refresh_token as string;
  await page.addInitScript((token) => {
    if (!window.sessionStorage.getItem("webkit-e2e-seeded")) {
      window.localStorage.setItem("cas.auth.refresh_token", token);
      window.sessionStorage.setItem("webkit-e2e-seeded", "1");
    }
  }, refresh);
  return { email, refresh };
}

test.beforeEach(async ({ request }) => {
  const probe = await request.get(`${apiUrl}/api/v1/media`);
  test.skip(probe.status() === 503, "backend without database");
});

test("crypto.subtle SHA-256 and Blob slicing behave in this engine", async ({ page }) => {
  await page.goto("/");
  const result = await page.evaluate(async () => {
    const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
    const bytes = new Uint8Array(3 * 1024 * 1024 + 17);
    for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31 + (i >>> 11)) & 255;
    const blob = new Blob([bytes]);
    // Slices across a 1 MiB boundary and at the very end, read back exactly.
    const middle = new Uint8Array(await blob.slice(1024 * 1024 - 5, 1024 * 1024 + 5).arrayBuffer());
    const tail = new Uint8Array(await blob.slice(bytes.length - 3).arrayBuffer());
    // Slices hashed piecewise and as a whole give the same bytes.
    const pieces: Uint8Array<ArrayBuffer>[] = [];
    for (let offset = 0; offset < blob.size; offset += 1024 * 1024) {
      pieces.push(new Uint8Array(await blob.slice(offset, offset + 1024 * 1024).arrayBuffer()));
    }
    const joined = new Uint8Array(await new Blob(pieces).arrayBuffer());
    return {
      secure: window.isSecureContext,
      hasSubtle: typeof crypto?.subtle?.digest === "function",
      abc: hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("abc"))),
      whole: hex(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())),
      joined: hex(await crypto.subtle.digest("SHA-256", joined)),
      middle: [...middle],
      expectedMiddle: [...bytes.slice(1024 * 1024 - 5, 1024 * 1024 + 5)],
      tail: [...tail],
      expectedTail: [...bytes.slice(bytes.length - 3)],
      size: blob.size,
    };
  });
  // localhost is a secure context: Safari only exposes crypto.subtle there (HTTPS in production).
  expect(result.secure).toBe(true);
  expect(result.hasSubtle).toBe(true);
  expect(result.abc).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(result.joined).toBe(result.whole);
  expect(result.middle).toEqual(result.expectedMiddle);
  expect(result.tail).toEqual(result.expectedTail);
  expect(result.size).toBe(3 * MiB + 17);
});

test("a file chosen in the file input is sliced into chunks and arrives intact", async ({ page, request }, testInfo) => {
  test.setTimeout(120_000);
  await signedIn(page, request, `file-${testInfo.project.name}`);
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  await page.goto("/media-library");
  await expect(page.getByText("Aucun fichier pour l'instant. Importe une photo, une vidéo ou un son pour commencer ta bibliothèque.")).toBeVisible({ timeout: 30_000 });

  // 12 MiB + 3 bytes: two chunks of the server's 8 MiB, the last one odd-sized.
  const size = 12 * MiB + 3;
  const buffer = Buffer.alloc(size);
  for (let i = 0; i + 4 <= size; i += 4096) buffer.writeUInt32BE(Math.imul(i, 2654435761) >>> 0, i);
  Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]).copy(buffer);
  const name = `chunks-${testInfo.project.name}.mp4`;
  await page.getByLabel("Choisir des fichiers").setInputFiles({ name, mimeType: "video/mp4", buffer });

  const row = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name });
  // "Création de la miniature" only after the server verified the browser's SHA-256.
  await expect(row.getByText("Création de la miniature")).toBeVisible({ timeout: 90_000 });
  const create = requests.find((r) => r.method() === "POST" && new URL(r.url()).pathname === "/api/v1/media")!;
  expect(create.postDataJSON().checksum_sha256).toBe(createHash("sha256").update(buffer).digest("hex"));
  const ranges = requests.filter((r) => r.method() === "PUT").map((r) => r.headers()["content-range"]);
  expect(ranges).toEqual([`bytes 0-${8 * MiB - 1}/${size}`, `bytes ${8 * MiB}-${size - 1}/${size}`]);
});

test("the session kept in localStorage survives a reload and a second tab", async ({ page, context, request }, testInfo) => {
  const { email, refresh } = await signedIn(page, request, `session-${testInfo.project.name}`);
  await page.goto("/account/settings");
  await expect(page.locator("main").getByText(email).first()).toBeVisible({ timeout: 30_000 });
  // The refresh token was rotated and the new one stored.
  const stored = await page.evaluate(() => window.localStorage.getItem("cas.auth.refresh_token"));
  expect(stored).toBeTruthy();
  expect(stored).not.toBe(refresh);

  await page.reload();
  await expect(page.locator("main").getByText(email).first()).toBeVisible({ timeout: 30_000 });
  const second = await context.newPage();
  await second.goto("/account/settings");
  await expect(second.locator("main").getByText(email).first()).toBeVisible({ timeout: 30_000 });
  await second.close();
});

test("the native dialog is modal, closes on Escape and gives focus back", async ({ page, request }, testInfo) => {
  await signedIn(page, request, `dialog-${testInfo.project.name}`);
  await page.goto(projectRoutes.list);
  const opener = page.getByRole("button", { name: "Nouveau projet" });
  await expect(opener).toBeVisible({ timeout: 30_000 });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Nouveau projet" });
  await expect(dialog).toBeVisible();
  expect(await dialog.evaluate((el) => el.tagName === "DIALOG" && el.matches(":modal"))).toBe(true);
  // Focus is inside the dialog (the name field).
  expect(await dialog.evaluate((el) => el.contains(document.activeElement))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

const PAGES = ["/", "/media-library", projectRoutes.list, "/account/settings"];

test("pages fit the dynamic viewport without horizontal scrolling", async ({ page, request }, testInfo) => {
  await signedIn(page, request, `layout-${testInfo.project.name}`);
  for (const path of PAGES) {
    // WebKit sometimes reports "internal error" when a navigation interrupts the
    // previous page's pending requests; one retry is enough.
    await page.goto(path).catch(() => page.goto(path));
    await page.waitForLoadState("networkidle");
    const layout = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      width: window.innerWidth,
      height: window.innerHeight,
      // The app shell: the tallest direct child of <body>.
      shell: Math.max(0, ...[...document.body.children].map((el) => el.getBoundingClientRect().height)),
      viewport: document.querySelector('meta[name="viewport"]')?.getAttribute("content") ?? "",
    }));
    expect(layout.scrollWidth, path).toBeLessThanOrEqual(layout.width);
    // The shell fills the visible height (dvh, not 100vh hidden under Safari's toolbars).
    expect(layout.shell, path).toBeGreaterThanOrEqual(layout.height - 1);
    expect(layout.viewport, path).toContain("width=device-width");
    // With viewport-fit=cover the content would go under the notch and home indicator
    // unless env(safe-area-inset-*) paddings are added: keep the default until then.
    expect(layout.viewport, path).not.toContain("viewport-fit=cover");
  }
});

test("controls are touch targets of at least 44 by 44 px on phones", async ({ page, request }, testInfo) => {
  test.skip(!testInfo.project.use.isMobile, "phone viewports only");
  await signedIn(page, request, `touch-${testInfo.project.name}`);
  const small: string[] = [];
  for (const path of PAGES) {
    // WebKit sometimes reports "internal error" when a navigation interrupts the
    // previous page's pending requests; one retry is enough.
    await page.goto(path).catch(() => page.goto(path));
    await page.waitForLoadState("networkidle");
    const found = await page.evaluate(() => {
      const out: string[] = [];
      const controls = document.querySelectorAll<HTMLElement>(
        'button, a[href], select, summary, input:not([type="hidden"]):not(.sr-only), [role="button"], label:has(> input.sr-only)',
      );
      for (const el of controls) {
        const box = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        if (box.width === 0 || box.height === 0 || style.visibility === "hidden") continue;
        if (el.closest(".sr-only, [aria-hidden='true']")) continue;
        // Inline links inside a sentence are exempt (WCAG 2.5.8).
        if (el.tagName === "A" && el.parentElement?.tagName === "P") continue;
        if (box.width < 44 || box.height < 44) {
          const name = (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40);
          out.push(`${el.tagName.toLowerCase()} "${name}" ${Math.round(box.width)}x${Math.round(box.height)}`);
        }
      }
      return out;
    });
    small.push(...found.map((entry) => `${path}: ${entry}`));
  }
  expect(small).toEqual([]);
});
