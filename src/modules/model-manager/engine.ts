"use client";

import { decodeAudio } from "@/modules/audio-studio/audio-engine";
import { cachePrefix, fitWithin, MODEL_CATALOG, UPSCALE_MAX_INPUT_EDGE, type DeviceCapabilities, type ModelEntry } from "./model/catalog";
import { cuesFromChunks, type Cue, type SpeechChunk } from "./model/subtitles";

/**
 * On-device AI engine: transformers.js (Apache-2.0) on ONNX Runtime Web (MIT).
 * Models are downloaded once from Hugging Face into the browser's cache
 * ("transformers-cache") and then run offline, on WebGPU when the browser has
 * it, otherwise on WebAssembly. The ONNX Runtime files are served by the app
 * itself (public/ort, copied by scripts/copy-ort.mjs), never by a CDN.
 */

const CACHE_NAME = "transformers-cache";
type Transformers = typeof import("@huggingface/transformers");
type AnyPipeline = ((...args: unknown[]) => Promise<unknown>) & { dispose?: () => Promise<void> };

let library: Promise<Transformers> | null = null;
let device: Promise<"webgpu" | "wasm"> | null = null;
const loaded = new Map<ModelEntry["id"], Promise<AnyPipeline>>();

function basePath(): string {
  return process.env.NEXT_PUBLIC_BASE_PATH ?? "";
}

async function transformers(): Promise<Transformers> {
  library ??= import("@huggingface/transformers").then((module) => {
    module.env.allowLocalModels = false;
    module.env.useBrowserCache = true;
    const onnx = module.env.backends.onnx as { wasm?: { wasmPaths?: unknown; numThreads?: number }; versions?: { web?: string } };
    if (onnx.wasm) {
      // public/ort/<version>/ (scripts/copy-ort.mjs).
      onnx.wasm.wasmPaths = `${window.location.origin}${basePath()}/ort/${onnx.versions?.web ?? ""}/`;
      // Threads need cross-origin isolation, which the app does not have.
      if (!window.crossOriginIsolated) onnx.wasm.numThreads = 1;
    }
    return module;
  });
  return library;
}

async function hasWebGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter: () => Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) != null;
  } catch {
    return false;
  }
}

function pickDevice(): Promise<"webgpu" | "wasm"> {
  device ??= hasWebGpu().then((ok) => (ok ? "webgpu" : "wasm"));
  return device;
}

export async function deviceCapabilities(): Promise<DeviceCapabilities> {
  // A tiny module using a SIMD instruction (i8x16.splat), from the WebAssembly feature tests.
  const simd = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);
  let wasmSimd = false;
  try {
    wasmSimd = typeof WebAssembly === "object" && WebAssembly.validate(simd);
  } catch {
    wasmSimd = false;
  }
  let storageFree: number | null = null;
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (estimate?.quota !== undefined) storageFree = estimate.quota - (estimate.usage ?? 0);
  } catch {
    storageFree = null;
  }
  return {
    webgpu: await hasWebGpu(),
    wasmSimd,
    cores: navigator.hardwareConcurrency || null,
    memoryGb: (navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? null,
    storageFree,
  };
}

// --- Installed models (Cache Storage) -----------------------------------------

export interface InstalledInfo {
  installed: boolean;
  bytes: number;
  files: number;
}

async function cachedEntries(model: ModelEntry): Promise<{ cache: Cache; requests: Request[] } | null> {
  if (typeof caches === "undefined") return null;
  const cache = await caches.open(CACHE_NAME);
  const prefix = cachePrefix(model);
  const requests = (await cache.keys()).filter((request) => request.url.startsWith(prefix));
  return { cache, requests };
}

