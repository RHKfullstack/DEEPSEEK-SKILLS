# Live ops - the runbook this backend must ship

Copy to `backend/live-ops.md` and fill every `TODO`. This file is read at 03:00 by whoever is on call,
so a row that says "roll back if needed" is a failed row. The gate cannot check this file; the review
can, and `live_ops` in `backend/state-package.json` must agree with it.

## 1. Deploy during live

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Restart strategy | TODO rolling per shard / blue-green with drain | TODO file:line (deployment config) | TODO the command that proves it |
| Drain procedure | TODO what the shard stops accepting, what it finishes, how long it waits | TODO | TODO |
| Drain timeout | TODO seconds - after this the deploy fails, it does not force-kill | TODO | TODO |
| Player-visible message | TODO what the client shows during a drain | TODO | TODO |
| Order of shards | TODO which shard goes first and why | TODO | TODO |

A deploy that can run at peak without a drain step is not shippable: state the drain or delete the row.

## 2. Rollback

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Previous build | TODO build id, kept deployable for TODO releases | TODO | TODO |
| Schema compatibility | TODO why the previous build can read the current schema (expand/contract reference) | TODO | TODO |
| Data written by the new build | TODO what the old build does with rows the new one wrote | TODO | TODO |
| Rollback command | TODO the exact command | TODO | TODO the date it was last run |
| Point of no return | TODO the migration or flag after which rolling back is not allowed | TODO | TODO |

## 3. Hotfix

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Balance / drop-rate change | TODO the server-side data or flag that carries it | TODO | TODO |
| Why not a client patch | TODO the reason a client patch cannot ship it | - | - |
| Flag owner | TODO who can flip it and who can see it was flipped | TODO | TODO audit row |

## 4. Economy correction

A correction is a scripted, audited grant or deduct. Manual SQL is not a correction; it is an
unaudited mutation, and the game-backend gate has no way to see it.

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Script | TODO path and flags (`--request`, `--dry-run`, `--apply`) | TODO | TODO |
| Dry-run output | TODO what the dry run prints and who reads it | TODO | TODO |
| Approver | TODO role that must approve before `--apply` | TODO | TODO |
| Rows written | TODO which `currency_mutations` / `inventory_events` / `audit_log` rows it writes | TODO | TODO |
| Reversal | TODO how a wrong correction is itself corrected (a new correction, never an UPDATE) | TODO | TODO |
| Query to find corrections | TODO the audit query, with the index it uses | TODO | TODO |

## 5. Incident and compensation

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Status page | TODO URL and who updates it | TODO | TODO |
| First player-facing update | TODO within how many minutes | TODO | TODO |
| Compensation trigger | TODO the outage length and affected shard rule | TODO | TODO |
| Compensation amount | TODO value, currency, and where that number is recorded | TODO | TODO |
| Compensation path | TODO the same audited script as section 4, with the ticket id | TODO | TODO |
| Post-incident | TODO where the review is written and who signs it | TODO | TODO |

## 6. Stop conditions for this runbook

Stop, and say the runbook is incomplete, when:

- the previous build is not deployable, or has never been rolled back once - the rollback row is a
  hypothesis until it has been executed;
- a schema change has no expand/contract path to the previous build (`senior-data-migration-safety`);
- the correction script cannot produce a dry run;
- the compensation amount is not recorded anywhere a player or regulator could be shown;
- a row's `Verified by` column is empty - an unverified procedure is a rumour.
