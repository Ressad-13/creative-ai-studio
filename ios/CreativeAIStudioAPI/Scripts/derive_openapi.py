"""Derive the Swift generator's input from contracts/openapi.json (single source of truth).

swift-openapi-generator 1.14 drops every schema written `anyOf: [X, {"type": "null"}]`
("Schema null is not supported"), which is how FastAPI/pydantic publish optional
values (next_cursor, deleted_at, project_id, width...). Without this step the
generated types silently lose those properties. This script rewrites only that
pattern into an equivalent form the generator understands, and changes nothing else:

* `anyOf: [{"type": T, ...}, {"type": "null"}]` becomes `{"type": [T, "null"], ...}`
  (OpenAPI 3.1 type array: the property stays required and becomes nullable, i.e. a
  Swift optional);
* `anyOf: [{"$ref": R}, {"type": "null"}]` (or several non-null alternatives) loses
  its null alternative and the property is removed from `required` (a Swift optional:
  decoding accepts null or absence; encoding omits nil, which the API treats as null);
* a whole-number float `multipleOf` (pydantic writes `multiple_of=8` as 8.0) becomes
  an integer: the generator refuses 8.0 on an integer schema.

Usage (from the repository root, standard library only):
    python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py          # write
    python3 -I ios/CreativeAIStudioAPI/Scripts/derive_openapi.py --check  # exit 1 if stale

The derived file records the SHA-256 of its source in info.x-source-sha256; the Swift
test ContractSyncTests fails when contracts/openapi.json has changed since.
"""

from __future__ import annotations

import copy
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SOURCE = ROOT / "contracts/openapi.json"
TARGET = ROOT / "ios/CreativeAIStudioAPI/Sources/CreativeAIStudioAPI/openapi.json"
NULL = {"type": "null"}


def is_nullable_any_of(node: object) -> bool:
    return (
        isinstance(node, dict)
        and isinstance(node.get("anyOf"), list)
        and NULL in node["anyOf"]
        and len(node["anyOf"]) >= 2
    )


def rewrite(node: dict) -> tuple[dict, bool]:
    """Rewrite one nullable anyOf; returns (schema, must_leave_required)."""
    others = [item for item in node["anyOf"] if item != NULL]
    outer = {key: value for key, value in node.items() if key != "anyOf"}
    if len(others) == 1 and isinstance(others[0].get("type"), str) and "$ref" not in others[0]:
        schema = {**copy.deepcopy(others[0]), **outer}
        schema["type"] = [others[0]["type"], "null"]
        return schema, False
    if len(others) == 1:
        return {**copy.deepcopy(others[0]), **outer}, True
    return {**outer, "anyOf": copy.deepcopy(others)}, True


def walk(node: object) -> object:
    if isinstance(node, list):
        return [walk(item) for item in node]
    if not isinstance(node, dict):
        return node
    if is_nullable_any_of(node):
        schema, _ = rewrite(node)
        return walk(schema)
    result = {}
    optional: set[str] = set()
    for key, value in node.items():
        if key == "properties" and isinstance(value, dict):
            properties = {}
            for name, schema in value.items():
                if is_nullable_any_of(schema):
                    schema, leave_required = rewrite(schema)
                    if leave_required:
                        optional.add(name)
                properties[name] = walk(schema)
            result[key] = properties
        elif key == "multipleOf" and isinstance(value, float) and value.is_integer():
            result[key] = int(value)
        else:
            result[key] = walk(value)
    if optional and isinstance(result.get("required"), list):
        result["required"] = [name for name in result["required"] if name not in optional]
    return result


def derive(source_bytes: bytes) -> str:
    document = walk(json.loads(source_bytes))
    document["info"]["x-source-sha256"] = hashlib.sha256(source_bytes).hexdigest()
    document["info"]["x-derived-by"] = "ios/CreativeAIStudioAPI/Scripts/derive_openapi.py"
    return json.dumps(document, indent=2, ensure_ascii=False) + "\n"


def main(argv: list[str]) -> int:
    expected = derive(SOURCE.read_bytes())
    if "--check" in argv:
        current = TARGET.read_text(encoding="utf-8") if TARGET.exists() else ""
        if current != expected:
            print(f"{TARGET.relative_to(ROOT)} is stale: run this script without --check")
            return 1
        print(f"{TARGET.relative_to(ROOT)} is up to date")
        return 0
    TARGET.write_text(expected, encoding="utf-8")
    print(f"wrote {TARGET.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
