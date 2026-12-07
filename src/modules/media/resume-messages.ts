import type { ResumeCheck } from "@/services/media/resume";
import { formatBytes } from "./format";

/** User-facing reason why a picked file cannot continue a pending upload. */
export function resumeMismatchMessage(check: Exclude<ResumeCheck, { ok: true }>): string {
  switch (check.reason) {
    case "name":
      return `This is not the same file: you picked "${check.actual}", the unfinished upload is "${check.expected}". Nothing was uploaded. Pick "${check.expected}" to resume.`;
    case "size":
      return `This is not the same file: it is ${formatBytes(check.actual)} (${check.actual} bytes), the unfinished upload is ${formatBytes(check.expected)} (${check.expected} bytes). Nothing was uploaded.`;
    case "checksum":
      return "This file has the same name and size but a different content (its SHA-256 checksum does not match). Nothing was uploaded: pick the original file.";
  }
}
