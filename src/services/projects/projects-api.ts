import { isApiError, type ApiResult, type RequestOptions } from "@/services/api/client";
import { withRateLimitRetry, type WaitFn } from "@/services/api/rate-limit";
import type {
  Project,
  ProjectCreateRequest,
  ProjectHistoryRevertRequest,
  ProjectOperation,
  ProjectOperationCreateRequest,
  ProjectPage,
  ProjectVersion,
  ProjectVersionPage,
} from "@/types/projects";
import type { AudioState } from "@/types/audio";
import type { PhotoState } from "@/types/photo";
import type { VideoState } from "@/types/video";
import {
  parseAudioState,
  parseOperation,
  parsePhotoState,
  parseVideoState,
  parseOperationPage,
  parseProject,
  parseProjectPage,
  parseVersion,
  parseVersionPage,
} from "./parsers";

/**
 * Projects API client (/api/v1/projects): projects, trash, duplication,
 * operation log, undo/redo and named versions.
 *
 * Every call goes through an authenticated requester (the SessionManager's
 * `authorizedRequest`), which adds the bearer token and renews it once on a
 * 401. Nothing is cached or invented here: callers receive the API's data or
 * its error (an ApiError, see src/services/api/client.ts).
 *
 * API limits: reads (GET) answered 429 with a Retry-After of a few seconds
 * are retried once after that delay (src/services/api/rate-limit.ts); writes
 * are never resent on 429 or 413, the caller shows the error
 * (describeProjectError) and the user decides.
 */
export interface ProjectsRequester {
  authorizedRequest<T = undefined>(path: string, options?: RequestOptions<T>): Promise<ApiResult<T>>;
}

export interface ProjectsServiceOptions {
  /** Generates client_operation_id values (crypto.randomUUID by default). */
  newId?: () => string;
  /** Sent as author_device on history operations (undo, redo, version restore). */
  authorDevice?: string | null;
  /** Waits before the single automatic retry of a read answered 429 with a short Retry-After (tests inject it). */
  wait?: WaitFn;
}

export type ProjectListView = "active" | "trash";

export interface ListProjectsOptions {
  view?: ProjectListView;
  cursor?: string | null;
  limit?: number;
  signal?: AbortSignal;
}

/** Outcome of undo, redo and version restore: the expected conflicts are values, not exceptions. */
export type HistoryOutcome =
  | { status: "applied"; operation: ProjectOperation }
  /** The head moved (another tab or device): reload the project and its history. */
  | { status: "sequence_conflict" }
  | { status: "nothing_to_undo" }
  | { status: "nothing_to_redo" };

/** Outcome of appending an edit operation: a moved head is a value, other failures throw. */
export type AppendOutcome =
  | { status: "applied"; operation: ProjectOperation; replayed: boolean }
  /** base_sequence was not the head any more (another tab or device): reload and rebase. */
  | { status: "sequence_conflict" };

export interface AppendEditRequest {
  type: string;
  parameters: Record<string, unknown>;
  baseSequence: number;
  /** Generated once per edit by the caller so that a resend is answered idempotently. */
  clientOperationId?: string;
  signal?: AbortSignal;
}

export interface RecentOperations {
  /** Newest first. */
  items: ProjectOperation[];
  /** Exclusive upper bound to pass as `beforeSequence` for the earlier page; null when there is none. */
  earlierBefore: number | null;
}

export const PROJECTS_PAGE_SIZE = 20;
export const HISTORY_PAGE_SIZE = 50;
/** Maximum page size accepted by the API. */
export const MAX_PAGE_SIZE = 200;

const root = "/api/v1/projects";

export const projectPaths = {
  collection: root,
  project: (id: string) => `${root}/${encodeURIComponent(id)}`,
  restore: (id: string) => `${root}/${encodeURIComponent(id)}/restore`,
  duplicate: (id: string) => `${root}/${encodeURIComponent(id)}/duplicate`,
  operations: (id: string) => `${root}/${encodeURIComponent(id)}/operations`,
  undo: (id: string) => `${root}/${encodeURIComponent(id)}/operations/undo`,
  redo: (id: string) => `${root}/${encodeURIComponent(id)}/operations/redo`,
  versions: (id: string) => `${root}/${encodeURIComponent(id)}/versions`,
  photoState: (id: string) => `${root}/${encodeURIComponent(id)}/photo-state`,
  audioState: (id: string) => `${root}/${encodeURIComponent(id)}/audio-state`,
  videoState: (id: string) => `${root}/${encodeURIComponent(id)}/video-state`,
  version: (id: string, versionId: string) =>
    `${root}/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}`,
  restoreVersion: (id: string, versionId: string) =>
    `${root}/${encodeURIComponent(id)}/versions/${encodeURIComponent(versionId)}/restore`,
} as const;

