#!/usr/bin/env python3
"""Refuse an unsafe schema or data migration.

The gate has two halves and neither is sufficient alone:

1. The SQL classifier tokenises the migration (skipping comments, string literals and
   dollar-quoted bodies so none of them can raise a false finding), splits it into
   statements, and derives a class per statement. A self-assessed class is not accepted;
   the SQL decides.
2. The manifest validator then requires the manifest to answer for the statements the
   classifier actually found: every class-bearing statement must be classified, and that
   class's evidence must be present, numeric where it is a measurement, and consistent
   with the numbers the author wrote.

Exit codes: 0 = PASS, 1 = REFUSED (blocking findings), 2 = the gate could not run.

Stdlib only; Python 3.8+.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

SCHEMA_VERSION = "1"
GATE_VERSION = "1.1.0"

PLACEHOLDERS = {"", "todo", "tbd", "unknown", "n/a", "na", "none", "null", "xxx", "fixme", "..."}

KNOWN_ENGINES = {"postgres", "postgresql", "mysql", "mariadb"}
POSTGRES = {"postgres", "postgresql"}

DERIVED_CLASSES = {"additive", "rewrite", "destructive", "data"}

# Rules that only mean something on one engine. A skipped rule is printed by name, because a
# silent skip reads as a pass.
ENGINE_SCOPED_RULES = {
    "MS05": POSTGRES,
    "MS06": POSTGRES,
    "MS11": POSTGRES,
    "MS12": POSTGRES,
}

ALTER_ACTIONS_THAT_ARE_NOT_A_COLUMN_DROP = (
    "CONSTRAINT|DEFAULT|NOT|NULL|IDENTITY|EXPRESSION|STATISTICS|TRIGGER"
)


class Finding:
    """One result: which rule, where, why, and what fixes it."""

    __slots__ = ("rule", "title", "severity", "why", "remedy", "location", "subject")

    def __init__(self, rule, title, severity, why, remedy, location="", subject=""):
        self.rule = rule
        self.title = title
        self.severity = severity
        self.why = why
        self.remedy = remedy
        self.location = location
        self.subject = subject


# --------------------------------------------------------------------------------------------
# Tokenising
# --------------------------------------------------------------------------------------------


def mask_sql(sql):
    """Blank comments and quoted literals, preserving offsets and newlines exactly.

    Same length in, same length out, so a match index still maps to the original text and its
    real line number. Every rule matches the masked text, so a ``-- DROP TABLE`` in a comment
    or a ``'DROP TABLE'`` in a string cannot raise a finding.
    """
    out = list(sql)
    index = 0
    length = len(sql)

    def blank(start, end):
        for position in range(start, min(end, length)):
            if out[position] != "\n":
                out[position] = " "

    while index < length:
        char = sql[index]
        pair = sql[index : index + 2]

        if pair == "--":
            end = sql.find("\n", index)
            end = length if end == -1 else end
            blank(index, end)
            index = end
            continue

        if pair == "/*":
            depth = 1
            cursor = index + 2
            while cursor < length and depth:
                if sql[cursor : cursor + 2] == "/*":
                    depth += 1
                    cursor += 2
                elif sql[cursor : cursor + 2] == "*/":
                    depth -= 1
                    cursor += 2
                else:
                    cursor += 1
            blank(index, cursor)
            index = cursor
            continue

        if char in ("'", '"'):
            cursor = index + 1
            while cursor < length:
                if sql[cursor] == char:
                    if cursor + 1 < length and sql[cursor + 1] == char:
                        cursor += 2
                        continue
                    cursor += 1
                    break
                cursor += 1
            blank(index, cursor)
            index = cursor
            continue

        if char == "$":
            tag_match = re.match(r"\$[A-Za-z_0-9]*\$", sql[index:])
            if tag_match:
                tag = tag_match.group(0)
                end = sql.find(tag, index + len(tag))
                end = length if end == -1 else end + len(tag)
                blank(index, end)
                index = end
                continue

        index += 1

    return "".join(out)


def split_statements(masked, original):
    """Yield (start_line, original_text, masked_text) for each semicolon-terminated chunk."""
    cursor = 0
    for position in range(len(masked) + 1):
        if position == len(masked) or masked[position] == ";":
            raw = original[cursor:position]
            if raw.strip():
                yield masked[:cursor].count("\n") + 1, raw, masked[cursor:position]
            cursor = position + 1


def squash(text):
    """Collapse whitespace runs to one space, for matching and for manifest keys."""
    return re.sub(r"\s+", " ", text).strip()


def strip_leading_comments(raw):
    """Drop comment-only lines and blocks before the statement's first token.

    Returns (statement_text, characters_removed) so the caller can recompute the real line the
    statement starts on. Without this the reported statement carries its own comment header, and
    the manifest -- which quotes the statement alone -- fails to match it.
    """
    remaining = raw
    removed = 0
    while True:
        stripped = remaining.lstrip()
        removed += len(remaining) - len(stripped)
        remaining = stripped
        if not remaining:
            return "", removed
        if remaining.startswith("--"):
            newline = remaining.find("\n")
            if newline == -1:
                return "", removed + len(remaining)
            removed += newline + 1
            remaining = remaining[newline + 1 :]
            continue
        if remaining.startswith("/*"):
            end = remaining.find("*/")
            if end == -1:
                return "", removed + len(remaining)
            removed += end + 2
            remaining = remaining[end + 2 :]
            continue
        return remaining, removed


# --------------------------------------------------------------------------------------------
# The SQL classifier
# --------------------------------------------------------------------------------------------


def classify_statement(masked_text, in_transaction_block):
    """Return (class-bearing hits, advisory warnings) for one statement.

    A hit is (rule, title, derived_class, why, remedy). The derived class is what the manifest
    then has to answer for; the rules are what the author has to fix.
    """
    body = squash(masked_text).lower()
    hits = []
    warnings = []

    def hit(rule, title, derived, why, remedy):
        hits.append((rule, title, derived, why, remedy))

    is_alter_table = RE_ALTER_TABLE.search(body) is not None
    is_create_index = RE_CREATE_INDEX.search(body) is not None
    is_drop_index = RE_DROP_INDEX.search(body) is not None
    is_add_column = RE_ADD_COLUMN.search(body) is not None

    if RE_DROP_TABLE.search(body):
        hit(
            "MS02",
            "drop-table",
            "destructive",
            "DROP TABLE destroys the table and every row in it. No down-migration can recreate "
            "the data, so the rollback path is a restore.",
            "Archive the table in an earlier release, record the archive in "
            "reversibility.old_values_retrievable, and set reversibility.class to "
            "forward-only-restore with a timed restore drill.",
        )

    if is_alter_table and RE_DROP_COLUMN.search(body):
        hit(
            "MS01",
            "drop-column",
            "destructive",
            "DROP COLUMN destroys the stored values. Any old code still selecting or writing the "
            "column breaks the moment this lands, and the values are gone with it.",
            "Split it: stop every reader and writer in release N, drop in release N+1, and record "
            "where the values are retrievable before the drop runs.",
        )

    if RE_TYPE_CHANGE.search(body):
        hit(
            "MS03",
            "type-change",
            "rewrite",
            "ALTER COLUMN ... TYPE rewrites the table unless the cast is binary-coercible, and holds "
            "a lock for the whole rewrite. Whether the cheap path applies is cast- and "
            "version-specific, so the gate treats it as a rewrite until it is measured.",
            "Add a new nullable column, dual-write, backfill in batches, switch reads, then drop the "
            "old column in a later release -- or measure the rewrite on a production-sized clone and "
            "record it.",
        )

    if RE_SET_NOT_NULL.search(body) or (
        is_add_column
        and RE_NOT_NULL.search(body) is not None
        and RE_DEFAULT.search(body) is None
        and RE_GENERATED.search(body) is None
    ):
        hit(
            "MS04",
            "not-null-without-safe-path",
            "rewrite",
            "A NOT NULL constraint has to be checked against every existing row (PostgreSQL: ALTER "
            "TABLE, 'the constraint will be checked immediately'), so the statement scans the table "
            "under an exclusive lock and fails outright on any existing NULL.",
            "Add the column nullable, backfill it, add a CHECK (...) NOT VALID constraint, VALIDATE "
            "it, then SET NOT NULL -- or add it with a non-volatile DEFAULT.",
        )

    if is_create_index and RE_CONCURRENTLY.search(body) is None:
        hit(
            "MS05",
            "index-not-concurrent",
            "rewrite",
            "A plain CREATE INDEX locks out writes on the table for the whole build (PostgreSQL: "
            "CREATE INDEX, 'Building Indexes Concurrently').",
            "Use CREATE INDEX CONCURRENTLY, and make sure the runner does not wrap it in a "
            "transaction (see MS06).",
        )

    if (is_create_index or is_drop_index) and RE_CONCURRENTLY.search(body) and in_transaction_block:
        hit(
            "MS06",
            "concurrent-ddl-in-transaction",
            "rewrite",
            "CREATE INDEX CONCURRENTLY and DROP INDEX CONCURRENTLY cannot run inside a transaction "
            "block; the statement errors and can leave an invalid index behind.",
            "Run the statement outside the runner's transaction, or set the runner to "
            "non-transactional for this migration and record it in migration.runner.",
        )

    if is_add_column and RE_DEFAULT.search(body) and RE_VOLATILE_DEFAULT.search(body):
        hit(
            "MS07",
            "volatile-default",
            "rewrite",
            "A volatile DEFAULT forces every existing row to be updated and rewritten; only a "
            "constant default takes the fast path (PostgreSQL: ALTER TABLE).",
            "Add the column with no default, backfill in batches, then SET DEFAULT for future rows.",
        )

    if RE_RENAME.search(body):
        hit(
            "MS09",
            "rename",
            "destructive",
            "A rename breaks every old-code reader and writer during the deploy window, and an ORM's "
            "generated migration may emit it as drop-plus-add, which discards the values.",
            "Do not rename. Add the new column, dual-write, backfill, switch reads, stop old writes, "
            "and drop the old column in a later release.",
        )

    if RE_TRUNCATE.search(body):
        hit(
            "MS13",
            "truncate",
            "destructive",
            "TRUNCATE removes every row in the table and nothing in the schema can undo it.",
            "Delete in bounded batches where rows must go, or archive the table first and record the "
            "archive in reversibility.old_values_retrievable.",
        )

    if RE_CONSTRAINT.search(body) and RE_NOT_VALID.search(body) is None:
        hit(
            "MS11",
            "constraint-validated-inline",
            "rewrite",
            "ADD CONSTRAINT FOREIGN KEY / CHECK validates the whole table while holding a lock. On "
            "PostgreSQL the NOT VALID + VALIDATE split does the scan without the exclusive lock.",
            "Add the constraint NOT VALID, then run VALIDATE CONSTRAINT as a separate statement.",
        )

    if is_drop_index and RE_CONCURRENTLY.search(body) is None:
        hit(
            "MS12",
            "drop-index-not-concurrent",
            "rewrite",
            "A normal DROP INDEX takes an ACCESS EXCLUSIVE lock on the table, blocking all access "
            "until the drop completes (PostgreSQL: DROP INDEX).",
            "Use DROP INDEX CONCURRENTLY, outside a transaction block.",
        )

    if RE_DATA_HEAD.search(body):
        if RE_WHERE.search(body) is None:
            hit(
                "MS08",
                "unbounded-bulk-write",
                "data",
                "An UPDATE or DELETE with no WHERE rewrites the whole table in one statement: one "
                "transaction, one WAL burst, and a rollback longer than the change itself.",
                "Move the write into a batched backfill script keyed on a stable batch key, with a "
                "bounded batch size and a commit boundary per batch.",
            )
        else:
            warnings.append(
                (
                    "MW01",
                    "data-write-in-migration",
                    "There is a data write inside a migration file. If its WHERE clause can match a "
                    "large fraction of the table it is a disguised backfill with no batch boundary.",
                    "Confirm the row count the predicate matches on the production-sized clone, or "
                    "move it to the batched backfill script.",
                )
            )

    if RE_INSERT_SELECT.search(body):
        hit(
            "MS08C",
            "insert-select-backfill",
            "data",
            "INSERT ... SELECT moves a whole result set in one statement with no batch boundary.",
            "Batch it on the source key and record the batch parameters in the backfill block.",
        )

    if not hits and RE_CREATE_TABLE.search(body):
        hit(
            "MS00A",
            "create-table",
            "additive",
            "A new table takes no lock on existing structures and rewrites nothing.",
            "",
        )
    elif not hits and is_add_column:
        hit(
            "MS00B",
            "add-column",
            "additive",
            "A new nullable column, or one with a constant default, takes a brief metadata lock only "
            "(PostgreSQL: ALTER TABLE, constant-default fast path).",
            "",
        )
    elif not hits and is_create_index:
        hit(
            "MS00C",
            "concurrent-index-add",
            "additive",
            "CREATE INDEX CONCURRENTLY adds structure without locking out writes.",
            "",
        )

    return hits, warnings


def derive_class(hits):
    """Reduce per-statement hits to the one class the manifest must answer for."""
    found = {hit[2] for hit in hits}
    for candidate in ("destructive", "rewrite", "data", "additive"):
        if candidate in found:
            return candidate
    return None


# --------------------------------------------------------------------------------------------
# Manifest validation
# --------------------------------------------------------------------------------------------


def is_placeholder(value):
    """True when a value is absent, empty, or a recognised non-answer."""
    if value is None:
        return True
    if isinstance(value, str):
        text = value.strip()
        if text.lower() in PLACEHOLDERS:
            return True
        return bool(re.fullmatch(r"<[^>]*>", text) or re.fullmatch(r"\{[^}]*\}", text))
    return False


def is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def require_fields(container, fields, prefix, findings):
    """Append MM01 for each required field that is missing or still a placeholder."""
    for field, expectation in fields:
        value = container.get(field) if isinstance(container, dict) else None
        if is_placeholder(value):
            findings.append(
                Finding(
                    "MM01",
                    "required-field-missing",
                    "blocking",
                    f"{prefix}.{field} is missing or still a placeholder (found: {value!r}).",
                    f"Fill {prefix}.{field} with {expectation}.",
                )
            )


def validate_manifest(manifest, findings):
    """Schema completeness. Returns the statements list, which the cross-checks then consume."""
    require_fields(manifest, [("schema_version", f"the literal {SCHEMA_VERSION!r}")], "manifest", findings)
    if str(manifest.get("schema_version", "")).strip() != SCHEMA_VERSION:
        findings.append(
            Finding(
                "MM01",
                "schema-version-mismatch",
                "blocking",
                f"schema_version is {manifest.get('schema_version')!r}, expected {SCHEMA_VERSION!r}.",
                f"Start from templates/MIGRATION-SAFETY.json, which carries {SCHEMA_VERSION!r}.",
            )
        )

    migration = manifest.get("migration") or {}
    require_fields(
        migration,
        [
            ("engine", "postgres or mysql"),
            ("engine_version", "the server version whose lock behaviour you rely on"),
            ("runner", "the tool that applies this migration"),
            ("owner", "the person accountable for the change"),
            ("ticket", "the issue or change-record id"),
            ("target_release", "the release that ships this migration"),
        ],
        "migration",
        findings,
    )
    engine = str(migration.get("engine", "")).strip().lower()
    if not is_placeholder(engine) and engine not in KNOWN_ENGINES:
        findings.append(
            Finding(
                "MM02",
                "unknown-engine",
                "blocking",
                f"migration.engine {engine!r} is not one of {sorted(KNOWN_ENGINES)}. The gate will not "
                "guess an engine's lock rules.",
                "Name the engine exactly, or extend the gate before relying on it.",
            )
        )

    require_fields(
        manifest.get("target_table") or {},
        [
            ("name", "the table this migration changes"),
            ("method", "how production_row_count was obtained (catalog estimate, ANALYZE, count)"),
            ("clone_environment", "where the production-sized clone lives"),
        ],
        "target_table",
        findings,
    )
    require_fields(
        manifest.get("budget") or {},
        [("source", "who set the lock budget, or the document path that did")],
        "budget",
        findings,
    )

    compatibility = manifest.get("compatibility") or {}
    for cell in ("old_code_new_schema", "new_code_old_schema"):
        entry = compatibility.get(cell) or {}
        status = str(entry.get("status", "")).strip().lower()
        if status not in {"pass", "fail"}:
            findings.append(
                Finding(
                    "MM10",
                    "compatibility-cell-unresolved",
                    "blocking",
                    f"compatibility.{cell}.status is {status!r}. During a rolling deploy both cells "
                    "occur, and this pair is what decides the deploy order.",
                    "Set the cell to pass or fail, with the evidence that produced the verdict.",
                )
            )
        if is_placeholder(entry.get("evidence")):
            findings.append(
                Finding(
                    "MM01",
                    "required-field-missing",
                    "blocking",
                    f"compatibility.{cell}.evidence is empty.",
                    "Name the file, test or reasoning that settles this cell.",
                )
            )

    rollback_class = str((manifest.get("reversibility") or {}).get("class", "")).strip().lower()
    if rollback_class not in {"reversible-down", "forward-only-restore"}:
        findings.append(
            Finding(
                "MM01",
                "required-field-missing",
                "blocking",
                f"reversibility.class is {rollback_class!r}.",
                "Set it to 'reversible-down' or 'forward-only-restore'.",
            )
        )

    statements = manifest.get("statements")
    if not isinstance(statements, list) or not statements:
        findings.append(
            Finding(
                "MM01",
                "statements-missing",
                "blocking",
                "manifest.statements is missing or empty. A migration with no classified statement "
                "cannot be reviewed.",
                "Add one entry per statement the gate reports, with its class, release and measurement.",
            )
        )
        statements = []
    return statements


def validate_statement_entries(statements, findings):
    """Field completeness for each statement entry the author wrote."""
    for position, entry in enumerate(statements, start=1):
        prefix = f"statements[{position}]"
        require_fields(
            entry,
            [
                ("id", "a short local id such as S1"),
                ("sql", "the exact statement text"),
                ("release", "the release that ships this statement"),
                ("lock_level", "the lock this statement takes, from the engine documentation"),
                ("source", "the engine-documentation URL stating that lock behaviour"),
            ],
            prefix,
            findings,
        )
        derived = str(entry.get("class", "")).strip().lower()
        if derived not in DERIVED_CLASSES:
            findings.append(
                Finding(
                    "MM01",
                    "required-field-missing",
                    "blocking",
                    f"{prefix}.class is {derived!r}; expected one of {sorted(DERIVED_CLASSES)}.",
                    "Classify the statement, or let the gate derive the class from its SQL.",
                )
            )
        if not is_number(entry.get("measured_duration_ms")) or entry.get("measured_duration_ms") < 0:
            findings.append(
                Finding(
                    "MM01",
                    "measurement-missing",
                    "blocking",
                    f"{prefix}.measured_duration_ms is {entry.get('measured_duration_ms')!r}. A lock "
                    "impact asserted from the schema shape is not a measurement.",
                    "Time the statement on the clone and record the wall-clock milliseconds.",
                )
            )
        peak = entry.get("measured_peak_blocked_seconds")
        if not is_number(peak) or peak < 0:
            findings.append(
                Finding(
                    "MM01",
                    "measurement-missing",
                    "blocking",
                    f"{prefix}.measured_peak_blocked_seconds is {peak!r}.",
                    "Record the peak blocking window observed in pg_locks / pg_stat_activity.",
                )
            )
        if not isinstance(entry.get("lock_timeout_present"), bool):
            findings.append(
                Finding(
                    "MM01",
                    "required-field-missing",
                    "blocking",
                    f"{prefix}.lock_timeout_present must be true or false, not "
                    f"{entry.get('lock_timeout_present')!r}.",
                    "Say whether this migration sets lock_timeout before the DDL runs.",
                )
            )


# --------------------------------------------------------------------------------------------
# Cross-checks: the manifest must answer for the SQL the classifier found
# --------------------------------------------------------------------------------------------


def normalise_sql(text):
    return squash(text).lower().rstrip(";")


def find_entry_for(statement_sql, statements):
    """Match a parsed statement to its manifest entry by normalised text, then by close containment.

    Containment tolerates a reflowed quote but not a vague one: the shorter side must be at least
    80% of the longer, so a single generic entry cannot sit behind five different statements.
    """
    needle = normalise_sql(statement_sql)
    for entry in statements:
        if normalise_sql(str(entry.get("sql", ""))) == needle:
            return entry
    for entry in statements:
        candidate = normalise_sql(str(entry.get("sql", "")))
        if not candidate or candidate == needle:
            continue
        shorter, longer = sorted((len(candidate), len(needle)))
        if shorter == 0 or shorter < 0.8 * longer:
            continue
        if candidate in needle or needle in candidate:
            return entry
    return None


def check_statement_coverage(derived, statements, findings):
    """MM09 -- no class-bearing statement may escape the manifest."""
    for item in derived:
        if find_entry_for(item["sql"], statements) is not None:
            continue
        findings.append(
            Finding(
                "MM09",
                "statement-not-classified",
                "blocking",
                f"The gate derived class {item['class']!r} for this statement and the manifest never "
                "classifies it, so its lock impact and its release are unrecorded.",
                "Add a statements[] entry quoting this exact SQL, with its class, release, lock level, "
                "source and measurements.",
                location=f"{item['file']}:{item['line']}",
                subject=squash(item["sql"])[:160],
            )
        )


def check_lock_budget(statements, budget, findings):
    """MM04 -- a measured peak above the owner's recorded budget is a refused deploy."""
    limit = budget.get("max_lock_seconds")
    if not is_number(limit) or limit <= 0:
        findings.append(
            Finding(
                "MM01",
                "lock-budget-missing",
                "blocking",
                f"budget.max_lock_seconds is {limit!r}. The gate will not invent a threshold: the "
                "budget is the service owner's number, and without it every measurement is "
                "unfalsifiable.",
                "Record the maximum lock the service tolerates, plus the document that sets it in "
                "budget.source.",
            )
        )
        return
    for entry in statements:
        peak = entry.get("measured_peak_blocked_seconds")
        if is_number(peak) and peak > limit:
            findings.append(
                Finding(
                    "MM04",
                    "lock-budget-exceeded",
                    "blocking",
                    f"Statement {entry.get('id')!r} measured {peak}s of blocking against a budget of "
                    f"{limit}s. This was measured, so it is not hypothetical: the change does not fit "
                    "its window.",
                    "Reduce the lock (CONCURRENTLY, NOT VALID + VALIDATE, batched backfill), split the "
                    "change across releases, or have the budget's owner change it and record the new "
                    "source.",
                    subject=squash(str(entry.get("sql", "")))[:160],
                )
            )


