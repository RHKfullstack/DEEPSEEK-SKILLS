# Real Nakama 3.42 + PostgreSQL 18.7 runtime proof

**Status: IMPLEMENTED and RUNTIME-VERIFIED for a substantial subset; NOT parity with the Node 24
reference server.** This page records what was actually run and observed on this host, not a blueprint.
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

`InitModule` creates custom PostgreSQL tables with `CREATE TABLE IF NOT EXISTS` and registers six named
JavaScript RPCs (Nakama's Goja runtime requires named top-level handler functions, not inline literals):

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

## Honest parity gaps

This is a working **real Nakama/PostgreSQL subset**, not the full Node reference port:

1. **State export/gates:** no Nakama export equivalent of `state-package.json`, no
   `check-state-model.ps1` integration for `game_*` tables, no corrections CLI/reversal approval flow.
2. **Not ported:** fraud/anomaly signals, rate-limit rows/dimensions, leaderboard, chat, shop/craft,
   offline income, legacy daily stipend, email recovery, account linking/unlink paths, admin operations.
3. **Time boundaries:** append-only `GREATEST` watermark and UTC daily/Monday keys are implemented and
   the GET persists the watermark, but the real Nakama run exercised only one UTC date (`2026-12-14`).
   Multi-day reset and backwards-clock boundary tests were not run against this Nakama runtime.
4. **Atomicity/concurrency limits:** each wallet mutation is a single PostgreSQL data-modifying CTE
   including ledger/audit, and intent status is claimed atomically, but quest progress bumps and the
   final intent response update are separate statements after the wallet CTE. A process crash between
   them is not automatically healed, and concurrent same-intent commits during execution return
   `intent_in_progress` rather than waiting. No concurrency stress or crash-injection test is claimed.
5. **Gameplay hooks:** 600-gold starter purse (new Nakama users only, backed by one ledger/audit row),
   deterministic chest/level-up/stage-3 battle formulas and small inventory are reference hooks, not a
   full game or realtime combat. Nakama proof covered one custom user plus one email-auth smoke account;
   cross-user isolation and load testing are not claimed.
6. **Deployment:** local Windows exe + WSL project PostgreSQL only. TLS reverse proxy, private network
   hardening, backups/restore drills, verified operator identity, multi-node and production SLOs remain
   open.
