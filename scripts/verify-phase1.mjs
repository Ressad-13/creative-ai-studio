#!/usr/bin/env node
/**
 * Phase 1 integration verification: real processes, real HTTP, no mocks.
 *
 *  1. Starts the FastAPI backend (backend/.venv) and checks its HTTP responses.
 *  2. Builds the Next.js frontend with NEXT_PUBLIC_API_URL and starts it.
 *  3. Opens the dashboard in Chromium and checks that the browser calls the
 *     configured backend URL and displays the response it received.
 *  4. Checks the loading state and the client timeout (with network latency
 *     emulated by the browser; the backend still answers for real).
 *  5. Stops the backend process and checks the error state, then restarts it
 *     and checks recovery.
 *
 * Usage (from the repository root):
 *   node scripts/verify-phase1.mjs
 * Optional environment variables:
 *   NEXT_PUBLIC_API_URL  backend URL baked into the frontend (default http://127.0.0.1:8123,
 *                        deliberately not the app default, to prove the URL comes from the env)
 *   FRONTEND_PORT        default 3123
 *   DATABASE_URL, REDIS_URL  passed to the backend; when set, /health must report "ok"
 */
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

// fileURLToPath rather than import.meta.dirname (Node >= 20.11), so the script
// runs on every Node version allowed by package.json "engines" (>= 20.9).
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// --self-check: load the script and its dependencies, resolve the repository
// root, then exit without starting anything. CI runs it on the minimum Node.js
// version allowed by package.json "engines".
if (process.argv.includes("--self-check")) {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  if (pkg.name !== "creative-ai-studio" || typeof chromium?.launch !== "function") {
    console.error("self-check failed");
    process.exit(1);
  }
  console.log(`self-check OK: Node ${process.version}, root ${root}, engines ${pkg.engines.node}`);
  process.exit(0);
}
const apiUrl = (process.env.NEXT_PUBLIC_API_URL ?? "http://127.0.0.1:8123").replace(/\/+$/, "");
const apiPort = new URL(apiUrl).port || "80";
const frontendPort = process.env.FRONTEND_PORT ?? "3123";
const frontendOrigin = `http://localhost:${frontendPort}`;
const expectFullStack = Boolean(process.env.DATABASE_URL && process.env.REDIS_URL);

const results = [];
const processes = new Set();

