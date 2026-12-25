---
name: senior-background-jobs
description: Use when a Laravel job, listener, broadcast, command, cron task or failed_jobs policy is added or reviewed. Requires a JOB-INVENTORY that the checker accepts at exit 0 under --signoff, refusing a money retry with no idempotency.
---

# Senior Background Jobs

Review Laravel's asynchronous half as an **artifact, not a narrative**: one machine-checked
inventory row per async unit, and a gate that refuses the five ways background work loses or
duplicates itself in production.

> **Stack:** the commands below are Laravel/PHP. Load `stack-php-mysql` for the surrounding
> command set when the target is Laravel.

## The one deliverable

Write `JOB-INVENTORY.json` at the run's sink and pass the gate:

```powershell
node <skill>/scripts/check-job-inventory.mjs JOB-INVENTORY.json --repo . --signoff
```

`<skill>` is this skill's reported base directory. Exit **0** is the only acceptable result for
sign-off. Exit **1** prints every finding with an error code and the JSON path. Exit **2** is a
usage or JSON error.

Start from `templates/job-inventory.json` and fill it against `templates/INVENTORY-GUIDE.md`,
which states the legal value per field and what refuses it. The scaffold is itself refused — its
`TODO` sentinels fail with `E-TODO`, so an unfilled copy cannot reach a report.

**A written review without this file is not a review of this domain.** That is the rule that kills
the default output: no paragraph, however accurate, survives `--signoff`.

## When this applies

- A job, listener, notification, broadcast, command, or scheduled task is added or changed.
- A queue driver, connection, worker, Horizon supervisor, or scheduler entry changes.
- A deploy ships a job class, payload shape, or queue name change.
- `failed_jobs` is growing, a job is stuck or duplicated, or a side effect ran twice.
- Anyone says "the queue handles it" or "exactly once" without naming the idempotency key.

## When it does not — and who owns it

| Not this skill | Owner |
|---|---|
| SLOs, alert thresholds, paging policy, on-call, incident review | `senior-reliability-review` |
| The DDL and batching of a schema migration or data backfill | `senior-data-migration-safety` |
| Redis/host hardening itself: `maxmemory`, eviction policy, AOF configuration | `senior-system-hardening` |
| Whether the test suite proves the change | `senior-test-adequacy` |
| Unique index and column design | `senior-database-design` |
| The overall done/ship evidence block | `project-quality-chain` |

The delta this file keeps, stated so the boundary is not re-argued: **the job record**. It records
whether the queue can lose the work (`E-RETRY-AFTER`, `redis_queue_loss_risk`), not how to
configure Redis. It records whether a duplicate charge can happen (`E-MONEY-RETRY`), not how to
write the migration. A batched backfill appears here only as a `batch-member` row with a bounded
chunk and a re-run guard; the migration that created the table is not this file's work.

## The core rule

At-least-once is the delivery contract. Exactly-once is a property you build **at the side
effect**, never a property of the queue. `Queue::fake()` proves dispatch, not execution. A check
that did not run is `PLANNED` or `UNAVAILABLE` with the exact command — never `PASSED`.

## The five refusals

Each is the artifact gate's reason to exist. Each is decidable from the inventory alone.

| Refused | Code | The rule |
|---|---|---|
| A job with no timeout | `E-NO-TIMEOUT` | `timeout` must be a positive integer. An unbounded job outlives its worker and is started again by `retry_after`. |
| A job with no idempotency | `E-NO-IDEMPOTENCY` | Any `side_effect` other than `none` needs a mechanism **and** cited evidence: the unique-index DDL, or the `file:line` of `firstOrCreate` / `updateOrCreate` / the lock. |
| A retry that duplicates money | `E-MONEY-RETRY` | `side_effect: "money"` with `tries > 1` needs `unique_index`, `first_or_create`, `update_or_create`, or `lock`. **`cache_lock` is excluded**: a cache lock expires, and an expired lock on a charge is a duplicate charge. |
| A cron with no overlap guard | `E-CRON-OVERLAP` | A `scheduled-task` needs `without_overlapping` or `should_be_unique`, and its `lock_seconds` must be ≥ the job `timeout`, or the guard expires while the first run is still working. |
| A `failed_jobs` policy that drops work | `E-DROPS-WORK`, `E-DRAIN` | `drops_work` must be `false`. `queue:flush` is not a drain — it deletes the failed jobs instead of running them. |

