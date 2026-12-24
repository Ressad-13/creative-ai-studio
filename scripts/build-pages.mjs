#!/usr/bin/env node
/*
 * Builds the installable web app for GitHub Pages: a static export of the
 * Next.js front end plus the on-device backend (local-runtime/: the FastAPI
 * application run by Pyodide in the browser, data stored on the device).
 *
 *   PAGES_ORIGIN=https://<user>.github.io PAGES_BASE_PATH=/<repo> node scripts/build-pages.mjs
 *
 * Output: out/ (upload it as the Pages artifact). Everything the app needs at
 * run time is copied into out/: no third-party server is called by the app.
 */
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const origin = (process.env.PAGES_ORIGIN || "https://ressad-13.github.io").replace(/\/$/, "");
const basePath = (process.env.PAGES_BASE_PATH ?? "/creative-ai-studio").replace(/\/$/, "");
const apiPrefix = `${basePath}/__api`;
const out = path.join(root, "out");
const runtimeOut = path.join(out, "local-runtime");
const PYODIDE_VERSION = JSON.parse(fs.readFileSync(path.join(root, "node_modules/pyodide/package.json"), "utf8")).version;
const PYODIDE_CDN = `https://cdn.jsdelivr.net/pyodide/v${PYODIDE_VERSION}/full/`;

// Python packages of the backend (versions of backend/requirements.lock where a
// browser build exists; pydantic, pydantic-core, Pillow and their compiled
// dependencies come from the Pyodide distribution).
const PYODIDE_PACKAGES = ["micropip", "pydantic", "pillow", "pyodide-http"];
const PYPI_PACKAGES = ["fastapi==0.165.2", "starlette==1.10.0", "pydantic-settings==2.16.4", "sqlalchemy==2.1.10"];

function run(command, args, env = {}) {
  execFileSync(command, args, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
}

async function download(url, file) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
}

async function buildFrontEnd() {
  // Files changed for the static export only, restored afterwards:
  // - the proxy (route filter) needs a server: unknown paths get GitHub Pages' 404 page;
  // - the manifest route must be marked static (incompatible with cacheComponents
  //   of the server build).
  const proxy = path.join(root, "src/proxy.ts");
  const manifest = path.join(root, "src/app/manifest.ts");
  const saved = { proxy: fs.readFileSync(proxy), manifest: fs.readFileSync(manifest) };
  fs.rmSync(proxy);
  fs.writeFileSync(manifest, `export const dynamic = "force-static";\n${saved.manifest}`);
  try {
    run("node", [path.join(root, "scripts/copy-ort.mjs")], {});
    run("npx", ["next", "build"], {
      CAS_STATIC_EXPORT: "1",
      NEXT_PUBLIC_BASE_PATH: basePath,
      NEXT_PUBLIC_API_URL: `${origin}${apiPrefix}`,
      NEXT_PUBLIC_LOCAL_RUNTIME: "1",
    });
  } finally {
    fs.writeFileSync(proxy, saved.proxy);
    fs.writeFileSync(manifest, saved.manifest);
  }
}

