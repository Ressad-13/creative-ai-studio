from fastapi import APIRouter

from app.api.routes import health

# Root router. Operational endpoints (/health) live at the root; future
# feature routers will be mounted under a versioned prefix such as /api/v1.
api_router = APIRouter()
api_router.include_router(health.router)
