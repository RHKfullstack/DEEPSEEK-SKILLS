# RELIABILITY-RECORD field guide

This file states the legal value for every field and what the checker refuses. It ships
beside `templates/reliability-record.json`; copy the scaffold, fill every `<...>` value,
and run the checker until it exits 0. The checker is the authority; this guide explains it.

## Command and exit codes

```powershell
node <skill>/scripts/check-reliability-record.mjs <record.json> --repo <repo-root> [--signoff] [--json]
```

- `<skill>` is this skill's reported base directory; `--repo` is the repository the
  record cites (default: the current directory).
- **0** accepted. **1** refused: one line per finding, `CODE  path  message`.
- **2** usage or JSON error: the record was not judged.

`--signoff` adds `E-SIGNOFF` for every source whose status is not `PASSED`. Without it,
a draft may carry `PLANNED`/`UNAVAILABLE` sources. A record produced without `--signoff` is
a draft; do not report it as a signed-off review.

## Coverage

| Field | Legal value | Refused |
|---|---|---|
| `coverage.mode` | `repo`, `subsystem`, `feature` | anything else; `repo` with a non-empty `excluded` |
| `coverage.included` | one or more paths or user-visible features | empty |
| `coverage.excluded` | what the review left out | empty when `mode` is not `repo` (`E-COVERAGE`) |
| `coverage.async_work` | boolean | a true value with no `slis[].async: true` (`E-ASYNC-COVERAGE`) |

## Sources and sourcing

Every claim section carries a `source_id` that must resolve to `sources[]`.

| Field | Legal value | Refused |
|---|---|---|
| `sources[].id` | unique short id | duplicate (`E-DUPLICATE-ID`) |
| `sources[].kind` | `file`, `url`, `command` | anything else |
| `sources[].ref` | repo-relative path, `https://` URL, or a literal command | empty; a file path outside the repo (`E-PATH-ESCAPE`) or missing on disk (`E-SOURCE-MISSING`) |
| `sources[].observed_at` | `YYYY-MM-DD` | a date that does not exist |
| `sources[].status` | `PASSED`, `PLANNED`, `UNAVAILABLE` | anything else; `--signoff` refuses any source that is not `PASSED` |

`PASSED` means the command ran or the file was read, and the output is what the record
says. `PLANNED` means it has not run yet. `UNAVAILABLE` means it cannot run here. The two
are different; an unavailable check is not a planned one.

## SLIs -- `slis[]`

| Field | Legal value | Refused |
|---|---|---|
| `id` | unique | duplicate |
| `operation` | the user-visible operation, e.g. `checkout`, `order fulfilment` | fewer than 3 characters |
| `type` | `availability`, `latency`, `correctness`, `freshness`, `durability`, `throughput` | anything else |
| `source` | the metric name and query, or the exact log query | fewer than 8 characters |
| `measurement_point` | `client`, `edge`, `app`, `synthetic`, `pipeline` | anything else |
| `window_days` | positive number | zero or negative |
| `gap_detection` | how a gap in this series becomes a page | fewer than 8 characters |
| `source_id` | resolves | `E-SOURCE-REF` |
| `async` | boolean | a non-boolean |
| `lag_from`, `threshold` | required only when `type` is `freshness`; `threshold` is a duration such as `60s` | missing on a freshness SLI |

An SLI with no SLO is refused (`E-SLI-WITHOUT-SLO`): instrumentation is not a review.

## SLOs -- `slos[]`

| Field | Legal value | Refused |
|---|---|---|
| `sli_id` | resolves to `slis[]` | `E-SLO-NO-SLI` |
| `target` | a fraction strictly between 0 and 1 | `0.999` is legal, `99.9` and `1.0` are not |
| `basis` | `time` or `events` | anything else |
| `window_days` | positive number | zero |
| `baseline.availability` | measured availability as a fraction | a target above the baseline (`E-TARGET-ABOVE-BASELINE`) |
| `source_id` | resolves | `E-SOURCE-REF` |

### Budget arithmetic

The checker recomputes the budget and refuses a record that does not add up.

- **time basis**: `allowed_bad_minutes = (1 - target) * window_days * 1440`.
  A 99.9% target over 28 days allows `0.001 * 40320 = 40.32` minutes.
- **events basis**: `allowed_bad_events = (1 - target) * valid_events`.
  A 99% target over 1,000,000 valid events allows `10,000`.

