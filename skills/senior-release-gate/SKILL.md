---
name: senior-release-gate
description: Use before a deploy, launch, migration or production change, or when asked whether something is ready to ship. Ships a release record with 17 fixed items that refuses a GO carrying an unproven line, a missing rollback artifact or an unnamed decider.
---

# Senior Release Gate

Decide, on evidence already recorded, whether one specific artifact may go to production: every gate
item is proven by something a stranger can open, rollback is rehearsed against a file that exists, and
a named person said go at a recorded time.

> **The gate is a file, not a paragraph.** The output of this skill is `deploy/RELEASE-<version>.md`
> validated by `scripts/check-release-record.mjs`. A release conversation with no record is not a gate
> decision, and it does not matter how correct the conversation was.

## Stop conditions

Stop and report, rather than fill the record by inference. Each of these is a state where the honest
action is to halt the release, not to write something plausible.

1. **The record is being written after the deploy.** `RECORD_STATE: pre-deploy` must exist before the
   deploy window opens. A record reconstructed afterwards is a narrative; mark the release NO-GO in
   the record's own terms and say the evidence is retrospective.
2. **No artifact identity.** Without a `sha256:` digest and a build ID there is nothing to decide
   about. Do not proceed with "the latest build".
3. **CI cannot be tied to the exact shipped commit.** Stop. Do not reason about "probably the same
   code"; `CI_COMMIT` differing from `COMMIT` is the single most common false GO.
4. **The rollback artefact does not exist.** No script, no manifest, no pipeline definition on disk —
   stop. A rollback plan that points at a missing file is discovered during the incident.
5. **The rollback has never been executed anywhere.** Stop, or record the item FAIL and decide NO-GO.
   A rollback procedure that has only ever been read is a hypothesis.
6. **No named decider is available.** `DECIDER` is a person, not a team, a role or a rota. If nobody
   will put their name on it, the decision is HOLD by definition.
7. **A migration is in the release and its ordering or its lock impact is unanalysed.** Stop and hand
   the measurement to `senior-data-migration-safety`; do not summarise it from this file.
8. **A threshold must be invented to decide.** Do not invent it. The tolerance, the error-budget floor
   and the alert threshold come from the project's own policy file, cited in `PRE_DEPLOY_POLICY`. If
   no such file exists, that is the finding — record it and stop.
9. **The gate shows a FAIL on a no-waiver item.** There is no GO and no GO WITH CONDITIONS. Decide
   NO-GO or HOLD and stop.

Stop conditions are not advisory. Each maps to a key the checker refuses to leave blank or
contradictory (see the item table below).

## When this applies

- A release candidate exists and a go/no-go decision is required.
- A deployment is being prepared: production, a tenant upgrade, an on-premise install, a firmware rollout.
- A change needs a maintenance window, a schema migration, or a flag flip.
- A previously failed release is being retried.

**When it does not.** Nothing is built yet (design review, threat model). The decision is about one
pull request's quality (code review, work audit). The system is failing right now (incident response;
the gate applies to the fix-release afterwards).

## The record

Copy `templates/RELEASE-RECORD.md` to `deploy/RELEASE-<version>.md` in the repository, and fill it.
It is a committed deliverable read after the deploy, not a scratch file — never place it in the
run sink.

Eleven sections in fixed order: `Header`, `Candidate`, `Verification`, `Migration`, `Configuration`,
`Rollback`, `Observability`, `Deployment`, `Gate`, `Decision`, `Close`. Lines are `KEY: value`;
prose between keys is legal and satisfies nothing.

Two states, and the validator distinguishes them:

```bash
# before the deploy window opens
node scripts/check-release-record.mjs --root . deploy/RELEASE-2.14.0.md

# after the observation window closes
node scripts/check-release-record.mjs --root . --stage closed deploy/RELEASE-2.14.0.md
```

Exit `0` the record is valid for its state; exit `1` it is not, one `FAIL <code> <where>: <message>`
line per finding; exit `2` usage error and no verdict was reached. `--root` is required: every path
the record claims is resolved against it and **must exist**, which is how "the rollback plan points at
a file that does not exist" stops being possible.

`none` is an accepted sentinel meaning "does not apply, and this record says so". `TODO`, `TBD`,
`unknown`, `n/a`, `<placeholder>` and `...` are rejected wherever they appear.

## The 17 gate items

