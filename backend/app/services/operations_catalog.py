"""Operation catalog built from the registry (services/operations_types.py)."""

from __future__ import annotations

import inspect
from functools import cache
from typing import Any

from app.schemas.operations_audio import AUDIO_NAMESPACE, AUDIO_STATE_SCHEMA_VERSION
from app.schemas.operations_catalog import (
    OperationCatalog,
    OperationNamespace,
    OperationTypeDescription,
)
from app.schemas.operations_parameters import OperationParameters
from app.schemas.operations_photo import PHOTO_NAMESPACE, PHOTO_STATE_SCHEMA_VERSION
from app.schemas.operations_video import VIDEO_NAMESPACE, VIDEO_STATE_SCHEMA_VERSION
from app.services.operations import RESERVED_NAMESPACE
from app.services.operations_types import NAMESPACES

STATE_ENDPOINT = "/api/v1/projects/{project_id}/%s-state"

# Namespace prefix -> (state schema version, project kinds of its state endpoint).
_STATES: dict[str, tuple[int, list[str]]] = {
    PHOTO_NAMESPACE: (PHOTO_STATE_SCHEMA_VERSION, ["photo"]),
    VIDEO_NAMESPACE: (VIDEO_STATE_SCHEMA_VERSION, ["video", "mixed"]),
    AUDIO_NAMESPACE: (AUDIO_STATE_SCHEMA_VERSION, ["audio", "mixed"]),
}


def _is_nullable(schema: dict[str, Any]) -> bool:
    options = schema.get("anyOf", [schema])
    return any(option.get("type") == "null" for option in options)


def parameters_schema(model: type[OperationParameters]) -> dict[str, Any]:
    """The JSON Schema of a parameters model.

    An optional field that must not be null when sent (e.g. ``exposure``) has the
    pydantic default null, which is not a valid value: that default is dropped.
    """
    schema = model.model_json_schema()
    # Nested models (e.g. the hue ranges of photo.hsl) are listed under $defs.
    nested = [definition.get("properties", {}) for definition in schema.get("$defs", {}).values()]
    for properties in [schema.get("properties", {}), *nested]:
        for prop in properties.values():
            if "default" in prop and prop["default"] is None and not _is_nullable(prop):
                del prop["default"]
    schema["description"] = _description(model)
    return schema


def _description(model: type[OperationParameters]) -> str:
    return " ".join(inspect.cleandoc(model.__doc__ or "").split())


@cache
def operation_catalog() -> OperationCatalog:
    namespaces = []
    types = []
    for namespace in NAMESPACES:
        name = namespace.prefix.rstrip(".")
        version, kinds = _STATES[namespace.prefix]
        namespaces.append(
            OperationNamespace(
                namespace=name,
                state_endpoint=STATE_ENDPOINT % name,
                state_schema_version=version,
                project_kinds=kinds,
            )
        )
        for type, model in namespace.types.items():
            types.append(
                OperationTypeDescription(
                    type=type,
                    namespace=name,
                    name=type.removeprefix(namespace.prefix),
                    description=_description(model),
                    parameters_schema=parameters_schema(model),
                )
            )
    types.sort(key=lambda t: t.type)
    return OperationCatalog(
        reserved_namespaces=[RESERVED_NAMESPACE.rstrip(".")],
        namespaces=namespaces,
        types=types,
    )
