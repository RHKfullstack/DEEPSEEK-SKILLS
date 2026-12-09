# Code language report - <repo> - <YYYY-MM-DD>

VERDICT: PASS | FAIL | REFUSED

## Gate run

    powershell -NoProfile -ExecutionPolicy Bypass -File <skill-base>\scripts\check-code-language.ps1 -Root . [-Baseline .code-language-baseline]

- exit code: `<0|1|2>`
- scanned files: `<n>`
- FAIL: `<n>`   WARN: `<n>`   BASELINED: `<n>`
- raw output: `.work/<YYYY-MM-DD>-code-language/out/gate-run.txt`

## Blocking findings - CLP001 / CLP002 / CLP003 / CLP900

| # | file:line | rule | token / codepoint | what it actually is | fix | status |
|---|---|---|---|---|---|---|
| 1 | | | | comment / identifier / string literal / not-UTF-8 | | fixed / PLANNED / baselined |

## Renames deferred (PLANNED) - required when a finding sits in a public name

| symbol | kind (function / export / route / column / event) | call sites | why deferred | change that will prove it |
|---|---|---|---|---|
| | | | | |

## Warning triage - CLP004 / CLP007

| file:line | rule | token | decision (fixed / excluded + reason / baselined) |
|---|---|---|---|
| | | | |

## Baseline decision - only when FAIL remains above 0

- findings accepted: `<n>`
- why each survivor cannot be fixed in this change:
- owner accepted on: `<YYYY-MM-DD>`
- rule: the baseline only shrinks. A stale entry is exit 2 (CLP006).

## Locale surface

- locale globs in config: `<list>`
- user-facing strings moved to keys: `<n>`
- user-facing strings still inline in code: `<n>` (must be 0)
