# Nakama 3.42 + PostgreSQL runtime module

**Status: broad real runtime-verified subset with parity additions (still not a drop-in replacement for
the Node reference server).** The JavaScript module in [`modules/main.js`](modules/main.js) was loaded by
a real **Nakama 3.42.0+69e3120d7** process running against **PostgreSQL 18.7**, and proved over real HTTP
calls through authentication, versioned saves, authoritative quests across multiple days/weeks and
backwards clocks, shop/craft/mail/offline income/legacy stipend, leaderboard/chat, fixed-window rate
limits, runtime-key-protected admin clock/correction/fraud/export RPCs, concurrent commit/claim stress,
idempotent replay and persistence across Nakama restarts.

The Docker Compose path in [`compose.yaml`](compose.yaml) was **not** run (Docker is unavailable on the
proof host); it is updated to mount `./modules` and enable `runtime.js_entrypoint: main.js`, but remains
unverified. Public TLS deployment, backup restore and production hardening are not claimed.

## What the module serves

Seventeen RPCs registered by `InitModule`:

| RPC | Purpose |
|---|---|
| `profile_get` | Nakama user id, gold/gem wallet, hero level, save version, persisted period keys |
| `save_get` | Current save version and client-owned save JSON |
| `save_put` | `{base_version, data}`: migrates v1 → v2, rejects future versions, stale versions and server-owned fields |
| `quests_get` | 12 server-owned main/daily/weekly/achievement quests with progress, claimable/claimed state and UTC period keys; persists forward-only `game_quest_clock` on every call |
| `intent_create` | `{kind, params}` for `open_chest`, `level_up`, `battle_stage`, `quest_claim`, `shop_purchase`, `craft`, `mail_claim`, `claim_quest`, `claim_offline`; validates fields/server values and returns a server-issued `req-...` id; consumes per-operation rate limit |
| `intent_commit` | `{request_id}` executes the pending intent once and stores its response; retries return the identical stored response |
| `leaderboard_get` | server-derived ranking from inventory weights sword 5000 / potion 100 / ore 20; rejects client score/extra fields |
| `chat_post` / `chat_list` | persisted 1–140 char messages with per-player 5-per-10s rate limit; list recent messages |
| `admin_clock_set` / `admin_clock_clear` / `admin_clock_get` | **server-only runtime HTTP key** (`?http_key=...`): database-backed test clock for deterministic rollover/backwards proofs; fallback `Date.now()` when unset |
| `admin_correction_apply` | **server-only runtime HTTP key**: idempotent admin grant/deduct with ticket/approver/reason metadata, conflict detection, overdraft guard, reversal link and append-only correction record |
| `admin_fraud_scan` / `admin_fraud_review_record` / `admin_fraud_review_list` | **server-only runtime HTTP key**: two runnable signals (`value_spike`, `repeated_refused_intents`), `auto_ban=false`, immutable reviewer decisions |
| `admin_export_snapshot` | **server-only runtime HTTP key**: exports verified `nakama-native-state-v1` PostgreSQL snapshot + catalogue/counts, optional `user_id` filter |

Nakama's built-in auth endpoints create accounts and sessions. The module never trusts a client-supplied
user id, price, reward, progress, period key, outcome or clock. All state lives in PostgreSQL custom
`game_*` tables (plus Nakama-managed `users`/sessions), with append-only triggers on ledger, audit,
corrections and fraud reviews and a DELETE guard on `game_quest_state`.

### Task-19 parity additions verified

- **Clock proof:** test-clock mutations through real HTTP covered 2026-12-15 → 2026-12-16 → 2026-12-21
  (Monday) → backwards to 2026-12-20/2026-12-16 → forward 2026-12-22 → clear override. Daily reset on next
  UTC date, weekly reset on Monday, permanent/achievement persistence, and GET staying on the high-water
  periods after backwards/clear all passed. Stipend keys `daily-2026-12-15/16/21/22` paid once each and
  clock-back to Dec 16 refused.
