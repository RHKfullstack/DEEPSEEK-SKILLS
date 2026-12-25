---
name: senior-quality-gate
description: "Use when a project has no gate, when a gate has never failed, or when \"the linter passes\" is the quality claim. Ships an audit that refuses an advisory, unproven or green-because-empty gate, plus a proof script that feeds a violation and checks it blocks."
---

# Senior Quality Gate

A rule in a skill is advice. A rule in the compiler, the linter, or CI is a gate. The difference is not severity - it is whether the defect can reach `main`.

**The law of this skill:** a gate that has never rejected anything is not a gate. It is a decoration, and it fails silently for as long as nobody tests it.

**The default this skill removes:** a paragraph. "I inspected the repo, PHPStan is configured, ESLint is at error, CI runs both, branch protection requires the job" satisfies every older version of this skill and proves nothing. It is no longer an acceptable answer. The answer is a `quality-gate.json` that `scripts/gate-audit.ps1` exits `0` on, and that script reads the repository, not your prose.

## The two artifacts

| Artifact | Path | What it is |
|---|---|---|
| Gate manifest | `quality-gate.json` at the repo root | one row per gate: command, config, paths, threshold, severity, where it runs, the required-check reference, the rejection proof |
| Guarantee statement | `docs/quality/GATE-EVIDENCE.md` | the guaranteed / not-guaranteed table. The second column is the honest half; deleting it fails the audit |

Start from `templates/quality-gate.json` and `templates/GATE-EVIDENCE.md`. Both ship with this skill; copy, do not retype.

## Phase 1 - Inventory, as gates not as a story

Read the project. Do not assume.

```powershell
# Windows PowerShell
Get-ChildItem -Name phpstan.neon, psalm.xml, .eslintrc*, eslint.config.*, tsconfig.json, phpunit.xml*,
  .pre-commit-config.yaml, .husky, .git/hooks/pre-commit -ErrorAction SilentlyContinue
Get-ChildItem .github/workflows -Filter *.yml -ErrorAction SilentlyContinue | Select-Object -Expand Name
node -e "for(const f of ['package.json','composer.json']){try{const j=require('./'+f);console.log(f, JSON.stringify({...j.scripts,...j['require-dev'],...j.devDependencies}))}catch(e){}}"
```

```bash
# POSIX
ls phpstan.neon* psalm.xml .eslintrc* eslint.config.* tsconfig.json phpunit.xml* \
   .pre-commit-config.yaml .husky .git/hooks/pre-commit 2>/dev/null
ls .github/workflows/*.yml 2>/dev/null
```

Every tool you find becomes a row in `quality-gate.json`. The three states the old skill named in prose are now three fields, and the middle one is refused by the checker:

| What you found | What the row looks like | Refused by |
|---|---|---|
| absent | no row, and `GATE-EVIDENCE.md` says why it is absent | - |
| **present but not required** (config in the repo, CI does not run it) | `required: false`, `runsIn: ["local"]`, `requiredEvidence.type: "none"` | `G2`, `G3`, `G4` |
| a gate | `required: true`, `runsIn` contains `ci`, `requiredEvidence.ref` names the check | passes |

"Present but not required" is worse than absent: it produces confidence without coverage. The checker will not let you record it as done.

## Phase 2 - The gate matrix

