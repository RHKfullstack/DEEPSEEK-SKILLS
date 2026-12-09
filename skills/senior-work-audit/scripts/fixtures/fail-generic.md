# Audit — fixture that is a paragraph in a table's clothing

## Verdict

- **Verdict:** VERIFIED
- **Target:** repository: legacy-billing
- **Revision:** <the sha I think it is>
- **Claim:** Looks good overall.
- **Top finding:** F-001

## Scope coverage

| Target | Audited | Phase | Evidence |
|---|---|---|---|
| src | yes | P2 | C-1 |

## Gate re-execution

| Gate | Author form | Re-run | Exit | Variant | Variant exit | Result |
|---|---|---|---|---|---|---|
| unit suite | `npm test` | yes | 0 | none | 0 | unproven |

## Findings

| ID | Severity | Reach | Blast | Grade | Locator | Observation | Impact | Repro |
|---|---|---|---|---|---|---|---|---|
| F-001 | High | R1 | B1 | suspected | the billing module | The code looks good and seems fine overall | minor issues for some users | TBD |

## Command log

| C-ID | Command | Exit | Output |
|---|---|---|---|
| C-1 | `npm test` | 0 | all good |

## Proven vs claimed

**Proven**

- Nothing yet.

**Claimed, not proven**

- Everything.

## Residual risk

| Risk | Likelihood | Impact | Detection |
|---|---|---|---|
| Unknown | likely | High | N/A |

## Environment

- OS / runtime / tool versions: TODO
- Clean checkout: no
- Shell used for the commands above: PowerShell 5.1
