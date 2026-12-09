# MIGRATION-SAFETY — <table> / <release>

**Verdict:** PASS | REFUSED | UNAVAILABLE — **gate command:** `python <skill>/scripts/migration_gate.py --manifest MIGRATION-SAFETY.json --sql <migration files>`

> A verdict of PASS is only writable when the gate exits 0. Copy its exit code and its
> `statements parsed` line into the header below. A verdict with no exit code is not a review.

| field | value |
|---|---|
| gate exit code | `0` / `1` / `2` |
| statements parsed | `<n>` (gate output, not hand-counted) |
| manifest | `MIGRATION-SAFETY.json` |
| engine / version | `<postgres 16.2>` |
| runner | `<tool>`, wraps DDL in a transaction: `<yes/no>` |
| production rows / clone rows | `<n>` / `<n>` |
| lock budget | `<n>`s, source: `<who or where>` |

## Statements

One row per statement the gate reported. The gate refuses a statement it found and the manifest
never classified, so this table must cover all of them.

| id | statement | derived class | release | lock level | measured | peak blocking |
|---|---|---|---|---|---|---|
| S1 | `ALTER TABLE ...` | additive | R-... | ACCESS EXCLUSIVE (metadata) | 3 ms | 0.01 s |

## The window

| compatibility cell | verdict | evidence |
|---|---|---|
| old code + new schema | pass / fail | `<file, test or reasoning>` |
| new code + old schema | pass / fail | `<file, test or reasoning>` |

Mitigation for any failing cell: `<how the combination is avoided, and who runs it>`

## Expand / contract

Required exactly when the gate derived a `destructive` statement; write `not applicable` otherwise.

| step | release |
|---|---|
| add | R-... |
| dual-write | R-... |
| backfill | R-... |
| read switch (flag: `<name>`) | R-... |
| stop old writes | R-... |
| drop | R-... |

## Backfill

Required exactly when the gate derived a `data` statement.

| parameter | value |
|---|---|
| batch key | `<column>` |
| batch size / sleep | `<n>` / `<n>` ms |
| throttle basis | `<replica lag threshold / rows per second>` |
| second run changed rows | `0` |
| restart continuity | pass — `<transcript path>` |

## Rollback

- class: `reversible-down` | `forward-only-restore`
- down-migration result: `<command and output, or the one-sentence reason no down exists>`
- old values retrievable: `<shadow column / archive table / verified backup>` — status pass/fail
- restore drill: `<command>`, ran `<ISO timestamp>`, took `<n>` s, verified by `<query>` → `<observed>`
- owner decision for an irreversible step: `<name>`, `<ISO date>`, "<one sentence>"

## Stopped here

Anything the gate refused and the work did not resolve, written as a stop condition:

- `<rule id>`: `<what is blocked>` — `<who must decide>`
