import { isApiError } from "@/services/api/client";
import { REQUEST_TOO_LARGE, waitAdvice } from "@/services/api/rate-limit";
import type { JobError } from "@/types/media";

/**
 * User-facing description of a media or job failure. `retryable` says whether
 * trying again (the same file, without changing anything) can succeed.
 * Server error messages of 5xx answers are never shown.
 */
export interface MediaErrorInfo {
  code: string;
  message: string;
  retryable: boolean;
}

const MESSAGES: Record<string, { message: string; retryable: boolean }> = {
  unsupported_media_type: {
    message: "Ce type de fichier n'est pas pris en charge. Utilise JPEG, PNG, WebP, HEIC, TIFF, MP4, MOV, WebM, MP3, AAC, WAV, FLAC ou OGG.",
    retryable: false,
  },
  file_too_large: { message: "Ce fichier dépasse la taille maximale d'envoi.", retryable: false },
  offset_mismatch: { message: "L'envoi s'est désynchronisé du serveur. Réessaie pour le reprendre.", retryable: true },
  checksum_mismatch: {
    message: "Le fichier envoyé ne correspond pas à sa somme de contrôle (il a changé ou a été abîmé pendant l'envoi). Renvoie-le.",
    retryable: false,
  },
  content_type_mismatch: {
    message: "Le contenu du fichier ne correspond pas à son type (par exemple un fichier renommé). Il a été refusé.",
    retryable: false,
  },
  upload_incomplete: { message: "Le serveur n'a pas reçu tout le fichier. Réessaie pour reprendre l'envoi.", retryable: true },
  chunk_too_large: { message: "Une partie de l'envoi dépassait ce que le serveur accepte. Réessaie pour le reprendre.", retryable: true },
  upload_closed: { message: "Cet envoi n'est plus ouvert sur le serveur.", retryable: false },
  invalid_signature: { message: "Le lien d'envoi a expiré. Réessaie pour en obtenir un nouveau et reprendre.", retryable: true },
  invalid_content_range: { message: "Le serveur a refusé une partie de l'envoi.", retryable: false },
  range_not_satisfiable: { message: "La partie demandée du fichier n'est pas disponible.", retryable: false },
  media_not_ready: { message: "Ce fichier n'est pas encore disponible : il est encore en cours d'envoi ou de vérification.", retryable: true },
  thumbnail_not_ready: { message: "Aucune miniature n'est encore disponible pour ce fichier.", retryable: true },
  invalid_cursor: { message: "La position dans la liste n'est plus valable. Recharge la bibliothèque.", retryable: false },
  cursor_sort_mismatch: { message: "L'ordre de tri a changé. Recharge la bibliothèque.", retryable: false },
  invalid_if_match: { message: "Ce fichier a changé entre-temps. Recharge la bibliothèque et réessaie.", retryable: false },
  version_conflict: { message: "Ce fichier a changé entre-temps. Recharge la bibliothèque et réessaie.", retryable: false },
  job_not_cancellable: { message: "Ce traitement est déjà terminé.", retryable: false },
  project_not_found: { message: "Le projet choisi n'existe pas.", retryable: false },
  not_found: { message: "Ce fichier n'existe plus.", retryable: false },
  [REQUEST_TOO_LARGE]: {
    message: "La demande était trop grosse pour le serveur. Rien n'a été modifié.",
    retryable: false,
  },
  // Job error codes (backend/app/services/previews.py, jobs.py).
  file_missing: { message: "Le fichier stocké est introuvable : aucune miniature n'a pu être créée.", retryable: false },
  media_not_found: { message: "Le fichier n'existe plus.", retryable: false },
  invalid_payload: { message: "Le traitement demandé était invalide.", retryable: false },
};

export function describeMediaError(error: unknown): MediaErrorInfo {
  if (!isApiError(error)) {
    return { code: "unexpected", message: "Un problème est survenu. Réessaie.", retryable: true };
  }
  if (error.kind === "network") {
    return { code: "network", message: "Impossible de joindre le serveur. Vérifie ta connexion et réessaie.", retryable: true };
  }
  if (error.kind === "timeout") {
    return { code: "timeout", message: "Le serveur a mis trop de temps à répondre. Réessaie.", retryable: true };
  }
  if (error.kind === "invalid_response") {
    return { code: "invalid_response", message: "Le serveur a envoyé une réponse inattendue. Réessaie plus tard.", retryable: true };
  }
  if (error.status === 401) {
    return { code: "unauthorized", message: "Ta session est terminée. Reconnecte-toi.", retryable: false };
  }
  if (error.status === 429) {
    return { code: error.code ?? "too_many_requests", message: `Trop de demandes. ${waitAdvice(error)}`, retryable: true };
  }
  if (error.status === 413 && error.code !== "file_too_large" && error.code !== "chunk_too_large") {
    return { code: REQUEST_TOO_LARGE, ...MESSAGES[REQUEST_TOO_LARGE] };
  }
  const known = error.code ? MESSAGES[error.code] : undefined;
  if (known) return { code: error.code!, ...known };
  if (error.status !== undefined && error.status >= 500) {
    return { code: "server_error", message: "Le serveur a rencontré un problème. Réessaie dans un instant.", retryable: true };
  }
  return { code: error.code ?? "http_error", message: "La demande a été refusée par le serveur.", retryable: false };
}

export function describeJobError(error: JobError | null): MediaErrorInfo {
  const known = error ? MESSAGES[error.code] : undefined;
  if (error && known) return { code: error.code, ...known };
  return { code: error?.code ?? "job_failed", message: "Le fichier n'a pas pu être traité (aucune miniature n'a été créée).", retryable: false };
}

/** Errors worth retrying automatically after a delay: no answer, 429 and 5xx. */
export function isTransientError(error: unknown): boolean {
  if (!isApiError(error)) return false;
  if (error.kind === "network" || error.kind === "timeout") return true;
  return error.kind === "http" && error.status !== undefined && (error.status === 429 || error.status >= 500);
}

export function errorCode(error: unknown): string | undefined {
  return isApiError(error) ? error.code : undefined;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException ? error.name === "AbortError" : (error as { name?: string })?.name === "AbortError";
}
