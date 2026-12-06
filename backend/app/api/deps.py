"""Request-scoped dependencies.

The settings and the health cache belong to the application instance
(``app.state``), set once by ``create_app``. They are not injected through
``dependency_overrides``, which FastAPI provides for tests: tests remain free
to override these functions.
"""

from typing import Annotated

from fastapi import Depends, Request

from app.core.config import Settings
from app.services.health import DependencyHealth


def get_app_settings(request: Request) -> Settings:
    return request.app.state.settings


def get_dependency_health(request: Request) -> DependencyHealth:
    return request.app.state.dependency_health


SettingsDep = Annotated[Settings, Depends(get_app_settings)]
DependencyHealthDep = Annotated[DependencyHealth, Depends(get_dependency_health)]
