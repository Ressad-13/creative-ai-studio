import importlib
import pkgutil
from types import ModuleType

from fastapi import APIRouter

from app.api import routes


def discover_route_modules() -> list[ModuleType]:
    """Return every module of app.api.routes, sorted by name.

    Each module exposes a ``router`` (fastapi.APIRouter). Registering routes
    by discovery means that parallel feature tracks add a module without
    editing a shared file (PARALLEL_DEVELOPMENT.md). Operational endpoints
    (/health) live at the root; feature routers declare their own versioned
    prefix, /api/v1/<resource> (API_CONTRACTS.md).
    """
    modules = []
    for info in sorted(pkgutil.iter_modules(routes.__path__), key=lambda i: i.name):
        if info.name.startswith("_"):
            continue
        module = importlib.import_module(f"{routes.__name__}.{info.name}")
        if not isinstance(getattr(module, "router", None), APIRouter):
            raise RuntimeError(f"{module.__name__} must define `router = APIRouter(...)`")
        modules.append(module)
    return modules


def build_api_router() -> APIRouter:
    api_router = APIRouter()
    for module in discover_route_modules():
        api_router.include_router(module.router)
    return api_router


# Root router of the application.
api_router = build_api_router()
