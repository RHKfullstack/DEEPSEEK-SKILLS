# Defaults report - invoice writer

<!-- defaults-report v1 -->

## Scope

- Target: `tests/fixtures/fail-report` (fixture)
- Layer: backend
- Changed paths: 1 - `InvoiceWriter.php`

## Conventions

- Owner: `senior-code-craft` Phase 0 (`convention_source`). Not restated here.
- Source: the code-craft artifact for this branch.

## Manual rows

| Row | Answer |
|---|---|
| M01 | {{ANSWER}} |
| M02 | One `save()` on an already-loaded model; no query inside a loop here. |
| M03 | No list endpoint in the change. |
| M04 | `persist` writes one row, so there is no second write to bound. |
| M05 | The service owns the write; the controller was not changed. |
| M06 | No UI surface in the change. |
| M07 | The caller supplies the identity of an existing row, so the write is an update, not a create. |
| M08 | `$attributes` arrives from a validated request in the caller; named here as the trust boundary. |

## Waivers

None.

## Empty-file test

| New file | What a reviewer could delete | Verdict |
|---|---|---|
| `InvoiceWriter.php` | nothing - two statements, both used | kept |

## Stop conditions hit

- none
