import logging

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import API_VERSION, Settings, get_settings
from app.core.errors import catch_unhandled_exceptions, register_exception_handlers
from app.services.health import DependencyHealth


def create_app(settings: Settings | None = None) -> FastAPI:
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
    app.dependency_overrides[get_settings] = lambda: settings
    # One cache per application instance (see app/services/health.py).
    app.state.dependency_health = DependencyHealth(settings)

    register_exception_handlers(app)

    # Order matters: middleware added last is outermost. CORS must wrap the
    # error-catching middleware so that 500 responses also carry CORS headers.
    app.middleware("http")(catch_unhandled_exceptions)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        # Only GET routes exist today; widen this list when a route needs it.
        allow_methods=["GET"],
        allow_headers=["Content-Type", "Authorization"],
        max_age=600,
    )

    app.include_router(api_router)
    return app


app = create_app()
