"""Capture real API responses from the backend as test samples for the Swift client.

The samples are produced by the real FastAPI application (backend/app) with an empty
SQLite database and a temporary media directory, through its test client: nothing is
written by hand. Run from the repository root with the backend virtual environment:

    backend/.venv/bin/python ios/CreativeAIStudioAPI/Scripts/capture_samples.py

It rewrites ios/CreativeAIStudioAPI/Tests/CreativeAIStudioClientTests/Samples/: one file
per response (the body exactly as sent) and manifest.json (method, path template,
status, content type). Identifiers, tokens and dates differ at each run.
"""

from __future__ import annotations

import hashlib
import io
import json
import sys
import tempfile
import uuid
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "ios/CreativeAIStudioAPI/Tests/CreativeAIStudioClientTests/Samples"
sys.path.insert(0, str(ROOT / "backend"))

from fastapi.testclient import TestClient  # noqa: E402
from PIL import Image  # noqa: E402

from app.core.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402


def png_bytes() -> bytes:
    output = io.BytesIO()
    Image.new("RGB", (64, 48), (200, 30, 30)).save(output, "PNG")
    return output.getvalue()


def capture_photo(capture, headers: dict[str, str], media_id: str) -> None:
    """Photo studio samples on a separate photo project (after the others, so the earlier
    samples do not change): validated photo.* operations, photo state, undo and redo."""
    project = capture(
        "photo_project_created",
        "POST",
        "/api/v1/projects",
        "/api/v1/projects",
        json={"name": "Photo studio", "kind": "photo"},
        headers=headers,
    ).json()
    pid = project["id"]
    operations = f"/api/v1/projects/{pid}/operations"
    template = "/api/v1/projects/{project_id}/operations"
    head = 0

    def append(name: str, type_: str, parameters: dict, base: int | None = None):
        return capture(
            name,
            "POST",
            template,
            operations,
            json={
                "type": type_,
                "parameters": parameters,
                "base_sequence": head if base is None else base,
                "client_operation_id": str(uuid.uuid4()),
                "author_device": "iPhone",
            },
            headers=headers,
        )

    def revert(name: str, action: str):
        return capture(
            name,
            "POST",
            f"{template}/{action}",
            f"{operations}/{action}",
            json={"base_sequence": head, "client_operation_id": str(uuid.uuid4())},
            headers=headers,
        )

    revert("photo_nothing_to_undo", "undo")
    edits = [
        ("photo_adjust_created", "photo.adjust", {"exposure": 0.7, "contrast": 12}),
        (
            "photo_crop_created",
            "photo.crop",
            {"x": 0.1, "y": 0.2, "width": 0.8, "height": 0.6, "aspect_ratio": "4:3"},
        ),
        ("photo_rotate_created", "photo.rotate", {"quarter_turns": 1, "angle": -2.5}),
        ("photo_flip_created", "photo.flip", {"horizontal": True}),
    ]
    for name, type_, parameters in edits:
        head = append(name, type_, parameters).json()["sequence"]
    append("photo_sequence_conflict", "photo.adjust", {"exposure": 1}, base=0)
    append("photo_invalid_parameters", "photo.adjust", {"exposure": 9})
    append("photo_source_media_not_ready", "photo.source", {"media_id": media_id})
    state_template = "/api/v1/projects/{project_id}/photo-state"
    state_url = f"/api/v1/projects/{pid}/photo-state"
    capture("photo_state", "GET", state_template, state_url, headers=headers)
    head = revert("photo_undo_created", "undo").json()["sequence"]
    capture("photo_state_after_undo", "GET", state_template, state_url, headers=headers)
    head = revert("photo_redo_created", "redo").json()["sequence"]
    revert("photo_nothing_to_redo", "redo")
    capture(
        "photo_state_not_a_photo_project",
        "GET",
        state_template,
        state_url.replace(pid, capture_mixed_project(capture, headers)),
        headers=headers,
    )


