"""Stage 1B completion criterion (ROADMAP.md), end to end through the HTTP API.

"A test client can create an account, authenticate, create a project, upload a
large media file, list it and download it again through the API, and cannot
reach another user's resources."

Everything goes through the real endpoints. The only direct calls are the job
worker's ``run_once`` (the worker is a separate process in production) and
read-only database and storage checks of what account deletion leaves behind.
Runs on SQLite and, with TEST_POSTGRES_URL, on PostgreSQL.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import random
import uuid
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from PIL import Image
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.database import Base
from app.models import load_all_models
from app.models.projects import Project, ProjectOperation, ProjectVersion
from app.services.accounts_email import KIND_EMAIL_VERIFICATION, MemoryOutbox
from app.services.accounts_passwords import PasswordHasher
from app.workers.jobs import run_once

PASSWORD = "a long and correct passphrase"
CHUNK = 1024 * 1024  # Any chunk size is accepted; 1 MiB gives several chunks.


# --- Helpers ---------------------------------------------------------------------


def large_jpeg(min_bytes: int = 3 * 1024 * 1024) -> bytes:
    """A real JPEG of several MiB (deterministic noise does not compress)."""
    rng = random.Random(1234)  # noqa: S311 (test data, not a secret)
    width, height = 2048, 1536
    image = Image.frombytes("RGB", (width, height), rng.randbytes(width * height * 3))
    output = io.BytesIO()
    image.save(output, "JPEG", quality=95)
    data = output.getvalue()
    assert len(data) >= min_bytes, len(data)
    return data


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def local(url: str) -> str:
    """Path and query of an absolute signed URL, for the test client."""
    parts = urlsplit(url)
    return f"{parts.path}?{parts.query}"


def bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def token_from_link(body: str) -> str:
    link = next(word for word in body.split() if "token=" in word)
    return parse_qs(urlsplit(link).query)["token"][0]


def assert_error(response, status: int, code: str | None = None) -> dict:
    assert response.status_code == status, response.text
    error = response.json()["error"]
    assert isinstance(error["code"], str) and isinstance(error["message"], str)
    if code is not None:
        assert error["code"] == code, error
    return error


def register(api: TestClient, outbox: MemoryOutbox, email: str) -> dict[str, str]:
    """Sign up, verify the email through the outbox, sign in; returns bearer headers."""
    response = api.post("/api/v1/accounts", json={"email": email, "password": PASSWORD})
    assert response.status_code == 201, response.text
    assert response.json()["email_verified"] is False

    message = outbox.last(email, KIND_EMAIL_VERIFICATION)
    assert message is not None
    token = token_from_link(message.body)
    assert token == message.token
    response = api.post("/api/v1/accounts/email-verification", json={"token": token})
    assert response.status_code == 204, response.text

    response = api.post("/api/v1/auth/sessions", json={"email": email, "password": PASSWORD})
    assert response.status_code == 201, response.text
    tokens = response.json()
    assert tokens["token_type"] == "bearer"
    assert tokens["account"]["email_verified"] is True
    return bearer(tokens["access_token"])


def disconnect_mid_chunk(app: FastAPI, upload_url: str, body: bytes, total: int, start: int):
    """Send part of a chunk then drop the connection (raw ASGI messages)."""
    url = urlsplit(upload_url)
    half = len(body) // 2
    messages = [
        {"type": "http.request", "body": body[: half // 2], "more_body": True},
        {"type": "http.request", "body": body[half // 2 : half], "more_body": True},
        {"type": "http.disconnect"},
    ]
    sent: list[dict] = []

    async def receive():
        if messages:
            return messages.pop(0)
        await asyncio.sleep(3600)  # pragma: no cover - never reached

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": "PUT",
        "scheme": "http",
        "path": url.path,
        "raw_path": url.path.encode(),
        "query_string": url.query.encode(),
        "root_path": "",
        "headers": [
            (b"host", b"testserver"),
            (b"content-range", f"bytes {start}-{start + len(body) - 1}/{total}".encode()),
        ],
        "client": ("127.0.0.1", 50000),
        "server": ("testserver", 80),
    }
    asyncio.run(app(scope, receive, send))
    return half


def put_chunk(api: TestClient, url: str, data: bytes, start: int, total: int):
    return api.put(
        local(url),
        content=data,
        headers={"Content-Range": f"bytes {start}-{start + len(data) - 1}/{total}"},
    )


def user_tables():
    """Every table with a foreign key to users.id, and that column."""
    load_all_models()
    for table in Base.metadata.sorted_tables:
        for column in table.columns:
            if any(fk.target_fullname == "users.id" for fk in column.foreign_keys):
                yield table, column


def rows_of(db: Session, user_id: uuid.UUID) -> dict[str, int]:
    """Rows owned by a user, directly (FK to users) or through one of their projects."""
    counts = {}
    for table, column in user_tables():
        counts[table.name] = db.scalar(
            select(func.count()).select_from(table).where(column == user_id)
        )
    users = Base.metadata.tables["users"]
    counts["users"] = db.scalar(
        select(func.count()).select_from(users).where(users.c.id == user_id)
    )
    projects = select(Project.id).where(Project.owner_id == user_id)
    for model in (ProjectOperation, ProjectVersion):
        counts[model.__tablename__] = db.scalar(
            select(func.count()).select_from(model).where(model.project_id.in_(projects))
        )
    return counts


def stored_files(root: Path, user_id: uuid.UUID) -> list[Path]:
    folder = root / "media" / user_id.hex
    return sorted(p for p in folder.rglob("*") if p.is_file()) if folder.exists() else []


@pytest.fixture
def outbox(app: FastAPI) -> MemoryOutbox:
    app.state.password_hasher = PasswordHasher.insecure_for_tests()
    box = MemoryOutbox()
    app.state.accounts_email_sender = box
    return box


@pytest.fixture
def client(app: FastAPI, outbox: MemoryOutbox) -> TestClient:
    return TestClient(app)


# --- The criterion -----------------------------------------------------------------


def upload_large_media(app, api, headers, project_id: str, data: bytes) -> dict:
    """Chunked upload with a real interruption and a resume; returns the complete body."""
    total = len(data)
    response = api.post(
        "/api/v1/media",
        json={
            "filename": "Holiday photo.jpg",
            "content_type": "image/jpeg",
            "size_bytes": total,
            "checksum_sha256": sha256(data),
            "project_id": project_id,
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    created = response.json()
    media_id = created["media"]["id"]
    assert created["media"]["status"] == "pending_upload"
    assert created["upload"]["method"] == "PUT"
    url = created["upload"]["url"]

    # First chunk.
    assert put_chunk(api, url, data[:CHUNK], 0, total).json() == {"received_bytes": CHUNK}

    # Second chunk: the connection drops halfway; the received bytes are kept.
    kept = disconnect_mid_chunk(app, url, data[CHUNK : 2 * CHUNK], total, CHUNK)
    response = api.get(f"/api/v1/media/{media_id}/upload-status", headers=headers)
    assert response.status_code == 200, response.text
    resumed = response.json()
    assert resumed["received_bytes"] == CHUNK + kept
    assert resumed["size_bytes"] == total

    # A client that lost track and resends from an old offset is told where to resume.
    error = assert_error(put_chunk(api, url, data[:CHUNK], 0, total), 409, "offset_mismatch")
    assert error["received_bytes"] == CHUNK + kept

    # Completing too early is refused.
    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert_error(response, 409, "upload_incomplete")

    # Resume with the fresh signed URL, in chunks, up to the end.
    url = resumed["upload"]["url"]
    position = resumed["received_bytes"]
    while position < total:
        chunk = data[position : position + CHUNK]
        response = put_chunk(api, url, chunk, position, total)
        assert response.status_code == 200, response.text
        position += len(chunk)
        assert response.json() == {"received_bytes": position}

    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 202, response.text
    completed = response.json()
    assert completed["media"]["status"] == "processing"
    assert completed["media"]["received_bytes"] == total
    return completed


def test_stage_1b_completion_criterion(app, client, outbox, settings, db_session) -> None:
    api = client
    data = large_jpeg()
    total = len(data)

    # 1. Account, email verification through the outbox, sign-in.
    ada = register(api, outbox, "ada@example.com")
    me = api.get("/api/v1/accounts/me", headers=ada).json()
    ada_id = uuid.UUID(me["id"])
    assert me["email_verified"] is True

    # 2. A project.
    response = api.post("/api/v1/projects", json={"name": "Lisbon", "kind": "photo"}, headers=ada)
    assert response.status_code == 201, response.text
    project = response.json()
    project_id = project["id"]

    # 3. A large media file: chunks, interruption, resume, checksum verified at completion.
    completed = upload_large_media(app, api, ada, project_id, data)
    media_id = completed["media"]["id"]
    job_id = completed["job_id"]

    # 4. The worker processes the thumbnail job.
    outcome = run_once(app.state.database, settings)
    assert outcome is not None and str(outcome[0]) == job_id and outcome[1] == "succeeded"
    job = api.get(f"/api/v1/jobs/{job_id}", headers=ada).json()
    assert job["status"] == "succeeded" and job["progress"] == 100
    media = api.get(f"/api/v1/media/{media_id}", headers=ada).json()
    assert media["status"] == "ready"
    assert media["thumbnail_available"] is True
    assert (media["width"], media["height"]) == (2048, 1536)
    assert media["checksum_sha256"] == sha256(data)

    # 5. Listed, alone and in its project.
    for query in ("", f"?project_id={project_id}"):
        listed = api.get(f"/api/v1/media{query}", headers=ada).json()
        assert [item["id"] for item in listed["items"]] == [media_id]
        assert listed["next_cursor"] is None

    # 6. Downloaded again through a signed URL: whole file, then ranges.
    response = api.get(f"/api/v1/media/{media_id}/download", headers=ada)
    assert response.status_code == 200, response.text
    file_url = local(response.json()["url"])
    response = api.get(file_url)
    assert response.status_code == 200
    assert response.content == data
    assert response.headers["content-type"] == "image/jpeg"
    assert response.headers["content-length"] == str(total)
    assert sha256(response.content) == sha256(data)

    response = api.get(file_url, headers={"Range": "bytes=1000-1999"})
    assert response.status_code == 206
    assert response.content == data[1000:2000]
    assert response.headers["content-range"] == f"bytes 1000-1999/{total}"
    response = api.get(file_url, headers={"Range": f"bytes={total - 4096}-"})
    assert response.status_code == 206 and response.content == data[-4096:]
    response = api.get(file_url, headers={"Range": "bytes=-777"})
    assert response.status_code == 206 and response.content == data[-777:]
    assert_error(api.get(file_url, headers={"Range": f"bytes={total}-"}), 416)

    thumbnail = api.get(f"/api/v1/media/{media_id}/thumbnail", headers=ada).json()
    response = api.get(local(thumbnail["url"]))
    assert response.status_code == 200 and response.content.startswith(b"\xff\xd8\xff")

    # 7. Operations, undo, a named version.
    base = f"/api/v1/projects/{project_id}"
    for sequence, ev in enumerate((0.3, -0.2, 0.7)):
        response = api.post(
            f"{base}/operations",
            json={
                "type": "photo.adjust_exposure",
                "parameters": {"ev": ev, "media_id": media_id},
                "base_sequence": sequence,
                "client_operation_id": str(uuid.uuid4()),
            },
            headers=ada,
        )
        assert response.status_code == 201, response.text
        assert response.json()["sequence"] == sequence + 1
    response = api.post(
        f"{base}/operations/undo",
        json={"base_sequence": 3, "client_operation_id": str(uuid.uuid4())},
        headers=ada,
    )
    assert response.status_code == 201, response.text
    undo = response.json()
    assert undo["type"] == "history.revert" and undo["parameters"] == {"to_sequence": 2}
    response = api.post(f"{base}/versions", json={"name": "First edit"}, headers=ada)
    assert response.status_code == 201, response.text
    version = response.json()
    assert version["sequence"] == 4
    project = api.get(base, headers=ada).json()
    assert project["head_sequence"] == 4
    operations = api.get(f"{base}/operations", headers=ada).json()["items"]
    assert [op["sequence"] for op in operations] == [1, 2, 3, 4]
    versions = api.get(f"{base}/versions", headers=ada).json()["items"]
    assert [v["id"] for v in versions] == [version["id"]]

    # 8. A second user reaches none of it.
    bob = register(api, outbox, "bob@example.com")
    bob_id = uuid.UUID(api.get("/api/v1/accounts/me", headers=bob).json()["id"])
    assert_isolated(api, bob, project_id, version["id"], media_id, job_id, file_url)
    for path in ("/api/v1/projects", "/api/v1/media", f"/api/v1/media?project_id={project_id}"):
        assert api.get(path, headers=bob).json()["items"] == []
    # Bob's own signed URLs are bound to Bob's media: re-pointed at Ada's, they fail
    # exactly like a URL for a media that does not exist.
    assert_signed_urls_are_bound(app, api, bob, media_id)

    # Ada's resources are untouched by Bob's attempts.
    assert api.get(base, headers=ada).json()["version"] == project["version"]
    assert api.get(f"{base}/operations", headers=ada).json()["items"] == operations
    assert api.get(f"/api/v1/media/{media_id}", headers=ada).json()["status"] == "ready"
    assert api.get(file_url).content == data

    # 9. Account deletion removes every row of Ada's (and keeps Bob's).
    before = rows_of(db_session, ada_id)
    assert all(before[name] > 0 for name in ("users", "projects", "media", "jobs")), before
    assert before["project_operations"] == 4 and before["project_versions"] == 1
    bob_before = rows_of(db_session, bob_id)

    response = api.post("/api/v1/accounts/me/deletion", json={"password": PASSWORD}, headers=ada)
    assert response.status_code == 204, response.text

    db_session.expire_all()
    assert set(rows_of(db_session, ada_id).values()) == {0}, rows_of(db_session, ada_id)
    assert rows_of(db_session, bob_id) == bob_before
    assert_error(api.get("/api/v1/accounts/me", headers=ada), 401, "unauthorized")
    # A signed URL handed out before the deletion no longer serves anything.
    assert_error(api.get(file_url), 404, "not_found")
    response = api.post(
        "/api/v1/auth/sessions", json={"email": "ada@example.com", "password": PASSWORD}
    )
    assert_error(response, 401, "invalid_credentials")


def assert_isolated(api, headers, project_id, version_id, media_id, job_id, file_url) -> None:
    """Every endpoint taking one of Ada's ids answers Bob 404, as for an unknown id."""
    revert = {"base_sequence": 4, "client_operation_id": str(uuid.uuid4())}
    operation = {
        "type": "photo.crop",
        "parameters": {},
        "base_sequence": 4,
        "client_operation_id": str(uuid.uuid4()),
    }
    p, v, m, j = project_id, version_id, media_id, job_id
    requests = [
        ("GET", f"/api/v1/projects/{p}", None),
        ("PATCH", f"/api/v1/projects/{p}", {"name": "Mine now"}),
        ("POST", f"/api/v1/projects/{p}/restore", None),
        ("POST", f"/api/v1/projects/{p}/duplicate", {"name": "Copy"}),
        ("GET", f"/api/v1/projects/{p}/operations", None),
        ("POST", f"/api/v1/projects/{p}/operations", operation),
        ("POST", f"/api/v1/projects/{p}/operations/undo", revert),
        ("POST", f"/api/v1/projects/{p}/operations/redo", revert),
        ("GET", f"/api/v1/projects/{p}/versions", None),
        ("POST", f"/api/v1/projects/{p}/versions", {"name": "Mine"}),
        ("POST", f"/api/v1/projects/{p}/versions/{v}/restore", revert),
        ("DELETE", f"/api/v1/projects/{p}/versions/{v}", None),
        ("DELETE", f"/api/v1/projects/{p}", None),
        ("DELETE", f"/api/v1/projects/{p}?permanent=true", None),
        ("GET", f"/api/v1/media/{m}", None),
        ("GET", f"/api/v1/media/{m}/upload-status", None),
        ("POST", f"/api/v1/media/{m}/complete", None),
        ("GET", f"/api/v1/media/{m}/download", None),
        ("GET", f"/api/v1/media/{m}/thumbnail", None),
        ("DELETE", f"/api/v1/media/{m}", None),
        ("GET", f"/api/v1/jobs/{j}", None),
        ("POST", f"/api/v1/jobs/{j}/cancel", None),
    ]
    unknown = str(uuid.uuid4())
    for method, path, body in requests:
        response = api.request(method, path, json=body, headers=headers)
        assert response.status_code == 404, (method, path, response.text)
        error = response.json()["error"]
        # Same answer as for an id that does not exist at all.
        twin = api.request(
            method,
            path.replace(p, unknown).replace(m, unknown).replace(j, unknown).replace(v, unknown),
            json=body,
            headers=headers,
        )
        assert twin.status_code == 404, (method, path, twin.text)
        assert twin.json()["error"]["code"] == error["code"], (method, path)
    # Media cannot be attached to Ada's project either.
    response = api.post(
        "/api/v1/media",
        json={
            "filename": "x.jpg",
            "content_type": "image/jpeg",
            "size_bytes": 10,
            "checksum_sha256": "0" * 64,
            "project_id": project_id,
        },
        headers=headers,
    )
    assert_error(response, 404, "project_not_found")


