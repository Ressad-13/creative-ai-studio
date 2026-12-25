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
    name: "Détourage (MODNet)",
    purpose: "Détoure la personne ou le sujet d'une photo et rend le fond transparent.",
    task: "background-removal",
    repo: "Xenova/modnet",
    dtype: "q8",
    downloadBytes: 6_633_000,
    license: { name: "Apache-2.0", url: "https://huggingface.co/Xenova/modnet" },
    origin: "MODNet par Ke et al. (ZHKKKe/MODNet), converti en ONNX par Xenova",
  },
  {
    id: "subtitles",
    name: "Sous-titres automatiques (Whisper tiny)",
    purpose: "Transforme la voix d'une vidéo ou d'un son en sous-titres minutés (SRT ou WebVTT), dans une centaine de langues.",
    task: "automatic-speech-recognition",
    repo: "Xenova/whisper-tiny",
    dtype: "q8",
    downloadBytes: 44_500_000,
    license: { name: "Apache-2.0 (Whisper: MIT)", url: "https://huggingface.co/Xenova/whisper-tiny" },
    origin: "Whisper par OpenAI (MIT), converti en ONNX par Xenova",
  },
  {
    id: "upscale",
    name: "Agrandissement ×2 (Swin2SR)",
    purpose: "Double la largeur et la hauteur d'une image et restaure les détails.",
    task: "image-to-image",
    repo: "Xenova/swin2SR-classical-sr-x2-64",
    dtype: "q8",
    downloadBytes: 21_473_000,
    license: { name: "Apache-2.0", url: "https://huggingface.co/Xenova/swin2SR-classical-sr-x2-64" },
    origin: "Swin2SR par Conde et al. (mv-lab/swin2sr), converti en ONNX par Xenova",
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
  { code: "", label: "Détecter automatiquement" },
  { code: "french", label: "Français" },
  { code: "english", label: "Anglais" },
  { code: "spanish", label: "Espagnol" },
  { code: "german", label: "Allemand" },
  { code: "italian", label: "Italien" },
  { code: "portuguese", label: "Portugais" },
  { code: "arabic", label: "Arabe" },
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
    return { ok: false, message: "Ce navigateur ne peut pas faire tourner les modèles (il lui manque WebAssembly SIMD et WebGPU). Mets-le à jour, ou utilise un Chrome, Edge, Firefox ou Safari récent." };
  }
  const notes: string[] = [];
  notes.push(device.webgpu ? "WebGPU est disponible : les modèles tournent sur la puce graphique." : "Les modèles tournent sur le processeur (WebAssembly) ; c'est plus lent qu'avec WebGPU mais ça marche.");
  if (device.memoryGb !== null && device.memoryGb < 4) notes.push("Cet appareil indique peu de mémoire : préfère de petites images et des sons courts.");
  if (device.storageFree !== null && device.storageFree < 200 * 1024 * 1024) notes.push("Il reste peu de stockage pour ce site : les modèles risquent de ne pas tenir.");
  return { ok: true, message: notes.join(" ") };
}
