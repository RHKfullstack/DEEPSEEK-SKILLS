#!/usr/bin/env python3
"""The residue detectors of the senior-code-craft gate.

Each detector answers one question about a file and either returns nothing or
returns Violations the author must fix or waive. The scanning vocabulary -
extensions, thresholds, the violation record, the comment/string stripper -
lives in craft_source.py. The artifact contract lives in craft_gate.py.

Detectors: magic numbers (G3), comments that restate the code or are commented
out (G4), orphan TODOs (G5), functions over MAX_PARAMETERS (G6), files over
MAX_FILE_LINES (G7), a missing module header (G8), a junk-drawer file name
(G9), and a rename declared but not done (G10).
"""

from __future__ import annotations

import re
from pathlib import Path

from craft_source import (
    CONSTANT_LINE,
    DECLARATION,
    HEADER_WINDOW,
    MAGIC_ALLOWED,
    MAX_FILE_LINES,
    MAX_PARAMETERS,
    MIN_WAIVER_WORDS,
    MIN_WORDS,
    NUMBER,
    REFERENCE,
    TODO,
    TODO_LOOKAHEAD,
    Violation,
    code_tokens,
    is_config_path,
    is_test_path,
    scan_source,
    significant_words,
)

CODE_SHAPE = (
    re.compile(r"^(?:if|for|while|switch|catch|elif|foreach|else if)\s*\("),
    re.compile(r"^(?:return|throw|raise|const|let|var|def|class|import|from|require|await|try|echo|print|yield|console\.)\b"),
    re.compile(r"^[\w.$\[\]\"'`]+\s*(?:=|\+=|-=|\*=)\s*\S"),
    re.compile(r"=>"),
    re.compile(r"\w\s*\([^()]*\)\s*;\s*$"),
)
SIGNATURE_PATTERNS = (
    # (pattern, index of the parameter group, index of the name group or None)
    (re.compile(r"\bfunction\s+(\w+)?\s*\(([^)]*)\)"), 2, 1),
    (re.compile(r"(?:^|=)\s*(?:async\s*)?\(([^)]*)\)\s*=>"), 1, None),
    (re.compile(r"\bdef\s+(\w+)\s*\(([^)]*)\)"), 2, 1),
    (re.compile(r"\bfunc\s+(?:\([^)]*\)\s*)?(\w+)\s*\(([^)]*)\)"), 2, 1),
    (re.compile(r"^\s+(?:public|private|protected|static|async|override|final|virtual|abstract|\s)*([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?::\s*[\w<>\[\]?. ]+\s*)?\{"), 2, 1),
)
SIGNATURE_KEYWORDS = frozenset({
    "if", "for", "while", "switch", "catch", "foreach", "using", "lock",
    "return", "new", "typeof", "function", "get", "set",
})
# A comment carrying one of these explains intent, so it cannot be a restatement.
WHY_WORDS = frozenset({
    "because", "since", "why", "workaround", "avoid", "otherwise", "legacy",
    "until", "before", "after", "per", "spec", "ticket", "note", "warning",
    "caveat", "must", "cannot", "required", "upstream", "vendor", "generated",
    "hack", "see",
})
JUNK_BASENAME = re.compile(
    r"^(?:utils?|helpers?|misc|common|shared|stuff|temp|tmp|scratch|untitled|new|old|"
    r"backup|bak|copy|final|data)$"
    r"|(?:^|[-_.])(?:old|new|copy|bak|backup|final|temp|tmp|scratch|v\d+)(?:[-_.]|$)"
)


def parsed_waivers(entry: dict) -> set[tuple[str, str]]:
    """Justifications that carry a real reason: a check id and six words or more."""
    waivers: set[tuple[str, str]] = set()
    for item in entry.get("justifications") or []:
        if not isinstance(item, dict):
            continue
        check = re.match(r"\s*(G\d+)", str(item.get("check", "")))
        why = str(item.get("why", "")).strip()
        if not check or len(why.split()) < MIN_WAIVER_WORDS:
            continue
        waivers.add((check.group(1), str(item.get("value", "*")).strip()))
    return waivers


def waives(entry: dict, check: str, value: str = "*") -> bool:
    waivers = parsed_waivers(entry)
    return (check, value) in waivers or (check, "*") in waivers


