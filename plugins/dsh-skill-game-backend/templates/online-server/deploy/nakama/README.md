# Nakama 3.42 + PostgreSQL runtime module

**Status: real runtime-verified subset (not parity with the Node reference server).** The JavaScript
module in [`modules/main.js`](modules/main.js) was loaded by a real **Nakama 3.42.0+69e3120d7** process
running against **PostgreSQL 18.7**, and proved over real HTTP calls through authentication, versioned
saves, authoritative quests, server-decided triggers, ledger/audit rewards, idempotent intent replay and
persistence across a Nakama process restart.

The Docker Compose path in [`compose.yaml`](compose.yaml) was **not** run (Docker is unavailable on the
proof host); it is updated to mount `./modules` and enable `runtime.js_entrypoint: main.js`, but remains
unverified. Public TLS deployment, backup restore and production hardening are not claimed.

## What the module serves

Six authenticated RPCs registered by `InitModule`:

| RPC | Purpose |
|---|---|
| `profile_get` | Nakama user id, gold/gem wallet, hero level, save version, persisted period keys |
| `save_get` | Current save version and client-owned save JSON |
| `save_put` | `{base_version, data}`: migrates v1 → v2, rejects future versions, stale versions and server-owned fields |
| `quests_get` | 12 server-owned main/daily/weekly/achievement quests with progress, claimable/claimed state and UTC period keys; persists forward-only `game_quest_clock` on every call |
| `intent_create` | `{kind, params}` for `open_chest`, `level_up`, `battle_stage`, `quest_claim`; returns a server-issued `req-...` id |
| `intent_commit` | `{request_id}` executes the pending intent once and stores its response; retries return the identical stored response |

Nakama's built-in auth endpoints create accounts and sessions. The module never trusts a client-supplied
user id, price, reward, progress, period key, outcome or clock. All state lives in PostgreSQL custom
`game_*` tables (plus Nakama-managed `users`/sessions), with append-only triggers on `game_ledger` and
`game_audit` and a DELETE guard on `game_quest_state`.

## Run it against a real PostgreSQL

Verified host tools: `C:\Users\admin\GameTools\nakama\nakama.exe` and PostgreSQL 18.7 in WSL Ubuntu. The
proof used a project-scoped PostgreSQL started by `gametools` (`service_start`), on a private port with a
generated password. Never print, commit or paste the service password or config file.

1. Generate a runtime config **only in a scratch work folder** (not in the template) with real values
   from the project secret store. Required keys beyond the usual database/session settings:
   ```yaml
   name: game-nakama-1          # must be 1-16 characters
   runtime:
     path: "C:/.../deploy/nakama/modules"
     js_entrypoint: "main.js"   # without this Nakama reports runtime modules count 0
   database:
     address:
       - "postgres://USER:PASSWORD@127.0.0.1:PORT/DATABASE?sslmode=disable"
   ```
   `deploy/nakama/nakama.yml` is the placeholder template; its `${...}` values must be supplied by your
   environment or replaced only in scratch config.
2. Apply Nakama's schema migrations against that PostgreSQL:
   ```powershell
   & C:\Users\admin\GameTools\nakama\nakama.exe migrate up --config <abs-scratch-config.yml>
   ```
   Observed: `PostgreSQL 18.7 (Ubuntu 18.7-0ubuntu0.26.04.1)` and `Successfully applied migration count=20`.
3. Start Nakama with the module directory and a writable data dir:
   ```powershell
   Start-Process C:\Users\admin\GameTools\nakama\nakama.exe `
     -ArgumentList @('--config', '<abs-scratch-config.yml>', '--data_dir', '<abs-scratch-data-dir>') `
     -RedirectStandardOutput '<scratch-stdout.log>' -RedirectStandardError '<scratch-stderr.log>'
   ```
   Wait for `GET http://127.0.0.1:17350/healthcheck` → `200 {}`. A healthy log line contains
   `Found runtime modules ... count: 1, modules: ["main.js"]`. **Do not copy raw startup logs**: they
   contain the database DSN including its password.
