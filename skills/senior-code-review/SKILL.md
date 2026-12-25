---
name: senior-code-review
description: "Use when reviewing or approving a pull request, patch or local diff, or writing review comments before a change lands. Ships a review-record gate - every finding carries file:line, severity and a falsifier, and an approving verdict over a blocking finding is refused."
---

# Senior Code Review

Judge a change before it lands, and leave a record that can be re-checked by someone who was not in the
conversation. The deliverable is not an opinion: it is a **review record** with closed vocabularies, a
locator per finding that resolves to a real line, and a falsifier per finding that names what would
overturn it - plus a gate that exits non-zero when any of that is missing.

Two artefacts, both required:

- `templates/REVIEW-RECORD.md`, filled.
- `scripts/review-gate.mjs`, exited 0 on that record and the diff.

> **Stack:** for a Laravel/PHP or React/Vite target also load `stack-php-mysql` for the executable test and
> lint commands. Do not record a check as `unverified` before that file has been consulted.

## When this applies

- A diff, PR, MR or local patch is presented for review before merge.
- You are reading unfamiliar code to judge whether it is sound, not merely to understand it.
- A junior or agent-authored change needs a gate before it reaches a shared branch.
- You must decide whether an existing module is safe to build on.

## When it does not - and who owns that ground

| The question is | Load instead |
|---|---|
| "What is wrong with this branch, package or repository?" - a sweep, not a gate | `senior-work-audit` |
| "Do the tests prove the change?" - coverage quality, assertion strength, flakiness | `senior-test-adequacy` |
| "Is this exploitable in a running system?" - auth design, object-level authz, PII, uploads | `senior-app-security` |
| "Where are the trust boundaries, what can an attacker do?" | `senior-threat-model` |
| "Is this migration safe to run, and can it be rolled back in production?" | `senior-data-migration-safety` |
| "Is this schema good?" - keys, types, indexes | `senior-database-design` |
| "Is this dependency or lockfile move safe?" | `senior-supply-chain-audit` |
| "Is this code well written?" - naming, structure, comments | `senior-code-craft` |
| Documentation, comments or formatting only | read it; do not run this procedure |

This skill keeps the **diff-local** slice of each of those. It does not decide their questions, and where a
finding opens one of them the record carries the hand-off (C35), not a verdict.

## The review comment

Every comment carries four fields. A comment without them is not a review comment, it is a message.

| Field | Form | Refused when |
|---|---|---|
| `locator` | `path/to/file:line` or `path:start-end` | the path does not exist, or the line is past the end (R8) |
| `category` | one of `correctness failure concurrency security data tests compatibility design performance docs` | anything else (R7) |
| `severity` | `must fix` / `should fix` / `consider` / `nit` / `question` | anything else (R7) |
| `falsifier` | what you would accept as proof you are wrong | shorter than 12 characters, or a placeholder (R6) |

`must fix` blocks merge. `should fix` is debt that costs more to defer. `consider` may be declined with a
reason. `nit` never blocks. `question` means you do not understand the code - ask, do not approve in silence.

Blocking findings also carry `change`: the edit, or the counter-example. "This is wrong" without a path
forward is not a review, and the gate refuses it (R6).

## How to run

```
git diff --unified=80 <base>...<reviewed-sha> > <sink>/raw/<sha>.patch
node scripts/review-gate.mjs all <record.md> --diff <patch> --repo .
```

A residue check is dismissed with **`--dismiss '<id>=<reason of 20+ chars>'`** - the `=` is mandatory, the
reason is mandatory, and the whole value must be **quoted** because the reason contains spaces. Unquoted, the
shell splits it and the gate sees a two-word reason (`got 3`), which is a usage error, not a dismissal:

```
node scripts/review-gate.mjs all <record.md> --diff <patch> --repo . --dismiss 'D3=the route group applies auth:sanctum in bootstrap/app.php'
```

Single quotes are correct in PowerShell and in bash. A value that lands in the gate with no `=`, with an empty
reason, with a reason under 20 characters, or with an id outside `D1`-`D8` **exits 2** - it never becomes a
silent pass. `S3` is a stop condition, not a dismissal. The same reason must also be written into the record as
a `dismissal:` line (R15).

