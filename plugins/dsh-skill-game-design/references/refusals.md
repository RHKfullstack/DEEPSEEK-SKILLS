# What the design gate refuses

Part of the `game-design` skill. `<base>` and every other path mean the same as in its SKILL.md.

## Refusal table — what the gate refuses

| Code | Refused when |
|---|---|
| E01 | `design/game-design.json` is missing |
| E02 | the pack is not valid JSON, or its top level is not an object |
| E03 | `schemaVersion` is missing or not `1.x` |
| E04 | any value is a placeholder — `TODO`, `TBD`, `FIXME`, `XXX`, `REPLACE`, `PLACEHOLDER`, `LOREM`, `UNKNOWN`, `N/A`, or `<angle brackets>` |
| E05 | a required string, number, object or array is missing, empty or non-numeric |
| E06 | `game.engineTemplate` is missing or `true` |
| E07 | the loop does not close: fewer than two steps, an empty reward or spend, a token that is not a resource, a resource unspent or unproduced, or a verb missing from every action |
| E08 | pillars: none, more than three, a missing field, this game as its own reference, or a `referenceUrl` that is not http(s) |
| E09 | systems: none, a missing `id`/`kind`, or a system with no rules |
| E10 | progression: unknown `curve`, fewer than two stages, `order` not contiguous, a non-positive cost or duration, a `powerValue` that does not rise, a `powerMetric` that changes between stages, or `cap` that is not the last stage id |
| E11 | `timeToMaxMinutes` is not the sum of `stages[].minutesToNext` |
| E12 | economy: `applies` missing, no currency when it applies, a currency with no source or no sink, a non-positive amount, no positive tolerance, or a currency that is not a loop resource |
| E13 | a currency's net per hour is outside its declared `netTolerancePerHour` |
| E14 | loot: no entries, a non-positive weight, weights that do not sum to `weightTotal`, a `farmedItem` or `pity.guarantee` not in the entries, or `pity.afterAttempts` below 1 or fractional |
| E15 | the balance table is missing, malformed, has the wrong header, has a non-numeric cell, or has no rows |
| E16 | a metric has a number but no row, a row but no number, or a duplicated metric |
| E17 | the CSV unit and the row unit disagree |
| E18 | `delta_pct` is not `(measured - target) / abs(target) * 100` within 0.5 |
| E19 | the measured value is outside `tolerancePct`, or `tolerancePct` is not positive |
| E20 | `source` is missing on disk, is the pack itself, or is the balance table itself |
| E21 | authority: bad `mode` or `owner`, an unknown channel id, an online channel not owned by the server, a declared value with no channel, or an offline channel owned by a server |
| E22 | a declared system has no authority row, a duplicated row, or a row naming a system that does not exist |
| E23 | content pipeline: no types, a zero or negative budget or duration, or a total that is not the sum |
| E24 | slice: a missing field, a capture that is not on disk, a bad or future `playedOn`, a non-positive session, or fewer than three `proved` entries |
| E25 | defaults: none recorded, an invalid decision, `replaced` without a replacement, `kept` without a reason, a duplicated surface, or nothing replaced at all |
| E26 | a duplicated id: resource, system, stage, content type, currency, channel or balance metric |
| E27 | a formula that is not `left = right`, or whose left side is not the metric id with dots as underscores |
| E28 | a path field escapes the project root or is not a valid project-relative path |
| W01 | a pillar has no `referenceUrl` |
| W02 | an engine default is `kept` (reported, not refused, unless `-Strict`) |
| W03 | the slice capture is a note rather than an image or a recording |
| W04 | a balance `source` is a design note rather than a build or measurement artifact |
