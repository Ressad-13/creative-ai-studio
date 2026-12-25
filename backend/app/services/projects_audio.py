"""Audio edit state of a project (audio studio foundation, contract v1).

The state is computed by replaying the log with the same resolution as undo,
redo and version restore (operations.analyze_history): only the effective
edits count, in order. Each registered audio operation sets the fields it
carries (absolute values, app/schemas/operations_audio.py); regions are named
by a client-generated region_id. An operation that cannot apply (removal of
an unknown region, stored before validation) is listed in ignored_sequences.

Before an operation is appended, ``check_audio_operation`` checks it against
the state at the head (source media, region existence, time ranges). The server
never decodes media: times are checked against Media.duration_ms of the
current source only when it is known.
"""

from __future__ import annotations

import uuid
from typing import Any

from pydantic import BaseModel, ValidationError
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.projects import Project
from app.schemas.operations_audio import (
    AUDIO_OPERATION_TYPES,
    MAX_CLIPS,
    MAX_REGIONS,
    MAX_TRACKS,
    AudioClipRemoveParameters,
    AudioClipSetParameters,
    AudioClipState,
    AudioFadeState,
    AudioMasterParameters,
    AudioMasterState,
    AudioRegionRemoveParameters,
    AudioRegionSetParameters,
    AudioRegionState,
    AudioSourceParameters,
    AudioState,
    AudioTrackEffectsParameters,
    AudioTrackEffectsState,
    AudioTrackRemoveParameters,
    AudioTrackSetParameters,
    AudioTrackState,
    AudioTrimParameters,
    AudioTrimState,
)
from app.services.operations import analyze_history, load_log
from app.services.operations_types import (
    AUDIO_CONTENT_TYPE_PREFIX,
    check_end_within_media,
    check_media,
    check_within_media,
    media_duration_ms,
    parameter_error,
    parse_parameters,
)

AUDIO_KINDS = frozenset({"audio", "mixed"})


def not_an_audio_project() -> ApiError:
    return ApiError(
        409,
        "not_an_audio_project",
        "L'état audio n'existe que pour les projets audio ou mixtes.",
    )


def _empty() -> dict[str, Any]:
    return {
        "source_media_id": None,
        "gain_db": 0.0,
        "fade": {},
        "trim": {},
        "regions": {},
        "tracks": {},
        "effects": {},
        "clips": {},
        "master": {},
    }


def _apply(state: dict[str, Any], type: str, p: Any) -> bool:
    """Apply one validated operation to ``state``; False if it cannot apply."""
    if type == "audio.source":
        state["source_media_id"] = p.media_id
    elif type == "audio.gain":
        state["gain_db"] = p.gain_db
    elif type == "audio.fade":
        state["fade"].update(p.model_dump(exclude_unset=True))
    elif type == "audio.trim":
        state["trim"] = {"in_ms": p.in_ms, "out_ms": p.out_ms}
    elif type == "audio.region_set":
        regions = state["regions"]
        if p.region_id not in regions and len(regions) >= MAX_REGIONS:
            return False
        regions[p.region_id] = {"start_ms": p.start_ms, "end_ms": p.end_ms, "label": p.label}
    elif type == "audio.region_remove":
        if state["regions"].pop(p.region_id, None) is None:
            return False
    elif type in _MIX_APPLY:
        return _MIX_APPLY[type](state, p)
    return True


def _track_set(state: dict[str, Any], p: AudioTrackSetParameters) -> bool:
    tracks = state["tracks"]
    if p.track_id not in tracks and len(tracks) >= MAX_TRACKS:
        return False
    tracks[p.track_id] = p.model_dump(exclude={"track_id"})
    return True


def _track_remove(state: dict[str, Any], p: AudioTrackRemoveParameters) -> bool:
    if state["tracks"].pop(p.track_id, None) is None:
        return False
    state["effects"].pop(p.track_id, None)
    state["clips"] = {
        clip_id: clip for clip_id, clip in state["clips"].items() if clip["track_id"] != p.track_id
    }
    return True


def _clip_set(state: dict[str, Any], p: AudioClipSetParameters) -> bool:
    clips = state["clips"]
    if p.track_id not in state["tracks"]:
        return False
    if p.clip_id not in clips and len(clips) >= MAX_CLIPS:
        return False
    clips[p.clip_id] = p.model_dump(exclude={"clip_id"})
    return True


def _clip_remove(state: dict[str, Any], p: AudioClipRemoveParameters) -> bool:
    return state["clips"].pop(p.clip_id, None) is not None


def _track_effects(state: dict[str, Any], p: AudioTrackEffectsParameters) -> bool:
    if p.track_id not in state["tracks"]:
        return False
    state["effects"][p.track_id] = p.model_dump(exclude={"track_id"})
    return True


def _master(state: dict[str, Any], p: AudioMasterParameters) -> bool:
    state["master"] = p.model_dump()
    return True


_MIX_APPLY: dict[str, Any] = {
    "audio.track_set": _track_set,
    "audio.track_remove": _track_remove,
    "audio.clip_set": _clip_set,
    "audio.clip_remove": _clip_remove,
    "audio.track_effects": _track_effects,
    "audio.master": _master,
}


def replay_audio(log: list[Any]) -> tuple[dict[str, Any], list[int], list[int]]:
    """The raw state of a complete log, with the applied and ignored effective sequences."""
    by_sequence = {row.sequence: row for row in log}
    state = _empty()
    applied: list[int] = []
    ignored: list[int] = []
    for sequence in analyze_history(log).effective():
        row = by_sequence[sequence]
        if row.type not in AUDIO_OPERATION_TYPES or not isinstance(row.parameters, dict):
            ignored.append(sequence)
            continue
        try:
            parameters = parse_parameters(row.type, row.parameters)
        except ValidationError:
            ignored.append(sequence)  # stored before validation existed
            continue
        (applied if _apply(state, row.type, parameters) else ignored).append(sequence)
    return state, applied, ignored


