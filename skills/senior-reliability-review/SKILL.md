---
name: senior-reliability-review
description: Use for SLO, alerting and on-call readiness work, when a service is flaky or pages too often, or before and after an incident review. The record must pass the checker at exit 0 - SLI per SLO, a computed error budget, a runbook per alert and an owner per action.
---

# Senior Reliability Review

A reliability review is a **record with arithmetic**, not an essay. The deliverable is
`RELIABILITY-RECORD.json`, and its gate refuses the six ways a reliability practice lies to
itself: an SLO with no SLI, an alert with no runbook, an error budget that does not add up,
a page nobody can act on, a retry that outlives its deadline, and an incident review with no
action and no owner.

> **Stack:** the examples below are the monitoring stack's own query language (Prometheus
> syntax unless the target says otherwise). For Laravel/PHP + MySQL/Redis commands load
> `stack-php-mysql`; for another stack load `stack-index`. The gate itself is Node and needs
> no target runtime.

## The one deliverable

Write `RELIABILITY-RECORD.json` at the run's sink and pass the gate:

```powershell
node <skill>/scripts/check-reliability-record.mjs `
  .work/<run>/out/RELIABILITY-RECORD.json --repo . --signoff
```

`<skill>` is this skill's reported base directory. Exit **0** is the only acceptable result
for sign-off. Exit **1** prints every finding as `CODE  path  message`. Exit **2** is a usage
or JSON error: the record was not judged.

Start from `templates/reliability-record.json` and fill it against
`templates/RELIABILITY-GUIDE.md`, which states the legal value per field and the code that
refuses it. The scaffold is itself refused: its `<...>` values fail `E-PLACEHOLDER`, so an
unfilled copy cannot reach a report.

**A written review without this file is not a review of this domain.** No paragraph, however
accurate, survives `--signoff`.

## When this applies

- An SLI, SLO, error budget, alert rule, dashboard, runbook or on-call rotation is added,
  changed or reviewed.
- A service is flaky, pages too often, or the same incident recurs.
- A retry, timeout, circuit breaker, bulkhead or degraded mode is being designed.
- An incident review, timeline or action-item register is written, reviewed or closed.
- Someone says "the SLO is 99.9%" or "we have alerts" without a measurement, an owner, or a
  consequence.

## When it does not -- and who owns it

| Not this skill | Owner |
|---|---|
| Queue mechanics: workers, `retry_after`, Horizon, `failed_jobs`, cron overlap | `senior-background-jobs` |
| The deploy go/no-go decision, rollback plan, launch checklist | `senior-release-gate` |
| Profiling latency or throughput under load, capacity planning by measurement | `senior-performance-audit` |
| Whether the test suite proves the change | `senior-test-adequacy` |
| Schema, keys, indexes | `senior-database-design` |
| Auth, PII, tenant boundaries; the security incident lifecycle | `senior-app-security` / `senior-system-hardening` |
| Trust boundaries and STRIDE | `senior-threat-model` |
| The overall done/ship evidence block | `project-quality-chain` |
| A general audit of an existing branch or repository | `senior-work-audit` |

The delta this file keeps, stated so the boundary is not re-argued: **the reliability record**.
Queue depth, consumer lag and job failure rate are inputs to an SLI, but this file does not
choose `retry_after` or worker counts. A deploy's go/no-go belongs to `senior-release-gate`;
this file records the SLO state and the burn-rate delta that decision consumes. One event is
not run through two incompatible processes: the security incident path owns containment, this
record owns the user-facing SLO consequence.

## The six refusals

Every row is decidable from the record alone. That is why the record exists.

| Refused | Code | Rule |
|---|---|---|
| An SLO with no SLI | `E-SLO-NO-SLI` | `sli_id` must resolve to `slis[]`. A target with no measurement is a wish. |
| An alert with no runbook | `E-ALERT-RUNBOOK` | Every alert names a runbook file or a walked-through URL. An alert without a runbook is an interruption, not an alert. |
| An error budget that does not add up | `E-BUDGET-ARITH` | The checker recomputes `(1 - target) x window` in the SLO's own unit. `40.32` minutes is not `40`. |
| An incident review with no action and no owner | `E-INCIDENT-ACTION`, `E-ACTION-OWNER` | At least one action item, each with a named person, a due date, a tracker and, when closed, verification. |
| A retry that outlives the caller | `E-DEADLINE`, `E-RETRY-NONIDEMPOTENT`, `E-CONTAINMENT` | Worst-case attempts x timeout + backoff must fit the deadline; a retried call is idempotent and contained. |
| A cause-based page with no user evidence | `E-CAUSE-PAGE` | CPU, memory and disk go to a ticket unless the record shows they precede a user-visible failure. |

## Status and verdict vocabulary

Every check that was not executed is `PLANNED` (not run yet) or `UNAVAILABLE` (cannot run
here), never `PASSED`. The record's `sources[]` carries that status; `--signoff` refuses any
source that is not `PASSED`.

The verdict is about the service, not about the record's completeness. The checker refuses a
verdict its own content does not support:

| Verdict | Means |
|---|---|
| `PASS` | Every source executed, no carried risk, trace and log correlated, page load and cardinality measured, one drill paged, no overdue action, no exhausted budget. |
| `CONDITIONAL` | The record is complete and at least one risk or unexecuted check is named with an owner. This is the honest verdict for a real review. |
| `FAIL` | At least one blocking risk: the service does not meet the bar and the record says which item blocks it. |

## Phase 1 -- SLIs from the user's experience

Name the user-visible operation, not the endpoint: checkout, search, publish, order
fulfilment. Each operation gets at least one SLI, and each SLI gets at least one SLO
(`E-SLI-WITHOUT-SLO`).

For each `slis[]` row:

1. `type` is one of `availability`, `latency`, `correctness`, `freshness`, `durability`,
   `throughput`. Availability is good requests over valid requests; latency is the
   proportion below a threshold; freshness is data age; correctness is the right result.
2. `source` is the exact metric name and query, or the exact log query. "Application logs"
   is not a source.
3. `measurement_point` records where it is measured: `client`, `edge`, `app`, `synthetic`,
   `pipeline`. Measure availability at the closest point to the user that is instrumented;
   a load-balancer-only measurement misses client failures, DNS and the CDN.
4. `gap_detection` states how an outage of the measurement pipeline itself becomes a page.
   A silent gap in a series reads as zero errors.
5. `async: true` for a batch or consumer path. When `coverage.async_work` is true, at least
   one SLI must be asynchronous (`E-ASYNC-COVERAGE`).
6. A `freshness` SLI also names `lag_from` (source timestamp or commit time) and
   `threshold` (for example `60s`). "Fresh" without a clock origin is not measurable.

**EVIDENCE:** `slis[]` in the record, checked by
`node <skill>/scripts/check-reliability-record.mjs <record.json> --repo . --signoff` (exit 0).

## Phase 2 -- The SLO and the error budget

1. `target` is a fraction strictly between 0 and 1, with `window_days` in the same units as
   the SLI. `99.9` is refused; `0.999` is correct.
2. `baseline` records the measured availability that justifies the target. A target above
   the baseline is `E-TARGET-ABOVE-BASELINE`: it is a permanent, meaningless burn.
3. Compute the budget in the SLO's own basis:
   - time: `allowed_bad_minutes = (1 - target) * window_days * 1440`.
     A 99.9% target over 28 days allows `0.001 * 40320 = 40.32` minutes.
   - events: `allowed_bad_events = (1 - target) * valid_events`.
     A 99% target over 1,000,000 valid events allows 10,000.
   `observed_bad_*` is what the window actually burned. Over the budget requires a carried
   risk `budget-exhausted:<slo id>` and forbids `PASS`.
4. `policy.owner` is a named person or role. `thresholds` are strictly ascending and must
   reach 100%. At 100% the decision changes behaviour: a freeze, a redirect to reliability
   work, an escalation. "Monitor" is refused.
5. `policy.last_invoked` is the date the policy was actually used, or `null` with
   `proven: false`. An unproven policy is a risk (`error-budget-policy-unproven:<slo id>`),
   not a footnote. A policy that has never fired is the most common form of SLO theatre.

**EVIDENCE:** `slos[]` with `baseline`, `allowed_bad_*`, `observed_bad_*` and `policy`, checked
by `node <skill>/scripts/check-reliability-record.mjs <record.json> --repo . --signoff` (exit 0).

## Phase 3 -- Alerting: symptom, actionability, load

1. Enumerate the deployed rules. On a Prometheus Operator cluster, `kubectl get
   prometheusrule -A -o yaml`; on a plain Prometheus, read the actual rule files. If the
   deployed configuration cannot be read, the sources are `UNAVAILABLE` and the verdict
   cannot be `PASS`.
2. Classify each alert `kind`: `symptom` (the user is affected) or `cause` (a resource is
   hot). A cause alert may be a ticket; a cause alert that pages needs
   `cause_precedes_failure` with the observed evidence, or it is `E-CAUSE-PAGE`.
3. Every page alert, and every ticket tied to an SLO, carries `detection`. The default is
   multi-window, multi-burn-rate: `method: "burn-rate"`, a `burn_rate`, and at least two
   distinct windows (`5m` and `1h` for a fast burn; `6h` and `3d` for a slow one). A
   single-window threshold page needs a measured baseline and the user-visible symptom it
   stands for.
4. `severity` is `page`, `ticket` or `info`; every alert has a named owner and a runbook.
5. The runbook is a file with `## Steps`, `## Escalation`, and at least two literal commands
   in fenced blocks; start from `templates/runbook.md`. "Investigate the issue" and `ask the
   team` are refused. Record who walked it through and when; a runbook nobody has walked is
   `runbook-unwalked:<alert id>`.
