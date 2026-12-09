# Review checklist

One row per question the review must be able to answer, and the artefact field or gate check that proves it
was answered. A row whose only evidence would be prose has been deleted, not restated.

Two artefacts, both required:

- `templates/REVIEW-RECORD.md` filled, at `docs/reviews/<date>-<target>.md` when the project keeps review
  records, otherwise the run sink's `out/`. `organizer` owns that placement decision.
- `scripts/review-gate.mjs` exited 0 on that record.

## The gate

```
node scripts/review-gate.mjs all <record.md> --diff <patch> --repo .
node scripts/review-gate.mjs record <record.md> --repo .
node scripts/review-gate.mjs residue <patch> --repo . [--dismiss <id>=<reason of 20+ chars>]...
```

A dismissal is always `<id>=<reason>` - the `=` and a reason of 20+ characters are both mandatory, and the
whole value must be **quoted** because the reason contains spaces:

```
node scripts/review-gate.mjs all <record.md> --diff <patch> --repo . --dismiss 'D3=the route group applies auth:sanctum in bootstrap/app.php'
```

`--dismiss D3` (no `=`), `--dismiss D3=` (empty reason), an id outside `D1`-`D8`, or a flag with no value is a
**usage error: exit 2**, never a pass. `S3` cannot be dismissed - it is a stop condition.

The gate's own usage contract, including that rule, is asserted by:

```
node scripts/review-gate.selftest.mjs
```

It needs no fixtures and writes nothing; exit 0 means every malformed invocation is still refused before any
file is read.

Exit 0 = the checked residue is absent. Exit 1 = at least one check failed. Exit 2 = the gate could not run
(missing file, malformed `--dismiss`, missing value). Exit 0 says nothing about correctness; every run prints
its `SCOPE:` and `NOT-CHECKED:` lines.

Produce the patch without guessing what changed:

```
git diff --unified=80 <base>...<reviewed-sha> > <sink>/raw/<sha>.patch
```

## What must be filled, by risk class

The class table lives in `SKILL.md` under `## Risk classes and what they force` - one home per fact. In
short: `feature` needs a `tests` answer, `schema` needs a rollback plus `executed>=1`, `performance` needs a
number plus `executed>=1`, `bugfix` needs the reproduction, `dependency` needs the lockfile read.

## Rows

| # | Check | Proved by |
|---|---|---|
| C1 | The target is a commit id or PR/MR URL, not a branch or `HEAD` | R14 |
| C2 | The risk class is named from the closed list and matches what the diff changes | R2, R18 |
| C3 | Every changed file has a `coverage:` line saying whether it was read or executed | R11 |
| C4 | The diff is inside 40 files / 1500 added lines, or the record names the bounded slice reviewed | S3 |
| C5 | The residue scan was run, and each dismissal is written into the record | D1-D8, R15 |
| C6 | Each branch of the changed function was traced with concrete values | finding, or `coverage:` note naming the branches |
| C7 | The boundary set was checked: empty, single element, zero/negative, maximum, loop ends | finding, or `coverage:` note |
| C8 | Every newly dereferenced value has a null/undefined answer at its locator | `locator:` in a finding, or `coverage:` note |
| C9 | Numeric behaviour named: integer division, money as float, rounding mode | finding, or `coverage:` note saying "no numeric change" |
| C10 | Time and string handling named: UTC vs local, DST, monotonic duration, case and locale | finding, or `coverage:` note |
| C11 | Every external call in the diff has a named failure mode and what the code does (retry, propagate, degrade) | `failure` finding, or `coverage:` note |
| C12 | Retries are bounded, have backoff, and are safe to repeat | D6, then a finding |
| C13 | A timeout exists and is shorter than the caller's | D5 |
| C14 | Error context survives: the original status or exception is not replaced by a generic message | finding (`category: failure`) |
| C15 | No swallowed error on a path that must succeed | D4 |
| C16 | A multi-step write is atomic, compensated, or has a named reconciliation path | `data` finding |
| C17 | Cleanup runs on the failure path, not only on success | finding, or `coverage:` note quoting the `finally`/`defer` |
| C18 | Every shared mutable structure has its protecting primitive named | `concurrency` finding, or `coverage:` note per structure |
| C19 | No check-then-act on a row, file or cache key | `concurrency` finding |
| C20 | Async correctness: no un-awaited promise, no blocking call inside the event loop | `concurrency` finding |
| C21 | Resources are released on the error path; anything a queue or webhook can deliver twice is idempotent | `concurrency` finding, or `coverage:` note |
| C22 | No new secret or credential literal in code, tests, fixtures or logs | D1 |
| C23 | No SQL, shell, or template string built from concatenation or interpolation | D8 |
| C24 | A new route or handler has an authorization reference, or the record says where it lives | D3, then a finding or a dismissal |
| C25 | No unsafe deserialisation of untrusted input | `security` finding |
| C26 | A migration in the diff has a rollback, or the record names the gap and the hand-off | D2 |
| C27 | A public signature or serialised-format change is marked additive or breaking | `compatibility` finding, or `coverage:` note |
| C28 | Every changed behaviour has a test, or `no-test-rationale:` says why not | R16 |
| C29 | No existing test was weakened or deleted without a finding | `tests` finding, or `coverage:` note on the test diff |
| C30 | Every finding carries locator, severity, category, claim, observed, falsifier (and change when blocking) | R6, R7, R9 |
| C31 | Every locator resolves to a real line in the tree | R8 |
| C32 | The verdict matches the blocking findings | R10 |
| C33 | The `verified:` triple is honest, and `unverifiable>0` has `unverified:` lines | R4, R13 |
| C34 | The PR comment carries `locator`, `category`, `severity`, `falsifier` - the record is the ledger, not a substitute for the comment | the posted comments against the record's finding blocks |
| C35 | Sufficiency of the tests was handed to `senior-test-adequacy`, not re-decided here | a `tests` finding that cites the hand-off, or the record's `unverified:` line |
| C36 | A record with zero findings carries `clean:` and says what was checked | R5 |

