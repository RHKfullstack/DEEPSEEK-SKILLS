# Live ops — Aetherfall Reference Online

Status of this runbook: the reference server is implemented and tested locally; **no production host,
domain, TLS certificate, container image or off-host backup exists yet**. Rows below distinguish local
evidence from operations that still require the owner to choose a host and run the deployment drill.
The `live_ops` section exported into `backend/state-package.json` carries the same policy.

## 1. Deploy during live

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Restart strategy | Recreate the single `game-api` container after draining in-flight requests. This is not zero-downtime; two API replicas sharing one SQLite file are not supported. | `deploy/compose.reference.yaml` (`stop_grace_period: 30s`), `server/start.mjs` (`SIGTERM` handler awaits `server.close`) | Local HTTP lifecycle is covered by `node --test tests/rules.test.mjs tests/reference.test.mjs` → 4 pass. Container recreate is **NOT VERIFIED** on a production host; Docker is absent here. |
| Drain procedure | Docker sends `SIGTERM`; `server.close()` stops accepting new connections and finishes in-flight requests; the reverse proxy returns 502 only after the upstream is gone. | `server/start.mjs` `shutdown()`; Caddy `reverse_proxy game-api:8080` | `node scripts/export-state.mjs` / local tests prove request lifecycle, not container signal timing. Host drain drill **NOT YET RUN**. |
| Drain timeout | 30 seconds; Docker sends `SIGKILL` after this grace period. A deploy fails rather than force-killing in-flight commits during normal operation. | `deploy/compose.reference.yaml` `stop_grace_period: 30s` | Read from compose; host timer drill **NOT YET RUN**. |
| Player-visible message | Client shows “Server restarting; your saved progress is safe.” and retries only idempotent commits with the same server request id. | Client responsibility; retry contract enforced in `server/economy.mjs` | Cheat test `cheat.repeated_packet_replays_once` proved duplicate commit returns stored response. |
| Order of shards | One primary shard only. Stop it, replace it, then start the new container. Multi-shard ordering does not apply. | `shards` in exported state package | Exported package records one shard `primary`. |

## 2. Rollback

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Previous build | Each release is tagged immutably as `game-api:<BUILD_ID>` and kept for two releases. No production baseline exists yet; record the first image digest before opening traffic. | `deploy/compose.reference.yaml` (`image: game-api:${BUILD_ID}`) | Host image retention **NOT YET VERIFIED** (Docker unavailable). |
| Schema compatibility | SQLite DDL uses `CREATE TABLE IF NOT EXISTS` and additive tables/indexes. Rolling back to the previous build is allowed only if that build accepts `save_version` 1..2 and ignores new columns; a destructive migration requires expand/contract first. | `db/schema.sql`, `core/rules.mjs` `SAVE_CURRENT_VERSION = 2` | `check-state-model.ps1` verified `save.chain` 1..2, `save.futureRejected`, 39/39 checks; production rollback drill **NOT YET RUN**. |
| Data written by the new build | Rows from newer builds remain in the volume. Never point an older build at a save version above its `SAVE_CURRENT_VERSION`; keep the rollback build compatible or restore the pre-deploy backup. | `server/saves.mjs` `migrateSave` future-version rejection | `save.versioned_and_value_free` cheat check returned 409 `future_save_rejected` for version 3. |
| Rollback command | `BUILD_ID=<previous-tag> docker compose --env-file deploy/.env -f deploy/compose.reference.yaml up -d --no-build game-api` | `deploy/compose.reference.yaml` | **NOT YET RUN** on a host; no previous production build exists. |
| Point of no return | Raising `SAVE_MIN_SUPPORTED_VERSION` above a version held by live saves, or applying a destructive schema migration. Neither has happened. | `core/rules.mjs`; `db/schema.sql` | Current minimum is 1; old saves accepted and migrated on read. |

## 3. Hotfix

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Balance / drop-rate change | Economy tables live in `core/rules.mjs` (`SHOP_OFFERS`, `CRAFT_RECIPES`, `DAILY_REWARD`, `OFFLINE_INCOME`). Changing them requires a code review, tests, a new `BUILD_ID` and redeploy. A runtime feature-flag table is **not shipped**. | `core/rules.mjs`; exported `GET /v1/catalog` reads the same rules | `node --test tests/rules.test.mjs` proved deterministic price/cap values. Host hotfix drill **NOT YET RUN**. |
| Why not a client patch | Clients send `kind` + allowlisted params (`sku`, `recipeId`, `mailId`) only. Price, quantity, reward and output are selected from server tables inside `server/economy.mjs`. | `server/economy.mjs` `validateIntentEnvelope` and commit handlers | Cheat checks `cheat.changed_price_fields_rejected`, `cheat.changed_price_same_request_rejected`, `shop.server_price_committed`. |
| Flag owner | Any future balance flag must be changed by `game-operations-lead` and emit an admin audit row. No flag exists in this reference version, so there is nothing to flip yet. | Not implemented; pre-launch gap | **NOT VERIFIED** — no flag or admin UI shipped. |

## 4. Economy correction