Exit 0 is the only state in which a record may be posted. Exit 1 names the failing check. Exit 2 means the
gate could not run or was called wrongly - fix the invocation, do not work around it. Every run prints
`SCOPE:` and `NOT-CHECKED:` lines; read them before quoting the result.

## Phase 0 - Frame (record header)

1. Read the change description, the linked issue, and any rollout or migration note.
2. Read the diff once without commenting, to build a model of intent.
3. Record `target:` as the reviewed commit id or the PR/MR URL. A branch name is refused: it cannot be
   re-checked after a rebase (R14, stop S1).
4. Record `risk-class:` from the table below. The class decides what the record must contain.
5. Declare every changed file with a `coverage:` line saying whether you read it or executed it (R11). A
   file you skipped is still declared, marked `unverified`.
6. Read the surrounding function, not only the hunk. A five-line diff inside a 200-line function is judged
   with the function in view.
7. EVIDENCE: `target`, `risk-class` and one `coverage:` line per changed file in
   `templates/REVIEW-RECORD.md`; proved by `node scripts/review-gate.mjs record <record> --repo .`
   (checks R14, R2, R11) and rows C1-C5 of `CHECKLIST.md`.

## Phase 1 - Correctness (C6-C10)

1. Trace each branch of the changed code with concrete values, writing the values down at each step.
2. Check the boundary set explicitly: empty collection, one element, zero, negative, maximum, loop ends.
3. Check null/None/undefined on every newly dereferenced value (CWE-476).
4. Check numeric behaviour: integer division, money as float, rounding mode, overflow.
5. Check time and string handling: UTC vs local, DST, monotonic clock for durations, encoding, trimming,
   case and locale-dependent comparison.
6. EVIDENCE: per-branch result in `observed:` of the finding, or a `coverage:` line naming the branches
   traced; proved by `node scripts/review-gate.mjs record <record> --repo .` (R6, R8) and rows C6-C10.

## Phase 2 - Failure (C11-C17)

1. For each external call in the diff, name the failure mode and what the code does: retry, propagate,
   degrade, or corrupt.
2. Retries must be bounded, backed off, and safe to repeat. An unbounded or non-idempotent retry turns a
   blip into an outage. The gate flags `while (true)` with no bound and unbounded `retry` (D6).
3. A timeout must exist and be shorter than the caller's. The gate fails an outbound call in a file with no
   timeout anywhere (D5).
4. Error handling must preserve context: the original status or exception survives, not a generic message.
5. No swallowed errors on paths that must succeed: `catch {}`, `except: pass`, `_ = err`, `.catch(() => {})`
   (gate D4).
6. A multi-step write is atomic, compensated, or has a named reconciliation path.
7. Cleanup runs on the failure path, not only on success (`finally`, `defer`, `using`, context manager).
8. EVIDENCE: one `failure` finding per external call, or a `coverage:` note saying the call has no failure
   branch; proved by `node scripts/review-gate.mjs residue <patch> --repo .` (D4, D5, D6) and rows C11-C17.

## Phase 3 - Concurrency (C18-C21)

1. Inventory every shared mutable structure and name the primitive that protects it (CWE-362, CWE-667). An
   unsynchronised read-modify-write is a race regardless of how fast it looks.
2. Check for check-then-act sequences (TOCTOU) on rows, files and cache keys.
3. Check lock order: no path acquires two locks in opposite order, no lock held across I/O.
4. Check async correctness: un-awaited promises, dropped goroutines without cancellation, blocking calls
   inside an event loop.
5. Check resource lifetime and double delivery: connections returned, files closed, listeners removed,
   queue or webhook payloads safe to process twice.
6. EVIDENCE: a `concurrency` finding per structure, or a `coverage:` line naming the structures that are
   read-only; proved by `node scripts/review-gate.mjs record <record> --repo .` (R6) and rows C18-C21.

## Phase 4 - Security, diff-local only (C22-C25)

1. No credential, token or key literal in code, tests, fixtures or logs (CWE-798). The gate fails a secret
   literal in an added line (D1); a strike means rotation before merge (stop S7).
