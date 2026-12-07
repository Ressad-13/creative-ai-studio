/**
 * Types of the projects endpoints (/api/v1/projects), aliased from the
 * generated OpenAPI types (src/types/api.generated.ts, from contracts/openapi.json).
 * Every other module imports project types from this file only.
 */
import type { components } from "./api.generated";

type Schemas = components["schemas"];

export type Project = Schemas["Project"];
export type ProjectKind = Project["kind"];
export type ProjectPage = Schemas["ProjectPage"];
/** POST /api/v1/projects */
export type ProjectCreateRequest = Schemas["ProjectCreate"];
/** PATCH /api/v1/projects/{id} (with If-Match: <version>) */
export type ProjectUpdateRequest = Schemas["ProjectUpdate"];
/** POST /api/v1/projects/{id}/duplicate */
export type ProjectDuplicateRequest = Schemas["ProjectDuplicate"];

export type ProjectOperation = Schemas["ProjectOperation"];
export type ProjectOperationPage = Schemas["ProjectOperationPage"];
/** POST /api/v1/projects/{id}/operations */
export type ProjectOperationCreateRequest = Schemas["ProjectOperationCreate"];
/** POST .../operations/undo, .../operations/redo, .../versions/{id}/restore */
export type ProjectHistoryRevertRequest = Schemas["ProjectHistoryRevert"];

export type ProjectVersion = Schemas["ProjectVersion"];
export type ProjectVersionPage = Schemas["ProjectVersionPage"];
/** POST /api/v1/projects/{id}/versions */
export type ProjectVersionCreateRequest = Schemas["ProjectVersionCreate"];

/** Project kinds accepted by the API, in display order. */
export const PROJECT_KINDS = ["photo", "video", "audio", "mixed"] as const satisfies readonly ProjectKind[];

/** Name policy of the API: 1 to 200 characters once surrounding whitespace is removed. */
export const PROJECT_NAME_MAX_LENGTH = 200;

/** Operation type written by undo, redo and version restore. */
export const HISTORY_REVERT_TYPE = "history.revert";

/** Error codes documented by backend/app/api/routes/projects.py and the services. */
export type ProjectErrorCode =
  | "version_conflict"
  | "sequence_conflict"
  | "project_in_trash"
  | "project_not_in_trash"
  | "nothing_to_undo"
  | "nothing_to_redo"
  | "reserved_operation_type"
  | "invalid_cursor"
  | "invalid_if_match"
  | "not_found"
  | "validation_error"
  | "unauthorized";
