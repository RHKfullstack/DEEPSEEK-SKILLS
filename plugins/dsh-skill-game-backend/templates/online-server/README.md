# Online server reference template — server-authoritative game backend

A copyable, zero-dependency Node 24 + SQLite reference backend for the `game-backend` skill. It is a
working starter for accounts, versioned cloud saves, server-priced purchases, server-granted rewards,
server-clock offline income, a derived leaderboard and server-enforced rate limits. Every value-bearing
mutation is committed transactionally with server-issued request ids, append-only currency/inventory
ledgers and joined gapless audit rows, then exported into the skill's state package.

When copying this folder into a game, rename `gitignore` to `.gitignore` so local databases and
exports stay out of git.

## Status: what is real

| Area | Status | Evidence / boundary |
|---|---|---|
| Reference server + rules + quests | **IMPLEMENTED, TESTED** | `node --test tests/rules.test.mjs tests/reference.test.mjs tests/economy-correction.test.mjs tests/quests.test.mjs` → 8 tests pass |
| Cheat/fault scenarios | **PASSED** | `node tests/run-cheat-tests.mjs` → 29 checks pass on file-backed evidence DB |
| Server-authoritative quests | **IMPLEMENTED, TESTED locally** | `GET /v1/quests`, `quest_claim` intent, 12 main/daily/weekly/achievement quests, persistent SQLite state, server-clock period watermarks, chest/level/battle hooks; `tests/quests.test.mjs` covers reset, backwards clock, exploit and restart |
| State export + gate | **PASSED** | `check-state-model.ps1` → `CHECKS: 39 passed, 0 failed`, `STATE MODEL CHECK: PASS` |
| Online backup | **PASSED locally** | `node scripts/snapshot-db.mjs` → `integrity=ok`, sha256 printed |
| Authority/failure rows | **PASSED** | 10 HTTP + 8 realtime authority rows and 7 HTTP + 7 realtime failure rows; `scripts/export-net.mjs --check` reports current; `check-netcode.mjs` PASS 470 checks |
| Docker/Caddy deployment files | **IMPLEMENTED, NOT EXECUTED** | Docker is absent on the build host; compose/Caddyfile not started. `ops/managed-deployment.mjs` and `.test.mjs` cover the process lifecycle; local loopback HTTPS was tested with pinned self-signed cert |
| Nakama + PostgreSQL runtime | **VERIFIED SUBSET on real Nakama 3.42 + PostgreSQL 18.7** | `deploy/nakama/modules/main.js`; `tests/nakama/proof.mjs`; auth, versioned save, 12 quests, intents, exactly-once ledger claims and restart persistence proven. Not parity: see [docs/NAKAMA.md](docs/NAKAMA.md) |
| Public deployment | **NOT PERFORMED** | Need owner-supplied durable host/domain/DNS/firewall/cert; host lacks Docker/Caddy/Tailscale and env has no domain/provider credentials. Existing owner cloudflared untouched |
| Economy correction + launch controls | **IMPLEMENTED, TESTED locally** | `scripts/economy-correction.mjs` direct label is asserted only; `ops/approval-tool.mjs` + `ops/approved-correction.mjs` add Ed25519 signed tickets. `ops/payment-webhook.mjs`, `recovery-email.mjs`, `fraud-review.mjs`, `restore-drill.mjs` are tested offline; live provider/SMTP credentials and route wiring are still pending. See [docs/OPERATIONS.md](docs/OPERATIONS.md) |
| Realtime gateway | **IMPLEMENTED, OPT-IN, PASSED** | `realtime/` zero-dependency authoritative 60 Hz simulation/20 Hz snapshots WebSocket gateway; real 150 ms RTT / 2% frame-drop relay drill PASS; 26 realtime tests pass; see [realtime/README.md](realtime/README.md) |

