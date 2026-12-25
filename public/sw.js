/*
 * Creative AI Studio service worker (registered by
 * src/components/pwa/service-worker-registration.tsx).
 *
 * - Hashed build assets, fonts, icons and the on-device engine: cache first
 *   (they never change under the same URL).
 * - Page navigations: network first; offline, the last copy of that page or
 *   the offline page.
 * - With ?local=1 (GitHub Pages build): requests to <base>/__api/ are answered
 *   by the backend running on the device (local-runtime/worker.js, driven by the
 *   page); with ?static=1 the one prerendered page per studio serves every
 *   project URL.
 * - Everything else, a server API included, is never cached.
 */
const params = new URL(self.location.href).searchParams;
const LOCAL = params.get("local") === "1";
const STATIC = params.get("static") === "1";
const SCOPE = new URL(self.registration.scope).pathname; // "/" or "/<repo>/"
const VERSION = "cas-v2";
const STATIC_CACHE = `${VERSION}-static`;
const PAGE_CACHE = `${VERSION}-pages`;
const OFFLINE_URL = `${SCOPE}offline${STATIC ? "/" : ""}`;
const PRECACHE = [OFFLINE_URL, `${SCOPE}icons/icon-192.png`, `${SCOPE}icons/icon-512.png`];
const API_PATH = `${SCOPE}__api/`;
const RUNTIME_ASSETS = `${SCOPE}local-runtime/`;
const DYNAMIC = /^(photo-studio|video-studio|audio-studio|project-management)\/([^/]+)(\/.*)?$/;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

function isStaticAsset(url) {
  if (!url.pathname.startsWith(SCOPE)) return false;
  const path = url.pathname.slice(SCOPE.length);
  return (
    path.startsWith("_next/static/") ||
    path.startsWith("fonts/") ||
    path.startsWith("icons/") ||
    // The AI model engine (ONNX Runtime Web), in a folder named after its version.
    path.startsWith("ort/") ||
    // The on-device engine (Python runtime and packages): kept for offline use.
    url.pathname.startsWith(RUNTIME_ASSETS)
  );
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    const cache = await caches.open(STATIC_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}

async function networkFirstPage(target) {
  try {
    const response = await fetch(target);
    if (response.ok && response.type === "basic") {
      const cache = await caches.open(PAGE_CACHE);
      cache.put(target, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(target, { cacheName: PAGE_CACHE });
    if (cached) return cached;
    const offline = await caches.match(OFFLINE_URL);
    if (offline) return offline;
    throw error;
  }
}

/** Static build: /<studio>/<id>/... is served by /<studio>/_/... (src/lib/route-id.ts). */
function prerenderedTarget(url) {
  if (!STATIC || !url.pathname.startsWith(SCOPE)) return null;
  const match = DYNAMIC.exec(url.pathname.slice(SCOPE.length));
  // Not an id: the placeholder itself, or a Next.js route file of the list page
  // (/<studio>/index.txt, /<studio>/__next.<segment>.txt). Ids never contain a dot.
  if (!match || match[2] === "_" || match[2].includes(".")) return null;
  const target = new URL(url);
  target.pathname = `${SCOPE}${match[1]}/_${match[3] ?? "/"}`;
  return target.href;
}

// --- On-device API ---------------------------------------------------------
// The page that runs the engine says so (cas-bridge-ready); requests wait for it.
const bridges = new Set();
const bridgeWaiters = [];

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "cas-bridge-ready" && event.source) {
    bridges.add(event.source.id);
    while (bridgeWaiters.length) bridgeWaiters.shift()();
  }
});

async function bridgeClient(clientId) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    const all = await self.clients.matchAll({ type: "window" });
    const live = all.filter((client) => bridges.has(client.id));
    const preferred = live.find((client) => client.id === clientId) ?? live[0];
    if (preferred) return preferred;
    if (Date.now() > deadline) return null;
    await new Promise((resolve) => {
      bridgeWaiters.push(resolve);
      setTimeout(resolve, 1000);
    });
  }
}

function jsonError(status, code, message) {
  return new Response(JSON.stringify({ error: { code, message } }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function localApi(event) {
  const request = event.request;
  const client = await bridgeClient(event.clientId);
  if (!client) {
    return jsonError(503, "device_runtime_unavailable", "Open Creative AI Studio to start its on-device engine.");
  }
  const body = request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
  const channel = new MessageChannel();
  const reply = new Promise((resolve) => {
    channel.port1.onmessage = (message) => resolve(message.data);
    setTimeout(() => resolve(null), 300_000);
  });
  client.postMessage(
    { type: "cas-api", method: request.method, url: request.url, headers: [...request.headers.entries()], body },
    body ? [channel.port2, body] : [channel.port2],
  );
  const response = await reply;
  if (!response) return jsonError(504, "device_runtime_timeout", "The on-device engine did not answer.");
  const noBody = response.status === 204 || response.status === 304 || request.method === "HEAD";
  return new Response(noBody ? null : response.body, { status: response.status, headers: response.headers });
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (LOCAL && url.pathname.startsWith(API_PATH)) {
    event.respondWith(localApi(event));
    return;
  }
  if (request.method !== "GET") return;
  const target = prerenderedTarget(url);
  if (request.mode === "navigate") {
    event.respondWith(networkFirstPage(target ?? request));
  } else if (target) {
    event.respondWith(fetch(target));
  } else if (isStaticAsset(url)) {
    event.respondWith(cacheFirst(request));
  }
});
