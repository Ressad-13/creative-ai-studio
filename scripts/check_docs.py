#!/usr/bin/env python3
"""Consistency checks for the product specification documents.

Checks the feature catalog (FEATURES.md) and its consistency with the other
specification documents. Standard library only. Exit code 0 when every check
passes, 1 otherwise.

Usage: python3 scripts/check_docs.py
"""

from __future__ import annotations

import collections
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

DOCUMENTS = [
    "PRODUCT_REQUIREMENTS.md",
    "FEATURES.md",
    "COMPETITIVE_BENCHMARK.md",
    "ARCHITECTURE.md",
    "ROADMAP.md",
    "TECHNICAL_DECISIONS.md",
    "AI_MODELS.md",
    "PROJECT_STATUS.md",
]
PLATFORMS = {"WEB", "IOS", "API"}
PRIORITIES = ("P0", "P1", "P2", "P3")
COMPLEXITIES = {"S", "M", "L", "XL"}
STATUSES = ("COMPLETED", "IN_PROGRESS", "NOT_STARTED")
# Domains whose features cannot have started while the iOS application,
# synchronization and the later phases have not started (PROJECT_STATUS.md).
NOT_STARTED_DOMAINS = {"SYN", "COL", "AIG", "AIV", "AGT", "AUT", "MDL", "BIL"}

ROW = re.compile(r"^\| ([A-Z]{3}-\d{3}) \| (.*) \|\s*$")
FEATURE_REF = re.compile(
    r"\b(ACC|AGT|AIG|AIV|AUD|AUT|BIL|CLD|CLR|COL|DSH|EXP|FND|MDL|MED|PHO|PRF|PRJ|PRO|SEC|SYN|UIX|VID)-\d{3}\b"
)
DEC_REF = re.compile(r"\bDEC-\d{3}\b")


class Checker:
    def __init__(self) -> None:
        self.errors: list[str] = []
        self.passed = 0

    def check(self, condition: bool, message: str) -> None:
        if condition:
            self.passed += 1
        else:
            self.errors.append(message)


def read(name: str) -> str:
    return (ROOT / name).read_text(encoding="utf-8")


def roadmap_stages(text: str) -> set[str]:
    stages = set(re.findall(r"^Stage (\d[A-Z]) — ", text, flags=re.MULTILINE))
    for phase in re.findall(r"^PHASE (\d) — ", text, flags=re.MULTILINE):
        if not any(s.startswith(phase) for s in stages):
            stages.add(phase)
    return stages


def parse_features(text: str, c: Checker) -> list[dict[str, str]]:
    rows = []
    for number, line in enumerate(text.splitlines(), 1):
        match = ROW.match(line)
        if not match:
            continue
        cells = [cell.strip() for cell in line.strip().strip("|").split(" | ")]
        if len(cells) == 2:
            continue  # evidence table: ID | Evidence
        c.check(
            len(cells) == 8,
            f"FEATURES.md:{number}: expected 8 columns, found {len(cells)}",
        )
        if len(cells) != 8:
            continue
        keys = (
            "id",
            "feature",
            "platforms",
            "priority",
            "complexity",
            "deps",
            "phase",
            "status",
        )
        row = dict(zip(keys, cells))
        row["line"] = str(number)
        rows.append(row)
    return rows


