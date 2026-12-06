"""OpenAPI document: the real error body on every operation.

FastAPI documents validation errors with its own HTTPValidationError schema,
which does not match the bodies this API returns (app/core/errors.py). The
schema is rewritten so that every 422, and a 500 on every operation, refer to
ErrorResponse; generated clients (TypeScript, Swift) then type errors correctly.
"""

from typing import Any

from fastapi import FastAPI
from fastapi.openapi.utils import get_openapi

from app.schemas.errors import ERROR_DESCRIPTIONS, ErrorResponse

ERROR_REF = {"$ref": "#/components/schemas/ErrorResponse"}


def _error_content() -> dict[str, Any]:
    return {"application/json": {"schema": dict(ERROR_REF)}}


def build_openapi(app: FastAPI) -> dict[str, Any]:
    schema = get_openapi(
        title=app.title, version=app.version, routes=app.routes, description=app.description
    )
    components = schema.setdefault("components", {}).setdefault("schemas", {})
    for name, definition in (
        ErrorResponse.model_json_schema(ref_template="#/components/schemas/{model}")
        .pop("$defs", {})
        .items()
    ):
        components.setdefault(name, definition)
    components.setdefault(
        "ErrorResponse",
        ErrorResponse.model_json_schema(ref_template="#/components/schemas/{model}"),
    )
    components["ErrorResponse"].pop("$defs", None)
    for path_item in schema.get("paths", {}).values():
        for operation in path_item.values():
            responses = operation.setdefault("responses", {})
            if "422" in responses:
                responses["422"] = {
                    "description": ERROR_DESCRIPTIONS[422],
                    "content": _error_content(),
                }
            responses.setdefault(
                "500", {"description": ERROR_DESCRIPTIONS[500], "content": _error_content()}
            )
    for unused in ("HTTPValidationError", "ValidationError"):
        components.pop(unused, None)
    return schema


def install_openapi(app: FastAPI) -> None:
    def openapi() -> dict[str, Any]:
        if app.openapi_schema is None:
            app.openapi_schema = build_openapi(app)
        return app.openapi_schema

    app.openapi = openapi  # type: ignore[method-assign]
