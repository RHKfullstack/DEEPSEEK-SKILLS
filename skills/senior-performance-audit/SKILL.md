---
name: senior-performance-audit
description: Use when something is slow or expensive, before and after an optimisation, or when a performance claim needs a number. Ships a record the checker rejects when there is no before number, the runs drift in environment, or the claimed gain exceeds what the profile can attribute.
---

# Senior Performance Audit

Measure before changing, find the resource that is actually saturated rather than the one you suspect, and prove the change with the same command that produced the baseline — then prove what it cost elsewhere. A performance claim here is not a paragraph: it is a record file that a checker either accepts or rejects, and it is rejected when the before number is missing, when the two runs were made with different commands or in different environments, when the load generator was busier than the target, when the claim is stated as an average, when the promised gain exceeds what the profile can account for, or when nothing was measured to catch a regression.

Paths below are relative to this skill's base directory (the loader reports it).

## The three artifacts

| Path | What it is | Gate |
|---|---|---|
| `templates/PERF-RECORD.json` | the record: subject, measurement, both runs, the bottleneck, the claim, the trade, the capacity model, the coverage decisions | copy it to your run and fill it; `scripts/check-perf-record.mjs` decides whether it may be cited |
| `templates/PERF-REPORT.md` | the readable half, rendered from the record | every measured number in it must already be in the record |
| `scripts/check-perf-record.mjs` + `scripts/check-perf-record.ps1` | the Class B artifact gate | exits non-zero; the PowerShell file is the CI/pre-commit entry point |

Where the record lives: `.work/<run>/out/perf-record.json` for an audit that stays in the run, or `docs/perf/<iso-date>-<slug>/record.json` and committed when the team keeps performance records in the repo. Never the repository root. `organizer` owns artifact placement; this skill only decides the content.

For a Laravel/PHP + MySQL/Redis or React/Vite target, `stack-php-mysql` supplies the concrete command for each stage; for any other language stack, `stack-index`. Load the matching one before telling yourself a step could not be executed.

## The gate

```powershell
# before the first commit of the change — the pre-change gate
node <base>\scripts\check-perf-record.mjs .work\<run>\out\perf-record.json --stage=baseline

# before any number from this work is cited
node <base>\scripts\check-perf-record.mjs .work\<run>\out\perf-record.json --stage=claim
```

Exit `0` = usable at that stage. Exit `1` = the record is invalid, and each failure prints as `[CODE] field.path: reason`. Exit `2` = the checker itself could not run (bad flag, missing file) — fix the invocation, never the record.

What refusal means: **the claim does not exist yet.** An unfilled copy of the template is refused; so is a baseline record cited as proof of improvement, and so is a record whose numbers contradict each other. Filling a field with a plausible number to get past the gate is falsifying evidence, and the next person will re-run the command.

| Code | Refused because |
|---|---|
| `[VAL]` | a claimed metric has no before value or no after value |
| `[IDENT]` | the two runs differ in command, tool, host class, cpu/memory limit, database version or data state |
| `[GEN]` | the load generator's utilisation is at or above the busiest measured resource — the run measured the client |
| `[TAIL]` | the claim is stated at a mean; a claim must be stated at p90+ or max |
| `[MATH]` | `claim.delta_pct` does not equal the two recorded values |
| `[VERDICT]` | the verdict contradicts the numbers at the declared noise floor (default ±5%, `claim.noise_floor_pct`) |
| `[AMD]` | the promised gain exceeds the share of measured time the changed stack accounts for, and the excess is not itemised in `claim.beyond_bottleneck` |
| `[GUARD]` `[REG]` | fewer than two measured guardrails, or an "improved" verdict with a breached guardrail and no named waiver |
| `[CAP]` `[COV]` | no capacity model, or one of the seven coverage decisions was never made |
| `[EVID]` | an artifact path is missing, empty, or the run's only evidence is a screenshot |
| `[SUBJ]` `[MEAS]` `[KEY]` | a field still says TODO, or a key is misspelled (keys starting with `_` are free-form notes) |
| `[STAGE]` | a `stage: "baseline"` record is cited as proof of improvement |

