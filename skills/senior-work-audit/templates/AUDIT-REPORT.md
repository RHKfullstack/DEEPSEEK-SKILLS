# Audit — <target name>

<!--
  Fill every cell. Delete these comments before you run the checker.
  The checker rejects `<...>` placeholders, empty cells, `TODO`, `-` and `n/a`.
  Column order is fixed. Section headings must be exactly these, at `##`.
  Column sets:
    Verdict block   : - **Verdict:** ... / Target / Revision / Claim / Top finding
    Scope coverage  : Target | Audited | Phase | Evidence
    Gate re-execution: Gate | Author form | Re-run | Exit | Variant | Variant exit | Result
    Findings        : ID | Severity | Reach | Blast | Grade | Locator | Observation | Impact | Repro
    Command log     : C-ID | Command | Exit | Output
    Residual risk   : Risk | Likelihood | Impact | Detection
-->

## Verdict

- **Verdict:** VERIFIED WITH CAVEATS
- **Target:** repository: <name>
- **Revision:** uncommitted: <what tree you audited>
- **Claim:** <one falsifiable sentence: "Change X makes Y do Z, demonstrated by W.">
- **Top finding:** F-001

## Scope coverage

| Target | Audited | Phase | Evidence |
|---|---|---|---|
| <path or subsystem> | yes | P2 | C-1 |
| <path or subsystem> | no | P6 | owner: senior-supply-chain-audit |

## Gate re-execution

| Gate | Author form | Re-run | Exit | Variant | Variant exit | Result |
|---|---|---|---|---|---|---|
| <gate name> | <the command the author's harness runs> | yes | 0 | <the form the author never runs> | 1 | proven |

## Findings

| ID | Severity | Reach | Blast | Grade | Locator | Observation | Impact | Repro |
|---|---|---|---|---|---|---|---|---|
| F-001 | Medium | R2 | B2 | confirmed | <path>:<line> | `<quoted fragment>` <what it does and when it bites> | <what breaks, for whom> | C-2 |

## Command log

| C-ID | Command | Exit | Output |
|---|---|---|---|
| C-1 | <exact command> | 0 | <observed output, or (no output)> |
| C-2 | <exact command> | 1 | <observed output, or (no output)> |

## Proven vs claimed

**Proven** — <bullet per claim a command log row supports>

**Claimed, not proven** — <bullet per claim you could not support, with the row that is missing>

## Residual risk

| Risk | Likelihood | Impact | Detection |
|---|---|---|---|
| <risk> | possible | Medium | <the signal that would show it> |

## Environment

- OS / runtime / tool versions: <fill>
- Clean checkout: <yes | no — say what was dirty>
- Shell used for the commands above: <PowerShell 5.1 | POSIX sh>