def assert_signed_urls_are_bound(app, api, headers, other_media_id: str) -> None:
    data = b"\xff\xd8\xff" + bytes(61)  # passes the signature check; never processed
    response = api.post(
        "/api/v1/media",
        json={
            "filename": "bob.jpg",
            "content_type": "image/jpeg",
            "size_bytes": len(data),
            "checksum_sha256": sha256(data),
        },
        headers=headers,
    )
    assert response.status_code == 201, response.text
    own = response.json()
    own_id = own["media"]["id"]
    upload = local(own["upload"]["url"])
    assert api.put(upload, content=data).status_code == 200
    assert api.post(f"/api/v1/media/{own_id}/complete", headers=headers).status_code == 202
    download = local(api.get(f"/api/v1/media/{own_id}/download", headers=headers).json()["url"])
    assert api.get(download).content == data

    unknown = str(uuid.uuid4())
    for url, method in ((upload, "PUT"), (download, "GET")):
        stolen = api.request(method, url.replace(own_id, other_media_id), content=b"x")
        missing = api.request(method, url.replace(own_id, unknown), content=b"x")
        assert stolen.status_code in (403, 404), stolen.text
        assert (stolen.status_code, stolen.json()) == (missing.status_code, missing.json())
        assert "error" in stolen.json()