Every item appears exactly once as `GATE R<n>: PASS|FAIL|WAIVED | evidence=<locator>`. `evidence=`
must contain a locator — an https URL, a repo-relative path, a `sha256:` digest, a commit SHA, or
`key=value`. "cosign verify passed" fails the checker; that is the point, because it cannot be
followed.

| ID | Item | A PASS must point at | Waiver |
|---|---|---|---|
| R1 | artifact-identity | the digest + build ID, and proof the same artifact was promoted, not rebuilt | **no waiver** |
| R2 | verification-ci-sha | the CI run whose commit equals `COMMIT` | **no waiver** |
| R3 | branch-protection | the protection settings showing the checks are required, not advisory | waivable |
| R4 | security-scans | the scan report, with each tool and its version | waivable |
| R5 | signature-provenance | the `cosign` / `slsa-verifier` output for this digest | waivable |
| R6 | migration-ordering | the phase order `expand,backfill,deploy,contract` | **no waiver** |
| R7 | migration-reversible | the schema rollback, or the `forward-only:` reason | waivable |
| R8 | restore-drill | the restore log, with a matching hash | waivable |
| R9 | config-diff | the reviewed diff file | waivable |
| R10 | secrets-present | names only, confirmed present in the target before deploy | waivable |
| R11 | flags-default-off | the flag list, every risky flag `=off`, kill switch `deploy-free` | waivable |
| R12 | rollback-rehearsed | the rehearsal log from a non-production environment, `result=pass` | **no waiver** |
| R13 | rollback-artefact | the rollback file on disk plus the previous digest | **no waiver** |
| R14 | observability | dashboard, alert count, and one business indicator | waivable |
| R15 | capacity | load evidence for a hot-path change, or `HOT_PATH_CHANGED: no` | waivable |
| R16 | deploy-mechanics | health-check definition, window, policy and the reproducible command | waivable |
| R17 | decision-record | this record's decision, its decider and its timestamp | **no waiver** |

A `WAIVED` item needs `owner=<a person>`, `control=<what compensates>` and `expires=<YYYY-MM-DD>`.
Without all three the waiver is a blank, and the checker says so. Waiving a no-waiver item is refused
outright — artifact identity, the CI-to-commit binding, migration ordering, a rehearsed rollback, a
resolvable rollback file and the named decision are the six things a release cannot proceed without.

## The eight phases — only the delta

Each phase states what *this* skill decides. Where a sibling owns the measurement, the bar is theirs
and this file does not restate it; the record carries their verdict, not their method.

**1. Candidate.** Pin the identity: `COMMIT`, `ARTIFACT_DIGEST`, `BUILD_ID`, `CHANGELOG`,
`CHANGELOG_RANGE`, `FREEZE`. The one decision here is *promoted, not rebuilt* — a per-environment
build is a different artifact, so `BUILT_ONCE` and `PROMOTED_SAME_ARTIFACT` are both `yes` or the
release has no tested binary. Build provenance depth is `senior-supply-chain-audit`'s call.

**2. Verification.** Record `CI_RUN_URL`, `CI_COMMIT`, `BRANCH_PROTECTION`, `TEST_CATEGORIES`,
`SECURITY_SCANS`, `SIGNATURE_VERIFY`. The decision is the **commit binding**: `CI_COMMIT` must be the
shipped `COMMIT`. Which checks are required and how the pipeline enforces them is
`senior-quality-gate`'s ground — this phase records whether that gate ran on this SHA, and whether
test categories include an end-to-end case. Scan thresholds belong to `senior-supply-chain-audit`;
record the tool versions and their verdict.

**3. Data and schema.** Record `MIGRATION_COUNT`, `MIGRATION_ORDER`, `MIGRATION_REVERSIBLE`,
`RESTORE_DRILL`, `BACKFILL`. Lock impact, expand/contract mechanics, batching and re-runnability are
`senior-data-migration-safety`'s bar — a PASS here is the gate summary and does not mean that skill's
bar was met. Two things this phase does decide: the phases appear in the order
`expand,backfill,deploy,contract`, and the restore drill carries `hash=match` from a real restore.

**4. Configuration and flags.** Record `CONFIG_DIFF`, `SECRETS_ADDED`,
`SECRETS_PRESENT_IN_TARGET`, `FLAGS`, `FLAG_KILL_SWITCH`. Secrets are confirmed present in the target
*before* the deploy, by name only. Every risky flag ships `=off` and its kill switch is `deploy-free`;
shipping a flag `=on` is a FAIL, not a preference.

