# Defaults report - {{FEATURE OR BRANCH}}

<!-- defaults-report v1 -->

## Scope

- Target: {{PATH THE SCAN RAN AGAINST}}
- Layer: {{backend | frontend | both}}
- Changed paths: {{N}} - {{LIST OR GLOB}}

## Conventions

- Owner: `senior-code-craft` Phase 0 (`convention_source`). Not restated here.
- Source: {{PATH TO THE CODE-CRAFT ARTIFACT, OR "PLANNED - code-craft not run"}}

## Manual rows

| Row | Answer |
|---|---|
| M01 | {{Every outbound call in the change: its timeout, its bound, and where both live}} |
| M02 | {{The query count you observed, or how you know there is no loop query}} |
| M03 | {{The maximum page size as a number, and the file and line that carries it}} |
| M04 | {{The transaction, or the compensating action, and where it is}} |
| M05 | {{The service or action class that owns the rule, or why there is no rule}} |
| M06 | {{Where each of the four states is rendered, or why the surface has no async state}} |
| M07 | {{The idempotency key or unique constraint, or why the write cannot repeat}} |
| M08 | {{The server-side validation and where it runs}} |

## Waivers

{{"None. Every rule is clear." - or one "### PD0N - path:line" heading per waiver entry, with the
justification in prose underneath. A waiver that is not written here will not validate, and one
written here with no matching entry in defaults-waivers.json will not either.}}

## Empty-file test

| New file | What a reviewer could delete | Verdict |
|---|---|---|
| {{path}} | {{the getter, the config key, the one-implementation abstraction, the comment}} | {{kept | deleted}} |

## Stop conditions hit

- {{none | which one you hit, and what you did instead of guessing}}