function record(id, name, ok, detail) {
  results.push({ id, name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${id.padEnd(4)} ${name}${detail ? `: ${detail}` : ""}`);
}

async function check(id, name, fn) {
  try {
    const detail = await fn();
    record(id, name, true, detail);
  } catch (error) {
    record(id, name, false, error instanceof Error ? error.message : String(error));
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(url, timeoutMs) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const response = await fetch(url);
      if (response.status < 500) return Date.now() - started;
    } catch {
      /* not up yet */
    }
    await sleep(250);
  }
  throw new Error(`${url} not reachable after ${timeoutMs} ms`);
}

function start(name, command, args, options) {
  // detached: the child leads its own process group, so stop() can terminate
  // grandchildren too (npx → next-server).
  const child = spawn(command, args, { ...options, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.logs = "";
  child.stdout.on("data", (chunk) => (child.logs += chunk));
  child.stderr.on("data", (chunk) => (child.logs += chunk));
  processes.add(child);
  child.on("exit", () => processes.delete(child));
  child.label = name;
  return child;
}

function killGroup(child, signal) {
  try {
    process.kill(-child.pid, signal);
  } catch {
    /* already gone */
  }
}

async function stop(child) {
  if (child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  killGroup(child, "SIGTERM");
  await Promise.race([exited, sleep(5000).then(() => killGroup(child, "SIGKILL"))]);
}

function startBackend() {
  return start(
    "backend",
    path.join(root, "backend/.venv/bin/uvicorn"),
    ["--factory", "app.main:create_app", "--host", "127.0.0.1", "--port", apiPort],
    {
      cwd: path.join(root, "backend"),
      env: { ...process.env, APP_ENV: "development", CORS_ORIGINS: frontendOrigin },
    },
  );
}

function filesUnder(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    return statSync(full).isDirectory() ? filesUnder(full) : [full];
  });
}

async function main() {
  console.log(`Backend URL (NEXT_PUBLIC_API_URL): ${apiUrl}`);
  console.log(`Frontend origin: ${frontendOrigin}`);
  console.log(`Expected /health status: ${expectFullStack ? '"ok"' : '"degraded" (DATABASE_URL/REDIS_URL not set)'}\n`);

  // ---------------------------------------------------------------- backend
  let backend = startBackend();
  await check("B1", "FastAPI starts and serves /health", async () => {
    const ms = await waitFor(`${apiUrl}/health`, 30_000);
    return `ready after ${ms} ms`;
  });

  await check("B2", "GET /health returns a valid report", async () => {
    const response = await fetch(`${apiUrl}/health`);
    assert(response.status === 200, `status ${response.status}`);
    assert(response.headers.get("content-type")?.includes("application/json"), "not JSON");
    assert(response.headers.get("cache-control") === "no-store", "missing Cache-Control: no-store");
    const body = await response.json();
    for (const key of ["status", "service", "version", "environment", "timestamp", "checks"]) {
      assert(key in body, `missing field ${key}`);
    }
    assert(!("uptime_seconds" in body), "process uptime must not be published");
    const allOk = body.checks.database.status === "ok" && body.checks.redis.status === "ok";
    assert(body.status === (allOk ? "ok" : "degraded"), "status inconsistent with checks");
    if (expectFullStack) assert(body.status === "ok", `expected ok, got ${body.status}`);
    return `200, status=${body.status}, database=${body.checks.database.status}, redis=${body.checks.redis.status}`;
  });

  await check("B3", "Unknown route and wrong method return JSON errors", async () => {
    const notFound = await fetch(`${apiUrl}/does-not-exist`);
    const notFoundBody = await notFound.json();
    assert(notFound.status === 404 && notFoundBody.error?.code === "not_found", "bad 404");
    const wrongMethod = await fetch(`${apiUrl}/health`, { method: "POST" });
    const wrongMethodBody = await wrongMethod.json();
    assert(wrongMethod.status === 405 && wrongMethodBody.error?.code === "method_not_allowed", "bad 405");
    return "404 not_found, 405 method_not_allowed";
  });

  await check("B4", "CORS allows the frontend origin only", async () => {
    const allowed = await fetch(`${apiUrl}/health`, { headers: { Origin: frontendOrigin } });
    assert(allowed.headers.get("access-control-allow-origin") === frontendOrigin, "origin not allowed");
    const preflight = await fetch(`${apiUrl}/health`, {
      method: "OPTIONS",
      headers: { Origin: frontendOrigin, "Access-Control-Request-Method": "GET" },
    });
    assert(preflight.status === 200, `preflight status ${preflight.status}`);
    const foreign = await fetch(`${apiUrl}/health`, { headers: { Origin: "https://evil.example" } });
    assert(!foreign.headers.has("access-control-allow-origin"), "foreign origin allowed");
    const foreignPreflight = await fetch(`${apiUrl}/health`, {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example", "Access-Control-Request-Method": "GET" },
    });
    assert(foreignPreflight.status === 400, `foreign preflight status ${foreignPreflight.status}`);
    const writePreflight = await fetch(`${apiUrl}/health`, {
      method: "OPTIONS",
      headers: {
        Origin: frontendOrigin,
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "Authorization, Content-Type",
      },
    });
    assert(writePreflight.status === 200, `POST preflight status ${writePreflight.status}`);
    const tracePreflight = await fetch(`${apiUrl}/health`, {
      method: "OPTIONS",
      headers: { Origin: frontendOrigin, "Access-Control-Request-Method": "TRACE" },
    });
    assert(tracePreflight.status === 400, `TRACE preflight status ${tracePreflight.status}`);
    return "allowed origin echoed, authenticated writes allowed, foreign origin and other methods refused (preflight 400)";
  });

  await check("B5", "Liveness and readiness probes", async () => {
    const live = await fetch(`${apiUrl}/health/live`);
    assert(live.status === 200, `live status ${live.status}`);
    assert(JSON.stringify(await live.json()) === '{"status":"ok"}', "unexpected live body");
    const ready = await fetch(`${apiUrl}/health/ready`);
    const readyBody = await ready.json();
    const expected = expectFullStack ? [200, "ready"] : [503, "not_ready"];
    assert(
      ready.status === expected[0] && readyBody.status === expected[1],
      `ready ${ready.status} ${readyBody.status}, expected ${expected.join(" ")}`,
    );
    assert(!JSON.stringify(readyBody).includes("latency"), "readiness must not expose latency");
    return `live 200; ready ${ready.status} ${readyBody.status}`;
  });

  // --------------------------------------------------------------- frontend
  await check("F0", "Production build refuses a missing NEXT_PUBLIC_API_URL", async () => {
    // Empty rather than unset: Next.js never overrides a variable that is already
    // defined, so a NEXT_PUBLIC_API_URL from a local .env file cannot mask the test.
    const env = { ...process.env, NEXT_PUBLIC_API_URL: "" };
    const build = spawnSync("npx", ["next", "build"], { cwd: root, env, encoding: "utf8" });
    const output = `${build.stdout}\n${build.stderr}`;
    assert(build.status !== 0, "next build succeeded without NEXT_PUBLIC_API_URL");
    assert(output.includes("NEXT_PUBLIC_API_URL must be set"), "unexpected failure message");
    return `next build exited with ${build.status}: "NEXT_PUBLIC_API_URL must be set…"`;
  });

  await check("F1", "Frontend builds with NEXT_PUBLIC_API_URL inlined", async () => {
    const build = spawnSync("npx", ["next", "build"], {
      cwd: root,
      env: { ...process.env, NEXT_PUBLIC_API_URL: apiUrl },
      encoding: "utf8",
    });
    assert(build.status === 0, `next build failed:\n${build.stdout}\n${build.stderr}`);
    const chunks = filesUnder(path.join(root, ".next/static")).filter((file) => file.endsWith(".js"));
    const withUrl = chunks.filter((file) => readFileSync(file, "utf8").includes(apiUrl));
    assert(withUrl.length > 0, `${apiUrl} not found in client bundles`);
    const withLocalhost = chunks.filter((file) => readFileSync(file, "utf8").includes("localhost:8000"));
    assert(withLocalhost.length === 0, `development URL localhost:8000 found in ${withLocalhost.join(", ")}`);
    return `${apiUrl} found in ${withUrl.length} client chunk(s); localhost:8000 in none`;
  });

  const frontend = start("frontend", "npx", ["next", "start", "--port", frontendPort], { cwd: root });
  await check("F2", "Next.js production server starts", async () => {
    const ms = await waitFor(frontendOrigin, 30_000);
    const response = await fetch(frontendOrigin);
    assert(response.status === 200, `status ${response.status}`);
    return `200 after ${ms} ms`;
  });

  await check("F5", "Security headers on frontend responses", async () => {
    const response = await fetch(frontendOrigin);
    const headers = response.headers;
    assert(!headers.has("x-powered-by"), `X-Powered-By: ${headers.get("x-powered-by")}`);
    assert(headers.get("x-content-type-options") === "nosniff", "missing nosniff");
    assert(headers.get("x-frame-options") === "DENY", "missing X-Frame-Options");
    const csp = headers.get("content-security-policy") ?? "";
    assert(csp.includes("frame-ancestors 'none'"), "CSP without frame-ancestors");
    const connect = csp.split("; ").find((d) => d.startsWith("connect-src")) ?? "";
    // The app origin, the backend, and the hosts the AI Model Manager downloads open models from.
    const expected = `connect-src 'self' ${new URL(apiUrl).origin} https://huggingface.co https://*.hf.co`;
    assert(connect === expected, `unexpected ${connect}`);
    return `CSP ${connect}; nosniff; DENY; no X-Powered-By`;
  });

  // Since the redesign the status card sits in the Tools page, under "Détails techniques" (collapsed).
  const openDetails = (p) => p.getByTestId("technical-details").locator("summary").click();

  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (message) => message.type() === "error" && consoleErrors.push(message.text()));
    const card = page.getByRole("region", { name: "API du serveur" });

    await check("I1", "Browser request from the frontend reaches the backend", async () => {
      const requestPromise = page.waitForRequest((request) => request.url().includes("/health"));
      const responsePromise = page.waitForResponse((response) => response.url().includes("/health"));
      await page.goto(`${frontendOrigin}/tools`);
      await openDetails(page);
      const request = await requestPromise;
      const response = await responsePromise;
      assert(request.url() === `${apiUrl}/health`, `requested ${request.url()}`);
      assert(request.method() === "GET", `method ${request.method()}`);
      const origin = (await request.allHeaders()).origin;
      assert(origin === frontendOrigin, `Origin header ${origin}`);
      assert(response.status() === 200, `status ${response.status()}`);
      assert(response.headers()["access-control-allow-origin"] === frontendOrigin, "no CORS header");
      page.lastHealth = await response.json();
      return `GET ${request.url()} → 200 (Origin ${frontendOrigin})`;
    });

    await check("I2", "Dashboard displays the response it received", async () => {
      const body = page.lastHealth;
      assert(body, "no response captured");
      const label = body.status === "ok" ? "Connecté" : "Dégradé";
      await card.getByText(label, { exact: true }).waitFor({ timeout: 5000 });
      await card.getByText(body.version, { exact: true }).waitFor({ timeout: 2000 });
      await card.getByText(body.environment, { exact: true }).waitFor({ timeout: 2000 });
      const text = (await card.innerText()).replace(/\s+/g, " ");
      assert(text.includes(`GET ${apiUrl}/health`), "configured URL not displayed");
      const cspErrors = consoleErrors.filter((text) => /Content Security Policy/i.test(text));
      assert(cspErrors.length === 0, `CSP violations: ${cspErrors.join(" | ")}`);
      return `"${label}", version ${body.version}, environment ${body.environment}; no CSP violation`;
    });

    await check("F3", "Loading state is shown while the request is pending", async () => {
      const slow = await context.newPage();
      const cdp = await context.newCDPSession(slow);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 1500, downloadThroughput: -1, uploadThroughput: -1,
      });
      await slow.goto(`${frontendOrigin}/tools`, { waitUntil: "domcontentloaded" });
      await openDetails(slow);
      const slowCard = slow.getByRole("region", { name: "API du serveur" });
      await slowCard.getByText("Vérification", { exact: true }).waitFor({ timeout: 3000 });
      assert((await slowCard.getAttribute("aria-busy")) === "true", "aria-busy not true");
      const button = slowCard.getByRole("button", { name: "Vérifier à nouveau" });
      assert(await button.isDisabled(), "button enabled while loading");
      await slowCard.getByText(/^(Connecté|Dégradé)$/).waitFor({ timeout: 10_000 });
      assert((await slowCard.getAttribute("aria-busy")) === "false", "aria-busy still true");
      await slow.close();
      return '"Vérification" + aria-busy=true + button disabled, then settled';
    });

    await check("F4", "Client timeout is reported (latency 6 s > 5 s timeout)", async () => {
      const slow = await context.newPage();
      await slow.goto(`${frontendOrigin}/tools`);
      await openDetails(slow);
      const slowCard = slow.getByRole("region", { name: "API du serveur" });
      await slowCard.getByText(/^(Connecté|Dégradé)$/).waitFor({ timeout: 10_000 });
      const cdp = await context.newCDPSession(slow);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 6000, downloadThroughput: -1, uploadThroughput: -1,
      });
      await slowCard.getByRole("button", { name: "Vérifier à nouveau" }).click();
      await slowCard.getByText("Pas de réponse en 5 s.").waitFor({ timeout: 10_000 });
      await slowCard.getByText("Injoignable", { exact: true }).waitFor({ timeout: 1000 });
      await slow.close();
      return '"Pas de réponse en 5 s." displayed';
    });

    await check("I3", "Backend stopped: error state after retry", async () => {
      await stop(backend);
      let refused = false;
      try {
        await fetch(`${apiUrl}/health`);
      } catch {
        refused = true;
      }
      assert(refused, "backend still answering after stop");
      consoleErrors.length = 0;
      await card.getByRole("button", { name: "Vérifier à nouveau" }).click();
      await card.getByText("Injoignable", { exact: true }).waitFor({ timeout: 8000 });
      const alert = await card.getByRole("alert").innerText();
      assert(alert.includes("Impossible de joindre le serveur."), `alert text: ${alert}`);
      const netError = consoleErrors.find((text) => /ERR_CONNECTION_REFUSED|Failed to fetch/.test(text));
      return `"Injoignable" displayed${netError ? `; browser console: ${netError.split("\n")[0]}` : ""}`;
    });

    await check("I4", "Backend stopped: error state on first page load", async () => {
      const fresh = await context.newPage();
      await fresh.goto(`${frontendOrigin}/tools`);
      await openDetails(fresh);
      const freshCard = fresh.getByRole("region", { name: "API du serveur" });
      await freshCard.getByText("Injoignable", { exact: true }).waitFor({ timeout: 8000 });
      await fresh.close();
      return '"Injoignable" displayed, page otherwise usable';
    });

    await check("I5", "Backend restarted: recovery after retry", async () => {
      backend = startBackend();
      await waitFor(`${apiUrl}/health`, 30_000);
      const responsePromise = page.waitForResponse((response) => response.url().includes("/health"));
      await card.getByRole("button", { name: "Vérifier à nouveau" }).click();
      const response = await responsePromise;
      assert(response.status() === 200, `status ${response.status()}`);
      await card.getByText(/^(Connecté|Dégradé)$/).waitFor({ timeout: 5000 });
      assert((await card.getByText("Injoignable", { exact: true }).count()) === 0, "still unreachable");
      return "200 received, error state cleared";
    });
  } finally {
    await browser.close();
    await stop(frontend);
    await stop(backend);
  }
}

try {
  await main();
} catch (error) {
  record("ERR", "Unexpected verification error", false, String(error));
} finally {
  for (const child of processes) killGroup(child, "SIGKILL");
  const failed = results.filter((result) => !result.ok);
  mkdirSync(path.join(root, "test-results"), { recursive: true });
  writeFileSync(
    path.join(root, "test-results/phase1-verification.json"),
    JSON.stringify({ date: new Date().toISOString(), apiUrl, frontendOrigin, expectFullStack, results }, null, 2),
  );
  console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
  process.exitCode = failed.length ? 1 : 0;
}