| Stack | Gate | Setting that makes it a gate | Confirm first |
|---|---|---|---|
| PHP | PHPStan | `level: max` - the levels are `0`-`10` and `max` is the highest ([docs](https://phpstan.org/user-guide/rule-levels)); `paths`, never a blanket `excludePaths` over `app/` | `vendor/bin/phpstan --version` |
| PHP | Pint | `pint --test` in CI, so a diff fails instead of silently reformatting | `vendor/bin/pint --help` |
| PHP | PHPUnit | `--fail-on-warning`, `--fail-on-risky`, and a non-zero exit on a failing test | `vendor/bin/phpunit --help` - do not assume the flag exists on an older major |
| TS/JS | `tsc` | `--noEmit`, `strict: true`, `noUncheckedIndexedAccess: true` (TS 4.1+) | `npx tsc --version` |
| TS/JS | ESLint | `no-empty`, `no-console`, `@typescript-eslint/no-explicit-any: error`; `no-floating-promises` needs type-aware linting (`parserOptions.project`) | `npx eslint --version` |
| Any | CI | the job is a **required** status check - an advisory job is a report | the repository settings, not the YAML |
| Any | pre-commit | the same command locally, so the failure arrives before the push | `pre-commit --version` |

Rules for adding a gate:

1. **Set the threshold to what passes today, then ratchet.** A gate set to a failing level is disabled on day two by whoever needs to merge. A sub-`max` PHPStan level must carry a `ratchet: {from, to, date}` record or the audit fails (`G12`).
2. **`error`, never `warn`,** for the rules this pack cares about. `severityPolicy.mode` must be `error` and no rule inside it may be `warn` (`G9`). A warning is a comment.
3. **No blanket exclusions.** Every entry in `exclusions[]` needs `path`, `owner`, `date`, `reason`; `expires` is optional and an expired one fails the audit (`G13`). An exclusion with no owner grows until it covers the app.
4. **One command, one exit code.** If the gate needs a human to read output, it is a report, not a gate.
5. **A flag you have not confirmed is a broken gate.** Run the tool's `--help` before writing the command. If the flag is missing on the installed version, that is a stop condition, not something to drop quietly.

## Phase 3 - Prove it blocks

This is the phase that separates a gate from a decoration, so it is a command, not an instruction.

```powershell
# 1. the bad file goes INSIDE the paths the gate lints, is fed to the gate, and is deleted
New-Item -ItemType Directory -Force .work\quality-gate\logs | Out-Null
powershell -NoProfile -File scripts\prove-gate-blocks.ps1 `
  -Root . -TargetPath 'src/__gate_probe.ts' `
  -BadInputText 'try { risky(); } catch (e) {}' `
  -Command 'npx eslint {probe}' `
  -OutDir .work\quality-gate\logs
# exit 0 = the gate rejected it. exit 1 = it did not. exit 2 = nothing was proven.
```

Why the probe must live in the source tree and not in the artifact sink: ESLint's flat config lints only the files its entries match. A file no entry matches is reported as *ignored*, and `--no-warn-ignored` exists precisely to silence that warning - so the command exits **0**. A probe in `.work/` therefore produces a green run, and a green run recorded as "the gate failed" is the exact decoration this skill exists to prevent. The probe is transient: it lives for one command and is removed in the same run. It never reaches a commit.

Capture the result into the manifest - the exit code and the transcript path, both real:

```json
"proof": {
  "badInput": "src/__gate_probe.ts",
  "exitCode": 1,
  "ruleId": "no-empty",
  "capturedOutput": "docs/quality/proof/eslint-rejection.txt",
  "observedAt": "2026-12-10"
}
```

If the gate passed the bad file: the rule is not active, the path is excluded, or the severity is `warn`. Fix that before adding any other rule.

## Phase 4 - Wire it where it cannot be skipped

| Layer | What it buys | What it does not |
|---|---|---|
| Editor / lint-on-save | fast feedback | nobody else is protected |
| pre-commit hook | the failing push is stopped locally | `--no-verify` exists |
| CI on the PR | the merge is blocked | only if the check is **required** |
| Required status check | the gate has teeth | someone with admin rights has to set it |

The chain is only as strong as its weakest link, and the weakest link is always the optional one. A workflow file that runs on pull requests while the branch allows merging with red checks is a report.

`references/ci-wiring.md` carries the exact GitHub Actions job, the required-status-check API call, the pre-commit config and the command that prints the checks the branch actually requires. Read it; do not reconstruct it from memory.

**EVIDENCE:** `requiredEvidence.ref` in the manifest, holding the check context string exactly as the repository reports it.

## Phase 5 - Run the audit

```powershell
powershell -NoProfile -File scripts\gate-audit.ps1 -Root .
# exit 0  every declared gate is a gate
# exit 1  at least one is not - each finding names the gate, the check id and the reason
# exit 2  the manifest is missing, unparsable, or not quality-gate/1
```

This is the barrier. `PLANNED`, `IMPLEMENTED` and "should work" are not outcomes here: the gate is either `0` or it is not a gate yet. Run it in CI too, so the manifest itself cannot rot:

```yaml
- name: Gate manifest is honest
  shell: pwsh
  run: ./scripts/gate-audit.ps1 -Root . -MaxAgeDays 90
```

`-MaxAgeDays` is off by default because no freshness threshold is invented here; set it when the owner wants stale proofs to expire.

## What the gate now guarantees

Write it down in `docs/quality/GATE-EVIDENCE.md`, because the next reader will assume more than it says.

| Claim | Enforced by | Not enforced |
|---|---|---|
| No swallowed errors | ESLint `no-empty`, PHPStan at `max` | a catch that logs and continues |
| No `any` | `@typescript-eslint/no-explicit-any: error` | a type assertion that hides the same gap |
| No debug output shipped | `no-console` | a logger call with the wrong level |
| No unhinted signatures | PHPStan `max` | whether the hint is right |
| A failing test fails the build | PHPUnit non-zero exit | whether the tests prove the change (`senior-test-adequacy`) |
| No unpaginated query | a project-specific rule in CI | a query that paginates badly |

The gate covers what a rule can express. Everything else stays a review judgement, and pretending otherwise is the failure this skill prevents.

## Checks the audit performs

| id | Refuses |
|---|---|
| `G0` | missing, unparsable, wrong-schema or stale manifest (exit 2) |
| `G1` | zero gates, a gate with no id, a duplicate id that hides a row |
| `G2` | `required` not `true` - the advisory check |
| `G3` | `runsIn` with no `ci` - the local-only gate |
| `G4` | `requiredEvidence` that does not name the setting blocking the merge |
| `G5` | `proof.exitCode` of `0`, missing, or not a process exit code |
| `G6` | a captured output file that is missing, empty, or never names the probe |
| `G7` | a probe outside the gate's `paths` - its rejection proves nothing |
| `G8` | a `configPath` that does not exist, an empty `paths`, a path matching no source file |
| `G9` | `severityPolicy.mode` other than `error`, or any rule set to `warn` |
| `G10` | `passedToday` not `true` - the gate that fails and gets disabled |
| `G11` | `TODO`, `TBD`, `unknown`, `n/a`, `-`, an empty string or a `<placeholder>` in a required field |
| `G12` | a PHPStan level below `max` with no `ratchet` record |
| `G13` | an exclusion with no owner, no date, no reason, a non-ISO date, or an expiry in the past |
| `G14` | a guarantee statement that is missing, empty, or not named in the manifest |

## Stop conditions

Stop and report; do not fill the gap with a guess.

1. **No CI provider at all.** There is no required check to point at. Report `unavailable: no CI provider`; do not mark `G4` satisfied. The gate can still be wired to pre-commit and recorded as advisory - with the advisory state written into `GATE-EVIDENCE.md`, never into a claim that the merge is blocked.
2. **Not a git repository.** Branch protection is not applicable. Report `unavailable: no remote/branch`; the local gate is still built and proven.
3. **No admin rights for the required check.** Report `unavailable: needs repository admin`, with the exact command from `references/ci-wiring.md`, and keep `requiredEvidence.type` at `none` so the audit stays red. A red audit is the correct state until an admin acts.
4. **A flag the installed tool does not support.** Report `unavailable: flag <x> not supported by <tool> <version>`; do not drop the rule silently and do not lower the threshold to make it pass.
5. **The gate will not reject the probe after one honest fix attempt.** Report the captured output and stop. Do not add further rules on top of a gate that has never fired.
6. **The tool cannot run on this host** (no PHP, no Node, missing extension). Report `unavailable: <tool> not installed` plus the install command. Never record an exit code you did not observe.
7. **The manifest cannot be made to pass without inventing a value.** Report the failing check id verbatim. `G11` exists so a fabricated value is louder than an honest gap.

## Sibling boundaries

| Skill | Owns | This skill must never |
|---|---|---|
| `senior-release-gate` | the go/no-go before a deploy | declare anything shippable, write a rollback plan, or judge a launch |
| `game-quality-gate` | a game's frame, memory, build-size and load gate, and it publishes `THRESHOLDS.md under `references/` in the game-quality-gate skill` | restate any number from that file - read the owner's file and cite it |
| `project-quality-chain` | the done/ship evidence block | restate or replace that block; hand it the exit codes instead |
| `senior-test-adequacy` | whether the tests prove the change, and coverage quality | set a coverage floor or judge assertion quality - this skill only requires a non-zero exit |
| `senior-code-craft` / `senior-code-review` | the code itself | review a diff here |
| `organizer` | where the manifest, the transcripts and the probe go | invent a second artifact location; the probe is the one file that lives in the source tree, for one command |

## Definition of done

- `scripts/gate-audit.ps1 -Root .` exits `0`.
- At least one gate has rejected a known-bad file, with the exit code and the transcript recorded in `quality-gate.json`.
- Every gate in the matrix is present at a passing threshold and carries the required-check reference.
- No exclusion exists without an owner and a date.
- `docs/quality/GATE-EVIDENCE.md` carries the guaranteed / not-guaranteed table, and the not-guaranteed half is not empty.
- Anything you could not verify is listed as `unavailable: <reason>` in the manifest or the guarantee statement - not as a pass.

## Sink retention

Gate logs are written under `.work/<YYYY-MM-DD>-<slug>/logs/`, never to the undated `.work/quality-gate/logs/`, so the organizer's successor sweep removes them with the finished run 24 hours after its newest file.