The complete reference implementation uses SQLite (`node:sqlite`); the real Nakama runtime subset uses
PostgreSQL 18.7. See [docs/RUNBOOK.md](docs/RUNBOOK.md) for deployment, [docs/NAKAMA.md](docs/NAKAMA.md)
for the proven Nakama subset, [docs/OPERATIONS.md](docs/OPERATIONS.md) for launch controls and
[backend/live-ops.md](backend/live-ops.md) for the runbook that matches the `live_ops` export.

## Quick start

Requires Node 24+ (for built-in `node:sqlite` and built-in `fetch` in tests). No `npm install` is needed.

```powershell
cd templates/online-server
node --test tests/rules.test.mjs tests/reference.test.mjs tests/economy-correction.test.mjs tests/quests.test.mjs
node tests/run-cheat-tests.mjs --db var/demo.sqlite
node scripts/export-state.mjs --db var/demo.sqlite --out backend/state-package.json --exported-by operator --build local-demo
powershell -NoProfile -ExecutionPolicy Bypass -File <game-backend-skill>/scripts/check-state-model.ps1 -Package backend/state-package.json
node server/start.mjs
```

The server binds `127.0.0.1:8080` by default. Set `HOST`, `PORT`, `DB_PATH`, `BUILD_ID`, `GAME_NAME`,
`EXPORTED_BY`; set `TRUST_PROXY=1` only behind a trusted reverse proxy. Never expose port 8080 directly.
`server/start.mjs` logs one startup line and shuts down on `SIGINT`/`SIGTERM` after `server.close()`.

## HTTP API

All responses are JSON. Authenticated routes take `Authorization: Bearer <access_token>`.

| Method + path | Auth | Purpose |
|---|---|---|
| `GET /healthz` | no | liveness |
| `GET /v1/catalog` | no | server rules for display: currencies, prices, recipe, rewards, offline cap |
| `GET /v1/leaderboard?limit=20` | no | server-derived inventory score ranking (1..100) |
| `POST /v1/accounts` | no | `{username, password, displayName?, email?}` → account + one character + starter kit + welcome mail |
| `POST /v1/sessions` | no | `{username, password}` → access + refresh tokens; revokes any earlier session |
| `POST /v1/sessions/refresh` | refresh token | `{refresh_token}` → rotated access + refresh tokens |
| `POST /v1/sessions/logout` | yes | revoke current session; stamps `last_seen_at_ms` |
| `POST /v1/recovery/request` | no | `{email}` → uniform support handoff (email delivery is not wired) |
| `GET /v1/me` | yes | balances, inventory, mail, leaderboard score, save version, server time |
| `GET /v1/quests` | yes | server-computed main/daily/weekly/achievement quest board: progress, target, complete/claimable/claimed, period key, reward, hero level |
| `GET /v1/save`, `PUT /v1/save` | yes | versioned cloud save; PUT `{expected_version, data}` |
| `POST /v1/intents` | yes | `{kind, params}` → server-issued `request_id` (pending intent) |
| `POST /v1/intents/:request_id/commit` | yes | execute that intent once; optional identical `{kind, params}` is verified for payload mismatch |
| `POST /v1/chat` | yes | `{message}` persisted chat, server rate limit |
| `POST /v1/links` | yes | `{provider, externalId}` link platform identity; unique `(provider, external_id)` |
| `DELETE /v1/links/:link_id` | yes | unlink; account and characters kept |

### Intent kinds (client sends intent only)

| `kind` | Params | Server decision | Operation id |
|---|---|---|---|
| `shop_purchase` | `{sku}` (`ore_pack`/`potion`) | price, item, quantity from `SHOP_OFFERS` | `op-shop-purchase` |
| `craft` | `{recipeId: "sword"}` | 3 ore + 50 gold → 1 sword from `CRAFT_RECIPES` | `op-craft` |
| `claim_quest` | `{}` | 50 gold once per UTC day from server clock | `op-claim-quest` |
| `claim_offline` | `{}` | 10 gold/min, min 60 s, cap 8 h from server timestamps | `op-claim-offline` |
| `mail_claim` | `{mailId}` | claim welcome mail once; row marked, never deleted | `op-mail-claim` |
| `quest_claim` | `{questId}` | claim a completed quest for its current server-clock period; exact server reward credited once | `op-claim-quest-reward` |
| `open_chest` | `{chestId: "wooden_chest"}` | server-priced chest purchase and open; debits gold, grants server loot, records chest progress on success | `op-open-chest` |
| `level_up` | `{}` | server-priced hero level-up from current server level; records level target on success | `op-level-up` |
| `battle_stage` | `{stageId: 1..3}` | server evaluates hero power vs stage enemy power; on server win credits reward and records wins/stage/boss | `op-battle-stage` |

