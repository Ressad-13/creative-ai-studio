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
  if (!isApiError(error)) return view("Something went wrong in the app. Reload the page and try again.");
  if (error.kind === "network") return view("We could not reach the server. Check your connection and try again.", { code: "network_error" });
  if (error.kind === "timeout") return view("The server took too long to respond. Try again.", { code: "timeout" });
  if (error.kind === "invalid_response") return view("The server sent an unexpected response. Try again later.");
  if (isTokenRejection(error)) return view("Your session has ended. Sign in again.", { code: "unauthorized", sessionEnded: true });
  const { code } = error;
  switch (code) {
    case "generation_engine_unavailable":
      return view("Image generation is not available on this server. Nothing was created.", { code, engineUnavailable: true });
    case "generation_quota_exceeded":
      return view("You have reached your generation quota on this server for the last 24 hours. Nothing was created.", { code });
    case "generation_not_cancellable":
      return view("This generation has already finished: it can no longer be cancelled.", { code });
    case "media_not_found":
      return view("A reference image is no longer in your media library.", { code });
    case "media_not_ready":
      return view("A reference image is still being processed. Try again in a moment.", { code });
    case "input_media_unsupported":
      return view("A reference file cannot be used for image generation.", { code });
    case "project_not_found":
      return view("The project no longer exists.", { code });
    case "invalid_cursor":
      return view("The list changed. Reload it to continue.", { code });
  }
  if (error.status === 404) {
    return view(action === "cancel" || action === "refresh" ? "This generation no longer exists." : "Not found.", { code: code ?? "not_found" });
  }
  if (error.status === 422) {
    const fieldErrors: Partial<Record<ImageFormField, string>> = {};
    for (const detail of error.details) {
      const field = fieldOfLocation(detail.location);
      if (field && !fieldErrors[field]) fieldErrors[field] = detail.message;
    }
    return view(
      Object.keys(fieldErrors).length > 0 ? "The server refused some values: check the highlighted fields." : "The request was not accepted. Check the values and try again.",
      { code: code ?? "validation_error", fieldErrors },
    );
  }
  if (error.status === 429) return view(`Too many requests. ${waitAdvice(error)}`, { code: code ?? "too_many_requests" });
  if (error.status === 503) return view("The service is unavailable right now. Try again later.", { code });
  if (error.status !== undefined && error.status >= 500) return view("The server ran into a problem. Try again in a moment.", { code });
  return view("The request could not be completed. Try again.", { code });
}
