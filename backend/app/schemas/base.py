from typing import Any

from pydantic import BaseModel, ConfigDict, model_validator


def _contains_nul(value: Any) -> bool:
    if isinstance(value, str):
        return "\x00" in value
    if isinstance(value, dict):
        return any(_contains_nul(k) or _contains_nul(v) for k, v in value.items())
    if isinstance(value, list | tuple):
        return any(_contains_nul(item) for item in value)
    return False


class RequestModel(BaseModel):
    """Base class of API request bodies.

    Text containing the NUL character (U+0000) is refused with a validation error:
    PostgreSQL cannot store it, so it would otherwise fail later with a server error.
    """

    @model_validator(mode="before")
    @classmethod
    def _refuse_nul_characters(cls, data: Any) -> Any:
        if _contains_nul(data):
            raise ValueError("Le texte ne doit pas contenir le caractère NUL.")
        return data


class ResponseModel(BaseModel):
    """Base class of API response bodies.

    Fields with a default value are always serialized, so the OpenAPI contract
    marks them as required in responses (the generated TypeScript and Swift
    types then match what the clients actually receive).
    """

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