Registration grants the starter kit under `op-grant-item`. Any price, amount, qty, reward, balance,
clock or extra field on an intent is rejected with `400 forbidden_client_field` or
`unknown_client_field`. A commit carrying a non-empty payload is hashed and compared with the stored
intent; changed `sku`, `price_minor` or anything else returns `409 payload_mismatch` and leaves the
stored response untouched. Concurrent duplicate commits return the same JSON with
`Idempotency-Replayed: true` on the replay.

Quest progress, period keys, targets, reward currency and reward amounts are never client inputs.
Attack fields such as `progress`, `period_key`, `target`, `reward`, `outcome` or `enemy_power` are
rejected before any intent is stored. `claim_quest` remains as a legacy simple daily gold stipend for
backward compatibility; the complete quest board uses `GET /v1/quests` and `quest_claim`.

### Client flow example

```text
1. POST /v1/accounts            {username, password, displayName}
2. POST /v1/sessions            {username, password} -> access_token, refresh_token
3. POST /v1/intents             Bearer access; {kind:"shop_purchase", params:{sku:"ore_pack"}}
   -> 201 {request_id, operation_id:"op-shop-purchase", status:"pending"}
4. POST /v1/intents/<id>/commit Bearer access; empty body (or identical {kind, params})
   -> 200 {ok:true, request_id, result:{spent_minor:120, balance_after_minor, inventory_qty_after}}
5. If the response is lost, repeat step 4 with the same server request_id; never generate a new id
   for the same intended action. Create a new intent only for a new action.
```

The same `core/rules.mjs` module can be bundled into a client to display catalogue values or preview
offline time, but the server re-runs those rules for every commit; client results are never trusted.

### Rules catalogue (initial values)

- Currencies: `gold` (soft) and `gem` (hard), integer minor units with exponent 0.
- Shop: `ore_pack` = 5 ore for 120 gold; `potion` = 1 potion for 80 gold.
- Craft `sword`: consume 3 ore + 50 gold, produce 1 sword.
- Daily reward: 50 gold per account per UTC day (`daily-YYYY-MM-DD`).
- Welcome mail: 3 ore + 1 potion, one claim per account.
- Starter kit: 2 ore + 1 potion.
- Offline income: 10 gold per whole minute away, minimum 60 s, capped at 8 h (480 min / 4800 gold).
- Leaderboard score: `sword*5000 + potion*100 + ore*20` from authoritative inventory.
- Quests (12 in `core/quests.mjs`): **main** `main-hero-level-2` (level 2 → 100 gold), `main-first-chest`
  (1 chest → 60 gold), `main-first-win` (1 win → 80 gold); **daily** `daily-win-1` (1 win → 40 gold),
  `daily-win-2` (2 wins → 80 gold), `daily-open-chest` (1 chest → 30 gold); **weekly** `weekly-win-3`
  (3 wins → 5 gem), `weekly-boss-1` (1 boss win → 10 gem); **achievements** `achievement-hero-level-3`
  (level 3 → 15 gem), `achievement-stage-3` (clear stage 3 → 300 gold), `achievement-chest-2` (2 chests
  → 8 gem), `achievement-boss-2` (2 boss wins → 12 gem).
- Quests metrics: `wins`/`chest`/`boss` sum positive counts capped at target; `level`/`stage` store the
  highest server-reached value up to target. Targets and rewards are positive integers; gold and gem
  are the only reward currencies.
