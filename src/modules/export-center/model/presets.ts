/**
 * Export presets of the Export Center (pure, unit-tested): what an export
 * produces for each kind of source, the built-in presets, the user's own
 * presets (kept on this device) and the output file names.
 *
 * Every export is computed in the browser: images are re-rendered on a
 * canvas, videos recorded from the timeline with MediaRecorder, sounds
 * decoded and encoded as WAV. Nothing is sent to a server except, when asked,
 * the result saved to the media library.
 */

export type ExportKind = "image" | "video" | "audio";

export type ImageFormat = "image/jpeg" | "image/png" | "image/webp";

export interface ImageSettings {
  format: ImageFormat;
  /** Longest edge in pixels; 0 keeps the full size. */
  maxEdge: number;
  /** 0.5..1 (JPEG and WebP). */
  quality: number;
}

export interface VideoSettings {
  width: number;
  height: number;
  fps: 24 | 25 | 30 | 60;
  /** Bits per second of the picture. */
  videoBitsPerSecond: number;
}

export interface AudioSettings {
  sampleRate: 44_100 | 48_000;
  bitDepth: 16 | 24;
  channels: 1 | 2;
}

export type ExportPreset =
  | { id: string; kind: "image"; name: string; builtIn: boolean; settings: ImageSettings }
  | { id: string; kind: "video"; name: string; builtIn: boolean; settings: VideoSettings }
  | { id: string; kind: "audio"; name: string; builtIn: boolean; settings: AudioSettings };

export const IMAGE_FORMATS: readonly { value: ImageFormat; label: string; extension: string }[] = [
  { value: "image/jpeg", label: "JPEG", extension: "jpg" },
  { value: "image/png", label: "PNG", extension: "png" },
  { value: "image/webp", label: "WebP", extension: "webp" },
];

export const VIDEO_FPS = [24, 25, 30, 60] as const;
export const QUALITY_RANGE = { min: 0.5, max: 1 } as const;
export const MAX_IMAGE_EDGE = 16_384;
export const VIDEO_EDGE_RANGE = { min: 128, max: 3840 } as const;
export const VIDEO_BITRATE_RANGE = { min: 250_000, max: 50_000_000 } as const;

export const BUILT_IN_PRESETS: readonly ExportPreset[] = [
  { id: "image-full-jpeg", kind: "image", name: "JPEG taille d'origine", builtIn: true, settings: { format: "image/jpeg", maxEdge: 0, quality: 0.92 } },
  { id: "image-web", kind: "image", name: "Web, 2048 px JPEG", builtIn: true, settings: { format: "image/jpeg", maxEdge: 2048, quality: 0.85 } },
  { id: "image-social", kind: "image", name: "Social, 1080 px JPEG", builtIn: true, settings: { format: "image/jpeg", maxEdge: 1080, quality: 0.9 } },
  { id: "image-png", kind: "image", name: "PNG taille d'origine (sans perte)", builtIn: true, settings: { format: "image/png", maxEdge: 0, quality: 1 } },
  { id: "image-thumb", kind: "image", name: "Miniature, 512 px JPEG", builtIn: true, settings: { format: "image/jpeg", maxEdge: 512, quality: 0.8 } },
  { id: "video-1080p", kind: "video", name: "1080p paysage (1920 × 1080)", builtIn: true, settings: { width: 1920, height: 1080, fps: 30, videoBitsPerSecond: 8_000_000 } },
  { id: "video-720p", kind: "video", name: "720p paysage (1280 × 720)", builtIn: true, settings: { width: 1280, height: 720, fps: 30, videoBitsPerSecond: 5_000_000 } },
  { id: "video-vertical", kind: "video", name: "Vertical pour stories et reels (1080 × 1920)", builtIn: true, settings: { width: 1080, height: 1920, fps: 30, videoBitsPerSecond: 8_000_000 } },
  { id: "video-square", kind: "video", name: "Carré (1080 × 1080)", builtIn: true, settings: { width: 1080, height: 1080, fps: 30, videoBitsPerSecond: 6_000_000 } },
  { id: "video-480p", kind: "video", name: "480p, fichier léger (854 × 480)", builtIn: true, settings: { width: 854, height: 480, fps: 30, videoBitsPerSecond: 2_500_000 } },
  { id: "audio-wav-48", kind: "audio", name: "WAV 48 kHz, 16 bits stéréo", builtIn: true, settings: { sampleRate: 48_000, bitDepth: 16, channels: 2 } },
  { id: "audio-wav-44", kind: "audio", name: "WAV 44,1 kHz, 16 bits stéréo (CD)", builtIn: true, settings: { sampleRate: 44_100, bitDepth: 16, channels: 2 } },
  { id: "audio-wav-24", kind: "audio", name: "WAV 48 kHz, 24 bits stéréo (studio)", builtIn: true, settings: { sampleRate: 48_000, bitDepth: 24, channels: 2 } },
  { id: "audio-wav-mono", kind: "audio", name: "WAV 48 kHz, 16 bits mono (voix)", builtIn: true, settings: { sampleRate: 48_000, bitDepth: 16, channels: 1 } },
];

export function presetsOf(kind: ExportKind, custom: readonly ExportPreset[] = []): ExportPreset[] {
  return [...BUILT_IN_PRESETS, ...custom].filter((preset) => preset.kind === kind);
}

