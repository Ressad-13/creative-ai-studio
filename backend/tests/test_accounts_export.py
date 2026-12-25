"""Data export: the account's own data as JSON, metadata only, rate limited."""

# ruff: noqa: F811

import hashlib
import uuid
from urllib.parse import urlsplit

from app.core.rate_limit import MemoryRateLimiter
from tests.test_accounts_support import (  # noqa: F401 (fixtures)
    PASSWORD,
    accounts,
    assert_error,
    bearer,
    outbox,
    sign_in,
    sign_up,
)
from tests.test_generation_support import insert_generation

URL = "/api/v1/accounts/me/export"


def upload_media(api, headers, project_id: str) -> str:
    data = b"\x89PNG\r\n\x1a\n" + bytes(100)
    created = api.post(
        "/api/v1/media",
        json={
            "filename": "holiday.png",
            "content_type": "image/png",
            "size_bytes": len(data),
            "checksum_sha256": hashlib.sha256(data).hexdigest(),
            "project_id": project_id,
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    url = urlsplit(created.json()["upload"]["url"])
    assert api.put(f"{url.path}?{url.query}", content=data).status_code == 200
    return created.json()["media"]["id"]


def test_export_contains_own_data_only(accounts, sign_up, sign_in) -> None:
    account = sign_up(display_name="Ada")
    tokens = sign_in(**{"User-Agent": "CreativeStudio-iOS/1.0 (iPhone)"})
    headers = bearer(tokens["access_token"])
    project = accounts.post(
        "/api/v1/projects", json={"name": "Trip", "kind": "photo"}, headers=headers
    )
    project_id = project.json()["id"]
    accounts.post(f"/api/v1/projects/{project_id}/versions", json={"name": "v1"}, headers=headers)
    media_id = upload_media(accounts, headers, project_id)
    generation_id = insert_generation(accounts.app.state.database, uuid.UUID(account["id"]))

    # Another user's data never appears.
    sign_up("bob@example.com")
    bob = bearer(sign_in("bob@example.com")["access_token"])
    accounts.post("/api/v1/projects", json={"name": "Bob secret", "kind": "video"}, headers=bob)

    response = accounts.get(URL, headers=headers)
    assert response.status_code == 200, response.text
    assert response.headers["content-disposition"].startswith(
        'attachment; filename="creative-ai-studio-export-'
    )
    assert response.headers["cache-control"] == "no-store"
    export = response.json()
    assert export["format"] == "creative-ai-studio.account-export"
    assert export["format_version"] == 1
    assert export["account"]["id"] == account["id"]
    assert export["account"]["email"] == "ada@example.com"
    assert export["account"]["display_name"] == "Ada"
    assert [s["device_label"] for s in export["sessions"]] == ["App Creative AI Studio sur iPhone"]
    assert export["sessions"][0]["current"] is True
    assert [p["id"] for p in export["projects"]] == [project_id]
    assert export["projects"][0]["versions"][0]["name"] == "v1"
    assert export["projects"][0]["operation_count"] == 0
    assert [m["id"] for m in export["media"]] == [media_id]
    assert export["media"][0]["filename"] == "holiday.png"
    assert [g["id"] for g in export["generations"]] == [str(generation_id)]
    assert export["generations"][0]["status"] == "queued"
    text = response.text
    assert "Bob secret" not in text and "bob@example.com" not in text
    # No token, password hash or storage location.
    for secret in (tokens["access_token"], tokens["refresh_token"], "scrypt$", "storage_key"):
        assert secret not in text
    assert "token" not in set(export["sessions"][0])


def test_export_of_an_empty_account(accounts, sign_up, sign_in) -> None:
    sign_up()
    export = accounts.get(URL, headers=bearer(sign_in()["access_token"])).json()
    assert export["projects"] == export["media"] == export["generations"] == []
    assert len(export["sessions"]) == 1


def test_export_requires_authentication(accounts) -> None:
    assert_error(accounts.get(URL), 401, "unauthorized")


def test_export_is_rate_limited_per_user(accounts, sign_up, sign_in) -> None:
    accounts.app.state.rate_limiter = MemoryRateLimiter(clock=lambda: 1_800_000_030.0)
    sign_up()
    sign_up("bob@example.com")
    headers = bearer(sign_in()["access_token"])
    for _ in range(5):
        assert accounts.get(URL, headers=headers).status_code == 200
    response = accounts.get(URL, headers=headers)
    assert_error(response, 429, "too_many_requests")
    assert int(response.headers["retry-after"]) >= 1
    bob = bearer(sign_in("bob@example.com")["access_token"])
    assert accounts.get(URL, headers=bob).status_code == 200
