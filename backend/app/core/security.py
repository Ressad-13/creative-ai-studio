"""HTTP security headers for API responses.

The API only returns JSON, so the policy is strict: nothing may be loaded or
framed from its responses. The interactive docs (development only) load the
Swagger UI from a CDN and are left without a Content-Security-Policy.
"""

from collections.abc import Awaitable, Callable

from fastapi import Request, Response

API_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
}
DOCS_PATHS = ("/docs", "/openapi.json")


async def add_security_headers(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    response = await call_next(request)
    is_docs = request.url.path.startswith(DOCS_PATHS)
    for name, value in API_SECURITY_HEADERS.items():
        if is_docs and name == "Content-Security-Policy":
            continue
        response.headers.setdefault(name, value)
    return response