def insert_ready_media(database, owner_id: str, content_type: str, duration_ms: int) -> str:
    """A ready video or audio media row. The server never decodes video or audio (it keeps
    the original and the client decodes it), so, like the backend's own tests
    (backend/tests/test_operations_video.py), the row is inserted directly; every response
    captured below is still produced by the real application."""
    from app.models.media import Media

    with database.sessions() as db:
        media = Media(
            owner_id=uuid.UUID(owner_id),
            filename="clip.mp4" if content_type.startswith("video/") else "voice.m4a",
            content_type=content_type,
            size_bytes=10,
            checksum_sha256="0" * 64,
            status="ready",
            storage_key=f"samples/{uuid.uuid4()}",
            duration_ms=duration_ms,
        )
        db.add(media)
        db.commit()
        return str(media.id)


def capture_studios(
    capture, headers: dict[str, str], database, owner_id: str, image_id: str
) -> None:
    """Video and audio studio samples, the operation catalog, generation without an engine
    and the download link of a media (after the photo samples, so they do not change)."""
    capture(
        "operation_catalog",
        "GET",
        "/api/v1/projects/operation-types",
        "/api/v1/projects/operation-types",
        headers=headers,
    )
    capture(
        "media_download_link",
        "GET",
        "/api/v1/media/{media_id}/download",
        f"/api/v1/media/{image_id}/download",
        headers=headers,
    )

    def project(name: str, kind: str) -> str:
        return capture(
            name,
            "POST",
            "/api/v1/projects",
            "/api/v1/projects",
            json={"name": kind, "kind": kind},
            headers=headers,
        ).json()["id"]

    def append(pid: str, name: str, type_: str, parameters: dict, base: int) -> int:
        response = capture(
            name,
            "POST",
            "/api/v1/projects/{project_id}/operations",
            f"/api/v1/projects/{pid}/operations",
            json={
                "type": type_,
                "parameters": parameters,
                "base_sequence": base,
                "client_operation_id": str(uuid.uuid4()),
                "author_device": "iPhone",
            },
            headers=headers,
        )
        return response.json().get("sequence", base)

    video_template = "/api/v1/projects/{project_id}/video-state"
    vid = project("video_project_created", "video")
    capture(
        "video_state_empty",
        "GET",
        video_template,
        f"/api/v1/projects/{vid}/video-state",
        headers=headers,
    )
    video_media = insert_ready_media(database, owner_id, "video/mp4", 10_000)
    clip, second = str(uuid.uuid4()), str(uuid.uuid4())
    head = append(
        vid,
        "video_clip_add_created",
        "video.clip_add",
        {"clip_id": clip, "media_id": video_media, "track": 0, "start_ms": 0},
        0,
    )
    head = append(
        vid,
        "video_clip_trim_created",
        "video.clip_trim",
        {"clip_id": clip, "in_ms": 1000, "out_ms": 9000},
        head,
    )
    head = append(
        vid,
        "video_clip_split_created",
        "video.clip_split",
        {"clip_id": clip, "at_ms": 4000, "new_clip_id": second},
        head,
    )
    head = append(
        vid,
        "video_clip_volume_created",
        "video.clip_volume",
        {"clip_id": second, "gain_db": -6.5, "muted": False},
        head,
    )
    append(vid, "video_clip_not_found", "video.clip_remove", {"clip_id": str(uuid.uuid4())}, head)
    append(
        vid,
        "video_time_outside_media",
        "video.clip_trim",
        {"clip_id": clip, "in_ms": 0, "out_ms": 20_000},
        head,
    )
    capture(
        "video_state", "GET", video_template, f"/api/v1/projects/{vid}/video-state", headers=headers
    )

    audio_template = "/api/v1/projects/{project_id}/audio-state"
    aid = project("audio_project_created", "audio")
    audio_media = insert_ready_media(database, owner_id, "audio/mp4", 60_000)
    region = str(uuid.uuid4())
    head = append(aid, "audio_source_created", "audio.source", {"media_id": audio_media}, 0)
    head = append(aid, "audio_gain_created", "audio.gain", {"gain_db": 3.5}, head)
    head = append(aid, "audio_fade_created", "audio.fade", {"fade_in_ms": 500}, head)
    head = append(aid, "audio_trim_created", "audio.trim", {"in_ms": 2000, "out_ms": None}, head)
    head = append(
        aid,
        "audio_region_set_created",
        "audio.region_set",
        {"region_id": region, "start_ms": 5000, "end_ms": 9000, "label": " Intro "},
        head,
    )
    append(
        aid, "audio_region_not_found", "audio.region_remove", {"region_id": str(uuid.uuid4())}, head
    )
    capture(
        "audio_state", "GET", audio_template, f"/api/v1/projects/{aid}/audio-state", headers=headers
    )
    capture(
        "video_state_not_a_video_project",
        "GET",
        video_template,
        f"/api/v1/projects/{aid}/video-state",
        headers=headers,
    )
    capture(
        "audio_state_not_an_audio_project",
        "GET",
        audio_template,
        f"/api/v1/projects/{vid}/audio-state",
        headers=headers,
    )

    capture(
        "generation_engines",
        "GET",
        "/api/v1/generations/engines",
        "/api/v1/generations/engines",
        headers=headers,
    )
    capture(
        "generation_list",
        "GET",
        "/api/v1/generations",
        "/api/v1/generations?limit=10",
        headers=headers,
    )
    capture(
        "generation_engine_unavailable",
        "POST",
        "/api/v1/generations",
        "/api/v1/generations",
        json={"kind": "image", "prompt": "A lighthouse at dusk"},
        headers={**headers, "Idempotency-Key": str(uuid.uuid4())},
    )


