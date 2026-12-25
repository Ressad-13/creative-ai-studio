"""Connectivity probes for external services.

Each probe performs a real round trip (``SELECT 1`` / ``PING``) and never
raises: failures are converted to a DependencyCheck with a generic detail.
Connection URLs are never included in results or logs because they may
contain credentials.
"""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable

import psycopg
from redis.asyncio import Redis

from app.schemas.health import DependencyCheck

logger = logging.getLogger("app.probes")


async def _timed(
    name: str, probe: Callable[[], Awaitable[None]], timeout_seconds: float
) -> DependencyCheck:
    started = time.perf_counter()
    try:
        await asyncio.wait_for(probe(), timeout=timeout_seconds)
    except TimeoutError:
        logger.warning("%s check timed out after %.1fs", name, timeout_seconds)
        return DependencyCheck(
            status="error", detail=(f"Pas de réponse après {timeout_seconds:g} s.")
        )
    except Exception as exc:
        logger.warning("%s check failed: %s", name, type(exc).__name__)
        return DependencyCheck(status="error", detail="La connexion a échoué.")
    latency_ms = round((time.perf_counter() - started) * 1000, 2)
    return DependencyCheck(status="ok", latency_ms=latency_ms)


async def check_postgres(url: str | None, timeout_seconds: float) -> DependencyCheck:
    if not url:
        return DependencyCheck(status="not_configured", detail="DATABASE_URL n'est pas défini.")

    async def probe() -> None:
        connect_timeout = max(1, int(timeout_seconds))
        async with await psycopg.AsyncConnection.connect(
            url, connect_timeout=connect_timeout
        ) as conn:
            cursor = await conn.execute("SELECT 1")
            row = await cursor.fetchone()
            if row != (1,):
                raise RuntimeError("Unexpected probe result")

    return await _timed("database", probe, timeout_seconds)


async def check_redis(url: str | None, timeout_seconds: float) -> DependencyCheck:
    if not url:
        return DependencyCheck(status="not_configured", detail="REDIS_URL n'est pas défini.")

    async def probe() -> None:
        client = Redis.from_url(
            url, socket_connect_timeout=timeout_seconds, socket_timeout=timeout_seconds
        )
        try:
            if await client.ping() is not True:
                raise RuntimeError("Unexpected PING result")
        finally:
            await client.aclose()

    return await _timed("redis", probe, timeout_seconds)