- Chest: `wooden_chest` costs 100 gold and loots 2 potions + 3 ore. Hero level-up: starting level 1,
  cost `100 * current level` gold, max level 10. Hero power = `level*20 + sword*25 + potion*2 + ore*1`.
  Battle stages: stage 1 power 10 → 25 gold; stage 2 power 30 → 40 gold; stage 3 boss power 50 →
  75 gold + 1 gem. Win iff server hero power ≥ stage enemy power; a loss has no reward or progress.
- Save versions: current 2, minimum supported 1, future versions rejected. v1→v2 adds default
  `questState` and `ui`; only `heroName`, `tutorialSeen`, `questState`, `ui.theme` are accepted client
  save fields. Wallet/inventory/value fields are rejected (`400 save_field_not_allowed`).

### Server-side rate limits

| Action | Dimension | Window | Max | On limit |
|---|---|---|---|---|
| `op-grant-item` (onboarding) | account | 60 s | 1 | `429 reject_429` |
| `op-claim-quest` | account | 60 s | 10 | `429 reject_429` |
| `op-claim-offline` | account | 60 s | 10 | `429 reject_429` |
| `op-shop-purchase` | account | 60 s | 10 | `429 reject_429` |
| `op-craft` | character | 10 s | 5 | `429 reject_429` |
| `op-mail-claim` | account | 60 s | 10 | `429 reject_429` |
| `login_attempt` | IP | 300 s | 10 | `429 reject_429` |
| `chat` | character | 10 s | 5 | `429 drop_with_notice` (HTTP 429 + error code) |
| `account_create` | trusted client IP | 300 s | 5 | `429 reject_429` + `Retry-After` |
| `op-claim-quest-reward` | account | 60 s | 30 | `429 reject_429` |
| `op-open-chest` | character | 60 s | 10 | `429 reject_429` |
| `op-level-up` | character | 60 s | 10 | `429 reject_429` |
| `op-battle-stage` | character | 10 s | 10 | `429 reject_429` |

Limits are atomic SQLite `INSERT ... ON CONFLICT ... RETURNING` counters enforced in the server.
Replays of an already completed request do not consume a new rate-limit token. `account_create` and
`login_attempt` use the same `getClientIp` logic: socket peer address by default, or the
`X-Forwarded-For` first hop only when `TRUST_PROXY=1` behind a trusted reverse proxy. Malformed JSON
bodies (including raw `null`, arrays or primitives) to JSON endpoints return `400 invalid_json_object`.

## Data model and guarantees

- **Identity:** account owns wallets, ban state and sessions; character owns inventory and cloud save.
  Passwords use scrypt with random salt; access tokens live 900 s, refresh tokens 7 days and rotate on
  every use. A partial unique index `uq_active_session` and a transaction revoking old sessions
  guarantee at most one active session per account. Store tokens in client memory/OS keychain, never
  in a save file.
- **Transactions:** every commit runs under `BEGIN IMMEDIATE` in one SQLite transaction. Debits use one
  conditional `UPDATE ... WHERE balance_minor >= ?` or `WHERE qty >= ?`; a failed later leg rolls back
  all earlier legs.
- **Idempotency:** the server issues `request_id` (`server_request_id`), not the client. Unique indexes
  `uq_currency_mutation (account_id, currency, idempotency_key)`,
  `uq_inventory_event (character_id, item_id, idempotency_key)` and intent row status protect against
  duplicate grants. Completed intents replay the stored response and refuse a changed payload.
- **Append-only ledgers/audit:** `currency_mutations`, `inventory_events` and `audit_log` have
  `BEFORE UPDATE`/`BEFORE DELETE` triggers that abort changes (`*_append_only`). Insert triggers enforce
  gapless audit seq and contiguous per-wallet/per-item sequence and before/after continuation. SQLite
  has no column/table `GRANT`; the reference enforces immutability with triggers. A PostgreSQL
  production port should add `REVOKE UPDATE, DELETE, TRUNCATE` and insert-only grants as defense in depth.
