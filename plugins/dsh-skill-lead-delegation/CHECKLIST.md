# COMPLETENESS CHECKLIST — fill it before you report "done"

Copy this file into the run sink beside the artifacts, fill the two variables, and run every check. A line is
`PASS` only when the command ran and the result is recorded; `NOT CHECKED` is a legitimate entry, `ok` with no
command is not.

```powershell
# fill these two once, then delete this comment
$sink = '<absolute path to the run sink, per organizer>'
$root = '<absolute path to the project root>'
```

**Refusal tokens — any of these anywhere in a filled artifact fails that artifact.** The list and the command
below are the same set, deliberately: a token named here but not checked is a rule nothing enforces.

```powershell
Get-ChildItem $sink -File |
  Where-Object { $_.Name -match '^(DELEGATION-CONTRACT-W\d+|AUDIT-W\d+|WRITE-SCOPE-MAP)\.md$' } |
  Select-String -Pattern 'STATUS: UNFILLED|<[A-Za-z][^>]*>|\bTODO\b|\bTBD\b|\bunknown\b|\bn/a\b|all tests pass|looks good|no issues found|reviewed the changes'
```

Expected: no output. Every hit fails the artifact it is in — except a hit that is inside a quoted code hunk or a
recorded finding, which is annotated inline with why it is there. A false positive is explained, never deleted by
weakening the pattern. The checklist file itself is excluded by the filename filter on purpose: it holds the
vocabulary above, so grepping it would always fail.

## The lines

| # | Claim being made | Settled by | Result | Verdict |
|---|---|---|---|---|
| 1 | The run has a scope map, and it was written before the work started | `$sink\WRITE-SCOPE-MAP.md` exists; header date is before the first amended file's `LastWriteTime` | `<…>` | `<PASS/FAIL/NOT CHECKED>` |
| 2 | No path has two writers | the duplicate-path command in the map (section "Checks 1") | `exit <n>, output <none/…>` | `<…>` |
| 3 | Nothing was written outside its scope | the scope-delta command in the map (section "Checks 2"), pointed at `$root` | `<n> outside: <list/none>` | `<…>` |
| 4 | Every workstream has a contract | `Get-ChildItem $sink -Filter 'DELEGATION-CONTRACT-W*.md'` → one per `W` row in the map | `<n> contracts / <n> rows` | `<…>` |
| 5 | Every contract field is filled | the refusal-token grep above, run per contract file | `<no output / hits>` | `<…>` |
| 6 | Every contract has a runnable verify command | the command appears verbatim in the contract **and** in the audit record's section 2 | `<n>/<n>` | `<…>` |
| 7 | Every workstream has an audit record | `Get-ChildItem $sink -Filter 'AUDIT-W*.md'` → one per `W` row | `<n> records / <n> rows` | `<…>` |
| 8 | No audit was written by the author | the record's `Auditor` cell ≠ its `Author` cell, and `Independence basis` is a fact | `<n> independent / <n>` | `<…>` |
| 9 | The auditor observed the exit codes | section 2 of each record carries a number or an explicit `not run — why` | `<n> observed / <n>` | `<…>` |
| 10 | Every workstream's verdict is stated | section 8 of each record: `PASS` / `PASS WITH FOLLOW-UPS` / `FAIL` | `<list>` | `<…>` |
| 11 | Findings are reported, including the ones the Lead disagrees with | section 5 + section 6 of each record; count them and compare with what the report says | `<n> findings, <n> in report` | `<…>` |
| 12 | Attribution is in the report | for each workstream: author name, auditor name, verdict — all three present in the report | `<n>/<n>` | `<…>` |
| 13 | A workstream with no independent audit is marked, not checked off | search the report for `audit-owed`; every one has an owner named | `<n> owed` | `<…>` |
| 14 | The completion evidence block is `project-quality-chain`'s, not a second one | the report's block has that skill's shape, plus the author/auditor line | `<present/missing>` | `<…>` |
| 15 | The Lead's own integration commit was audited by someone else | an `AUDIT-W<n>.md` exists for the integration change too, with the Lead as `Author` and someone else as `Auditor` | `<yes/no — audit-owed>` | `<…>` |

## Stop conditions — the checklist stops the work, it does not soften it

- **Line 2 or 3 fails** → stop integrating. A shared path or an out-of-scope write is a plan defect; resolve it
  by re-scoping, and say so in the report. Do not adopt the stray file.
- **Line 7 missing a record and no auditor can be commissioned** → the workstream stays `audit-owed` with an
  owner named. It is reported as not audited. It is never reported as done, and no `--no-verify` equivalent
  exists here.
- **Line 8 fails** (author = auditor) → delete the claim, not the requirement. Self-audit is not an audit; the
  record is rewritten by someone who did not write the code.
- **Line 9 shows an exit code nobody observed** → that number is removed and replaced with `not run — why`.
  A guessed exit code is worse than a missing one.
- **A finding is blocking** (record section 8) → the workstream is `FAIL` and the report says so. The Lead does
  not overrule a verdict into a PASS; it may disagree *in writing* (line 11), and the disagreement ships.
