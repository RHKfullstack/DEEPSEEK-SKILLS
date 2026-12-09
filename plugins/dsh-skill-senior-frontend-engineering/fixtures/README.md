# Gate fixtures

Run from the plugin directory. These are gate fixtures: the pass case proves the
checker accepts a complete evidence set, and each fail case isolates one refusal.
They are not a runnable React application.

| Case | Command | Expected |
|---|---|---|
| pass | `node scripts/check-frontend.mjs --root fixtures/pass --src fixtures/pass/src --evidence fixtures/pass/frontend-evidence.json --budget fixtures/pass/budget.json --quiet` | `0 failures (exit 0)` |
| fetch with no error state | same root/budget, `--evidence fixtures/fail-no-error-state/frontend-evidence.json` | `E-STATE-MISSING`, exit 1 |
| placeholder revision | same root/budget, `--evidence fixtures/fail-placeholder/frontend-evidence.json` | `E-CLAIM-REVISION`, exit 1 |
| bundle over budget | pass evidence, `--budget fixtures/fail-budget/budget.json` | `E-BUDGET-LIMIT`, exit 1 |
| index key | `--root fixtures/fail-index-key --src fixtures/fail-index-key/src --evidence fixtures/fail-index-key/frontend-evidence.json --budget fixtures/fail-index-key/budget.json` | `E-KEY-INDEX`, exit 1 |
| source rules | `--root fixtures/fail-source-rules --src fixtures/fail-source-rules/src --evidence fixtures/fail-source-rules/frontend-evidence.json --budget fixtures/fail-source-rules/budget.json` | `E-FETCH-SURFACE`, `E-STATE-MIRROR` x2, `E-KEY-INDEX`, `E-WAIVER`, exit 1 |

The pass budget was produced by `scripts/measure-bundle.mjs` against
`fixtures/pass/dist`; its chunks are the real gzip sizes of those files, not typed
numbers. The Lighthouse and axe JSON are minimal valid artifacts: the checker parses
their arrays and numbers, so a hand-written summary cannot pass.

A fresh copy of `templates/frontend-evidence.json` or `templates/budget.json` fails
until every `TODO` is replaced with a real command, observation, or measurement.
