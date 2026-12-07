"""Machine-readable catalog of the registered operation types (GET .../operation-types).

For a future planner (and for clients): every type that POST
/api/v1/projects/{id}/operations validates, with the JSON Schema of its
parameters generated from the pydantic models, so that only valid operations
can be proposed. No AI is involved here.
"""

from __future__ import annotations

from typing import Any

from pydantic import Field

from app.schemas.base import ResponseModel

OPERATION_CATALOG_VERSION = 1
JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema"


class OperationNamespace(ResponseModel):
    namespace: str = Field(description='E.g. "video"; its types start with "video.".')
    state_endpoint: str = Field(description="The endpoint returning the replayed state.")
    state_schema_version: int = Field(description="schema_version of that state.")
    project_kinds: list[str] = Field(
        description="Project kinds the state endpoint answers for (others: 409)."
    )


class OperationTypeDescription(ResponseModel):
    type: str = Field(description='Full type, e.g. "video.clip_trim".')
    namespace: str
    name: str = Field(description='The type without its namespace, e.g. "clip_trim".')
    description: str
    parameters_schema: dict[str, Any] = Field(
        description="JSON Schema (draft 2020-12) of the parameters object. Values are "
        "absolute. Validation is strict (numbers must be JSON numbers, booleans JSON "
        "booleans, unknown fields refused); rules across fields and against the project "
        "(media, clips, durations) are stated in the description."
    )


class OperationCatalog(ResponseModel):
    catalog_version: int = Field(
        default=OPERATION_CATALOG_VERSION,
        description="Incremented when a type is removed or changes incompatibly; types and "
        "optional fields may be added without a change.",
    )
    json_schema_dialect: str = JSON_SCHEMA_DIALECT
    reserved_namespaces: list[str] = Field(
        description="Namespaces written by the server only (refused in POST .../operations)."
    )
    namespaces: list[OperationNamespace]
    types: list[OperationTypeDescription] = Field(description="Ordered by type.")