/** What is stored for a model; installed once its weights (.onnx) are cached. */
export async function installedInfo(model: ModelEntry): Promise<InstalledInfo> {
  const entries = await cachedEntries(model);
  if (!entries) return { installed: false, bytes: 0, files: 0 };
  let bytes = 0;
  let weights = false;
  for (const request of entries.requests) {
    const response = await entries.cache.match(request);
    const length = Number(response?.headers.get("content-length") ?? 0);
    bytes += length > 0 ? length : ((await response?.clone().blob())?.size ?? 0);
    if (request.url.endsWith(".onnx")) weights = true;
  }
  return { installed: weights, bytes, files: entries.requests.length };
}

export async function removeModel(model: ModelEntry): Promise<void> {
  const pipeline = await loaded.get(model.id)?.catch(() => null);
  loaded.delete(model.id);
  await pipeline?.dispose?.().catch(() => undefined);
  const entries = await cachedEntries(model);
  if (!entries) return;
  await Promise.all(entries.requests.map((request) => entries.cache.delete(request)));
}

export interface LoadProgress {
  /** 0..1 of the download, or null while unknown. */
  fraction: number | null;
  loadedBytes: number;
  totalBytes: number;
}

/** Downloads (first time) and loads a model; later calls reuse it. */
export function loadModel(model: ModelEntry, onProgress?: (progress: LoadProgress) => void): Promise<AnyPipeline> {
  const existing = loaded.get(model.id);
  if (existing) return existing;
  const promise = (async () => {
    const { pipeline } = await transformers();
    const chosen = await pickDevice();
    const progress_callback = (info: { status: string; loaded?: number; total?: number }) => {
      if (info.status === "progress_total" && onProgress) {
        const total = info.total ?? 0;
        onProgress({ fraction: total > 0 ? Math.min(1, (info.loaded ?? 0) / total) : null, loadedBytes: info.loaded ?? 0, totalBytes: total });
      }
    };
    const create = (deviceName: "webgpu" | "wasm") =>
      (pipeline as unknown as (task: string, model: string, options: object) => Promise<AnyPipeline>)(model.task, model.repo, {
        dtype: model.dtype,
        device: deviceName,
        progress_callback,
      });
    try {
      return await create(chosen);
    } catch (error) {
      // Some WebGPU drivers cannot run every model: fall back to WebAssembly.
      if (chosen === "webgpu") return create("wasm");
      throw error;
    }
  })();
  loaded.set(model.id, promise);
  promise.catch(() => loaded.delete(model.id));
  return promise;
}

export class ModelNotInstalledError extends Error {
  constructor(model: ModelEntry) {
    super(`Télécharge d'abord « ${model.name} », dans Outils sur l'appareil.`);
    this.name = "ModelNotInstalledError";
  }
}

async function ready(id: ModelEntry["id"]): Promise<AnyPipeline> {
  const model = MODEL_CATALOG.find((entry) => entry.id === id)!;
  if (!loaded.has(id) && !(await installedInfo(model)).installed) throw new ModelNotInstalledError(model);
  return loadModel(model);
}

// --- Images ---------------------------------------------------------------------

type RawImageLike = { width: number; height: number; channels: number; data: Uint8ClampedArray | Uint8Array; toCanvas: () => HTMLCanvasElement | OffscreenCanvas };

async function rawImageFrom(blob: Blob, maxEdge?: number): Promise<{ image: RawImageLike; width: number; height: number; scaled: boolean }> {
  const { RawImage } = await transformers();
  const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" }).catch(() => {
    throw new Error("Ce navigateur ne sait pas lire ce format d'image.");
  });
  const size = maxEdge ? fitWithin(bitmap.width, bitmap.height, maxEdge) : { width: bitmap.width, height: bitmap.height, scaled: false };
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d")!;
  context.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close();
  const pixels = context.getImageData(0, 0, size.width, size.height);
  const image = new RawImage(pixels.data, size.width, size.height, 4) as unknown as RawImageLike;
  return { image, ...size };
}