2. No string-built SQL, shell or template in the diff (CWE-89, CWE-78). The gate fails a SQL keyword combined
   with `+`, `${}`, `%` or `f""` (D8).
3. A new route or handler must have an authorization reference, not merely authentication (CWE-639 class,
   OWASP API Security "broken object level authorization"). The gate fails a new route with no authorization
   reference in its file (D3); a route-group middleware in another file is a written dismissal.
4. No unsafe deserialisation of untrusted input (CWE-502).
5. EVIDENCE: findings with the quoted line and the CWE id, or a written dismissal; proved by
   `node scripts/review-gate.mjs residue <patch> --repo .` (D1, D3, D8) and rows C22-C25. Auth design, PII
   and threat models are `senior-app-security` / `senior-threat-model` ground - hand off, do not opine.

## Phase 5 - Data and compatibility (C26-C27)

1. A migration in the diff has a rollback, or the record names the gap and the hand-off to
   `senior-data-migration-safety`. The gate fails a forward step with no `down`/`rollback` and a
   `RunPython` without `reverse_code` (D2).
2. A public signature change (argument order, optionality, return shape, exceptions) is marked additive or
   breaking.
3. A serialised format change (JSON field, protobuf field number, column type) is additive-only or carries
   a version.
4. EVIDENCE: a `data` or `compatibility` finding, or a `coverage:` note naming the surface checked; proved
   by `node scripts/review-gate.mjs residue <patch> --repo .` (D2) and rows C26-C27.

## Phase 6 - Tests, presence only (C28-C29, C35)

This phase answers one question: **was a test touched for this behaviour, and if not, does the record say
why**. Whether the tests *prove* the change is `senior-test-adequacy` - load it and do not re-decide it here.

1. A `feature` or `bugfix` diff that changes source and no test must carry a `tests` finding or a
   `no-test-rationale:` line. The gate fails the record otherwise (R16).
2. A test that was weakened, skipped or deleted is a finding, not a detail.
3. Green CI is not evidence of coverage. It proves the tests the author wrote pass; it does not prove a test
   exists for this behaviour.
4. EVIDENCE: the `tests` finding or the `no-test-rationale:` line, plus the hand-off line naming
   `senior-test-adequacy` when sufficiency matters; proved by R16 and rows C28, C29, C35.

## Phase 7 - Verdict and the gate (C30-C34, C36)

1. Set `verdict:` to `approve`, `approve-with-nits` or `request-changes`. Any `must fix` forces
   `request-changes`, and `request-changes` needs at least one `must fix` (R10).
2. A review that genuinely found nothing writes `clean: <what you checked and found nothing>`; the gate
   accepts that instead of a finding (R5) and refuses a record that has neither. Do not invent a nit.
3. Set `verified: executed=<n> read_only=<n> unverifiable=<n>`. If `unverifiable>0`, add that many
   `unverified:` lines naming what would verify each (R13).
4. Run the gate. Exit 0 is the definition of done; exit 1 means the record is incomplete, not that the code
   is bad.
5. Post the findings as review comments carrying the four fields. The record is the ledger that keeps them
   countable; it is not a substitute for the comment.
6. EVIDENCE: the record and the gate output; proved by
   `node scripts/review-gate.mjs all <record.md> --diff <patch> --repo .` (R5, R10, R13, R15, R18) and rows
   C30-C34, C36.

## Risk classes and what they force

| risk-class | Failure signature | The record must contain |
|---|---|---|
| `feature` | behaviour no test describes | a `tests` finding or `no-test-rationale:` line (R16) |
| `bugfix` | the fix missed the other call site; the reproduction is not recorded | the failing-then-passing test, or the exact reproduction in `observed:` |
| `refactor` | behaviour changed while the diff claims equivalence | one `compatibility` finding, or a `coverage:` note with the equivalence argument |
| `dependency` | a transitive version moved with no lockfile review | a `coverage:` line for the lockfile; hand off to `senior-supply-chain-audit` |
| `schema` | the migration is not reversible, or locks a table | rollback named (D2), hand-off, and `executed>=1` (R17) |
| `config` | the default changed for every environment | the value per environment and the fallback |
| `performance` | the claim has no number | baseline and after in `observed:`; `executed>=1` (R17) |
| `docs` | nothing executes | read-only review; no verdict on behaviour |

