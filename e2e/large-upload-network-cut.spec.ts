import { expect, test, type APIRequestContext, type Locator, type Page, type Request } from "@playwright/test";

/**
 * Large upload in a real browser against the real backend, database and storage
 * (no mocked API): a file of a few hundred MB is generated in the page (it never
 * exists on disk), chosen through the real file input, hashed in the browser
 * (above 256 MiB: the incremental SHA-256 over Blob slices), uploaded in 8 MiB
 * chunks, cut in the middle (offline, or aborted chunk requests) and resumed from
 * GET upload-status. The server verifies the SHA-256 on completion.
 *
 * Needs a backend with DATABASE_URL (skipped on 503). E2E_LARGE_MB sets the size
 * (default 300). Heavy: run on demand, e.g.
 *   E2E_FRONTEND_PORT=3301 NEXT_PUBLIC_API_URL=http://localhost:8301 \
 *     npx playwright test e2e/large-upload-network-cut.spec.ts --project=desktop
 */
const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const password = "correct horse battery";
const MiB = 1024 * 1024;
const LARGE_MB = Number.parseInt(process.env.E2E_LARGE_MB ?? "300", 10);

test.describe.configure({ mode: "serial" });

/** A real account; its refresh token is put where the app keeps it (localStorage). */
async function signedInPage(page: Page, request: APIRequestContext, label: string) {
  const email = `large-${label}-${Date.now()}@example.com`;
  const created = await request.post(`${apiUrl}/api/v1/accounts`, { data: { email, password } });
  expect(created.status()).toBe(201);
  const session = await request.post(`${apiUrl}/api/v1/auth/sessions`, { data: { email, password } });
  expect(session.status()).toBe(201);
  const tokens = (await session.json()) as { refresh_token: string };
  await page.addInitScript((token) => {
    if (!window.sessionStorage.getItem("large-e2e-seeded")) {
      window.localStorage.setItem("cas.auth.refresh_token", token);
      window.sessionStorage.setItem("large-e2e-seeded", "1");
    }
  }, tokens.refresh_token);
  // A second session for the test's own API checks (the page rotates its refresh token).
  const own = await request.post(`${apiUrl}/api/v1/auth/sessions`, { data: { email, password } });
  expect(own.status()).toBe(201);
  return { authorization: `Bearer ${(await own.json()).access_token}` };
}

/**
 * Builds a File of `megabytes` MiB in the page (an MP4 signature, then 1 MiB blocks
 * stamped with their index) and gives it to a file input, as a user choosing it would.
 */
async function chooseGeneratedFile(input: Locator, name: string, megabytes: number) {
  await input.evaluate(
    (input: HTMLInputElement, { name, megabytes }) => {
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for (let index = 0; index < megabytes; index++) {
        const block = new Uint8Array(1024 * 1024);
        let x = (index + 1) * 2654435761;
        for (let i = 0; i < block.length; i += 4) {
          x = (x ^ (x << 13)) >>> 0;
          x = (x ^ (x >>> 17)) >>> 0;
          x = (x ^ (x << 5)) >>> 0;
          block[i] = x & 255;
          block[i + 1] = (x >>> 8) & 255;
          block[i + 2] = (x >>> 16) & 255;
          block[i + 3] = x >>> 24;
        }
        if (index === 0) block.set([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]); // ftypisom
        parts.push(block);
      }
      const file = new File(parts, name, { type: "video/mp4" });
      const transfer = new DataTransfer();
      transfer.items.add(file);
      input.files = transfer.files;
      input.dispatchEvent(new Event("change", { bubbles: true }));
    },
    { name, megabytes },
  );
}

function contentRanges(requests: Request[]): string[] {
  return requests.filter((r) => r.method() === "PUT" && /\/content\?/.test(r.url())).map((r) => r.headers()["content-range"]);
}

async function mediaNamed(request: APIRequestContext, authorization: string, name: string) {
  const response = await request.get(`${apiUrl}/api/v1/media`, { headers: { Authorization: authorization } });
  expect(response.status()).toBe(200);
  const items = (await response.json()).items as { id: string; filename: string; status: string; size_bytes: number; received_bytes: number }[];
  return items.find((item) => item.filename === name);
}

test.beforeEach(async ({ request }) => {
  const probe = await request.get(`${apiUrl}/api/v1/media`);
  test.skip(probe.status() === 503, "backend without database");
});

test("a few hundred MB generated in the page survive going offline mid-upload", async ({ page, context, request }, testInfo) => {
  test.setTimeout(300_000);
  const { authorization } = await signedInPage(page, request, `offline-${testInfo.project.name}`);
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  await page.goto("/media-library");
  await expect(page.getByText("Aucun fichier pour l'instant. Importe une photo, une vidéo ou un son pour commencer ta bibliothèque.")).toBeVisible({ timeout: 30_000 });

  const name = `offline-${testInfo.project.name}.mp4`;
  await chooseGeneratedFile(page.getByLabel("Choisir des fichiers"), name, LARGE_MB);
  const row = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name });
  // Several chunks went through, then the network goes away in the middle.
  await expect.poll(() => contentRanges(requests).length, { timeout: 120_000 }).toBeGreaterThanOrEqual(4);
  await context.setOffline(true);
  await expect(row.getByText("Connexion perdue, nouvel essai")).toBeVisible({ timeout: 30_000 });
  const before = await mediaNamed(request, authorization, name);
  expect(before?.status).toBe("pending_upload");
  expect(before!.received_bytes).toBeLessThan(LARGE_MB * MiB);
  await page.waitForTimeout(3000);
  await context.setOffline(false);

  // Resumed automatically, verified by the server (SHA-256), then queued for processing.
  await expect(row.getByText("Création de la miniature")).toBeVisible({ timeout: 180_000 });
  const after = await mediaNamed(request, authorization, name);
  expect(after).toMatchObject({ size_bytes: LARGE_MB * MiB, received_bytes: LARGE_MB * MiB });
  // "ready" when a deployed worker (CI Compose service) already verified it.
  expect(["processing", "ready"]).toContain(after?.status);

  // The resume asked the server where it stood, and restarted from that offset.
  expect(requests.some((r) => /\/upload-status$/.test(new URL(r.url()).pathname))).toBe(true);
  const starts = contentRanges(requests).map((range) => Number(/bytes (\d+)-/.exec(range)![1]));
  for (let i = 1; i < starts.length; i++) expect(starts[i]).toBeGreaterThanOrEqual(starts[i - 1]);
  expect(starts.at(-1)).toBeLessThan(LARGE_MB * MiB);
});

