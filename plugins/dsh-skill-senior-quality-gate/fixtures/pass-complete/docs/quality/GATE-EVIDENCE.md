# Gate evidence

## What this gate guarantees

| Claim | Enforced by | Not enforced |
|---|---|---|
| No swallowed errors | PHPStan `max`, ESLint `no-empty` | a catch that logs and continues |
| No `any` | `@typescript-eslint/no-explicit-any: error` | a type assertion hiding the same gap |
| No unhinted signatures | PHPStan `max` | the quality of the hint |

## Required checks

| Check context | Gate id | Where set |
|---|---|---|
| `Quality Gate / phpstan` | phpstan | branch protection, `main` |
| `Quality Gate / eslint` | eslint | branch protection, `main` |

## Proof of rejection

- `docs/quality/proof/phpstan-rejection.txt` - exit 1 on `app/QualityGateProbe/SwallowedCatch.php`
- `docs/quality/proof/eslint-rejection.txt` - exit 1 on `src/__gate_probe.ts`
