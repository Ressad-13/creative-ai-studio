import sys

import pytest
from fastapi import FastAPI

from app.api import router as router_module
from app.api import routes


def openapi_paths(app: FastAPI) -> set[str]:
    return set(app.openapi()["paths"])


def test_health_routes_are_registered(client):
    assert {"/health", "/health/live", "/health/ready"} <= openapi_paths(client.app)


def test_route_modules_are_discovered_in_name_order():
    names = [m.__name__ for m in router_module.discover_route_modules()]
    assert "app.api.routes.health" in names
    assert names == sorted(names)


@pytest.fixture
def extra_routes_dir(monkeypatch, tmp_path):
    """Add a temporary directory to the app.api.routes package."""
    monkeypatch.setattr(routes, "__path__", [*routes.__path__, str(tmp_path)])
    yield tmp_path
    for name in list(sys.modules):
        if name.startswith("app.api.routes.") and name.rsplit(".", 1)[1] in {
            path.stem for path in tmp_path.glob("*.py")
        }:
            del sys.modules[name]


def test_module_without_router_is_rejected(extra_routes_dir):
    (extra_routes_dir / "broken.py").write_text("value = 1\n")
    with pytest.raises(RuntimeError, match="must define `router"):
        router_module.discover_route_modules()


def test_new_module_is_included_without_editing_router_py(extra_routes_dir):
    (extra_routes_dir / "zz_example.py").write_text(
        "from fastapi import APIRouter\n"
        "router = APIRouter(prefix='/api/v1/zz-example')\n"
        "@router.get('/ping')\n"
        "def ping() -> dict[str, bool]:\n"
        "    return {'ok': True}\n"
    )
    app = FastAPI()
    app.include_router(router_module.build_api_router())
    assert "/api/v1/zz-example/ping" in openapi_paths(app)


def test_private_modules_are_ignored(extra_routes_dir):
    (extra_routes_dir / "_helpers.py").write_text("value = 1\n")
    names = [m.__name__ for m in router_module.discover_route_modules()]
    assert "app.api.routes._helpers" not in names