- **Scripted corrections:** `scripts/economy-correction.mjs` is the only correction path. It requires
  explicit `--ticket` and an operator-asserted `--approver game-operations-lead` label (not authenticated
  identity), supports `--dry-run` (read-only, zero writes)
  and `--apply`, appends one balanced `currency_mutations` row plus joined `audit_log` row and one
  `economy_corrections` record inside one transaction, is idempotent on the correction `request_id`,
  refuses overdrafts and changed payloads, and reverses by appending a new negated correction with
  `reverses_request_id` (one reversal per original). `economy_corrections` is also append-only.
- **Audit join:** each ledger row stores the `audit_id` of its row (`a-<seq>`); audit rows carry actor,
  action, subject, before, after, request id and originating code locator. `audit_log` export verifies
  gaplessness before writing a package.
- **Saves:** optimistic `expected_version` check; stale writes return 409; future versions return 409
  `future_save_rejected`; legacy v1 saves migrate on read/write to v2 and record `upgraded_from`.
- **Leaderboard:** public read-only query derives score from inventory rows; no write endpoint exists.
- **Chat:** persisted after per-character limit; no moderation pipeline or realtime relay is shipped.
- **Quests:** `quest_state` persists `(character_id, quest_id, period_key, progress, claimed_at, updated_at)`;
  `quest_clock` persists forward-only `last_daily_date` / `last_weekly_monday` watermarks; `heroes`
  persists server hero level. Daily period keys use the UTC date, weekly keys use the Monday-start UTC
  date, main/achievements use `permanent`. A forward period change reads the new period's rows (zero)
  while other periods keep their rows; if the server clock moves backwards, effective keys stay at the
  stored high-water marks, so completed/claimed periods never reset or pay again. Progress is recorded
  only inside the successful server transaction of `open_chest`, `level_up` or a server-won
  `battle_stage`; failed/rolled-back actions leave no progress. Claim requires current-period
  completion, atomically marks `claimed_at` with a conditional `claimed_at IS NULL AND progress >= target`
  guard, then credits the server-catalogue reward through `creditCurrency` in the same transaction.
  `quest_state` triggers forbid progress regression, unsetting/changing a claim and any DELETE
  (`quest_state_delete_forbidden`). `GET /v1/quests` persists the forward-only clock watermark inside an
  immediate transaction even with no progress action, so a forward GET followed by a clock-back GET
  cannot flip the displayed periods or stored watermark.

## Cheat/fault test matrix

`node tests/run-cheat-tests.mjs` prints one `PASS` line per check and exits non-zero on failure. It
covers:

1. **changed price:** extra `price_minor` at top level or inside params → `400 forbidden_client_field`,
   zero intents stored; tampering with price or sku on an existing request id → `409 payload_mismatch`
   with zero ledger rows; legitimate commit charges the server's 80 gold price.
2. **repeated packet:** two concurrent commits of one server request id → both `200`, identical bodies,
   replay flags `false,true`, exactly one currency mutation and one inventory event.
3. **clock set forward:** `client_now_ms` rejected; `X-Client-Time` header ignored (early claim still
   409); advancing the server clock 24 h grants the capped 480 min / 4800 gold once, second claim 409.
4. **two logins at once:** concurrent logins both return 200 tokens, but exactly one works on `/v1/me`;
   database has one active session; refresh rotation invalidates old access/refresh tokens; logout
   revokes the new access token.
5. **fault/rollback:** crafting with insufficient gold rolls back the already-applied ore debit; zero
   ledger rows remain; insufficient funds/items return 409 without partial state.
6. **rewards once:** daily claim and welcome mail cannot be claimed twice; new intents still refused.
7. **rate limits:** 11th shop intent in a minute, 11th bad login from one IP, 6th chat in 10 s → 429;
   12 rapid signup attempts from one trusted client IP → 5×201 then 7×429 `rate_limited` with `Retry-After`.