What the gate **cannot** do, stated so nobody over-trusts it: it cannot tell whether a number is true, it cannot know that `share_pct` came from a real flame graph, and it cannot enforce that the baseline preceded the change — `captured_at` is a declaration. The gate makes a record complete, comparable and self-consistent. Honesty still rests on the artifact paths existing and pointing at the tool's own output, and on a second person being able to re-run the command.

## When this applies

- Something is slow, expensive, or does not scale, and the answer has to be a number.
- A cache, index, denormalisation, pool size or concurrency limit is about to be added or changed.
- A design needs a load envelope, a capacity figure or a cost estimate.
- A p99 regression, a timeout or an out-of-memory event has to be explained.

## When it does not — hand over instead

| The question | The owner |
|---|---|
| reliability under failure, SLOs, error budgets, alerting, overload *policy* | `senior-reliability-review` |
| the CI job that fails a build, the lint/static-analysis barrier | `senior-quality-gate` |
| frame-time percentiles, memory ceiling and the playtest harness of a game build | `game-quality-gate` |
| index shape, key order, schema design | `senior-database-design` |
| migration ordering, locks, reversibility | `senior-data-migration-safety` |
| whether the change is well written | `senior-code-craft` / `senior-code-review` |

This skill supplies the number and the threshold those owners assert. It owns no CI wiring and no index design. Where a phase below reaches into a neighbour's ground, it says so and stops.

## Stage A — Pin the measurement, before touching anything

1. **The operation, exactly**: method, path, parameters, identity, tenant, page depth. "The orders page" is not an operation; `GET /orders?limit=50, authenticated, page 1, tenant 7` is.
2. **The load shape — all seven fields are required**, because a missing one is the ambiguity that makes the result unreproducible: concurrency, duration, excluded warm-up, dataset rows, read/write mix, distribution with its hot keys, cache state. "Uniform" is not a distribution; the contended item never appears in a uniform load.
3. **The command, with the output directory as a variable**: `k6 run --summary-export=$RUN/summary.json --out json=$RUN/raw.json load/orders.js`, where `$RUN` is that run's own directory. The string must be byte-identical for the after run, and `[IDENT]` compares it — so the output path has to be a variable before the first run, not after.
4. **Metrics with a target and a direction, fixed before the first run.** The target comes from the owner's SLO, the contract or the incident ticket — never from this skill, and never chosen after seeing the baseline. If nobody can state the percentile and the number, that is stop condition 3.
5. **At least two guardrails, one of them not the claimed metric**, because a change that improves its own metric and nothing else is the exception, not the rule. Usual set: error rate, a write-path percentile, memory RSS, cost per thousand requests.
6. **The environment, all five fields**: host or instance class, CPU limit, memory limit, exact database version, data state (cold/warm/steady). These are the fields `[IDENT]` compares, so guessing now is caught later.
7. **Gate**: `--stage=baseline` exits 0 on the baseline run. That is this skill's version of "measure before changing" — not a reminder, a check.

## Stage B — Baseline

1. Run the command, save the tool's **own output file**, not a screenshot of the summary. `[EVID]` refuses a run whose only artifact is an image.
2. Record the generator's own peak CPU in `load_generator.utilisation_pct`. `[GEN]` refuses a run where the generator is busier than the busiest measured resource — that run measured the load client.
3. Build the USE table in `runs.baseline.use` with at least three distinct resources including CPU. Each row is utilisation, saturation, errors. Saturation is a queue, a wait or a throttle — `none` is a value, `unknown` is not.
4. Reproduce the real distribution and the real dataset size. A tiny dataset keeps everything in cache and hides the I/O path; a uniform load hides the hot key.
5. Run long enough to exclude the warm-up, and keep the cache state identical between the runs. `[IDENT]` compares the `data_state` you wrote down; it cannot tell whether you actually kept it, so that promise is still yours.
6. Record the values you will later claim, at the percentiles you declared, plus p50 and p99 for context.

## Stage C — USE the resources, then pick one

