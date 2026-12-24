/**
 * The open models the app can download and run on this device (pure).
 *
 * Every model is free, open source and runs in the browser (ONNX Runtime Web,
 * WebGPU or WebAssembly): nothing is sent to a server, nothing is paid.
 * Licences were checked on each model's Hugging Face page; models whose
 * licence forbids commercial use (e.g. RMBG-1.4) are left out on purpose.
 */

export type ModelTask = "background-removal" | "automatic-speech-recognition" | "image-to-image";

export interface ModelEntry {
  id: "background" | "subtitles" | "upscale";
  name: string;
  /** What it does, for the user. */
  purpose: string;
  task: ModelTask;
  /** Hugging Face repository the files come from. */
  repo: string;
  /** Weights precision: 8-bit quantized, the smallest that keeps good results. */
  dtype: "q8";
  /** Approximate download, in bytes (the quantized weights and their config files). */
  downloadBytes: number;
  license: { name: string; url: string };
  /** Model it is converted from, and its authors. */
  origin: string;
}

export const HF_HOST = "https://huggingface.co";

export const MODEL_CATALOG: readonly ModelEntry[] = [
  {
    id: "background",
    name: "Background removal (MODNet)",
    purpose: "Cuts out the person or subject of a photo and makes the background transparent.",
    task: "background-removal",
    repo: "Xenova/modnet",
    dtype: "q8",
    downloadBytes: 6_633_000,
    license: { name: "Apache-2.0", url: "https://huggingface.co/Xenova/modnet" },
    origin: "MODNet by Ke et al. (ZHKKKe/MODNet), converted to ONNX by Xenova",
  },
  {
    id: "subtitles",
    name: "Automatic subtitles (Whisper tiny)",
    purpose: "Turns the speech of a video or sound into timed subtitles (SRT or WebVTT), in about 100 languages.",
    task: "automatic-speech-recognition",
    repo: "Xenova/whisper-tiny",
    dtype: "q8",
    downloadBytes: 44_500_000,
    license: { name: "Apache-2.0 (Whisper: MIT)", url: "https://huggingface.co/Xenova/whisper-tiny" },
    origin: "Whisper by OpenAI (MIT), converted to ONNX by Xenova",
  },
  {
    id: "upscale",
    name: "Upscaling ×2 (Swin2SR)",
    purpose: "Doubles the width and height of an image and restores detail.",
    task: "image-to-image",
    repo: "Xenova/swin2SR-classical-sr-x2-64",
    dtype: "q8",
    downloadBytes: 21_473_000,
    license: { name: "Apache-2.0", url: "https://huggingface.co/Xenova/swin2SR-classical-sr-x2-64" },
    origin: "Swin2SR by Conde et al. (mv-lab/swin2sr), converted to ONNX by Xenova",
  },
];

export function modelById(id: ModelEntry["id"]): ModelEntry {
  return MODEL_CATALOG.find((model) => model.id === id)!;
}

/** Prefix of every cached file of a model (transformers.js caches files under their download URL). */
export function cachePrefix(model: Pick<ModelEntry, "repo">): string {
  return `${HF_HOST}/${model.repo}/`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

/** Longest edge the upscaler accepts (larger images are reduced first, to stay within a phone's memory). */
export const UPSCALE_MAX_INPUT_EDGE = 768;

export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number; scaled: boolean } {
  if (Math.max(width, height) <= maxEdge) return { width, height, scaled: false };
  const scale = maxEdge / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scaled: true };
}

/** Languages offered for subtitles (Whisper also detects the language when none is chosen). */
export const SUBTITLE_LANGUAGES: readonly { code: string; label: string }[] = [
  { code: "", label: "Detect automatically" },
  { code: "french", label: "French" },
  { code: "english", label: "English" },
  { code: "spanish", label: "Spanish" },
  { code: "german", label: "German" },
  { code: "italian", label: "Italian" },
  { code: "portuguese", label: "Portuguese" },
  { code: "arabic", label: "Arabic" },
];

export interface DeviceCapabilities {
  webgpu: boolean;
  /** WebAssembly with SIMD (needed by the engine when WebGPU is missing). */
  wasmSimd: boolean;
  cores: number | null;
  /** Approximate memory in GB (Chrome only). */
  memoryGb: number | null;
  /** Free storage for this site, in bytes, when the browser says. */
  storageFree: number | null;
}

/** Plain verdict on whether the models can run here. */
export function capabilityVerdict(device: DeviceCapabilities): { ok: boolean; message: string } {
  if (!device.wasmSimd && !device.webgpu) {
    return { ok: false, message: "This browser cannot run the models (it lacks WebAssembly SIMD and WebGPU). Update it, or use a recent Chrome, Edge, Firefox or Safari." };
  }
  const notes: string[] = [];
  notes.push(device.webgpu ? "WebGPU is available: models run on the graphics chip." : "Models run on the processor (WebAssembly); they are slower than with WebGPU but work.");
  if (device.memoryGb !== null && device.memoryGb < 4) notes.push("This device reports little memory: prefer small images and short sounds.");
  if (device.storageFree !== null && device.storageFree < 200 * 1024 * 1024) notes.push("Little storage is left for this site: the models may not fit.");
  return { ok: true, message: notes.join(" ") };
}
