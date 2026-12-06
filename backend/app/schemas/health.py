from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

CheckStatus = Literal["ok", "error", "not_configured"]


class DependencyCheck(BaseModel):
    status: CheckStatus
    latency_ms: float | None = Field(
        default=None, description="Measured round-trip time of the check, when it was run."
    )
    detail: str | None = Field(
        default=None, description="Short, non-sensitive explanation when the check is not ok."
    )


class HealthChecks(BaseModel):
    database: DependencyCheck
    redis: DependencyCheck


class HealthResponse(BaseModel):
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


class LivenessResponse(BaseModel):
    status: Literal["ok"]


class ReadinessChecks(BaseModel):
    database: CheckStatus
    redis: CheckStatus


class ReadinessResponse(BaseModel):
    status: Literal["ready", "not_ready"]
    checks: ReadinessChecks