async function buildRuntime() {
  const pyodideOut = path.join(runtimeOut, "pyodide");
  fs.mkdirSync(pyodideOut, { recursive: true });
  // Pyodide core (from the npm package, MPL-2.0).
  for (const file of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "pyodide-lock.json"]) {
    fs.copyFileSync(path.join(root, "node_modules/pyodide", file), path.join(pyodideOut, file));
  }
  // Resolve the exact packages once in Node, then freeze them into a lock file
  // whose wheels are all served from out/local-runtime/pyodide/.
  const { loadPyodide } = await import("pyodide");
  const py = await loadPyodide();
  await py.loadPackage(PYODIDE_PACKAGES);
  const micropip = py.pyimport("micropip");
  await micropip.install(PYPI_PACKAGES);
  const lock = JSON.parse(micropip.freeze());
  const normalize = (name) => name.toLowerCase().replace(/[-_.]+/g, "-");
  const loaded = new Set(Object.keys(py.loadedPackages.toJs ? py.loadedPackages.toJs() : py.loadedPackages).map(normalize));
  const names = [];
  for (const [name, entry] of Object.entries(lock.packages)) {
    if (!loaded.has(normalize(name))) {
      // Not loaded: part of the distribution but not needed.
      delete lock.packages[name];
      continue;
    }
    names.push(name);
    const fileName = decodeURIComponent(entry.file_name.split("/").pop());
    const target = path.join(pyodideOut, fileName);
    if (/^https?:/.test(entry.file_name)) await download(entry.file_name, target);
    else if (path.isAbsolute(entry.file_name) && fs.existsSync(entry.file_name)) fs.copyFileSync(entry.file_name, target);
    else if (fs.existsSync(path.join(root, "node_modules/pyodide", fileName))) {
      // Cached by Pyodide in node_modules/pyodide on an earlier load.
      fs.copyFileSync(path.join(root, "node_modules/pyodide", fileName), target);
    } else await download(`${PYODIDE_CDN}${fileName}`, target);
    entry.file_name = fileName;
  }
  fs.writeFileSync(path.join(pyodideOut, "pyodide-lock.json"), JSON.stringify(lock));
  // Application: backend/app + the device adapter, as one zip.
  const staging = fs.mkdtempSync(path.join(root, ".local-runtime-"));
  try {
    fs.cpSync(path.join(root, "backend/app"), path.join(staging, "app"), {
      recursive: true,
      filter: (src) => !src.includes("__pycache__"),
    });
    fs.copyFileSync(path.join(root, "local-runtime/cas_local.py"), path.join(staging, "cas_local.py"));
    run("python3", ["-c", `import shutil; shutil.make_archive(${JSON.stringify(path.join(runtimeOut, "app"))}, "zip", ${JSON.stringify(staging)})`]);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
  fs.copyFileSync(path.join(root, "local-runtime/worker.js"), path.join(runtimeOut, "worker.js"));
  fs.writeFileSync(
    path.join(runtimeOut, "runtime-manifest.json"),
    JSON.stringify({ packages: names, app_archive: "app.zip", api_prefix: apiPrefix }, null, 2),
  );
  console.log(`local runtime: ${names.length} packages`);
}

// PAGES_RUNTIME_ONLY=1 rebuilds only out/local-runtime (faster when only the device backend changed).
if (process.env.PAGES_RUNTIME_ONLY === "1") {
  fs.rmSync(runtimeOut, { recursive: true, force: true });
} else {
  fs.rmSync(out, { recursive: true, force: true });
  await buildFrontEnd();
}
await buildRuntime();
// The service worker serves local-runtime/ from its cache: give it a version derived from the
// engine's content, so installed apps fetch a changed engine (and only then).
{
  const hash = crypto.createHash("sha256");
  const walk = (dir, skip = () => false) => {
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name);
      if (skip(file)) continue;
      if (fs.statSync(file).isDirectory()) walk(file, skip);
      else hash.update(path.relative(root, file)).update(fs.readFileSync(file));
    }
  };
  walk(runtimeOut, (file) => file.endsWith("app.zip"));
  walk(path.join(root, "backend/app"), (file) => file.includes("__pycache__"));
  walk(path.join(root, "local-runtime"));
  const swPath = path.join(out, "sw.js");
  const sw = fs.readFileSync(swPath, "utf8");
  const versioned = sw.replace(/const VERSION = "([^"]+)";/, (_, base) => `const VERSION = "${base.replace(/(-[0-9a-f]{12})+$/, "")}-${hash.digest("hex").slice(0, 12)}";`);
  if (versioned === sw) throw new Error("sw.js: VERSION not found");
  fs.writeFileSync(swPath, versioned);
}
// GitHub Pages: serve files and folders starting with "_" (Next.js assets).
fs.writeFileSync(path.join(out, ".nojekyll"), "");
console.log(`out/ ready for ${origin}${basePath}/`);
