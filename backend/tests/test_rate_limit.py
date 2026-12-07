"""Shared rate limiting (app/core/rate_limit.py, app.api.deps.rate_limit)."""

import os
import uuid

import pytest
from fastapi import APIRouter
from fastapi.testclient import TestClient

from app.api.deps import rate_limit
from app.core.rate_limit import MemoryRateLimiter, RedisRateLimiter


def test_memory_limiter_counts_per_window() -> None:
    now = [1000.0]
    limiter = MemoryRateLimiter(clock=lambda: now[0])
    results = [limiter.hit("k", 3, 60) for _ in range(4)]
    assert [r.allowed for r in results] == [True, True, True, False]
    assert results[0].remaining == 2
    assert 1 <= results[-1].retry_after_seconds <= 60
    now[0] += 60
    assert limiter.hit("k", 3, 60).allowed
    assert limiter.hit("other", 3, 60).remaining == 2


def test_peek_does_not_count() -> None:
    limiter = MemoryRateLimiter(clock=lambda: 1000.0)
    for _ in range(5):
        assert limiter.peek("k", 2, 60).allowed
    limiter.hit("k", 2, 60)
    assert limiter.peek("k", 2, 60).remaining == 1
    limiter.hit("k", 2, 60)
    assert not limiter.peek("k", 2, 60).allowed


def test_redis_failure_falls_back_to_memory() -> None:
    # Port 9 (discard) refuses connections: the limiter must still limit.
    limiter = RedisRateLimiter("redis://127.0.0.1:9/0")
    results = [limiter.hit("k", 2, 60) for _ in range(3)]
    assert [r.allowed for r in results] == [True, True, False]


def test_dependency_answers_429_with_retry_after(client: TestClient) -> None:
    router = APIRouter()

    @router.post("/test/limited", dependencies=[rate_limit("test", limit=2, window_seconds=60)])
    def limited() -> dict[str, bool]:
        return {"ok": True}

    client.app.include_router(router)
    assert [client.post("/test/limited").status_code for _ in range(2)] == [200, 200]
    response = client.post("/test/limited")
    assert response.status_code == 429
    assert int(response.headers["retry-after"]) >= 1
    assert response.json()["error"]["code"] == "too_many_requests"


@pytest.mark.integration
@pytest.mark.skipif(not os.environ.get("TEST_REDIS_URL"), reason="TEST_REDIS_URL not set")
def test_redis_limiter_with_real_redis() -> None:
    limiter = RedisRateLimiter(os.environ["TEST_REDIS_URL"])
    key = f"test:{uuid.uuid4()}"
    assert limiter.peek(key, 2, 60).allowed
    results = [limiter.hit(key, 2, 60) for _ in range(3)]
    assert [r.allowed for r in results] == [True, True, False]
    assert not limiter.peek(key, 2, 60).allowed


def test_scaled_limiter_multiplies_limits() -> None:
    from app.core.rate_limit import MemoryRateLimiter, ScaledRateLimiter

    limiter = ScaledRateLimiter(MemoryRateLimiter(), 3)
    results = [limiter.hit("scaled", 2, 60).allowed for _ in range(7)]
    assert results == [True] * 6 + [False]
    assert limiter.peek("scaled", 2, 60).allowed is False


def test_multiplier_is_refused_in_production() -> None:
    import pytest
    from pydantic import ValidationError

    from tests.conftest import make_settings

    with pytest.raises(ValidationError, match="RATE_LIMIT_MULTIPLIER"):
        make_settings(app_env="production", secret_key="x" * 32, rate_limit_multiplier=10)
    assert make_settings(rate_limit_multiplier=10).rate_limit_multiplier == 10