4. Run the real proof harness (requires Node 24 for built-in `fetch`):
   ```powershell
   $env:NAKAMA_SECRETS_FILE = '<path-to-project-secrets.json>'   # reads nakama.socketServerKey only; never prints it
   node tests/nakama/proof.mjs --base http://127.0.0.1:17350 --phase before --state-file <scratch>/proof-state.json
   # stop that Nakama process, start it again with the same config and data dir
   node tests/nakama/proof.mjs --base http://127.0.0.1:17350 --phase after --state-file <scratch>/proof-state.json
   ```
   Auth endpoints use the project's client `socket.server_key` as HTTP Basic (`server_key:`); RPCs use
   the issued bearer session token. Authenticated `custom` and `email` accounts were verified; the
   authenticated RPC without a token returned `401`. The device endpoint returned `400 Device ID is
   required` with the payload tried, so callers should use `custom` or `email`.

## Verified outcome (2026-12-15 local / 2026-12-14 UTC server time)

- Auth: `custom` HTTP 200 token issued; `email` HTTP 200 token issued; unauthenticated RPC HTTP 401.
- Starter profile: `gold=600 gem=0 hero_level=1 save_version=1` (starter purse is backed by one ledger
  and audit row per new Nakama user).
- Save: v1 → v2 with `upgraded_from=1`; future v3 rejected `future_save_rejected`; forged `gold` key
  `save_field_not_allowed`; stale base version `save_version_conflict`; final save persisted
  `{"ui_theme":"dark","hero_name":"Aria","tutorial_seen":true}`.
- Quests: 12 quests all zero before any action, UTC periods daily `2026-12-14` / weekly `2026-12-14`.
  Forged `progress`, `reward`, `period_key`, `outcome`, `enemy_power` rejected `forbidden_client_field`.
- `open_chest`: 600 → 500 gold, loot potion +2 / ore +3, same request replay identical.
- `level_up`: level 1 → 2 cost 100 (gold 400); → 3 cost 200 (gold 200); third attempt
  `insufficient_funds` with no wallet/progress change.
- `battle_stage` stage 3: server hero power **71** vs enemy **50**, `won=true`, reward 75 gold + 1 gem;
  balances gold 275 / gem 1. Progress recorded for chest, wins, level, stage and boss metrics.
- Incomplete claim (`achievement-boss-2`): `quest_incomplete`, no wallet change, no ledger row.
- Claims: `daily-win-1` +40 gold → 315 (period `daily:2026-12-14`); same intent replay identical;
  distinct second intent `already_claimed`; `weekly-boss-1` +10 gem → 11; `main-hero-level-2` +100 gold
  → 415; `achievement-stage-3` +300 gold → **715 gold, 11 gem**.
- Restart: old Nakama PID confirmed gone, new PID healthy `200 {}`; `custom` re-auth worked;
  `profile_get` returned gold 715, gem 11, hero 3, save v2; save content and four claimed quests
  persisted; completed daily claim intent replayed its stored response after restart; a new claim intent
  returned `already_claimed`; wallet stayed 715/11.
- PostgreSQL proof: 8 `game_*` tables; append-only triggers on ledger/audit plus quest DELETE guard; 10
  ledger rows (gold 8 rows net +715, gem 2 rows net +11) each joined to an audit row; 12 quest state rows
  with 4 claimed; 8 completed intents and pending refused attempts.

## Exact gaps versus the Node reference server

This is a **working real-runtime subset**, not a drop-in replacement:

- No corrections CLI/admin reversal, no fraud/anomaly signals, no rate-limit dimensions/windows or
  `check-state-model.ps1` export for Nakama tables; the Node SQLite reference remains the state-package
  gate target.
- Not ported: leaderboard, chat, shop/craft, offline income, legacy `claim_quest` stipend, email recovery,
  multi-device linking, and public TLS/reverse proxy/readiness hardening.
- `quests_get` persists a forward-only watermark and computes UTC daily/Monday weekly keys, but real
  Nakama proof only exercised one server date; day-rollover and backwards-clock boundary tests are not
  yet run against this Nakama runtime.
- `intent_commit` uses an atomic status claim and each wallet mutation is a single PostgreSQL
  data-modifying CTE with ledger/audit, but separate statements bump quest progress and finalize the
  intent response. A process crash between those statements is not healed automatically; concurrency
  stress, crash-injection and transaction-wrap parity are unproven.
- Deterministic chest/level/battle hooks are intentionally simple reference rules (starter 600 gold,
  potion/ore inventory, hero power `level*20 + sword*25 + potion*2 + ore*1`), not realtime/random combat.
- Docker Compose, PostgreSQL backup/restore, TLS, verified operator identity and multi-node sharding are
  not verified here.

See [`docs/NAKAMA.md`](../../docs/NAKAMA.md) for the full evidence map and exact observed commands.
