"""The contract documents the real error body (app/core/openapi.py)."""

from fastapi import APIRouter
from fastapi.testclient import TestClient
from pydantic import BaseModel

from app.schemas.errors import error_responses

ERROR_REF = "#/components/schemas/ErrorResponse"


class Body(BaseModel):
    name: str


def test_every_operation_documents_errors_with_error_response(client: TestClient) -> None:
    router = APIRouter()

    @router.post("/test/items", responses=error_responses(401, 409))
    def create(body: Body) -> Body:
        return body

    client.app.include_router(router)
    schema = client.get("/openapi.json").json()
    components = schema["components"]["schemas"]
    assert "HTTPValidationError" not in components
    assert {"ErrorResponse", "ErrorBody", "ErrorDetail"} <= set(components)
    for path_item in schema["paths"].values():
        for operation in path_item.values():
            assert operation["responses"]["500"]["content"]["application/json"]["schema"] == {
                "$ref": ERROR_REF
            }
    responses = schema["paths"]["/test/items"]["post"]["responses"]
    for code in ("401", "409", "422"):
        assert responses[code]["content"]["application/json"]["schema"]["$ref"] == ERROR_REF


def test_validation_error_body_matches_the_schema(client: TestClient) -> None:
    router = APIRouter()

    @router.post("/test/items")
    def create(body: Body) -> Body:
        return body

    client.app.include_router(router)
    error = client.post("/test/items", json={}).json()["error"]
    assert error["code"] == "validation_error"
    assert error["details"][0]["location"] == ["body", "name"]
