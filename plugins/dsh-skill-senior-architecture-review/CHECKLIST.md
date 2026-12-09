# Architecture review — completeness checklist

> Paste the table below into §11 of the review record, then tick every row `[x]` or write a waiver with a reason.
> **An unticked row with no waiver forces `NEEDS EVIDENCE`; a record missing this block is not a review and cannot
> carry a verdict.** This block is what makes a well-written paragraph insufficient: a paragraph has no rows.
>
> Waiver form, in the row's cell: `waived — <reason> — <what would restore it>`. "Not applicable" is not a waiver
> unless the row's own text says `n/a` is legal.

| Id | § | The record is complete only if | Settled by |
|---|---|---|---|
| C1 | §0 | The question is one sentence with a decision deadline, and "out of scope" names what this review does **not** decide | record header |
| C2 | §1 | Every significant decision is a row; a decision that changes a data owner, a boundary, a failure mode or a one-way door is not missing | skill definition + §1 |
| C3 | §1 | Every `one-way` row carries the evidence that revert is not one deploy; every `two-way` row carries the evidence that it is | §1 door column |
| C4 | §1 | Every decision has a named human owner and a date — not a team name, not "the team" | §1 owner column |
| C5 | §2 | Each decision has ≥2 options and ≥1 rejected; the rejected rows are costed, not described | §2 |
| C6 | §2 | At least one rejected option is the option a competent engineer would pick — no straw man | §2 (read it) |
| C7 | §3 | Every attribute the decision touches has a row, with a number or a named reason it is immaterial | §3 |
| C8 | §4 | Every boundary states what it owns, what it may call, and what it must not call **plus what enforces that**; a boundary with consumers you do not deploy states its error shape, deprecation window, consumer inventory and client-facing limits | §4 + §4b |
| C9 | §5 | Every table/aggregate has exactly one writer, and every reader's access mode is named (interface / replica / direct SQL) | §5 |
| C10 | §5 | Every consistency claim is a number ("≤ 2 s p99"), never the word "eventual" | §5 |
| C11 | §6 | Every outbound dependency has a timeout value, a retry policy, an idempotency answer, an isolation mechanism and a stated behaviour when slow *and* when down | §6 |
| C12 | §6 | The blast radius and the detection signal are named for each dependency — what fails with it, and who is woken | §6 |
| C13 | §7 | The path from today's system to the target is a numbered list, each step independently deployable and revertible, with the revert command written | §7 |
| C14 | §7 | Every transitional element (dual write, shim, feature flag, compatibility column) has a deletion date or a named owner | §7 |
| C15 | §8 | The scale envelope is numbers: the load at which it breaks, and what breaks first | §8 N1–N2 |
| C16 | §8 | Every budget has a number **and** the signal that measures it (p95/p99, error rate, payload ceiling, retention, RPO/RTO) | §8 N3–N8 |
| C17 | §8 | Backpressure has a bounded queue size and a defined behaviour when it is full | §8 N7 |
| C18 | §9 | Every finding has a severity, a locator and a number; no finding is a preference ("I would have used X") | §9 |
| C19 | §9 | A review that found nothing names what was checked and how — absence of findings is evidence only when the checks are listed | §9 + §12 |
| C20 | §10 | Every unrun check is labelled `PLANNED` or `UNAVAILABLE` with the exact command — none is written as `PASSED` | §10 |
| C21 | §10 | The verdict is exactly one of the four words, and each condition names an owner and a date | §10 |
| C22 | §11 | This block is present and fully ticked or waived | this file |
| C23 | §12 | Every command run is in the log with its exit code, and every §2–§8 claim traces to one of them or to a `#L` locator | §12 |
| C24 | — | The sibling artifacts named in §10 exist as paths, or the record says they do not and why that is acceptable | §10 |

## Mechanical residue checks

Five checks that a script *can* settle, run by the reviewer and pasted into §12. They validate the record's form,
not the design's judgement — a fabricated number passes all five, which is why they are not sold as a gate.

