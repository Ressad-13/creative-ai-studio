"""Projects API (/api/v1/projects): projects, trash, duplication, operations, versions
and the per-studio states (photo, video, audio) with the operation catalog.

Features PRJ-001 (create), PRJ-002 (rename), PRJ-003 (duplicate), PRJ-004
(delete), PRJ-007 (undo and redo), PRJ-013 (non-destructive operation log),
PRJ-016 (named versions), PRJ-017 (trash). Every endpoint is limited to the
signed-in user's projects: anything else answers 404.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Header, Query, Response, status

from app.api.deps import CurrentUser, DbSession, rate_limit
from app.core.errors import ApiError
from app.models.projects import Project as ProjectRow
from app.schemas.errors import error_responses
from app.schemas.operations import (
    ProjectHistoryRevert,
    ProjectOperation,
    ProjectOperationCreate,
    ProjectOperationPage,
)
from app.schemas.operations_audio import AudioState
from app.schemas.operations_catalog import OperationCatalog
from app.schemas.operations_photo import PhotoState
from app.schemas.operations_video import VideoState
from app.schemas.projects import (
    Project,
    ProjectCreate,
    ProjectDuplicate,
    ProjectPage,
    ProjectUpdate,
    ProjectVersion,
    ProjectVersionCreate,
    ProjectVersionPage,
)
from app.services import operations as operations_service
from app.services import operations_catalog as catalog_service
from app.services import projects as projects_service
from app.services import projects_audio as audio_service
from app.services import projects_photo as photo_service
from app.services import projects_video as video_service

router = APIRouter(prefix="/api/v1/projects", tags=["projects"])

# Per-user rate limits (requests per window, each endpoint its own bucket).
RATE_WINDOW_SECONDS = 60
READ_LIMIT = 600
WRITE_LIMIT = 120
# Editors send many small operations (slider moves, undo, redo).
OPERATION_LIMIT = 600


def read_limit(name: str):
    return rate_limit(
        f"projects_{name}", limit=READ_LIMIT, window_seconds=RATE_WINDOW_SECONDS, per="user"
    )


def write_limit(name: str):
    return rate_limit(
        f"projects_{name}", limit=WRITE_LIMIT, window_seconds=RATE_WINDOW_SECONDS, per="user"
    )


def operation_limit(name: str):
    return rate_limit(
        f"projects_{name}", limit=OPERATION_LIMIT, window_seconds=RATE_WINDOW_SECONDS, per="user"
    )


Limit = Annotated[int, Query(ge=1, le=200, description="Page size (default 50, maximum 200).")]
Cursor = Annotated[
    str | None,
    Query(max_length=512, description="next_cursor of the previous page (opaque)."),
]
IfMatch = Annotated[
    str | None,
    Header(
        alias="If-Match",
        description='Project version the change is based on, e.g. 3 or "3"; else no check.',
    ),
]

OPERATION_REPLAYED = {
    200: {
        "model": ProjectOperation,
        "description": "Retry: the operation with this client_operation_id already exists.",
    }
}


def parse_if_match(value: str | None) -> int | None:
    if value is None:
        return None
    text = value.strip()
    if text.startswith("W/"):
        text = text[2:]
    text = text.strip('"')
    if not text.isdigit():
        raise ApiError(
            422, "invalid_if_match", ("If-Match doit être un numéro de version du projet.")
        )
    return int(text)


def project_response(response: Response, project: ProjectRow) -> Project:
    response.headers["ETag"] = f'"{project.version}"'
    return Project.model_validate(project)


# --- Operation catalog (declared before /{project_id}) ------------------------


@router.get(
    "/operation-types",
    response_model=OperationCatalog,
    responses=error_responses(401, 429),
    dependencies=[read_limit("operation_types")],
    summary="List the registered operation types",
    description="Machine-readable catalog of the operation types POST .../operations "
    "validates (photo.*, video.*, audio.*): namespace, name, description and the JSON "
    "Schema of the parameters, generated from the server's models, with the state endpoint "
    "of each namespace. Types of other namespaces are accepted as free JSON objects and are "
    "not listed. Versioned by catalog_version.",
)
def get_operation_catalog(user: CurrentUser) -> OperationCatalog:
    return catalog_service.operation_catalog()


# --- Projects ----------------------------------------------------------------


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=Project,
    responses=error_responses(401, 429),
    dependencies=[write_limit("create")],
    summary="Create a project",
)
def create_project(
    body: ProjectCreate, user: CurrentUser, db: DbSession, response: Response
) -> Project:
    project = projects_service.create_project(db, user, name=body.name, kind=body.kind)
    db.commit()
    return project_response(response, project)


@router.get(
    "",
    response_model=ProjectPage,
    responses=error_responses(401, 429),
    dependencies=[read_limit("list")],
    summary="List projects",
    description="Most recently updated first, then by id. Projects in the trash are hidden "
    "unless include_deleted (all) or only_deleted (the trash) is set.",
)
def list_projects(
    user: CurrentUser,
    db: DbSession,
    limit: Limit = 50,
    cursor: Cursor = None,
    include_deleted: bool = False,
    only_deleted: Annotated[bool, Query(description="Only the projects in the trash.")] = False,
) -> ProjectPage:
    items, next_cursor = projects_service.list_projects(
        db,
        user,
        limit=limit,
        cursor=cursor,
        include_deleted=include_deleted,
        only_deleted=only_deleted,
    )
    return ProjectPage(
        items=[Project.model_validate(item) for item in items], next_cursor=next_cursor
    )


@router.get(
    "/{project_id}",
    response_model=Project,
    responses=error_responses(401, 404, 429),
    dependencies=[read_limit("get")],
    summary="Get a project",
)
def get_project(
    project_id: uuid.UUID, user: CurrentUser, db: DbSession, response: Response
) -> Project:
    return project_response(response, projects_service.get_owned_project(db, user, project_id))


@router.patch(
    "/{project_id}",
    response_model=Project,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[write_limit("update")],
    summary="Rename a project",
    description="409 version_conflict when If-Match is outdated; 409 project_in_trash.",
)
def update_project(
    project_id: uuid.UUID,
    body: ProjectUpdate,
    user: CurrentUser,
    db: DbSession,
    response: Response,
    if_match: IfMatch = None,
) -> Project:
    expected = parse_if_match(if_match)
    project = projects_service.get_owned_project(db, user, project_id)
    projects_service.check_version(project, expected)
    projects_service.rename_project(db, project, name=body.name)
    db.commit()
    return project_response(response, project)


@router.delete(
    "/{project_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[write_limit("delete")],
    summary="Move a project to the trash, or delete it permanently",
    description="Without permanent: moves the project to the trash (idempotent). With "
    "permanent=true: deletes a project already in the trash with its operations and "
    "versions (409 project_not_in_trash otherwise).",
)
def delete_project(
    project_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    permanent: bool = False,
    if_match: IfMatch = None,
) -> Response:
    expected = parse_if_match(if_match)
    project = projects_service.get_owned_project(db, user, project_id)
    projects_service.check_version(project, expected)
    if permanent:
        projects_service.delete_permanently(db, project)
    else:
        projects_service.move_to_trash(db, project)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/{project_id}/restore",
    response_model=Project,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[write_limit("restore")],
    summary="Restore a project from the trash",
)
def restore_project(
    project_id: uuid.UUID, user: CurrentUser, db: DbSession, response: Response
) -> Project:
    project = projects_service.get_owned_project(db, user, project_id)
    projects_service.restore_from_trash(db, project)
    db.commit()
    return project_response(response, project)


@router.post(
    "/{project_id}/duplicate",
    status_code=status.HTTP_201_CREATED,
    response_model=Project,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[write_limit("duplicate")],
    summary="Duplicate a project with its history and versions",
)
def duplicate_project(
    project_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    response: Response,
    body: ProjectDuplicate | None = None,
) -> Project:
    project = projects_service.get_owned_project(db, user, project_id)
    copy = projects_service.duplicate_project(db, project, name=body.name if body else None)
    db.commit()
    return project_response(response, copy)


# --- Operations --------------------------------------------------------------


@router.post(
    "/{project_id}/operations",
    status_code=status.HTTP_201_CREATED,
    response_model=ProjectOperation,
    responses={**OPERATION_REPLAYED, **error_responses(401, 404, 409, 422, 429)},
    dependencies=[operation_limit("operations_append")],
    summary="Append an operation",
    description="base_sequence must equal the project's head_sequence, otherwise 409 "
    "sequence_conflict with the current head_sequence in the error body. Re-sending a "
    "client_operation_id returns the stored operation with 200. Registered photo.*, video.* "
    "and audio.* types (GET /api/v1/projects/operation-types) have validated parameters, "
    "stored normalized: 422 invalid_operation_parameters (with details), "
    "unknown_operation_type for another type of these namespaces, media_not_found, "
    "media_not_an_image, media_not_a_video, media_not_audio or media_not_ready for a "
    "referenced media, time_outside_media when a known media duration does not contain a "
    "time point, clip_not_found, clip_already_exists, time_outside_clip, too_many_clips, "
    "region_not_found, too_many_regions. Other namespaces accept any JSON object.",
)
def append_operation(
    project_id: uuid.UUID,
    body: ProjectOperationCreate,
    user: CurrentUser,
    db: DbSession,
    response: Response,
) -> ProjectOperation:
    project = projects_service.get_owned_project(db, user, project_id)
    operation, created = operations_service.append_operation(
        db,
        project,
        type=body.type,
        parameters=body.parameters,
        base_sequence=body.base_sequence,
        client_operation_id=body.client_operation_id,
        author_device=body.author_device,
    )
    db.commit()
    if not created:
        response.status_code = status.HTTP_200_OK
    return ProjectOperation.model_validate(operation)


@router.get(
    "/{project_id}/operations",
    response_model=ProjectOperationPage,
    responses=error_responses(401, 404, 429),
    dependencies=[read_limit("operations_list")],
    summary="List operations",
    description="Operations with a sequence above after_sequence, in sequence order.",
)
def list_operations(
    project_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    after_sequence: Annotated[int, Query(ge=0, le=operations_service.MAX_SEQUENCE)] = 0,
    limit: Limit = 50,
    cursor: Cursor = None,
) -> ProjectOperationPage:
    project = projects_service.get_owned_project(db, user, project_id)
    items, next_cursor = operations_service.list_operations(
        db, project, after_sequence=after_sequence, limit=limit, cursor=cursor
    )
    return ProjectOperationPage(
        items=[ProjectOperation.model_validate(item) for item in items], next_cursor=next_cursor
    )


@router.post(
    "/{project_id}/operations/undo",
    status_code=status.HTTP_201_CREATED,
    response_model=ProjectOperation,
    responses={**OPERATION_REPLAYED, **error_responses(401, 404, 409, 429)},
    dependencies=[operation_limit("operations_undo")],
    summary="Undo the last operation",
    description='Appends a "history.revert" operation whose to_sequence is the state before '
    "the most recent effective edit; repeated undos walk further back. History is never "
    "rewritten. 409 nothing_to_undo when no effective edit remains.",
)
def undo_operation(
    project_id: uuid.UUID,
    body: ProjectHistoryRevert,
    user: CurrentUser,
    db: DbSession,
    response: Response,
) -> ProjectOperation:
    project = projects_service.get_owned_project(db, user, project_id)
    operation, created = operations_service.undo(
        db,
        project,
        base_sequence=body.base_sequence,
        client_operation_id=body.client_operation_id,
        author_device=body.author_device,
    )
    db.commit()
    if not created:
        response.status_code = status.HTTP_200_OK
    return ProjectOperation.model_validate(operation)


@router.post(
    "/{project_id}/operations/redo",
    status_code=status.HTTP_201_CREATED,
    response_model=ProjectOperation,
    responses={**OPERATION_REPLAYED, **error_responses(401, 404, 409, 429)},
    dependencies=[operation_limit("operations_redo")],
    summary="Redo the last undone edit",
    description='Appends a "history.revert" operation back to the most recently undone state. '
    "Possible only while no new edit (or version restore) followed the undos, otherwise 409 "
    "nothing_to_redo.",
)
def redo_operation(
    project_id: uuid.UUID,
    body: ProjectHistoryRevert,
    user: CurrentUser,
    db: DbSession,
    response: Response,
) -> ProjectOperation:
    project = projects_service.get_owned_project(db, user, project_id)
    operation, created = operations_service.redo(
        db,
        project,
        base_sequence=body.base_sequence,
        client_operation_id=body.client_operation_id,
        author_device=body.author_device,
    )
    db.commit()
    if not created:
        response.status_code = status.HTTP_200_OK
    return ProjectOperation.model_validate(operation)


# --- Versions ----------------------------------------------------------------


@router.post(
    "/{project_id}/versions",
    status_code=status.HTTP_201_CREATED,
    response_model=ProjectVersion,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[write_limit("versions_create")],
    summary="Create a named version at the current head",
)
def create_version(
    project_id: uuid.UUID, body: ProjectVersionCreate, user: CurrentUser, db: DbSession
) -> ProjectVersion:
    project = projects_service.get_owned_project(db, user, project_id)
    version = projects_service.create_version(db, project, name=body.name)
    db.commit()
    return ProjectVersion.model_validate(version)


@router.get(
    "/{project_id}/versions",
    response_model=ProjectVersionPage,
    responses=error_responses(401, 404, 429),
    dependencies=[read_limit("versions_list")],
    summary="List named versions",
    description="Newest first, then by id.",
)
def list_versions(
    project_id: uuid.UUID,
    user: CurrentUser,
    db: DbSession,
    limit: Limit = 50,
    cursor: Cursor = None,
) -> ProjectVersionPage:
    project = projects_service.get_owned_project(db, user, project_id)
    items, next_cursor = projects_service.list_versions(db, project, limit=limit, cursor=cursor)
    return ProjectVersionPage(
        items=[ProjectVersion.model_validate(item) for item in items], next_cursor=next_cursor
    )


@router.post(
    "/{project_id}/versions/{version_id}/restore",
    status_code=status.HTTP_201_CREATED,
    response_model=ProjectOperation,
    responses={**OPERATION_REPLAYED, **error_responses(401, 404, 409, 429)},
    dependencies=[write_limit("versions_restore")],
    summary="Restore a named version",
    description='Appends a "history.revert" operation with {"to_sequence": version.sequence, '
    '"version_id": version.id}. A restore always clears redo, even when it lands on the '
    "state an undo would reach; undo then continues from the restored state.",
)
def restore_version(
    project_id: uuid.UUID,
    version_id: uuid.UUID,
    body: ProjectHistoryRevert,
    user: CurrentUser,
    db: DbSession,
    response: Response,
) -> ProjectOperation:
    project = projects_service.get_owned_project(db, user, project_id)
    version = projects_service.get_version(db, project, version_id)
    operation, created = operations_service.restore_version(
        db,
        project,
        version,
        base_sequence=body.base_sequence,
        client_operation_id=body.client_operation_id,
        author_device=body.author_device,
    )
    db.commit()
    if not created:
        response.status_code = status.HTTP_200_OK
    return ProjectOperation.model_validate(operation)


@router.delete(
    "/{project_id}/versions/{version_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    response_class=Response,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[write_limit("versions_delete")],
    summary="Delete a named version",
    description="The operations are kept: only the name pointing into the history goes.",
)
def delete_version(
    project_id: uuid.UUID, version_id: uuid.UUID, user: CurrentUser, db: DbSession
) -> Response:
    project = projects_service.get_owned_project(db, user, project_id)
    version = projects_service.get_version(db, project, version_id)
    projects_service.delete_version(db, project, version)
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# --- Photo edit state --------------------------------------------------------


@router.get(
    "/{project_id}/photo-state",
    response_model=PhotoState,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[read_limit("photo_state")],
    summary="Get the photo edit state",
    description="The non-destructive photo edit state at the head: the log replayed with "
    "undo, redo and version restore applied (only effective edits count). Photo operations "
    "carry absolute values; the last one written wins for each field. 409 "
    "not_a_photo_project for projects of another kind. Contract version: schema_version.",
)
def get_photo_state(project_id: uuid.UUID, user: CurrentUser, db: DbSession) -> PhotoState:
    project = projects_service.get_owned_project(db, user, project_id)
    return photo_service.photo_state(db, project)


# --- Video and audio states --------------------------------------------------


@router.get(
    "/{project_id}/video-state",
    response_model=VideoState,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[read_limit("video_state")],
    summary="Get the video timeline state",
    description="The timeline at the head: the log replayed with undo, redo and version "
    "restore applied (only effective edits count). Clips are named by client-generated "
    "clip ids; video operations carry absolute values. Times in milliseconds; the server "
    "never decodes media, so a clip whose out point is null (the end of a media of unknown "
    "duration) has a null duration. 409 not_a_video_project unless the project kind is "
    "video or mixed. Contract version: schema_version.",
)
def get_video_state(project_id: uuid.UUID, user: CurrentUser, db: DbSession) -> VideoState:
    project = projects_service.get_owned_project(db, user, project_id)
    return video_service.video_state(db, project)


@router.get(
    "/{project_id}/audio-state",
    response_model=AudioState,
    responses=error_responses(401, 404, 409, 429),
    dependencies=[read_limit("audio_state")],
    summary="Get the audio edit state",
    description="The audio edit state at the head (source, gain, fades, trim, regions): the "
    "log replayed with undo, redo and version restore applied. Audio operations carry "
    "absolute values; the last one written wins for each field. Times in milliseconds of "
    "the source. 409 not_an_audio_project unless the project kind is audio or mixed. "
    "Contract version: schema_version.",
)
def get_audio_state(project_id: uuid.UUID, user: CurrentUser, db: DbSession) -> AudioState:
    project = projects_service.get_owned_project(db, user, project_id)
    return audio_service.audio_state(db, project)
