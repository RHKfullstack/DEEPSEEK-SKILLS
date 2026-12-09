# JOB-INVENTORY field contract

Every field below is required. A missing key, a blank string, or one of the
sentinels `TODO` `TBD` `TBA` `unknown` `FIXME` `XXX` `???` `n/a` `na` `-` is
refused with `E-TODO`. There is no optional field, because every omission in
this domain is a job nobody can be held to.

Copy `job-inventory.json`, fill it, then:

```
node scripts/check-job-inventory.mjs JOB-INVENTORY.json --repo . --signoff
```

Exit `0` is the only acceptable result for sign-off. Exit `1` lists every
finding with its code and the JSON path.

## `audit` — measured once per review

| Field | Legal value | Refused when |
|---|---|---|
| `repo` | the project root you reviewed | blank or a sentinel |
| `date` | `YYYY-MM-DD` | not ISO-8601 |
| `stack` | the actual versions, or `unverified` with the reason | blank |
| `coverage.mode` | `repo` \| `subsystem` \| `feature` | anything else |
| `coverage.out_of_scope` | `null` when mode is `repo`; otherwise a path or class list | `repo` mode with a non-null value, or a narrowed mode whose value names no path and no class (`E-COVERAGE`) |
| `coverage.dispatch_sites[]` | every dispatch site: `file`, `line`, `dispatches` (FQCN) | empty list; in `repo` mode, a `dispatches` with no row in `jobs[]` (`E-COVERAGE-GAP`) |
| `connections[].name` | the `queue.connections` key | missing; declared twice (`E-DUPLICATE`) |
| `connections[].retry_after` | positive integer seconds, read from config | missing or non-positive |
| `connections[].after_commit` | `true` \| `false` | missing — an unknown value is not a pass |
| `connections[].redis_queue_loss_risk` | `true` \| `false` | missing. `true` is allowed; it becomes a finding with an owner, not a silent pass |
| `connections[].evidence` | `path:line` you read | blank |
| `failed_jobs_policy.drain` | the commands, e.g. `queue:retry all` / `queue:forget <uuid>` | blank (`E-DRAIN`); `queue:flush` unless the string says it is not used (`E-DRAIN`) |
| `failed_jobs_policy.prune_hours` | positive integer | missing. `forever` is not a retention policy |
| `failed_jobs_policy.alert` | the signal and who receives it | blank |
| `failed_jobs_policy.drops_work` | `false` | `true` (`E-DROPS-WORK`) — this is the review's whole purpose |
| `failed_jobs_policy.evidence` | where drain, prune and alert are defined | blank |
| `schedule.cron_installed` | `true` \| `false` from the host entry | missing |
| `schedule.shared_cache` | `true` \| `false` | missing |
| `schedule.cache_driver` | the driver name | blank |
| `schedule.evidence` | `schedule:list` output and the crontab line | blank |
| `redeploy.restart_after_deploy` | `true` \| `false` | missing |
| `redeploy.payload_compat_proven` | `true` \| `false` | missing |
| `redeploy.evidence` | the deploy hook and the restart timestamp | blank |

## `audit.checks[]` — one record per probe

Required at the root: `C-DISPATCH`, `C-CONN`, `C-AFTER-COMMIT`, `C-RETRY-SHAPE`,
`C-PERMANENT`, `C-FAILED-DRAIN`, `C-SCHEDULE`, `C-RESTART`, `C-PAYLOAD`,
`C-QUEUE-HEALTH`, `C-REDIS-LOSS`. A missing one is `E-MISSING-CHECK`: the field
it proves is unproven.

| Field | Legal value | Refused when |
|---|---|---|
| `id` | one of the check ids | unknown id is allowed but proves nothing; a required id that is absent is refused |
| `status` | `PASSED` \| `PLANNED` \| `UNAVAILABLE` \| `FAILED` | `FAILED` is refused outright (`E-FAILED-CHECK`) — a failing check is a finding, not a line in a report |
| `command` | the exact command you ran, or the exact command that is missing | blank on any status (`E-UNVERIFIED-PASS`) |
| `observed` | what the command printed | blank on `PASSED` (`E-UNVERIFIED-PASS`) — a result with no output is an assertion |
| `reason` | why it could not run | blank on `UNAVAILABLE` |

