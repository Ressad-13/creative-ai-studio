import type { ResumeCheck } from "@/services/media/resume";
import { formatBytes } from "./format";

/** User-facing reason why a picked file cannot continue a pending upload. */
export function resumeMismatchMessage(check: Exclude<ResumeCheck, { ok: true }>): string {
  switch (check.reason) {
    case "name":
      return `Ce n'est pas le même fichier : tu as choisi « ${check.actual} », l'envoi inachevé est « ${check.expected} ». Rien n'a été envoyé. Choisis « ${check.expected} » pour reprendre.`;
    case "size":
      return `Ce n'est pas le même fichier : il fait ${formatBytes(check.actual)} (${check.actual} octets), l'envoi inachevé fait ${formatBytes(check.expected)} (${check.expected} octets). Rien n'a été envoyé.`;
    case "checksum":
      return "Ce fichier a le même nom et la même taille mais un contenu différent (sa somme SHA-256 ne correspond pas). Rien n'a été envoyé : choisis le fichier d'origine.";
  }
}
