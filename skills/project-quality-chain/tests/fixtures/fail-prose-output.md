## Delivery check

- Claim: the invoice totals round correctly at two decimals
- Changed: src/billing/totals.ts, tests/billing/totals.test.ts
- Scale: SMALL
- Author: builder-011
- Verdict: DONE

| Step | Status | Command | Observed | Exit |
|---|---|---|---|---|
| preview | PASS | `node preview-gate.mjs preview/PREVIEW.json --stage ship` | exit 0; owner approved 2026-12-10T10:20+08:00 | 0 |
| convention | PASS | `Get-Content src/billing/totals.ts` | 1 file, 96 lines; copied the rounding helper | 0 |
| defaults-grep | PASS | `rg -n "toFixed" src/billing` | 0 hits | 0 |
| gate | PASS | `pnpm test` | all tests pass | 0 |
| audit | PASS | `subagent senior-code-review` | VERIFIED (self) - checked: rounding table | - |
| release | N/A | - | not a deploy - local branch | - |
