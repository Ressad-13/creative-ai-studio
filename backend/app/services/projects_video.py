"""Video timeline state of a project (video studio foundation, contract v1).

The state is computed by replaying the log with the same resolution as undo,
redo and version restore (operations.analyze_history): only the effective
edits count, in order. Each registered video operation names its clip by a
client-generated clip_id and carries absolute values
(app/schemas/operations_video.py). An operation that cannot apply (unknown
clip, clip id already used, stored before validation) is listed in
ignored_sequences and changes nothing.

Before an operation is appended, ``check_video_operation`` checks it against
the timeline at the head (clip existence, media, time ranges). The server never
decodes media: time points are checked against Media.duration_ms only when it
is known.
"""

from __future__ import annotations

import uuid
from typing import Any

from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.projects import Project
from app.schemas.operations_video import (
    MAX_CLIPS,
    VIDEO_OPERATION_TYPES,
    VideoClipAddParameters,
    VideoClipSplitParameters,
    VideoClipState,
    VideoClipTrimParameters,
    VideoState,
)
from app.services.operations import analyze_history, load_log
from app.services.operations_types import (
    VIDEO_CONTENT_TYPE_PREFIX,
    check_end_within_media,
    check_media,
    check_within_media,
    media_duration_ms,
    parameter_error,
    parse_parameters,
)

VIDEO_KINDS = frozenset({"video", "mixed"})

Clips = dict[uuid.UUID, dict[str, Any]]


def not_a_video_project() -> ApiError:
    return ApiError(
        409,
        "not_a_video_project",
        "The video state exists only for projects of kind video or mixed.",
    )


def _apply(clips: Clips, type: str, p: Any) -> bool:
    """Apply one validated operation to ``clips``; False if it cannot apply."""
    if type == "video.clip_add":
        if p.clip_id in clips or len(clips) >= MAX_CLIPS:
            return False
        clips[p.clip_id] = {
            "media_id": p.media_id,
            "track": p.track,
            "start_ms": p.start_ms,
            "in_ms": p.in_ms,
            "out_ms": p.out_ms,
            "gain_db": 0.0,
            "muted": False,
        }
        return True
    clip = clips.get(p.clip_id)
    if clip is None:
        return False
    if type == "video.clip_split":
        if p.new_clip_id in clips or len(clips) >= MAX_CLIPS:
            return False
        if not _inside(clip, p.at_ms):
            return False
        clips[p.new_clip_id] = {
            **clip,
            "start_ms": clip["start_ms"] + (p.at_ms - clip["in_ms"]),
            "in_ms": p.at_ms,
        }
        clip["out_ms"] = p.at_ms
        return True
    if type == "video.clip_remove":
        del clips[p.clip_id]
        return True
    clip.update(p.model_dump(exclude_unset=True, exclude={"clip_id"}))
    return True


def _inside(clip: dict[str, Any], at_ms: int) -> bool:
    return clip["in_ms"] < at_ms and (clip["out_ms"] is None or at_ms < clip["out_ms"])


def replay_video_clips(log: list[Any]) -> tuple[Clips, list[int], list[int]]:
    """The clips of a complete log (rows with sequence, type, parameters), with the
    applied and ignored effective sequences."""
    by_sequence = {row.sequence: row for row in log}
    clips: Clips = {}
    applied: list[int] = []
    ignored: list[int] = []
    for sequence in analyze_history(log).effective():
        row = by_sequence[sequence]
        if row.type not in VIDEO_OPERATION_TYPES or not isinstance(row.parameters, dict):
            ignored.append(sequence)
            continue
        try:
            parameters = parse_parameters(row.type, row.parameters)
        except ValidationError:
            ignored.append(sequence)  # stored before validation existed
            continue
        (applied if _apply(clips, row.type, parameters) else ignored).append(sequence)
    return clips, applied, ignored


def replay_video_state(log: list[Any]) -> dict[str, Any]:
    clips, applied, ignored = replay_video_clips(log)
    items = []
    for clip_id, clip in clips.items():
        length = None if clip["out_ms"] is None else clip["out_ms"] - clip["in_ms"]
        items.append(
            VideoClipState(
                clip_id=clip_id,
                duration_ms=length,
                end_ms=None if length is None else clip["start_ms"] + length,
                **clip,
            )
        )
    items.sort(key=lambda c: (c.track, c.start_ms, str(c.clip_id)))
    ends = [c.end_ms for c in items]
    duration = None if None in ends else max(ends, default=0)
    return {
        "clips": items,
        "duration_ms": duration,
        "applied_sequences": applied,
        "ignored_sequences": ignored,
    }


def video_state(db: Session, project: Project) -> VideoState:
    """The timeline at the project's head; 409 not_a_video_project for other kinds."""
    if project.kind not in VIDEO_KINDS:
        raise not_a_video_project()
    head = project.head_sequence
    log = load_log(db, project, head)
    return VideoState(project_id=project.id, head_sequence=head, **replay_video_state(log))


# --- Checks before an append -------------------------------------------------


def _clip_not_found(field: str = "clip_id") -> ApiError:
    return parameter_error("clip_not_found", "The clip is not on the timeline.", field)


def _clip_exists(field: str) -> ApiError:
    return parameter_error(
        "clip_already_exists", "A clip with this id is already on the timeline.", field
    )


def _too_many_clips() -> ApiError:
    return ApiError(
        422,
        "too_many_clips",
        f"A timeline holds at most {MAX_CLIPS} clips.",
        max_clips=MAX_CLIPS,
    )


def check_video_operation(db: Session, project: Project, type: str, model: BaseModel) -> None:
    """ApiError 422 unless the operation applies to the timeline at the head."""
    clips, _, _ = replay_video_clips(load_log(db, project, project.head_sequence))
    p: Any = model
    if isinstance(model, VideoClipAddParameters):
        if model.clip_id in clips:
            raise _clip_exists("clip_id")
        if len(clips) >= MAX_CLIPS:
            raise _too_many_clips()
        media = check_media(
            db,
            project,
            model.media_id,
            content_type_prefix=VIDEO_CONTENT_TYPE_PREFIX,
            wrong_type_code="media_not_a_video",
            wrong_type_message="The media is not a video.",
        )
        check_within_media("in_ms", model.in_ms, media.duration_ms)
        check_end_within_media("out_ms", model.out_ms, media.duration_ms)
        return
    clip = clips.get(p.clip_id)
    if clip is None:
        raise _clip_not_found()
    if isinstance(model, VideoClipTrimParameters):
        duration = media_duration_ms(db, project, clip["media_id"])
        check_within_media("in_ms", model.in_ms, duration)
        check_end_within_media("out_ms", model.out_ms, duration)
    elif isinstance(model, VideoClipSplitParameters):
        if model.new_clip_id in clips:
            raise _clip_exists("new_clip_id")
        if len(clips) >= MAX_CLIPS:
            raise _too_many_clips()
        duration = media_duration_ms(db, project, clip["media_id"])
        if not _inside(clip, model.at_ms):
            raise parameter_error(
                "time_outside_clip",
                "at_ms must lie strictly between the clip's in and out points.",
                "at_ms",
            )
        check_within_media("at_ms", model.at_ms, duration)
