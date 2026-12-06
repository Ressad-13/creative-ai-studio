#!/usr/bin/env python3
"""Smoke-check a running backend over real HTTP (standard library only).

Usage:
    python3 scripts/check_backend_endpoints.py [BASE_URL] [--expect-status ok|degraded]

Defaults: BASE_URL=http://localhost:8000, frontend origin http://localhost:3000
(override with FRONTEND_ORIGIN). Exits with status 1 if any check fails.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request

FAILURES: list[str] = []


def request(url: str, method: str = "GET", headers: dict[str, str] | None = None):
    req = urllib.request.Request(url, method=method, headers=headers or {})  # noqa: S310
    try:
        with urllib.request.urlopen(req, timeout=10) as response:  # noqa: S310
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers), error.read()


def check(name: str, condition: bool, detail: str = "") -> None:
    print(f"{'PASS' if condition else 'FAIL'}  {name}{f': {detail}' if detail else ''}")
    if not condition:
        FAILURES.append(name)


def header(headers: dict[str, str], name: str) -> str | None:
    return next((v for k, v in headers.items() if k.lower() == name.lower()), None)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("base_url", nargs="?", default="http://localhost:8000")
    parser.add_argument("--expect-status", choices=["ok", "degraded"], default="ok")
    args = parser.parse_args()
    base = args.base_url.rstrip("/")
    origin = os.environ.get("FRONTEND_ORIGIN", "http://localhost:3000")

    status, headers, body = request(f"{base}/health")
    check("GET /health returns 200", status == 200, str(status))
    check(
        "GET /health is JSON",
        "application/json" in (header(headers, "content-type") or ""),
    )
    check("GET /health is not cached", header(headers, "cache-control") == "no-store")
    try:
        health = json.loads(body)
    except ValueError:
        health = {}
    checks = health.get("checks", {})
    check(
        f'/health status is "{args.expect_status}"',
        health.get("status") == args.expect_status,
        f"status={health.get('status')}, database={checks.get('database', {}).get('status')}, "
        f"redis={checks.get('redis', {}).get('status')}",
    )
    if args.expect_status == "ok":
        for dependency in ("database", "redis"):
            check(f"{dependency} check is ok", checks.get(dependency, {}).get("status") == "ok")

    status, _, body = request(f"{base}/does-not-exist")
    check(
        "Unknown route returns JSON 404",
        status == 404 and json.loads(body).get("error", {}).get("code") == "not_found",
    )
    status, _, body = request(f"{base}/health", method="POST")
    check(
        "Wrong method returns JSON 405",
        status == 405 and json.loads(body).get("error", {}).get("code") == "method_not_allowed",
    )

    _, headers, _ = request(f"{base}/health", headers={"Origin": origin})
    check(
        "CORS allows the frontend origin",
        header(headers, "access-control-allow-origin") == origin,
    )
    status, headers, _ = request(
        f"{base}/health",
        method="OPTIONS",
        headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
    )
    check(
        "CORS refuses a foreign origin",
        status == 400 and header(headers, "access-control-allow-origin") is None,
        f"preflight {status}",
    )

    print(f"\n{'All checks passed.' if not FAILURES else f'{len(FAILURES)} check(s) failed.'}")
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
