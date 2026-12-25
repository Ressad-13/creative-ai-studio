import { isApiError, type ApiResult, type RequestOptions } from "@/services/api/client";
import { isTokenRejection } from "@/services/auth/session-manager";
import { waitAdvice, withRateLimitRetry, type WaitFn } from "@/services/api/rate-limit";
import type { Generation, GenerationCapabilities, GenerationKind, GenerationList, GenerationStatus, ImageGenerationCreate } from "@/types/generation";
import { parseCapabilities, parseGeneration, parseGenerationList } from "./parsers";
import { fieldOfLocation, type ImageFormField } from "./validation";

/**
 * Generation API client (/api/v1/generations): which kinds this server can
 * produce, requests, the user's history, cancellation. Every call goes
 * through the session's authorized requester. Nothing is cached, estimated or
 * invented: statuses and progress are those the API reports.
 *
 * Creating is never resent automatically (no Idempotency-Key: the backend's
 * CORS policy does not allow that header from the browser yet), so a failed
 * request is shown and the user decides.
 */
export interface GenerationRequester {
  authorizedRequest<T = undefined>(path: string, options?: RequestOptions<T>): Promise<ApiResult<T>>;
}

const root = "/api/v1/generations";

export const generationPaths = {
  collection: root,
  engines: `${root}/engines`,
  generation: (id: string) => `${root}/${encodeURIComponent(id)}`,
  cancel: (id: string) => `${root}/${encodeURIComponent(id)}/cancel`,
} as const;

export interface ListGenerationsOptions {
  kind?: GenerationKind;
  status?: GenerationStatus;
  projectId?: string;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}

export const GENERATIONS_PAGE_SIZE = 20;

export function listPath({ kind, status, projectId, cursor, limit = GENERATIONS_PAGE_SIZE }: ListGenerationsOptions = {}): string {
  const params = new URLSearchParams();
  if (projectId) params.set("project_id", projectId);
  if (kind) params.set("kind", kind);
  if (status) params.set("status", status);
  params.set("limit", String(Math.min(200, Math.max(1, Math.floor(limit)))));
  if (cursor) params.set("cursor", cursor);
  return `${root}?${params.toString()}`;
}

export function createGenerationService(requester: GenerationRequester, options: { wait?: WaitFn } = {}) {
  const read = <T>(path: string, parse: (body: unknown) => T, signal?: AbortSignal) =>
    withRateLimitRetry(async () => (await requester.authorizedRequest(path, { parse, signal })).data, { signal, wait: options.wait });

  return {
    capabilities(signal?: AbortSignal): Promise<GenerationCapabilities> {
      return read(generationPaths.engines, parseCapabilities, signal);
    },
    list(query: ListGenerationsOptions = {}): Promise<GenerationList> {
      return read(listPath(query), parseGenerationList, query.signal);
    },
    get(id: string, signal?: AbortSignal): Promise<Generation> {
      return read(generationPaths.generation(id), parseGeneration, signal);
    },
    async createImage(body: ImageGenerationCreate): Promise<Generation> {
      return (await requester.authorizedRequest(root, { method: "POST", body, parse: parseGeneration })).data;
    },
    async cancel(id: string): Promise<Generation> {
      return (await requester.authorizedRequest(generationPaths.cancel(id), { method: "POST", parse: parseGeneration })).data;
    },
  };
}

export type GenerationService = ReturnType<typeof createGenerationService>;

export type GenerationAction = "engines" | "list" | "create" | "cancel" | "refresh";

export interface GenerationErrorView {
  message: string;
  code?: string;
  fieldErrors: Partial<Record<ImageFormField, string>>;
  /** The server has no engine (any more) for the kind: re-check the capabilities. */
  engineUnavailable: boolean;
  sessionEnded: boolean;
}

/** User-facing message for a generation API failure (raw server errors are never shown). */
export function describeGenerationError(error: unknown, action: GenerationAction): GenerationErrorView {
  const view = (message: string, extra: Partial<GenerationErrorView> = {}): GenerationErrorView => ({
    message,
    fieldErrors: {},
    engineUnavailable: false,
    sessionEnded: false,
    ...extra,
  });
  if (!isApiError(error)) return view("Un problème est survenu dans l'app. Recharge la page et réessaie.");
  if (error.kind === "network") return view("Impossible de joindre le serveur. Vérifie ta connexion et réessaie.", { code: "network_error" });
  if (error.kind === "timeout") return view("Le serveur a mis trop de temps à répondre. Réessaie.", { code: "timeout" });
  if (error.kind === "invalid_response") return view("Le serveur a envoyé une réponse inattendue. Réessaie plus tard.");
  if (isTokenRejection(error)) return view("Ta session est terminée. Reconnecte-toi.", { code: "unauthorized", sessionEnded: true });
  const { code } = error;
  switch (code) {
    case "generation_engine_unavailable":
      return view("La génération d'images n'est pas disponible sur ce serveur. Rien n'a été créé.", { code, engineUnavailable: true });
    case "generation_quota_exceeded":
      return view("Tu as atteint ton quota de générations sur ce serveur pour les dernières 24 heures. Rien n'a été créé.", { code });
    case "generation_not_cancellable":
      return view("Cette génération est déjà terminée : elle ne peut plus être annulée.", { code });
    case "media_not_found":
      return view("Une image de référence n'est plus dans ta bibliothèque.", { code });
    case "media_not_ready":
      return view("Une image de référence est encore en traitement. Réessaie dans un instant.", { code });
    case "input_media_unsupported":
      return view("Un fichier de référence ne peut pas servir à la génération d'images.", { code });
    case "project_not_found":
      return view("Le projet n'existe plus.", { code });
    case "invalid_cursor":
      return view("La liste a changé. Recharge-la pour continuer.", { code });
  }
  if (error.status === 404) {
    return view(action === "cancel" || action === "refresh" ? "Cette génération n'existe plus." : "Introuvable.", { code: code ?? "not_found" });
  }
  if (error.status === 422) {
    const fieldErrors: Partial<Record<ImageFormField, string>> = {};
    for (const detail of error.details) {
      const field = fieldOfLocation(detail.location);
      if (field && !fieldErrors[field]) fieldErrors[field] = detail.message;
    }
    return view(
      Object.keys(fieldErrors).length > 0 ? "Le serveur a refusé certaines valeurs : vérifie les champs signalés." : "La demande n'a pas été acceptée. Vérifie les valeurs et réessaie.",
      { code: code ?? "validation_error", fieldErrors },
    );
  }
  if (error.status === 429) return view(`Trop de demandes. ${waitAdvice(error)}`, { code: code ?? "too_many_requests" });
  if (error.status === 503) return view("Le service est indisponible pour le moment. Réessaie plus tard.", { code });
  if (error.status !== undefined && error.status >= 500) return view("Le serveur a rencontré un problème. Réessaie dans un instant.", { code });
  return view("La demande n'a pas pu aboutir. Réessaie.", { code });
}
