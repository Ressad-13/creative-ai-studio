"""Library organisation in GET /api/v1/media: search, kind filter, sort orders."""

from __future__ import annotations

import base64
import json
import uuid

import pytest
from sqlalchemy import update

from app.models.media import Media
from tests.test_media_support import create_media

SORTS = ["created_desc", "created_asc", "name_asc", "name_desc", "size_desc", "size_asc"]


@pytest.fixture
def headers(user_factory, auth_headers):
    return auth_headers(user_factory())


def add(api, headers, name: str, content_type: str, size: int, **fields) -> str:
    return create_media(api, headers, b"x" * size, content_type, filename=name, **fields)["media"][
        "id"
    ]


def pages(api, headers, **params) -> list[dict]:
    """Every item, following next_cursor two by two."""
    items, cursor = [], None
    while True:
        query = {**params, "limit": 2, **({"cursor": cursor} if cursor else {})}
        response = api.get("/api/v1/media", params=query, headers=headers)
        assert response.status_code == 200, response.text
        body = response.json()
        items += body["items"]
        cursor = body["next_cursor"]
        if cursor is None:
            return items


@pytest.fixture
def library(api, headers, user_factory, auth_headers):
    media = {
        "beach": add(api, headers, "Beach.JPG", "image/jpeg", 30),
        "alps": add(api, headers, "alps.png", "image/png", 10),
        "clip": add(api, headers, "clip_100%.mp4", "video/mp4", 50),
        "song": add(api, headers, "Song.mp3", "audio/mpeg", 20),
        "same": add(api, headers, "beach.jpg", "image/jpeg", 30),
        "raw": add(api, headers, "IMG_0001.DNG", "image/x-adobe-dng", 40),
    }
    # Another user's media never appear.
    add(api, auth_headers(user_factory()), "beach other.jpg", "image/jpeg", 5)
    return media


def test_default_order_and_cursor_are_unchanged(api, headers, library):
    assert [m["id"] for m in pages(api, headers)] == list(reversed(library.values()))
    first = api.get("/api/v1/media", params={"limit": 1}, headers=headers).json()
    raw = base64.urlsafe_b64decode(first["next_cursor"] + "==").decode()
    created, _, ident = raw.partition("|")
    assert ident == first["items"][0]["id"] and "T" in created


@pytest.mark.parametrize("sort", SORTS)
def test_every_sort_pages_through_every_item_once(api, headers, library, sort):
    items = pages(api, headers, sort=sort)
    ids = [m["id"] for m in items]
    assert sorted(ids) == sorted(library.values()) and len(set(ids)) == len(ids)
    if sort.startswith("name"):
        keys = [(m["filename"].lower(), m["id"]) for m in items]
    elif sort.startswith("size"):
        keys = [(m["size_bytes"], m["id"]) for m in items]
    else:
        keys = [(m["created_at"], m["id"]) for m in items]
    assert keys == sorted(keys, reverse=sort.endswith("desc"))


def test_sort_ties_are_stable_with_equal_keys(api, headers, db_session):
    ids = [add(api, headers, "same.png", "image/png", 7) for _ in range(5)]
    # Same creation time too: only the id orders them.
    db_session.execute(
        update(Media)
        .where(Media.id.in_([uuid.UUID(i) for i in ids]))
        .values(created_at=Media.created_at)
    )
    db_session.commit()
    for sort in SORTS:
        seen = [m["id"] for m in pages(api, headers, sort=sort)]
        assert sorted(seen) == sorted(ids) and len(set(seen)) == 5


def test_search_is_case_insensitive_and_literal(api, headers, library):
    def search(q, **params):
        return sorted(m["filename"] for m in pages(api, headers, q=q, **params))

    assert search("BEACH") == ["Beach.JPG", "beach.jpg"]
    assert search("  beach ") == ["Beach.JPG", "beach.jpg"]
    assert search("100%") == ["clip_100%.mp4"]
    assert search("%") == ["clip_100%.mp4"]
    assert search("_") == ["IMG_0001.DNG", "clip_100%.mp4"]
    assert search("c_ip") == []  # "_" is not a wildcard
    assert search("nothing") == []
    assert search("") == sorted(m["filename"] for m in pages(api, headers))