## Stop conditions

These are the only reasons a review ends without a verdict. Each one is an action, not a warning.

| # | Trigger | Action |
|---|---|---|
| S1 | The target is a branch, `HEAD`, or a SHA that has moved since it was fetched | Stop. Fetch the SHA, re-run the diff, review only that tree (R14). |
| S2 | The change touches money, auth or data and nothing could be executed | Stop the approval. `executed=0`, verdict no stronger than `approve-with-nits`, and the `unverified:` line names the command that would settle it. |
| S3 | The diff exceeds 40 files or 1500 added lines | Stop. Review a bounded slice and name it in `target:`; ask for the change to be split. |
| S4 | The reviewed SHA differs from the merge target | Stop. Review the delta between the two, not the old thread. |
| S5 | A `must fix` finding is disputed and unresolved | The verdict stays `request-changes`. The author's assurance is not evidence; the falsifier is what would settle it. |
| S6 | The gate exits 1 on a check that cannot be dismissed in writing | Stop. The record is not complete; do not post it as a finished review. |
| S7 | A secret or credential appears in the diff | Stop the review, make it F1, and require rotation before merge. Deleting the line does not remove it from history. |
| S8 | You cannot name what would change your mind about a blocking finding | Downgrade it, or delete it. An unfalsifiable blocking comment is an opinion, not a review. |
| S9 | A change reaches a shared branch while its record says `request-changes` | Stop and escalate. Never approve retroactively to match the merge. |

## The eight residue checks, and what each one cannot see

| id | Pattern | Known false-positive mode (dismiss with a reason) |
|---|---|---|
| D1 | A secret literal in an added line (`AKIA`, `sk-`, `ghp_`, `xox-`, private-key header) | A documented public example value; the gate already skips lines containing `REDACTED`, `EXAMPLE`, `xxxx` |
| D2 | A migration with a forward step and no `down`/`rollback`, or `RunPython` without `reverse_code` | A framework with an automatic reverse path; the gate prints `NOT-CHECKED` when it does not recognise the migration style |
| D3 | A new route or handler with no authorization reference anywhere in the changed file | Route-group middleware applied in another file; dismissal must name that file, in the form `--dismiss D3=<reason>` |
| D4 | An empty `catch`, `except: pass`, `_ = err`, or a two-line `catch { }` | A documented best-effort path; the dismissal must say why the failure is ignorable |
| D5 | An outbound call in a file with no timeout anywhere | A shared client that applies the timeout; the gate warns instead of failing when the file mentions one |
| D6 | `while (true)` with no `break`, or a retry with no bound in the file | A bounded loop whose exit is in another file; warning only, never a failure |
| D7 | Source files changed and no test file touched | A refactor covered by an existing test; warning only, and R16 makes the record answer for it |
| D8 | SQL built from `+`, `${}`, `%`, `f""` or `.format()`, or `eval`/`innerHTML` in source | A dialect where the interpolation is over a constant; `eval`/`innerHTML` warn only |

## What this checklist cannot do

It cannot decide whether the code is correct. It can refuse a record that has no locator, no falsifier, no
verdict agreement, no test statement, or a dismissal nobody wrote down - and those are the ways a review
fakes itself.
