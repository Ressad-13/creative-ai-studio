"""Base classes of the registered operation parameter models (photo.*, video.*, audio.*).

Parameters are validated in strict JSON mode (services/operations_types.py):
unknown fields are refused, numbers must be JSON numbers, booleans JSON booleans.
The JSON Schema of each model is published by the operation catalog
(GET /api/v1/projects/operation-types).
"""

from __future__ import annotations

from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, model_validator

# The longest time value accepted anywhere (24 hours, in milliseconds).
MAX_TIME_MS = 24 * 60 * 60 * 1000

TimeMs = Annotated[int, Field(ge=0, le=MAX_TIME_MS)]


class OperationParameters(BaseModel):
    """Parameters of a registered operation type: unknown fields are refused."""

    model_config = ConfigDict(extra="forbid")


class NonEmptyParameters(OperationParameters):
    """All fields optional, at least one required (each field sets that value only)."""

    model_config = ConfigDict(json_schema_extra={"minProperties": 1})

    @model_validator(mode="after")
    def _at_least_one(self):
        if not self.model_fields_set:
            raise ValueError("au moins un paramètre est obligatoire")
        return self