def check_expand_contract(derived, manifest, findings):
    """MM05 -- a destructive statement needs six named releases."""
    if not any(item["class"] == "destructive" for item in derived):
        return
    block = manifest.get("expand_contract") or {}
    if block.get("applicable") is not True:
        findings.append(
            Finding(
                "MM05",
                "expand-contract-missing",
                "blocking",
                "A destructive statement is present but expand_contract.applicable is not true. A drop "
                "or rename in the same release as the code change removes the rollback path and the "
                "data at once.",
                "Set expand_contract.applicable true and fill all six release fields.",
            )
        )
        return
    six = (
        "add_release",
        "dual_write_release",
        "backfill_release",
        "read_switch_release",
        "stop_old_write_release",
        "drop_release",
    )
    require_fields(
        block,
        [(field, "a release id") for field in six]
        + [("read_switch_flag", "the flag or config that reverses the read switch")],
        "expand_contract",
        findings,
    )
    distinct = {str(block.get(field)).strip() for field in six if not is_placeholder(block.get(field))}
    if len(distinct) < 2:
        findings.append(
            Finding(
                "MM05",
                "expand-contract-collapsed",
                "blocking",
                f"The six expand/contract steps are recorded against {len(distinct)} distinct "
                f"release(s) {sorted(distinct)}, so the drop ships with the add.",
                "At minimum the add/backfill/switch group and the drop must be different releases.",
            )
        )