## Stop conditions

The full table, with actions, is in `CHECKLIST.md`; the ids are stable and the gate enforces S3 mechanically.

- **S1** target is a branch / `HEAD` / a moved SHA - stop, fetch the SHA, review that tree (R14).
- **S2** money, auth or data changed and nothing could be executed - no approval; `unverified:` names the
  command that would settle it.
- **S3** more than 40 files or 1500 added lines - stop, review a named slice, ask for the split (gate S3).
- **S4** the reviewed SHA differs from the merge target - review the delta, not the old thread.
- **S5** a `must fix` is disputed and unresolved - the verdict stays `request-changes`.
- **S6** the gate exits 1 on a check that has no written dismissal - the record is not finished.
- **S7** a secret appears in the diff - stop, make it F1, require rotation before merge.
- **S8** you cannot name what would change your mind - downgrade or delete the finding.
- **S9** a change merged while its record says `request-changes` - escalate; never approve retroactively.

## Why a paragraph cannot pass

Seven invariants the gate enforces, and each one closes a way a review fakes itself:

1. A record with no `falsifier:` is refused (R6) - an objection nobody can settle is not a comment.
2. A locator that does not resolve is refused (R8) - the finding must point at a line that exists.
3. `must fix` and `approve` cannot coexist (R10) - the most damaging review output is now invalid.
4. A feature or bugfix diff with no test touched must answer for it (R16).
5. A dismissal without a written reason in the record is refused (R15).
6. `unverifiable>0` without an `unverified:` line is refused (R13).
7. A `schema` or `performance` claim reviewed with `executed=0` is refused (R17) - "it runs" and "it is
   faster" are claims about execution.

## Definition of done

- `node scripts/review-gate.mjs all <record.md> --diff <patch> --repo .` exits 0.
- Every row of `CHECKLIST.md` that applies to the risk class is satisfied by a record field or a gate check.
- Every blocking finding carries `observed:` (the command and its output, or the code path) and `change:`.
- The record states what was executed and what was judged by reading alone.
- No stop condition fired without its action being taken and recorded.

## Failure modes, each with the check that catches it

| Failure | Caught by |
|---|---|
| Reviewing the diff, not the function | C3 coverage line per changed file; C6 branch trace |
| Approving on green CI | C28 and R16: the record must answer for the test, not for the pipeline |
| Skimming the error branch of the new call | C11 plus gate D4 (swallowed error) |
| Missing the second call site | C27 signature change marked; `coverage:` must name the callers searched |
| "It only runs on one thread" | C18 shared-state primitive per structure |
| Resource leak on the error path | C21; gate D4 |
| Authorization confused with authentication | C24; gate D3 |
| Nitpick dominance | R10 plus the severity vocabulary: nits cannot carry a verdict |
| Reviewing a pre-rebase SHA | R14; stop S1/S4 |
| A blocking comment nobody can resolve | R6 falsifier; stop S8 |

## Sink retention

The review record and `raw/<sha>.patch` are copied into the project tree, or their run is pinned with an empty `.keep` file in the run directory, when the record is cited after the run. The organizer's successor sweep purges a finished run 24 hours after its newest file.

## Sources

- [Google Engineering Practices - Code Review](https://google.github.io/eng-practices/review/) - the reviewer standard, severity, and what to look for.
- [OWASP Application Security Verification Standard](https://owasp.org/www-project-application-security-verification-standard/) - validation and encoding requirements; the current document supersedes earlier editions.
- [OWASP API Security Top 10](https://owasp.org/API-Security/) - object and function level authorization failures.
- [CWE Top 25](https://cwe.mitre.org/top25/) - the weakness identifiers used in Phase 4 (CWE-22, 78, 89, 362, 476, 502, 639, 667, 798).
- [Google SRE Book](https://sre.google/sre-book/table-of-contents/) - retries, timeouts, and overload behaviour.
- [The Twelve-Factor App](https://12factor.net/) - configuration, statelessness and disposability expectations for reviewed code.
