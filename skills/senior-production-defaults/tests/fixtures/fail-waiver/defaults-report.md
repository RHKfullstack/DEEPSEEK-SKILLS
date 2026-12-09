# Defaults report - invoice export

<!-- defaults-report v1 -->

## Scope

- Target: `tests/fixtures/fail-waiver` (fixture)
- Layer: backend
- Changed paths: 1 - `ExportController.php`

## Conventions

- Owner: `senior-code-craft` Phase 0 (`convention_source`). Not restated here.
- Source: the code-craft artifact for this branch.

## Manual rows

| Row | Answer |
|---|---|
| M01 | The mail transport carries its own connect timeout from the project config. |
| M02 | One `send` call on an already-loaded object; no query inside a loop. |
| M03 | No list endpoint in the change. |
| M04 | Read only on the database; the side effect is the mail send. |
| M05 | The controller does one thing and names the mailable it sends. |
| M06 | No UI surface in the change. |
| M07 | The send is triggered by one explicit operator action, not a retried request. |
| M08 | The action accepts no input payload to validate. |

## Waivers

None written yet - the waiver file is the artifact under test here.

## Empty-file test

| New file | What a reviewer could delete | Verdict |
|---|---|---|
| `ExportController.php` | nothing - it is one delegated call | kept |

## Stop conditions hit

- none