def check_file(root: Path, entry: dict) -> list[Violation]:
    """Run every residue detector over one declared file."""
    path = root / entry["path"]
    try:
        lines = path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    except OSError as err:
        return [Violation("G1", entry["path"], 0, f"cannot read the file: {err}")]
    codes, comments = scan_source(path, lines)
    return (
        check_magic_numbers(entry, codes)
        + check_comment_residue(entry, codes, comments)
        + check_todos(entry, comments)
        + check_arity(entry, codes)
        + check_length(entry, lines)
        + check_header(entry, lines)
        + check_filename(entry, path)
        + check_renames(entry, codes)
    )


def looks_like_code(body: str) -> bool:
    """True when a whole-line comment is a statement, not a sentence.

    Prose ending in a semicolon stays prose: every pattern above needs a code
    shape, not just punctuation.
    """
    text = body.strip()
    if not text:
        return False
    return any(pattern.search(text) for pattern in CODE_SHAPE)


def next_code_line(codes: dict[int, str], lineno: int) -> str | None:
    for candidate in sorted(line for line in codes if line > lineno):
        if codes[candidate].strip():
            return codes[candidate]
    return None


def check_magic_numbers(entry: dict, codes: dict[int, str]) -> list[Violation]:
    path = entry["path"]
    if is_test_path(path) or is_config_path(path):
        return []
    problems = []
    for lineno in sorted(codes):
        text = codes[lineno]
        if not text.strip() or CONSTANT_LINE.search(text):
            continue
        for match in NUMBER.finditer(text):
            value = match.group(1).replace("_", "")
            if value in MAGIC_ALLOWED or waives(entry, "G3", value):
                continue
            problems.append(Violation(
                "G3", path, lineno,
                f"magic number {value} - name it as a constant, or justify it in CRAFT.json",
            ))
    return problems


def check_comment_residue(entry: dict, codes: dict[int, str],
                          comments: list[tuple[int, str, bool]]) -> list[Violation]:
    path = entry["path"]
    problems = []
    for lineno, text, whole_line in comments:
        body = text.strip()
        if not body or not whole_line:
            continue
        if looks_like_code(body) and not waives(entry, "G4", "commented-out"):
            problems.append(Violation(
                "G4", path, lineno, f"commented-out code: {body[:TODO_LOOKAHEAD]} - git remembers it",
            ))
            continue
        words = significant_words(body)
        if len(words) < MIN_WORDS - 1:
            continue
        if WHY_WORDS.intersection(words) or waives(entry, "G4", "restating"):
            continue
        following = next_code_line(codes, lineno)
        if following and set(words) <= code_tokens(following):
            problems.append(Violation(
                "G4", path, lineno, f"comment restates the next line: {body[:TODO_LOOKAHEAD]}",
            ))
    return problems


def check_todos(entry: dict, comments: list[tuple[int, str, bool]]) -> list[Violation]:
    problems = []
    for lineno, text, _ in comments:
        for match in TODO.finditer(text):
            tail = text[match.end():match.end() + TODO_LOOKAHEAD]
            if REFERENCE.search(tail) or waives(entry, "G5", match.group(1)):
                continue
            problems.append(Violation(
                "G5", entry["path"], lineno,
                f"{match.group(1)} with no ticket, issue URL or owner - add one, or delete the note",
            ))
    return problems


def iter_signatures(codes: dict[int, str]) -> list[tuple[int, str, str]]:
    found: list[tuple[int, str, str]] = []
    seen: set[tuple[int, str]] = set()
    for lineno in sorted(codes):
        text = codes[lineno]
        for pattern, params_at, name_at in SIGNATURE_PATTERNS:
            match = pattern.search(text)
            if not match:
                continue
            params = match.group(params_at) or ""
            name = "(anonymous)" if name_at is None else (match.group(name_at) or "(anonymous)")
            name = name.strip()
            if name in SIGNATURE_KEYWORDS or (lineno, name) in seen:
                continue
            seen.add((lineno, name))
            found.append((lineno, name, params))
    return found


