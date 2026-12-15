# Real Nakama 3.42 + PostgreSQL 18.7 runtime proof

**Status: IMPLEMENTED and RUNTIME-VERIFIED for a broad server-authoritative subset, including the
task-19 parity additions below; NOT a full drop-in parity port of the Node 24 reference server.**
This page records what was actually run and observed on this host, not a blueprint.
No public port, installed plugin, repository or HANDOFF was touched; the proof ran a project-scoped
PostgreSQL and a local Nakama process in scratch directories.

## Runtime and source

- Engine: `C:\Users\admin\GameTools\nakama\nakama.exe --version` → `3.42.0+69e3120d7`.
- Database: project-scoped PostgreSQL **18.7 (Ubuntu 18.7-0ubuntu0.26.04.1)** in WSL, started through
  `gametools` `service_start` for the task's `out/part-c/nakama` project on a private port. The generated
  password lives only in the project service secret store and was never printed or copied into evidence.
- Nakama's own migrations: `nakama.exe migrate up --config <scratch-config>` →
  `Successfully applied migration count=20` against PostgreSQL 18.7.
- Module: [`deploy/nakama/modules/main.js`](../deploy/nakama/modules/main.js), loaded from the stage
  runtime path with `runtime.js_entrypoint: "main.js"`. Startup logs observed
  `Found runtime modules count: 1, modules: ["main.js"]`.
- HTTP listener: `http://127.0.0.1:17350`; console on loopback `17351`; gRPC `17349`/`17348` local only.
- Evidence: [`out/part-c/nakama`](../../../../../out/part-c/nakama/) — `before.txt`, `after.txt`,
  `restart.txt`, `postgres-proof.txt`, `version-health.txt`, `SUMMARY.md`.

## Implemented RPC surface

