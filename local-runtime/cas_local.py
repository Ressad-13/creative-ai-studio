"""Creative AI Studio backend running on the user's device (Pyodide, in the browser).

The same FastAPI application as the server (backend/app), with:
- SQLite in a file of the browser's persistent storage instead of PostgreSQL;
- media files in that storage instead of the server's disk;
- the job queue drained right after each request instead of a worker process;
- the in-memory rate limiter instead of Redis.

Nothing leaves the device, except the AI requests the user turns on: with their own
key for an OpenAI-compatible service (Gemini, Groq, OpenRouter...), saved only in
this storage, the assistant and image generation call that service directly from
the browser. ``handle()`` receives one HTTP request from the web app (through the
service worker) and returns the response.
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

        def scrypt(password, *, salt, n, r, p, maxmem=0, dklen=64):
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

    async def run_sync(func, *args, abandon_on_cancel=False, cancellable=None, limiter=None):
        return func(*args)

    anyio.to_thread.run_sync = run_sync


_run_threads_inline()

from app.core.config import Settings
from app.main import create_app
from app.workers.jobs import run_once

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
    _enable_http()
    _apply_ai_settings(_load_ai_settings())


def _probe_device_database(database) -> None:
    """Health check of the on-device SQLite database (the server one dials PostgreSQL)."""
    from app.infrastructure import probes
    from sqlalchemy import text

    async def check_postgres(url, timeout_seconds):
        async def probe() -> None:
            with database.sessions() as db:
                if db.execute(text("SELECT 1")).scalar() != 1:
                    raise RuntimeError("Unexpected probe result")

        return await probes._timed("database", probe, timeout_seconds)

    async def check_redis(url, timeout_seconds):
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


# --- AI with the user's own key (device only) -----------------------------------

AI_FILE = DATA_DIR / "ai-provider.json"
AI_FIELDS = ("base_url", "chat_model", "image_model")


def _enable_http() -> None:
    """urllib through the browser (synchronous XHR, allowed in a Web Worker)."""
    try:
        import pyodide_http

        pyodide_http.patch_all()
    except ImportError:  # outside the browser (tests)
        pass


def _load_ai_settings() -> dict | None:
    import json

    try:
        data = json.loads(AI_FILE.read_text())
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) and data.get("api_key") and data.get("base_url") else None


def _apply_ai_settings(data: dict | None) -> None:
    from app.services import generation_providers as providers

    if data is None:
        providers.configure_provider_settings(providers.ProviderSettings(_env_file=None))
        return
    providers.configure_provider_settings(
        providers.ProviderSettings(
            _env_file=None,
            generation_openai_enabled=True,
            generation_openai_base_url=data["base_url"],
            generation_openai_api_key=data["api_key"],
            generation_openai_chat_model=data.get("chat_model", ""),
            generation_openai_image_model=data.get("image_model", ""),
        )
    )


def _public_ai(data: dict | None) -> dict:
    """What the page may see: never the key itself."""
    if data is None:
        return {"configured": False, "base_url": "", "chat_model": "", "image_model": "", "has_key": False}
    return {"configured": True, **{k: data.get(k, "") for k in AI_FIELDS}, "has_key": True}


def _json_response(status: int, payload: object) -> dict:
    import json

    return {
        "status": status,
        "headers": [("content-type", "application/json"), ("cache-control", "no-store")],
        "body": json.dumps(payload).encode(),
    }


def _ai_error(status: int, code: str, message: str) -> dict:
    return _json_response(status, {"error": {"code": code, "message": message}})


def _clean_base_url(value: object) -> str:
    from urllib.parse import urlsplit

    from app.services.generation_provider_http import check_base_url

    url = check_base_url(str(value or ""))
    host = urlsplit(url).hostname or ""
    if not url.startswith("https://") and host not in ("localhost", "127.0.0.1"):
        raise ValueError("Use an https:// address, so the key is never sent in clear.")
    return url


def _device_ai(method: str, sub: str, body: bytes) -> dict:
    """/__device/ai: the user's AI provider on this device (GET, PUT, DELETE, GET /models)."""
    import json

    from app.services.generation_provider_http import ProviderError, request_json

    current = _load_ai_settings()
    if sub == "" and method == "GET":
        return _json_response(200, _public_ai(current))
    if sub == "" and method == "DELETE":
        AI_FILE.unlink(missing_ok=True)
        _apply_ai_settings(None)
        return _json_response(200, _public_ai(None))
    if method not in ("PUT", "POST"):
        return _ai_error(405, "method_not_allowed", "Method not allowed.")
    try:
        payload = json.loads(bytes(body) or b"{}")
        if not isinstance(payload, dict):
            raise TypeError("Expected a JSON object.")
        base_url = _clean_base_url(payload.get("base_url"))
    except (ValueError, TypeError) as error:
        return _ai_error(422, "invalid_provider", str(error))
    key = str(payload.get("api_key") or "").strip()
    if not key and current and current.get("base_url") == base_url:
        key = current["api_key"]  # keep the saved key for the same service
    if not key or len(key) > 500:
        return _ai_error(422, "invalid_key", "Paste the API key of this service.")
    if sub == "/models":
        # Lists the models of the service with this key (nothing is saved).
        try:
            data = request_json("GET", f"{base_url}/models", headers={"Authorization": f"Bearer {key}"}, timeout=30)
        except ProviderError as error:
            return _ai_error(502, error.code, error.message)
        items = data.get("data", []) if isinstance(data, dict) else []
        ids = sorted({str(item.get("id")) for item in items if isinstance(item, dict) and item.get("id")})
        return _json_response(200, {"models": ids[:500]})
    if sub != "":
        return _ai_error(404, "not_found", "Not found.")
    chat_model = str(payload.get("chat_model") or "").strip()[:200]
    image_model = str(payload.get("image_model") or "").strip()[:200]
    if not chat_model and not image_model:
        return _ai_error(422, "invalid_model", "Choose a model for the assistant or for images.")
    saved = {"base_url": base_url, "api_key": key, "chat_model": chat_model, "image_model": image_model}
    AI_FILE.write_text(json.dumps(saved))
    _apply_ai_settings(saved)
    return _json_response(200, _public_ai(saved))


async def handle(method: str, url: str, headers: list, body: bytes) -> dict:
    """Runs one request through the ASGI application; returns status, headers, body."""
    from urllib.parse import urlsplit

    application = _state["app"]
    parts = urlsplit(url)
    marker = parts.path.find("/__device/ai")
    if marker != -1:
        return _device_ai(method.upper(), parts.path[marker + len("/__device/ai"):].rstrip("/"), body)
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