def capture_mixed_project(capture, headers: dict[str, str]) -> str:
    return capture(
        "mixed_project_created",
        "POST",
        "/api/v1/projects",
        "/api/v1/projects",
        json={"name": "Mixed", "kind": "mixed"},
        headers=headers,
    ).json()["id"]


def main() -> None:
    manifest: list[dict[str, object]] = []
    with tempfile.TemporaryDirectory() as tmp:
        settings = Settings(
            _env_file=None,  # type: ignore[call-arg]
            app_env="test",
            database_url=f"sqlite:///{tmp}/samples.db",
            redis_url=None,
            media_storage_path=Path(tmp) / "media",
            secret_key="samples-secret-key-0123456789abcdef0123456789",  # noqa: S106 (throwaway)
            public_api_url="http://127.0.0.1:8000",
        )
        app = create_app(settings)
        app.state.database.create_all()
        api = TestClient(app)

        def capture(name: str, method: str, template: str, url: str, **kwargs):
            response = api.request(method, url, **kwargs)
            (OUT / f"{name}.json").write_bytes(response.content)
            manifest.append(
                {
                    "name": name,
                    "method": method,
                    "path": template,
                    "status": response.status_code,
                    "content_type": response.headers.get("content-type"),
                }
            )
            return response

        OUT.mkdir(parents=True, exist_ok=True)
        for old in OUT.glob("*.json"):
            old.unlink()

        email = f"samples-{uuid.uuid4().hex[:8]}@example.com"
        password = "correct horse battery"  # noqa: S105 (throwaway test account)
        capture(
            "account_created",
            "POST",
            "/api/v1/accounts",
            "/api/v1/accounts",
            json={"email": email, "password": password, "display_name": "Sample"},
        )
        capture(
            "account_email_taken",
            "POST",
            "/api/v1/accounts",
            "/api/v1/accounts",
            json={"email": email, "password": password},
        )
        capture(
            "account_validation_error",
            "POST",
            "/api/v1/accounts",
            "/api/v1/accounts",
            json={"email": email, "password": "short"},
        )
        capture(
            "sign_in_invalid_credentials",
            "POST",
            "/api/v1/auth/sessions",
            "/api/v1/auth/sessions",
            json={"email": email, "password": "wrong password!"},
        )
        tokens = capture(
            "sign_in",
            "POST",
            "/api/v1/auth/sessions",
            "/api/v1/auth/sessions",
            json={"email": email, "password": password},
        ).json()
        first_refresh = tokens["refresh_token"]
        tokens = capture(
            "refresh",
            "POST",
            "/api/v1/auth/refresh",
            "/api/v1/auth/refresh",
            json={"refresh_token": first_refresh},
        ).json()
        capture(
            "refresh_reused",
            "POST",
            "/api/v1/auth/refresh",
            "/api/v1/auth/refresh",
            json={"refresh_token": first_refresh},
        )
        headers = {"Authorization": f"Bearer {tokens['access_token']}"}
        capture(
            "me_unauthorized",
            "GET",
            "/api/v1/accounts/me",
            "/api/v1/accounts/me",
            headers={"Authorization": "Bearer expired-or-unknown"},
        )
        capture("me", "GET", "/api/v1/accounts/me", "/api/v1/accounts/me", headers=headers)

        project = capture(
            "project_created",
            "POST",
            "/api/v1/projects",
            "/api/v1/projects",
            json={"name": "Trip to Lisbon", "kind": "photo"},
            headers=headers,
        ).json()
        pid = project["id"]
        capture(
            "project_list",
            "GET",
            "/api/v1/projects",
            "/api/v1/projects?limit=10",
            headers=headers,
        )
        capture(
            "project_renamed",
            "PATCH",
            "/api/v1/projects/{project_id}",
            f"/api/v1/projects/{pid}",
            json={"name": "Lisbon"},
            headers={**headers, "If-Match": str(project["version"])},
        )
        capture(
            "project_version_conflict",
            "PATCH",
            "/api/v1/projects/{project_id}",
            f"/api/v1/projects/{pid}",
            json={"name": "Porto"},
            headers={**headers, "If-Match": str(project["version"])},
        )
        capture(
            "project_not_found",
            "GET",
            "/api/v1/projects/{project_id}",
            f"/api/v1/projects/{uuid.uuid4()}",
            headers=headers,
        )
        capture(
            "operation_created",
            "POST",
            "/api/v1/projects/{project_id}/operations",
            f"/api/v1/projects/{pid}/operations",
            json={
                "type": "photo.adjust_exposure",
                "parameters": {"ev": 0.5},
                "base_sequence": 0,
                "client_operation_id": str(uuid.uuid4()),
                "author_device": "iPhone",
            },
            headers=headers,
        )
        capture(
            "operation_list",
            "GET",
            "/api/v1/projects/{project_id}/operations",
            f"/api/v1/projects/{pid}/operations",
            headers=headers,
        )

        data = png_bytes()
        created = capture(
            "media_created",
            "POST",
            "/api/v1/media",
            "/api/v1/media",
            json={
                "filename": "photo.png",
                "content_type": "image/png",
                "size_bytes": len(data),
                "checksum_sha256": hashlib.sha256(data).hexdigest(),
                "project_id": pid,
            },
            headers=headers,
        ).json()
        mid = created["media"]["id"]
        upload = urlsplit(created["upload"]["url"])
        upload_path = f"{upload.path}?{upload.query}"
        half = len(data) // 2
        capture(
            "media_chunk_uploaded",
            "PUT",
            "/api/v1/media/{media_id}/content",
            upload_path,
            content=data[:half],
            headers={"Content-Range": f"bytes 0-{half - 1}/{len(data)}"},
        )
        capture(
            "media_offset_mismatch",
            "PUT",
            "/api/v1/media/{media_id}/content",
            upload_path,
            content=data[:half],
            headers={"Content-Range": f"bytes 0-{half - 1}/{len(data)}"},
        )
        capture(
            "media_upload_status",
            "GET",
            "/api/v1/media/{media_id}/upload-status",
            f"/api/v1/media/{mid}/upload-status",
            headers=headers,
        )
        capture(
            "media_last_chunk_uploaded",
            "PUT",
            "/api/v1/media/{media_id}/content",
            upload_path,
            content=data[half:],
            headers={"Content-Range": f"bytes {half}-{len(data) - 1}/{len(data)}"},
        )
        completed = capture(
            "media_completed",
            "POST",
            "/api/v1/media/{media_id}/complete",
            f"/api/v1/media/{mid}/complete",
            headers=headers,
        ).json()
        capture("media_list", "GET", "/api/v1/media", "/api/v1/media?limit=10", headers=headers)
        capture(
            "job",
            "GET",
            "/api/v1/jobs/{job_id}",
            f"/api/v1/jobs/{completed['job_id']}",
            headers=headers,
        )
        capture(
            "media_unsupported_type",
            "POST",
            "/api/v1/media",
            "/api/v1/media",
            json={
                "filename": "tool.exe",
                "content_type": "application/x-msdownload",
                "size_bytes": 10,
                "checksum_sha256": "0" * 64,
            },
            headers=headers,
        )
        capture_photo(capture, headers, mid)
        owner_id = api.get("/api/v1/accounts/me", headers=headers).json()["id"]
        capture_studios(capture, headers, app.state.database, owner_id, mid)

    (OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"{len(manifest)} samples written to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
