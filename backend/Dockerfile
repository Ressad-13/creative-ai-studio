FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1

WORKDIR /app

# Every package, including transitive ones, is pinned and verified against its
# SHA-256 hash (requirements.lock, generated from pyproject.toml). --no-deps
# guarantees nothing outside the lock file is installed. The application is run
# from /app (uvicorn imports app.main from the working directory), so no build
# backend is downloaded at build time.
COPY requirements.lock ./
RUN pip install --require-hashes --no-deps -r requirements.lock \
    && useradd --system --uid 10001 appuser \
    && mkdir -p /data/media && chown appuser /data/media
COPY app ./app
# Database migrations: docker compose run --rm backend alembic upgrade head
COPY alembic.ini ./
COPY migrations ./migrations

USER appuser
EXPOSE 8000

# Liveness only: the healthcheck must not open database connections.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health/live', timeout=4)"

CMD ["uvicorn", "--factory", "app.main:create_app", "--host", "0.0.0.0", "--port", "8000"]
