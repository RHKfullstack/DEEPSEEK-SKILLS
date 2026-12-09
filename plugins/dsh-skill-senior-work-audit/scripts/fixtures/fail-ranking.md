# Audit — fixture with a broken rank order

## Verdict

- **Verdict:** VERIFIED WITH CAVEATS
- **Target:** diff: origin/main...feature/cache
- **Revision:** 9a1f0c3d2b
- **Claim:** The cache change removes the duplicate query, demonstrated by the endpoint timing log.
- **Top finding:** F-001

## Scope coverage

| Target | Audited | Phase | Evidence |
|---|---|---|---|
| app/Services | yes | P2 | C-1 |

## Gate re-execution

| Gate | Author form | Re-run | Exit | Variant | Variant exit | Result |
|---|---|---|---|---|---|---|
| lint | `composer lint` | yes | 0 | `composer lint --dirty` | 1 | proven |

## Findings

| ID | Severity | Reach | Blast | Grade | Locator | Observation | Impact | Repro |
|---|---|---|---|---|---|---|---|---|
| F-001 | Medium | R2 | B2 | confirmed | app/Services/Cache.php:14 | The key is built from `$user->id` only, so two tenants with the same id read each other's entry | One tenant reads another tenant's cached payload | C-2 |
| F-002 | Critical | R3 | B3 | confirmed | app/Services/Cache.php:88 | A stale `TODO` sits above dead code that nothing calls | No reader action; the comment rots | code:app/Services/Cache.php:88 |

## Command log

| C-ID | Command | Exit | Output |
|---|---|---|---|
| C-1 | `git diff --stat origin/main...HEAD` | 0 | 2 files changed, 41 insertions |
| C-2 | `php artisan test --filter=CacheTest` | 1 | 1 failed asserting that two arrays are identical |

## Proven vs claimed

**Proven**

- The cache key ignores the tenant: C-2 exits 1.

**Claimed, not proven**

- That the duplicate query is gone; no profiler output is logged.

## Residual risk

| Risk | Likelihood | Impact | Detection |
|---|---|---|---|
| A second cache key has the same defect | possible | High | Search for `Cache::remember` in the tree |

## Environment

- OS / runtime / tool versions: Windows, PHP 8.3
- Clean checkout: no
- Shell used for the commands above: PowerShell 5.1