/** Problem with settings, or null when they can be exported. */
export function checkSettings(kind: ExportKind, settings: unknown): string | null {
  if (typeof settings !== "object" || settings === null) return "Il manque des réglages.";
  const s = settings as Record<string, unknown>;
  const int = (value: unknown, min: number, max: number) => typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
  if (kind === "image") {
    if (!IMAGE_FORMATS.some((format) => format.value === s.format)) return "Choisis JPEG, PNG ou WebP.";
    if (!(s.maxEdge === 0 || int(s.maxEdge, 16, MAX_IMAGE_EDGE))) return `Le plus grand côté doit faire de 16 à ${MAX_IMAGE_EDGE} px (ou la taille d'origine).`;
    if (typeof s.quality !== "number" || s.quality < QUALITY_RANGE.min || s.quality > QUALITY_RANGE.max) return "La qualité doit aller de 50 à 100 %.";
    return null;
  }
  if (kind === "video") {
    if (!int(s.width, VIDEO_EDGE_RANGE.min, VIDEO_EDGE_RANGE.max) || !int(s.height, VIDEO_EDGE_RANGE.min, VIDEO_EDGE_RANGE.max)) {
      return `La largeur et la hauteur doivent faire de ${VIDEO_EDGE_RANGE.min} à ${VIDEO_EDGE_RANGE.max} px.`;
    }
    if ((s.width as number) % 2 !== 0 || (s.height as number) % 2 !== 0) return "La largeur et la hauteur doivent être des nombres pairs (les encodeurs vidéo l'exigent).";
    if (!(VIDEO_FPS as readonly unknown[]).includes(s.fps)) return "Les images par seconde doivent être 24, 25, 30 ou 60.";
    if (!int(s.videoBitsPerSecond, VIDEO_BITRATE_RANGE.min, VIDEO_BITRATE_RANGE.max)) return "Le débit doit aller de 0,25 à 50 Mbit/s.";
    return null;
  }
  if (s.sampleRate !== 44_100 && s.sampleRate !== 48_000) return "La fréquence doit être 44,1 ou 48 kHz.";
  if (s.bitDepth !== 16 && s.bitDepth !== 24) return "La profondeur doit être 16 ou 24.";
  if (s.channels !== 1 && s.channels !== 2) return "Choisis mono ou stéréo.";
  return null;
}

// --- The user's presets (kept on this device) -------------------------------

export const CUSTOM_PRESETS_KEY = "cas.export-presets.v1";
export const MAX_CUSTOM_PRESETS = 30;

/** The user's presets from their stored JSON; invalid entries are dropped. */
export function parseCustomPresets(json: string | null): ExportPreset[] {
  if (!json) return [];
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  const presets: ExportPreset[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) continue;
    const { id, kind, name, settings } = entry as Record<string, unknown>;
    if (typeof id !== "string" || !id.startsWith("custom-") || typeof name !== "string" || name.trim() === "" || name.length > 60) continue;
    if (kind !== "image" && kind !== "video" && kind !== "audio") continue;
    if (checkSettings(kind, settings) !== null) continue;
    presets.push({ id, kind, name: name.trim(), builtIn: false, settings } as ExportPreset);
    if (presets.length >= MAX_CUSTOM_PRESETS) break;
  }
  return presets;
}

export function serializeCustomPresets(presets: readonly ExportPreset[]): string {
  return JSON.stringify(presets.filter((preset) => !preset.builtIn).map(({ id, kind, name, settings }) => ({ id, kind, name, settings })));
}

// --- Output ------------------------------------------------------------------

/** "Lisbon at night" -> "lisbon-at-night" (ASCII, safe on every system). */
export function slug(name: string, fallback = "export"): string {
  return (
    name
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || fallback
  );
}

/** Output file name: the source name without its extension, the preset, the extension. */
export function outputFilename(sourceName: string, presetName: string, extension: string): string {
  const base = slug(sourceName.replace(/\.[a-z0-9]{1,5}$/i, ""));
  return `${base}-${slug(presetName, "preset").slice(0, 40)}.${extension}`;
}

export function imageExtension(format: ImageFormat): string {
  return IMAGE_FORMATS.find((entry) => entry.value === format)?.extension ?? "jpg";
}

/** Output size of an image of width×height for a longest edge (0 = unchanged); never enlarged. */
export function fitImage(width: number, height: number, maxEdge: number): { width: number; height: number } {
  if (maxEdge <= 0 || Math.max(width, height) <= maxEdge) return { width, height };
  const scale = maxEdge / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function describeSettings(preset: ExportPreset): string {
  if (preset.kind === "image") {
    const format = IMAGE_FORMATS.find((entry) => entry.value === preset.settings.format)?.label ?? "Image";
    const size = preset.settings.maxEdge ? `plus grand côté ${preset.settings.maxEdge} px` : "taille d'origine";
    return preset.settings.format === "image/png" ? `${format}, ${size}` : `${format} ${Math.round(preset.settings.quality * 100)} %, ${size}`;
  }
  if (preset.kind === "video") {
    const { width, height, fps, videoBitsPerSecond } = preset.settings;
    return `${width} × ${height}, ${fps} fps, ${(videoBitsPerSecond / 1_000_000).toFixed(1)} Mbit/s`;
  }
  const { sampleRate, bitDepth, channels } = preset.settings;
  return `WAV ${(sampleRate / 1000).toFixed(1).replace(/\.0$/, "")} kHz, ${bitDepth} bits, ${channels === 1 ? "mono" : "stéréo"}`;
}
