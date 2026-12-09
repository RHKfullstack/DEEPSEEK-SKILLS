#!/usr/bin/env python3
"""Refuse a Python gate evidence sheet that claims a run it cannot show.

Gate (class A) for the `stack-python` skill. One sheet per project, one row per
command, and every claimed run must carry an exit code, a quoted output line, and
an evidence file that actually contains that line.

Usage:
    python -B check_python_evidence.py <evidence.md> [--live] [--json]

Exit codes:
    0  the sheet is sound
    1  at least one rule failed (each failure printed with a code and a line number)
    2  the sheet cannot be read, or is not UTF-8

Built read-only on purpose: it writes nothing, so it cannot leave __pycache__ or a
stray file inside a shipped plugin. Invoke it with `python -B`.

Observed-on-2026-12-10 facts this checker encodes (all rung 1, exit codes recorded
in the plugin's DEFECTS.md):
    pytest with zero collected tests  -> exit 5, stdout `no tests ran in 0.02s`
    coverage report without a gate    -> exit 0 even at `TOTAL  4  4  0%`
    coverage report --fail-under=80   -> exit 2 at 75%
    absent tool under the system python -> exit 1, `No module named <tool>`
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

HEADER = [
    "id",
    "command",
    "tool",
    "status",
    "exit",
    "observed",
    "evidence",
    "remedy",
]

REQUIRED_IDS = [
    "python",
    "venv",
    "pip",
    "uv",
    "pytest",
    "ruff",
    "mypy",
    "coverage",
    "pip-audit",
]

REQUIRED_META = [
    "evidence_version",
    "python_version",
    "python_path",
    "project",
    "host",
    "run_date",
    "sink",
]

STATUSES = {"PASSED", "FAILED", "UNAVAILABLE"}

# Cells that must never survive: an adjective is not an observation.
PLACEHOLDER_CELLS = {
    "",
    "-",
    "n/a",
    "na",
    "unknown",
    "todo",
    "tbd",
    "fixme",
    "...",
    "?",
    "none",
    "works",
    "ok",
    "fine",
    "passes",
}

PLACEHOLDER_TOKENS = ("{{", "}}", "<fill", "placeholder", "TEMPLATE", "TODO", "TBD", "FIXME")

# A PASSED row must reproduce the shape the tool actually prints. Patterns marked
# (verified) were observed on this host on 2026-12-10.
PASS_SHAPE = {
    "python": [r"Python \d+\.\d+\.\d+"],
    "venv": [r"Scripts[\\/]python(?:\.exe)?", r"(?:^|\s)[\\/]?bin/python"],
    "pip": [
        r"Successfully installed",
        r"Requirement already satisfied",
        r"Successfully built",
    ],
    "uv": [r"\buv \d+\.\d+\.\d+"],
    "pytest": [r"\b\d+ passed\b"],  # verified
    "ruff": [
        r"All checks passed",  # verified
        r"\b\d+ files? already formatted",  # verified (ruff format --check)
        r"Found \d+ error",
    ],
    "mypy": [r"Success: no issues found", r"Found \d+ error"],  # both verified
    "coverage": [r"\bTOTAL\b"],  # verified
    "pip-audit": [
        r"(?i)no known vulnerabilit",
        r"(?i)no vulnerabilit",
        r"(?i)\b0 vulnerabilit",
    ],
}

# A FAILED row must quote failure vocabulary, not the word "failed".
FAIL_SHAPE = {
    "pytest": [r"(?i)\b\d+ failed", r"(?i)\b\d+ error", r"(?i)no tests ran", r"(?i)ERROR"],
    "ruff": [r"(?i)Found \d+ error", r"(?i)would be reformatted", r"(?i)error:"],
    "mypy": [r"(?i)Found \d+ error", r"(?i)error:"],
    "coverage": [r"(?i)Coverage failure", r"(?i)fail-under"],
    "pip-audit": [r"(?i)vulnerabilit"],
}
FAIL_GENERIC = r"(?i)(error|failed|failure|not recognized|not found|denied|no module|exit code|aborted)"

# A tool that is not installed must quote the real blocker, not the word "absent".
BLOCKER = [
    r"No module named [\w\.]+",
    r"ModuleNotFoundError",
    r"is not recognized as the name of a cmdlet",
    r"not recognized as an internal or external command",
    r"No such file or directory",
    r"externally-managed-environment",
    r"command not found",
]

REMEDY = r"(?i)(python(?:\.exe)? -m pip install|py -m pip install|uv (?:add|pip install|tool install)|pipx install|winget install|scoop install|apt (?:install|get install))"

LIVE_PROBE = {
    "python": None,  # any interpreter answers
    "venv": ["-m", "venv", "--help"],
    "pip": ["-m", "pip", "--version"],
    "uv": None,  # resolved from PATH
    "pytest": ["-m", "pytest", "--version"],
    "ruff": ["-m", "ruff", "--version"],
    "mypy": ["-m", "mypy", "--version"],
    "coverage": ["-m", "coverage", "--version"],
    "pip-audit": ["-m", "pip_audit", "--version"],
}


class Report:
    def __init__(self) -> None:
        self.errors: list[dict] = []
        self.notes: list[str] = []

    def err(self, code: str, line, message: str, rid: str | None = None) -> None:
        self.errors.append({"code": code, "line": line, "id": rid, "message": message})

    def note(self, message: str) -> None:
        self.notes.append(message)

    def ok(self) -> bool:
        return not self.errors


def read_text_any(path: Path) -> tuple[str, str]:
    """Read a log or sheet as text. Sheets must be UTF-8; logs may be any of the
    encodings a Windows shell writes (PS 5.1 favours UTF-16LE, redirects can be
    cp1252). Returns (text, encoding_used)."""
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            return raw.decode(enc), enc
        except (UnicodeDecodeError, UnicodeError):
            continue
    return raw.decode("latin-1"), "latin-1"


def norm(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def split_cells(line: str) -> list[str]:
    body = line.strip()
    if body.startswith("|"):
        body = body[1:]
    if body.endswith("|"):
        body = body[:-1]
    return [c.strip() for c in body.split("|")]


def is_separator(cells: list[str]) -> bool:
    return bool(cells) and all(re.fullmatch(r":?-{2,}:?", c) for c in cells)


def check_meta(lines: list[str], rep: Report) -> dict:
    meta: dict[str, str] = {}
    if not lines or lines[0].strip() != "---":
        rep.err("G2", 1, "front matter missing: the sheet must start with a `---` block.")
        return meta
    end = None
    for i in range(1, len(lines)):
        if lines[i].strip() == "---":
            end = i
            break
    if end is None:
        rep.err("G2", 1, "front matter not closed: no second `---` line.")
        return meta
    for i in range(1, end):
        raw = lines[i].strip()
        if not raw or raw.startswith("#"):
            continue
        if ":" not in raw:
            rep.err("G2", i + 1, f"front matter line is not `key: value`: {raw!r}")
            continue
        key, value = raw.split(":", 1)
        meta[key.strip().lower()] = value.strip()
    for key in REQUIRED_META:
        if key not in meta:
            rep.err("G3", 1, f"front matter is missing `{key}:`.")
        elif not meta[key] or meta[key].lower() in PLACEHOLDER_CELLS:
            rep.err("G3", 1, f"front matter `{key}:` is empty or a placeholder.")
        elif any(token.lower() in meta[key].lower() for token in PLACEHOLDER_TOKENS):
            rep.err("G3", 1, f"front matter `{key}:` still contains template text.")
    if meta.get("evidence_version", "") not in ("", "1"):
        rep.err("G3", 1, "front matter `evidence_version:` must be `1`.")
    rv = meta.get("run_date", "")
    if rv and not re.fullmatch(r"\d{4}-\d{2}-\d{2}", rv):
        rep.err("G3", 1, f"`run_date:` must be ISO YYYY-MM-DD, got {rv!r}.")
    pv = meta.get("python_version", "")
    if pv and not re.fullmatch(r"\d+\.\d+\.\d+", pv):
        rep.err("G3", 1, f"`python_version:` must be a full version like 3.14.4, got {pv!r}.")
    return meta


def find_table(lines: list[str], rep: Report) -> tuple[list[dict], int | None]:
    groups: list[tuple[int, list[str]]] = []
    current: list[str] = []
    start = None
    for i, line in enumerate(lines):
        if line.strip().startswith("|"):
            if start is None:
                start = i
            current.append(line)
        else:
            if current:
                groups.append((start or 0, current))
            current = []
            start = None
    if current:
        groups.append((start or 0, current))

    found = []
    for start, group in groups:
        header = split_cells(group[0])
        if [c.lower() for c in header] == HEADER:
            found.append((start, group))
    if not found:
        seen = [split_cells(g[0]) for _, g in groups] or []
        rep.err(
            "G4",
            1,
            "no evidence table with the required header. Expected exactly: "
            "| id | command | tool | status | exit | observed | evidence | remedy |. "
            f"Tables found: {seen!r}",
        )
        return [], None
    if len(found) > 1:
        rep.err("G4", found[1][0] + 1, "more than one evidence table; exactly one is allowed.")
    start, group = found[0]
    rows: list[dict] = []
    for offset, line in enumerate(group[1:], start=1):
        cells = split_cells(line)
        if is_separator(cells):
            continue
        if len(cells) != len(HEADER):
            rep.err(
                "G5",
                start + offset + 1,
                f"row has {len(cells)} cells, expected {len(HEADER)}. A `|` inside a cell is "
                "not escaped - reword the cell.",
            )
            continue
        row = dict(zip(HEADER, cells))
        row["_line"] = start + offset + 1
        row["_cells"] = cells
        rows.append(row)
    return rows, start


def resolve_evidence(raw: str, evidence_dir: Path) -> Path | None:
    candidate = Path(raw.strip().strip("`").strip())
    if not candidate.is_absolute():
        candidate = evidence_dir / candidate
    try:
        return candidate.resolve()
    except OSError:
        return None


def check_row(row: dict, evidence_dir: Path, rep: Report) -> None:
    rid = row["id"].strip().lower()
    line = row["_line"]

    for header in HEADER:
        value = row[header]
        hits = [token for token in PLACEHOLDER_TOKENS if token.lower() in value.lower()]
        if hits:
            rep.err(
                "G6",
                line,
                f"`{header}` still contains template text {hits[0]!r} - fill the sheet or "
                "copy the template to the sink first.",
                rid,
            )

    status = row["status"].strip().upper()
    tool = row["tool"].strip().lower()
    exit_raw = row["exit"].strip()
    # A cell is often written `like this`; the backticks are formatting, not output.
    observed = norm(row["observed"].strip().strip("`").strip('"'))
    evidence = row["evidence"].strip()
    remedy = row["remedy"].strip()

    if status not in STATUSES:
        rep.err("G7", line, f"status must be one of {sorted(STATUSES)}, got {status!r}.", rid)
        return
    if tool not in ("yes", "no"):
        rep.err("G7", line, "tool must be `yes` or `no`.", rid)
    if not re.fullmatch(r"-?\d+", exit_raw):
        rep.err("G7", line, f"exit must be an integer exit code, got {exit_raw!r}.", rid)
        return
    exit_code = int(exit_raw)

    if observed.lower() in PLACEHOLDER_CELLS:
        rep.err(
            "G8",
            line,
            f"observed is {observed!r}: that is an adjective, not output. Paste the line the "
            "command printed.",
            rid,
        )
        return

    if tool == "no" and status != "UNAVAILABLE":
        rep.err(
            "G9",
            line,
            f"tool is `no` but status is {status}. A tool that is not installed cannot be a "
            "PASSED or FAILED run.",
            rid,
        )

    if status == "PASSED" and exit_code != 0:
        rep.err("G10", line, f"PASSED with exit {exit_code}. PASSED means exit 0.", rid)
    if status in ("FAILED", "UNAVAILABLE") and exit_code == 0:
        rep.err("G10", line, f"{status} with exit 0. A zero exit is not a failure.", rid)

    if status == "UNAVAILABLE":
        if evidence not in ("-", ""):
            rep.err("G11", line, "UNAVAILABLE rows carry `-` in evidence; nothing ran.", rid)
        if not any(re.search(p, observed) for p in BLOCKER):
            rep.err(
                "G12",
                line,
                "UNAVAILABLE observed does not quote a real blocker. Paste the line: "
                "`No module named pytest`, `uv : The term 'uv' is not recognized...`, "
                f"`No such file or directory`. Got {observed!r}.",
                rid,
            )
        if not re.search(REMEDY, remedy):
            rep.err(
                "G13",
                line,
                "UNAVAILABLE rows need the exact install command in `remedy`, e.g. "
                "`python -m pip install <tool>`.",
                rid,
            )
        return

    # PASSED / FAILED: the row must be provable.
    if evidence in ("-", ""):
        rep.err("G11", line, f"{status} row has no evidence file. A claim without a log is not evidence.", rid)
        return
    path = resolve_evidence(evidence, evidence_dir)
    if path is None or not path.is_file():
        rep.err("G14", line, f"evidence file does not exist: {evidence}", rid)
        return
    if path.stat().st_size == 0:
        rep.err("G14", line, f"evidence file is empty (0 bytes): {evidence}", rid)
        return
    log_text, encoding = read_text_any(path)
    if norm(observed) not in norm(log_text):
        rep.err(
            "G15",
            line,
            f"observed text is not found verbatim in {evidence} (read as {encoding}). "
            "Quote the line from the log; do not retype or approximate it.",
            rid,
        )

    if status == "PASSED":
        shapes = PASS_SHAPE.get(rid)
        if shapes and not any(re.search(p, observed) for p in shapes):
            rep.err(
                "G16",
                line,
                f"PASSED {rid} output does not look like success for that tool. "
                f"Expected one of {shapes!r}. Got {observed!r}.",
                rid,
            )
        elif not shapes and not re.search(r"\d", observed) and not re.search(
            r"(?i)ok|success|passed|no issues", observed
        ):
            rep.err("G16", line, f"PASSED {rid} observed has no number and no success word.", rid)
    elif status == "FAILED":
        shapes = FAIL_SHAPE.get(rid, [])
        hits = any(re.search(p, observed) for p in shapes) or re.search(FAIL_GENERIC, observed)
        if not hits:
            rep.err(
                "G17",
                line,
                f"FAILED {rid} observed quotes no failure. Expected failure output, got "
                f"{observed!r}.",
                rid,
            )

    # The two Python-specific rules the audit found nothing else was checking.
    command = row["command"]
    if rid == "pytest":
        if re.search(r"(?i)no tests ran|collected 0 items|\b0 tests\b", observed):
            rep.err(
                "G18",
                line,
                "a zero-test run is not evidence: pytest collected nothing (verified: exit 5, "
                "`no tests ran`). Name a test directory or fix the collection path.",
                rid,
            )
        if status == "PASSED" and not re.search(r"\b\d+ passed\b", observed):
            rep.err(
                "G18",
                line,
                "PASSED pytest row must quote the summary with a collected count, e.g. "
                "`1 passed in 0.01s`.",
                rid,
            )
    if rid == "coverage":
        threshold = re.search(r"--fail-under[= ](\d+)", command)
        if not threshold:
            rep.err(
                "G19",
                line,
                "coverage command has no `--fail-under=N`. Without it `coverage report` exits 0 "
                "at 0% coverage (verified: `TOTAL 4 4 0%`, exit 0), so the row proves nothing.",
                rid,
            )
        else:
            limit = int(threshold.group(1))
            total = re.search(r"TOTAL\s+(\d+)\s+(\d+)\s+(\d+)%", observed)
            if not total:
                # multi-file reports may show a decimal percentage
                total = re.search(r"TOTAL\s+(\d+)\s+(\d+)\s+([\d.]+)%", observed)
            if not total:
                rep.err(
                    "G20",
                    line,
                    "coverage observed has no TOTAL line; paste `TOTAL  Stmts  Miss  Cover`.",
                    rid,
                )
            else:
                pct = float(total.group(3))
                if status == "PASSED" and pct < limit:
                    rep.err(
                        "G20",
                        line,
                        f"PASSED coverage row: TOTAL {pct:g}% is below --fail-under={limit}.",
                        rid,
                    )
                if status == "FAILED" and pct >= limit:
                    rep.err(
                        "G20",
                        line,
                        f"FAILED coverage row: TOTAL {pct:g}% is not below --fail-under={limit}.",
                        rid,
                    )


def probe(rid: str) -> tuple[int, str]:
    if rid == "uv":
        try:
            done = subprocess.run(["uv", "--version"], capture_output=True, text=True, timeout=60)
            return done.returncode, (done.stdout or done.stderr).strip()
        except (OSError, subprocess.SubprocessError):
            return 1, "uv not on PATH"
    if rid == "python":
        done = subprocess.run([sys.executable, "-B", "--version"], capture_output=True, text=True)
        return done.returncode, (done.stdout or done.stderr).strip()
    argv = [sys.executable, "-B", *LIVE_PROBE[rid]]  # type: ignore[misc]
    done = subprocess.run(argv, capture_output=True, text=True)
    return done.returncode, ((done.stdout or "") + (done.stderr or "")).strip()


def check_live(rows: list[dict], meta: dict, rep: Report) -> None:
    same_interpreter = (
        meta.get("python_path", "").strip().lower() == str(Path(sys.executable)).lower()
    )
    if not same_interpreter:
        rep.note(
            f"--live probes ran under {sys.executable}, but the sheet records "
            f"python_path={meta.get('python_path')!r}; version equality not enforced."
        )
    else:
        actual = f"{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}"
        if meta.get("python_version") and meta["python_version"] != actual:
            rep.err(
                "G21",
                1,
                f"python_version says {meta['python_version']} but this interpreter is {actual}.",
            )
    for row in rows:
        rid = row["id"].strip().lower()
        if rid not in LIVE_PROBE:
            continue
        code, out = probe(rid)
        claimed = row["tool"].strip().lower()
        if claimed == "yes" and code != 0:
            rep.err(
                "G22",
                row["_line"],
                f"--live: sheet says {rid} is installed, but the probe exited {code}: "
                f"{norm(out)[:160]!r}.",
                rid,
            )
        if claimed == "no" and code == 0:
            rep.err(
                "G22",
                row["_line"],
                f"--live: sheet says {rid} is absent, but the probe exited 0: "
                f"{norm(out)[:160]!r}.",
                rid,
            )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Check a stack-python evidence sheet.")
    parser.add_argument("evidence", help="path to the filled evidence sheet (.md)")
    parser.add_argument("--live", action="store_true", help="re-probe tool presence on this host")
    parser.add_argument("--json", action="store_true", help="emit a JSON report")
    args = parser.parse_args(argv)

    path = Path(args.evidence)
    rep = Report()
    if not path.is_file():
        print(f"check_python_evidence: cannot read {path}", file=sys.stderr)
        return 2

    raw = path.read_bytes()
    if raw.startswith(b"\xef\xbb\xbf"):
        rep.err("G1", 1, "file starts with a UTF-8 BOM. Write it without a BOM.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        print(
            f"check_python_evidence: {path} is not UTF-8 at byte {exc.start} "
            f"({exc.reason}). Re-save it as UTF-8 - a cp1252 writer produces bytes like 0x97.",
            file=sys.stderr,
        )
        return 2

    lines = text.splitlines()
    meta = check_meta(lines, rep)
    rows, _ = find_table(lines, rep)

    counts: dict[str, int] = {}
    for row in rows:
        rid = row["id"].strip().lower()
        counts[rid] = counts.get(rid, 0) + 1
        check_row(row, path.parent, rep)

    for rid in REQUIRED_IDS:
        if counts.get(rid, 0) == 0:
            rep.err("G23", 1, f"required row `{rid}` is missing; the evidence sheet is incomplete.", rid)
        elif counts[rid] > 1:
            rep.err("G23", 1, f"required row `{rid}` appears {counts[rid]} times.", rid)

    if args.live:
        check_live(rows, meta, rep)

    status_count = {s: 0 for s in sorted(STATUSES)}
    for row in rows:
        s = row["status"].strip().upper()
        if s in status_count:
            status_count[s] += 1

    report = {
        "ok": rep.ok(),
        "sheet": str(path),
        "rows": len(rows),
        "status": status_count,
        "errors": rep.errors,
        "notes": rep.notes,
    }
    if args.json:
        print(json.dumps(report, indent=2))
    else:
        for note in rep.notes:
            print(f"note: {note}")
        for e in rep.errors:
            where = f"line {e['line']}" if e["line"] else "file"
            bob = f" [{e['id']}]" if e["id"] else ""
            print(f"FAIL {e['code']} {where}{bob}: {e['message']}")
        if rep.ok():
            print(
                f"OK {path.name}: {len(rows)} rows "
                f"({status_count['PASSED']} PASSED / {status_count['FAILED']} FAILED / "
                f"{status_count['UNAVAILABLE']} UNAVAILABLE), every claim carries a log."
            )
        else:
            print(
                f"FAILED {path.name}: {len(rep.errors)} problem(s) over {len(rows)} rows. "
                "The sheet is not evidence until every one is fixed."
            )
    return 0 if rep.ok() else 1


if __name__ == "__main__":
    raise SystemExit(main())