def check_backfill(derived, manifest, findings):
    """MM06 -- a data write needs a batch boundary, an idempotency result and restart proof."""
    if not any(item["class"] == "data" for item in derived):
        return
    block = manifest.get("backfill") or {}
    if block.get("present") is not True:
        findings.append(
            Finding(
                "MM06",
                "backfill-unproven",
                "blocking",
                "The gate found a data write but backfill.present is not true, so nothing records the "
                "batch boundary that keeps it off the whole table at once.",
                "Set backfill.present true and fill the block.",
            )
        )
        return
    require_fields(
        block,
        [
            ("batch_key", "the column or cursor the batches advance on"),
            ("throttle_basis", "what the sleep or throttle is tied to (replica lag, rows/second)"),
        ],
        "backfill",
        findings,
    )
    for field, minimum in (("batch_size", 1), ("sleep_ms", 0)):
        value = block.get(field)
        if not is_number(value) or value < minimum:
            findings.append(
                Finding(
                    "MM01",
                    "required-field-missing",
                    "blocking",
                    f"backfill.{field} is {value!r}. A batching parameter that is not a number cannot "
                    "be reviewed or tuned.",
                    f"Record the committed {field} as a number (>= {minimum}).",
                )
            )
    changed = block.get("second_run_changed_rows")
    if not is_number(changed):
        findings.append(
            Finding(
                "MM01",
                "required-field-missing",
                "blocking",
                f"backfill.second_run_changed_rows is {changed!r}.",
                "Run the backfill twice on the clone and record the row count the second run changed.",
            )
        )
    elif changed != 0:
        findings.append(
            Finding(
                "MM06",
                "backfill-not-idempotent",
                "blocking",
                f"The second backfill run changed {changed} row(s). A retry will re-apply the "
                "transformation to rows the first pass already converted.",
                "Make the batch predicate exclude already-converted rows, re-run twice, record 0.",
            )
        )
    restart = block.get("restart_continuity") or {}
    if str(restart.get("status", "")).strip().lower() != "pass":
        findings.append(
            Finding(
                "MM06",
                "backfill-not-resumable",
                "blocking",
                f"backfill.restart_continuity.status is {restart.get('status')!r}.",
                "Kill the job mid-run, restart it, and record pass plus the transcript path.",
            )
        )
    elif is_placeholder(restart.get("evidence")):
        findings.append(
            Finding(
                "MM01",
                "required-field-missing",
                "blocking",
                "backfill.restart_continuity.evidence is empty.",
                "Record the transcript path or the log line that shows the restart resumed.",
            )
        )


