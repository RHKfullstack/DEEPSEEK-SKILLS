> STATUS: UNFILLED — replace with `STATUS: FILLED-<YYYY-MM-DD>` and fill every `<angle-bracket>` field.
> Written by the auditor, not by the author. One file per workstream. The audit bar is `senior-work-audit`;
> this file is the record that the bar was met, and it is what the completion report cites.

# AUDIT RECORD — W<n>

| Field | Value |
|---|---|
| Artifact audited | `W<n>` — `<one line>` |
| Final state reference | `<paths + commit sha, or "working tree at <YYYY-MM-DD HH:MM>" + the diff command below>` |
| Author (did the work) | `<agent name>` |
| Auditor (did not do the work) | `<agent name>` |
| Independence basis — how the auditor is not the author | `<e.g. spawned by <lead> at <time> from the shared task board; never opened these paths before this audit; auditor's own remaining levels: <n>>` |
| Audit performed at | `<YYYY-MM-DD HH:MM>` |
| Contract audited against | `DELEGATION-CONTRACT-W<n>.md` |

If the Independence basis cell cannot be filled with a fact, **stop**: without it this file is a self-audit
with extra steps, and the workstream stays `audit-owed`.

## 1. What was read

```
<the diff command, verbatim, and its real output>
```

Required minimum: a blast-radius view first, then the hunks. Quote the actual output; a prose summary of what
was looked at is not a line in this file.

## 2. The gate, run by the auditor

| Command | Exit code | Output (tail, verbatim) |
|---|---|---|
| `<the contract's verify command>` | `<n>` | `<last ~10 lines>` |
| `<the project's broader gate, if one exists>` | `<n>` | `<last ~10 lines>` |

An exit code the auditor did not observe is written as `<not run — why>`, never guessed and never copied from
the author's report. A gate the author wrote and the author ran is verification, not audit; if that is all
that exists, say so here.

## 3. Brief conformance — one line per acceptance item from the contract

| Contract acceptance item | Observed | Evidence |
|---|---|---|
| `<item 1>` | `<met / not met / partly>` | `<path:line, or the command and output>` |
| `<failure case>` | `<handled / not handled>` | `<where>` |
| `<do-not-touch list>` | `<clean / violated: <path>>` | `<scope-delta output>` |

## 4. Quiet damage — check every row, write what you saw

| Check | Result |
|---|---|
| A file deleted that the report did not mention | `<none / path>` |
| A path written outside the contract's scope | `<none / path>` |
| A test weakened, skipped or deleted to make the gate pass | `<none / path:line>` |
| A line-ending, BOM or non-ASCII change the author did not intend | `<none / file + byte evidence>` |
| A count, version or date in a document now stale | `<none / file:line>` |
| A dependency, lockfile or generated artifact changed | `<none / path>` |
| A new file that no contract mentions and no test reads | `<none / path>` |

An audit that found nothing still fills this table. The rows are the evidence that the audit happened; a
record with an empty section 4 reads as "not checked" and is treated as such.

## 5. Findings

| # | Severity | Where (file:line / path) | What was observed | Impact if real | Status |
|---|---|---|---|---|---|
| A1 | `<Critical/High/Medium/Low>` | `<file:line>` | `<the observation, not the inference>` | `<what breaks>` | `<confirmed / suspected — check: <the specific check>>` |

A suspicion the auditor did not confirm is written as `suspected` with the check that would settle it, never
as a finding. Zero findings is a valid result; an empty evidence column is not.

## 6. Disagreement with the author

`<Quote the author's claim, then what the auditor observed. If the auditor disagrees with a finding the author
reported, that goes here too — a disagreement is information the owner needs and is never dropped.>`
`none`

## 7. Not checked

`<what was out of scope and why — the reason, never a blank>`

## 8. Verdict

`<PASS / PASS WITH FOLLOW-UPS / FAIL>` — `<one sentence, the reason>`

- Blocking findings: `<A1, A3 | none>`
- Follow-ups (not blocking): `<A2 | none>`
- Workstream status for the report: `<audited — <verdict> | audit-owed>`