6. `verified.series` distinguishes three facts: `present` (the referenced series returned
   data), `missing` (the alert can never fire), `unchecked` (nobody queried it). `promtool
   check rules` validates syntax only; it does not prove a series exists. `missing` requires
   `unfireable-alert:<alert id>`; `unchecked` requires `alert-unverified:<alert id>`.
7. Measure page load: `pages_per_week`, the source, and the rotation's own
   `ceiling_per_week`. There is no universal number; the owner sets it. More pages than the
   ceiling requires `page-load-over-ceiling`. Unmeasured load requires
   `page-load-unmeasured`.
8. Every SLO needs at least one alert that references it (`E-SLO-UNALERTED`). An SLO with no
   notification is a dashboard decoration.

**EVIDENCE:** `alerting` in the record, the runbook files it cites, and
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 3 -- Alerting: symptom, actionability, load".
The page-load number carries the analytics export as its source.

## Phase 4 -- Traces, sampling and log correlation

1. Capture a real trace: a 32-hex W3C trace id, at least one asynchronous span (producer and
   consumer across the queue, not just the HTTP boundary), and the date it was captured.
2. Sending a `traceparent` header proves a request was made, not that a trace was stored.
   Retrieve the trace from the backend (`GET /api/traces/<trace-id>` on Jaeger, or the
   equivalent) and record that lookup as the source. If the backend is unreachable, the trace
   is `PLANNED`, not `PASSED`.
