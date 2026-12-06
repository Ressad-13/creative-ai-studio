"""Health checks against real PostgreSQL and Redis instances.

Run with the services from docker-compose.yml started, e.g.:
    TEST_DATABASE_URL=postgresql://cas:<password>@localhost:5432/creative_ai_studio \
    TEST_REDIS_URL=redis://localhost:6379/0 pytest -m integration
"""

import asyncio
import os

import httpx2
import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from tests.conftest import make_settings

DATABASE_URL = os.environ.get("TEST_DATABASE_URL")
REDIS_URL = os.environ.get("TEST_REDIS_URL")

# In CI (CI_REQUIRE_INTEGRATION=1) a missing configuration must fail, not skip silently.
REQUIRED = os.environ.get("CI_REQUIRE_INTEGRATION") == "1"

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        not REQUIRED and not (DATABASE_URL and REDIS_URL),
        reason="TEST_DATABASE_URL and TEST_REDIS_URL not set",
    ),
]


def test_health_is_ok_with_real_services() -> None:
    assert DATABASE_URL and REDIS_URL, "TEST_DATABASE_URL and TEST_REDIS_URL are required"
    settings = make_settings(database_url=DATABASE_URL, redis_url=REDIS_URL)
    body = TestClient(create_app(settings)).get("/health").json()

    assert body["status"] == "ok"
    for name in ("database", "redis"):
        assert body["checks"][name]["status"] == "ok"
        assert body["checks"][name]["latency_ms"] >= 0


def test_concurrent_health_requests_do_not_exhaust_postgres() -> None:
    """Regression for review finding H1.

    Before the fix, 200 concurrent /health requests opened 200 PostgreSQL
    connections and failed with "too many clients already" (max_connections
    defaults to 100). The cache is disabled here (TTL 0) to test the worst
    case: single flight alone must keep this to one connection.
    """
    assert DATABASE_URL and REDIS_URL, "TEST_DATABASE_URL and TEST_REDIS_URL are required"
    settings = make_settings(
        database_url=DATABASE_URL, redis_url=REDIS_URL, health_cache_ttl_seconds=0
    )
    app = create_app(settings)

    async def burst() -> list[httpx2.Response]:
        transport = httpx2.ASGITransport(app=app)
        async with httpx2.AsyncClient(transport=transport, base_url="http://test") as client:
            return await asyncio.gather(*(client.get("/health") for _ in range(200)))

    responses = asyncio.run(burst())

    assert all(r.status_code == 200 for r in responses)
    statuses = {r.json()["checks"]["database"]["status"] for r in responses}
    assert statuses == {"ok"}
