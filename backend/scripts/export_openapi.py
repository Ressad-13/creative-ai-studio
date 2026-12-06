"""Export the API contract (OpenAPI schema) to contracts/openapi.json.

The committed contracts/openapi.json is the reference for the web and iOS
clients (API_CONTRACTS.md). tests/test_openapi_contract.py fails when the
code and the committed file differ.

Usage, from backend/:  .venv/bin/python scripts/export_openapi.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
CONTRACT = BACKEND.parent / "contracts" / "openapi.json"


def build_schema() -> dict:
    sys.path.insert(0, str(BACKEND))
    from app.core.config import Settings
    from app.main import create_app

    # Fixed development settings: the schema must not depend on the local
    # environment (.env is ignored).
    app = create_app(Settings(_env_file=None, app_env="development"))
    return app.openapi()


def render(schema: dict) -> str:
    return json.dumps(schema, indent=2, ensure_ascii=False) + "\n"


def main() -> int:
    CONTRACT.parent.mkdir(exist_ok=True)
    CONTRACT.write_text(render(build_schema()), encoding="utf-8")
    print(f"wrote {CONTRACT.relative_to(BACKEND.parent)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
