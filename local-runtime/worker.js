/*
 * On-device backend: runs the Creative AI Studio FastAPI application (backend/app)
 * with Pyodide in a Web Worker. Data (SQLite database and media files) lives in
 * the browser's persistent storage (IndexedDB, mounted at /cas-data).
 *
 * Messages in:  { id, method, url, headers: [[name, value]], body: ArrayBuffer }
 * Messages out: { id, status, headers: [[name, value]], body: ArrayBuffer }
 *               { type: "status", state: "loading" | "ready" | "failed", message? }
 */
// Module worker (Pyodide no longer supports classic workers).
import { loadPyodide } from "./pyodide/pyodide.mjs";

const BASE = new URL("./", import.meta.url).href;

let handle = null;
let pyodide = null;
let queue = Promise.resolve();

function status(state, message) {
  self.postMessage({ type: "status", state, message });
}

function syncfs(populate) {
  return new Promise((resolve, reject) =>
    pyodide.FS.syncfs(populate, (error) => (error ? reject(error) : resolve())),
  );
}

async function boot(apiPrefix, origin) {
  status("loading");
  pyodide = await loadPyodide({
    indexURL: `${BASE}pyodide/`,
    lockFileURL: `${BASE}pyodide/pyodide-lock.json`,
  });
  const manifest = await (await fetch(`${BASE}runtime-manifest.json`)).json();
  await pyodide.loadPackage(manifest.packages);
  // Application code (backend/app and the device adapter).
  const archive = await (await fetch(`${BASE}${manifest.app_archive}`)).arrayBuffer();
  pyodide.unpackArchive(archive, "zip", { extractDir: "/home/pyodide" });
  pyodide.FS.mkdirTree("/cas-data");
  pyodide.FS.mount(pyodide.FS.filesystems.IDBFS, {}, "/cas-data");
  await syncfs(true);
  await pyodide.runPythonAsync(
    `import cas_local\ncas_local.start(${JSON.stringify(origin)}, ${JSON.stringify(apiPrefix)})`,
  );
  await syncfs(false);
  handle = pyodide.pyimport("cas_local").handle;
  status("ready");
}

async function serve(message) {
  const { id, method, url, headers, body } = message;
  try {
    const result = await handle(method, url, pyodide.toPy(headers), new Uint8Array(body || new ArrayBuffer(0)));
    const status = result.get("status");
    const responseHeaders = result.get("headers").toJs();
    const bytes = result.get("body").toJs();
    result.destroy();
    if (method !== "GET" && method !== "HEAD") await syncfs(false);
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    self.postMessage({ id, status, headers: responseHeaders, body: buffer }, [buffer]);
  } catch (error) {
    const text = new TextEncoder().encode(
      JSON.stringify({ error: { code: "device_runtime_error", message: String(error && error.message ? error.message : error) } }),
    ).buffer;
    self.postMessage({ id, status: 500, headers: [["content-type", "application/json"]], body: text }, [text]);
  }
}

let ready = null;

self.onmessage = (event) => {
  const message = event.data;
  if (message.type === "boot") {
    ready = boot(message.apiPrefix, message.origin).catch((error) => {
      status("failed", String(error && error.message ? error.message : error));
      throw error;
    });
    return;
  }
  // One request at a time: SQLite and the storage sync are not shared safely.
  queue = queue.then(async () => {
    try {
      await ready;
    } catch {
      const text = new TextEncoder().encode(
        JSON.stringify({ error: { code: "device_runtime_unavailable", message: "The on-device engine could not start." } }),
      ).buffer;
      self.postMessage({ id: message.id, status: 503, headers: [["content-type", "application/json"]], body: text }, [text]);
      return;
    }
    await serve(message);
  });
};