function withQuery(path: string, query: Record<string, string | number | boolean | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== null && value !== undefined && value !== false) params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `${path}?${text}` : path;
}

function clampLimit(limit: number): number {
  return Math.min(MAX_PAGE_SIZE, Math.max(1, Math.floor(limit)));
}

/**
 * Which operations to request for the history window that ends just before
 * `beforeSequence` (exclusive) and holds at most `count` operations.
 * The API lists operations above `after_sequence` in ascending order.
 */
export function operationWindow(beforeSequence: number, count: number): { afterSequence: number; limit: number } | null {
  const last = beforeSequence - 1;
  if (last < 1) return null;
  const size = clampLimit(count);
  const afterSequence = Math.max(0, last - size);
  return { afterSequence, limit: last - afterSequence };
}

/** True for failures where the request may not have reached the server (safe to resend an idempotent body). */
function isTransportFailure(error: unknown): boolean {
  return isApiError(error) && (error.kind === "network" || error.kind === "timeout");
}

const defaultNewId = () => globalThis.crypto.randomUUID();

export function createProjectsService(requester: ProjectsRequester, options: ProjectsServiceOptions = {}) {
  const newId = options.newId ?? defaultNewId;
  const authorDevice = options.authorDevice ?? null;

  async function data<T>(path: string, requestOptions: RequestOptions<T>): Promise<T> {
    return (await requester.authorizedRequest(path, requestOptions)).data;
  }

  /** A GET, retried once after a short Retry-After. */
  function read<T>(path: string, parse: (body: unknown) => T, signal?: AbortSignal): Promise<T> {
    return withRateLimitRetry(() => data(path, { parse, signal }), { signal, wait: options.wait });
  }

  /**
   * Appends a history.revert operation (undo, redo, version restore).
   * A fresh client_operation_id is generated per action; when the request
   * fails in transit it is resent once with the same id, which the API
   * answers idempotently (the stored operation, never a duplicate).
   */
  async function revert(path: string, baseSequence: number, signal?: AbortSignal): Promise<HistoryOutcome> {
    const body: ProjectHistoryRevertRequest = {
      base_sequence: baseSequence,
      client_operation_id: newId(),
      ...(authorDevice ? { author_device: authorDevice } : {}),
    };
    const send = () => data(path, { method: "POST", body, parse: parseOperation, signal });
    try {
      let operation: ProjectOperation;
      try {
        operation = await send();
      } catch (error) {
        if (!isTransportFailure(error) || signal?.aborted) throw error;
        operation = await send();
      }
      return { status: "applied", operation };
    } catch (error) {
      if (isApiError(error) && error.status === 409) {
        if (error.code === "sequence_conflict") return { status: "sequence_conflict" };
        if (error.code === "nothing_to_undo") return { status: "nothing_to_undo" };
        if (error.code === "nothing_to_redo") return { status: "nothing_to_redo" };
      }
      throw error;
    }
  }

  return {
    listProjects({ view = "active", cursor, limit = PROJECTS_PAGE_SIZE, signal }: ListProjectsOptions = {}): Promise<ProjectPage> {
      const path = withQuery(projectPaths.collection, {
        limit: clampLimit(limit),
        cursor: cursor ?? undefined,
        only_deleted: view === "trash",
      });
      return read(path, parseProjectPage, signal);
    },

    createProject(request: ProjectCreateRequest): Promise<Project> {
      return data(projectPaths.collection, {
        method: "POST",
        body: { name: request.name.trim(), kind: request.kind },
        parse: parseProject,
      });
    },

    getProject(id: string, signal?: AbortSignal): Promise<Project> {
      return read(projectPaths.project(id), parseProject, signal);
    },

    /** Renames with If-Match: <version>; 409 version_conflict when the project changed meanwhile. */
    renameProject(id: string, name: string, version: number): Promise<Project> {
      return data(projectPaths.project(id), {
        method: "PATCH",
        body: { name: name.trim() },
        headers: { "If-Match": `"${version}"` },
        parse: parseProject,
      });
    },

    duplicateProject(id: string, name?: string): Promise<Project> {
      const trimmed = name?.trim();
      return data(projectPaths.duplicate(id), {
        method: "POST",
        body: trimmed ? { name: trimmed } : {},
        parse: parseProject,
      });
    },

    /** Moves the project to the trash (idempotent). */
    async trashProject(id: string): Promise<void> {
      await requester.authorizedRequest(projectPaths.project(id), { method: "DELETE" });
    },

    restoreProject(id: string): Promise<Project> {
      return data(projectPaths.restore(id), { method: "POST", parse: parseProject });
    },

    /** Deletes a project already in the trash, with its history and versions. */
    async deleteProjectPermanently(id: string): Promise<void> {
      await requester.authorizedRequest(withQuery(projectPaths.project(id), { permanent: true }), { method: "DELETE" });
    },

    /** The operations just before `beforeSequence` (exclusive), newest first. */
    async listRecentOperations(
      id: string,
      { beforeSequence, count = HISTORY_PAGE_SIZE, signal }: { beforeSequence: number; count?: number; signal?: AbortSignal },
    ): Promise<RecentOperations> {
      const window = operationWindow(beforeSequence, count);
      if (!window) return { items: [], earlierBefore: null };
      const page = await read(
        withQuery(projectPaths.operations(id), { after_sequence: window.afterSequence, limit: window.limit }),
        parseOperationPage,
        signal,
      );
      const items = page.items
        .filter((operation) => operation.sequence < beforeSequence)
        .sort((a, b) => b.sequence - a.sequence);
      return { items, earlierBefore: window.afterSequence > 0 ? window.afterSequence + 1 : null };
    },

    appendOperation(id: string, request: Omit<ProjectOperationCreateRequest, "client_operation_id"> & { client_operation_id?: string }): Promise<ProjectOperation> {
      return data(projectPaths.operations(id), {
        method: "POST",
        body: { ...request, client_operation_id: request.client_operation_id ?? newId() },
        parse: parseOperation,
      });
    },

    /**
     * Appends an edit (e.g. a photo.* operation) based on `baseSequence`.
     * The client_operation_id is kept for the single resend after a transport
     * failure, which the API answers with the stored operation (200).
     */
    async appendEdit(id: string, request: AppendEditRequest): Promise<AppendOutcome> {
      const body: ProjectOperationCreateRequest = {
        type: request.type,
        parameters: request.parameters,
        base_sequence: request.baseSequence,
        client_operation_id: request.clientOperationId ?? newId(),
        ...(authorDevice ? { author_device: authorDevice } : {}),
      };
      const send = () =>
        requester.authorizedRequest(projectPaths.operations(id), {
          method: "POST",
          body,
          parse: parseOperation,
          signal: request.signal,
        });
      try {
        let result: ApiResult<ProjectOperation>;
        try {
          result = await send();
        } catch (error) {
          if (!isTransportFailure(error) || request.signal?.aborted) throw error;
          result = await send();
        }
        return { status: "applied", operation: result.data, replayed: result.status === 200 };
      } catch (error) {
        if (isApiError(error) && error.status === 409 && error.code === "sequence_conflict") {
          return { status: "sequence_conflict" };
        }
        throw error;
      }
    },

    /** The photo edit state at the head (409 not_a_photo_project for other kinds). */
    getPhotoState(id: string, signal?: AbortSignal): Promise<PhotoState> {
      return read(projectPaths.photoState(id), parsePhotoState, signal);
    },

    /** The audio edit state at the head (409 not_an_audio_project unless the kind is audio or mixed). */
    getAudioState(id: string, signal?: AbortSignal): Promise<AudioState> {
      return read(projectPaths.audioState(id), parseAudioState, signal);
    },

    /** The video timeline at the head (409 not_a_video_project unless the kind is video or mixed). */
    getVideoState(id: string, signal?: AbortSignal): Promise<VideoState> {
      return read(projectPaths.videoState(id), parseVideoState, signal);
    },

    undo(id: string, baseSequence: number, signal?: AbortSignal): Promise<HistoryOutcome> {
      return revert(projectPaths.undo(id), baseSequence, signal);
    },

    redo(id: string, baseSequence: number, signal?: AbortSignal): Promise<HistoryOutcome> {
      return revert(projectPaths.redo(id), baseSequence, signal);
    },

    listVersions(id: string, { cursor, limit = HISTORY_PAGE_SIZE, signal }: { cursor?: string | null; limit?: number; signal?: AbortSignal } = {}): Promise<ProjectVersionPage> {
      return read(withQuery(projectPaths.versions(id), { limit: clampLimit(limit), cursor: cursor ?? undefined }), parseVersionPage, signal);
    },

    createVersion(id: string, name: string): Promise<ProjectVersion> {
      return data(projectPaths.versions(id), { method: "POST", body: { name: name.trim() }, parse: parseVersion });
    },

    restoreVersion(id: string, versionId: string, baseSequence: number): Promise<HistoryOutcome> {
      return revert(projectPaths.restoreVersion(id, versionId), baseSequence);
    },

    async deleteVersion(id: string, versionId: string): Promise<void> {
      await requester.authorizedRequest(projectPaths.version(id, versionId), { method: "DELETE" });
    },
  };
}

export type ProjectsService = ReturnType<typeof createProjectsService>;
