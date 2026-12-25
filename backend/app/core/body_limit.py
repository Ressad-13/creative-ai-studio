"""Refuse oversized request bodies before they are read into memory (DEC D6).

A pure ASGI middleware, so the body is never buffered here:

* a declared Content-Length above the limit answers 413 at once, without
  reading a byte;
* a body without Content-Length (chunked) is counted while the application
  reads it; past the limit the reading stops and the answer becomes 413.

Paths in ``streamed`` (the signed media upload, which writes each chunk to
storage in bounded buffers and enforces its own limits) are not limited here.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable

from starlette.types import ASGIApp, Message, Receive, Scope, Send

ERROR_BODY = json.dumps(
    {
        "error": {
            "code": "request_too_large",
            "message": "Le corps de la requête est trop volumineux.",
        }
    }
).encode()


class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp, *, max_bytes: int, streamed: Iterable[str] = ()) -> None:
        self.app = app
        self.max_bytes = max_bytes
        self.streamed = [re.compile(pattern) for pattern in streamed]

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or any(p.fullmatch(scope["path"]) for p in self.streamed):
            await self.app(scope, receive, send)
            return
        declared = _content_length(scope)
        if declared is not None and declared > self.max_bytes:
            await _send_413(send)
            return

        received = 0
        exceeded = False
        started = False

        async def limited_receive() -> Message:
            nonlocal received, exceeded
            if exceeded:
                return {"type": "http.disconnect"}
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > self.max_bytes:
                    exceeded = True
                    return {"type": "http.disconnect"}
            return message

        async def guarded_send(message: Message) -> None:
            nonlocal started
            if exceeded:
                # The application saw a disconnection; answer 413 instead.
                if not started:
                    started = True
                    await _send_413(send)
                return
            if message["type"] == "http.response.start":
                started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, guarded_send)
        except Exception:
            # A handler reading the body sees a disconnection (ClientDisconnect).
            if not exceeded:
                raise
        if exceeded and not started:
            await _send_413(send)


def _content_length(scope: Scope) -> int | None:
    for name, value in scope.get("headers", []):
        if name == b"content-length":
            try:
                return int(value)
            except ValueError:
                return None
    return None


async def _send_413(send: Send) -> None:
    await send(
        {
            "type": "http.response.start",
            "status": 413,
            "headers": [
                (b"content-type", b"application/json"),
                (b"content-length", str(len(ERROR_BODY)).encode()),
                (b"connection", b"close"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": ERROR_BODY})
