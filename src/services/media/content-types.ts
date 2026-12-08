import { ALLOWED_MEDIA_TYPES } from "@/types/media";

/**
 * Content type to declare for a file. Browsers leave File.type empty for
 * several allowlisted formats (HEIC on most desktops, FLAC, sometimes WAV),
 * so the extension is used as a fallback. The server checks the actual bytes
 * on /complete (content_type_mismatch), so this is only a declaration.
 */
const EXTENSION_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  tif: "image/tiff",
  tiff: "image/tiff",
  // Camera RAW: most browsers leave File.type empty (or generic) for these.
  dng: "image/x-adobe-dng",
  cr2: "image/x-canon-cr2",
  cr3: "image/x-canon-cr3",
  nef: "image/x-nikon-nef",
  arw: "image/x-sony-arw",
  raf: "image/x-fuji-raf",
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  aac: "audio/aac",
  wav: "audio/wav",
  flac: "audio/flac",
  ogg: "audio/ogg",
  oga: "audio/ogg",
};

const allowed = new Set<string>(ALLOWED_MEDIA_TYPES);

export function extensionOf(filename: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(filename);
  return match ? match[1].toLowerCase() : "";
}

/** Declared type: File.type when allowlisted, otherwise the extension's, otherwise File.type as is. */
export function contentTypeFor(file: { name: string; type: string }): string {
  const declared = file.type.split(";")[0].trim().toLowerCase();
  if (allowed.has(declared)) return declared;
  const fromExtension = EXTENSION_TYPES[extensionOf(file.name)];
  if (fromExtension) return fromExtension;
  return declared || "application/octet-stream";
}

export function isAllowedType(contentType: string): boolean {
  return allowed.has(contentType);
}

/** Value of the file input's accept attribute: the allowlisted types and their extensions. */
export const ACCEPT_ATTRIBUTE = [
  ...ALLOWED_MEDIA_TYPES,
  ...Object.keys(EXTENSION_TYPES).map((extension) => `.${extension}`),
].join(",");

export type MediaKind = "image" | "video" | "audio" | "other";

export function mediaKind(contentType: string): MediaKind {
  if (contentType.startsWith("image/")) return "image";
  if (contentType.startsWith("video/")) return "video";
  if (contentType.startsWith("audio/")) return "audio";
  return "other";
}