def check_reversibility(derived, manifest, findings):
    """MM07 / MM08 / MM11 -- forward-only path, named owner decision, retrievable old values."""
    reversibility = manifest.get("reversibility") or {}
    rollback_class = str(reversibility.get("class", "")).strip().lower()
    destructive = any(item["class"] == "destructive" for item in derived)

    if rollback_class == "forward-only-restore":
        drill = manifest.get("restore_drill") or {}
        require_fields(
            drill,
            [
                ("command", "the exact restore command executed"),
                ("ran_at", "the ISO timestamp of the drill"),
                ("verification_query", "the query run against the restored copy"),
                ("observed", "what that query returned"),
            ],
            "restore_drill",
            findings,
        )
        duration = drill.get("duration_seconds")
        if not is_number(duration) or duration < 1:
            findings.append(
                Finding(
                    "MM07",
                    "restore-drill-incomplete",
                    "blocking",
                    f"restore_drill.duration_seconds is {duration!r}. A forward-only change is only as "
                    "recoverable as a drill that was actually timed.",
                    "Restore into a scratch database, time it, and record the seconds.",
                )
            )
        if destructive and is_placeholder(reversibility.get("forward_only_reason")):
            findings.append(
                Finding(
                    "MM01",
                    "required-field-missing",
                    "blocking",
                    "reversibility.forward_only_reason is empty for a forward-only change that contains "
                    "a destructive statement.",
                    "State in one sentence why no down-migration can exist.",
                )
            )

    if rollback_class == "reversible-down" and destructive and is_placeholder(reversibility.get("down_result")):
        findings.append(
            Finding(
                "MM01",
                "required-field-missing",
                "blocking",
                "reversibility.down_result is empty while the manifest claims reversible-down and a "
                "destructive statement is present.",
                "Run the down-migration on the clone and record the command and its result.",
            )
        )

    if not destructive:
        return

    retrievable = reversibility.get("old_values_retrievable") or {}
    if str(retrievable.get("status", "")).strip().lower() != "pass":
        findings.append(
            Finding(
                "MM11",
                "old-values-not-retrievable",
                "blocking",
                f"reversibility.old_values_retrievable.status is {retrievable.get('status')!r} for a "
                "destructive statement. Once the drop runs the values are gone unless they exist "
                "somewhere retrievable.",
                "Record where the old values live (shadow column, archive table, verified backup), set "
                "status pass, and cite it in evidence.",
            )
        )
    require_fields(
        reversibility.get("owner_decision") or {},
        [
            ("decided_by", "the person who accepted the irreversible step"),
            ("decided_at", "the ISO date of that decision"),
            ("text", "the decision, in one sentence"),
        ],
        "reversibility.owner_decision",
        findings,
    )


