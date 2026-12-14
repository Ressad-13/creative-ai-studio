"""Generation presets API (/api/v1/generation-presets): no engine needed."""

URL = "/api/v1/generation-presets"


def test_preset_lifecycle_and_isolation(api, user_factory, auth_headers) -> None:
    headers = auth_headers(user_factory())
    created = api.post(
        URL,
        json={
            "name": "Moody",
            "prompt": "Portrait, low key",
            "parameters": {"steps": 30, "aspect_ratio": "2:3"},
        },
        headers=headers,
    )
    assert created.status_code == 201, created.text
    preset = created.json()
    assert preset["kind"] == "image"
    assert preset["parameters"] == {"steps": 30, "aspect_ratio": "2:3"}

    duplicate = api.post(URL, json={"name": "Moody", "prompt": "x"}, headers=headers)
    assert duplicate.status_code == 409
    assert duplicate.json()["error"]["code"] == "preset_name_taken"

    invalid = api.post(
        URL, json={"name": "Bad", "prompt": "x", "parameters": {"steps": 999}}, headers=headers
    )
    assert invalid.status_code == 422

    updated = api.patch(
        f"{URL}/{preset['id']}",
        json={"name": "Moody 2", "parameters": {"seed": 4}},
        headers=headers,
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["parameters"] == {"seed": 4}
    bad_update = api.patch(
        f"{URL}/{preset['id']}", json={"parameters": {"steps": 0}}, headers=headers
    )
    assert bad_update.status_code == 422

    other = auth_headers(user_factory())
    assert api.get(URL, headers=other).json() == {"items": []}
    assert api.patch(f"{URL}/{preset['id']}", json={"name": "x"}, headers=other).status_code == 404
    assert api.delete(f"{URL}/{preset['id']}", headers=other).status_code == 404

    assert [p["name"] for p in api.get(URL, headers=headers).json()["items"]] == ["Moody 2"]
    assert api.delete(f"{URL}/{preset['id']}", headers=headers).status_code == 204
    assert api.get(URL, headers=headers).json() == {"items": []}
