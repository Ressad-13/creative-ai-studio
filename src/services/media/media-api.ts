import type { ApiResult, RequestOptions } from "@/services/api/client";
import { withRateLimitRetry, type WaitFn } from "@/services/api/rate-limit";
import type {
  Job,
  Media,
  MediaCompleted,
  MediaCreate,
  MediaCreated,
  MediaList,
  MediaListKind,
  MediaListSort,
  MediaStatus,
  SignedLink,
  UploadStatus,
} from "@/types/media";
import {
  parseJob,
  parseMedia,
  parseMediaCompleted,
  parseMediaCreated,
  parseMediaList,
  parseSignedLink,
  parseUploadStatus,
} from "./parsers";

/**
 * Raw calls to the authenticated media and job endpoints. The requester is
 * SessionManager.authorizedRequest (bearer token, one refresh on 401), injected
 * so tests can use a mocked fetch.
 */
export type AuthorizedRequest = <T = undefined>(path: string, options?: RequestOptions<T>) => Promise<ApiResult<T>>;

export const mediaPaths = {
  collection: "/api/v1/media",
  media: (id: string) => `/api/v1/media/${encodeURIComponent(id)}`,
  uploadStatus: (id: string) => `/api/v1/media/${encodeURIComponent(id)}/upload-status`,
  complete: (id: string) => `/api/v1/media/${encodeURIComponent(id)}/complete`,
  download: (id: string) => `/api/v1/media/${encodeURIComponent(id)}/download`,
  thumbnail: (id: string) => `/api/v1/media/${encodeURIComponent(id)}/thumbnail`,
  job: (id: string) => `/api/v1/jobs/${encodeURIComponent(id)}`,
} as const;

export interface ListMediaQuery {
  projectId?: string | null;
  /** Server-side status filter. Older backends ignore it: callers that need it also filter on `status`. */
  status?: MediaStatus | null;
  /** Filename contains (case-insensitive, on the server). Blank is ignored. */
  q?: string | null;
  kind?: MediaListKind | null;
  /** Default (omitted from the URL): created_desc. A cursor only works with the sort that issued it. */
  sort?: MediaListSort | null;
  limit?: number;
  cursor?: string | null;
}

export interface MediaApi {
  create(body: MediaCreate, signal?: AbortSignal): Promise<MediaCreated>;
  list(query?: ListMediaQuery, signal?: AbortSignal): Promise<MediaList>;
  get(id: string, signal?: AbortSignal): Promise<Media>;
  remove(id: string, version?: number): Promise<void>;
  uploadStatus(id: string, signal?: AbortSignal): Promise<UploadStatus>;
  complete(id: string, signal?: AbortSignal): Promise<MediaCompleted>;
  downloadLink(id: string): Promise<SignedLink>;
  thumbnailLink(id: string, signal?: AbortSignal): Promise<SignedLink>;
  job(id: string, signal?: AbortSignal): Promise<Job>;
}

export function listQueryString({ projectId, status, q, kind, sort, limit, cursor }: ListMediaQuery = {}): string {
  const params = new URLSearchParams();
  if (projectId) params.set("project_id", projectId);
  if (status) params.set("status", status);
  if (q && q.trim()) params.set("q", q.trim());
  if (kind) params.set("kind", kind);
  if (sort && sort !== "created_desc") params.set("sort", sort);
  if (limit !== undefined) params.set("limit", String(limit));
  if (cursor) params.set("cursor", cursor);
  const query = params.toString();
  return query ? `?${query}` : "";
}

/**
 * /complete hashes the whole stored file synchronously on the server, which
 * can take far longer than the default 5 s client timeout for large files.
 */
export const COMPLETE_TIMEOUT_MS = 10 * 60_000;

export interface MediaApiOptions {
  /** Waits before the single automatic retry of a read answered 429 (injected in tests). */
  wait?: WaitFn;
}

/**
 * Reads (list, get, upload-status, signed links) are retried once after a
 * short Retry-After (429); writes never are. Uploads have their own backoff
 * (upload.ts), which also honours Retry-After.
 */
export function createMediaApi(request: AuthorizedRequest, { wait }: MediaApiOptions = {}): MediaApi {
  const read = <T>(path: string, parse: (body: unknown) => T, signal?: AbortSignal) =>
    withRateLimitRetry(async () => (await request(path, { signal, parse })).data, { signal, wait });
  return {
    async create(body, signal) {
      return (await request(mediaPaths.collection, { method: "POST", body, signal, parse: parseMediaCreated })).data;
    },
    list(query, signal) {
      return read(`${mediaPaths.collection}${listQueryString(query)}`, parseMediaList, signal);
    },
    get(id, signal) {
      return read(mediaPaths.media(id), parseMedia, signal);
    },
    async remove(id, version) {
      await request(mediaPaths.media(id), {
        method: "DELETE",
        headers: version === undefined ? {} : { "If-Match": String(version) },
      });
    },
    async uploadStatus(id, signal) {
      return (await request(mediaPaths.uploadStatus(id), { signal, parse: parseUploadStatus })).data;
    },
    async complete(id, signal) {
      return (
        await request(mediaPaths.complete(id), {
          method: "POST",
          signal,
          timeoutMs: COMPLETE_TIMEOUT_MS,
          parse: parseMediaCompleted,
        })
      ).data;
    },
    downloadLink(id) {
      return read(mediaPaths.download(id), parseSignedLink);
    },
    thumbnailLink(id, signal) {
      return read(mediaPaths.thumbnail(id), parseSignedLink, signal);
    },
    async job(id, signal) {
      return (await request(mediaPaths.job(id), { signal, parse: parseJob })).data;
    },
  };
}