def check_compatibility(manifest, findings):
    """MM10 -- a failing compatibility cell needs a named mitigation."""
    compatibility = manifest.get("compatibility") or {}
    failing = [
        cell
        for cell in ("old_code_new_schema", "new_code_old_schema")
        if str((compatibility.get(cell) or {}).get("status", "")).strip().lower() == "fail"
    ]
    if failing and is_placeholder(compatibility.get("mitigation")):
        findings.append(
            Finding(
                "MM10",
                "compatibility-fail-unmitigated",
                "blocking",
                f"Compatibility cell(s) {failing} fail and compatibility.mitigation is empty. A rolling "
                "deploy will meet a combination nobody has said how to avoid.",
                "Write how the window is avoided (drain old pods, deploy order, read-only window) and "
                "who runs it.",
            )
        )


def check_measurement_shape(manifest, findings):
    """MM03 -- a measurement taken on a smaller table than production does not transfer."""
    table = manifest.get("target_table") or {}
    production = table.get("production_row_count")
    clone = table.get("clone_row_count")
    if not is_number(production) or production <= 0:
        findings.append(
            Finding(
                "MM03",
                "production-size-unrecorded",
                "blocking",
                f"target_table.production_row_count is {production!r}. Without the real row count no "
                "measurement can be shown to transfer.",
                "Record the production row count and the method that produced it.",
            )
        )
        return
    if not is_number(clone) or clone <= 0:
        findings.append(
            Finding(
                "MM03",
                "clone-size-unrecorded",
                "blocking",
                f"target_table.clone_row_count is {clone!r}. A lock duration measured on an unstated "
                "table proves nothing about this one.",
                "Measure on a production-sized clone and record the row count you measured against.",
            )
        )
        return
    if clone < production:
        findings.append(
            Finding(
                "MM03",
                "clone-smaller-than-production",
                "blocking",
                f"The clone held {clone:,} rows against {production:,} in production "
                f"({clone / production:.4%} of the data). Every duration and blocking window in this "
                "manifest was measured on a table that is not production-sized, so none of them "
                "transfer.",
                "Re-measure on a clone at least as large as production, or state which statements are "
                "proportional to row count and measure those ones properly.",
            )
        )


