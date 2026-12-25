"""Small JSON-over-HTTP helper shared by the provider adapters (standard library only).

Provider URLs come only from the server's environment (never from a request), so
these calls reach what the owner configured: usually a local server (ComfyUI,
AUTOMATIC1111, Ollama) on 127.0.0.1. Errors become ``ProviderError`` with a stable
code; ``unreachable`` marks connection failures so the router can fall back to the
next provider.
"""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
import uuid
from typing import Any

USER_AGENT = "creative-ai-studio-backend"
# A provider answer larger than this is refused (base64 images included).
MAX_RESPONSE_BYTES = 80 * 1024 * 1024


class ProviderError(Exception):
    """A provider failure; ``retryable`` and ``unreachable`` drive the fallback."""

    def __init__(
        self,
        code: str,
        message: str,
        *,
        retryable: bool = False,
        unreachable: bool = False,
        status: int | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.retryable = retryable
        self.unreachable = unreachable
        self.status = status


def check_base_url(url: str) -> str:
    """The URL without trailing slash; only http and https are accepted."""
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Les adresses des fournisseurs doivent commencer par http:// ou https://.")
    return url.strip().rstrip("/")


def _read(response: Any) -> bytes:
    data = response.read(MAX_RESPONSE_BYTES + 1)
    if len(data) > MAX_RESPONSE_BYTES:
        raise ProviderError(
            "provider_response_too_large", ("La réponse du fournisseur est trop volumineuse.")
        )
    return data


def request(
    method: str,
    url: str,
    *,
    json_body: Any = None,
    data: bytes | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 30.0,
) -> bytes:
    """Send one request and return the raw body; raises ProviderError."""
    all_headers = {"User-Agent": USER_AGENT, "Accept": "application/json"}
    if json_body is not None:
        data = json.dumps(json_body).encode()
        all_headers["Content-Type"] = "application/json"
    all_headers.update(headers or {})
    req = urllib.request.Request(url, data=data, method=method, headers=all_headers)  # noqa: S310 - scheme checked by check_base_url
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:  # noqa: S310
            return _read(response)
    except urllib.error.HTTPError as error:
        status = error.code
        retryable = status in (408, 425, 429) or status >= 500
        detail = ""
        try:
            body = error.read(4096).decode("utf-8", "replace")
            parsed = json.loads(body)
            if isinstance(parsed, dict):
                inner = parsed.get("error", parsed.get("detail", ""))
                if isinstance(inner, dict):
                    inner = inner.get("message", "")
                detail = str(inner)[:300]
        except (ValueError, OSError):
            detail = ""
        message = f"Le fournisseur a répondu HTTP {status}." + (f" {detail}" if detail else "")
        raise ProviderError(
            "provider_http_error", message, retryable=retryable, status=status
        ) from error
    except TimeoutError as error:
        raise ProviderError(
            "provider_timeout", "Le fournisseur n'a pas répondu à temps.", retryable=True
        ) from error
    except (urllib.error.URLError, ConnectionError, OSError) as error:
        raise ProviderError(
            "provider_unreachable",
            "Le fournisseur est injoignable.",
            retryable=True,
            unreachable=True,
        ) from error


def request_json(method: str, url: str, **kwargs: Any) -> Any:
    raw = request(method, url, **kwargs)
    try:
        return json.loads(raw)
    except ValueError as error:
        raise ProviderError(
            "provider_invalid_response",
            ("Le fournisseur a envoyé une réponse qui n'est pas du JSON."),
        ) from error


def multipart(
    fields: dict[str, str], files: dict[str, tuple[str, str, bytes]]
) -> tuple[bytes, str]:
    """A multipart/form-data body; ``files`` maps field -> (filename, content type, bytes)."""
    boundary = f"----cas{uuid.uuid4().hex}"
    parts: list[bytes] = []
    for name, value in fields.items():
        parts.append(
            (
                f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'
            ).encode()
        )
    for name, (filename, content_type, content) in files.items():
        parts.append(
            (
                f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"; '
                f'filename="{filename}"\r\nContent-Type: {content_type}\r\n\r\n'
            ).encode()
            + content
            + b"\r\n"
        )
    parts.append(f"--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"
