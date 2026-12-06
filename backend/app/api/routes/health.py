from typing import Annotated

from fastapi import APIRouter, Depends, Request, Response, status

from app.core.config import Settings, get_settings
from app.schemas.health import (
    HealthResponse,
    LivenessResponse,
    ReadinessChecks,
    ReadinessResponse,
)
from app.services.health import DependencyHealth, get_health

router = APIRouter(tags=["health"])


def get_dependency_health(request: Request) -> DependencyHealth:
    return request.app.state.dependency_health


DependencyHealthDep = Annotated[DependencyHealth, Depends(get_dependency_health)]


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Service health (dashboard)",
    description=(
        "Reports whether the API is running, with the result of real connectivity checks "
        "against PostgreSQL and Redis. Checks are cached for HEALTH_CACHE_TTL_SECONDS and "
        "concurrent requests share a single check, so this endpoint opens at most one "
        "connection per dependency per cache window. Always returns 200 while the API "
        'process is up; "status" is "degraded" when a dependency is unavailable.'
    ),
)
async def health(
    response: Response,
    settings: Annotated[Settings, Depends(get_settings)],
    dependencies: DependencyHealthDep,
) -> HealthResponse:
    response.headers["Cache-Control"] = "no-store"
    return await get_health(settings, dependencies)


@router.get(
    "/health/live",
    response_model=LivenessResponse,
    summary="Liveness",
    description="The API process is up. Touches no dependency (used by the Docker healthcheck).",
)
async def live(response: Response) -> LivenessResponse:
    response.headers["Cache-Control"] = "no-store"
    return LivenessResponse(status="ok")


@router.get(
    "/health/ready",
    response_model=ReadinessResponse,
    responses={503: {"model": ReadinessResponse, "description": "A dependency is unavailable."}},
    summary="Readiness",
    description=(
        "200 when PostgreSQL and Redis answer, otherwise 503. Uses the same cached, "
        "single-flight checks as /health and returns only their status (no latency, "
        "version or environment)."
    ),
)
async def ready(response: Response, dependencies: DependencyHealthDep) -> ReadinessResponse:
    response.headers["Cache-Control"] = "no-store"
    snapshot = await dependencies.snapshot()
    if not snapshot.all_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    return ReadinessResponse(
        status="ready" if snapshot.all_ok else "not_ready",
        checks=ReadinessChecks(
            database=snapshot.checks.database.status, redis=snapshot.checks.redis.status
        ),
    )
