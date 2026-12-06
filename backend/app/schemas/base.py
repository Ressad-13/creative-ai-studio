from pydantic import BaseModel, ConfigDict


class ResponseModel(BaseModel):
    """Base class of API response bodies.

    Fields with a default value are always serialized, so the OpenAPI contract
    marks them as required in responses (the generated TypeScript and Swift
    types then match what the clients actually receive).
    """

    model_config = ConfigDict(json_schema_serialization_defaults_required=True)