function canvasOf(image: RawImageLike, width = image.width, height = image.height): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d")!;
  const rgba = new ImageData(width, height);
  const { data, channels } = image;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * image.width + x) * channels;
      const to = (y * width + x) * 4;
      rgba.data[to] = data[from];
      rgba.data[to + 1] = data[from + (channels > 1 ? 1 : 0)];
      rgba.data[to + 2] = data[from + (channels > 2 ? 2 : 0)];
      rgba.data[to + 3] = channels === 4 ? data[from + 3] : 255;
    }
  }
  context.putImageData(rgba, 0, 0);
  return canvas;
}

function pngOf(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("L'image n'a pas pu être encodée."))), "image/png"));
}

export interface ImageResult {
  blob: Blob;
  width: number;
  height: number;
  /** True when the input was reduced before processing. */
  reduced: boolean;
}

/** Transparent PNG of the photo's subject. */
export async function removeBackground(blob: Blob): Promise<ImageResult> {
  const run = await ready("background");
  const { image } = await rawImageFrom(blob, 4096);
  const output = (await run(image)) as RawImageLike;
  return { blob: await pngOf(canvasOf(output)), width: output.width, height: output.height, reduced: false };
}

/** The image at twice its size (inputs larger than UPSCALE_MAX_INPUT_EDGE are reduced first). */
export async function upscale(blob: Blob): Promise<ImageResult> {
  const run = await ready("upscale");
  const { image, width, height, scaled } = await rawImageFrom(blob, UPSCALE_MAX_INPUT_EDGE);
  const output = (await run(image)) as RawImageLike;
  // The model pads its input: keep exactly twice the original size.
  const outWidth = Math.min(output.width, width * 2);
  const outHeight = Math.min(output.height, height * 2);
  return { blob: await pngOf(canvasOf(output, outWidth, outHeight)), width: outWidth, height: outHeight, reduced: scaled };
}

// --- Speech ----------------------------------------------------------------------

const SPEECH_RATE = 16_000;

/** Mono 16 kHz samples of a sound or video file (what Whisper expects). */
async function speechSamples(blob: Blob): Promise<{ samples: Float32Array; durationMs: number }> {
  let decoded: AudioBuffer;
  try {
    decoded = await decodeAudio(await blob.arrayBuffer());
  } catch {
    throw new Error("Ce navigateur ne sait pas lire le son de ce fichier.");
  }
  const frames = Math.max(1, Math.ceil(decoded.duration * SPEECH_RATE));
  const offline = new OfflineAudioContext(1, frames, SPEECH_RATE);
  const source = offline.createBufferSource();
  source.buffer = decoded;
  source.connect(offline.destination);
  source.start(0);
  const rendered = await offline.startRendering();
  return { samples: rendered.getChannelData(0), durationMs: Math.round(decoded.duration * 1000) };
}

export const MAX_TRANSCRIBE_MS = 30 * 60_000;

/** Timed subtitles of the speech in a file. */
export async function transcribe(blob: Blob, language: string, onPhase?: (phase: string) => void): Promise<Cue[]> {
  onPhase?.("Lecture du son");
  const { samples, durationMs } = await speechSamples(blob);
  if (durationMs > MAX_TRANSCRIBE_MS) throw new Error("Ce fichier dure plus de 30 minutes : coupe-le d'abord dans le studio audio ou vidéo.");
  onPhase?.("Chargement du modèle");
  const run = await ready("subtitles");
  onPhase?.("Reconnaissance de la voix (cela peut prendre à peu près la durée de l'enregistrement)");
  const output = (await run(samples, {
    return_timestamps: true,
    chunk_length_s: 30,
    stride_length_s: 5,
    ...(language ? { language, task: "transcribe" } : {}),
  })) as { text: string; chunks?: SpeechChunk[] };
  const chunks = output.chunks ?? (output.text.trim() ? [{ text: output.text, timestamp: [0, durationMs / 1000] as [number, number] }] : []);
  return cuesFromChunks(chunks, durationMs);
}