3. `sampling.mode` is `head`, `parent-based`, `tail`, `error-biased` or `always-on`. If the
   policy discards error traces (`error_samples_retained: false`), record
   `sampling-discards-errors`. Head sampling at a low rate is wrong for the incident you are
   in.
4. `log_correlation.field` names the structured field carrying the trace id, and `sample`
   is one real log line containing it. The checker refuses a sample that does not contain
   the captured id (`E-LOG-CORRELATION`).

**EVIDENCE:** `telemetry` in the record, the trace lookup command and the log sample, checked
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 4 -- Traces, sampling and log correlation".

## Phase 5 -- Dashboards and cardinality

1. One dashboard answers "is it broken?" within a minute: `latency`, `traffic`, `errors`,
   `saturation`, plus the saturation of the first bottleneck. `signals` must contain all
   four (`E-DASHBOARD-SIGNAL`).
2. A `business_signal` is present: completed checkouts, paid orders, published jobs. A green
   `/health` while checkout fails is the classic blind spot.
3. Measure cardinality: on Prometheus, `curl -s <prometheus>/api/v1/status/tsdb` and read
   `seriesCountByMetricName`. `top_series` records the biggest counts; `unbounded_labels`
   names user ids, request ids, session ids, full URLs, error text or per-tenant labels. Each
   unbounded label needs `unbounded-label:<label>`; unmeasured cardinality needs
   `cardinality-unmeasured`.
4. `retention.window_days` covers the longest SLO window; cite the monitoring
   configuration as its source. A shorter window is `E-RETENTION`, because the data is gone
   before the budget can be reviewed.