`PLANNED` and `UNAVAILABLE` are honest labels, not passes. They are allowed in a
draft, and `--signoff` refuses every one of them. Label a check `UNAVAILABLE`
only with a `reason` and a `command` someone can run later.

## `jobs[]` — one row per async unit

Required on every row: `C-WORKER`. Also `C-IDEMPOTENCY` when `side_effect` is
not `none`, and `C-UNIQUE` when `uniqueness.mechanism` is not `none`.

| Field | Legal value | Refused when |
|---|---|---|
| `class` | the FQCN | missing; the same class twice (`E-DUPLICATE`) |
| `file` | path under the project root | missing (`E-TODO`); with `--repo`, absent from the tree or not containing the class (`E-SOURCE`) |
| `line` | positive integer | past the end of `file` (`E-SOURCE`) |
| `kind` | `job` \| `listener` \| `notification` \| `broadcast` \| `command` \| `scheduled-task` \| `batch-member` | anything else |
| `queue` | `connection:queue` | no colon; or a connection not declared in `audit.connections` |
| `timeout` | positive integer seconds | `0` or missing (`E-NO-TIMEOUT`); `>=` its connection's `retry_after` (`E-RETRY-AFTER`) |
| `tries` | positive integer, `1` = no retry | missing |
| `backoff` | `null` when `tries` is `1`; otherwise a positive integer or a non-empty array of them | a retrying job with `null` (`E-BACKOFF`), or a non-null value on a `tries: 1` job |
| `side_effect` | `money` \| `email` \| `webhook` \| `file` \| `external_api` \| `state_write` \| `none` | anything else. This field is what selects the idempotency bar |
| `idempotency.mechanism` | `unique_index` \| `first_or_create` \| `update_or_create` \| `lock` \| `cache_lock` \| `none` | `none` or blank evidence while `side_effect` is not `none` (`E-NO-IDEMPOTENCY`) |
| `idempotency.evidence` | the unique-index DDL, or the `file:line` of the guard | blank (`E-NO-IDEMPOTENCY`) |
| `uniqueness.mechanism` | `should_be_unique` \| `without_overlapping` \| `rate_limited` \| `none` | on a `scheduled-task`, `none` or `rate_limited` (`E-CRON-OVERLAP`) |
| `uniqueness.lock_seconds` | positive integer, or `null` when mechanism is `none` | missing on a mechanism that needs it; on a `scheduled-task`, `<=` the job `timeout` (`E-CRON-OVERLAP`) |
| `failure_action` | `retry` \| `fail_fast` \| `dead_letter` \| `alert` \| `drop` | `drop` (`E-DROPS-WORK`) |
| `failure_handler` | `true` \| `false` | `false` on a `tries: 1` job with a side effect (`E-NO-FAILURE-PATH`) |
| `owner` | a person or team | blank (`E-NO-OWNER`); a sentinel (`E-TODO`) |
| `evidence[]` | check records, same contract as above | empty |

## The two rules that are not field checks

**`E-MONEY-RETRY`** — a `money` side effect with `tries > 1` must carry one of
`unique_index`, `first_or_create`, `update_or_create`, `lock`. `cache_lock` is
excluded on purpose: a cache lock expires, and an expired lock on a charge is a
duplicate charge.

**`E-COVERAGE-GAP`** — in `repo` mode, every `dispatch_sites[].dispatches` must
appear as a `class` in `jobs[]`. This is the rule that stops an inventory listing
only the jobs that happened to be noticed.

## What the gate does not prove

- That the values are true. It proves they are present, consistent, sourced to a
  real file, and that no required check is missing or unlabelled. A row that
  claims `PASSED` with a fabricated `observed` string will pass.
- That `dispatch_sites` is complete. It checks that every listed site is
  covered. The completeness of the list is the review's own claim and the reason
  `coverage.mode` has to be stated.
- That `audit.checks[].command` was ever run.
- Anything about the Redis process, the worker process, or the host. Those are
  observations the review records; the gate only refuses an unlabelled one.
