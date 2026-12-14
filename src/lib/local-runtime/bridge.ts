/**
 * Page side of the on-device backend (GitHub Pages build, NEXT_PUBLIC_LOCAL_RUNTIME=1).
 *
 * The service worker (public/sw.js) receives the app's API requests and posts
 * them here; this page runs the backend in a Web Worker (local-runtime/worker.js,
 * the FastAPI application on Pyodide) and returns its answers. One tab at a time
 * owns the data (Web Locks): the database lives in the browser storage of the device.
 */
export type LocalRuntimeState = "loading" | "ready" | "failed" | "busy-elsewhere";

type Listener = (state: LocalRuntimeState, message?: string) => void;

interface ApiMessage {
  type: "cas-api";
  method: string;
  url: string;
  headers: [string, string][];
  body: ArrayBuffer | null;
}

interface WorkerReply {
  id: number;
  status: number;
  headers: [string, string][];
  body: ArrayBuffer;
}

let started = false;
let current: { state: LocalRuntimeState; message?: string } = { state: "loading" };
const listeners = new Set<Listener>();

function setState(state: LocalRuntimeState, message?: string) {
  current = { state, message };
  for (const listener of listeners) listener(state, message);
}

export function subscribeLocalRuntime(listener: Listener): () => void {
  listeners.add(listener);
  listener(current.state, current.message);
  return () => listeners.delete(listener);
}

export function startLocalRuntime(basePath: string): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const run = () => {
    const worker = new Worker(`${basePath}/local-runtime/worker.js`, { type: "module" });
    const pending = new Map<number, MessagePort>();
    let nextId = 1;
    worker.onmessage = (event: MessageEvent<WorkerReply | { type: "status"; state: LocalRuntimeState; message?: string }>) => {
      const data = event.data;
      if ("type" in data) {
        setState(data.state, data.message);
        return;
      }
      const port = pending.get(data.id);
      pending.delete(data.id);
      port?.postMessage({ status: data.status, headers: data.headers, body: data.body }, [data.body]);
    };
    worker.postMessage({ type: "boot", apiPrefix: `${basePath}/__api`, origin: window.location.origin });
    navigator.serviceWorker.addEventListener("message", (event: MessageEvent<ApiMessage>) => {
      if (event.data?.type !== "cas-api" || !event.ports[0]) return;
      const id = nextId++;
      pending.set(id, event.ports[0]);
      const { method, url, headers, body } = event.data;
      worker.postMessage({ id, method, url, headers, body }, body ? [body] : []);
    });
    navigator.serviceWorker.startMessages();
    const announce = () => navigator.serviceWorker.controller?.postMessage({ type: "cas-bridge-ready" });
    announce();
    navigator.serviceWorker.addEventListener("controllerchange", announce);
  };
  if (navigator.locks) {
    // Held for the life of the page: a second tab waits instead of corrupting the data.
    void navigator.locks.request("cas-local-runtime", { ifAvailable: true }, (lock) => {
      if (!lock) {
        setState("busy-elsewhere");
        return undefined;
      }
      run();
      return new Promise<void>(() => {});
    });
  } else {
    run();
  }
}
