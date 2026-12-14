#!/usr/bin/env node
// Serves out/ under /creative-ai-studio/ (like GitHub Pages) for e2e-pages tests.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const port = Number(process.argv[2] || 4400);
const base = (process.env.PAGES_BASE_PATH ?? "/creative-ai-studio").replace(/\/$/, "");
const root = path.resolve("out");
const types = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".wasm": "application/wasm", ".png": "image/png", ".svg": "image/svg+xml",
  ".txt": "text/plain", ".zip": "application/zip", ".whl": "application/zip", ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json", ".ico": "image/x-icon",
};
http
  .createServer((req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (!url.pathname.startsWith(`${base}/`)) {
      res.writeHead(404).end();
      return;
    }
    let file = path.join(root, decodeURIComponent(url.pathname.slice(base.length)));
    if (!file.startsWith(root)) return void res.writeHead(403).end();
    if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!fs.existsSync(file)) {
      // GitHub Pages answers unknown paths with 404.html.
      res.writeHead(404, { "content-type": types[".html"] });
      return void fs.createReadStream(path.join(root, "404.html")).pipe(res);
    }
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream" });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, "127.0.0.1");