- **Economy:** welcome mail ore+3/potion+1 once; shop `ore_pack` −120 gold/+5 ore and `potion` −80 gold/+1;
  craft `sword` −3 ore −50 gold → +1 sword; chest/open/battle hooks unchanged. Offline income: 0s refused;
  30m = +300 gold; 10h caps at 8h/480m = +4800 gold `capped=true`. Legacy daily stipend +50 gold.
- **Social/rates:** rank score moved 5700 → 5960 server-side; forged score refused. Chat 5 messages pass,
  6th `rate_limited` (retry_after 10s), next window accepted and listed. `intent_create level_up` 10
  accepted, 11th `rate_limited` (retry_after 60s).
- **Admin/fraud:** player session to admin RPCs returns `admin_required`; runtime HTTP key works.
  Correction grant +200 gold 5800→6000, duplicate=true replay, changed payload `request_id_conflict`,
  gem overdraft refused, reversal −200 6000→5800, second reversal `already_reversed`. Fraud scan matched
  offline delta 4800 and pending probes with `auto_ban=false`; immutable review recorded/listed.
- **Concurrency:** 8 parallel commits of one chest intent → 2 identical ok responses, 6
  `intent_in_progress`, exactly one ledger row, gold 500, loot once. Two parallel distinct
  `daily-open-chest` claim intents → one ok, one `already_claimed`, one +30 ledger row, gold 530, claimed once.
- **Export:** `admin_export_snapshot` + `tests/nakama/export-snapshot.mjs` verified the final parity user:
  25 ledger rows in 2 contiguous chains all joined to 26 audit rows; wallets equal ledger net (+5800 gold,
  +22 gem); 15 quest states/7 claimed meet targets; 39 intents (21 completed/18 pending); 2 corrections
  (1 reversal); 2 fraud reviews; 4 reward claims; 24 rate buckets; 6 chat rows.
- **After restart:** custom re-auth worked; gold 5800, gem 22, hero 1, inventory ore13/potion7/sword1,
  score 5960, mail claimed, periods daily 2026-12-22/weekly 2026-12-21 persisted; stored weekly claim intent
  replayed identical; new claim `already_claimed`; wallet unchanged. Original task-16 proof regression
  before/after also still passes on the final module.

Evidence lives in `out/part-c/nakama/parity/` (`before.txt`, `after.txt`, `restart.txt`,
`proof-regression-after.txt`, `stress.txt`, `export-snapshot.txt`, `nakama-state-snapshot.json`,
`postgres-proof.txt`, `version-health.txt`). Full details and remaining gaps are in
[`docs/NAKAMA.md`](../../docs/NAKAMA.md).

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

- **Reference gate shape:** Nakama exports a verified `nakama-native-state-v1` snapshot (25 ledger rows,
  contiguous chains, audit joins, quest targets, corrections/reviews checked). The Node
  `state-package.json` / `check-state-model.ps1` gate was not adapted to Nakama tables and was not run
  against this snapshot.
- **Not ported:** email recovery endpoints, account linking/unlinking, device-auth path (custom/email
  verified), client-IP login/account-create rate limits, payments/store receipts, realtime sockets/chat
  relay, HTTP admin console UI, a separate sequenced `inventory_events` ledger, and signed approval
  tickets (runtime HTTP key + immutable audit metadata and operator-asserted approver label only).
- **Atomicity limits:** wallet mutations are single CTEs with ledger/audit, intent status claims and
  parallel duplicate commits/distinct claims were stress-tested, but quest progress bumps and final
  intent-response updates are separate statements after the wallet CTE. Crash injection, kill between
  statements and full transaction-wrap recovery were not tested.
- **Gameplay/social scope:** 600-gold starter, fixed vendor offers/craft recipe, one deterministic battle
  formula and small inventory are reference hooks, not a full game or realtime/random combat. Social and
  leaderboard proofs used limited synthetic users; adversarial load, pagination and long soak are unproven.
- **Deployment:** Docker Compose, PostgreSQL backup/restore, TLS, network hardening, verified operator
  identity and multi-node sharding are not verified here. Admin test-clock RPCs are for local verification,
  not a production feature.

See [`docs/NAKAMA.md`](../../docs/NAKAMA.md) for the full evidence map and exact observed commands.
