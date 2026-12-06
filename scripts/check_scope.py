#!/usr/bin/env python3
"""Check that a track branch only changes the files of its track.

Branches named claude/<track>-<topic> (tracks in .github/tracks.json) may change:
  * the paths of their track;
  * the generated contract files (they must be regenerated, never edited);
  * change notes (changes/*.md); at least one is required.
Anything else, in particular the coordinator-only files, is refused.

Usage: python3 scripts/check_scope.py [--base REF] [--branch NAME] [--files F ...]
  --base    git ref to diff against (default: origin/<base_branch of tracks.json>)
  --branch  branch name (default: $GITHUB_HEAD_REF, else the current branch)
  --files   check this list instead of the git diff (used by tests)
"""

from __future__ import annotations

import argparse
import fnmatch
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / ".github" / "tracks.json"


def git(*args: str) -> str:
    # Fixed program, arguments built by this script only.
    return subprocess.run(  # noqa: S603
        ["git", *args],  # noqa: S607
        cwd=ROOT,
        check=True,
        capture_output=True,
        text=True,
    ).stdout


def matches(path: str, patterns: list[str]) -> bool:
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in patterns)


def resolve_track(branch: str, config: dict) -> tuple[str, str | None]:
    """Return (kind, track): kind is coordinator, track, unknown or external."""
    if not branch.startswith("claude/"):
        return "external", None
    if matches(branch, config["coordinator_branches"]):
        return "coordinator", None
    rest = branch.removeprefix("claude/")
    candidates = [t for t in config["tracks"] if rest == t or rest.startswith(f"{t}-")]
    if not candidates:
        return "unknown", None
    return "track", max(candidates, key=len)


def check(branch: str, files: list[str], config: dict) -> list[str]:
    kind, track = resolve_track(branch, config)
    if kind == "external":
        print(f"{branch}: not a claude/ branch, scope check skipped")
        return []
    if kind == "coordinator":
        print(f"{branch}: coordinator branch, every path allowed")
        return []
    if kind == "unknown":
        message = f"{branch}: branch name does not match claude/<track>-<topic> with a known track"
        return [message]
    spec = config["tracks"][track]
    errors = []
    if spec.get("status") == "blocked":
        errors.append(f"track {track} is blocked: {spec.get('blocked_by', 'see tracks.json')}")
    notes = [
        f
        for f in files
        if fnmatch.fnmatchcase(f, config["change_notes"]) and f != "changes/README.md"
    ]
    if files and not notes:
        errors.append(f"track {track}: add a change note ({config['change_notes']})")
    for path in files:
        if path in notes or path in config["generated"] or matches(path, spec["paths"]):
            continue
        reason = (
            "is a coordinator-only file"
            if matches(path, config["coordinator_only"])
            else "is outside the track's paths"
        )
        errors.append(f"track {track}: {path} {reason}")
    if not errors:
        print(f"{branch}: {len(files)} changed files, all within track {track}")
    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base")
    parser.add_argument("--branch")
    parser.add_argument("--files", nargs="*")
    args = parser.parse_args(argv)
    config = json.loads(CONFIG.read_text(encoding="utf-8"))
    branch = (
        args.branch
        or os.environ.get("GITHUB_HEAD_REF")
        or os.environ.get("GITHUB_REF_NAME")
        or git("rev-parse", "--abbrev-ref", "HEAD").strip()
    )
    if args.files is not None:
        files = args.files
    elif resolve_track(branch, config)[0] != "track":
        files = []  # coordinator, external or unknown branch: no diff needed
    else:
        base = args.base or f"origin/{config['base_branch']}"
        files = [f for f in git("diff", "--name-only", f"{base}...HEAD").splitlines() if f]
    errors = check(branch, files, config)
    for error in errors:
        print(f"FAIL {error}")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