8. **versioning:** future save 409, value field 400, stale expected version 409, valid v1→v2 200.
9. **platform links:** duplicate `(provider, external_id)` across accounts → 409; unlink keeps account.
10. **leaderboard:** score matches `inventory`; forged `POST /v1/leaderboard` → 404.
11. **append-only DB:** six raw UPDATE/DELETE attempts on ledgers/audit aborted by triggers.
12. **JSON body shape:** raw `null` to `/v1/accounts`, `/v1/sessions`, `/v1/recovery/request` and
    `/v1/sessions/refresh`, plus a JSON array, return `400 invalid_json_object` instead of 500.
13. **Quest forgery/incomplete claim:** forged `progress`, `period_key`, `reward`, `target`, `outcome`
    and `enemy_power` fields return `400 forbidden_client_field` with the board still zero; claiming an
    incomplete quest returns `409 quest_incomplete` with zero ledger rows and unchanged wallet.

## Server-authoritative quests

`GET /v1/quests` (bearer auth) returns the full board computed from server state:

```json
{
  "server_time": "2026-12-15T02:00:00.000Z",
  "periods": { "daily": "2026-12-15", "weekly": "2026-12-14" },
  "hero_level": 2,
  "quests": [
    {
      "quest_id": "daily-win-1", "category": "daily", "metric": "wins", "target": 1,
      "progress": 1, "complete": true, "claimed": false, "claimable": true,
      "period_key": "daily:2026-12-15", "reward": { "currency": "gold", "amount_minor": 40 }
    }
  ]
}
```

Claim flow uses the normal server-issued intent:

```text
POST /v1/intents  {kind:"quest_claim", params:{questId:"daily-win-1"}}  -> 201 request_id
POST /v1/intents/<request_id>/commit                                    -> 200 reward credited once
```

If the quest is incomplete for the current period, commit returns `409 quest_incomplete` before any
wallet or ledger write. After a successful claim, replaying the same `request_id` returns the stored
response with `Idempotency-Replayed: true` and no new mutation; a second distinct claim for the same
quest/period returns `409 already_claimed` with wallet unchanged. Each qualification test in
`tests/quests.test.mjs` runs on a file-backed SQLite DB with deterministic server clock and covers:
initial board; GET watermark persistence across forward-then-backwards clock changes; raw DELETE of a
claimed `quest_state` row aborts; failed chest/level-up/loss produce no progress or ledger rows; successful chest/level-up/
win progression; claim once with exact wallet, currency mutation and joined audit row; duplicate
packet replay; second claim refusal; next UTC day resets daily only while weekly/main/achievements
persist; backwards clock keeps the peak period key and cannot re-claim/re-pay; Monday UTC resets weekly
while main/achievements persist; forged fields and unknown quests rejected; restart preserves board,
hero level, claims and balances.

The chest, level-up and battle actions are **reference gameplay hooks**: they are server-authoritative
(server catalogue prices/rewards/enemy power and server hero level/inventory formula, deterministic
outcome), so a real game can replace their formulas with its own validated simulation by calling
`recordQuestProgress` inside the same transaction after the server confirms the event. Clients never
assert chest, level, win, stage or boss progress.

## Scripted economy correction

```powershell
node scripts/economy-correction.mjs --db var/demo.sqlite --request corrections/grant.json --ticket OPS-1001 --approver game-operations-lead --dry-run
node scripts/economy-correction.mjs --db var/demo.sqlite --request corrections/grant.json --ticket OPS-1001 --approver game-operations-lead --apply
```

`corrections/grant.json` contains `request_id` (`corr-...`), `account_id`, `currency`, non-zero integer
`delta_minor`, `reason`, and optional `reverses_request_id`. Approver label and ticket are explicit CLI
inputs and are included in the request hash.

**Approval is asserted, not authenticated.** `--approver game-operations-lead` is only a literal CLI label
that the operator supplies; the script cannot prove who ran it or that a human approved the ticket.
Anyone who can execute the script with database access can assert that label. Results and audit metadata
therefore include `approval_assertion: "operator_asserted_label_not_authenticated"`. Production deployment
must run this command under a verified OS/service identity (for example a restricted service account,
audited sudo/SSO wrapper) or verify a signed approval ticket before `--apply`; that enforcement is **not
implemented** in this reference template.