`observed_bad_*` is what the window actually burned. `observed / allowed > 1` requires a
carried risk `budget-exhausted:<slo id>` and forbids `verdict: PASS` (`E-BUDGET-EXHAUSTED`).

### Error-budget policy -- `slos[].policy`

| Field | Legal value | Refused |
|---|---|---|
| `owner` | a named person or role | empty |
| `thresholds` | strictly ascending `consumed_percent` values; must include 100 | descending; no 100% row (`E-POLICY`) |
| `thresholds[].decision` | what changes at that consumption | fewer than 5 characters; at 100% a no-op such as `monitor` or `no action` (`E-POLICY`) |
| `last_invoked` | `YYYY-MM-DD` or `null`; the field must exist | missing; after `reviewed_at` |
| `proven` | boolean; true only with `last_invoked` | contradiction (`E-POLICY`); `proven: false` needs risk `error-budget-policy-unproven:<slo id>` |

## Alerting -- `alerting`

### Page load

`page_load.measured` is boolean. When true, `pages_per_week`, `ceiling_per_week` (the
owner's number, not a universal one) and `source` are required. When false, the record
needs risk `page-load-unmeasured`. Observed above ceiling needs risk
`page-load-over-ceiling`; the ceiling is the rotation's, not the checker's.

### Alerts

| Field | Legal value | Refused |
|---|---|---|
| `kind` | `symptom` or `cause` | anything else |
| `severity` | `page`, `ticket`, `info` | anything else |
| `owner` | a person or rotation | a placeholder such as `team` (`E-ALERT-OWNER`) |
| `expression` | the deployed expression | fewer than 6 characters |
| `for` | duration such as `2m` | another format |
| `slo_id` | an SLO id or `null` | an id that does not resolve (`E-SLO-NO-SLI`) |
| `detection` | required for a page alert or any alert tied to an SLO | missing (`E-DETECTION`) |
| `detection.method` | `burn-rate` or `threshold` | anything else |
| `detection.windows` | at least two distinct durations for a burn-rate alert | one window; duplicate windows |
| `detection.burn_rate` | positive number | zero |
| `cause_precedes_failure` | evidence that the cause precedes a user-visible failure, for a cause alert that pages | missing or under 20 characters (`E-CAUSE-PAGE`) |
| `runbook` | object, required | missing (`E-ALERT-RUNBOOK`) |
| `runbook.type` | `file` or `url` | anything else |
| `runbook.path` | repo-relative runbook | missing file (`E-RUNBOOK-MISSING`); a file without `## Steps`, `## Escalation` and at least two literal commands (`E-RUNBOOK-*`) |
| `runbook.walked_through_by` / `walked_through_at` | who read it aloud at 3 a.m., and when | missing (`E-RISK-MISSING` code `runbook-unwalked:<alert id>`) |
| `verified.series` | `present`, `missing`, `unchecked` | `missing` needs risk `unfireable-alert:<alert id>`; `unchecked` needs `alert-unverified:<alert id>` |
| `fired_last_30d`, `last_fired_at` | integer and a date, or null when zero | a count with no date (`E-ALERT-FIRED`) |

Every SLO needs at least one alert that references it (`E-SLO-UNALERTED`).
`promtool` (or the stack's equivalent) validates rule syntax only; series existence is the
`verified.series` field, and the record must not conflate them.

## Telemetry -- `telemetry`

| Field | Legal value | Refused |
|---|---|---|
| `trace.status` | `PASSED`, `PLANNED`, `UNAVAILABLE` | anything else |
| `trace.trace_id` | 32 hex characters when the status is `PASSED` | another shape (`E-SCHEMA`) |
| `trace.async_hop_spans` | at least one span name when `PASSED` | empty (`E-TRACE`) |
| `trace.captured_at` | ISO date | invalid |
| `sampling.mode` | `head`, `parent-based`, `tail`, `error-biased`, `always-on` | anything else |
| `sampling.error_samples_retained` | boolean | false needs risk `sampling-discards-errors` |
| `log_correlation.sample` | a real log line containing the trace id | a sample without the id (`E-LOG-CORRELATION`) |

Sending a `traceparent` header does not prove a trace was stored. A `PASSED` trace is the
id retrieved from the backend, with the async hops named.

## Dashboards and cardinality

- `dashboards[]` needs at least one entry that answers "is it broken?"; `signals` must
  contain `latency`, `traffic`, `errors` and `saturation` (`E-DASHBOARD-SIGNAL`), and
  `business_signal` must name the business number on the dashboard.
- `cardinality.measured: false` needs risk `cardinality-unmeasured`. A label in
  `unbounded_labels` needs risk `unbounded-label:<label>`.
- `retention.window_days` must be at least the longest SLO window (`E-RETENTION`), and
  `retention.source_id` must resolve to the monitoring configuration. The window comes from
  the deployed config, not from a vendor default.

## Dependencies -- retries, timeouts, breakers, degraded modes

One row per outbound dependency. An empty `dependencies[]` requires risk
`no-outbound-dependencies` and an explanation: the section is not omitted silently. The
checker computes the worst case:

```
worst_case_ms = max_attempts * timeout_ms + sum(backoff_ms[0 .. max_attempts-2])
```

| Field | Legal value | Refused |
|---|---|---|
| `timeout_ms`, `deadline_ms` | positive numbers | zero |
| `retry.max_attempts` | integer >= 1 | zero |
| `retry.backoff_ms` | one delay per retry | a retry count with missing delays (`E-BACKOFF`) |
| `idempotent` | boolean | `max_attempts > 1` on a non-idempotent call (`E-RETRY-NONIDEMPOTENT`) |
| `containment` | `breaker`, `bulkhead`, `queue`, `rate-limit`, `none` | retries with `none` (`E-CONTAINMENT`) |
| `degraded_mode` | object for a user-facing dependency | missing (`E-DEGRADED-MISSING`); a behaviour that is just "returns 500" |
| `degraded_mode.verified_at` | ISO date or null | null needs risk `degraded-mode-unverified:<name>` |

Example: 2 attempts at 800ms with a 200ms backoff is `2 * 800 + 200 = 1800ms`, which fits a
2500ms deadline. Three attempts with 200ms and 400ms backoffs would be 3000ms and is refused
(`E-DEADLINE`).

Queue mechanics -- worker count, `retry_after`, Horizon, `failed_jobs` -- are
`senior-background-jobs`' ground. This row records only the timeout, retry, containment and
degraded mode the service promises at its own boundary.

## Incidents -- `incidents[]`

| Field | Legal value | Refused |
|---|---|---|
| `trigger` | the proximate trigger | fewer than 12 characters |
| `contributing_causes` | systemic causes | empty; every cause blames a person (`E-BLAME`) |
| `action_items` | at least one | empty (`E-INCIDENT-ACTION`) |
| `action_items[].owner` | a named person | `team`, `tbd`, `on-call` and similar (`E-ACTION-OWNER`) |
| `action_items[].due_on` | ISO date | invalid |
| `action_items[].tracking` | issue, ticket or URL | empty |
| `status` | `open` or `closed` | anything else |
| closed actions | `closed_at` and a `verification` of 12+ characters | missing (`E-SCHEMA`) |

`incident_metrics` is computed from the incidents, not typed from memory: `closed_actions`,
`open_actions`, `overdue_actions` (open with `due_on` before `reviewed_at`). A mismatch is
`E-METRICS`.

## Drills and risks

- At least one page alert needs a drill with `outcome: paged` and a positive
  `time_to_page_seconds`; otherwise risk `drill-missing` is required.
- `carried_risks[].code` is a stable string. The rules above name the codes they require.
  `owner` must be a person, `review_on` an ISO date, and `blocking` a boolean.

## Verdict consistency

| Verdict | Requires |
|---|---|
| `PASS` | every source `PASSED`, no carried risks, trace and log `PASSED`, page load and cardinality measured, one paged drill, no overdue actions, no exhausted budget |
| `CONDITIONAL` | at least one carried risk or one unexecuted source; no blocking risk |
| `FAIL` | at least one carried risk with `blocking: true` |

The checker refuses a verdict the content does not support (`E-VERDICT-*`). `PASS` is a
claim about the service; `CONDITIONAL` is a complete record with named open risks; `FAIL`
is a complete record that says the service does not meet the bar.

## What the gate does not prove

It proves the fields exist, the arithmetic reconciles, the cross-references resolve, the
runbook files are structurally usable, and every unproven item is named. It cannot prove a
value is true, that a series exists, that a drill happened, that an owner accepted the
risk, or that a cited URL is reachable. A fabricated `PASSED` line passes; the record's
value is that fabrication is now a specific, reviewable lie instead of an adjective.