Three more blocks stop a sign-off: `E-RETRY-AFTER` (timeout ≥ the connection's `retry_after`:
the job is reserved and started a second time while the first copy still runs — a duplicate, not a
retry), `E-NO-FAILURE-PATH` (one attempt, no `failed()` handler, and a side effect: the first
failure loses the work with nothing recorded), and `E-COVERAGE-GAP` (a listed dispatch site with
no row in `jobs[]`).

## Filling each field — the probe, and what it feeds

Every command below exists to produce one value. A command whose output goes nowhere is not run.

### Coverage and dispatch sites

State the boundary before listing jobs: `coverage.mode` is `repo`, `subsystem`, or `feature`.
Only `repo` claims completeness, and only `repo` requires every listed dispatch site to have a job
row. A narrowed mode must name what it left out, by path or class.

```
grep -rnE 'dispatch\(|::dispatch\(|dispatchSync|dispatchAfterResponse|Bus::batch|Bus::chain|Queue::push|Notification::send' app routes database
```

This pattern is a starting point, not a proof of completeness: it misses nothing obvious but it
cannot see a job constructed and pushed dynamically. The `dispatch_sites` list is your claim, and
`coverage.mode` is how you qualify it. **Do not write `repo` if you only walked this grep.**

### `queue` and `connections[].retry_after`

```
php artisan tinker --execute="echo config('queue.default');"
php artisan tinker --execute="echo config('queue.connections.redis.retry_after');"
```

Then read the matching block in `config/queue.php`. `retry_after` lives on the connection, not the
job, which is why the inventory declares connections once and each row cites `connection:queue`.
A job needing a 900s timeout on a connection whose `retry_after` is 90 needs its own connection.

### `timeout`, `tries`, `backoff`

```
grep -rnE '\$(tries|backoff|timeout|maxExceptions|failOnTimeout|retryUntil|uniqueFor)|function failed\(' app/Jobs app/Listeners app/Notifications
```

```php
public int $tries = 3;
public int $timeout = 60;
public array $backoff = [10, 60, 300];
```

Compare against the worker launch, because CLI flags win over the class:

```
php artisan queue:work redis --tries=3 --timeout=90 --backoff=10
```

Per-attempt arrays belong on the job class; the CLI form is the single value. Whatever the worker
actually runs is what the row records — not the class default it overrides.

### `after_commit` and in-transaction dispatch

```
php artisan tinker --execute="var_export(config('queue.connections.redis.after_commit'));"
```

`false` means a job dispatched inside `DB::transaction` can run before the row commits. Either the
connection sets `after_commit => true`, or the dispatch is wrapped in `DB::afterCommit()`. Record
which, with the `file:line` of the dispatch site.

### `side_effect` — the field that sets the bar

`money` | `email` | `webhook` | `file` | `external_api` | `state_write` | `none`.

This is a decision, not a label: `money` and `external_api` cannot tolerate a duplicate without a
durable guard, `email` tolerates one poorly, `state_write` tolerates a replay if it is an upsert.
Classify by what the outside world observes after the second delivery, not by what the function is
called. If you cannot tell, stop — do not record `state_write` to make it fit.

### `idempotency` — proven, not claimed

```
mysql -e "SHOW INDEX FROM payments;"
grep -rnE 'idempotency|firstOrCreate|updateOrCreate|Cache::lock|->lock\(' app/Jobs
```

Prove it with two deliveries and the side-effect count:

```
php artisan tinker --execute="App\Jobs\ChargeOrder::dispatchSync(42); App\Jobs\ChargeOrder::dispatchSync(42);"
php artisan tinker --execute="echo DB::table('payments')->where('order_id', 42)->count();"
```