def check_lock_timeout(derived, statements, engine, findings):
    """MM14 -- DDL that takes a real lock with no lock_timeout anywhere is a lock-queue pileup."""
    risky = [item for item in derived if item["class"] in {"rewrite", "destructive"}]
    if not risky:
        return
    if any(entry.get("lock_timeout_present") is True for entry in statements):
        return
    if engine in POSTGRES:
        remedy = (
            "Set lock_timeout in the migration session (PostgreSQL: SET lock_timeout = '3s') so the "
            "statement fails fast instead of queueing the service, and record lock_timeout_present true."
        )
    else:
        remedy = (
            "Bound the wait in this engine's own terms (MySQL: SET SESSION lock_wait_timeout, or an "
            "online-schema-change tool with its own timeout) and record lock_timeout_present true."
        )
    findings.append(
        Finding(
            "MM14",
            "no-lock-timeout",
            "blocking",
            f"{len(risky)} statement(s) take a blocking lock and no statement sets a lock timeout. The "
            "DDL then waits behind any long-running transaction, and every query after it queues "
            "behind the DDL -- the outage is caused by the lock request, not by the migration.",
            remedy,
        )
    )


def check_runner(derived, manifest, findings):
    """MM13 -- a runner that wraps DDL in a transaction defeats CONCURRENTLY and lengthens locks."""
    migration = manifest.get("migration") or {}
    if migration.get("runner_wraps_ddl_in_transaction") is not True:
        return
    has_ddl = any(item["class"] in {"additive", "rewrite", "destructive"} for item in derived)
    if not has_ddl:
        return
    findings.append(
        Finding(
            "MM13",
            "runner-wraps-ddl",
            "blocking",
            "migration.runner_wraps_ddl_in_transaction is true and this migration contains DDL. Any "
            "CONCURRENTLY statement fails inside the wrapper, and every long DDL holds the wrapper's "
            "locks for its whole duration.",
            "Set the runner to non-transactional for this migration, or accept that CONCURRENTLY is "
            "unavailable and measure the lock instead.",
        )
    )


# --------------------------------------------------------------------------------------------
# Driver
# --------------------------------------------------------------------------------------------


