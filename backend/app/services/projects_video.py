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
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ApiError
from app.models.media import Media
from app.models.projects import Project
from app.schemas.operations_video import (
    MAX_CLIPS,
    MAX_TEXTS,
    TEXT_DEFAULTS,
    TRACK_COUNT,
    VIDEO_OPERATION_TYPES,
    VideoClipAddParameters,
    VideoClipMoveParameters,
    VideoClipSplitParameters,
    VideoClipState,
    VideoClipTrimParameters,
    VideoState,
    VideoSubtitlesImportParameters,
    VideoTextAddParameters,
    VideoTextState,
    VideoTrackState,
    is_audio_track,
    keyframe_value,
)
from app.services.operations import analyze_history, load_log
from app.services.operations_types import (
    AUDIO_CONTENT_TYPE_PREFIX,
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
Texts = dict[uuid.UUID, dict[str, Any]]
Tracks = dict[int, dict[str, Any]]
KEYFRAME_PROPERTIES = ("opacity", "scale", "x", "y")
CLIP_TYPES = frozenset(
    {
        "video.clip_add",
        "video.clip_trim",
        "video.clip_move",
        "video.clip_split",
        "video.clip_remove",
        "video.clip_volume",
        "video.clip_transition",
        "video.clip_effects",
        "video.clip_look",
        "video.clip_keyframes",
    }
)


class Timeline:
    """The replayed timeline: clips, track settings and text layers."""

    def __init__(self) -> None:
        self.clips: Clips = {}
        self.texts: Texts = {}
        self.tracks: Tracks = {}


def _new_clip(p: Any) -> dict[str, Any]:
    return {
        "media_id": p.media_id,
        "track": p.track,
        "start_ms": p.start_ms,
        "in_ms": p.in_ms,
        "out_ms": p.out_ms,
        "gain_db": 0.0,
        "muted": False,
        "transition_in": None,
        "transition_out": None,
        "effects": {"brightness": 0, "contrast": 0, "saturation": 0, "temperature": 0},
        "look": {"name": None, "size": 0, "data": None, "intensity": 100.0},
        "keyframes": {name: [] for name in KEYFRAME_PROPERTIES},
    }


def _split_keyframes(
    keyframes: list[dict[str, Any]], offset: int
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Keyframes of the parts before and after a cut ``offset`` ms after the clip's
    start: each part keeps its keyframes (the second shifted to its own start)
    and gets one at the cut with the interpolated value when needed, so that the
    animation continues across the cut (an eased segment becomes linear there)."""
    if not keyframes:
        return [], []
    at_cut = keyframe_value(keyframes, offset)
    before = [dict(k) for k in keyframes if k["at_ms"] <= offset]
    after = [{**k, "at_ms": k["at_ms"] - offset} for k in keyframes if k["at_ms"] >= offset]
    if not before or before[-1]["at_ms"] != offset:
        if any(k["at_ms"] > offset for k in keyframes):
            before.append({"at_ms": offset, "value": at_cut, "easing": "linear"})
    if not after or after[0]["at_ms"] != 0:
        if any(k["at_ms"] < offset for k in keyframes):
            after.insert(0, {"at_ms": 0, "value": at_cut, "easing": "linear"})
    return before, after


def not_a_video_project() -> ApiError:
    return ApiError(
        409,
        "not_a_video_project",
        "L'état vidéo n'existe que pour les projets vidéo ou mixtes.",
    )


def _apply(timeline: Timeline, type: str, p: Any) -> bool:
    """Apply one validated operation to ``timeline``; False if it cannot apply
    (and then nothing changed)."""
    if type in CLIP_TYPES:
        return _apply_clip(timeline.clips, type, p)
    if type == "video.track_set":
        settings = timeline.tracks.setdefault(p.track, {})
        settings.update(p.model_dump(exclude_unset=True, exclude={"track"}))
        return True
    return _apply_text(timeline.texts, type, p)


def _apply_clip(clips: Clips, type: str, p: Any) -> bool:
    if type == "video.clip_add":
        if p.clip_id in clips or len(clips) >= MAX_CLIPS:
            return False
        clips[p.clip_id] = _new_clip(p)
        return True
    clip = clips.get(p.clip_id)
    if clip is None:
        return False
    if type == "video.clip_split":
        if p.new_clip_id in clips or len(clips) >= MAX_CLIPS:
            return False
        if not _inside(clip, p.at_ms):
            return False
        offset = p.at_ms - clip["in_ms"]
        keyframes_before: dict[str, list[dict[str, Any]]] = {}
        keyframes_after: dict[str, list[dict[str, Any]]] = {}
        for name, items in clip["keyframes"].items():
            keyframes_before[name], keyframes_after[name] = _split_keyframes(items, offset)
        clips[p.new_clip_id] = {
            **clip,
            "start_ms": clip["start_ms"] + offset,
            "in_ms": p.at_ms,
            "transition_in": None,
            "effects": dict(clip["effects"]),
            "look": dict(clip["look"]),
            "keyframes": keyframes_after,
        }
        clip["out_ms"] = p.at_ms
        clip["transition_out"] = None
        clip["keyframes"] = keyframes_before
        return True
    if type == "video.clip_remove":
        del clips[p.clip_id]
        return True
    if type == "video.clip_transition":
        value = None if p.kind == "none" else {"kind": p.kind, "duration_ms": p.duration_ms}
        clip[f"transition_{p.edge}"] = value
        return True
    if type == "video.clip_effects":
        clip["effects"] = {
            **clip["effects"],
            **p.model_dump(exclude_unset=True, exclude={"clip_id"}),
        }
        return True
    if type == "video.clip_look":
        values = p.model_dump(exclude_unset=True, exclude={"clip_id"})
        look = dict(clip["look"])
        if "lut" in values:
            look.update(values.pop("lut") or {"name": None, "size": 0, "data": None})
        look.update(values)
        clip["look"] = look
        return True
    if type == "video.clip_keyframes":
        clip["keyframes"] = {
            **clip["keyframes"],
            p.property: [k.model_dump() for k in p.keyframes],
        }
        return True
    clip.update(p.model_dump(exclude_unset=True, exclude={"clip_id"}))
    return True


def _new_text(p: Any, kind: str) -> dict[str, Any]:
    text = {"kind": kind, **TEXT_DEFAULTS[kind]}
    text.update(p.model_dump(exclude_unset=True, exclude={"text_id", "kind"}))
    return text


def _apply_text(texts: Texts, type: str, p: Any) -> bool:
    if type == "video.text_add":
        if p.text_id in texts or len(texts) >= MAX_TEXTS:
            return False
        texts[p.text_id] = _new_text(p, p.kind)
        return True
    if type == "video.subtitles_import":
        kept = {k: v for k, v in texts.items() if v["kind"] != "subtitle"} if p.replace else texts
        if any(item.text_id in kept for item in p.items):
            return False
        if len(kept) + len(p.items) > MAX_TEXTS:
            return False
        if p.replace:
            texts.clear()
            texts.update(kept)
        for item in p.items:
            texts[item.text_id] = _new_text(item, "subtitle")
        return True
    text = texts.get(p.text_id)
    if text is None:
        return False
    if type == "video.text_remove":
        del texts[p.text_id]
        return True
    text.update(p.model_dump(exclude_unset=True, exclude={"text_id"}))
    return True


def _inside(clip: dict[str, Any], at_ms: int) -> bool:
    return clip["in_ms"] < at_ms and (clip["out_ms"] is None or at_ms < clip["out_ms"])


def replay_video_timeline(log: list[Any]) -> tuple[Timeline, list[int], list[int]]:
    """The timeline of a complete log (rows with sequence, type, parameters), with
    the applied and ignored effective sequences."""
    by_sequence = {row.sequence: row for row in log}
    timeline = Timeline()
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
        (applied if _apply(timeline, row.type, parameters) else ignored).append(sequence)
    return timeline, applied, ignored


def replay_video_clips(log: list[Any]) -> tuple[Clips, list[int], list[int]]:
    """The clips of a complete log, with the applied and ignored effective sequences."""
    timeline, applied, ignored = replay_video_timeline(log)
    return timeline.clips, applied, ignored


def replay_video_state(
    log: list[Any], media_kinds: dict[uuid.UUID, str] | None = None
) -> dict[str, Any]:
    timeline, applied, ignored = replay_video_timeline(log)
    kinds = media_kinds or {}
    items = []
    for clip_id, clip in timeline.clips.items():
        length = None if clip["out_ms"] is None else clip["out_ms"] - clip["in_ms"]
        items.append(
            VideoClipState(
                clip_id=clip_id,
                duration_ms=length,
                end_ms=None if length is None else clip["start_ms"] + length,
                media_kind=kinds.get(clip["media_id"]),
                **clip,
            )
        )
    items.sort(key=lambda c: (c.track, c.start_ms, str(c.clip_id)))
    texts = [
        VideoTextState(text_id=text_id, end_ms=text["start_ms"] + text["duration_ms"], **text)
        for text_id, text in timeline.texts.items()
    ]
    texts.sort(key=lambda t: (t.start_ms, str(t.text_id)))
    tracks = [
        VideoTrackState(
            track=index,
            kind="audio" if is_audio_track(index) else "video",
            **timeline.tracks.get(index, {}),
        )
        for index in range(TRACK_COUNT)
    ]
    ends = [c.end_ms for c in items]
    duration = None if None in ends else max([*ends, *(t.end_ms for t in texts)], default=0)
    return {
        "clips": items,
        "tracks": tracks,
        "texts": texts,
        "duration_ms": duration,
        "applied_sequences": applied,
        "ignored_sequences": ignored,
    }


def _media_kinds(db: Session, project: Project, log: list[Any]) -> dict[uuid.UUID, str]:
    """Kind (video / audio) of the media named by clip_add operations, read-only."""
    ids: set[uuid.UUID] = set()
    for row in log:
        if row.type == "video.clip_add" and isinstance(row.parameters, dict):
            try:
                ids.add(uuid.UUID(str(row.parameters.get("media_id"))))
            except ValueError:
                continue
    if not ids:
        return {}
    rows = db.execute(
        select(Media.id, Media.content_type).where(
            Media.id.in_(ids), Media.owner_id == project.owner_id
        )
    )
    kinds: dict[uuid.UUID, str] = {}
    for media_id, content_type in rows:
        kind = content_type.lower().split("/", 1)[0]
        if kind in ("video", "audio"):
            kinds[media_id] = kind
    return kinds


def video_state(db: Session, project: Project) -> VideoState:
    """The timeline at the project's head; 409 not_a_video_project for other kinds."""
    if project.kind not in VIDEO_KINDS:
        raise not_a_video_project()
    head = project.head_sequence
    log = load_log(db, project, head)
    return VideoState(
        project_id=project.id,
        head_sequence=head,
        **replay_video_state(log, _media_kinds(db, project, log)),
    )


# --- Checks before an append -------------------------------------------------


def _clip_not_found(field: str = "clip_id") -> ApiError:
    return parameter_error("clip_not_found", "Le clip n'est pas sur la timeline.", field)


def _clip_exists(field: str) -> ApiError:
    return parameter_error(
        "clip_already_exists", "Un clip avec cet identifiant est déjà sur la timeline.", field
    )


def _too_many_clips() -> ApiError:
    return ApiError(
        422,
        "too_many_clips",
        f"Une timeline contient au maximum {MAX_CLIPS} clips.",
        max_clips=MAX_CLIPS,
    )


def _too_many_texts() -> ApiError:
    return ApiError(
        422,
        "too_many_texts",
        f"Une timeline contient au maximum {MAX_TEXTS} textes.",
        max_texts=MAX_TEXTS,
    )


def _media_content_type(db: Session, project: Project, media_id: uuid.UUID) -> str | None:
    return db.scalar(
        select(Media.content_type).where(Media.id == media_id, Media.owner_id == project.owner_id)
    )


def _audio_on_video_track() -> ApiError:
    return parameter_error(
        "audio_on_video_track",
        "Un média audio va uniquement sur une piste audio (8 à 15).",
        "track",
    )


def _check_clip_media(db: Session, project: Project, model: VideoClipAddParameters) -> Media:
    """Video tracks take video media; audio tracks take audio or video media (sound only)."""
    content_type = (_media_content_type(db, project, model.media_id) or "").lower()
    audio_media = content_type.startswith(AUDIO_CONTENT_TYPE_PREFIX)
    if is_audio_track(model.track):
        return check_media(
            db,
            project,
            model.media_id,
            content_type_prefix=AUDIO_CONTENT_TYPE_PREFIX
            if audio_media
            else VIDEO_CONTENT_TYPE_PREFIX,
            wrong_type_code="media_not_a_video",
            wrong_type_message="Le média n'est ni une vidéo ni un fichier audio.",
        )
    return check_media(
        db,
        project,
        model.media_id,
        content_type_prefix=VIDEO_CONTENT_TYPE_PREFIX,
        wrong_type_code="media_not_a_video",
        wrong_type_message=(
            "Le média n'est pas une vidéo (un fichier audio va sur une piste audio, 8 à 15)."
        )
        if audio_media
        else "Le média n'est pas une vidéo.",
    )


def check_video_operation(db: Session, project: Project, type: str, model: BaseModel) -> None:
    """ApiError 422 unless the operation applies to the timeline at the head."""
    timeline, _, _ = replay_video_timeline(load_log(db, project, project.head_sequence))
    clips = timeline.clips
    p: Any = model
    if type == "video.track_set":
        return
    if type.startswith("video.text_") or type == "video.subtitles_import":
        _check_text_operation(timeline.texts, type, model)
        return
    if isinstance(model, VideoClipAddParameters):
        if model.clip_id in clips:
            raise _clip_exists("clip_id")
        if len(clips) >= MAX_CLIPS:
            raise _too_many_clips()
        media = _check_clip_media(db, project, model)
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
    elif isinstance(model, VideoClipMoveParameters):
        if "track" in model.model_fields_set and not is_audio_track(model.track):
            content_type = (_media_content_type(db, project, clip["media_id"]) or "").lower()
            if content_type.startswith(AUDIO_CONTENT_TYPE_PREFIX):
                raise _audio_on_video_track()
    elif isinstance(model, VideoClipSplitParameters):
        if model.new_clip_id in clips:
            raise _clip_exists("new_clip_id")
        if len(clips) >= MAX_CLIPS:
            raise _too_many_clips()
        duration = media_duration_ms(db, project, clip["media_id"])
        if not _inside(clip, model.at_ms):
            raise parameter_error(
                "time_outside_clip",
                (
                    "at_ms doit être strictement entre le point d'entrée et le point de sortie du "
                    "clip."
                ),
                "at_ms",
            )
        check_within_media("at_ms", model.at_ms, duration)


def _check_text_operation(texts: Texts, type: str, model: BaseModel) -> None:
    if isinstance(model, VideoTextAddParameters):
        if model.text_id in texts:
            raise parameter_error(
                "text_already_exists", "Un texte avec cet identifiant existe déjà.", "text_id"
            )
        if len(texts) >= MAX_TEXTS:
            raise _too_many_texts()
        return
    if isinstance(model, VideoSubtitlesImportParameters):
        kept = (
            {k for k, v in texts.items() if v["kind"] != "subtitle"}
            if model.replace
            else set(texts)
        )
        if any(item.text_id in kept for item in model.items):
            raise parameter_error(
                "text_already_exists", "Un texte avec cet identifiant existe déjà.", "items"
            )
        if len(kept) + len(model.items) > MAX_TEXTS:
            raise _too_many_texts()
        return
    if getattr(model, "text_id", None) not in texts:
        raise parameter_error("text_not_found", "Le texte n'existe pas.", "text_id")
