"""Dependency health, computed at most once per TTL window.

Each dependency check opens a real connection (PostgreSQL ``SELECT 1``, Redis
``PING``). Running them on every request would let any client open one
database connection per call and exhaust PostgreSQL's ``max_connections``.

``DependencyHealth`` therefore:

* caches the last result for ``health_cache_ttl_seconds``;
* coalesces concurrent refreshes into a single in-flight check
  ("single flight"), so N simultaneous callers cause at most one connection
  per dependency, even when the cache is disabled (TTL = 0).
"""

import asyncio
import time
from dataclasses import dataclass
from datetime import UTC, datetime

from app.core.config import API_VERSION, SERVICE_NAME, Settings
from app.infrastructure import probes
from app.schemas.health import HealthChecks, HealthResponse


@dataclass(frozen=True)
class HealthSnapshot:
    checks: HealthChecks
    checked_at: datetime
    monotonic: float

    @property
    def all_ok(self) -> bool:
        return self.checks.database.status == "ok" and self.checks.redis.status == "ok"


class DependencyHealth:
    def __init__(self, settings: Settings) -> None:
        self._settings = settings
        self._ttl = settings.health_cache_ttl_seconds
        self._cached: HealthSnapshot | None = None
        self._inflight: asyncio.Task[HealthSnapshot] | None = None

    async def snapshot(self) -> HealthSnapshot:
        cached = self._cached
        if cached is not None and time.monotonic() - cached.monotonic < self._ttl:
            return cached
        # No await between this check and the assignment: on a single event
        # loop, concurrent callers all join the same task.
        if self._inflight is None:
            self._inflight = asyncio.create_task(self._refresh())
        # shield(): a caller that disconnects must not cancel the shared check.
        return await asyncio.shield(self._inflight)

    async def _refresh(self) -> HealthSnapshot:
        try:
            timeout = self._settings.health_check_timeout_seconds
            database, redis = await asyncio.gather(
                probes.check_postgres(self._settings.database_url, timeout),
                probes.check_redis(self._settings.redis_url, timeout),
            )
            snapshot = HealthSnapshot(
                checks=HealthChecks(database=database, redis=redis),
                checked_at=datetime.now(UTC),
                monotonic=time.monotonic(),
            )
            self._cached = snapshot
            return snapshot
        finally:
            self._inflight = None


async def get_health(settings: Settings, dependencies: DependencyHealth) -> HealthResponse:
    """Build the detailed report used by the frontend dashboard."""
    snapshot = await dependencies.snapshot()
    return HealthResponse(
        status="ok" if snapshot.all_ok else "degraded",
        service=SERVICE_NAME,
        version=API_VERSION,
        environment=settings.app_env,
        timestamp=snapshot.checked_at,
        checks=snapshot.checks,
    )
