#!/usr/bin/env python3
"""The source model the senior-code-craft gate reads: paths, text, tokens.

Owns the vocabulary every detector shares - which extensions count as code,
the thresholds the gate enforces, the violation record, and the scanner that
erases comments and string literals while preserving the code on each line.

None of the checks live here. They are in craft_scan.py; the artifact contract
is one module further up, in craft_gate.py.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path

CODE_EXTENSIONS = frozenset({
    ".js", ".mjs", ".cjs", ".jsx", ".ts", ".tsx", ".py", ".php", ".rb",
    ".go", ".java", ".kt", ".cs", ".rs", ".swift", ".scala", ".lua",
    ".sh", ".ps1",
})
HASH_COMMENT_EXTENSIONS = frozenset({
    ".py", ".php", ".rb", ".sh", ".ps1", ".lua", ".scala", ".r",
})
# Structural numbers that carry no hidden decision: indices, counts, toggles.
MAGIC_ALLOWED = frozenset({"0", "1", "2", "0.0", "1.0", "2.0"})
MAX_FILE_LINES = 400
MAX_PARAMETERS = 3
HEADER_WINDOW = 15
MIN_WORDS = 3
MIN_WAIVER_WORDS = 6
MIN_READER_WORDS = 8
TODO_LOOKAHEAD = 60

TEST_PATH = re.compile(r"(^|/)(tests?|spec|__tests__|fixtures?)/|\.(test|spec)\.|_test\.", re.I)
CONFIG_PATH = re.compile(r"(^|/)config/|\.config\.|(^|/)settings\.", re.I)
NUMBER = re.compile(r"(?<![\w.$])(\d[\d_]*(?:\.\d+)?)")
CONSTANT_LINE = re.compile(r"\b[A-Z][A-Z0-9_]{2,}\s*[:=]")
TODO = re.compile(r"\b(TODO|FIXME|XXX|HACK)\b")
REFERENCE = re.compile(r"(#\d+|[A-Z][A-Z0-9]+-\d+|https?://|@[A-Za-z0-9_-]+|\bissue\s*[:=]|\bowner\s*[:=])")
DECLARATION = re.compile(
    r"^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?(?:function|class|interface|trait|struct|enum|object)\b"
    r"|^\s*(?:public|private|protected|internal|static|final|abstract|sealed|partial|readonly)\s+\w"
    r"|^\s*(?:async\s+)?def\s+\w+"
    r"|^\s*func\s+\w+"
    r"|^\s*(?:export\s+)?(?:const|let|var)\s+\w+\s*(?::|=)"
    r"|^\s*[A-Z][A-Za-z0-9_]*\s*=\s*"
)
CAMEL_TOKEN = re.compile(r"[A-Za-z][a-z0-9]*|[A-Z]+(?![a-z])|\d+")
STOPWORDS = frozenset({
    "a", "an", "the", "this", "that", "these", "those", "it", "its", "is",
    "are", "was", "be", "been", "to", "of", "in", "on", "at", "for", "and",
    "or", "but", "with", "as", "by", "from", "into", "then", "so", "we",
    "you", "i", "here", "there", "all", "any", "if", "not", "no", "do",
    "does", "done", "should", "will", "can", "must",
})


@dataclass(frozen=True)
class Violation:
    """One reported hit: which check, where, and what the author must do."""

    check: str
    path: str
    line: int
    message: str

    def render(self) -> str:
        return f"  {self.check:<4} {self.path}:{self.line}  {self.message}"


def normalize_path(value: str) -> str:
    path = value.strip().replace("\\", "/")
    while path.startswith("./"):
        path = path[2:]
    return path


def is_code_file(value: str) -> bool:
    return Path(value).suffix.lower() in CODE_EXTENSIONS


def is_test_path(value: str) -> bool:
    return bool(TEST_PATH.search(value.replace("\\", "/")))


def is_config_path(value: str) -> bool:
    return bool(CONFIG_PATH.search(value.replace("\\", "/")))


def scan_source(path: Path, lines: list[str]) -> tuple[dict[int, str], list[tuple[int, str, bool]]]:
    """Return {lineno: code-only text} and [(lineno, comment text, whole-line?)].

    Strings and comments are erased from the code side, so a number inside a
    message or a URL can never be mistaken for a magic number.
    """
    extension = path.suffix.lower()
    state = {"block": False, "quote": None, "triple": None}
    codes: dict[int, str] = {}
    comments: list[tuple[int, str, bool]] = []
    for lineno, raw in enumerate(lines, start=1):
        code, found = scan_line(raw, state, extension)
        codes[lineno] = code
        comments.extend((lineno, text, whole) for text, whole in found)
    return codes, comments


def scan_line(raw: str, state: dict, extension: str) -> tuple[str, list[tuple[str, bool]]]:
    """Strip one line to code only, carrying block-comment and string state."""
    output: list[str] = []
    found: list[tuple[str, bool]] = []
    hash_comments = extension in HASH_COMMENT_EXTENSIONS
    index = 0
    while index < len(raw):
        if state["block"]:
            end = raw.find("*/", index)
            if end == -1:
                found.append((raw[index:], not "".join(output).strip()))
                return "".join(output), found
            found.append((raw[index:end], not "".join(output).strip()))
            state["block"] = False
            index = end + len("*/")
            continue
        if state["triple"]:
            delimiter = state["triple"]
            end = raw.find(delimiter, index)
            if end == -1:
                return "".join(output), found
            state["triple"] = None
            index = end + len(delimiter)
            continue
        if state["quote"]:
            char = raw[index]
            if char == "\\":
                index += 2
                continue
            if char == state["quote"]:
                state["quote"] = None
            index += 1
            continue
        char = raw[index]
        if raw.startswith("/*", index):
            state["block"] = True
            index += len("/*")
            continue
        if raw.startswith("//", index):
            found.append((raw[index + len("//"):], not "".join(output).strip()))
            return "".join(output), found
        if hash_comments and char == "#" and not (extension == ".php" and raw.startswith("#[", index)):
            found.append((raw[index + len("#"):], not "".join(output).strip()))
            return "".join(output), found
        if raw.startswith('"""', index) or raw.startswith("'''", index):
            state["triple"] = raw[index:index + len('"""')]
            index += len(state["triple"])
            continue
        if char in ('"', "'", "`"):
            state["quote"] = char
            index += 1
            continue
        output.append(char)
        index += 1
    return "".join(output), found


def significant_words(text: str) -> list[str]:
    """Words of a comment with the grammar words and one-letter noise removed."""
    words = []
    for word in re.findall(r"[A-Za-z][A-Za-z0-9_]*", text.lower()):
        if len(word) > 1 and word not in STOPWORDS:
            words.append(word)
    return words


def code_tokens(text: str) -> set[str]:
    """Every identifier on a line, plus its camelCase and snake_case pieces."""
    tokens: set[str] = set()
    for identifier in re.findall(r"[A-Za-z_$][A-Za-z0-9_$]*", text):
        tokens.add(identifier.lower())
        for piece in CAMEL_TOKEN.findall(identifier):
            tokens.add(piece.lower())
    return tokens
