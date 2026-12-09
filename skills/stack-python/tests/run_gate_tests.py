#!/usr/bin/env python3
"""Re-prove the stack-python gate.

Runs `scripts/check_python_evidence.py` over one conforming fixture, four defective
fixtures and the shipped template, and compares the exit code plus the error code the
checker must raise. Exit 0 means the gate still refuses what it claims to refuse.

    python -B tests/run_gate_tests.py
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CHECKER = ROOT / "scripts" / "check_python_evidence.py"

# case -> (sheet path, expected exit code, expected error code or None for a pass)
CASES: list[tuple[str, Path, int, str | None]] = [
    ("pass", ROOT / "tests" / "fixtures" / "pass" / "evidence.md", 0, None),
    (
        "fail-fabricated",
        ROOT / "tests" / "fixtures" / "fail-fabricated" / "evidence.md",
        1,
        "G15",
    ),
    (
        "fail-zero-tests",
        ROOT / "tests" / "fixtures" / "fail-zero-tests" / "evidence.md",
        1,
        "G18",
    ),
    ("fail-no-log", ROOT / "tests" / "fixtures" / "fail-no-log" / "evidence.md", 1, "G14"),
    (
        "fail-coverage-ungated",
        ROOT / "tests" / "fixtures" / "fail-coverage-ungated" / "evidence.md",
        1,
        "G19",
    ),
    ("unfilled-template", ROOT / "templates" / "PYTHON-EVIDENCE.md", 1, "G6"),
]


def main() -> int:
    if not CHECKER.is_file():
        print(f"missing checker: {CHECKER}", file=sys.stderr)
        return 2
    failures = 0
    for name, sheet, want_exit, want_code in CASES:
        if not sheet.is_file():
            print(f"FAIL {name}: fixture missing at {sheet}")
            failures += 1
            continue
        done = subprocess.run(
            [sys.executable, "-B", str(CHECKER), str(sheet)],
            capture_output=True,
        )
        out = (done.stdout + done.stderr).decode("utf-8", "replace")
        detail = (done.stdout or done.stderr).decode("utf-8", "replace").strip().splitlines()
        first = detail[0] if detail else ""
        ok = done.returncode == want_exit and (want_code is None or want_code in out)
        if ok:
            print(f"PASS {name}: exit={done.returncode} code={want_code or '-'} :: {first[:110]}")
        else:
            failures += 1
            print(
                f"FAIL {name}: exit={done.returncode} (want {want_exit}) "
                f"code={want_code or '-'} :: {first[:180]}"
            )
    total = len(CASES)
    print(f"\n{total - failures}/{total} cases behaved as specified")
    return 0 if failures == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
