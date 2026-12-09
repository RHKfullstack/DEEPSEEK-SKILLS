# Audit — fixture where the gates lie

## Verdict

- **Verdict:** VERIFIED WITH CAVEATS
- **Target:** package: @internal/queue
- **Revision:** uncommitted: dirty tree with two modified files
- **Claim:** The retry change caps the attempt count at three, demonstrated by the retry test.
- **Top finding:** F-001

## Scope coverage

| Target | Audited | Phase | Evidence |
|---|---|---|---|
| src/retry.js | yes | P2 | C-1 |

## Gate re-execution

| Gate | Author form | Re-run | Exit | Variant | Variant exit | Result |
|---|---|---|---|---|---|---|
| retry test | `node test/retry.js` | yes | 0 | none | 0 | proven |
| config check | `node scripts/check-config.js` | yes | 0 | `--dismiss strict` | 0 | false-pass |

## Findings

| ID | Severity | Reach | Blast | Grade | Locator | Observation | Impact | Repro |
|---|---|---|---|---|---|---|---|---|
| F-001 | Low | R3 | B3 | confirmed | src/retry.js:7 | The constant is named `MAX_TRIES` while the option is `maxRetries`, so a reader counts one attempt differently from the code | A maintainer mis-reads the budget during an incident | C-1 |

## Command log

| C-ID | Command | Exit | Output |
|---|---|---|---|
| C-1 | `node test/retry.js` | 0 | ok 1 test |
| C-2 | `node scripts/check-config.js --dismiss strict` | 0 | config ok |

## Proven vs claimed

**Proven**

- The retry test passes: C-1 exits 0.

**Claimed, not proven**

- That the config check rejects a bad config. C-2 exits 0 for a form that should reject.

## Residual risk

| Risk | Likelihood | Impact | Detection |
|---|---|---|---|
| A bad config passes the check silently | likely | High | Run the check against a known-bad config |

## Environment

- OS / runtime / tool versions: Windows, node v24.15.0
- Clean checkout: no — two modified files
- Shell used for the commands above: PowerShell 5.1