def test_kind_filter_uses_the_content_type(api, headers, library):
    def kind(value):
        return sorted(m["filename"] for m in pages(api, headers, kind=value))

    assert kind("image") == ["Beach.JPG", "IMG_0001.DNG", "alps.png", "beach.jpg"]
    assert kind("video") == ["clip_100%.mp4"]
    assert kind("audio") == ["Song.mp3"]
    response = api.get("/api/v1/media", params={"kind": "document"}, headers=headers)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_filters_combine_with_sort_status_and_project(api, headers, library):
    project = api.post(
        "/api/v1/projects", json={"name": "Trip", "kind": "photo"}, headers=headers
    ).json()
    in_project = add(api, headers, "beach-trip.jpg", "image/jpeg", 99, project_id=project["id"])
    items = pages(api, headers, q="beach", kind="image", sort="size_desc", status="pending_upload")
    assert [m["filename"] for m in items][0] == "beach-trip.jpg"
    assert len(items) == 3
    items = pages(api, headers, q="beach", project_id=project["id"], sort="name_asc")
    assert [m["id"] for m in items] == [in_project]
    assert pages(api, headers, q="beach", status="ready") == []


def test_cursor_of_another_sort_is_rejected(api, headers, library):
    first = api.get("/api/v1/media", params={"limit": 1, "sort": "name_asc"}, headers=headers)
    cursor = first.json()["next_cursor"]
    response = api.get(
        "/api/v1/media", params={"cursor": cursor, "sort": "size_asc"}, headers=headers
    )
    assert response.status_code == 422
    error = response.json()["error"]
    assert error["code"] == "cursor_sort_mismatch"
    assert error["cursor_sort"] == "name_asc" and error["sort"] == "size_asc"
    # The default-order cursor is not accepted by another sort either.
    default = api.get("/api/v1/media", params={"limit": 1}, headers=headers).json()
    response = api.get(
        "/api/v1/media",
        params={"cursor": default["next_cursor"], "sort": "created_asc"},
        headers=headers,
    )
    assert response.json()["error"]["code"] == "cursor_sort_mismatch"


@pytest.mark.parametrize(
    "payload",
    [
        ["size_asc", "ten", str(uuid.uuid4())],
        ["name_asc", 5, str(uuid.uuid4())],
        ["created_asc", "2026-01-01T00:00:00", str(uuid.uuid4())],
        ["bogus", 1, str(uuid.uuid4())],
        ["size_asc", 1, "not-a-uuid"],
        ["size_asc", 1],
    ],
)
def test_malformed_cursors_are_invalid(api, headers, payload):
    cursor = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode().rstrip("=")
    sort = payload[0] if payload[0] != "bogus" else "size_asc"
    response = api.get("/api/v1/media", params={"cursor": cursor, "sort": sort}, headers=headers)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "invalid_cursor"


def test_invalid_parameters(api, headers):
    for params in ({"sort": "random"}, {"q": "x" * 101}, {"cursor": "x" * 2049}):
        response = api.get("/api/v1/media", params=params, headers=headers)
        assert response.status_code == 422, params
        assert response.json()["error"]["code"] == "validation_error"


def test_long_unicode_names_page_with_the_name_sort(api, headers):
    names = ["É" * 200 + str(i) + ".png" for i in range(3)] + ["émile.png", "Zoé.png"]
    for name in names:
        add(api, headers, name, "image/png", 3)
    items = pages(api, headers, sort="name_desc")
    assert sorted(m["filename"] for m in items) == sorted(names)
    assert len({m["id"] for m in items}) == len(names)
