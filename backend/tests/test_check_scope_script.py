"""scripts/check_scope.py keeps each track branch inside its own paths."""

import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts" / "check_scope.py"


@pytest.fixture(scope="module")
def scope():
    spec = importlib.util.spec_from_file_location("check_scope", SCRIPT)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


@pytest.fixture(scope="module")
def config():
    return json.loads((ROOT / ".github" / "tracks.json").read_text(encoding="utf-8"))


def test_track_branch_within_its_paths_passes(scope, config):
    files = [
        "backend/app/api/routes/accounts.py",
        "backend/tests/test_accounts_api.py",
        "contracts/openapi.json",
        "src/types/api.generated.ts",
        "changes/backend-accounts-signup.md",
    ]
    assert scope.check("claude/backend-accounts-signup", files, config) == []


def test_file_of_another_track_is_refused(scope, config):
    files = ["backend/app/services/media.py", "changes/x.md"]
    errors = scope.check("claude/backend-accounts-signup", files, config)
    assert errors == [
        "track backend-accounts: backend/app/services/media.py is outside the track's paths"
    ]


@pytest.mark.parametrize(
    "path",
    [
        "FEATURES.md",
        "package.json",
        "backend/app/main.py",
        ".github/workflows/ci.yml",
        "backend/requirements.lock",
        "src/config/modules.ts",
    ],
)
def test_coordinator_only_files_are_refused(scope, config, path):
    errors = scope.check("claude/web-dashboard", [path, "changes/web-dashboard.md"], config)
    assert any("coordinator-only" in e for e in errors), errors


def test_change_note_is_required(scope, config):
    errors = scope.check("claude/web-dashboard", ["src/modules/dashboard/x.tsx"], config)
    assert any("change note" in e for e in errors)


def test_blocked_track_is_refused(scope, config):
    errors = scope.check("claude/ios-shell", ["ios/App.swift", "changes/ios.md"], config)
    assert any("blocked" in e for e in errors)


def test_unknown_claude_branch_is_refused(scope, config):
    assert scope.check("claude/photo-filters", ["src/x.ts"], config)


def test_coordinator_and_external_branches_are_not_restricted(scope, config):
    assert scope.check("claude/zealous-einstein-abv3hh", ["FEATURES.md"], config) == []
    assert scope.check("dependabot/npm_and_yarn/next-16", ["package.json"], config) == []


def test_longest_track_name_wins(scope, config):
    config = {**config, "tracks": {**config["tracks"], "web-admin": {"paths": ["admin/*"]}}}
    assert scope.check("claude/web-admin-users", ["admin/a.ts", "changes/a.md"], config) == []


def test_every_track_has_paths_and_known_status(config):
    for name, spec in config["tracks"].items():
        assert spec["paths"], name
        assert spec["status"] in {"planned", "open", "blocked"}, name


def test_change_notes_readme_is_not_a_change_note(scope, config):
    errors = scope.check("claude/web-dashboard", ["changes/README.md"], config)
    assert any("change note" in e for e in errors)
    assert any("coordinator-only" in e for e in errors)