def collect_sql_files(paths):
    """Expand each --sql argument: a file passes through, a directory yields its *.sql files."""
    files = []
    for raw in paths:
        candidate = Path(raw)
        if candidate.is_dir():
            files.extend(sorted(candidate.rglob("*.sql")))
        elif candidate.is_file():
            files.append(candidate)
        else:
            raise FileNotFoundError(f"--sql path does not exist: {raw}")
    return files


def analyse_sql(files, engine):
    """Parse, classify and collect: derived statements, blocking findings, warnings, skipped rules."""
    derived = []
    findings = []
    warnings = []
    skipped = set()
    for path in files:
        original = path.read_text(encoding="utf-8", errors="replace")
        masked = mask_sql(original)
        transaction_depth = 0
        saw_data_write = False
        saw_analyze = RE_ANALYZE.search(mask_sql(original)) is not None
        for line, raw, masked_chunk in split_statements(masked, original):
            body = squash(masked_chunk).lower()
            if RE_TX_BEGIN.search(body):
                transaction_depth += 1
                continue
            if RE_TX_END.search(body):
                transaction_depth = max(0, transaction_depth - 1)
                continue

            hits, advisory = classify_statement(masked_chunk, transaction_depth > 0)
            if not hits and not advisory:
                continue
            for rule, title, why, remedy in advisory:
                warnings.append(Finding(rule, title, "warning", why, remedy, f"{path}:{line}"))
            statement_class = derive_class(hits)
            if statement_class is None:
                continue
            statement_text, removed = strip_leading_comments(raw)
            statement_line = line + raw[:removed].count("\n")
            if statement_class == "data":
                saw_data_write = True
            derived.append(
                {
                    "file": str(path),
                    "line": statement_line,
                    "sql": squash(statement_text),
                    "class": statement_class,
                    "rules": [hit[0] for hit in hits],
                }
            )
            for rule, title, _derived, why, remedy in hits:
                if rule.startswith("MS00"):
                    continue  # additive determinations carry no finding
                allowed = ENGINE_SCOPED_RULES.get(rule)
                if allowed and engine not in allowed:
                    skipped.add((rule, title, f"engine is {engine!r}"))
                    continue
                findings.append(
                    Finding(
                        rule,
                        title,
                        "blocking",
                        why,
                        remedy,
                        f"{path}:{statement_line}",
                        squash(statement_text)[:160],
                    )
                )
        if saw_data_write and engine in POSTGRES and not saw_analyze:
            warnings.append(
                Finding(
                    "MW02",
                    "bulk-write-without-analyze",
                    "warning",
                    "A data write ran in this file and there is no ANALYZE after it, so the planner "
                    "keeps statistics from before the change.",
                    "Add ANALYZE <table> after the batch window, or rely on autovacuum and say so.",
                    str(path),
                )
            )
    return derived, findings, warnings, skipped


def run(argv):
    parser = argparse.ArgumentParser(
        prog="migration_gate.py",
        description="Refuse an unsafe schema or data migration. Exit 0 = pass, 1 = refused, 2 = could not run.",
    )
    parser.add_argument("--manifest", required=True, help="path to the filled MIGRATION-SAFETY.json")
    parser.add_argument("--sql", required=True, action="append", help="migration file or directory; repeatable")
    parser.add_argument("--json", action="store_true", help="emit machine-readable findings")
    args = parser.parse_args(argv)

    try:
        files = collect_sql_files(args.sql)
    except FileNotFoundError as error:
        print(f"gate error: {error}", file=sys.stderr)
        return 2
    if not files:
        print("gate error: no .sql file found under the given --sql paths", file=sys.stderr)
        return 2

    try:
        manifest = json.loads(Path(args.manifest).read_text(encoding="utf-8-sig"))
    except FileNotFoundError:
        print(f"gate error: manifest not found: {args.manifest}", file=sys.stderr)
        return 2
    except json.JSONDecodeError as error:
        print(f"gate error: manifest is not valid JSON: {error}", file=sys.stderr)
        return 2
    if not isinstance(manifest, dict):
        print("gate error: manifest must be a JSON object", file=sys.stderr)
        return 2

    findings = []
    statements = validate_manifest(manifest, findings)
    validate_statement_entries(statements, findings)

    engine = str((manifest.get("migration") or {}).get("engine", "")).strip().lower()
    derived, sql_findings, warnings, skipped = analyse_sql(files, engine)
    findings.extend(sql_findings)
    findings.extend(warnings)

    if not derived:
        findings.append(
            Finding(
                "MM12",
                "no-statement-parsed",
                "blocking",
                "The gate parsed no class-bearing statement from the given SQL. A review of zero "
                "statements passes every later check, which is how a migration release gets signed "
                "off as empty.",
                "Point --sql at the files that actually change the schema and check the path spec.",
            )
        )
    else:
        check_statement_coverage(derived, statements, findings)
        check_measurement_shape(manifest, findings)
        check_lock_budget(statements, manifest.get("budget") or {}, findings)
        check_lock_timeout(derived, statements, engine, findings)
        check_expand_contract(derived, manifest, findings)
        check_backfill(derived, manifest, findings)
        check_reversibility(derived, manifest, findings)
        check_compatibility(manifest, findings)
        check_runner(derived, manifest, findings)

    blocking = [finding for finding in findings if finding.severity == "blocking"]
    verdict = "REFUSED" if blocking else "PASS"

    if args.json:
        print(
            json.dumps(
                {
                    "gate_version": GATE_VERSION,
                    "verdict": verdict,
                    "files": [str(path) for path in files],
                    "statements_parsed": len(derived),
                    "statements": derived,
                    "blocking": len(blocking),
                    "warning": len(findings) - len(blocking),
                    "findings": [
                        {
                            "rule": finding.rule,
                            "title": finding.title,
                            "severity": finding.severity,
                            "location": finding.location,
                            "subject": finding.subject,
                            "why": finding.why,
                            "remedy": finding.remedy,
                        }
                        for finding in findings
                    ],
                    "rules_not_evaluated": [
                        {"rule": rule, "title": title, "reason": reason}
                        for rule, title, reason in sorted(skipped)
                    ],
                },
                indent=2,
            )
        )
    else:
        print(f"senior-data-migration-safety gate {GATE_VERSION}")
        print(f"manifest: {args.manifest}")
        print(f"sql: {len(files)} file(s), {len(derived)} class-bearing statement(s) parsed")
        for item in derived:
            print(f"  [{item['class']}] {item['file']}:{item['line']}  {squash(item['sql'])[:110]}")
        print("")
        for finding in findings:
            where = f"  {finding.location}" if finding.location else ""
            print(f"[{finding.rule}] {finding.title}  {finding.severity.upper()}{where}")
            if finding.subject:
                print(f"  statement: {finding.subject}")
            print(f"  why:      {finding.why}")
            if finding.remedy:
                print(f"  remedy:   {finding.remedy}")
            print("")
        if skipped:
            print("rules not evaluated:")
            for rule, title, reason in sorted(skipped):
                print(f"  {rule} {title}: {reason}")
            print("")
        print(f"VERDICT: {verdict} ({len(blocking)} blocking, {len(findings) - len(blocking)} warning)")
        if blocking:
            print("A REFUSED migration does not ship. Fix the findings, or record the owner's")
            print("acceptance in the manifest -- never delete the rule, the SQL, or this gate.")

    return 1 if blocking else 0


