"""The committed API contract must match the code.

When an endpoint or a schema changes on purpose, regenerate the contract with
``python scripts/export_openapi.py`` and the TypeScript types with
``npm run api:types``, then commit all three together (API_CONTRACTS.md).
"""

import importlib.util
from pathlib import Path

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "export_openapi.py"


def load_exporter():
    spec = importlib.util.spec_from_file_location("export_openapi", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_committed_contract_matches_the_code():
    exporter = load_exporter()
    assert exporter.CONTRACT.is_file(), (
        "contracts/openapi.json is missing: run scripts/export_openapi.py"
    )
    committed = exporter.CONTRACT.read_text(encoding="utf-8")
    assert committed == exporter.render(exporter.build_schema()), (
        "contracts/openapi.json is out of date: run scripts/export_openapi.py "
        "and npm run api:types, then commit the result"
    )


def test_contract_is_independent_of_the_environment(monkeypatch):
    exporter = load_exporter()
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("CORS_ORIGINS", "https://example.test")
    schema = exporter.build_schema()
    assert schema["info"]["title"] == "Creative AI Studio API"
    assert "/health" in schema["paths"]