Dry-run opens SQLite read-only and prints the planned before/after balance with `writes` all zero. Apply
commits under `BEGIN IMMEDIATE`:

1. duplicate `request_id` with the same hash returns `already_applied`, `duplicate: true`, `writes: 0`;
   changed ticket/account/currency/delta/reason/reversal/approver returns `request_id_conflict` (exit 1);
2. rejects missing/unknown accounts, undeclared currencies, missing/mismatched approver label, zero/non-integer
   deltas, overdrafts (`insufficient_balance`) and invalid reversals before writing anything;
3. consumes the per-account server correction rate limit (`op-admin-correction-grant` or
   `op-admin-correction-deduct`, 10/min), then updates wallet with a conditional/guarded statement,
   appends audit + currency mutation (`op-admin-correction-*`) and inserts the `economy_corrections`
   receipt in the same transaction.

Positive corrections use operation kind `grant_currency`; negative deductions/reversals use `deduct`.
Audit rows carry `actor_type=admin`, `actor_id=game-operations-lead`, and JSON metadata for
`correction_request_id`, `ticket_id`, `correction_reason` and optional `reverses_request_id`. A reversal
must be a new request id, same account/currency, exact negated delta, pointing at an unreversed original;
the original ledger/audit rows are never updated and a second reversal is refused `already_reversed`.
The automated file-backed test covers dry-run zero writes, mismatched approver label refusal, apply once, duplicate
apply/dry-run, changed payload conflict, reversal as new correction, duplicate reversal, second reversal
refusal, overdraft refusal, reversal delta mismatch, normal deduct and append-only correction triggers.

## State export and gates

```powershell
node scripts/export-state.mjs --db var/demo.sqlite --out backend/state-package.json --exported-by operator --build demo-1
powershell -NoProfile -ExecutionPolicy Bypass -File <game-backend-skill>/scripts/check-state-model.ps1 -Package backend/state-package.json
node scripts/export-net.mjs --check
node <game-netcode-skill>/scripts/check-netcode.mjs --root .
```

The verified file-backed run in this repository produced:

- export: `exported 10 accounts, 12 operations, 49 audit rows, 19 currency mutations, 30 inventory events`;
  the extra `quest_state` snapshot contains 12 quest states, 1 hero and 1 clock row (15 rate-limit rows
  exported in total).
- state gate: `CHECKS: 39 passed, 0 failed, 39 total` / `STATE MODEL CHECK: PASS` (exit 0)
- net export: `NET EXPORT CURRENT: authority=10 rows, failures=7 rows`
- realtime netcode: opt-in `realtime/` gateway + measured `net/netconfig.json` and `net/drill.log`.
  `check-netcode.mjs --root .` PASS 470 checks; 26 realtime tests pass. The 30 s loopback relay drill
  measured RTT mean 157.57 ms, 64 blended reconciliations, max desync 0.153 units (<1.0), zero permanent
  divergence. Impairment is application-frame over TCP, not kernel netem/UDP/WAN; gateway auth/TLS and
  ledger posting remain production integration. See [net/README.md](net/README.md).

`check-state-model.ps1` validates package shape and arithmetic, not the running server. The cheat tests,
trigger probes, local backup and state export are the runtime evidence. The export includes
`fraud.reviews` from the `fraud_reviews` table; an automated fraud review workflow is not shipped, so the
template run exports an empty reviews array. `fraud.signals` queries, anomaly rules and no-auto-ban policy
are present.

## Deployment and operations

- [docs/RUNBOOK.md](docs/RUNBOOK.md): verified local run, owner-chosen host steps, TLS reverse proxy,
  firewall, backup/restore, updates, rollback, secrets and honest prerequisites.
