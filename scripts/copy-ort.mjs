/**
 * Copies the ONNX Runtime Web engine files (MIT, from node_modules) into
 * public/ort/, so on-device AI models run from the app's own origin instead
 * of a third-party CDN, in a folder named after the engine's version.
 * Run before dev, build and the Pages build.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const candidates = [
  path.join(root, "node_modules/@huggingface/transformers/node_modules/onnxruntime-web/dist"),
  path.join(root, "node_modules/onnxruntime-web/dist"),
];
const source = candidates.find((dir) => fs.existsSync(dir));
if (!source) {
  console.error("copy-ort: onnxruntime-web is not installed (run npm ci).");
  process.exit(1);
}
// Versioned folder: the service worker keeps these files for offline use under the same URL.
const version = JSON.parse(fs.readFileSync(path.join(source, "../package.json"), "utf8")).version;
const target = path.join(root, "public/ort", version);
fs.mkdirSync(target, { recursive: true });
let copied = 0;
for (const file of fs.readdirSync(source)) {
  if (!/^ort-wasm-simd-threaded(\.[a-z]+)?\.(mjs|wasm)$/.test(file)) continue;
  const from = path.join(source, file);
  const to = path.join(target, file);
  if (fs.existsSync(to) && fs.statSync(to).size === fs.statSync(from).size) continue;
  fs.copyFileSync(from, to);
  copied += 1;
}
console.log(`copy-ort: ${copied} file(s) copied to public/ort/${version}/`);
