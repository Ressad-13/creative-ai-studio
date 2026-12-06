"""Regression tests for the /health connection storm (review finding H1).

Before the fix, every request to /health opened a new PostgreSQL connection:
200 concurrent requests exhausted max_connections ("too many clients"). These
tests count real calls to the probe functions and check that concurrent
requests share one check, that results are cached for the configured TTL, and
that /health/live never touches a dependency.
"""

import asyncio

import httpx2
import pytest

from app.infrastructure import probes
from app.main import create_app
from app.schemas.health import DependencyCheck
from tests.conftest import make_settings


class CountingProbes:
    """Stand-in probe functions that record how often they run."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, delay: float = 0.05) -> None:
        self.calls = {"database": 0, "redis": 0}
        self.delay = delay
        self.status = "ok"
        monkeypatch.setattr(probes, "check_postgres", self._probe("database"))
        monkeypatch.setattr(probes, "check_redis", self._probe("redis"))

    def _probe(self, name: str):
        async def probe(url: str | None, timeout_seconds: float) -> DependencyCheck:
            self.calls[name] += 1
            await asyncio.sleep(self.delay)
            return DependencyCheck(status=self.status, latency_ms=1.0)

        return probe


async def _get_many(app, paths: list[str]) -> list[httpx2.Response]:
    transport = httpx2.ASGITransport(app=app)
    async with httpx2.AsyncClient(transport=transport, base_url="http://test") as client:
        return await asyncio.gather(*(client.get(path) for path in paths))


def test_concurrent_requests_share_a_single_check(monkeypatch: pytest.MonkeyPatch) -> None:
    counter = CountingProbes(monkeypatch)
    app = create_app(make_settings(health_cache_ttl_seconds=5))

    responses = asyncio.run(_get_many(app, ["/health", "/health/ready"] * 100))

    assert all(r.status_code == 200 for r in responses)
    assert counter.calls == {"database": 1, "redis": 1}


def test_single_flight_still_applies_when_cache_is_disabled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    counter = CountingProbes(monkeypatch)
    app = create_app(make_settings(health_cache_ttl_seconds=0))

    asyncio.run(_get_many(app, ["/health"] * 200))
    assert counter.calls == {"database": 1, "redis": 1}

    # With TTL 0, a later (non-concurrent) request runs a fresh check.
    asyncio.run(_get_many(app, ["/health"]))
    assert counter.calls == {"database": 2, "redis": 2}


def test_results_are_cached_until_the_ttl_expires(monkeypatch: pytest.MonkeyPatch) -> None:
    counter = CountingProbes(monkeypatch, delay=0)
    app = create_app(make_settings(health_cache_ttl_seconds=0.3))

    async def scenario() -> None:
        transport = httpx2.ASGITransport(app=app)
        async with httpx2.AsyncClient(transport=transport, base_url="http://test") as client:
            first = (await client.get("/health")).json()
            second = (await client.get("/health")).json()
            assert first["timestamp"] == second["timestamp"]
            assert counter.calls["database"] == 1
            await asyncio.sleep(0.35)
            third = (await client.get("/health")).json()
            assert third["timestamp"] != first["timestamp"]
            assert counter.calls["database"] == 2

    asyncio.run(scenario())


def test_cancelled_caller_does_not_cancel_the_shared_check(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    counter = CountingProbes(monkeypatch, delay=0.1)
    dependencies = create_app(make_settings()).state.dependency_health

    async def scenario() -> None:
        impatient = asyncio.create_task(dependencies.snapshot())
        patient = asyncio.create_task(dependencies.snapshot())
        await asyncio.sleep(0.02)
        impatient.cancel()
        snapshot = await patient
        assert snapshot.all_ok

    asyncio.run(scenario())
    assert counter.calls == {"database": 1, "redis": 1}


def test_liveness_never_touches_dependencies(monkeypatch: pytest.MonkeyPatch) -> None:
    counter = CountingProbes(monkeypatch)
    app = create_app(make_settings())

    responses = asyncio.run(_get_many(app, ["/health/live"] * 50))

    assert all(r.status_code == 200 and r.json() == {"status": "ok"} for r in responses)
    assert all(r.headers["cache-control"] == "no-store" for r in responses)
    assert counter.calls == {"database": 0, "redis": 0}


def test_readiness_reports_status_only(monkeypatch: pytest.MonkeyPatch) -> None:
    CountingProbes(monkeypatch)
    app = create_app(make_settings())

    (response,) = asyncio.run(_get_many(app, ["/health/ready"]))

    assert response.status_code == 200
    assert response.json() == {"status": "ready", "checks": {"database": "ok", "redis": "ok"}}
    for leaked in ("latency", "version", "environment", "detail"):
        assert leaked not in response.text


def test_readiness_is_503_when_a_dependency_is_unavailable(client) -> None:
    response = client.get("/health/ready")

    assert response.status_code == 503
    assert response.json() == {
        "status": "not_ready",
        "checks": {"database": "not_configured", "redis": "not_configured"},
    }