Status: **IMPLEMENTED AND TESTED locally; approval identity is only an operator-asserted label and the
production drill has not run.** The runner is `scripts/economy-correction.mjs`; `--approver
game-operations-lead` is a literal CLI assertion, not authenticated approval. Before paid/competitive
launch, wrap `--apply` in verified OS/service identity or signed approval-ticket verification, then
rehearse dry-run, approval, apply and reversal on a copy of the production database and record the ticket.
Manual SQL against wallets or inventories is never a correction: it bypasses append-only ledgers and
audit rows.

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Script | `node scripts/economy-correction.mjs --db /data/reference.sqlite --request correction.json --ticket <ticket-id> --approver game-operations-lead --dry-run|--apply` | `scripts/economy-correction.mjs`; exported `live_ops.economy_correction.artifact` | Local file-backed evidence: dry-run exited 0 with zero writes; apply exited 0 and appended one mutation and audit row. Production-host drill **NOT YET RUN**. |
| Dry-run output | Prints JSON with `mode: "dry_run"`, `status: "planned"`, zero `writes`, `would_write` counts, account, currency, integer delta, before/after balance, ticket, operation id and idempotency key. Opens SQLite read-only. | `scripts/economy-correction.mjs` `runEconomyCorrection` / `buildDryRunPlan` | Local evidence `corrections-dry-run-grant.txt`: before 400, after 600, all write counts 0; test asserts DB row counts and balance unchanged. |
| Approver (operator-asserted label only) | Explicit `--approver game-operations-lead` and `--ticket <id>` required. The approver value is only a literal operator-asserted label; it is **not authenticated identity**. Any other label is refused `approver_not_authorized`; results and audit metadata record `approval_assertion: "operator_asserted_label_not_authenticated"`. Ticket is stored on the correction and in audit `after` JSON. | `scripts/economy-correction.mjs` `validateApproval`; `live_ops.economy_correction.approver` and `approval_authentication` | Automated correction test proved mismatched label wrote nothing; applied audit row had `actor_type=admin`, `actor_id=game-operations-lead`, `approval_assertion` asserted-label marker and ticket id. **Production enforcement of verified OS/service identity or a signed approval ticket is NOT IMPLEMENTED and is required before launch.** |
| Rows written | One transaction updates the wallet, appends one `audit_log` row, appends one `currency_mutations` row and inserts one `economy_corrections` row with the same request id. Replayed identical request returns `already_applied`, `duplicate: true`, `writes: 0`; changed payload returns `request_id_conflict`. | `BEGIN IMMEDIATE`; `uq_currency_mutation`; `economy_corrections` primary key; append-only triggers on corrections, ledger and audit | File-backed local evidence: apply dry-run→apply added exactly 1 mutation + 1 audit + 1 correction; duplicate apply added zero. Test `economy-correction.test.mjs` passed. |
| Reversal | A reversal is a new correction with a new `request_id`, the same account and currency, `delta_minor` exactly negating the original, and `reverses_request_id` pointing at the original. Original ledger/audit rows are untouched. A second reversal of the same correction is refused `already_reversed`; reversing a reversal is refused. | `validateReversal`; `uq_correction_reversal` partial unique index; database triggers | File-backed evidence: grant `corr-2026-12-15-001` +200 then reversal `corr-2026-12-15-002` −200 appended a new `op-admin-correction-deduct` mutation with before 600 → after 400; original grant row still +200. Automated test repeated the same proof. |
| Query to find corrections | `SELECT a.*, c.ticket_id, c.reason, c.reverses_request_id, c.approver FROM audit_log a LEFT JOIN economy_corrections c ON c.request_id = a.request_id WHERE a.actor_type = 'admin' ORDER BY a.seq;` using `uq_audit_sequence` for ordered export and `ix_correction_account` for per-account history. | `db/schema.sql`; `server/ledger.mjs` writes audit `after` metadata with `ticket_id`, `correction_request_id`, `correction_reason` and `reverses_request_id` | Exported `state-package.json` includes the admin audit rows joined to the appended mutations; `check-state-model.ps1` passed. |

## 5. Incident and compensation

| Field | Value | Enforced at | Verified by |
|---|---|---|---|
| Status page | Operator-managed page on the chosen game domain, linked from launcher/community; URL does not exist until the owner chooses hosting. | `live_ops.incident_status`; deployment runbook | **NOT YET CREATED** — no public host chosen. |
| First player-facing update | Within 15 minutes of confirmed outage by `game-operations-lead`. | Incident procedure below | Process is manual; no pager integration is shipped. |
| Compensation trigger | Primary-shard outage longer than 60 minutes affecting player value. | `live_ops.compensation_policy` | **NOT YET VERIFIED** in production. |
| Compensation amount | 100 gold per affected account, recorded in the ticket and exported `live_ops.compensation_policy`. | `scripts/export-state.mjs` `COMPENSATION_GOLD_MINOR = 100` | Exported state package `live_ops` inspected; gate passed. |
| Compensation path | Same audited correction script as section 4 with a support ticket id: dry-run, approval via verified OS/service identity or signed approval ticket, then apply. | `scripts/economy-correction.mjs`; `live_ops.compensation_policy` | Runner tested locally on file-backed DB; verified-identity/signed-ticket enforcement and production-host compensation drill **NOT YET RUN**. |
| Post-incident | Written review in the operator incident log within 5 business days, signed by `game-operations-lead`; action items tracked to closure. | Operational policy | **NOT YET RUN** in production. |

## 6. Stop conditions for this runbook

- The previous build is not retained or has never been rolled back on the chosen host.
- A schema change has no compatible rollback path or verified backup.
- The correction script cannot produce a dry run or the approver is unnamed.
- `--apply` can still be invoked with only an asserted `--approver` label without verified OS/service identity or signed approval-ticket verification.
- A compensation amount is absent from the package/ticket, or a correction would require manual SQL.
- A “Verified by” cell would have to claim a host, TLS, backup or container drill that was not actually run.