For every resource, utilisation, saturation and errors ([The USE Method](https://www.brendangregg.com/usemethod.html)). Separate time **on** a resource from time **waiting** for it, because that decides whether the answer is code or capacity ([TSA Method](https://www.brendangregg.com/tsamethod.html)).

On Linux: `top -H`, `mpstat -P ALL 1 10`, `iostat -x 1`, `ss -s`, `vmstat 1`. When the target is not a Linux box you have a shell on, use the equivalent and record what you actually ran:

| Resource | Windows | Container / managed platform |
|---|---|---|
| CPU | `typeperf "\Processor(_Total)\% Processor Time"`, `Get-Counter` | cgroup v2 `cpu.stat` (`nr_throttled`, `throttled_usec`); v1 `cpu.stat` (`nr_periods`, `nr_throttled`); provider CPU metrics for a managed database |
| memory | `Get-CimInstance Win32_OperatingSystem`, `typeperf "\Memory\Available MBytes"` | cgroup v2 `memory.current` / `memory.peak`; v1 `memory.usage_in_bytes`; OOM-kill counter |
| disk | `typeperf "\PhysicalDisk(*)\Avg. Disk sec/Transfer"` | provider disk latency and IOPS metrics |
| network | `typeperf "\Network Interface(*)\Bytes Total/sec"`, `Get-NetTCPConnection` grouped by `State` | provider bytes/retransmit metrics, load-balancer metrics |
| pool | application pool metrics: active, idle, waiting, queue wait, timeouts | same, plus the database's own connection count |

1. **Flag exactly one saturated resource.** More than one is allowed only with `bottleneck.dependency_order` written out: the first resource in the dependency path is the cause and the rest are downstream. `[BOTL]` refuses a saturated resource that is not a row in `runs.after.use`.
2. A resource you cannot measure gets `saturation: "not measurable here: <why>"` — never `none`. The report's "what was not measured" section carries it, and it is a gap in the evidence, not a pass.
3. Platform counters move between cgroup versions, database engines and provider dashboards. Read the counter off the target before you cite it; do not cite a counter name from this page.

## Stage D — Profile the dominant stack, and bound the claim

1. Capture under load, not on a microbenchmark: `perf record -F 99 -g -p <pid>`, [async-profiler](https://github.com/async-profiler/async-profiler) for the JVM, `py-spy record` for Python, `pprof` for Go. Sample rather than instrument the load path.
2. Render the flame graph ([FlameGraph](https://github.com/brendangregg/FlameGraph)) and read the **widest** frames, not the deepest.
3. Record `dominant_stack` and `share_pct` with its `basis`. A flame graph counts on-CPU samples, so a latency claim needs the stack's share of **wall-clock** time from a thread-state or wait breakdown — otherwise you have profiled the CPU work and are blaming it for the waiting. Set `basis: "wall-clock"` when you have that number, `basis: "on-cpu"` plus `wall_clock_share_pct` when both exist.
4. **The bound is Amdahl's** ([Amdahl's law](https://en.wikipedia.org/wiki/Amdahl%27s_law)): time the profile never attributed to the changed stack cannot have been removed by changing it. `[AMD]` allows a gain up to the wall-clock share plus 10 points, or up to the on-CPU share plus 25 points when no wall-clock share was declared. Those tolerances are this gate's convention, not a law of nature — argue with them, but argue in the record, by itemising the extra work in `claim.beyond_bottleneck` with its own measured share and artifact.
5. If the claim is larger than the share and you cannot itemise the rest, the claim is wrong. Look at waiting time, at the second call site, or at the metric you actually changed — do not adjust the claim's wording to fit.
6. Keep lock contention, GC/allocator pauses and the thread-state breakdown in the same profile artifact. p99 spikes are frequently pauses, not slow statements.

## Stage E — The database work: measure it, do not redesign it

1. `EXPLAIN (ANALYZE, BUFFERS)` on the hot query, at production-like row counts. Read estimated against actual rows, the node types, and buffer hits against reads ([PostgreSQL EXPLAIN](https://www.postgresql.org/docs/current/sql-explain.html), [Using EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html)). A plan that is fine at 10,000 rows and switches to a nested loop at 10 million is the finding.
2. Top queries by total time: `pg_stat_statements` ([docs](https://www.postgresql.org/docs/current/pgstatstatements.html)). **Read the column names off your own version** — they differ before and after PostgreSQL 13 — with `\d pg_stat_statements`; the record must carry the query you actually ran.
3. **Queries per request**: count them from the instrumentation, and record it in `coverage.queries_per_request`. A single fast query issued 1,000 times is invisible to a slow-query log and is the classic regression.
4. Index **shape** is `senior-database-design`'s ground. This stage reports that the hot query reads 2.1M rows to return 40; it does not prescribe the index. Hand that finding over with the plan attached.

## Stage F — Pools, cache correctness, memory growth

1. **Do the pool arithmetic with the numbers in front of you**: pool size × replica count + migration jobs + admin sessions + sidecars, against the database's `max_connections`. Put the three numbers in the report. If the product approaches or exceeds the limit, that is stop condition 6.
2. Record the behaviour at exhaustion: a fast, clear error, or a hang until the request times out. A pool that hangs converts a capacity problem into an outage.
3. Treat the cache as a correctness component first: key design and collision risk, invalidation trigger, TTL rationale. If an authorisation decision is ever served from a shared cache, stop and load `senior-app-security` — that is their ground, and it is a security finding before it is a performance one.
4. Test the invalidation path: write, update, read, confirm the new value is served. Record it in `coverage.cache_invalidation`.
5. Bound the cache — max entries, max memory, eviction policy — and check stampede protection (single-flight, lock, jittered TTL) for hot keys that expire together.
6. Watch memory in steady state with an allocation profiler: `tracemalloc` ([docs](https://docs.python.org/3/library/tracemalloc.html)), a heap diff, `pprof`. Classify the growth as application, pool or client library, and put it in `coverage.allocation`.

## Stage G — Overload, soak, spike, field vitals

Each of `coverage.overload`, `coverage.soak`, `coverage.spike`, `coverage.field_vitals` needs a status: `RUN` with its artifact, `UNAVAILABLE` with the command that would run it, or `NOT_APPLICABLE` with at least 40 characters of reason. `[COV]` refuses a phase with no decision at all; a recorded "not applicable, because the client is a fixed-rate scheduler with no burst source" is evidence, silence is not.

1. **Overload**: run at 2× expected capacity and observe the response — graceful shedding with fast 503s, or queue growth and timeouts ([Handling Overload](https://sre.google/sre-book/handling-overload/)). Record what happened, not what should happen.
2. Retry budgets and jitter belong to `senior-reliability-review`; here you only measure whether an unjittered retry storm turns a brownout into an outage.
3. **Soak**: hours at expected load, sampling RSS, allocation rate, file descriptors, connection count and pool waiters for monotonic growth. State the duration and the sampling interval.
4. **Spike**: multiply traffic sharply and remove it; record the recovery time back to steady-state latency, not just survival.
5. **Field vitals**: for a web frontend, collect LCP, INP and CLS from real users, not only lab numbers ([web.dev vitals](https://web.dev/articles/vitals)). A lab run with [Lighthouse](https://developer.chrome.com/docs/lighthouse/overview) is a regression signal whose CI wiring belongs to `senior-quality-gate`; this skill supplies the metric and the threshold, and a game's frame budget belongs to `game-quality-gate`.

## Stage H — Re-measure, price the trade, state the capacity

1. Re-run the **identical command** in the identical environment with the identical data state. `[IDENT]` compares command, tool, host class, limits, database version and `data_state`; any difference and the delta is an artifact of the setup, not of the change.
2. Record every declared metric's after value, guardrails included. `[MATH]` recomputes `claim.delta_pct` from your two numbers and refuses a claim that does not match them.
3. Set the verdict from the numbers: `improved`, `no_change` or `regressed` at the declared noise floor. If the after value still misses the target, `claim.target_gap` must say by how much and what closes it — an improvement that is still over SLO is a real result, and it is not a pass.
4. **Name the trade.** Write amplification for a read index, staleness for a cache, RSS for speed, cost for throughput. `regressions[]` may be empty only when at least two measured guardrails pass; otherwise "no regressions" is a sentence with nothing behind it. Whoever accepted the trade goes in `accepted_by` — a role, not "the agent".
5. **State the capacity model** in `capacity`: the measured per-instance ceiling, the headroom with one instance down, and the resource that saturates next. A quieter system is not a capacity plan.
6. `--stage=claim` exits 0. Render `templates/PERF-REPORT.md` from the record and check that the report contains no measured number the record does not.

## Stop conditions

Stop and report — do not guess, do not improvise an environment, do not fill the field with a plausible number:

1. **The load generator saturates first** (`[GEN]`). Fix the harness or run less load; do not tune the target from a run that measured the client.
2. **The environment cannot be described in the five fields, or cannot be reproduced.** No production-like dataset, no staging target, no shell on the managed host. The record stays at `--stage=baseline` and the finding *is* the environment. Numbers from an unrelated environment are worse than no numbers.
3. **No target exists.** Nobody can state the percentile and the number. "Faster" is not a target; get it from the owner, the SLO or the incident ticket, in writing, before the first run.
4. **The profile share and the claim disagree and you cannot itemise the rest.** The claim is wrong, not the gate. Re-profile with a wall-clock basis, or withdraw the claim.
5. **A guardrail is breached by the change.** Report the breach and name the owner who accepts it. A waiver written by the person who made the change is not a waiver, and `[GUARD]` refuses the win without one.
6. **The pool arithmetic exceeds the database's `max_connections`.** That is a capacity decision for the owner, not a tuning change.
7. **The plan was only observed at development row counts.** Say so; a plan at 10,000 rows is not evidence about 10 million.
8. **The record cannot pass `--stage=claim` and a field cannot be filled honestly.** The missing field is the finding. `TODO` in the record is a truthful state; an invented number in it is not.
9. **The change is already deployed and no pre-change number exists.** Measure the revert, or label the claim unverifiable. Reconstructing a baseline from memory is fabrication.

## Definition of done

All of these are mechanical, and each names the check that proves it:

- `--stage=baseline` exited 0 **before** the first commit of the change, and `captured_at` is that timestamp.
- `--stage=claim` exits 0 on the final record, and the raw artifact paths in it exist and are the tools' own output.
- Exactly one saturated resource, or `dependency_order` explains the path; the profile names the dominant stack and quantifies it against a stated basis.
- The claim's gain is inside the measured share, or itemised in `beyond_bottleneck` with its own evidence.
- Guardrails were measured before and after; every breach has a named owner in `guardrail_waiver`.
- `regressions[]` names the trade, or two measured guardrails prove there is none.
- `capacity` states the ceiling, the headroom and the next bottleneck.
- All seven coverage keys carry a status; every `UNAVAILABLE` carries the command that would run it.
- The report was rendered from the record, and contains no measured number the record does not.
- Any check that was not executed is `UNAVAILABLE` or `NOT_APPLICABLE` with its reason — never `PASSED`.

## Sink retention

`$RUN` is `.work/<YYYY-MM-DD>-<slug>/`, and profiler output such as `perf data` and `py-spy` output is written under its `raw/`. A record at `stage: baseline` is a paused state: the run is pinned with an empty `.keep` file in the run directory until `--stage=claim` passes.

## Sources

- [Brendan Gregg — The USE Method](https://www.brendangregg.com/usemethod.html) and [The TSA Method](https://www.brendangregg.com/tsamethod.html) — utilisation, saturation, errors per resource; time on a resource against time waiting for it.
- [Brendan Gregg — Flame Graphs](https://www.brendangregg.com/flamegraphs.html) and [FlameGraph](https://github.com/brendangregg/FlameGraph) — reading the widest frames; on-CPU sampling.
- [Amdahl's law](https://en.wikipedia.org/wiki/Amdahl%27s_law) — the bound between the measured share of time and the gain a change can produce.
- [Google SRE — Handling Overload](https://sre.google/sre-book/handling-overload/) and [Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/) — shedding, retry storms, percentile pitfalls.
- [PostgreSQL — EXPLAIN](https://www.postgresql.org/docs/current/sql-explain.html), [Using EXPLAIN](https://www.postgresql.org/docs/current/using-explain.html), [pg_stat_statements](https://www.postgresql.org/docs/current/pgstatstatements.html) — plan inspection, buffer accounting, top queries.
- [Python — cProfile](https://docs.python.org/3/library/profile.html) and [tracemalloc](https://docs.python.org/3/library/tracemalloc.html); [async-profiler](https://github.com/async-profiler/async-profiler).
- [web.dev — Core Web Vitals](https://web.dev/articles/vitals) and [Lighthouse](https://developer.chrome.com/docs/lighthouse/overview) — field metrics, and the lab run as a regression signal.
- [k6](https://k6.io/docs/), [Locust](https://locust.io/), [Vegeta](https://github.com/tsenart/vegeta) — the load tools named in the examples.
