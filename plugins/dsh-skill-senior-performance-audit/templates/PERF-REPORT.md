# Performance record — <subject.name>

> Render this from `PERF-RECORD.json`. It is the readable half of one record, not a second
> source of truth: **every number here must appear in the record, and the record must pass
> `scripts/check-perf-record.mjs` before this report is circulated.** If a number is in this
> file and not in the record, delete it or put it in the record.
>
> Delete every `<angle-bracket instruction>` before you send it. A report still carrying
> instructions is a template, not a result.

| | |
|---|---|
| Subject | `<name>` (`<kind>`) |
| Revision under test | `<runs.baseline.revision>` → `<runs.after.revision>` |
| Change | `<subject.change>` |
| Record | `<path to PERF-RECORD.json>` — gate: `node scripts/check-perf-record.mjs <path> --stage=claim` → `<exit 0>` |
| Verdict | `<claim.verdict>` at `<noise_floor_pct>`% noise floor |

## 1. The question and the target, fixed before the first run

- Operation: `<measurement.operation>`
- Load: `<concurrency>` concurrent, `<duration_s>`s measured after a `<warmup_excluded_s>`s warm-up,
  `<dataset_rows>` rows, mix `<read_write_mix>`, distribution `<distribution>`, cache `<cache_state>`
- Tool and command: `<measurement.tool>` — `«the exact command from the record»`
- Target: `<metric> <percentile> ≤ <target><unit>`
- Guardrails that must not regress: `<guardrail 1>`, `<guardrail 2>`

## 2. Before and after

| Metric | Percentile | Baseline | After | Delta | Target | Met |
|---|---|---|---|---|---|---|
| `<metric>` | `<p95>` | `<before><unit>` | `<after><unit>` | `<delta_pct>%` | `<target><unit>` | `<yes/no>` |
| `<guardrail>` | `<p>` | | | | | |

Environment, identical in both runs: `<host_class>`, `<cpu_limit>`, `<memory_limit>`,
`<db_version>`, data `<data_state>`. If any of these differ, stop: the delta is the setup.

Load generator peak: `<baseline % / after %>` against the busiest measured resource
`<peak %>` — the generator must stay below it, or the run measured the client.

## 3. The bottleneck, measured

| Resource | Utilisation | Saturation | Errors |
|---|---|---|---|
| `<resource>` | `<pct>` | `<queue depth / wait time / none>` | `<n>` |

Saturated: `<bottleneck.saturated>`. `<dependency_order, when more than one>`

Dominant stack from `<profile.tool>`: `<dominant_stack>`, **`<share_pct>`% of
`<basis>` time**`<, <wall_clock_share_pct>% of wall-clock>`. Artifact: `<profile.raw>`.

## 4. Does the claim fit the measurement?

- Claimed: `<delta_pct>`% on `<metric> <percentile>`.
- Attributed to the changed stack: `<share_pct>`%. Anything the profile did not attribute to
  this stack cannot have been removed by changing it; the excess is itemised in
  `claim.beyond_bottleneck` as `<what, share>`.

`<If the gain exceeds the measured share, write the sentence that reconciles them. If you cannot write it, the claim is wrong, not the gate.>`

## 5. What it cost

| What regressed | Before | After | Who accepted it | What pays for it |
|---|---|---|---|---|
| `<what>` | `<before><unit>` | `<after><unit>` | `<accepted_by>` | `<mitigation>` |

`<If nothing regressed, say which measured guardrails prove it. "No regressions observed" with no guardrail row is not a statement.>`

## 6. What was not measured

| Check | Status | Why | Command that would run it |
|---|---|---|---|
| `<coverage key>` | `<NOT_APPLICABLE / UNAVAILABLE>` | `<why>` | `<command>` |

`<A check left UNAVAILABLE is a gap in the evidence, not a pass. Name it here rather than omitting the phase.>`

## 7. What the next person needs

- The new ceiling: `<measured per-instance limit and the headroom left for one instance failing>`
- Where the bottleneck moved: `<the next saturated resource at the new numbers, if any>`
- What would make this number wrong: `<the assumption most likely to break — dataset size, tenant count, cache hit rate, contract size>`
- Re-measure command: `«the identical command, so the next run is comparable»`
