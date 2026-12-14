"""Fake local HTTP servers for the provider adapter tests (no tests here).

They exist only in backend/tests: each one answers like the real API of ComfyUI,
AUTOMATIC1111, Ollama or an OpenAI-compatible server closely enough to exercise the
adapters over real HTTP. The application never uses or shows them.
"""

from __future__ import annotations

import base64
import json
import socket
import threading
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import pytest

from app.services import generation_providers
from app.services.generation_providers import ProviderSettings
from tests.test_media_support import image_bytes

Handler = Callable[["Request"], tuple[int, Any]]


@dataclass
class Request:
    method: str
    path: str
    headers: dict[str, str]
    body: bytes

    def json(self) -> Any:
        return json.loads(self.body or b"null")


@dataclass
class FakeServer:
    routes: dict[tuple[str, str], Handler]
    requests: list[Request] = field(default_factory=list)
    url: str = ""

    def calls(self, method: str, prefix: str) -> list[Request]:
        return [r for r in self.requests if r.method == method and r.path.startswith(prefix)]


@contextmanager
def serve(routes: dict[tuple[str, str], Handler]) -> Iterator[FakeServer]:
    """Serve ``routes`` ((method, path prefix) -> handler) on 127.0.0.1."""
    server_state = FakeServer(routes=routes)

    class _Handler(BaseHTTPRequestHandler):
        def log_message(self, *args: object) -> None:
            pass

        def _handle(self) -> None:
            length = int(self.headers.get("Content-Length") or 0)
            request = Request(self.command, self.path, dict(self.headers), self.rfile.read(length))
            server_state.requests.append(request)
            match = None
            for (method, prefix), handler in sorted(
                server_state.routes.items(), key=lambda item: -len(item[0][1])
            ):
                if method == self.command and self.path.startswith(prefix):
                    match = handler
                    break
            status, payload = match(request) if match else (404, {"error": "not found"})
            data = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
            self.send_response(status)
            self.send_header(
                "Content-Type",
                "application/octet-stream" if isinstance(payload, bytes) else "application/json",
            )
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        do_GET = do_POST = _handle

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
    server_state.url = f"http://127.0.0.1:{httpd.server_address[1]}"
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield server_state
    finally:
        httpd.shutdown()
        httpd.server_close()


def closed_port_url() -> str:
    """A local URL where nothing listens (connection refused)."""
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    return f"http://127.0.0.1:{port}"


PNG = image_bytes((40, 30))
PNG_B64 = base64.b64encode(PNG).decode()


def a1111_routes(image: bytes = PNG) -> dict[tuple[str, str], Handler]:
    encoded = base64.b64encode(image).decode()
    return {
        ("GET", "/sdapi/v1/progress"): lambda r: (200, {"progress": 0.5, "eta_relative": 1}),
        ("POST", "/sdapi/v1/txt2img"): lambda r: (200, {"images": [encoded], "info": "{}"}),
        ("POST", "/sdapi/v1/img2img"): lambda r: (200, {"images": [encoded], "info": "{}"}),
        ("POST", "/sdapi/v1/interrupt"): lambda r: (200, {}),
    }


def comfyui_routes(image: bytes = PNG) -> dict[tuple[str, str], Handler]:
    return {
        ("GET", "/system_stats"): lambda r: (200, {"system": {}, "devices": []}),
        ("POST", "/prompt"): lambda r: (200, {"prompt_id": "p-1", "number": 1}),
        ("GET", "/history/p-1"): lambda r: (
            200,
            {
                "p-1": {
                    "status": {"status_str": "success", "completed": True},
                    "outputs": {
                        "9": {
                            "images": [
                                {"filename": "cas_0001.png", "subfolder": "", "type": "output"}
                            ]
                        }
                    },
                }
            },
        ),
        ("GET", "/view"): lambda r: (200, image),
        ("POST", "/upload/image"): lambda r: (
            200,
            {"name": "in.png", "subfolder": "", "type": "input"},
        ),
        ("POST", "/interrupt"): lambda r: (200, {}),
        ("POST", "/queue"): lambda r: (200, {}),
    }


def ollama_routes(
    reply: dict[str, Any] | None = None, *, tools_supported: bool = True
) -> dict[tuple[str, str], Handler]:
    def chat(request: Request) -> tuple[int, Any]:
        body = request.json()
        if "tools" in body and not tools_supported:
            return 400, {"error": "registry.ollama.ai/library/tiny does not support tools"}
        return 200, {
            "model": body["model"],
            "message": reply or {"role": "assistant", "content": "Hello."},
            "done": True,
        }

    return {
        ("GET", "/api/tags"): lambda r: (200, {"models": [{"name": "llama3.1:latest"}]}),
        ("POST", "/api/chat"): chat,
    }


def openai_routes() -> dict[tuple[str, str], Handler]:
    return {
        ("GET", "/v1/models"): lambda r: (200, {"data": [{"id": "m"}]}),
        ("POST", "/v1/images/generations"): lambda r: (200, {"data": [{"b64_json": PNG_B64}]}),
        ("POST", "/v1/chat/completions"): lambda r: (
            200,
            {
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": "Sure.",
                            "tool_calls": [
                                {
                                    "id": "c1",
                                    "type": "function",
                                    "function": {
                                        "name": "open_studio",
                                        "arguments": json.dumps({"studio": "photo-studio"}),
                                    },
                                }
                            ],
                        }
                    }
                ]
            },
        ),
    }


def configure(**values: Any) -> ProviderSettings:
    """Use exactly these provider settings (no environment, no .env)."""
    settings = ProviderSettings(_env_file=None, **values)  # type: ignore[call-arg]
    generation_providers.configure_provider_settings(settings)
    return settings


@pytest.fixture
def providers_off() -> Iterator[None]:
    """No provider configured, whatever the developer's environment says."""
    configure()
    yield
    generation_providers.configure_provider_settings(None)
