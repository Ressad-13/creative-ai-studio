"""Error response body, shared by every route (backend/app/core/errors.py).

Routes declare the errors they can return with ``error_responses``::

    @router.get("/{id}", responses=error_responses(401, 404))
"""

from typing import Any

from pydantic import BaseModel, ConfigDict, Field

ERROR_DESCRIPTIONS = {
    400: "Bad request",
    401: "Missing, invalid or expired access token",
    403: "Not allowed",
    404: "Not found (or owned by another user)",
    409: "Conflict (for example an outdated version)",
    413: "Payload too large",
    415: "Unsupported media type",
    416: "Range not satisfiable",
    422: "Validation error",
    429: "Too many requests; retry after the Retry-After header",
    500: "Internal error",
    503: "Service unavailable",
}


class ErrorDetail(BaseModel):
    location: list[str | int]
    message: str


class ErrorBody(BaseModel):
    # Error-specific fields may be added next to code and message.
    model_config = ConfigDict(extra="allow")

    code: str = Field(description="Stable snake_case error code, e.g. not_found.")
    message: str = Field(description="Human-readable message, safe to display.")
    details: list[ErrorDetail] | None = Field(
        default=None, description="Validation errors (code validation_error)."
    )


class ErrorResponse(BaseModel):
    error: ErrorBody


def error_responses(*status_codes: int) -> dict[int | str, dict[str, Any]]:
    return {
        code: {"model": ErrorResponse, "description": ERROR_DESCRIPTIONS.get(code, "Error")}
        for code in status_codes
    }
