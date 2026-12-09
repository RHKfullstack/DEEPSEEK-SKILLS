# Gate evidence

Replace every `<...>` and every `TODO`. `scripts/gate-audit.ps1` refuses a placeholder in a
required field (`G11`), so an unfinished statement fails the audit instead of shipping.

Captured: `<YYYY-MM-DD>` by `<name>`. Manifest: `quality-gate.json`.

## What this gate guarantees

| Claim | Enforced by | Not enforced |
|---|---|---|
| No swallowed errors | `<rule + tool>` | `<what the rule cannot see>` |
| No `any` | `<rule>` | `<what it cannot see>` |
| No debug output shipped | `<rule>` | `<what it cannot see>` |
| A failing test fails the build | `PHPUnit --fail-on-warning --fail-on-risky` | whether the tests prove the change - see `senior-test-adequacy` |
| `<claim>` | `<rule>` | `<gap>` |

The not-enforced column is the honest half. Leaving it empty is the failure this artifact exists
to prevent.

## Required checks

Print these from the repository, not from the workflow file. See `references/ci-wiring.md`.

| Check context (exact string) | Gate id | Set where |
|---|---|---|
| `<Quality Gate / phpstan>` | `phpstan` | branch protection on `<main>` |
| `<Quality Gate / eslint>` | `eslint` | branch protection on `<main>` |

## Proof of rejection

One row per gate. The transcript must be the tool's own output, and it must name the probe file.

| Gate | Probe file | Exit code | Transcript |
|---|---|---|---|
| `phpstan` | `app/.../SwallowedCatch.php` | `1` | `docs/quality/proof/phpstan-rejection.txt` |

## Not a gate

List what is deliberately not a gate here, and why. This section is allowed to be short; it is not
allowed to be a wish.

| Rule | Why it is not mechanised | Owner |
|---|---|---|
| `<"we always review that">` | `<no check exists>` | `<person or team>` |

## Unavailable

Anything that could not be verified on this run, with the reason. An entry here is honest; a
missing entry that should be here is a false claim.

| Item | Reason | What would prove it |
|---|---|---|
| `<branch protection>` | `<needs repository admin>` | `<the command in references/ci-wiring.md>` |
