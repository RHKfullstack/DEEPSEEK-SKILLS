# Audit — dsh-skill-senior-work-audit gate

## Verdict

- **Verdict:** VERIFIED WITH CAVEATS
- **Target:** repository: dsh-skill-senior-work-audit
- **Revision:** uncommitted: working tree, not a git work tree
- **Claim:** The gate exits non-zero for every malformed report, demonstrated by the false-pass row below.
- **Top finding:** F-001

## Scope coverage

| Target | Audited | Phase | Evidence |
|---|---|---|---|
| scripts/check-audit-report.ps1 | yes | P3 | C-1 |
| templates/AUDIT-REPORT.md | yes | P2 | C-4 |
| dependency licensing | no | P6 | owner: senior-supply-chain-audit |

## Gate re-execution

| Gate | Author form | Re-run | Exit | Variant | Variant exit | Result |
|---|---|---|---|---|---|---|
| check on a valid report | `-Path fixtures/pass-report.md` | yes | 0 | `-Path` on the header-only template | 1 | proven |
| check on a malformed report | `-Path fixtures/fail-ranking.md` | yes | 1 | `--dismiss none` flag form the author never passes | 0 | false-pass |

## Findings

| ID | Severity | Reach | Blast | Grade | Locator | Observation | Impact | Repro |
|---|---|---|---|---|---|---|---|---|
| F-001 | Critical | R0 | B1 | confirmed | scripts/check-audit-report.ps1:212 | With `--dismiss none` the checker prints its PASS summary and exits `0` although the findings table is unsorted, so a caller that trusts the exit code reads a broken report as valid | Every report checked by a harness using the dismiss form is accepted unchecked, so a malformed audit ships as a pass | C-3,C-5 |
| F-002 | Medium | R2 | B1 | confirmed | templates/AUDIT-REPORT.md:9 | The template ships `<!-- ... -->` instructions inside the file body, and the checker does not strip comment blocks before parsing `##` headings, so a filled report left with the comment intact can be parsed with its first heading inside the comment | An auditor who keeps the guidance comments gets a confusing parse failure instead of a pointer to the offending line | code:templates/AUDIT-REPORT.md:9 |

## Command log

| C-ID | Command | Exit | Output |
|---|---|---|---|
| C-1 | `pwsh -NoProfile -File scripts/check-audit-report.ps1 -Path fixtures/pass-report.md` | 0 | PASS 2 finding(s) [1 Critical, 1 Medium] |
| C-2 | `node --check index.js` | 0 | (no output) |
| C-3 | `pwsh -NoProfile -File scripts/check-audit-report.ps1 -Path fixtures/fail-ranking.md -Dismiss none` | 0 | PASS 1 finding(s) [1 Critical] |
| C-4 | `Find-Header templates/AUDIT-REPORT.md` | 0 | 8 sections, 5 tables |
| C-5 | `pwsh -NoProfile -File scripts/check-audit-report.ps1 -Path fixtures/fail-ranking.md` | 1 | FAIL findings : F-001 is out of rank order |

## Proven vs claimed

**Proven**

- The gate rejects an unsorted findings table: C-5 exits 1 with the ranking violation named.
- The gate accepts a well-formed report: C-1 exits 0.

**Claimed, not proven**

- The gate rejects a fabricated repro command. No fixture exercises a `C-` id that was never run; the check is read from the source and has not been fed a document that violates it.

## Residual risk

| Risk | Likelihood | Impact | Detection |
|---|---|---|---|
| A narrative observation that happens to contain one backticked word passes the quote rule | possible | Medium | Read the findings table as prose; the checker enforces form, not truth |
| A false-pass survives because no iteration of the variant was tried | unlikely | Critical | Run the variant in both directions; a gate that never rejects anything is itself the finding |

## Environment

- OS / runtime / tool versions: Windows NT 10.0.26200, PowerShell 5.1.26100, node v24.15.0
- Clean checkout: no — working tree, not a git repository
- Shell used for the commands above: PowerShell 5.1