**EVIDENCE:** `dashboards` and `cardinality` in the record, the dashboard URL and the TSDB
response, checked by `node <skill>/scripts/check-reliability-record.mjs <record.json> --repo . --signoff` (exit 0).

## Phase 6 -- Dependencies: timeout, retry, breaker, degraded mode

One `dependencies[]` row per outbound dependency, because this is where reliability is won or
lost. The checker computes the worst case:

```
worst_case_ms = max_attempts * timeout_ms + sum(backoff_ms[0 .. max_attempts-2])
```

1. `timeout_ms` is the call timeout and `deadline_ms` is the caller's total budget. The
   worst case must fit the deadline (`E-DEADLINE`). Example: 2 attempts at 800ms with a
   200ms backoff is 1800ms, which fits a 2500ms deadline; a third attempt with 200ms and
   400ms backoffs is 3000ms and is refused.
2. Retries are legal only on an idempotent call (`E-RETRY-NONIDEMPOTENT`). A retry multiplies
   load; name its containment (`breaker`, `bulkhead`, `queue`, `rate-limit`), or do not
   retry (`E-CONTAINMENT`).
3. A user-facing dependency names its `degraded_mode`: what the user sees while it is
   failing (cached names, pending payment, hidden recommendations) and when that path was
   verified. "Returns 500" is not a degraded mode. An unverified mode requires
   `degraded-mode-unverified:<name>`.
4. Queue mechanics behind a dependency -- worker count, `retry_after`, Horizon, cron
   overlap -- are `senior-background-jobs`' work. This row records the promise at the
   service boundary; the sibling records how the queue implements it.

**EVIDENCE:** `dependencies[]` in the record, each row's call site and runbook or config,
checked by `node <skill>/scripts/check-reliability-record.mjs <record.json> --repo . --signoff` (exit 0).

## Phase 7 -- Incident review: action, not narrative

1. `trigger` is the proximate trigger; `contributing_causes` are systemic and must not all
   blame a person (`E-BLAME`). "Human error" is where the analysis starts, not where it
   stops.
2. Every incident has at least one `action_item` with a named owner, a due date and a
   tracker (`E-INCIDENT-ACTION`, `E-ACTION-OWNER`). "The team will look into it" is refused.
3. A closed action carries `closed_at` and a `verification`: the test that fails on the old
   behaviour, or the failure re-injected and the guard observed. "Reviewed" is not
   verification.
4. `incident_metrics` is computed from the incident rows: closed, open, and open with
   `due_on` before `reviewed_at`. The checker recomputes them and refuses a mismatch
   (`E-METRICS`). The closure rate and the age of open items are the process's real state.
5. `postmortem_ref` points to the reviewed document (`templates/incident-review.md`). A
   review that lives only in chat is not reviewable.

**EVIDENCE:** `incidents[]`, `incident_metrics`, the postmortem file and
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 7 -- Incident review: action, not narrative".

## Phase 8 -- Drill the alert, then package the verdict

1. A page alert is untested until it has paged: inject the failure in staging or run a game
   day, and record `drills[]` with the alert, the outcome, the time to page and the source.
   Without one paged drill the record needs `drill-missing` and cannot be `PASS`.
2. Walk the runbook with someone who did not write it; record `walked_through_by` and
   `walked_through_at` on the alert's runbook.
3. Re-read the record as a whole and set `verdict`. If the content and the verdict disagree,
   the checker refuses it (`E-VERDICT-*`); fix the record, not the checker.
4. Run the gate with `--signoff`. A `PLANNED` or `UNAVAILABLE` source is refused there; that
   refusal is the answer, not a formatting step to work around.
5. Report the verdict and the carried risks verbatim. Do not translate a `CONDITIONAL` into
   "done".

**EVIDENCE:** `drills[]`, the runbook walk fields, and
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 8 -- Drill the alert, then package the verdict".

## Stop conditions

Stop and report -- do not sign off, do not guess -- when any of these is true.

1. **The alert rules cannot be enumerated** (no cluster access, no deployed config). Record
   the source `UNAVAILABLE`; the verdict cannot be `PASS`. "I reviewed the alerts" without
   the deployed rules is the defect, not the finding.
2. **An SLO has no SLI, or the target is above the measured baseline.** Stop and fix the SLO
   with the owner; do not lower the target to make the record pass.
