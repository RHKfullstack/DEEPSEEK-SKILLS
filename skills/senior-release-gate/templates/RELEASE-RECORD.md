<!--
  RELEASE-RECORD template - copy to deploy/RELEASE-<version>.md and fill every key.

  This file is NOT a valid record. Every <angle-bracket> value is rejected by
  scripts/check-release-record.mjs with X04, on purpose: a template that passes
  its own gate is not a template.

  Validate before the deploy, and again after the observation window closes:

      node scripts/check-release-record.mjs --root . deploy/RELEASE-<version>.md
      node scripts/check-release-record.mjs --root . --stage closed deploy/RELEASE-<version>.md

  Grammar (strict, one key per line, key lines only inside the section that owns them):
    KEY: value
    GATE R<n>: PASS|FAIL|WAIVED | evidence=<locator>[ | owner=<Name> | control=<text> | expires=<YYYY-MM-DD>]
    CONDITION: <text> | owner=<Name> | expires=<YYYY-MM-DD> | monitoring=<locator>

  evidence= must contain a locator: an https URL, a repo-relative path, a
  sha256: digest, a commit sha, or key=value. "cosign verify passed" fails.

  `none` is an accepted sentinel meaning "does not apply, and this record says so".
  TODO, TBD, unknown, n/a, ... and <placeholders> are all rejected.

  Paths are repo-relative and are resolved against --root; a path that does not
  exist fails the gate. That is the point: a rollback plan that points at a file
  nobody can find is discovered during the incident, which is too late.
-->

# Release record — <project> <version>

## Header

RECORD_STATE: pre-deploy
PROJECT: <project-token>
VERSION: <version-token>

## Candidate

COMMIT: <40-hex-sha>
ARTIFACT_DIGEST: sha256:<64-hex>
BUILD_ID: <build-id-from-the-pipeline>
BUILT_ONCE: <yes|no>
PROMOTED_SAME_ARTIFACT: <yes|no>
CHANGELOG: <repo-relative-path-to-generated-changelog>
CHANGELOG_RANGE: <sha>..<sha>
FREEZE: <clean | cherry-picks:<sha>,<sha>>

## Verification

CI_RUN_URL: https://<ci-host>/<run-url>
CI_COMMIT: <the-sha-this-run-executed-on>
BRANCH_PROTECTION: <required|advisory>
TEST_CATEGORIES: <unit,integration,contract,migration,e2e — at least 3, e2e mandatory>
SECURITY_SCANS: <tool>@<version>,<tool>@<version>
SIGNATURE_VERIFY: <cosign verify <ref> | slsa-verifier verify-artifact <ref> | none>
HOT_PATH_CHANGED: <yes|no>
PERF_EVIDENCE: <metric=<name> p95_before=<ms> p95_after=<ms> n=<samples> | none>

## Migration

MIGRATION_COUNT: <0 or number-of-migration-files>
MIGRATION_ORDER: <expand,backfill,deploy,contract | none>
MIGRATION_REVERSIBLE: <yes | forward-only: <why-that-is-acceptable, 10+ chars>>
RESTORE_DRILL: <date=<YYYY-MM-DD> env=<env> file=<repo-relative-path> hash=<match|mismatch> | none>
BACKFILL: <chunked | none>

## Configuration

CONFIG_DIFF: <repo-relative-path-to-the-reviewed-config-diff>
SECRETS_ADDED: <0 or count — names only, never a value>
SECRETS_PRESENT_IN_TARGET: <yes|no|none-added>
FLAGS: <flag_a=off,flag_b=off | none>
FLAG_KILL_SWITCH: <deploy-free|deploy-required|none>

## Rollback

ROLLBACK_COMMAND: <the exact command an operator runs>
ROLLBACK_ARTEFACT: <repo-relative-path-that-must-exist — script, manifest or pipeline definition>
ROLLBACK_REHEARSAL: env=<env> date=<ISO-8601> result=<pass|fail>
ROLLBACK_TARGET_MINUTES: <integer>
OUTAGE_TOLERANCE_MINUTES: <integer, strictly greater than the line above>
ROLLBACK_TRIGGER: metric=<metric-name> threshold=<op><number e.g. >0.02>
PREVIOUS_DIGEST: sha256:<64-hex of the currently deployed artifact>

## Observability

DASHBOARD: <https URL or repo-relative path>
ALERTS: count=<n> runbook=<repo-relative-path>
RUNBOOK: <repo-relative-path; must equal the ALERTS runbook>
BUSINESS_INDICATOR: <metric.token>
LOG_CORRELATION_FIELD: <field.name>
ONCALL_ROSTER: <repo-relative-path>
RELEASE_AUTHOR: <Firstname Lastname>

## Deployment

STRATEGY: <all-at-once|rolling|blue-green|canary>
HEALTH_CHECKS: count=<n, at least 2> dependencies=<yes|no>
DEPLOY_WINDOW: start=<ISO-8601-with-offset> end=<ISO-8601-with-offset>
PRE_DEPLOY_POLICY: <repo-relative-path or https URL to the project's own release policy>
WITHIN_POLICY: <yes|no>
DEPLOY_COMMAND: <the exact command>
REPRODUCIBLE: <iac-only|manual-steps>

## Gate

<!-- R1..R17, each exactly once. R1, R2, R6, R12, R13 and R17 have no waiver path. -->

GATE R1: PASS | evidence=<locator for the artifact identity and the build-once proof>
GATE R2: PASS | evidence=<locator for the CI run on the exact shipped commit>
GATE R3: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R4: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R5: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R6: PASS | evidence=<locator for the migration ordering>
GATE R7: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R8: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R9: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R10: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R11: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R12: PASS | evidence=<locator for the rollback rehearsal log>
GATE R13: PASS | evidence=<locator for the previous artifact and the rollback script>
GATE R14: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R15: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R16: <PASS|FAIL|WAIVED> | evidence=<locator>
GATE R17: PASS | evidence=<locator for this record's decision and timestamp>

<!-- A WAIVED item needs all three:
     GATE R5: WAIVED | evidence=<locator> | owner=Firstname Lastname | control=<compensating control> | expires=YYYY-MM-DD
-->

## Decision

DECISION: <GO|GO WITH CONDITIONS|NO-GO|HOLD>
DECIDER: <Firstname Lastname — a person, not a team, not a role>
DECIDED_AT: <ISO-8601-with-offset>
OBSERVATION_WINDOW: start=<ISO-8601-with-offset> end=<ISO-8601-with-offset>

<!-- Only for GO WITH CONDITIONS, one line per condition:
CONDITION: <what is bounded and for how long> | owner=Firstname Lastname | expires=YYYY-MM-DD | monitoring=<metric or locator>
-->

## Close

SMOKE_RESULT: <pass|fail|pending>
HEALTH_ENDPOINT_RESULT: <pass|fail|pending>
BUSINESS_TXN_RESULT: <pass|fail|pending>
ERROR_RATE_VS_BASELINE: before=<pct> after=<pct>
WINDOW_CLOSED_AT: <ISO-8601-with-offset | pending>
FOLLOWUPS: <none | count=<n>>
