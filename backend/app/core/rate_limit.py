"""Rate limiting (fixed window), shared by every track.

Usage in a route module::

    from app.api.deps import rate_limit

    @router.post("/sessions", dependencies=[rate_limit("sign_in", limit=10, window_seconds=60)])

The limiter is ``app.state.rate_limiter``: Redis when REDIS_URL is set (shared by
every API process), otherwise in memory (per process; development and tests).
If Redis fails, the request is counted in memory instead, so limits still apply.
The key is the client IP address; behind a reverse proxy, the proxy must set the
client address (uvicorn --proxy-headers with --forwarded-allow-ips).
"""

from __future__ import annotations

import logging
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Protocol

logger = logging.getLogger("app.rate_limit")


@dataclass(frozen=True)
class RateLimitResult:
    allowed: bool
    remaining: int
    retry_after_seconds: int


class RateLimiter(Protocol):
    def hit(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        """Count one request and say whether it is within the limit."""
        ...

    def peek(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        """Say whether one more request would be allowed, without counting it.

        Used to count failures only (e.g. failed sign-ins): peek before the
        attempt, hit after a failure.
        """
        ...


def _window(window_seconds: int, now: float) -> tuple[int, int]:
    index = int(now // window_seconds)
    retry_after = max(1, int((index + 1) * window_seconds - now))
    return index, retry_after


class MemoryRateLimiter:
    def __init__(self, clock: Callable[[], float] = time.time) -> None:
        self._clock = clock
        self._lock = threading.Lock()
        self._counts: dict[str, tuple[int, int]] = {}

    def hit(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        index, retry_after = _window(window_seconds, self._clock())
        with self._lock:
            if len(self._counts) > 100_000:  # bound memory: drop expired windows
                self._counts = {k: v for k, v in self._counts.items() if v[0] >= index}
            start, count = self._counts.get(key, (index, 0))
            count = count + 1 if start == index else 1
            self._counts[key] = (index, count)
        return RateLimitResult(count <= limit, max(0, limit - count), retry_after)

    def peek(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        index, retry_after = _window(window_seconds, self._clock())
        with self._lock:
            start, count = self._counts.get(key, (index, 0))
        count = count if start == index else 0
        return RateLimitResult(count < limit, max(0, limit - count), retry_after)


class RedisRateLimiter:
    def __init__(self, redis_url: str, fallback: RateLimiter | None = None) -> None:
        import redis

        self._redis = redis.Redis.from_url(redis_url, socket_timeout=1, socket_connect_timeout=1)
        self._fallback = fallback or MemoryRateLimiter()

    def hit(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        index, retry_after = _window(window_seconds, time.time())
        redis_key = f"rate_limit:{key}:{index}"
        try:
            pipe = self._redis.pipeline()
            pipe.incr(redis_key)
            pipe.expire(redis_key, window_seconds + 1)
            count = int(pipe.execute()[0])
        except Exception:
            logger.warning("Redis unavailable for rate limiting; counting in memory")
            return self._fallback.hit(key, limit, window_seconds)
        return RateLimitResult(count <= limit, max(0, limit - count), retry_after)

    def peek(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        index, retry_after = _window(window_seconds, time.time())
        try:
            raw = self._redis.get(f"rate_limit:{key}:{index}")
        except Exception:
            logger.warning("Redis unavailable for rate limiting; reading memory counts")
            return self._fallback.peek(key, limit, window_seconds)
        count = int(raw or 0)
        return RateLimitResult(count < limit, max(0, limit - count), retry_after)


class ScaledRateLimiter:
    """Multiplies every limit by ``factor`` (RATE_LIMIT_MULTIPLIER, never in production).

    End-to-end suites sign up many accounts from one IP; scaling keeps the same code
    paths (counting, 429, Retry-After) with larger budgets.
    """

    def __init__(self, inner: RateLimiter, factor: int) -> None:
        self.inner = inner
        self.factor = factor

    def hit(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        return self.inner.hit(key, limit * self.factor, window_seconds)

    def peek(self, key: str, limit: int, window_seconds: int) -> RateLimitResult:
        return self.inner.peek(key, limit * self.factor, window_seconds)