`1` is the guard working. `2` is `E-MONEY-RETRY` in production. The unique index is the guard the
checker wants cited, because a lock in PHP is not a constraint on the database.

### `uniqueness` — lock, overlap, rate limit

```
grep -rnE 'ShouldBeUnique|WithoutOverlapping|RateLimited|Bus::batch|Bus::chain' app/Jobs app/Console
grep -rn 'RateLimiter::for' app/Providers
```

A `RateLimited` middleware string with no limiter defined is not a limit. `withoutOverlapping()`
needs a bounded expiry (`->withoutOverlapping(10)`), or a crashed job blocks the queue for the
default window.

**For a scheduled task**, the overlap guard is the whole point of the row: without it two runs
mutate the same data. Confirm it in the schedule definition, not only in the job class:

```
php artisan schedule:list
```

Every entry must show its cron expression, next run, and timezone. `onOneServer()` and scheduler
`withoutOverlapping()` need a shared cache:

```
php artisan tinker --execute="echo config('cache.default');"
```

A `file` cache on two servers runs every task twice on both.

Prove cron is installed on the host, or the scheduler never runs at all:

```
crontab -l | grep 'schedule:run'
```

A scheduled task whose `lock_seconds` is below its `timeout` is refused: use a lock longer than the
worst case, and confirm `schedule:list` shows the task.

### `failure_action`, `failure_handler`, `failed_jobs_policy`

Measure growth and age, not existence:

```sql
SELECT COUNT(*) AS failed, MIN(failed_at) AS oldest, MAX(failed_at) AS newest FROM failed_jobs;
```

A count with a stale `oldest` is a job nobody is draining. Name the drain:

```
php artisan queue:forget <uuid>          # one poison job
php artisan queue:retry all              # a retryable cohort
php artisan queue:prune-failed --hours=168
```

`queue:flush` destroys the evidence and drops the work: `E-DRAIN`.

A permanent error must fail fast rather than burn every attempt:

```php
catch (PermanentGatewayException $e) {
    return $this->fail($e);   // one attempt lost, not three
}
```

The queue depth that raises an alert is **the owner's number, from observed peak traffic** — this
file has none to give, and inventing one is the defect. Record the chosen `max`, the observed peak,
and who receives it in `failed_jobs_policy.alert`.

### `C-QUEUE-HEALTH` — the numbers a review is judged on

```
php artisan queue:monitor redis:default --max=<owner-chosen>
redis-cli LLEN queues:default
redis-cli ZCARD queues:default:delayed
redis-cli ZCARD queues:default:reserved
```

A growing `:delayed` is a scheduler or rate-limit pile-up; a growing `:reserved` is slow or hung
jobs. Oldest pending age: read the head payload with `LINDEX` and inspect it. If it carries no push
timestamp, the age is `UNAVAILABLE` — Horizon's `Wait` metric is the only other source, and only if
`Schedule::command('horizon:snapshot')->everyFiveMinutes()` is in the schedule. **Do not invent an
age from a missing timestamp.**

`redis_queue_loss_risk`: the queue keys must not sit on a database whose `maxmemory-policy` can
evict them, and the instance must persist. Record the property as `true` or `false` with the
`CONFIG GET` you read. The procedure that fixes a `true` is `senior-system-hardening`'s.

### `C-WORKER` — the fake is not the proof

```
grep -rnE 'Queue::fake|Bus::fake|assertPushed|assertDispatched' tests
```

`Queue::fake()` asserts dispatch only: it does not serialize the job, run middleware, apply retries,
or execute the side effect. Prove the real thing on a dedicated queue:

```
php artisan tinker --execute="App\Jobs\ChargeOrder::dispatch(42);"
php artisan queue:work --once --queue=default --tries=1
php artisan tinker --execute="echo DB::table('payments')->where('order_id', 42)->count();"
```

Then deliver it twice and keep the count unchanged, and run the failure path with the downstream
unavailable to confirm it lands in `failed_jobs` instead of vanishing. Run this on a dedicated test
queue and Redis database so it never consumes production jobs.

