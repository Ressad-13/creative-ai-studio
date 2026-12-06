import asyncio
import time
from datetime import UTC, datetime

from app.core.config import API_VERSION, SERVICE_NAME, Settings
from app.infrastructure import probes
from app.schemas.health import HealthChecks, HealthResponse

_STARTED_AT = time.monotonic()


async def get_health(settings: Settings) -> HealthResponse:
    """Run all dependency checks concurrently and build the health report."""
    timeout = settings.health_check_timeout_seconds
    database, redis = await asyncio.gather(
        probes.check_postgres(settings.database_url, timeout),
        probes.check_redis(settings.redis_url, timeout),
    )
    checks = HealthChecks(database=database, redis=redis)
    all_ok = database.status == "ok" and redis.status == "ok"

    return HealthResponse(
        status="ok" if all_ok else "degraded",
        service=SERVICE_NAME,
        version=API_VERSION,
        environment=settings.app_env,
        timestamp=datetime.now(UTC),
        uptime_seconds=round(time.monotonic() - _STARTED_AT, 3),
        checks=checks,
    )
