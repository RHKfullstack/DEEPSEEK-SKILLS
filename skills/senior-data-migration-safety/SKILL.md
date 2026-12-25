---
name: senior-data-migration-safety
description: Use for any schema migration, backfill, index build, column drop or type change, and when a migration must run without downtime or be rolled back. Ships a gate that classifies each statement from its SQL and refuses an unmeasured lock.
---

# Senior Data Migration Safety

Classify the change from its SQL, measure it on production-sized data, prove the ordering and the
rollback — or refuse it. The gate is the review. A well-written paragraph is not.

> **Engine scope.** The rules here are written for PostgreSQL and MySQL/MariaDB. The gate knows both;
> it prints every rule it could not evaluate for the engine you declared, so a skipped rule is never
> mistaken for a passing one.

## A migration answer with no exit code is not an answer

```powershell
python <skill-base>/scripts/migration_gate.py --manifest MIGRATION-SAFETY.json --sql <migration-file-or-dir> [--sql ...]
```

`0` = PASS · `1` = REFUSED · `2` = the gate could not run.

Three artefacts, and no review exists without all three:

1. the **exit code**,
2. the gate's **statements-parsed count** (a review of zero statements is the defect `MM12` names),
3. the **manifest path** it was run against.

The manifest is `templates/MIGRATION-SAFETY.json`, filled. The report is `templates/MIGRATION-SAFETY.md`,
filled. `scripts/fixtures/` is the gate's own proof — one passing pair and five failing pairs, each
isolating a different failure family — so re-running the gate against them is how you check you still
understand what it refuses. Do not write "safe", "low risk", "measured", "reversible" or "no downtime" anywhere — not in a
summary, a commit message, a PR body — unless the exit code is `0` and appears in the same answer.

Write the answer from the gate's findings. When it exits `1`, the findings list *is* the answer: quote
the rule ids and the remedies. Do not summarise past them into "merge after fixing nits".

## When this applies

- A migration file, ORM model change, index, constraint, partition or retention job is added or edited.
- A backfill, data repair, denormalisation, encryption or re-keying script is proposed.
- A release contains a schema change, or the deploy order between code and data is being decided.
- Someone asks "is this migration safe?" or "how long will it lock?".
- An irreversible shape is on the table: rename, drop, truncate, type change, `NOT NULL` on existing rows.

## When it does not

- No persistent state changes: an in-memory refactor, or a read-only view over unchanged tables.
- The "migration" is a test fixture or an ephemeral CI database rebuilt on every run.
- The target is a fresh, empty database with no concurrent readers — say so in one line with the
  evidence (row count, no traffic), because that reasoning is the finding.

## Classify by what the statement does, never by the filename

Two buckets ("additive or destructive") is the defect this replaces: the required treatment has four
shapes, and a table-rewriting `ALTER COLUMN … TYPE` is neither of the old two. The gate derives the
class from the SQL itself — your classification in the manifest is checked against it, not trusted.

| Class | Shapes the gate derives it from | What it then forces |
|---|---|---|
| `additive` | `CREATE TABLE`; `ADD COLUMN` nullable or with a constant default; `CREATE INDEX CONCURRENTLY` | a release, a lock level, a source, a measurement |
| `rewrite` | type change; `SET NOT NULL` or `ADD COLUMN … NOT NULL` without `DEFAULT`; volatile `DEFAULT`; `CREATE INDEX` without `CONCURRENTLY`; `DROP INDEX` without `CONCURRENTLY`; `ADD CONSTRAINT … CHECK/FOREIGN KEY` without `NOT VALID`; `CONCURRENTLY` inside a transaction block | the above, plus the full six-step sequence when it is also destructive, plus the lock budget comparison |
| `destructive` | `DROP COLUMN`; `DROP TABLE`/`VIEW`; `RENAME`; `TRUNCATE` | the above, plus all six expand/contract releases, retrievable old values, and a named owner decision |
| `data` | `UPDATE`/`DELETE` in a migration file; `INSERT … SELECT` | the batched-backfill block: batch key, size, sleep, second-run delta, restart evidence |

A one-release change is legitimate **for `additive` and `rewrite` alone**. `destructive` and `data`
never fit in one release. "The column is unused" is not a classification — it is a claim the
compatibility cells exist to disprove.

## Expand and contract