- [backend/live-ops.md](backend/live-ops.md): filled live-ops runbook aligned with exported `live_ops`.
  Economy correction runner is implemented and tested locally; production-host correction, rollback and
  restore drills are not run yet.
- [deploy/compose.reference.yaml](deploy/compose.reference.yaml), [deploy/Caddyfile](deploy/Caddyfile),
  [deploy/.env.example](deploy/.env.example), [Dockerfile](Dockerfile): **not executed** on this host
  because Docker is absent. They describe one non-root API container with read-only rootfs, dropped
  capabilities, named SQLite volume, and Caddy TLS on 80/443 only.
- [deploy/nakama/README.md](deploy/nakama/README.md) and [docs/NAKAMA.md](docs/NAKAMA.md): real verified
  Nakama 3.42 JavaScript runtime subset on PostgreSQL 18.7. Docker compose remains unexecuted; missing
  features are listed in the runtime summary and below.
- [docs/OPERATIONS.md](docs/OPERATIONS.md) and `ops/`: signed correction approval, payment webhook
  verifier, SMTP recovery adapter, fraud review CLI, restore drill and managed local deployment.

## Known limits and residual gaps

- **Nakama runtime is broadly verified but not byte-for-byte parity.** Auth, versioned save, quests,
  intents, restart, multi-day/backwards clocks, mail, shop/craft, offline income, stipend, leaderboard,
  chat, rate limits, admin corrections/reversals, fraud scan/review, native snapshot and parallel-commit
  stress are proven. Still missing: adaptation to Node state-package gate, signed correction approvals,
  separate sequenced inventory ledger, recovery/linking/device auth/client-IP limits, crash-injection
  and multi-node soak. Docker compose is still unexecuted. See `docs/NAKAMA.md`.
- **No PostgreSQL runtime for the reference server.** SQLite is a single-writer single-node database.
  Multi-replica API, shard handoff and horizontal scaling are not implemented; package marks handoff
  and matchmaking not applicable for this topology.
- **No public host, domain or TLS proof.** Deployment files and Caddy config are proposed, not executed.
- **Correction runner lacks a production-host drill.** It is tested on a file-backed local database and
  wrapped by CLI evidence, but operators must still rehearse dry-run/apply/reversal on a copy of the
  chosen production database before paid or competitive launch.
- **Correction approval.** Direct `scripts/economy-correction.mjs --approver` is only an operator-asserted
  label. Production should go through `ops/approved-correction.mjs` with an Ed25519 signed ticket from
  `ops/approval-tool.mjs`; both are tested locally, but host service identity and production secret
  custody remain operator work.
- **Quest gameplay hooks are deliberately simple sample rules.** Chest loot, level cost, hero power and
  three deterministic battle stages are reference server logic, not a full combat/economy simulation;
  replace them with real server-validated gameplay events calling the same progress recorder. Quest
  claim rate/anti-abuse beyond fixed-window limits and fraud review remain operator-owned.
- **No live payments.** `ops/payment-webhook.mjs` verifies an HMAC webhook boundary in local tests but
  reports `payment_provider_unconfigured` without owner credentials; no live checkout, provider receipt
  lookup or wallet posting is claimed.
- **Recovery email is not wired live.** `ops/recovery-email.mjs` implements SMTP protocol tests against a
  loopback mock; actual environment reports `smtp_unconfigured`, and HTTP route integration remains.
- **Fraud review is a CLI, not a UI or alert daemon.** `ops/fraud-review.mjs` records filtered reviews
  append-only with no auto-ban; anomaly rules remain policy/query definitions.
- **Realtime is opt-in and not wired into account auth/ledger.** The gateway resume token is separate
  from HTTPS bearer sessions, has no built-in TLS, uses compact JSON snapshots and loopback relay
  impairment over TCP. Realtime rewards mutate session gold/score and emit reliable grants; durable
  wallet posting stays in the HTTPS ledger. Production must bind sessions, terminate TLS and bridge
  reward grants to the ledger.
- **One character per account, one process per SQLite file.** Starter simplification, not a final MMO
  character-select design.
