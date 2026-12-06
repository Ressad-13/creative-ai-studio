"""scripts/new_module.py creates a module that is discovered and tested."""

import shutil
import subprocess
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent


def copy_backend(tmp_path: Path) -> Path:
    target = tmp_path / "backend"
    shutil.copytree(
        BACKEND,
        target,
        ignore=shutil.ignore_patterns(".venv", "__pycache__", ".pytest_cache", ".ruff_cache"),
    )
    return target


def run(args: list[str], cwd: Path) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, cwd=cwd, capture_output=True, text=True, check=False)  # noqa: S603


def test_generated_module_is_discovered_and_its_test_passes(tmp_path):
    backend = copy_backend(tmp_path)
    created = run([sys.executable, "scripts/new_module.py", "media_items"], backend)
    assert created.returncode == 0, created.stderr
    for path in (
        "app/api/routes/media_items.py",
        "app/schemas/media_items.py",
        "app/services/media_items.py",
        "tests/test_media_items_api.py",
    ):
        assert (backend / path).is_file(), path

    tests = run(
        [
            sys.executable,
            "-m",
            "pytest",
            "-q",
            "-p",
            "no:cacheprovider",
            "tests/test_media_items_api.py",
            "tests/test_route_discovery.py",
        ],
        backend,
    )
    assert tests.returncode == 0, tests.stdout + tests.stderr


def test_existing_files_are_never_overwritten(tmp_path):
    backend = copy_backend(tmp_path)
    assert run([sys.executable, "scripts/new_module.py", "projects"], backend).returncode == 0
    second = run([sys.executable, "scripts/new_module.py", "projects"], backend)
    assert second.returncode == 1
    assert "refusing to overwrite" in second.stderr


def test_invalid_and_reserved_names_are_refused(tmp_path):
    backend = copy_backend(tmp_path)
    for name in ("Health", "health", "1abc", "a-b", "x"):
        result = run([sys.executable, "scripts/new_module.py", name], backend)
        assert result.returncode == 2, name
    assert not list((backend / "app/api/routes").glob("x.py"))
