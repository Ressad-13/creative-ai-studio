import type { ApiResult, RequestOptions } from "@/services/api/client";
import type {
  Job,
  Media,
  MediaCompleted,
  MediaCreate,
  MediaCreated,
  MediaList,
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

export function listQueryString({ projectId, limit, cursor }: ListMediaQuery = {}): string {
  const params = new URLSearchParams();
  if (projectId) params.set("project_id", projectId);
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

export function createMediaApi(request: AuthorizedRequest): MediaApi {
  return {
    async create(body, signal) {
      return (await request(mediaPaths.collection, { method: "POST", body, signal, parse: parseMediaCreated })).data;
    },
    async list(query, signal) {
      return (await request(`${mediaPaths.collection}${listQueryString(query)}`, { signal, parse: parseMediaList })).data;
    },
    async get(id, signal) {
      return (await request(mediaPaths.media(id), { signal, parse: parseMedia })).data;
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
    async downloadLink(id) {
      return (await request(mediaPaths.download(id), { parse: parseSignedLink })).data;
    },
    async thumbnailLink(id, signal) {
      return (await request(mediaPaths.thumbnail(id), { signal, parse: parseSignedLink })).data;
    },
    async job(id, signal) {
      return (await request(mediaPaths.job(id), { signal, parse: parseJob })).data;
    },
  };
}
