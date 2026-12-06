from datetime import datetime
from typing import Literal

from pydantic import Field

from app.schemas.base import ResponseModel

CheckStatus = Literal["ok", "error", "not_configured"]


class DependencyCheck(ResponseModel):
    status: CheckStatus
    latency_ms: float | None = Field(
        default=None, description="Measured round-trip time of the check, when it was run."
    )
    detail: str | None = Field(
        default=None, description="Short, non-sensitive explanation when the check is not ok."
    )


class HealthChecks(ResponseModel):
    database: DependencyCheck
    redis: DependencyCheck


class HealthResponse(ResponseModel):
    status: Literal["ok", "degraded"] = Field(
        description='"ok" when every dependency check passed, otherwise "degraded".'
    )
    service: str
    version: str
    environment: str
    timestamp: datetime = Field(
        description="When the dependency checks were run (results are cached briefly)."
    )
    checks: HealthChecks


class LivenessResponse(ResponseModel):
    status: Literal["ok"]


class ReadinessChecks(ResponseModel):
    database: CheckStatus
    redis: CheckStatus


class ReadinessResponse(ResponseModel):
    status: Literal["ready", "not_ready"]
    checks: ReadinessChecks
