from typing import Annotated

from fastapi import APIRouter, Depends, Response

from app.core.config import Settings, get_settings
from app.schemas.health import HealthResponse
from app.services.health import get_health

router = APIRouter(tags=["health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Service health",
    description=(
        "Reports whether the API is running and performs real connectivity checks "
        "against PostgreSQL and Redis. Always returns 200 while the API process is up; "
        'the "status" field is "degraded" when a dependency is unavailable or not configured.'
    ),
)
async def health(
    response: Response, settings: Annotated[Settings, Depends(get_settings)]
) -> HealthResponse:
    response.headers["Cache-Control"] = "no-store"
    return await get_health(settings)
