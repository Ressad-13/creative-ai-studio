"""Media attached to projects (integration of the backend-media and backend-projects tracks)."""

from tests.test_media_support import image_bytes, sha256


def new_project(api, headers, name="Trip") -> str:
    response = api.post("/api/v1/projects", json={"name": name, "kind": "photo"}, headers=headers)
    assert response.status_code == 201
    return response.json()["id"]


def create_media(api, headers, data: bytes, **fields):
    body = {
        "filename": "photo.png",
        "content_type": "image/png",
        "size_bytes": len(data),
        "checksum_sha256": sha256(data),
        **fields,
    }
    return api.post("/api/v1/media", json=body, headers=headers)


def test_media_can_be_attached_to_an_own_project(api, user_factory, auth_headers) -> None:
    headers = auth_headers(user_factory())
    project_id = new_project(api, headers)
    response = create_media(api, headers, image_bytes(), project_id=project_id)
    assert response.status_code == 201
    assert response.json()["media"]["project_id"] == project_id
    listed = api.get(f"/api/v1/media?project_id={project_id}", headers=headers).json()
    assert [m["project_id"] for m in listed["items"]] == [project_id]


def test_another_users_or_trashed_project_is_refused(api, user_factory, auth_headers) -> None:
    owner, other = auth_headers(user_factory()), auth_headers(user_factory())
    project_id = new_project(api, owner)
    response = create_media(api, other, image_bytes(), project_id=project_id)
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "project_not_found"

    assert api.delete(f"/api/v1/projects/{project_id}", headers=owner).status_code == 204
    response = create_media(api, owner, image_bytes(), project_id=project_id)
    assert response.status_code == 404


def test_permanent_project_deletion_keeps_the_media(api, user_factory, auth_headers) -> None:
    headers = auth_headers(user_factory())
    project_id = new_project(api, headers)
    media_id = create_media(api, headers, image_bytes(), project_id=project_id).json()["media"][
        "id"
    ]
    assert api.delete(f"/api/v1/projects/{project_id}", headers=headers).status_code == 204
    response = api.delete(f"/api/v1/projects/{project_id}?permanent=true", headers=headers)
    assert response.status_code == 204
    media = api.get(f"/api/v1/media/{media_id}", headers=headers).json()
    assert media["project_id"] is None


def test_account_deletion_removes_projects_and_media(api, user_factory, auth_headers, db_session):
    from sqlalchemy import func, select

    from app.models.media import Media
    from app.models.projects import Project

    user = user_factory()
    headers = auth_headers(user)
    project_id = new_project(api, headers)
    create_media(api, headers, image_bytes(), project_id=project_id)
    db_session.delete(user)
    db_session.commit()
    assert db_session.scalar(select(func.count()).select_from(Project)) == 0
    assert db_session.scalar(select(func.count()).select_from(Media)) == 0