def replay_audio_state(log: list[Any]) -> dict[str, Any]:
    state, applied, ignored = replay_audio(log)
    regions = [
        AudioRegionState(region_id=region_id, **region)
        for region_id, region in state["regions"].items()
    ]
    regions.sort(key=lambda r: (r.start_ms, str(r.region_id)))
    tracks = [
        AudioTrackState(
            track_id=track_id,
            effects=AudioTrackEffectsState(**state["effects"].get(track_id, {})),
            **track,
        )
        for track_id, track in state["tracks"].items()
    ]
    tracks.sort(key=lambda t: (t.position, str(t.track_id)))
    clips = [AudioClipState(clip_id=clip_id, **clip) for clip_id, clip in state["clips"].items()]
    clips.sort(key=lambda c: (c.start_ms, str(c.clip_id)))
    return {
        "source_media_id": state["source_media_id"],
        "gain_db": state["gain_db"],
        "fade": AudioFadeState(**state["fade"]),
        "trim": AudioTrimState(**state["trim"]),
        "regions": regions,
        "tracks": tracks,
        "clips": clips,
        "master": AudioMasterState(**state["master"]),
        "applied_sequences": applied,
        "ignored_sequences": ignored,
    }


def audio_state(db: Session, project: Project) -> AudioState:
    """The state at the project's head; 409 not_an_audio_project for other kinds."""
    if project.kind not in AUDIO_KINDS:
        raise not_an_audio_project()
    head = project.head_sequence
    log = load_log(db, project, head)
    return AudioState(project_id=project.id, head_sequence=head, **replay_audio_state(log))


# --- Checks before an append -------------------------------------------------


def check_audio_operation(db: Session, project: Project, type: str, model: BaseModel) -> None:
    """ApiError 422 unless the operation applies to the state at the head."""
    if isinstance(model, AudioSourceParameters):
        check_media(
            db,
            project,
            model.media_id,
            content_type_prefix=AUDIO_CONTENT_TYPE_PREFIX,
            wrong_type_code="media_not_audio",
            wrong_type_message="Le média n'est pas un fichier audio.",
        )
        return
    if not isinstance(
        model,
        AudioTrimParameters
        | AudioRegionSetParameters
        | AudioRegionRemoveParameters
        | AudioTrackSetParameters
        | AudioTrackRemoveParameters
        | AudioClipSetParameters
        | AudioClipRemoveParameters
        | AudioTrackEffectsParameters,
    ):
        return  # gain, fade and master do not depend on the state
    state, _, _ = replay_audio(load_log(db, project, project.head_sequence))
    if isinstance(
        model,
        AudioTrackSetParameters
        | AudioTrackRemoveParameters
        | AudioClipSetParameters
        | AudioClipRemoveParameters
        | AudioTrackEffectsParameters,
    ):
        _check_mix_operation(db, project, state, model)
        return
    regions: dict[uuid.UUID, Any] = state["regions"]
    if isinstance(model, AudioRegionRemoveParameters):
        if model.region_id not in regions:
            raise parameter_error("region_not_found", "La région n'existe pas.", "region_id")
        return
    duration = media_duration_ms(db, project, state["source_media_id"])
    if isinstance(model, AudioTrimParameters):
        check_within_media("in_ms", model.in_ms, duration)
        check_end_within_media("out_ms", model.out_ms, duration)
        return
    if model.region_id not in regions and len(regions) >= MAX_REGIONS:
        raise ApiError(
            422,
            "too_many_regions",
            f"Un projet audio contient au maximum {MAX_REGIONS} régions.",
            max_regions=MAX_REGIONS,
        )
    check_within_media("start_ms", model.start_ms, duration)
    check_end_within_media("end_ms", model.end_ms, duration)


def _track_not_found() -> ApiError:
    return parameter_error("track_not_found", "La piste n'existe pas.", "track_id")


def _check_mix_operation(db: Session, project: Project, state: dict[str, Any], model: Any) -> None:
    tracks: dict[uuid.UUID, Any] = state["tracks"]
    clips: dict[uuid.UUID, Any] = state["clips"]
    if isinstance(model, AudioTrackSetParameters):
        if model.track_id not in tracks and len(tracks) >= MAX_TRACKS:
            raise ApiError(
                422,
                "too_many_tracks",
                f"Un projet audio contient au maximum {MAX_TRACKS} pistes.",
                max_tracks=MAX_TRACKS,
            )
        return
    if isinstance(model, AudioTrackRemoveParameters | AudioTrackEffectsParameters):
        if model.track_id not in tracks:
            raise _track_not_found()
        return
    if isinstance(model, AudioClipRemoveParameters):
        if model.clip_id not in clips:
            raise parameter_error("clip_not_found", "Le clip n'existe pas.", "clip_id")
        return
    # audio.clip_set
    if model.track_id not in tracks:
        raise _track_not_found()
    if model.clip_id not in clips and len(clips) >= MAX_CLIPS:
        raise ApiError(
            422,
            "too_many_clips",
            f"Un projet audio contient au maximum {MAX_CLIPS} clips.",
            max_clips=MAX_CLIPS,
        )
    media = check_media(
        db,
        project,
        model.media_id,
        content_type_prefix=AUDIO_CONTENT_TYPE_PREFIX,
        wrong_type_code="media_not_audio",
        wrong_type_message="Le média n'est pas un fichier audio.",
    )
    check_within_media("in_ms", model.in_ms, media.duration_ms)
    check_end_within_media("out_ms", model.out_ms, media.duration_ms)