Required exactly when the gate derived a destructive statement; write `not applicable` otherwise. Six
releases, each recorded in `expand_contract.*` with a release id, because a drop shipped beside its code
change removes the rollback path and the data at the same time ([ParallelChange](https://martinfowler.com/bliki/ParallelChange.html)):

| # | step | field |
|---|---|---|
| 1 | add the new structure | `add_release` |
| 2 | dual-write | `dual_write_release` |
| 3 | backfill | `backfill_release` |
| 4 | switch reads behind a flag | `read_switch_release` + `read_switch_flag` |
| 5 | stop writing the old structure | `stop_old_write_release` |
| 6 | drop it | `drop_release` |

`MM05` refuses six fields pointing at one release: a plan where every step is "R-next" is a plan where
the drop ships with the add.

**The two compatibility cells** are the whole point of the split, and both occur during a rolling
deploy: old code + new schema, new code + old schema. Each gets `pass` or `fail` plus the evidence that
decided it. A `fail` cell is allowed only with `compatibility.mitigation` naming how the window is
avoided and who runs it — draining old pods, a deploy order, a read-only window. Blue/green protects the
code, not the shared database; the code rolls back and the schema does not
([BlueGreenDeployment](https://martinfowler.com/bliki/BlueGreenDeployment.html)).

## Lock impact: you measure it, and the budget is not yours to invent

For each statement, record the lock level **and the engine-documentation URL** that states it
(`statements[].lock_level`, `statements[].source`). The gate will not accept a lock level from memory,
and it will not accept a budget from itself: `budget.max_lock_seconds` is the service owner's number and
`budget.source` is where they wrote it down. `MM04` refuses the change when a measured peak exceeds it.

Then the measurement that is actually a measurement:

- `target_table.production_row_count` and `clone_row_count` are both required, and `MM03` refuses the
  manifest when the clone is smaller than production — the ratio is printed, so "1,000 rows against
  200,000,000" is on the record instead of implied. A duration measured on a laptop database does not
  transfer, and this is the check that says so.
- `statements[].measured_duration_ms` and `measured_peak_blocked_seconds` are the observed numbers.
  Asserting them from the schema shape is `MM01`.
- `lock_timeout` is the cheapest control in the domain: without it the DDL waits behind any long
  transaction and every later query queues behind the DDL, so the outage is caused by the lock request
  rather than the migration. `MM14` refuses DDL that takes a real lock with no statement setting it.

Create indexes with `CREATE INDEX CONCURRENTLY`, and keep it out of a transaction block: a plain build
locks out writes for its whole duration, and `CONCURRENTLY` **cannot** run inside a transaction
([PostgreSQL: CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html)). A normal
`DROP INDEX` takes an `ACCESS EXCLUSIVE` lock; `CONCURRENTLY` is the way out
([PostgreSQL: DROP INDEX](https://www.postgresql.org/docs/current/sql-dropindex.html)). Tell the gate
whether your runner wraps DDL (`migration.runner_wraps_ddl_in_transaction`) — `MM13` refuses the
combination, because it is a run-time error rather than a style question.

Two shapes people get wrong, both now refused:

- **`ADD COLUMN … DEFAULT`** takes the fast path only for a constant default; a volatile one
  (`random()`, `gen_random_uuid()`, `clock_timestamp()`, `nextval()`) updates and rewrites every row
  ([PostgreSQL: ALTER TABLE](https://www.postgresql.org/docs/current/ddl-alter.html)).
- **`NOT NULL`** on existing data has to be checked against every row, and the statement fails outright
  on an existing `NULL`. Add it nullable, backfill, `ADD CONSTRAINT … CHECK (col IS NOT NULL) NOT VALID`,
  `VALIDATE CONSTRAINT`, then `SET NOT NULL` — or add it with a non-volatile default.

## Backfill: batched, idempotent, resumable

Required exactly when the gate derived a `data` statement. One transaction over the whole table is a
single WAL burst and a rollback longer than the migration; `MS08` refuses the unbounded form outright.

| field | what it must contain |
|---|---|
| `backfill.batch_key` | the column or cursor the batches advance on |
| `backfill.batch_size`, `backfill.sleep_ms` | numbers, not adjectives, and a commit boundary per batch |
| `backfill.throttle_basis` | what the throttle is tied to: replica lag, rows/second |
| `backfill.second_run_changed_rows` | `0` — run it twice on the clone and count |
| `backfill.restart_continuity` | `pass` plus the transcript path from a kill/restart |

A backfill that also races rows written concurrently with it is not proven by any of the above: name
how new rows and in-flight updates are handled in the restart evidence. `MW02` warns when a bulk write
has no `ANALYZE` after it, because the planner keeps pre-change statistics.

## Reversibility and the restore drill

`reversibility.class` is `reversible-down` or `forward-only-restore`. There is no third value, and
"we will figure it out" is not one of the two.

- **`reversible-down`** — run the down-migration on the clone and record it in `down_result`. Where a
  destructive statement is present, `old_values_retrievable` must be `pass` with the location of the
  values: a shadow column, an archive table, a verified backup. Once the drop runs they are gone.
- **`forward-only-restore`** — state it plainly in `forward_only_reason`; the rollback plan *is* a
  restore. Then prove the restore: `restore_drill.command`, `ran_at`, `duration_seconds`,
  `verification_query`, `observed`. A restore that was never run is a hypothesis, and the RTO it would
  have measured is the worst-case recovery time this change inherits. "Backups exist" is not a recovery
  capability ([Google SRE — Data Integrity](https://sre.google/sre-book/data-integrity/)).
- **The owner decision** — any irreversible step needs `owner_decision.decided_by`, `decided_at` and
  `text`. A decision in a chat thread is not a record; this is the field that makes it discoverable by
  someone who was not on the call.

## Stop conditions

Stop and refuse — do not approximate, do not ship — on any of these:

1. The gate exits `1` and the finding is not resolved. Every rule's remedy is in its own output.
2. The gate exits `2`: the migration has no review. A missing manifest, an unknown engine, a `--sql`
   path that parses nothing.
3. `MM03` refuses the measurement: no production-sized clone is available. Re-measuring on a laptop is
   not a workaround, it is the failure mode.
4. `MM04` refuses the budget: the measured lock exceeds what the service tolerates. Reduce the lock,
   split the release, or have the budget's owner change it and record the new `budget.source`.
5. A destructive statement has no named owner decision. You cannot accept an irreversible step on
   someone else's behalf.
6. The engine version is unrecorded or the engine is not PostgreSQL/MySQL. The lock rules are
   version-shaped; an unversioned answer is a guess wearing a citation.
7. A rule is marked "not evaluated" in the gate output and you were about to call the migration safe
   anyway. A skipped rule is not a passing rule.

## The verdict

One of three, in that word, with the exit code beside it:

- **PASS** — gate exit `0`, report filled, manifest path named.
- **REFUSED** — gate exit `1`. Quote the rule ids and the remedies. This is a complete answer; it is
  not a request for more information.
- **UNAVAILABLE** — a check could not run (no clone, no engine access). Name the exact command that
  would run it and label every dependent claim `PLANNED` or `UNAVAILABLE`. Never `PASSED`.

## Definition of done

- Gate exit `0` on the manifest and SQL that actually ship, with the statements-parsed count quoted.
- Every statement the gate derived is classified in `statements[]`, with a lock level and its source URL.
- The measurement came from a clone at least as large as production, and both row counts are recorded.
- `DROP`/`RENAME`/`TRUNCATE` paths carry all six releases, retrievable old values, and a named owner.
- Any `data` statement carries a batch key, a numeric batch size, `0` changed rows on the second run,
  and restart evidence.
- The restore drill was run, timed and verified by a query against the restored copy — or the class is
  `reversible-down` with a tested down-migration.

## Handoffs — do not do these here

| Concern | Owner |
|---|---|
| Is the schema good — keys, types, indexes, normalisation, constraint choice | `senior-database-design` |
| Wiring the gate into CI, branch protection, making the job required | `senior-quality-gate` |
| Deploy go/no-go, the runbook, abort criteria, capacity, observability during the window | `senior-release-gate` |
| Whether the tests prove the new code path around the migration | `senior-test-adequacy` |
| Whether a PII column, an encryption key or a retention rule is handled correctly | `senior-app-security` |
| Where the manifest, report and fixtures live in the repo | `organizer` |

This skill owns one thing: **whether applying this change is safe, in what order, measured how, and
recoverable by what.** It does not own whether the resulting schema is a good design.

## What the gate cannot check

State these as `UNAVAILABLE` with the command that would answer them — never let a green gate imply
them:

- Whether the numbers in the manifest are true. The gate checks consistency, presence and arithmetic
  (`clone >= production`, `peak <= budget`); a fabricated `0.01 s` passes every field. Only the
  person who watched the run can attest it.
- Dead tuples, bloat, disk headroom and replica lag after a bulk write. Measure on the clone:
  `SELECT n_dead_tup, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) FROM pg_stat_user_tables WHERE relname = '<table>';`
- Whether a `ILIKE`-free index, a partition strategy or a retention job affects the plan. That is
  `senior-database-design`.
- Whether the application role holds the privilege on a new column, and whether a BI extract, CDC
  stream or replication slot still reads the old shape. The compatibility cells are where you record
  what you found; the gate cannot see outside the migration.

## Failure modes a naive reviewer misses

1. **"It was instant on my machine."** 1,000 rows and one connection against 200 million rows and
   continuous writes — `MM03` is the check that stops this sentence reaching the record.
2. **Lock-queue pileup.** The DDL waits behind a long application transaction and every later query
   queues behind the DDL. The outage is the lock request, not the migration — `MM14`.
3. **The drop shipped with the code change.** The rollback path and the data leave in the same release
   — `MS01` + `MM05`.
4. **A generated migration reviewed as generated code.** An ORM emits a rename as drop-plus-add, and
   the values are discarded with no warning at review time — `MS01`/`MS09`.
5. **A backfill that is not idempotent.** A retried job re-applies the transform to rows the first pass
   already converted — `MM06` (`second_run_changed_rows` must be `0`).
6. **Backups verified by job exit code.** The first real restore happens during the incident, against a
   file nobody opened — `MM07` and the drilled `restore_drill`.
7. **The measurement is real but the conclusion is not.** A 40 ms index build on a quiet clone says
   nothing about the same build under write traffic. Record the concurrent traffic in
   `target_table.clone_environment`; the gate cannot infer it.

## Sink retention

The manifest, the report, the restart transcript and the dump are copied into a project path that outlives the run, or the run is pinned with an empty `.keep` file in the run directory. The production-sized clone, the scratch restore database and its dump are dropped after the drill and the rollback release; they are not left on the server.

## Sources

Verified in this plugin's build on 2026-12-10:

- [PostgreSQL — ALTER TABLE](https://www.postgresql.org/docs/current/ddl-alter.html) — constant default
  takes the fast path, a volatile default updates every row, `SET NOT NULL` is checked immediately,
  a type change needs an implicit cast. Fetched, quoted above.
- [PostgreSQL — CREATE INDEX](https://www.postgresql.org/docs/current/sql-createindex.html) — a plain
  build locks out writes, `CONCURRENTLY` cannot run in a transaction block, a failed concurrent build
  leaves an invalid index. Fetched, quoted above.
- [PostgreSQL — DROP INDEX](https://www.postgresql.org/docs/current/sql-dropindex.html) — a normal drop
  takes `ACCESS EXCLUSIVE`; `CONCURRENTLY` cannot run in a transaction block. Fetched, quoted above.
- [Martin Fowler — ParallelChange](https://martinfowler.com/bliki/ParallelChange.html) — the
  expand/contract ordering rule. [Evolutionary Database Design](https://martinfowler.com/articles/evodb.html)
  and [BlueGreenDeployment](https://martinfowler.com/bliki/BlueGreenDeployment.html) — schema change as
  an artifact, and what blue/green does not protect.
- [Google SRE Book — Data Integrity](https://sre.google/sre-book/data-integrity/) — a backup is verified
  by a restore, not by its job status.
- [PostgreSQL — Explicit Locking](https://www.postgresql.org/docs/current/explicit-locking.html) and
  [Lock Management](https://www.postgresql.org/docs/current/runtime-config-locks.html) — lock levels and
  `lock_timeout`, cited as the source you record per statement rather than restated here.

Carried from the previous revision, **not re-verified in this build**: the tooling list (Squawk,
`strong_migrations`, Flyway, `gh-ost`) and every MySQL-specific lock level. The gate's MySQL branch
covers the shape checks; for a MySQL lock level, record the `mysql` documentation URL you actually read
in `statements[].source`.