@pytest.mark.xfail(
    strict=True,
    reason=(
        "BUG: account deletion (POST /api/v1/accounts/me/deletion) deletes the database rows "
        "but leaves the user's stored media files and thumbnails on disk"
    ),
)
def test_account_deletion_removes_the_stored_files(app, client, outbox, settings) -> None:
    api = client
    ada = register(api, outbox, "ada@example.com")
    ada_id = uuid.UUID(api.get("/api/v1/accounts/me", headers=ada).json()["id"])
    data = large_jpeg(min_bytes=0)
    response = api.post("/api/v1/projects", json={"name": "Trip", "kind": "photo"}, headers=ada)
    project_id = response.json()["id"]
    upload_large_media(app, api, ada, project_id, data)
    assert run_once(app.state.database, settings)[1] == "succeeded"
    # A second, unfinished upload leaves a partial file too.
    response = api.post(
        "/api/v1/media",
        json={
            "filename": "partial.jpg",
            "content_type": "image/jpeg",
            "size_bytes": len(data),
            "checksum_sha256": sha256(data),
        },
        headers=ada,
    )
    put_chunk(api, response.json()["upload"]["url"], data[:CHUNK], 0, len(data))
    root = settings.media_storage_path
    assert len(stored_files(root, ada_id)) == 3  # original, thumbnail, partial upload

    response = api.post("/api/v1/accounts/me/deletion", json={"password": PASSWORD}, headers=ada)
    assert response.status_code == 204, response.text
    assert stored_files(root, ada_id) == []