**5. Rollback.** Record `ROLLBACK_COMMAND`, `ROLLBACK_ARTEFACT`, `ROLLBACK_REHEARSAL`,
`ROLLBACK_TARGET_MINUTES`, `OUTAGE_TOLERANCE_MINUTES`, `ROLLBACK_TRIGGER`, `PREVIOUS_DIGEST`. Write
the plan from `templates/ROLLBACK-PLAN.md` — an operator at 03:00 who has never seen this release has
to be able to run it. Three checks do the work: the artefact path resolves on disk; the rehearsal
`result=pass`; and `ROLLBACK_TARGET_MINUTES` is **strictly less than** `OUTAGE_TOLERANCE_MINUTES`,
both as integers, both taken from the project's policy. The plan must also name what the rollback does
*not* undo — messages sent, payments taken, rows written.

**6. Observability.** Record `DASHBOARD`, `ALERTS`, `RUNBOOK`, `BUSINESS_INDICATOR`,
`LOG_CORRELATION_FIELD`, `ONCALL_ROSTER`, `RELEASE_AUTHOR`. The delta is narrow: does the behaviour
this release adds appear in a dashboard and an alert, with a runbook that is the *same file* the alert
points at? What good alerting is belongs to `senior-reliability-review`.

**7. Deployment mechanics.** Record `STRATEGY`, `HEALTH_CHECKS`, `DEPLOY_WINDOW`,
`PRE_DEPLOY_POLICY`, `WITHIN_POLICY`, `DEPLOY_COMMAND`, `REPRODUCIBLE`. `HEALTH_CHECKS` needs at least
two checks and `dependencies=yes`: a probe that only proves the process is up passes the rollout
straight into a failing state. `WITHIN_POLICY` compares the observed pre-deploy state against the
project's own release policy, cited in `PRE_DEPLOY_POLICY` — the error budget and the alert state are
read from there, with the numbers recorded, never assumed.

**8. Decision and close.** Record `DECISION`, `DECIDER`, `DECIDED_AT`, `OBSERVATION_WINDOW`, and
`CONDITION` lines if any. Then, after the window, `SMOKE_RESULT`, `HEALTH_ENDPOINT_RESULT`,
`BUSINESS_TXN_RESULT`, `ERROR_RATE_VS_BASELINE`, `WINDOW_CLOSED_AT`, `FOLLOWUPS`, and flip
`RECORD_STATE` to `closed`. "Deployed" is not "working": the record stays `pre-deploy` until the
window has actually closed, and `--stage closed` refuses a close that precedes its own window.

## Decision vocabulary

- **GO** — every item PASS, `WITHIN_POLICY: yes`, and no waiver anywhere. The checker enforces this:
  a GO with any `FAIL` or any `WAIVED` item is refused, and so is a GO where the rollback file does
  not resolve, the rehearsal failed, the signature is `none`, a secret is missing, a flag ships on, or
  a hot path changed with no performance evidence.
- **GO WITH CONDITIONS** — at least one `CONDITION:` line, each with a person, an expiry and a
  monitor. A conditional GO with no condition is a GO, and the checker treats it as one.
- **NO-GO** — a FAIL on verification, data safety, rollback or artifact identity. Waivers do not exist
  for these. A NO-GO record must show at least one FAIL or WAIVED item, so the refusal is explained.
- **HOLD** — a dependency outside this release is blocking. Re-run the **whole** gate when it clears,
  not only the failed item, and record the re-run as a new `DECIDED_AT`. A HOLD with no later record
  is indistinguishable from a decision nobody revisited.

## Ownership boundaries

| Ground | Owner | This skill's delta |
|---|---|---|
| Making CI fail, required checks, static analysis | `senior-quality-gate` | records that the gate ran on the shipped SHA; never redefines what passing means |
| Migration mechanics: locks, batching, expand/contract depth | `senior-data-migration-safety` | records the phase order and the restore-drill result; does not measure |
| The owner's approval of a preview | `live-preview-gate` | a preview approval is **not** a gate decision; the release record needs its own `DECIDER` and `DECIDED_AT` |
| SLOs, alerts, error budgets, on-call quality | `senior-reliability-review` | records whether the new behaviour is visible and whether the roster covers the window |
| Dependency, lockfile, SBOM, provenance depth | `senior-supply-chain-audit` | records the scan verdict and the signature transcript |
| The done/ship evidence block | `project-quality-chain` | records the release decision, not the implementation evidence |
| Where the record and its evidence files live | `organizer` | the record is a committed deliverable under `deploy/`, never in `.work/` |