def count_parameters(params: str) -> int:
    """Count top-level parameters, ignoring self and destructuring commas."""
    cleaned = params.strip()
    if not cleaned:
        return 0
    parts: list[str] = []
    depth = 0
    current: list[str] = []
    for char in cleaned:
        if char in "([{<":
            depth += 1
        elif char in ")]}>":
            depth -= 1
        if char == "," and depth <= 0:
            parts.append("".join(current))
            current = []
            continue
        current.append(char)
    parts.append("".join(current))
    names = []
    for part in parts:
        name = part.strip().lstrip("*&").split("=")[0].strip()
        if name in {"", "self", "cls", "$this", "this"}:
            continue
        names.append(name)
    return len(names)


def check_arity(entry: dict, codes: dict[int, str]) -> list[Violation]:
    problems = []
    for lineno, name, params in iter_signatures(codes):
        count = count_parameters(params)
        if count <= MAX_PARAMETERS or waives(entry, "G6", name):
            continue
        problems.append(Violation(
            "G6", entry["path"], lineno,
            f"{name}() takes {count} parameters - pass one options object with named keys",
        ))
    return problems


def check_length(entry: dict, lines: list[str]) -> list[Violation]:
    total = sum(1 for line in lines if line.strip())
    if total <= MAX_FILE_LINES or waives(entry, "G7", str(total)):
        return []
    return [Violation(
        "G7", entry["path"], 0,
        f"{total} non-blank lines with no declared reason - split by responsibility, or justify the size",
    )]


def find_header(lines: list[str]) -> tuple[int, str] | None:
    seen = 0
    declared = False
    for index, raw in enumerate(lines):
        text = raw.strip()
        if not text:
            continue
        if not declared and DECLARATION.match(raw):
            declared = True
        if text.startswith("#!") or text.startswith("<?php"):
            continue
        if re.match(r"^#\s*(?:-\*-|coding[:=]|requires|region|endregion|pragma|type:|noqa)", text, re.I):
            continue
        if re.match(r"^#\s*(?:eslint|prettier|phpcs|shellcheck|pylint|ts-|@ts|type:)", text, re.I):
            continue
        seen += 1
        if seen > HEADER_WINDOW:
            break
        body = None
        if text.startswith("//") or text.startswith("#"):
            body = text.lstrip("#/ ")
        elif text.startswith("/*") or text.startswith("*"):
            body = text.lstrip("/* ")
        elif text.startswith('"""') or text.startswith("'''"):
            body = text.strip("\"' ")
        if body:
            body = body.replace("*/", "").strip()
        if body and len(body.split()) >= MIN_WORDS and not declared:
            return index + 1, body
    return None


def check_header(entry: dict, lines: list[str]) -> list[Violation]:
    if find_header(lines) or waives(entry, "G8", "header"):
        return []
    return [Violation(
        "G8", entry["path"], 0,
        "no module header - line 1 says, in one sentence, what this file owns",
    )]


def check_filename(entry: dict, path: Path) -> list[Violation]:
    stem = path.stem.lower()
    if not JUNK_BASENAME.search(stem) or waives(entry, "G9", stem):
        return []
    return [Violation(
        "G9", entry["path"], 0,
        f"'{path.stem}' is a drawer, not a responsibility - name it for what it owns, or justify the drawer",
    )]


def code_identifiers(codes: dict[int, str]) -> set[str]:
    identifiers: set[str] = set()
    for text in codes.values():
        identifiers.update(re.findall(r"[A-Za-z_$][A-Za-z0-9_$]*", text))
    return identifiers


def check_renames(entry: dict, codes: dict[int, str]) -> list[Violation]:
    renames = entry.get("renames")
    if not renames:
        return []
    identifiers = code_identifiers(codes)
    problems = []
    for item in renames:
        if not isinstance(item, dict):
            continue
        old = str(item.get("from", "")).strip()
        new = str(item.get("to", "")).strip()
        if not old or not new:
            problems.append(Violation("G10", entry["path"], 0, "renames[] entries need both from and to"))
            continue
        if old in identifiers:
            problems.append(Violation(
                "G10", entry["path"], 0, f"'{old}' is still used - the rename to '{new}' is half done",
            ))
        if new not in identifiers:
            problems.append(Violation(
                "G10", entry["path"], 0, f"'{new}' never appears - the rename was declared but not applied",
            ))
    return problems