3. **The budget arithmetic cannot be reconciled** to the target and window. One of the three
   numbers is wrong; stop until it is not.
4. **An alert has no runbook, no owner, or a page alert has never fired or been drilled.**
   Write the runbook, name the owner, or record it as a blocking risk. Do not file the alert
   as covered.
5. **A retry is non-idempotent or its worst case exceeds the deadline.** This is a
   production incident waiting for load; it is a blocking risk and does not ship.
6. **A user-facing dependency has no degraded mode.** Stop: the first dependency outage is
   the design review, and it is too late then.
7. **The trace backend or log store is unreachable.** Mark the check `PLANNED`; never write a
   trace id you did not retrieve.
8. **An incident action item has no owner or no due date.** The review is a narrative until
   the action has both; `FAIL`, not `CONDITIONAL`.
9. **The record still contains `<...>`, `TODO`, `TBD` or an unknown value.** Exit 1 is the
   answer. Fill it or delete the claim; do not loosen the checker.
10. **The verdict and the content disagree.** The checker refuses it; that is the gate doing
    its job, not an obstacle.

## What the gate does not prove

Stated so nobody over-trusts exit 0: it proves the fields exist, the arithmetic reconciles,
the cross-references resolve, the runbook files are structurally usable, and every unproven
item is named in the risk register. It cannot prove a value is true, that a metric series
exists, that a drill actually happened, that an owner accepted a risk, or that a cited URL is
reachable. A fabricated `PASSED` line passes. The gate makes an unverifiable claim specific
and reviewable; it does not make it true.

## Definition of done

- The record exists at the named path and exits **0** under `--signoff`.
- Every SLO maps to an SLI and its budget arithmetic reconciles.
- Every alert has an owner, a runbook with literal commands, and a verified series state.
- Every user-facing dependency has a timeout, a retry rule, a containment and a verified
  degraded mode.
- Every incident action has an owner and a due date; `incident_metrics` match the rows.
- The verdict is stated plainly, with the carried risks and their owners.

The done/ship evidence block itself belongs to `project-quality-chain`; the deploy decision
belongs to `senior-release-gate`. This file supplies the reliability evidence they consume.

## Verification

```powershell
# the gate against its own fixtures: 25 cases, exit 0 when all behave
node <skill>/scripts/check-reliability-record.mjs --self-test

# your record
node <skill>/scripts/check-reliability-record.mjs <record.json> --repo . --signoff
```

## References

- [Google SRE Book -- Service Level Objectives](https://sre.google/sre-book/service-level-objectives/) -- SLI/SLO/error-budget definitions and selection rules.
- [Google SRE Workbook -- Alerting on SLOs](https://sre.google/workbook/alerting-on-slos/) -- multi-window, multi-burn-rate alerting.
- [Google SRE Book -- Being On-Call](https://sre.google/sre-book/being-on-call/) -- on-call load and alert-quality expectations.
- [Google SRE Book -- Monitoring Distributed Systems](https://sre.google/sre-book/monitoring-distributed-systems/) -- the four golden signals and percentile pitfalls.
- [Google SRE Book -- Postmortem Culture](https://sre.google/sre-book/postmortem-culture/) and the [SRE Workbook chapter](https://sre.google/workbook/postmortem-culture/) -- trigger vs cause, blamelessness, and follow-through.
- [OpenTelemetry -- Observability Primer](https://opentelemetry.io/docs/concepts/observability-primer/), [Traces](https://opentelemetry.io/docs/concepts/signals/traces/), and [Sampling](https://opentelemetry.io/docs/concepts/sampling/) -- signal model, span semantics, and sampling policy.
- [OpenTelemetry specification](https://opentelemetry.io/docs/specs/otel/) -- semantic conventions for correlated fields.
- [PagerDuty Postmortems](https://postmortems.pagerduty.com/) and [PagerDuty Incident Response](https://response.pagerduty.com/) -- the public corpus and the response process.
- [NIST SP 800-61r3](https://csrc.nist.gov/pubs/sp/800/61/r3/final) -- incident response recommendations to reconcile with the SRE process.

## Sink retention

The record lives at `.work/<YYYY-MM-DD>-<slug>/`. A signed-off record is copied into the project tree, or its run is pinned with an empty `.keep` file in the run directory, and the captures it cites are project paths.
