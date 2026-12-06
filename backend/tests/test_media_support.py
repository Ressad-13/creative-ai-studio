"""Helpers shared by the media, previews, jobs and worker tests (no tests here)."""

from __future__ import annotations

import hashlib
import io
from urllib.parse import parse_qs, urlsplit

from PIL import Image


def image_bytes(
    size: tuple[int, int] = (64, 48),
    fmt: str = "PNG",
    color: tuple[int, ...] = (200, 30, 30),
    mode: str = "RGB",
    exif_orientation: int | None = None,
) -> bytes:
    image = Image.new(mode, size, color)
    output = io.BytesIO()
    options = {}
    if exif_orientation is not None:
        exif = Image.Exif()
        exif[0x0112] = exif_orientation
        options["exif"] = exif.tobytes()
    image.save(output, fmt, **options)
    return output.getvalue()


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def path_and_query(url: str) -> str:
    """The path and query of a signed URL (the test client accepts it as is)."""
    parts = urlsplit(url)
    return f"{parts.path}?{parts.query}"


def query_of(url: str) -> dict[str, str]:
    return {key: values[0] for key, values in parse_qs(urlsplit(url).query).items()}


def create_media(api, headers, data: bytes, content_type: str = "image/png", **fields):
    body = {
        "filename": fields.pop("filename", "photo.png"),
        "content_type": content_type,
        "size_bytes": fields.pop("size_bytes", len(data)),
        "checksum_sha256": fields.pop("checksum_sha256", sha256(data)),
        **fields,
    }
    response = api.post("/api/v1/media", json=body, headers=headers)
    assert response.status_code == 201, response.text
    return response.json()


def put_chunk(api, upload_url: str, data: bytes, start: int, total: int):
    end = start + len(data) - 1
    return api.put(
        path_and_query(upload_url),
        content=data,
        headers={"Content-Range": f"bytes {start}-{end}/{total}"},
    )


def upload_whole(api, headers, data: bytes, content_type: str = "image/png", **fields):
    """Create, upload in one PUT and complete; returns the complete response body."""
    created = create_media(api, headers, data, content_type, **fields)
    response = api.put(path_and_query(created["upload"]["url"]), content=data)
    assert response.status_code == 200, response.text
    media_id = created["media"]["id"]
    response = api.post(f"/api/v1/media/{media_id}/complete", headers=headers)
    assert response.status_code == 202, response.text
    return response.json()
