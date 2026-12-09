# Defaults report - report endpoint

<!-- defaults-report v1 -->

## Scope

- Target: `tests/fixtures/fail-hits` (fixture)
- Layer: backend
- Changed paths: 3 - `ReportController.php`, `ReportFilter.tsx`, `config/cors.php`

## Conventions

- Owner: `senior-code-craft` Phase 0 (`convention_source`). Not restated here.
- Source: the code-craft artifact for this branch.

## Manual rows

| Row | Answer |
|---|---|
| M01 | No outbound call in the change, so no timeout is owed. |
| M02 | One `User::all()` read; no query inside a loop in this file. |
| M03 | No list page cap yet - the endpoint returns every user. |
| M04 | Read only, so there is no write to put in a transaction. |
| M05 | No business rule in this controller; it only returns the model collection. |
| M06 | No UI surface in the change. |
| M07 | Read only, so there is no write to make idempotent. |
| M08 | No input accepted; the endpoint reads and returns. |

## Waivers

None. Every remaining hit is meant to be fixed, not waived.

## Empty-file test

| New file | What a reviewer could delete | Verdict |
|---|---|---|
| `ReportController.php` | the `dump` call and the empty catch, both of which are the defects | fix first |

## Stop conditions hit

- none
