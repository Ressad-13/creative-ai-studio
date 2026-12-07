import logging
import secrets

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import SecretStr

from app.api.router import api_router
from app.core.body_limit import BodySizeLimitMiddleware
from app.core.config import API_VERSION, Settings, get_settings
from app.core.database import Database
from app.core.errors import catch_unhandled_exceptions, register_exception_handlers
from app.core.openapi import install_openapi
from app.core.rate_limit import MemoryRateLimiter, RateLimiter, RedisRateLimiter, ScaledRateLimiter
from app.core.security import add_security_headers
from app.services.health import DependencyHealth


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory.

    Run with ``uvicorn --factory app.main:create_app``: settings are read when
    the server starts, not when this module is imported.
    """
    settings = settings or get_settings()
    logging.basicConfig(
        level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )

    is_production = settings.app_env == "production"
    app = FastAPI(
        title="Creative AI Studio API",
        version=API_VERSION,
        # Interactive docs are useful in development but not exposed in production.
        docs_url=None if is_production else "/docs",
        redoc_url=None,
        openapi_url=None if is_production else "/openapi.json",
    )
    # Per-instance state, read by app/api/deps.py.
    app.state.settings = settings
    # One cache per application instance (see app/services/health.py).
    app.state.dependency_health = DependencyHealth(settings)
    # Database sessions for route handlers (app/api/deps.py); None without DATABASE_URL.
    app.state.database = Database(settings.database_url) if settings.database_url else None
    limiter: RateLimiter = (
        RedisRateLimiter(settings.redis_url) if settings.redis_url else MemoryRateLimiter()
    )
    if settings.rate_limit_multiplier != 1:
        limiter = ScaledRateLimiter(limiter, settings.rate_limit_multiplier)
    app.state.rate_limiter = limiter
    # Production requires SECRET_KEY (Settings); elsewhere a per-process key is generated.
    app.state.secret_key = settings.secret_key or SecretStr(secrets.token_urlsafe(48))

    register_exception_handlers(app)

    # Order matters: middleware added last is outermost. CORS must wrap the
    # error-catching middleware so that 500 responses also carry CORS headers;
    # security headers are added inside it, to every response including 500s.
    # Innermost: oversized bodies are refused before any route reads them, and the
    # 413 still gets the security and CORS headers added by the outer layers.
    app.add_middleware(
        BodySizeLimitMiddleware,
        max_bytes=settings.max_request_body_bytes,
        streamed=[r"/api/v1/media/[^/]+/content"],
    )
    app.middleware("http")(catch_unhandled_exceptions)
    app.middleware("http")(add_security_headers)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        # Bearer tokens, not cookies: no credentials mode.
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type", "Content-Range", "If-Match"],
        expose_headers=["ETag", "Location", "Retry-After"],
        max_age=600,
    )

    app.include_router(api_router)
    install_openapi(app)
    return app


def __getattr__(name: str) -> FastAPI:
    """Keep ``uvicorn app.main:app`` working without building the app at import.

    The application used to be created when this module was imported, so an
    invalid environment variable broke every import (tests included).
    """
    if name == "app":
        return create_app()
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
