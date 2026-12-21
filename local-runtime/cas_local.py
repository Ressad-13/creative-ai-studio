"""Creative AI Studio backend running on the user's device (Pyodide, in the browser).

The same FastAPI application as the server (backend/app), with:
- SQLite in a file of the browser's persistent storage instead of PostgreSQL;
- media files in that storage instead of the server's disk;
- the job queue drained right after each request instead of a worker process;
- the in-memory rate limiter instead of Redis.

Nothing leaves the device. ``handle()`` receives one HTTP request from the web
app (through the service worker) and returns the response.
"""

from __future__ import annotations

import hashlib
import sys
import types
from pathlib import Path

DATA_DIR = Path("/cas-data")
PBKDF2_ITERATIONS = 20_000


def _install_stubs() -> None:
    # psycopg and redis are only used by the server's health probes; they cannot
    # run in a browser and are never called here (no DATABASE_URL to PostgreSQL,
    # no REDIS_URL).
    def unavailable(module_name: str):
        def __getattr__(attr: str):
            if attr.startswith("__"):
                raise AttributeError(attr)

            class Unavailable:
                def __init__(self, *args, **kwargs):
                    raise RuntimeError(f"{module_name}.{attr} is not available on the device")

            return Unavailable

        return __getattr__

    for name in ("psycopg", "redis", "redis.asyncio"):
        module = types.ModuleType(name)
        module.__getattr__ = unavailable(name)
        sys.modules[name] = module
    sys.modules["redis"].asyncio = sys.modules["redis.asyncio"]
    # The browser build of Python has no OpenSSL (no scrypt, no pbkdf2_hmac).
    # The account password only protects data already stored on this device:
    # PBKDF2-HMAC-SHA256 written with the standard hmac module stands in for it.
    if not hasattr(hashlib, "scrypt"):
        import hmac

        def scrypt(password, *, salt, n, r, p, maxmem=0, dklen=64):  # noqa: ARG001
            salt = salt + f"{n}:{r}:{p}".encode()
            out = b""
            block = 1
            while len(out) < dklen:
                u = hmac.digest(password, salt + block.to_bytes(4, "big"), "sha256")
                acc = int.from_bytes(u, "big")
                for _ in range(PBKDF2_ITERATIONS - 1):
                    u = hmac.digest(password, u, "sha256")
                    acc ^= int.from_bytes(u, "big")
                out += acc.to_bytes(32, "big")
                block += 1
            return out[:dklen]

        hashlib.scrypt = scrypt


_install_stubs()


def _run_threads_inline() -> None:
    # The browser has no threads: FastAPI runs plain `def` endpoints and file
    # streaming "in a thread pool" through anyio, which runs them inline here.
    import anyio.to_thread

    async def run_sync(func, *args, abandon_on_cancel=False, cancellable=None, limiter=None):  # noqa: ARG001
        return func(*args)

    anyio.to_thread.run_sync = run_sync


_run_threads_inline()

from app.core.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402
from app.workers.jobs import run_once  # noqa: E402

_state: dict[str, object] = {}


def start(origin: str, api_prefix: str = "") -> None:
    """Creates the application and its database on first use.

    ``api_prefix`` is the path the web app calls the API under (for example
    ``/creative-ai-studio/__api``): it becomes the ASGI root path, so links the
    API returns (media files, downloads) point back through the service worker.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    settings = Settings(
        _env_file=None,
        app_env="development",
        database_url=f"sqlite:///{DATA_DIR / 'cas.sqlite3'}",
        redis_url=None,
        media_storage_path=DATA_DIR / "media",
        cors_origins=[origin],
        # Signed upload and download links go back through the service worker.
        public_api_url=f"{origin}{api_prefix.rstrip('/')}",
        secret_key=_secret_key(),
    )
    application = create_app(settings)
    application.state.database.create_all()
    _probe_device_database(application.state.database)
    _state.update(app=application, settings=settings, api_prefix=api_prefix.rstrip("/"))


def _probe_device_database(database) -> None:
    """Health check of the on-device SQLite database (the server one dials PostgreSQL)."""
    from sqlalchemy import text

    from app.infrastructure import probes

    async def check_postgres(url, timeout_seconds):  # noqa: ARG001
        async def probe() -> None:
            with database.sessions() as db:
                if db.execute(text("SELECT 1")).scalar() != 1:
                    raise RuntimeError("Unexpected probe result")

        return await probes._timed("database", probe, timeout_seconds)

    async def check_redis(url, timeout_seconds):  # noqa: ARG001
        # Nothing on the device uses Redis (jobs run in the page's engine): say so instead of "degraded".
        return probes.DependencyCheck(status="ok", detail="Not needed on this device: the on-device engine runs without Redis.")

    probes.check_postgres = check_postgres
    probes.check_redis = check_redis


def _secret_key() -> str:
    path = DATA_DIR / "secret.key"
    if not path.exists():
        import secrets

        path.write_text(secrets.token_urlsafe(48))
    return path.read_text()


def _drain_jobs(limit: int = 20) -> None:
    application = _state["app"]
    for _ in range(limit):
        if run_once(application.state.database, _state["settings"], worker_id="device") is None:
            return


async def handle(method: str, url: str, headers: list, body: bytes) -> dict:
    """Runs one request through the ASGI application; returns status, headers, body."""
    from urllib.parse import urlsplit

    application = _state["app"]
    parts = urlsplit(url)
    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": parts.scheme or "https",
        "path": parts.path,
        "raw_path": parts.path.encode(),
        "query_string": parts.query.encode(),
        "root_path": _state.get("api_prefix", ""),
        "headers": [(k.lower().encode(), v.encode()) for k, v in headers],
        "client": ("127.0.0.1", 0),
        "server": (parts.hostname or "device", parts.port or 443),
    }
    received = False

    async def receive():
        nonlocal received
        if received:
            return {"type": "http.disconnect"}
        received = True
        return {"type": "http.request", "body": bytes(body), "more_body": False}

    response: dict = {"status": 500, "headers": [], "body": bytearray()}

    async def send(message):
        if message["type"] == "http.response.start":
            response["status"] = message["status"]
            response["headers"] = [(k.decode(), v.decode()) for k, v in message["headers"]]
        elif message["type"] == "http.response.body":
            response["body"].extend(message.get("body", b""))

    await application(scope, receive, send)
    if method.upper() not in ("GET", "HEAD", "OPTIONS"):
        _drain_jobs()
    response["body"] = bytes(response["body"])
    return response


def run_pending_jobs() -> None:
    _drain_jobs()
