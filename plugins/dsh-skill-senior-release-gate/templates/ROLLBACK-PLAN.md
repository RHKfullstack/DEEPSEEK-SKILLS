<!--
  ROLLBACK-PLAN template - the artefact the record's ROLLBACK_ARTEFACT key points at.

  Why a separate file: a rollback paragraph inside a release record is read by
  whoever wrote it. A rollback PLAN is executed by whoever is on call at 03:00,
  who has never seen this release. It has to stand alone, name real paths, and
  carry the rehearsal result. The record cites this file by path; the checker
  fails if the path does not exist, so a plan that was never written cannot be
  cited as if it had been.

  Every section below is required. Delete a section and the plan stops being
  executable by a stranger, which is the only bar that matters.
-->

# Rollback plan — <project> <from-version> to <previous-version>

## Identity

- Release this plan rolls back: `<version>`, artifact `sha256:<64-hex>`
- Artifact it restores: `<previous-version>`, artifact `sha256:<64-hex>`
- Plan owner: `<Firstname Lastname>`
- Last rehearsed: `<YYYY-MM-DD>` in `<environment>`, result `<pass|fail>`

## Entry condition

The exact signal that starts the rollback. One metric, one comparison, one threshold — taken from a
dashboard that already existed *before* this release, so the threshold cannot have been fitted to the
evidence afterwards.

- Metric: `<metric.name>`
- Comparison: `<> | >= | <=` `<number>`
- Observed on: `<dashboard URL>`
- For at least: `<n>` minutes (a single scrape is noise)

Anyone may call the rollback on this signal without asking permission. Name that right here, because
the failure mode is a team waiting for approval while the error rate climbs.

- May trigger unilaterally: `<Yes — any on-call engineer>`

## Command

The exact command, with real values substituted. Not a description, not a link to a runbook that
contains a description.

```sh
<the exact command, copy-pasteable, with every flag and every identifier>
```

Prerequisites that must already be true at rollback time. Each one is a thing that has been discovered
missing during a real incident:

- Credentials for `<account>` are available to on-call: `<how you know>`
- The previous image/package is still pullable: `<registry path and the command that proves it>`
- The rollback runner/CI job exists: `<path to the pipeline definition>`
- Database is in a state the previous version can read: `<why, or which migration makes this false>`

## What this rollback does NOT undo

This is the section that prevents the most expensive mistake. Anything listed here survives the
rollback and must be handled separately.

- Side effects already emitted: `<messages published, emails sent, webhooks fired>`
- Records written by the new version: `<tables, formats, external systems>`
- Data deleted or transformed: `<table.column, with the restore source or "unrecoverable">`
- Third-party actions taken: `<payments captured, provisioning calls, licences issued>`
- Schema changes: `<which migrations are forward-only and therefore not reversed by this plan>`

For each line above, the compensating action or the acceptance of the loss is recorded in
`<path or the record's CONDITION line>`. "We will deal with it" is not a compensating action.

## Reversibility of the target

If the previous version cannot read the new schema, this rollback is not a rollback — it is a second
outage. State which is true:

- `<previous code tolerates the new schema because: ...>`
- `<or: the schema change is forward-only, so this plan must NOT be run after migration M### — the
  recovery path is <the actual recovery path>>`

## Rehearsal log

The last time this plan was executed end to end in a non-production environment. One row per rehearsal,
newest first. An un-rehearsed rollback plan is a hypothesis; the record's `ROLLBACK_REHEARSAL` key
carries the same result and the checker refuses a `fail`.

| Date | Environment | Command run | Observed result | Wall clock | Log |
|---|---|---|---|---|---|
| `<YYYY-MM-DD>` | `<env>` | `<the command>` | `<what actually happened>` | `<mm:ss>` | `<path to the log>` |

## Verification after rollback

How the operator proves the rollback worked, in order, before standing down:

1. `<health endpoint and the expected body>`
2. `<one key business transaction and the expected outcome>`
3. `<error rate back at the pre-release baseline, on which dashboard>`
4. `<data integrity check: the query and the expected result>`

## Escalation

- On-call: `<roster path>`
- Release author: `<Firstname Lastname>`
- Owner of the data change, if any: `<Firstname Lastname>`
- Decision to stop rolling back and fix forward instead: `<who may take it>`
