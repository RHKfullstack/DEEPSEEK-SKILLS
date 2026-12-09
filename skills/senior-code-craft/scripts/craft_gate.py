#!/usr/bin/env python3
"""Artifact contract and CLI for the senior-code-craft residue gate.

Validates CRAFT.json against the code a change actually touches. It is not a
style judge: the project linter and senior-code-review own taste. It proves the
mechanical residue a reader trips over, and it refuses to let a hit pass
unexamined - a hit is either fixed in the code or waived, with a reason, in the
artifact.

    G1   coverage: every code file in the diff is declared, and the convention
         sources the author claims to have read exist on disk
    G2   ownership: one non-duplicated owner sentence per file, a public
         surface sentence, and the four answers of the five-minute test
    G3   magic numbers in production code
    G4   comments that restate the code, and commented-out code
    G5   TODO / FIXME / XXX / HACK with no ticket, URL or owner
    G6   functions taking more than MAX_PARAMETERS arguments
    G7   files longer than MAX_FILE_LINES with no declared reason
    G8   a code file with no module header comment
    G9   junk-drawer file names (utils, helpers, misc, _old, -final, ...)
    G10  a declared rename that is stale, or that was never applied

Exit codes: 0 pass, 1 violations found, 2 usage or artifact error.

Usage:
    python craft_gate.py --artifact .work/<run>/out/craft.json --diff HEAD
    python craft_gate.py --artifact CRAFT.json --files src/a.ts src/b.ts
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
from pathlib import Path

# Keep the shipped plugin tree free of __pycache__ next to the gate's own modules.
sys.dont_write_bytecode = True

from craft_scan import check_file  # noqa: E402  (after the bytecode flag, on purpose)
from craft_source import (  # noqa: E402
    MIN_READER_WORDS,
    MIN_WORDS,
    Violation,
    is_code_file,
    normalize_path,
)

SCHEMA_ID = "senior-code-craft/craft@1"
MINIMUM_PYTHON = (3, 8)
EXIT_PASS = 0
EXIT_VIOLATION = 1
EXIT_USAGE = 2
CHECK_COUNT = 10
CHECK_IDS = tuple(f"G{index}" for index in range(1, CHECK_COUNT + 1))
MIN_CONVENTION_SOURCES = 2
MAX_REPORTED_PER_CHECK = 6
PLACEHOLDER_ANSWERS = frozenset({"n/a", "na", "tbd", "todo", "unknown", "none", "-"})


class ArtifactError(Exception):
    """The artifact is missing or structurally wrong - exit 2, not a violation."""


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="senior-code-craft residue gate (Class B artifact gate)",
        epilog="Exit 0 pass, 1 violations, 2 usage or artifact error.",
    )
    parser.add_argument("--artifact", required=True, help="path to CRAFT.json")
    parser.add_argument("--root", default=".", help="repository root (default: cwd)")
    parser.add_argument("--diff", default="HEAD", help="git revision to diff against (default: HEAD)")
    parser.add_argument("--files", nargs="*", default=None,
                        help="explicit file scope instead of a git diff")
    return parser.parse_args(argv)


def load_artifact(path: Path) -> dict:
    try:
        text = path.read_text(encoding="utf-8-sig")
    except OSError as err:
        raise ArtifactError(f"cannot read {path}: {err}") from err
    try:
        artifact = json.loads(text)
    except json.JSONDecodeError as err:
        raise ArtifactError(f"{path} is not valid JSON: {err}") from err
    if not isinstance(artifact, dict):
        raise ArtifactError(f"{path} must contain a JSON object")
    if artifact.get("schema") != SCHEMA_ID:
        raise ArtifactError(f"schema must be {SCHEMA_ID!r}, found {artifact.get('schema')!r}")
    if not isinstance(artifact.get("files"), list) or not artifact["files"]:
        raise ArtifactError("files[] is missing or empty - declare every code file the change touches")
    return artifact


def normalize_files(artifact: dict) -> list[dict]:
    entries = []
    for index, entry in enumerate(artifact["files"]):
        if not isinstance(entry, dict):
            raise ArtifactError(f"files[{index}] must be an object")
        raw_path = entry.get("path")
        if not isinstance(raw_path, str) or not raw_path.strip():
            raise ArtifactError(f"files[{index}].path is missing")
        normalized = dict(entry)
        normalized["path"] = normalize_path(raw_path)
        entries.append(normalized)
    return entries


def run_git(root: Path, arguments: list[str]) -> str:
    result = subprocess.run(
        ["git", "-C", str(root), *arguments],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
    )
    if result.returncode != 0:
        raise ArtifactError(f"git {' '.join(arguments)} failed: {result.stderr.strip()}")
    return result.stdout


def scope_from_git(root: Path, revision: str) -> list[str]:
    """Files the change touches: the revision diff plus everything untracked."""
    changed = run_git(root, ["diff", "--name-only", "--diff-filter=ACMR", revision])
    untracked = run_git(root, ["ls-files", "--others", "--exclude-standard"])
    lines = [line.strip() for line in (changed + untracked).splitlines()]
    return [line for line in lines if line]


def check_coverage(root: Path, artifact: dict, scope: list[str]) -> list[Violation]:
    problems: list[Violation] = []
    declared = {
        normalize_path(str(entry.get("path", "")))
        for entry in artifact["files"]
        if isinstance(entry, dict)
    }
    for path in scope:
        if path not in declared:
            problems.append(Violation(
                "G1", path, 0,
                "in the diff but not declared in CRAFT.json - declare it, or revert the drive-by edit",
            ))
    for entry in artifact["files"]:
        if not isinstance(entry, dict):
            continue
        if not (root / normalize_path(str(entry.get("path", "")))).is_file():
            problems.append(Violation(
                "G1", normalize_path(str(entry.get("path", ""))), 0,
                "declared in CRAFT.json but missing on disk",
            ))
    problems.extend(check_convention(artifact, root, declared))
    return problems


def check_convention(artifact: dict, root: Path, declared: set[str]) -> list[Violation]:
    """Phase 0 is real only if the neighbours it cites exist and are read."""
    problems: list[Violation] = []
    sources = artifact.get("convention_source") or []
    if artifact.get("new_layer"):
        if len(str(artifact.get("convention", "")).split()) < MIN_WORDS * MIN_CONVENTION_SOURCES:
            problems.append(Violation(
                "G1", "(artifact)", 0,
                "new_layer is true, so convention must state the chosen pattern in one sentence",
            ))
        return problems
    if len(sources) < MIN_CONVENTION_SOURCES:
        problems.append(Violation(
            "G1", "(artifact)", 0,
            f"open {MIN_CONVENTION_SOURCES} files of the same layer and record them in convention_source",
        ))
    seen: set[str] = set()
    for source in sources:
        if not isinstance(source, dict):
            continue
        path = normalize_path(str(source.get("path", "")))
        if path in seen:
            problems.append(Violation("G1", path, 0, "convention_source lists the same file twice"))
            continue
        seen.add(path)
        if not (root / path).is_file():
            problems.append(Violation(
                "G1", path, 0, "convention_source names a file that does not exist - you did not read it",
            ))
        if len(str(source.get("copied", "")).split()) < MIN_WORDS:
            problems.append(Violation(
                "G1", path, 0, "copied must say which convention you took from this file",
            ))
        if path in declared:
            problems.append(Violation(
                "G1", path, 0, "a convention source must be a neighbour you read, not the file being written",
            ))
    return problems


def check_ownership(artifact: dict, files: list[dict]) -> list[Violation]:
    """One owner sentence per file, plus the four reader answers."""
    problems: list[Violation] = []
    if len(str(artifact.get("change", "")).split()) < MIN_WORDS:
        problems.append(Violation("G2", "(artifact)", 0, "change must be one sentence naming what the change does"))
    owners: dict[str, str] = {}
    for entry in files:
        owns = str(entry.get("owns", "")).split()
        if len(owns) < MIN_WORDS:
            problems.append(Violation("G2", entry["path"], 0, "owns must be one sentence: what this file owns"))
        else:
            key = " ".join(word.lower() for word in owns)
            if key in owners:
                problems.append(Violation(
                    "G2", entry["path"], 0,
                    f"same owns sentence as {owners[key]} - one responsibility cannot have two homes",
                ))
            else:
                owners[key] = entry["path"]
        if len(str(entry.get("surface", "")).split()) < MIN_WORDS:
            problems.append(Violation(
                "G2", entry["path"], 0, "surface must say where this module's public surface ends",
            ))
    reader = artifact.get("reader")
    if not isinstance(reader, dict):
        problems.append(Violation("G2", "(artifact)", 0, "reader{} is missing the four five-minute-test answers"))
        return problems
    answers: list[str] = []
    for key in ("owns", "starts", "error_path", "breaks"):
        answer = str(reader.get(key, "")).strip()
        if len(answer.split()) < MIN_READER_WORDS or answer.lower() in PLACEHOLDER_ANSWERS:
            problems.append(Violation(
                "G2", "(artifact)", 0,
                f"reader.{key} must answer the five-minute test in at least {MIN_READER_WORDS} words",
            ))
        answers.append(answer.lower())
    if len(set(answers)) != len(answers):
        problems.append(Violation("G2", "(artifact)", 0, "two reader answers are the same text - answer each one"))
    return problems


def collapse(violations: list[Violation]) -> list[Violation]:
    """Keep the report readable: at most MAX_REPORTED_PER_CHECK hits per file."""
    grouped: dict[tuple[str, str], list[Violation]] = {}
    for violation in violations:
        grouped.setdefault((violation.check, violation.path), []).append(violation)
    kept: list[Violation] = []
    for (check, path), items in grouped.items():
        kept.extend(items[:MAX_REPORTED_PER_CHECK])
        extra = len(items) - MAX_REPORTED_PER_CHECK
        if extra > 0:
            kept.append(Violation(check, path, 0, f"... and {extra} more {check} hits in this file"))
    return kept


def report(violations: list[Violation], scope: list[str], declared: int) -> None:
    checks = ", ".join(CHECK_IDS)
    if not violations:
        print("PASS  senior-code-craft gate")
        print(f"      {len(scope)} code file(s) in scope, {declared} declared, checks {checks}")
        return
    print(f"FAIL  senior-code-craft gate - {len(violations)} violation(s)")
    for violation in collapse(violations):
        print(violation.render())
    print(f"      {len(scope)} code file(s) in scope, {declared} declared, checks {checks}")
    print("      fix the code, or add a justification with a reason in files[].justifications")


def main(argv: list[str] | None = None) -> int:
    if sys.version_info < MINIMUM_PYTHON:
        print(f"FAIL  input: python {MINIMUM_PYTHON[0]}.{MINIMUM_PYTHON[1]} or newer is required")
        return EXIT_USAGE
    args = parse_args(argv)
    root = Path(args.root).resolve()
    try:
        artifact = load_artifact(Path(args.artifact))
        files = normalize_files(artifact)
        raw_scope = args.files if args.files is not None else scope_from_git(root, args.diff)
        scope = [normalize_path(item) for item in raw_scope if is_code_file(item)]
    except ArtifactError as err:
        print(f"FAIL  input: {err}")
        return EXIT_USAGE

    violations = check_coverage(root, artifact, scope)
    violations += check_ownership(artifact, files)
    if not scope:
        violations.append(Violation(
            "G1", "(scope)", 0,
            "no code file in scope - pass --diff or --files with the code this change touches",
        ))
    for entry in files:
        if not (root / entry["path"]).is_file():
            continue
        violations += check_file(root, entry)
    report(violations, scope, len(files))
    return EXIT_PASS if not violations else EXIT_VIOLATION


if __name__ == "__main__":
    sys.exit(main())