```powershell
# 1. Refusal tokens — expect no output.
Select-String -Path <record> -Pattern 'TODO|TBD|\bn/a\b|as discussed|standard practice|looks good|we will handle it later'

# 2. Rows with no locator — expect no output.
#    Row ids: D (decisions and options), A, B, T, X, M, N.
Select-String -Path <record> -Pattern '^\|\s*(D|A|B|T|X|M|N)[0-9]' |
  Where-Object { $_.Line -notmatch 'EVIDENCE:|#L|cmd:|PLANNED:|UNAVAILABLE:|\bunknown\b' }

# 3. Sections present — expect 13.
(Select-String -Path <record> -Pattern '^## §').Count

# 4. Adjectives with no number in the affected rows — expect no output.
#    The row id is stripped first: "A1" and "N2" contain digits and would otherwise satisfy the test.
Select-String -Path <record> -Pattern '^\|\s*(A|N)[0-9]+\s*\|' |
  Where-Object {
    $rest = ($_.Line -replace '^\|\s*(A|N)[0-9]+\s*\|', '')
    ($rest -match '(?i)\b(fast|scalable|reliable|secure|robust|flexible|simple|performant)\b') -and
    ($rest -notmatch '\d')
  }

# 5. Verdict present and in vocabulary — expect exactly one match.
Select-String -Path <record> -Pattern '^\*\*VERDICT: (ACCEPT|ACCEPT WITH CONDITIONS|NEEDS EVIDENCE|REJECT)\*\* — '
```

## Stop conditions

A stop condition is not a finding to write up and proceed past. It ends the review at that point, with the verdict
that the condition names. Firing one is a correct outcome, not a failure.

| # | Condition | Action |
|---|---|---|
| S1 | The design exists only as a conversation, a slide or a verbal plan | Stop. Name the artifact needed. Do not review a description |
| S2 | Two writers on one table/aggregate, or a direct-SQL reader across a boundary, with no reconciliation plan | Stop. `REJECT`. Name both writers in §9 |
| S3 | A write-path dependency with no timeout or no idempotency story | Stop. `NEEDS EVIDENCE` until the values exist; never `ACCEPT` |
| S4 | The first migration step is a big-bang cutover, or the target has no per-step revert | Stop. `REJECT`, or accept only an incrementally reachable subset |
| S5 | A one-way decision (data model, tenancy, identity, public API shape, event schema) with no named owner | Stop. Ask for the owner; do not fill §2 on their behalf |
| S6 | An adjective with no number and no signal ("fast", "scalable", "secure") | Stop. Convert to `PLANNED: <command>` and `NEEDS EVIDENCE` |
| S7 | The question is a trust boundary as attack surface, a schema, or a picture | Stop. Hand to `senior-threat-model` / `senior-database-design` / `diagram-and-wireframe`; record the hand-off in §10 |
| S8 | Evidence is unobtainable — no repository access, no load figures, no cost model, the system is not running | Stop. `NEEDS EVIDENCE` with the exact commands to obtain it. Never `ACCEPT` on the design document alone |
| S9 | The decision is local to one module and revertible by one deploy | Stop. It is not an architecture review; hand to `senior-code-review` |

## Verdict rules

| Verdict | Required state |
|---|---|
| `ACCEPT` | §11 fully ticked, zero blocking findings, no `unknown` in §5/§8, no stop condition fired |
| `ACCEPT WITH CONDITIONS` | as `ACCEPT`, plus every condition names an owner and a date, and no condition is a stop condition |
| `NEEDS EVIDENCE` | any `unknown` in §5/§8, any `PLANNED`/`UNAVAILABLE` label that §2–§8 depend on, or S3/S6/S8 |
| `REJECT` | a stop condition fired and the design does not answer it (S2, S4 and the refused half of S5) |

## Signature

```
reviewer:        <name — role>   date: <YYYY-MM-DD>
decision owner:  <name — role>   date: <YYYY-MM-DD>
verdict:         <one of the four words>
```

An unsigned checklist block is not a completed one.