def main():
    sys.exit(run(sys.argv[1:]))


# Compiled once. Every pattern is case-insensitive because the classifier matches a lower-cased
# statement body; the SQL is masked first, so a keyword inside a comment or string never matches.
FLAGS = re.IGNORECASE
RE_ALTER_TABLE = re.compile(r"\bALTER\s+TABLE\b", FLAGS)
RE_CREATE_TABLE = re.compile(r"^\s*CREATE\s+TABLE\b", FLAGS)
RE_CREATE_INDEX = re.compile(r"^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\b", FLAGS)
RE_DROP_INDEX = re.compile(r"^\s*DROP\s+INDEX\b", FLAGS)
RE_DROP_TABLE = re.compile(r"^\s*DROP\s+(?:TABLE|VIEW|MATERIALIZED\s+VIEW|SEQUENCE)\b", FLAGS)
RE_TRUNCATE = re.compile(r"^\s*TRUNCATE\b", FLAGS)
RE_DROP_COLUMN = re.compile(
    rf"\bDROP\s+COLUMN\b|\bDROP\s+(?!(?:{ALTER_ACTIONS_THAT_ARE_NOT_A_COLUMN_DROP})\b)"
    r"[a-z_][a-z_0-9]*\s*(?:,|$)",
    FLAGS,
)
RE_ADD_COLUMN = re.compile(
    r"\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"
    r"(?!(?:CONSTRAINT|PRIMARY|UNIQUE|FOREIGN|CHECK|INDEX|KEY|EXCLUDE|PARTITION)\b)[a-z_\"\[\]]+",
    FLAGS,
)
RE_TYPE_CHANGE = re.compile(
    r"\bALTER\s+(?:COLUMN\s+)?[a-z_\"\[\]]+\s+(?:SET\s+DATA\s+)?TYPE\b"
    r"|\bALTER\s+COLUMN\s+[a-z_\"\[\]]+\s+TYPE\b"
    r"|\bMODIFY\s+(?:COLUMN\s+)?[a-z_\"\[\]]+\b"
    r"|\bCHANGE\s+(?:COLUMN\s+)?[a-z_\"\[\]]+\b",
    FLAGS,
)
RE_SET_NOT_NULL = re.compile(r"\bSET\s+NOT\s+NULL\b", FLAGS)
RE_NOT_NULL = re.compile(r"\bNOT\s+NULL\b", FLAGS)
RE_RENAME = re.compile(r"\bRENAME\s+(?:COLUMN\b|TO\b|CONSTRAINT\b)", FLAGS)
RE_CONSTRAINT = re.compile(r"\bADD\s+(?:CONSTRAINT\s+[a-z_\"\[\]]+\s+)?(?:FOREIGN\s+KEY|CHECK)\b", FLAGS)
RE_NOT_VALID = re.compile(r"\bNOT\s+VALID\b", FLAGS)
RE_CONCURRENTLY = re.compile(r"\bCONCURRENTLY\b", FLAGS)
RE_DEFAULT = re.compile(r"\bDEFAULT\b", FLAGS)
RE_GENERATED = re.compile(r"\bGENERATED\b", FLAGS)
RE_VOLATILE_DEFAULT = re.compile(
    r"\bDEFAULT\s+(?:random|gen_random_uuid|uuid_generate_v[0-9]|clock_timestamp|nextval|uuid|setseed"
    r"|txid_current)\s*\(",
    FLAGS,
)
RE_DATA_HEAD = re.compile(r"^\s*(?:UPDATE|DELETE)\b", FLAGS)
RE_INSERT_SELECT = re.compile(r"\bINSERT\s+INTO\b[\s\S]*\bSELECT\b", FLAGS)
RE_WHERE = re.compile(r"\bWHERE\b", FLAGS)
RE_ANALYZE = re.compile(r"\bANALYZE\b", FLAGS)
RE_TX_BEGIN = re.compile(r"^\s*(?:BEGIN|START\s+TRANSACTION)\b", FLAGS)
RE_TX_END = re.compile(r"^\s*(?:COMMIT|ROLLBACK)\b", FLAGS)


if __name__ == "__main__":
    main()