## Anti-default rules

These exist so a fluent paragraph cannot satisfy this skill.

1. **A claim without a locator is not evidence.** Every `GATE` line carries something a stranger can
   open. The checker refuses evidence with no URL, path, digest, commit or `key=value`.
2. **A path claim is a disk claim.** `ROLLBACK_ARTEFACT`, `CHANGELOG`, `CONFIG_DIFF`, `RUNBOOK`,
   `DASHBOARD`, `ONCALL_ROSTER`, `PRE_DEPLOY_POLICY` and the restore-drill file are resolved against
   `--root` and must exist. Citing a rollback script that was never written fails, as it should.
3. **A number without a comparison is decoration.** `ROLLBACK_TARGET_MINUTES` is compared to
   `OUTAGE_TOLERANCE_MINUTES`; `CI_COMMIT` is compared to `COMMIT`; `PREVIOUS_DIGEST` is compared to
   `ARTIFACT_DIGEST` and must differ. Three relations, each of which catches a real incident class.
4. **A waiver without a person is blank.** Owner, compensating control and expiry, all three, or the
   waiver does not exist — and six items cannot be waived at all.
5. **The item set is fixed at 17.** The checker rejects a missing item and an invented one. An agent
   cannot choose the items it is able to pass.
6. **Every threshold comes from the project.** `PRE_DEPLOY_POLICY` names the file; the record carries
   the observed values. No budget, tolerance or alert level is invented in a release record — if the
   policy does not state it, that is the finding.

## What the checker honestly cannot do

State this when reporting a gate, so nobody over-trusts it. The checker proves the record is
complete, sourced, internally consistent, and that every path it claims resolves on disk. It **cannot**
prove a command was executed, that a dashboard renders, that a scan really ran, or that the person
named as `DECIDER` actually said go. It is an artifact gate, not a release oracle: it refuses a
record that could not be true, and it does not certify one that could.

Free-text `evidence=` is not path-checked, deliberately — evidence often cites container-internal
paths a release runner cannot resolve, and a false failure teaches people to bypass the gate. The
authoritative path keys are checked; the evidence locator is checked for *form*.

## Sink retention

Every evidence path the checker reads (the changelog, the config diff, the restore log) is a committed project file, never a path under `.work/<run>/`. The successor sweep purges a finished run 24 hours after its newest file, and a cited sink path fails the record afterwards.

## Sources

- [Google SRE Workbook](https://sre.google/workbook/table-of-contents/) — release engineering,
  canarying and rollback practice. Supports phases 5 and 7.
- [Google SRE Book](https://sre.google/sre-book/table-of-contents/) — monitoring and error budgets.
  Supports the `PRE_DEPLOY_POLICY` and `WITHIN_POLICY` pair: the budget is read from policy, not
  invented here.
- [DORA](https://dora.dev/) — change failure rate and failed-deployment recovery. Supports the
  rehearsal requirement (R12): recovery time is a measured property, not a claim.
- [SLSA v1.1 levels](https://slsa.dev/spec/v1.1/levels) and the [v1.1 spec index](https://slsa.dev/spec/v1.1/)
  — build levels and the separate source track. Supports R1's built-once requirement.
- [Sigstore](https://www.sigstore.dev/) and the [Cosign verification docs](https://docs.sigstore.dev/cosign/verifying/verify/)
  — signing and verifying the released artifact. Supports R5.
- [12-Factor App — Config](https://12factor.net/config) — config and build/release/run separation.
  Supports R10 and `PROMOTED_SAME_ARTIFACT`.
- [NIST SP 800-218, SSDF](https://csrc.nist.gov/pubs/sp/800/218/final) — RV.2 and RV.3, assess and
  analyse vulnerabilities before release. Supports R4.
- [Architecture Decision Records](https://adr.github.io/) — record a decision with its context and
  consequences. Supports the shape of `## Decision`: decision, decider, timestamp.

Source URLs were not re-fetched while this file was revised: outbound TLS fails on the authoring host.
The citations are carried from the previous revision unaltered, and no threshold, fee, regulation or
statistic is drawn from any of them.
