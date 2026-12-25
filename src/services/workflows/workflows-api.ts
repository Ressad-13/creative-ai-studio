import { isApiError, type ApiResult, type RequestOptions } from "@/services/api/client";
import { waitAdvice, withRateLimitRetry, type WaitFn } from "@/services/api/rate-limit";
import { isTokenRejection } from "@/services/auth/session-manager";
import { parseNodeTypes, parseRun, parseRunList, parseWorkflow, parseWorkflowList } from "./parsers";
import type { NodeTypeSpec, Run, Workflow, WorkflowSave } from "./types";

/**
 * Workflow Studio API client (/api/v1/workflows). Statuses, progress and
 * journals are exactly what the server reports; nothing is estimated. Writes
 * (save, run, resume, cancel) are never resent automatically.
 */
export interface WorkflowRequester {
  authorizedRequest<T = undefined>(path: string, options?: RequestOptions<T>): Promise<ApiResult<T>>;
}

const root = "/api/v1/workflows";
const id = encodeURIComponent;

export const workflowPaths = {
  collection: root,
  nodeTypes: `${root}/node-types`,
  workflow: (workflowId: string) => `${root}/${id(workflowId)}`,
  workflowRuns: (workflowId: string, limit = 20) => `${root}/${id(workflowId)}/runs?limit=${limit}`,
  start: (workflowId: string) => `${root}/${id(workflowId)}/runs`,
  runs: (limit = 20) => `${root}/runs?limit=${limit}`,
  run: (runId: string) => `${root}/runs/${id(runId)}`,
  cancel: (runId: string) => `${root}/runs/${id(runId)}/cancel`,
  resume: (runId: string) => `${root}/runs/${id(runId)}/resume`,
} as const;

export function createWorkflowService(requester: WorkflowRequester, options: { wait?: WaitFn } = {}) {
  const read = <T>(path: string, parse: (body: unknown) => T, signal?: AbortSignal) =>
    withRateLimitRetry(async () => (await requester.authorizedRequest(path, { parse, signal })).data, { signal, wait: options.wait });
  const write = async <T>(path: string, method: "POST" | "PATCH" | "DELETE", body: unknown, parse?: (body: unknown) => T) =>
    (await requester.authorizedRequest<T>(path, { method, body, parse })).data;

  return {
    nodeTypes: (signal?: AbortSignal): Promise<NodeTypeSpec[]> => read(workflowPaths.nodeTypes, parseNodeTypes, signal),
    list: (signal?: AbortSignal): Promise<Workflow[]> => read(workflowPaths.collection, parseWorkflowList, signal),
    get: (workflowId: string, signal?: AbortSignal): Promise<Workflow> => read(workflowPaths.workflow(workflowId), parseWorkflow, signal),
    create: (body: WorkflowSave): Promise<Workflow> => write(workflowPaths.collection, "POST", body, parseWorkflow),
    /** Saves every field; `version` is the one read (409 version_conflict if it changed). */
    update: (workflowId: string, version: number, body: WorkflowSave): Promise<Workflow> =>
      write(workflowPaths.workflow(workflowId), "PATCH", { ...body, version }, parseWorkflow),
    remove: (workflowId: string): Promise<void> => write(workflowPaths.workflow(workflowId), "DELETE", undefined),
    start: (workflowId: string, inputMediaId: string | null): Promise<Run> =>
      write(workflowPaths.start(workflowId), "POST", inputMediaId ? { input_media_id: inputMediaId } : {}, parseRun),
    runs: (workflowId: string | null, signal?: AbortSignal): Promise<Run[]> =>
      read(workflowId ? workflowPaths.workflowRuns(workflowId) : workflowPaths.runs(), parseRunList, signal),
    run: (runId: string, signal?: AbortSignal): Promise<Run> => read(workflowPaths.run(runId), parseRun, signal),
    cancel: (runId: string): Promise<Run> => write(workflowPaths.cancel(runId), "POST", undefined, parseRun),
    resume: (runId: string): Promise<Run> => write(workflowPaths.resume(runId), "POST", undefined, parseRun),
    removeRun: (runId: string): Promise<void> => write(workflowPaths.run(runId), "DELETE", undefined),
  };
}

export type WorkflowService = ReturnType<typeof createWorkflowService>;

export interface WorkflowErrorView {
  message: string;
  code?: string;
  /** 422 workflow_invalid: reload the workflow to show the server's validation report. */
  invalidGraph: boolean;
  sessionEnded: boolean;
  /** The workflow changed elsewhere: reload before saving. */
  conflict: boolean;
}

/** User-facing message for a workflow API failure (raw server errors are never shown). */
export function describeWorkflowError(error: unknown): WorkflowErrorView {
  const view = (message: string, extra: Partial<WorkflowErrorView> = {}): WorkflowErrorView => ({
    message,
    invalidGraph: false,
    sessionEnded: false,
    conflict: false,
    ...extra,
  });
  if (!isApiError(error)) return view("Un problème est survenu dans l'app. Recharge la page et réessaie.");
  if (error.kind === "network") return view("Impossible de joindre le serveur. Vérifie ta connexion et réessaie.", { code: "network_error" });
  if (error.kind === "timeout") return view("Le serveur a mis trop de temps à répondre. Réessaie.", { code: "timeout" });
  if (error.kind === "invalid_response") return view("Le serveur a envoyé une réponse inattendue. Réessaie plus tard.");
  if (isTokenRejection(error)) return view("Ta session est terminée. Reconnecte-toi.", { code: "unauthorized", sessionEnded: true });
  const { code } = error;
  switch (code) {
    case "workflow_invalid":
      return view("L'automatisation contient des erreurs : corrige les étapes signalées avant de la lancer.", { code, invalidGraph: true });
    case "run_input_required":
      return view("Choisis l'image à traiter : une étape « Image de la bibliothèque » n'a pas d'image à elle.", { code });
    case "media_not_found":
      return view("Une image n'est plus dans ta bibliothèque.", { code });
    case "media_not_ready":
      return view("Une image est encore en traitement. Réessaie dans un instant.", { code });
    case "unsupported_input":
      return view("Seules les images JPEG, PNG, WebP et TIFF peuvent être traitées sur le serveur (HEIC, RAW, vidéo et son ne sont décodés que sur ton appareil).", { code });
    case "version_conflict":
      return view("Cette automatisation a été modifiée ailleurs. Recharge-la, puis refais tes modifications.", { code, conflict: true });
    case "too_many_automations":
    case "too_many_workflows":
    case "too_many_active_runs":
      return view(error.message, { code });
    case "run_not_cancellable":
      return view("Cette exécution est déjà terminée : elle ne peut plus être annulée.", { code });
    case "run_not_resumable":
      return view("Seule une exécution en échec ou annulée peut être reprise.", { code });
    case "run_active":
      return view("Annule l'exécution ou attends qu'elle finisse avant de la supprimer.", { code });
    case "project_not_found":
      return view("Le projet n'existe plus.", { code });
  }
  if (error.status === 404) return view("Cette automatisation ou exécution n'existe plus.", { code: code ?? "not_found" });
  if (error.status === 422) return view("Le serveur a refusé certaines valeurs. Vérifie l'automatisation et réessaie.", { code: code ?? "validation_error" });
  if (error.status === 429) return view(`Trop de demandes. ${waitAdvice(error)}`, { code: code ?? "too_many_requests" });
  if (error.status !== undefined && error.status >= 500) return view("Le serveur a rencontré un problème. Réessaie dans un instant.", { code });
  return view("La demande n'a pas pu aboutir. Réessaie.", { code });
}