def main() -> int:
    c = Checker()

    for name in DOCUMENTS:
        c.check((ROOT / name).is_file(), f"missing document {name}")
    if c.errors:
        return report(c)

    docs = {name: read(name) for name in DOCUMENTS}
    features_text = docs["FEATURES.md"]
    stages = roadmap_stages(docs["ROADMAP.md"])
    rows = parse_features(features_text, c)
    c.check(len(rows) > 0, "FEATURES.md: no feature rows found")

    ids = [r["id"] for r in rows]
    duplicates = [i for i, n in collections.Counter(ids).items() if n > 1]
    c.check(not duplicates, f"FEATURES.md: duplicate IDs {duplicates}")
    known = set(ids)

    # Numbering per domain is contiguous from 001.
    per_domain = collections.defaultdict(list)
    for i in ids:
        per_domain[i[:3]].append(int(i[4:]))
    for domain, numbers in per_domain.items():
        c.check(
            sorted(numbers) == list(range(1, len(numbers) + 1)),
            f"FEATURES.md: IDs of {domain} are not numbered 001..{len(numbers):03d}",
        )

    for r in rows:
        where = f"FEATURES.md:{r['line']} ({r['id']})"
        c.check(bool(r["feature"]), f"{where}: empty feature text")
        platforms = [p.strip() for p in r["platforms"].split(",")]
        c.check(
            bool(platforms) and set(platforms) <= PLATFORMS,
            f"{where}: invalid platforms {r['platforms']!r}",
        )
        c.check(
            r["priority"] in PRIORITIES, f"{where}: invalid priority {r['priority']!r}"
        )
        c.check(
            r["complexity"] in COMPLEXITIES,
            f"{where}: invalid complexity {r['complexity']!r}",
        )
        c.check(
            r["phase"] in stages,
            f"{where}: phase {r['phase']!r} is not a stage of ROADMAP.md",
        )
        c.check(r["status"] in STATUSES, f"{where}: invalid status {r['status']!r}")
        if r["deps"] != "—":
            for dep in (d.strip() for d in r["deps"].split(",")):
                c.check(dep in known, f"{where}: unknown dependency {dep}")
                c.check(dep != r["id"], f"{where}: depends on itself")
        if r["status"] != "NOT_STARTED":
            c.check(
                platforms != ["IOS"],
                f"{where}: iOS-only feature marked {r['status']} (iOS not started)",
            )
            c.check(
                r["id"][:3] not in NOT_STARTED_DOMAINS,
                f"{where}: {r['status']} in a domain that has not started",
            )

    # Evidence for every COMPLETED and IN_PROGRESS row.
    evidence = set(
        re.findall(
            r"^\| ([A-Z]{3}-\d{3}) \| [^|]+ \|\s*$", features_text, flags=re.MULTILINE
        )
    )
    for r in rows:
        if r["status"] != "NOT_STARTED":
            c.check(
                r["id"] in evidence,
                f"FEATURES.md: {r['id']} is {r['status']} without evidence",
            )
    for i in evidence:
        status = next((r["status"] for r in rows if r["id"] == i), None)
        c.check(
            status not in (None, "NOT_STARTED"),
            f"FEATURES.md: evidence for {i}, which is not started",
        )

    # Totals stated in FEATURES.md and quoted in the other documents.
    priorities = collections.Counter(r["priority"] for r in rows)
    statuses = collections.Counter(r["status"] for r in rows)
    c.check(
        f"Total features: {len(rows)}." in features_text,
        f"FEATURES.md: summary total does not match {len(rows)} rows",
    )
    for p in PRIORITIES:
        c.check(
            f"| {p} | {priorities[p]} |" in features_text,
            f"FEATURES.md: summary count for {p} is wrong",
        )
    for s in STATUSES:
        c.check(
            f"| {s} | {statuses[s]} |" in features_text,
            f"FEATURES.md: summary count for {s} is wrong",
        )
    line = "Feature catalog: {} features (P0 {}, P1 {}, P2 {}, P3 {}).".format(
        len(rows),
        priorities["P0"],
        priorities["P1"],
        priorities["P2"],
        priorities["P3"],
    )
    for name in ("PRODUCT_REQUIREMENTS.md", "ROADMAP.md", "PROJECT_STATUS.md"):
        c.check(line in docs[name], f"{name}: missing or outdated line {line!r}")

    # Feature IDs cited anywhere must exist in the catalog.
    for name, text in docs.items():
        for match in FEATURE_REF.finditer(text):
            c.check(
                match.group(0) in known,
                f"{name}: reference to unknown feature {match.group(0)}",
            )

    # Decisions cited anywhere must be defined and listed in the register.
    decisions = docs["TECHNICAL_DECISIONS.md"]
    defined = set(re.findall(r"^(DEC-\d{3}) — ", decisions, flags=re.MULTILINE))
    registered = set(re.findall(r"^(DEC-\d{3})\t", decisions, flags=re.MULTILINE))
    c.check(
        defined == registered,
        f"TECHNICAL_DECISIONS.md: defined {sorted(defined - registered)} "
        f"vs registered {sorted(registered - defined)} differ",
    )
    for name, text in docs.items():
        for match in DEC_REF.finditer(text):
            c.check(
                match.group(0) in defined,
                f"{name}: reference to undefined decision {match.group(0)}",
            )

    # Stages cited as "stage XX" in the documents must exist in ROADMAP.md.
    for name, text in docs.items():
        for stage in re.findall(r"\bstages? (\d[A-Z])\b", text):
            c.check(
                stage in stages, f"{name}: reference to unknown roadmap stage {stage}"
            )

    # Benchmark sources: official URL and consultation date.
    bench = docs["COMPETITIVE_BENCHMARK.md"]
    c.check(
        re.search(r"Date of consultation of every source: \d{4}-\d{2}-\d{2}", bench)
        is not None,
        "COMPETITIVE_BENCHMARK.md: missing consultation date",
    )
    source_rows = re.findall(r"^\| ([A-Z]\d+) \| (.+)$", bench, flags=re.MULTILINE)
    c.check(len(source_rows) >= 10, "COMPETITIVE_BENCHMARK.md: fewer than 10 sources")
    for ref, rest in source_rows:
        c.check(
            "https://" in rest,
            f"COMPETITIVE_BENCHMARK.md: source {ref} has no https URL",
        )
        c.check(
            rest.rstrip().endswith(("| S |", "| D |")),
            f"COMPETITIVE_BENCHMARK.md: source {ref} has no method",
        )
    sources = {ref for ref, _ in source_rows}
    for group in re.findall(r"\[([A-Z]\d+(?:, [A-Z]\d+)*)\]", bench):
        for ref in group.split(", "):
            c.check(
                ref in sources,
                f"COMPETITIVE_BENCHMARK.md: citation [{ref}] has no source",
            )

    # Planned products are not presented as existing.
    status_text = docs["PROJECT_STATUS.md"]
    for module in (
        "iOS application (Swift/SwiftUI)\tNOT_STARTED",
        "Account, project and media synchronization\tNOT_STARTED",
    ):
        c.check(module in status_text, f"PROJECT_STATUS.md: expected {module!r}")

    return report(c)


def report(c: Checker) -> int:
    if c.errors:
        for error in c.errors:
            print(f"FAIL {error}")
        print(f"\n{len(c.errors)} failed, {c.passed} passed")
        return 1
    print(f"OK: {c.passed} documentation checks passed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
