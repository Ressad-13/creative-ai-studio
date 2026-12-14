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
  if (!isApiError(error)) return view("Something went wrong in the app. Reload the page and try again.");
  if (error.kind === "network") return view("We could not reach the server. Check your connection and try again.", { code: "network_error" });
  if (error.kind === "timeout") return view("The server took too long to respond. Try again.", { code: "timeout" });
  if (error.kind === "invalid_response") return view("The server sent an unexpected response. Try again later.");
  if (isTokenRejection(error)) return view("Your session has ended. Sign in again.", { code: "unauthorized", sessionEnded: true });
  const { code } = error;
  switch (code) {
    case "workflow_invalid":
      return view("The workflow has errors: fix the highlighted nodes before running it.", { code, invalidGraph: true });
    case "run_input_required":
      return view("Choose the image to process: an “Image from library” node has no image of its own.", { code });
    case "media_not_found":
      return view("An image is no longer in your media library.", { code });
    case "media_not_ready":
      return view("An image is still being processed. Try again in a moment.", { code });
    case "unsupported_input":
      return view("Only JPEG, PNG, WebP and TIFF images can be processed on the server (HEIC, RAW, video and audio are decoded on your device only).", { code });
    case "version_conflict":
      return view("This workflow was changed elsewhere. Reload it, then make your changes again.", { code, conflict: true });
    case "too_many_automations":
    case "too_many_workflows":
    case "too_many_active_runs":
      return view(error.message, { code });
    case "run_not_cancellable":
      return view("This run has already finished: it can no longer be cancelled.", { code });
    case "run_not_resumable":
      return view("Only a failed or cancelled run can be resumed.", { code });
    case "run_active":
      return view("Cancel the run or wait until it ends before deleting it.", { code });
    case "project_not_found":
      return view("The project no longer exists.", { code });
  }
  if (error.status === 404) return view("This workflow or run no longer exists.", { code: code ?? "not_found" });
  if (error.status === 422) return view("The server refused some values. Check the workflow and try again.", { code: code ?? "validation_error" });
  if (error.status === 429) return view(`Too many requests. ${waitAdvice(error)}`, { code: code ?? "too_many_requests" });
  if (error.status !== undefined && error.status >= 500) return view("The server ran into a problem. Try again in a moment.", { code });
  return view("The request could not be completed. Try again.", { code });
}
