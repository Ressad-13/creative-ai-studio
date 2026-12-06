"""Create the skeleton of a backend feature module (PARALLEL_DEVELOPMENT.md).

    .venv/bin/python scripts/new_module.py <name> [--backend-dir PATH]

Creates, without overwriting anything:

    app/api/routes/<name>.py   router under /api/v1/<name-with-dashes>, discovered automatically
    app/schemas/<name>.py      request and response models (extend ResponseModel)
    app/services/<name>.py     business logic, independent of HTTP
    tests/test_<name>_api.py   checks that the router is registered under its prefix

The skeleton contains no endpoint: endpoints are added with their tests, and the
contract is then regenerated (scripts/export_openapi.py, npm run api:types).
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

NAME = re.compile(r"^[a-z][a-z0-9_]{1,39}$")
RESERVED = {"health", "base", "deps", "router", "routes", "main", "core", "test"}

ROUTE = '''"""{title} API (/api/v1/{slug}).

Contract conventions: API_CONTRACTS.md. Add each endpoint with its tests, then
regenerate contracts/openapi.json and the TypeScript types.
"""

from fastapi import APIRouter

router = APIRouter(prefix="/api/v1/{slug}", tags=["{name}"])
'''

SCHEMAS = '''"""{title} request and response models.

Response models extend app.schemas.base.ResponseModel.
"""
'''

SERVICE = '''"""{title} business logic, independent of HTTP."""
'''

TEST = """from app.api.router import discover_route_modules
from app.api.routes import {name}


def test_router_is_discovered_under_its_prefix():
    assert {name} in discover_route_modules()
    assert {name}.router.prefix == "/api/v1/{slug}"
"""


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("name", help="module name, snake_case (for example: projects)")
    parser.add_argument("--backend-dir", type=Path, default=Path(__file__).resolve().parent.parent)
    args = parser.parse_args(argv)

    name = args.name
    if not NAME.match(name) or name in RESERVED:
        print(f"invalid or reserved module name: {name!r}", file=sys.stderr)
        return 2
    values = {"name": name, "slug": name.replace("_", "-"), "title": name.replace("_", " ").title()}
    files = {
        Path("app/api/routes") / f"{name}.py": ROUTE,
        Path("app/schemas") / f"{name}.py": SCHEMAS,
        Path("app/services") / f"{name}.py": SERVICE,
        Path("tests") / f"test_{name}_api.py": TEST,
    }
    root = args.backend_dir
    existing = [str(path) for path in files if (root / path).exists()]
    if existing:
        print(f"refusing to overwrite: {', '.join(existing)}", file=sys.stderr)
        return 1
    for path, template in files.items():
        (root / path).write_text(template.format(**values), encoding="utf-8")
        print(f"created {path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