`InitModule` creates custom PostgreSQL tables with `CREATE TABLE IF NOT EXISTS` and registers 17 named
JavaScript RPCs (Nakama's Goja runtime requires named top-level handler functions, not inline literals).
The original six are listed here; the parity pass adds `admin_clock_get/set/clear`, `admin_correction_apply`,
`admin_fraud_scan/review_record/list`, `admin_export_snapshot`, `leaderboard_get`, `chat_post/list`,
`intent_create/commit` expansion and the newer economy handlers; see the parity section and module lines.

| RPC | Auth | Verified behaviour |
|---|---|---|
| `profile_get` | bearer session | returns Nakama user id, gold/gem balances, hero level, save version, persisted period keys |
| `save_get` | bearer session | returns version, `upgraded_from`, save JSON |
| `save_put` | bearer session | `{base_version, data}`; migrates v1 → v2, records `upgraded_from=1`, rejects future version, stale version and server-owned fields |
| `quests_get` | bearer session | 12 server-owned main/daily/weekly/achievement quests with progress, target, claimable/claimed, period key and reward; upserts `game_quest_clock` with `GREATEST` so GET persists the forward-only watermark |
| `intent_create` | bearer session | validates `{kind, params}` against allowlists; returns server-issued `req-<uuid>`; rejects forged fields before storing an intent |
| `intent_commit` | bearer session | `{request_id}`; atomically claims pending intent status, executes one of `open_chest`, `level_up`, `battle_stage`, `quest_claim`, stores response; repeat returns identical stored response |

Server-owned tables in PostgreSQL (verified with `information_schema.tables`): `game_audit`,
`game_intents`, `game_inventory`, `game_ledger`, `game_players`, `game_quest_clock`,
`game_quest_state`, `game_saves`. Triggers verified in `information_schema.triggers`:
`game_ledger_append_only` and `game_audit_append_only` (BEFORE UPDATE/DELETE) and
`game_quest_delete_forbidden` (BEFORE DELETE on `game_quest_state`).

Nakama itself owns accounts and sessions: built-in `/v2/account/authenticate/custom` and
`/v2/account/authenticate/email` were called with the project's client server key (HTTP Basic) and both
returned HTTP 200 with session tokens. Calling a runtime RPC with no bearer token returned HTTP 401.
The `device` auth endpoint returned `400 Device ID is required` for the payload tried; `custom` and
`email` are the verified account paths. Tokens and secrets are never written to evidence logs.

## Actual proof sequence

Harness: [`tests/nakama/proof.mjs`](../tests/nakama/proof.mjs), Node 24 built-in `fetch`. It reads only
`nakama.socketServerKey` from the file named by `NAKAMA_SECRETS_FILE` (a project secret-store path) and
prints only statuses and non-secret game facts.

```powershell
$env:NAKAMA_SECRETS_FILE = '<project-secrets.json>'   # never echo this file
node tests/nakama/proof.mjs --base http://127.0.0.1:17350 --phase before --state-file <scratch>/proof-state.json
# stop the Nakama process; start it again with the same config and data dir
node tests/nakama/proof.mjs --base http://127.0.0.1:17350 --phase after --state-file <scratch>/proof-state.json
```

Observed output before restart (`evidence/before.txt`, exit 0):

```text
PASS auth.custom: HTTP 200 token_issued=true ...
PASS auth.email: HTTP 200 token_issued=true ...
PASS auth.required: RPC without bearer token -> HTTP 401
PASS profile_get: gold=600 gem=0 hero_level=1 save_version=1
PASS save.versioned: initial v1 -> v2 upgraded_from=1; future=save_field_not_allowed/conflict refused; final={"ui_theme":"dark","hero_name":"Aria","tutorial_seen":true}
PASS quests_get.initial: quests=12 periods={"daily":"2026-12-14","weekly":"2026-12-14"} all_zero=true
PASS intent.forged_fields: progress/reward/period_key/outcome/enemy_power -> forbidden_client_field; unknown quest -> unknown_quest
PASS intent.open_chest: ... committed balance 600->500 loot=potion:2,ore:3 replay_identical=true
PASS intent.level_up: level 1->2 (cost 100) ->3 (cost 200), third attempt insufficient_funds and rollback-safe; gold=200
PASS intent.battle_stage: server outcome won=true hero_power=71 enemy_power=50 reward=gold75,gem1 balances=gold275,gem1
PASS quests.progress: level/stage/chest/wins/boss progressed only through committed server actions
PASS quest.claim_incomplete: ... quest_incomplete with no wallet change
PASS quest.claim_once: daily-win-1 +40 gold ->315 (period daily:2026-12-14), replay identical, second intent already_claimed
PASS claims.multi_currency: gold=715 gem=11 claimed=achievement-stage-3,daily-win-1,main-hero-level-2,weekly-boss-1
PHASE before OK ...
```

Server clock note: local time was 2026-12-15 +08:00 while Nakama's server UTC date was 2026-12-14, so
the persisted UTC daily and Monday-start weekly keys were both `2026-12-14` in this run.

Restart proof (`evidence/restart.txt`, `evidence/after.txt`, exit 0): the first Nakama PID was stopped
and confirmed gone, then a new Nakama process started on the same PostgreSQL/config/data dir and returned
`/healthcheck` HTTP 200 `{}`.

```text
PASS restart.auth_custom: HTTP 200
PASS restart.profile: gold=715 gem=11 hero_level=3 save_version=2
PASS restart.save: {"ui_theme":"dark","hero_name":"Aria","tutorial_seen":true}
PASS restart.quests: claimed=achievement-stage-3,daily-win-1,main-hero-level-2,weekly-boss-1 periods={"daily":"2026-12-14","weekly":"2026-12-14"}
PASS restart.replay: completed claim intent returned identical stored response; new claim already_claimed; wallet unchanged
PHASE after OK
```

PostgreSQL direct proof (`evidence/postgres-proof.txt`, `psql` exit 0 against the project database):
PostgreSQL `18.7`; 8 `game_*` tables plus 5 trigger rows as listed above; for the test user's
`users.custom_id` the rows showed:

- `game_players`: gold **715**, gem **11**, hero_level **3**.
- `game_saves`: version **2**, `upgraded_from` **1**, save JSON
  `{"ui_theme": "dark", "hero_name": "Aria", "tutorial_seen": true}`.
- `game_quest_clock`: `last_daily=2026-12-14`, `last_weekly=2026-12-14`.
- `game_quest_state`: **12** rows; **4** claimed (`achievement-stage-3`, `daily-win-1`,
  `main-hero-level-2`, `weekly-boss-1`); progress values match the server actions.
- `game_ledger`: **10** rows, every row `audit_joined=t`; gold **8** rows with net delta **+715**
  (starter +600, chest −100, level-ups −100/−200, battle +75, claims +40/+100/+300); gem **2** rows with
  net delta **+11** (battle +1, claim +10). Contiguous balances: gold 0→600→500→400→200→275→315→415→715,
  gem 0→1→11.
- `game_audit`: **10** rows with actor, action, subject, request_id.
- `game_intents`: **8** completed and pending refused attempts (insufficient funds, incomplete claim,
  duplicate claim); no client field reached ledger or wallet.

## Run notes and pitfalls found on the real engine

- Nakama config `name` must be **1–16 characters** (`nakama-runtime-proof` failed with
  `Name must be 1-16 characters`; `game-nakama-1` worked). `deploy/nakama/nakama.yml` was corrected.
- `runtime.js_entrypoint: "main.js"` is required in this build; without it the log showed
  `JavaScript runtime modules loaded` followed by `Found runtime modules count: 0`.
- RPC handlers passed to `initializer.registerRpc` must be named functions declared outside
  `InitModule`; an inline function literal produced `function literal found: javascript functions cannot
  be inlined`.
- `nk.sqlExec(query, params)` and `nk.sqlQuery(query, params)` take a **positional array**; passing an
  object produced `expects array of query params`. `sqlExec` returns `{rowsAffected}` and `sqlQuery`
  returns row objects. Writable CTEs with `RETURNING` work through `sqlQuery`.
- PostgreSQL parameter type inference requires explicit casts in mixed-type CTEs (`$4::int`,
  `$8::text`, `$9::bigint`) and no JS number passed for a text-cast parameter.
- The generated runtime config and raw Nakama startup log contain the database password in the DSN.
  Keep them only in `tmp/nakama`, never in evidence/docs, and remove them when the proof is closed.
- Docker Compose remains unverified; `compose.yaml` now mounts `./modules` and `nakama.yml` carries
  `js_entrypoint: main.js` and a PostgreSQL URL, but no Docker run was claimed.

## Task-19 parity additions (real Nakama 3.42 + PostgreSQL 18.7 proof)

Module now registers **17 named RPCs**. New verified RPCs:

| RPC | Access | Verified behaviour |
|---|---|---|
| `leaderboard_get` | player session | server-derived score `sword*5000 + potion*100 + ore*20`; own entry score 5700 after sword1/potion5/ore10 then 5960 after potion7/ore13; forged `score` field `forbidden_client_field`; bad limit `invalid_leaderboard_limit` |
| `chat_post` / `chat_list` | player session | 140-char trimmed messages persisted with server time; first 5 in a 10s window accepted, 6th returns `rate_limited` (`action=chat, limit=5, window_seconds=10, retry_after_seconds=10`); after advancing the clock 30m the next message is accepted; list returns persisted messages |
| `admin_clock_set` / `admin_clock_clear` / `admin_clock_get` | **server-only runtime HTTP key** (`?http_key=...`) | player session gets `admin_required`; controls a database-backed test clock used only for deterministic proofs; when no override row exists `Date.now()` is used |
| `admin_correction_apply` | server-only runtime HTTP key | player denied `admin_required`; grant +200 gold `5800->6000`, identical retry returns `duplicate=true` with no extra ledger, changed payload under same request id `request_id_conflict`, gem −999999 `insufficient_balance`, reversal −200 `6000->5800`, second reversal `already_reversed`; audit actor `admin`, ticket/approver/reason metadata, approval is operator-asserted label not authenticated |
| `admin_fraud_scan` / `admin_fraud_review_record` / `admin_fraud_review_list` | server-only runtime HTTP key | scan reports `auto_ban=false`; `value_spike` matched offline income delta 4800; `repeated_refused_intents` matched pending probes; immutable review `fr-task19-...` recorded and listed; duplicate review id `review_already_exists` |
| `admin_export_snapshot` | server-only runtime HTTP key | exports `nakama-native-state-v1` snapshot from real PostgreSQL tables + catalogue + counts; optional `user_id` filter |

New intent kinds (all through the same server-issued intent + commit + rate-limit path):

- `shop_purchase {sku}` — `ore_pack` costs 120 gold for +5 ore; `potion` costs 80 gold for +1 potion; forged price/sku refused; replay identical; balance traced.
- `craft {recipeId:"sword"}` — consumes 3 ore + 50 gold fee, produces 1 sword; replay identical; unknown recipe refused; atomic CTE for ore debit, fee debit, ledger/audit and output.
- `mail_claim {mailId:"welcome-v1"}` — one-time welcome mail grants ore +3 and potion +1, marks mail claimed, replay identical, second intent `mail_already_claimed`, unknown mail `mail_not_found`.
- `claim_quest` (legacy daily stipend) — once per UTC day per player, +50 gold with claim key `daily-YYYY-MM-DD`; replay identical, same-day second intent `already_claimed`; verified across Dec 15, Dec 16, Dec 21, Dec 22 and clock-back to Dec 16 refused.
- `claim_offline` — server-clock-only elapsed time; immediate claim `no_offline_income`; 30m offline = 30 minutes / +300 gold; 10h offline caps at 8h (28800s / 480 minutes / +4800 gold `capped=true`); replay identical; second immediate claim `no_offline_income`.

Rate limits (PostgreSQL `game_rate_buckets`, fixed server-clock windows): `op-level-up` 10 per 60s
(10 accepted at fixed clock, 11th `rate_limited` with `retry_after_seconds=60`), `chat` 5 per 10s, and
configured rows for `op-claim-quest`, `op-claim-offline`, `op-shop-purchase`, `op-craft`, `op-mail-claim`,
`op-admin-correction-grant`, `op-admin-correction-deduct`, `op-claim-quest-reward`, `op-open-chest`,
`op-battle-stage`. Client-IP login/account-create limits are not implemented in the module.

Multi-day and backwards clock proof using the admin test clock and real Nakama HTTP calls:

- 2026-12-15 00:05 UTC (Tuesday): daily `2026-12-15`, weekly `2026-12-14`; chest/battle progress; daily and
  weekly claims paid; main-first-chest and weekly-boss-1.
- 2026-12-16 00:05 UTC: daily resets to `2026-12-16`, weekly stays `2026-12-14`; daily-open-chest can be
  completed and claimed again in the new daily period; weekly/main/achievement claims persist.
- 2026-12-21 00:05 UTC (Monday): both daily and weekly keys become `2026-12-21`; weekly quests reset and can
  be completed/claimed again (`weekly-boss-1` second reward in `weekly:2026-12-21`); permanent/achievement
  rows persist; `daily-win-1` re-claimed in new daily period.
- Clock moved backwards to 2026-12-20 12:00 and 2026-12-16 12:00: GET still returns persisted watermark
  daily `2026-12-21` / weekly `2026-12-21`, prior claims persist, stipend for already-claimed Dec 16
  refused. Forward to 2026-12-22: daily `2026-12-22`, weekly stays `2026-12-21`.
- Test clock cleared: real server time is earlier than the test dates, yet GET still returns persisted
  `daily=2026-12-22` / `weekly=2026-12-21`, proving the watermark persisted through process restart and
  clock reset.
- After Nakama restart: custom re-auth succeeded; final profile gold **5800**, gem **22**, hero 1,
  inventory `{ore:13,potion:7,sword:1}`, score **5960**, welcome mail claimed; current-period claimed
  `[main-first-chest, weekly-boss-1]`; stored weekly claim intent replay identical; new claim
  `already_claimed`; wallet unchanged. Old Nakama PID stopped/gone, new PID health 200.

Real concurrency proof (`tests/nakama/stress.mjs`): 8 parallel commits of the same chest intent produced
2 identical stored responses and 6 `intent_in_progress`; PostgreSQL showed exactly one ledger row,
gold 500 and loot applied once. Two parallel distinct `daily-open-chest` claim intents produced one
`ok` and one `already_claimed`; one reward ledger row +30, gold 530, quest claimed once, one completed
intent. This proves the atomic status claim and guarded claim CTE under concurrent HTTP load; crash
injection between separate statements remains unverified.

Native snapshot export (`tests/nakama/export-snapshot.mjs`): final parity user export passed independent
checks over 25 ledger rows / 2 currency chains contiguous from zero, all ledger rows joined to audit
(26 audit rows), wallet equals ledger net (+5800 gold, +22 gem), 15 quest states / 7 claimed all meeting
targets, 39 intents (21 completed with stored responses, 18 pending), 2 corrections (1 reversal), 2 fraud
reviews, 4 reward claims, 1 mail row, 24 rate buckets and 6 chat rows. Snapshot saved at
`out/part-c/nakama/parity/nakama-state-snapshot.json`.

PostgreSQL direct parity proof (`out/part-c/nakama/parity/postgres-proof.txt`): 15 `game_*` tables and
9 trigger rows (append-only/guarded state);
operation totals include shop −200 gold, craft −50 gold, mail/craft inventory adjustments, offline
+5100 gold (300+4800), claim quest +200 gold, battle +150 gold, craft/admin corrections/reversal;
raw `DELETE FROM game_quest_state`, `UPDATE game_ledger` and `DELETE FROM game_fraud_reviews` attempts
were aborted by triggers with `*_mutation_forbidden`. Evidence logs live under
`out/part-c/nakama/parity/`: `before.txt`, `after.txt`, `restart.txt`, `proof-regression-after.txt`,
`export-snapshot.txt`, `nakama-state-snapshot.json`, `stress.txt`, `postgres-proof.txt`,
`version-health.txt`.

## Honest remaining gaps

1. **Reference gate integration:** Nakama exports a verified `nakama-native-state-v1` snapshot, not the
   Node SQLite `state-package.json` shape; the existing `check-state-model.ps1` gate was not adapted to or
   run against Nakama tables. No corrections CLI with signed approval; corrections are runtime-HTTP-key
   protected RPCs with an operator-asserted approver label, not cryptographically signed tickets.
2. **Still not ported:** email recovery/recovery endpoints, account linking/unlinking, device-auth path
   (custom/email verified), client-IP login/account-create rate limits, HTTP admin console UI, real-time
   sockets/chat relay, payments/store receipts, anomaly auto-review workflow beyond the two scanner
   signals + immutable review recording, and explicit per-item inventory event ledger (inventory rows and
   audit rows exist; a separate `inventory_events` table with sequence chains is not exported).
3. **Single-database transaction boundary:** every wallet mutation is one atomic PostgreSQL CTE with
   ledger/audit, and intent status + quest claim guards were stress-tested under parallel HTTP calls.
   Quest progress bumps and final intent response updates are separate statements after the wallet CTE;
   no `BEGIN/COMMIT` spans them, and crash injection/kill-between-statements recovery was not tested.
4. **Gameplay scope:** 600-gold starter purse, fixed vendor offers/craft recipe, one deterministic
   stage-3 battle formula and simple potion/ore/sword inventory are reference hooks, not a full game or
   realtime/random combat. Only two players were used for social/leaderboard checks; cross-user isolation
   under adversarial load, pagination and long-run soak were not tested.
5. **Deployment/production controls:** local Windows exe + WSL project PostgreSQL only. Docker Compose
   remains unbuilt/unverified; TLS reverse proxy, private networking, backups/restore drills, verified
   operator identity, multi-node/sharding and production SLOs remain open. Test-clock admin RPCs are
   server-key protected and intended for local verification, not a production feature.