test("aborted chunk requests in the middle of a large upload are resumed", async ({ page, request }, testInfo) => {
  test.setTimeout(300_000);
  const { authorization } = await signedInPage(page, request, `abort-${testInfo.project.name}`);
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  let puts = 0;
  // The 3rd and 4th chunk requests fail as a dropped connection would.
  await page.route(/\/api\/v1\/media\/[^/]+\/content\?/, async (route) => {
    puts += 1;
    if (puts === 3 || puts === 4) await route.abort("connectionreset");
    else await route.continue();
  });
  await page.goto("/media-library");
  await expect(page.getByText("Aucun fichier pour l'instant. Importe une photo, une vidéo ou un son pour commencer ta bibliothèque.")).toBeVisible({ timeout: 30_000 });

  const megabytes = Math.min(LARGE_MB, 200);
  const name = `abort-${testInfo.project.name}.mp4`;
  await chooseGeneratedFile(page.getByLabel("Choisir des fichiers"), name, megabytes);
  const row = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name });
  await expect(row.getByText("Création de la miniature")).toBeVisible({ timeout: 180_000 });
  expect(puts).toBeGreaterThanOrEqual(Math.ceil(megabytes / 8) + 2);
  const ranges = contentRanges(requests);
  // The aborted chunk was sent again from the offset the server reported.
  expect(ranges[2]).toBe(ranges[3]);
  expect(ranges[3]).toBe(ranges[4]);
  const media = await mediaNamed(request, authorization, name);
  expect(media).toMatchObject({ received_bytes: megabytes * MiB });
  expect(["processing", "ready"]).toContain(media?.status);
});

/*
 * Resume after a page reload of a large upload. The UI comes from the web track
 * (claude/web-resume-dashboard, merged into claude/integration-1d after this branch
 * started); it runs since both are integrated in claude/integration-1d. Selector contract (from e2e/media-resume-live.spec.ts):
 * - after the reload the upload is listed in the list "Envois inachevés" as a
 *   listitem named after the file;
 * - the file input labelled `Resume upload of ${filename}: pick the same file`;
 * - the right file continues from the server's received_bytes (first PUT after the
 *   reload never starts at 0) and reaches the processing or done phase.
 */
test("a large upload interrupted by a page reload resumes from the server's offset", async ({ page, request }, testInfo) => {
  test.setTimeout(300_000);
  const { authorization } = await signedInPage(page, request, `reload-${testInfo.project.name}`);
  const requests: Request[] = [];
  page.on("request", (r) => requests.push(r));
  await page.goto("/media-library");
  await expect(page.getByText("Aucun fichier pour l'instant. Importe une photo, une vidéo ou un son pour commencer ta bibliothèque.")).toBeVisible({ timeout: 30_000 });
  const megabytes = Math.min(LARGE_MB, 200);
  const name = `reload-${testInfo.project.name}.mp4`;
  // Hold every chunk after the 4th until the reload, so the upload is really cut
  // half way whatever the runner's speed (a fast runner otherwise finished it).
  let chunks = 0;
  const hold = "**/api/v1/media/*/content?*";
  await page.route(hold, async (route) => {
    chunks += 1;
    if (chunks <= 4) return route.continue();
    await new Promise(() => {}); // never answered: the reload aborts it
  });
  await chooseGeneratedFile(page.getByLabel("Choisir des fichiers"), name, megabytes);
  await expect.poll(() => contentRanges(requests).length, { timeout: 120_000 }).toBeGreaterThanOrEqual(5);
  // Reload while the hold is in place (the navigation aborts the held chunk);
  // removing the route first would release it and let the upload finish.
  await page.reload();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  const received = (await mediaNamed(request, authorization, name))!.received_bytes;
  expect(received).toBeGreaterThan(0);
  expect(received).toBeLessThan(megabytes * MiB);

  const pending = page.getByRole("list", { name: "Envois inachevés" }).getByRole("listitem", { name });
  await expect(pending).toBeVisible({ timeout: 30_000 });
  requests.length = 0;
  await chooseGeneratedFile(page.getByLabel(`Reprendre l'envoi de ${name} : choisis le même fichier`), name, megabytes);
  const resumed = page.getByRole("list", { name: "Envois" }).getByRole("listitem", { name });
  await expect(resumed).toHaveAttribute("data-phase", /processing|done/, { timeout: 180_000 });
  const first = contentRanges(requests)[0];
  expect(Number(/bytes (\d+)-/.exec(first)![1])).toBeGreaterThanOrEqual(received);
  const media = await mediaNamed(request, authorization, name);
  expect(media).toMatchObject({ received_bytes: megabytes * MiB });
  expect(media!.status).not.toBe("failed");
});
