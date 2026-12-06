"""The hash-locked requirement files must stay in sync with pyproject.toml.

Docker and CI install only from requirements.lock / requirements-dev.lock
(pip --require-hashes --no-deps). These checks fail when a dependency is added
to or changed in pyproject.toml without regenerating the lock files (see
README, "Python dependencies").
"""

import re
import tomllib
from pathlib import Path

import pytest
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name

BACKEND = Path(__file__).resolve().parents[1]
PYPROJECT = tomllib.loads((BACKEND / "pyproject.toml").read_text())
PIN = re.compile(r"^([A-Za-z0-9][A-Za-z0-9._-]*)==([^\s;\\]+)")


def _pins(name: str) -> dict[str, str]:
    pins: dict[str, str] = {}
    for line in (BACKEND / name).read_text().splitlines():
        match = PIN.match(line)
        if match:
            pins[canonicalize_name(match[1])] = match[2]
    return pins


def _block_hashes(name: str) -> list[tuple[str, int]]:
    """(package, number of --hash entries) for every pinned package."""
    blocks: list[tuple[str, int]] = []
    for line in (BACKEND / name).read_text().splitlines():
        if PIN.match(line):
            blocks.append((line.split("==")[0], 0))
        elif line.strip().startswith("--hash=sha256:") and blocks:
            package, count = blocks[-1]
            blocks[-1] = (package, count + 1)
    return blocks


RUNTIME = [Requirement(spec) for spec in PYPROJECT["project"]["dependencies"]]
DEV = [Requirement(spec) for spec in PYPROJECT["project"]["optional-dependencies"]["dev"]]


@pytest.mark.parametrize(
    ("lock", "requirements"),
    [("requirements.lock", RUNTIME), ("requirements-dev.lock", RUNTIME + DEV)],
)
def test_lock_satisfies_pyproject(lock: str, requirements: list[Requirement]) -> None:
    pins = _pins(lock)
    for requirement in requirements:
        name = canonicalize_name(requirement.name)
        assert name in pins, f"{requirement.name} missing from {lock}: regenerate it"
        assert requirement.specifier.contains(pins[name], prereleases=True), (
            f"{lock} pins {requirement.name}=={pins[name]}, "
            f"outside {requirement.specifier}: regenerate it"
        )


@pytest.mark.parametrize(
    "lock", ["requirements.lock", "requirements-dev.lock", "requirements-audit.lock"]
)
def test_every_pinned_package_has_hashes(lock: str) -> None:
    blocks = _block_hashes(lock)
    assert blocks
    assert all(count > 0 for _, count in blocks), [p for p, c in blocks if c == 0]


def test_dev_lock_uses_the_runtime_versions() -> None:
    runtime, dev = _pins("requirements.lock"), _pins("requirements-dev.lock")
    assert {name: dev.get(name) for name in runtime} == runtime
