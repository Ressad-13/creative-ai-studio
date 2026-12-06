#!/usr/bin/env python3
"""Smoke-check a running backend over real HTTP (standard library only).

Usage:
    python3 scripts/check_backend_endpoints.py [BASE_URL] [--expect-status ok|degraded]
        [--concurrency N]

Defaults: BASE_URL=http://localhost:8000, frontend origin http://localhost:3000
(override with FRONTEND_ORIGIN). Exits with status 1 if any check fails.
"""

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

FAILURES: list[str] = []


def request(url: str, method: str = "GET", headers: dict[str, str] | None = None):
    req = urllib.request.Request(url, method=method, headers=headers or {})  # noqa: S310
    try:
        with urllib.request.urlopen(req, timeout=10) as response:  # noqa: S310
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers), error.read()


def parse_json(body: bytes) -> dict:
    """Decode a JSON object; anything else (HTML error page, empty body) gives {}."""
    try:
        value = json.loads(body)
    except ValueError:
        return {}
    return value if isinstance(value, dict) else {}


def error_code(body: bytes) -> str | None:
    error = parse_json(body).get("error")
    return error.get("code") if isinstance(error, dict) else None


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
    parser.add_argument(
        "--concurrency",
        type=int,
        default=0,
        metavar="N",
        help="also send N concurrent GET /health requests (requires a reachable database)",
    )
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
    check(
        "Security headers (nosniff, DENY, CSP)",
        header(headers, "x-content-type-options") == "nosniff"
        and header(headers, "x-frame-options") == "DENY"
        and "frame-ancestors 'none'" in (header(headers, "content-security-policy") or ""),
    )
    health = parse_json(body)
    checks = health.get("checks") if isinstance(health.get("checks"), dict) else {}
    check(
        f'/health status is "{args.expect_status}"',
        health.get("status") == args.expect_status,
        f"status={health.get('status')}, database={checks.get('database', {}).get('status')}, "
        f"redis={checks.get('redis', {}).get('status')}",
    )
    if args.expect_status == "ok":
        for dependency in ("database", "redis"):
            check(f"{dependency} check is ok", checks.get(dependency, {}).get("status") == "ok")

    status, _, body = request(f"{base}/health/live")
    check(
        "GET /health/live returns 200",
        status == 200 and parse_json(body) == {"status": "ok"},
        str(status),
    )
    status, _, body = request(f"{base}/health/ready")
    expected_ready = (200, "ready") if args.expect_status == "ok" else (503, "not_ready")
    check(
        f"GET /health/ready returns {expected_ready[0]} {expected_ready[1]}",
        (status, parse_json(body).get("status")) == expected_ready,
        str(status),
    )
    check("GET /health/ready exposes no latency", b"latency" not in body)

    status, _, body = request(f"{base}/does-not-exist")
    check("Unknown route returns JSON 404", status == 404 and error_code(body) == "not_found")
    status, _, body = request(f"{base}/health", method="POST")
    check(
        "Wrong method returns JSON 405",
        status == 405 and error_code(body) == "method_not_allowed",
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
    status, _, _ = request(
        f"{base}/health",
        method="OPTIONS",
        headers={"Origin": origin, "Access-Control-Request-Method": "TRACE"},
    )
    check("CORS refuses methods outside the policy", status == 400, f"TRACE preflight {status}")
    status, _, _ = request(
        f"{base}/health",
        method="OPTIONS",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "DELETE",
            "Access-Control-Request-Headers": "Authorization",
        },
    )
    check("CORS allows authenticated write requests", status == 200, f"DELETE preflight {status}")

    if args.concurrency:
        # Regression for the /health connection storm: before the fix, 200
        # concurrent requests exhausted PostgreSQL's max_connections.
        def one(_: int) -> tuple[int, str | None]:
            try:
                code, _, payload = request(f"{base}/health")
            except OSError:
                return 0, None
            database = parse_json(payload).get("checks", {}).get("database", {})
            return code, database.get("status")

        with ThreadPoolExecutor(max_workers=args.concurrency) as pool:
            results = list(pool.map(one, range(args.concurrency)))
        failed = [r for r in results if r != (200, "ok")]
        check(
            f"{args.concurrency} concurrent GET /health all report database ok",
            not failed,
            f"{len(failed)} failed, e.g. {failed[:3]}" if failed else "",
        )

    print(f"\n{'All checks passed.' if not FAILURES else f'{len(FAILURES)} check(s) failed.'}")
    return 1 if FAILURES else 0


if __name__ == "__main__":
    sys.exit(main())
