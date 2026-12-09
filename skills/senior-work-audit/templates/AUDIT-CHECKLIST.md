<!--
  AUDIT-CHECKLIST.md — the Class-C form for senior-work-audit.
  This is the discipline the checker cannot verify. Fill every cell; a cell left
  empty is an unanswered question, and an unanswered question is `UNVERIFIED`.
  Copy to .work/<YYYY-MM-DD>-<slug>/out/AUDIT-CHECKLIST.md and keep it beside the report.
-->

# Audit checklist — <target>

## 0. Unit under audit

| Question | Answer |
|---|---|
| Mode — `diff` or `tree` | |
| Base SHA (diff mode only) | |
| Head SHA / tree identity | |
| Dirty or untracked state that changes the result | |
| Claim, as a falsifiable sentence | |
| What would prove the claim false | |

## 1. P1 — Scope ledger filled?

| Check | Answer |
|---|---|
| Every subsystem or package the change touches has a ledger row | |
| Every `Audited: no` names an owner, not "later" | |
| Fraction of the ledger that is `Audited: yes` | |
| If under half, the audit is a sample — say so in the report | |

## 2. P2 — Specialist handoffs

Every concern the scope touched is listed, with the owning skill and what it returned. A row with no verdict is a handoff that did not happen.

| Concern | Owner skill | Invoked? | What it returned |
|---|---|---|---|
| diff correctness / error paths | `senior-code-review` | | |
| attack surface, secrets, exposure | `senior-system-hardening` | | |
| tests prove the change | `senior-test-adequacy` | | |
| dependencies, lockfile, provenance | `senior-supply-chain-audit` | | |
| trust boundary, auth, tenancy | `senior-threat-model` | | |
| migration safety and rollback | `senior-data-migration-safety` | | |
| schema, keys, indexes | `senior-database-design` | | |
| performance claim with a number | `senior-performance-audit` | | |
| SLO, alerting, degraded mode | `senior-reliability-review` | | |
| design and boundaries | `senior-architecture-review` | | |
| app-level auth/authz/input | `senior-app-security` | | |
| may this ship | `senior-release-gate` | | |

## 3. P3 — Gates re-executed

One row per gate the work claims green. `Re-run: no` forces `UNVERIFIED`.

| Gate | Command the author's harness runs | I ran it | Exit I observed | Matches their claim? |
|---|---|---|---|---|
| | | | | |

## 4. P4 — Interface varied

One row per gate above. The variant column is the reason this audit exists: the author only ever ran their own happy path.

| Gate | Variant form I used | Variant exit | Result |
|---|---|---|---|
| | | | `proven` / `unproven` / `false-pass` |

If any row is `false-pass`: the pair of commands and both exit codes are in the report's command log, and the finding is `Critical` / `confirmed`.

## 5. P5 — Grading

| Check | Answer |
|---|---|
| Every finding has a locator with a line number | |
| Every observation quotes the artefact in backticks | |
| `confirmed` findings cite a `C-<n>` row that exists | |
| `suspected` findings say what would settle them | |
| `not-checked` findings name an owner | |
| Severity taken from the matrix, not chosen | |
| Register sorted severity → reach → blast → id | |

## 6. P6 — Verdict

| Question | Answer |
|---|---|
| Verdict | `VERIFIED` / `VERIFIED WITH CAVEATS` / `UNVERIFIED` / `REGRESSION FOUND` |
| The two or three findings that decided it | |
| What is proven, in one list | |
| What is merely claimed, in one list | |
| What was not checked, and by whom | |

## 7. Stop conditions

Answer every row. A `yes` on 1–4 forces `UNVERIFIED`; a `yes` on 5–6 stops the audit before findings.

| # | Condition | Hit? | Evidence recorded |
|---|---|---|---|
| 1 | Target does not exist or cannot be resolved | | |
| 2 | Tree does not build and cannot be fixed without changing the artefact | | |
| 3 | A gate cannot be executed at all | | |
| 4 | Scope cannot be fixed | | |
| 5 | More than half the ledger would be `Audited: no` | | |
| 6 | The command log would be empty | | |

## 8. Artefacts

| # | Artefact | Path | Check |
|---|---|---|---|
| 1 | `AUDIT-REPORT.md` | | `check-audit-report.ps1` exit code: |
| 2 | `AUDIT-CHECKLIST.md` | | every cell above filled: |
| 3 | command log | inside the report | every row has a numeric exit: |
