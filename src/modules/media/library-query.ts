import type { Media, MediaListKind, MediaListSort, MediaStatus } from "@/types/media";
import { MEDIA_STATUSES } from "@/types/media";

/**
 * What the media library shows, kept in the page URL so it survives a reload
 * and can be shared: ?q= (filename search), ?kind=, ?status=, ?sort= and
 * ?project_id=. Every filter and the sort are applied by the server
 * (GET /api/v1/media), so they combine with each other and with pagination.
 */
export interface LibraryQuery {
  projectId: string | null;
  status: MediaStatus | null;
  q: string;
  kind: MediaListKind | null;
  sort: MediaListSort;
}

export const DEFAULT_SORT: MediaListSort = "created_desc";
/** Same limit as the server (MAX_SEARCH_LENGTH in backend/app/services/media.py). */
export const MAX_SEARCH_LENGTH = 100;
/** Delay between the last keystroke and the search request. */
export const SEARCH_DEBOUNCE_MS = 300;

export const EMPTY_LIBRARY_QUERY: LibraryQuery = {
  projectId: null,
  status: null,
  q: "",
  kind: null,
  sort: DEFAULT_SORT,
};

export const kindFilters: { value: MediaListKind | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "image", label: "Images" },
  { value: "video", label: "Videos" },
  { value: "audio", label: "Audio" },
];

export const sortOptions: { value: MediaListSort; label: string }[] = [
  { value: "created_desc", label: "Newest first" },
  { value: "created_asc", label: "Oldest first" },
  { value: "name_asc", label: "Name (A to Z)" },
  { value: "name_desc", label: "Name (Z to A)" },
  { value: "size_desc", label: "Largest first" },
  { value: "size_asc", label: "Smallest first" },
];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS = new Set<string>(["image", "video", "audio"]);
const SORTS = new Set<string>(sortOptions.map((option) => option.value));
const STATUSES = new Set<string>(MEDIA_STATUSES);

/** The query of a URL search string; unknown or malformed values are ignored. */
export function parseLibraryQuery(search: string): LibraryQuery {
  const params = new URLSearchParams(search);
  const projectId = params.get("project_id");
  const status = params.get("status");
  const kind = params.get("kind");
  const sort = params.get("sort");
  return {
    projectId: projectId && UUID.test(projectId) ? projectId.toLowerCase() : null,
    status: status && STATUSES.has(status) ? (status as MediaStatus) : null,
    q: (params.get("q") ?? "").slice(0, MAX_SEARCH_LENGTH),
    kind: kind && KINDS.has(kind) ? (kind as MediaListKind) : null,
    sort: sort && SORTS.has(sort) ? (sort as MediaListSort) : DEFAULT_SORT,
  };
}

/**
 * Search string for `query` ("" when everything is the default). Parameters
 * that are not the library's are kept as they were in `base`.
 */
export function libraryQueryString(query: LibraryQuery, base = ""): string {
  const params = new URLSearchParams(base);
  for (const key of ["project_id", "status", "q", "kind", "sort"]) params.delete(key);
  if (query.projectId) params.set("project_id", query.projectId);
  if (query.q.trim()) params.set("q", query.q.trim());
  if (query.kind) params.set("kind", query.kind);
  if (query.status) params.set("status", query.status);
  if (query.sort !== DEFAULT_SORT) params.set("sort", query.sort);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Whether a search, a kind or a status narrows the list (the project filter has its own notice). */
export function hasActiveFilters(query: LibraryQuery): boolean {
  return Boolean(query.q.trim() || query.kind || query.status);
}

/** Stable key of what the server is asked: a change reloads the first page. */
export function libraryQueryKey(query: LibraryQuery): string {
  return libraryQueryString({ ...query, q: query.q.trim() });
}

/**
 * Whether a media the page learns about (a finished upload) belongs in the
 * current list. The search is matched like the server does (case-insensitive
 * contains); the order of a non-default sort is not recomputed locally.
 */
export function matchesLibraryQuery(media: Pick<Media, "filename" | "content_type" | "status" | "project_id">, query: LibraryQuery): boolean {
  if (query.projectId && media.project_id !== query.projectId) return false;
  if (query.status && media.status !== query.status) return false;
  if (query.kind && !media.content_type.startsWith(`${query.kind}/`)) return false;
  const q = query.q.trim().toLowerCase();
  return !q || media.filename.toLowerCase().includes(q);
}
