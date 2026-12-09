# Defaults report - config diagnostic command

<!-- defaults-report v1 -->

## Scope

- Target: `tests/fixtures/pass-waived` (fixture)
- Layer: backend
- Changed paths: 1 - `ShowConfig.php`

## Conventions

- Owner: `senior-code-craft` Phase 0 (`convention_source`). Not restated here.
- Source: the code-craft artifact for this branch.

## Manual rows

| Row | Answer |
|---|---|
| M01 | No outbound call in the change, so no timeout is owed. |
| M02 | One `config()` read; no query at all in this command. |
| M03 | No list endpoint in the change. |
| M04 | Read only, so there is no write to bound. |
| M05 | The command has no business rule; it prints one resolved config value. |
| M06 | No UI surface in the change. |
| M07 | Read only, so there is no write to make idempotent. |
| M08 | The command accepts no arguments and no input payload. |

## Waivers

### PD01 - app/Console/Commands/ShowConfig.php:16

`dump()` is the whole user-facing output of a CLI diagnostic command. There is no request, no
response body and no template the value can leak into, so the default-output risk that PD01 exists
to catch is absent here. Recorded in `defaults-waivers.json` with an owner and an expiry so the
claim is reviewed rather than inherited.

## Empty-file test

| New file | What a reviewer could delete | Verdict |
|---|---|---|
| `ShowConfig.php` | nothing - the signature and the dump are both the point | kept |

## Stop conditions hit

- none