### `C-RESTART` and `C-PAYLOAD` — the deploy interaction

```
php artisan queue:restart          # plain workers
php artisan horizon:terminate      # Horizon
php artisan horizon:status
```

The restart timestamp must be at or after the deploy. Then prove a payload queued **before** a class
or property change still deserializes: dispatch, stop the worker, change a serialized property,
start the worker, run `queue:work --once`, read `queue:failed`. `__PHP_Incomplete_Class`, a typed
property error, or `ModelNotFoundException` is a deploy defect, and it is a queue of zombies.

Two worker settings change what a `timeout` value means, so record them with the row: Supervisor's
`stopwaitsecs` must exceed the longest job timeout (below it, the job is killed mid-run and re-run,
which is a duplicate), and a worker must be bounded (`--memory=128`, `--max-jobs`, `--max-time`) or
the OOM killer restarts it mid-job. Worker count, Horizon `balance`, and queue order
(`--queue=high,default`; a high-priority queue appended after `default` is not a priority) are
capacity decisions — `senior-reliability-review` owns those.

## Stop conditions

Stop and report — do not sign off, do not guess — when any of these is true.

1. **`E-MONEY-RETRY` on a live path.** A money job that can retry without a durable guard. Fix the
   guard or set `tries: 1` with a dead-letter owner. Never record `tries: 1` to silence the check
   without deciding who owns the loss.
2. **The idempotency fix is a schema change.** Stop; hand the migration to
   `senior-data-migration-safety` before writing it, then return and cite the DDL.
3. **`E-RETRY-AFTER`.** The connection config must change before the job ships, and changing it is
   a deploy with its own restart. Stop and report the number.
4. **The worker cannot be run** — no worker, no Redis, no MySQL. The affected checks are
   `UNAVAILABLE` with the exact command. `--signoff` will refuse them; that refusal is the answer,
   not a formatting problem to work around.
5. **`queue:flush` is the only drain anyone knows.** Stop: that policy drops work, and the missing
   drain is the finding.
6. **A job's side effect cannot be classified** from the code. Stop and ask the owner. Do not pick
   `state_write` to make the row pass.
7. **`coverage.mode: "repo"` cannot be honestly claimed** — the dispatch surface was not fully
   walked. Narrow the mode and name what was left out.
8. **A `scheduled-task` row has no overlap guard** and the task mutates shared data. Stop: two
   overlapping runs is data corruption, not a warning.
9. **The same class appears twice** with different values. Stop: one of the two rows is wrong, and
   the inventory is the record of which.

## What the gate does not prove

Stated here so no reader over-trusts exit 0: it proves the fields are present, consistent, sourced
to a real file, and that no required check is missing or mislabelled. It cannot prove the values are
true, that `dispatch_sites` is complete, or that a `PASSED` command was ever run. A fabricated
`observed` string passes. The gate makes an unverifiable claim visible; it does not make it true.

## Verification

```powershell
# the gate itself, against its own fixtures: 13 cases, exit 0 when all behave
node <skill>/scripts/check-job-inventory.mjs --self-test

# your inventory
node <skill>/scripts/check-job-inventory.mjs JOB-INVENTORY.json --repo . --signoff
```

## References

- [Laravel Queues](https://laravel.com/docs/11.x/queues) — `tries`, `backoff`, `timeout`, `retry_after`, `failed_jobs`, uniqueness, batches, `queue:restart`.
- [Laravel Horizon](https://laravel.com/docs/11.x/horizon) — supervisors, balancing, metrics, `horizon:terminate`.
- [Laravel task scheduling](https://laravel.com/docs/11.x/scheduling) — `withoutOverlapping`, `onOneServer`, `schedule:list`.

## Sink retention

The job inventory is written under `.work/<YYYY-MM-DD>-<slug>/`. While it is a draft, and until `--signoff` passes, its run is pinned with an empty `.keep` file in the run directory; a signed-off `JOB-INVENTORY.json` is copied into the project tree.
