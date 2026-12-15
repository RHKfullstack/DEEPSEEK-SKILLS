---
name: game-backend
description: Use when building a game server, adding accounts or a shop, or reviewing a backend that will hold player value. Ships an exported state package whose idempotency keys, mutation chains, audit joins and save versions a checker must accept.
---


# Game Backend

A game backend is a web backend with two hostile constraints: **every client is an attacker**, and
**the state has real value** (time spent, purchases, rank). The defaults that are tolerable in a CRUD
app - trust the request, write and hope, no idempotency - become dupes and cheating here. So this
skill does not ask for a design; it asks for an exported package that a checker can falsify.

**The one rule.** Every backend delivers `backend/state-package.json`, and it passes
`scripts/check-state-model.ps1` with exit 0. A design note, a diagram, a passing test name or a
paragraph about transactions in its place is a failed deliverable. `<skill-base>` is the
`resourceBase.path` reported when this skill loads.

## Stop conditions

Stop the work - no "done" report, no partial package - when:

1. **A value-bearing operation has no server-side idempotency key** with a real unique constraint: a
   retried packet is a dupe, and no amount of code review makes the retry safe. Stop and add the key.
2. **The database cannot export the mutation rows** (`currency_mutations`, `inventory_events`) with
   their `balance_before` / `balance_after`, or the rows are `UPDATE`d instead of appended: the chain
   that proves no dupe does not exist, so the claim is unproven.
3. **The audit table cannot be exported as an insert-only, gapless sequence.** If the export is a
   `SELECT` over a table that allows `UPDATE`/`DELETE`, say so: the append-only claim is a review
   item, not evidence, and `audit.appendOnly` may pass on a lie.
4. **A currency has no exponent or the amounts are floats.** Money without a minor-unit convention
   cannot be checked, and `0.1 + 0.2` is the bug that reaches a player's balance.
5. **A save has no version field, or a save from a future version has been loaded.** Do not guess at
   the schema: reject the save and report the version. This stops the run, it does not warn.
6. **The current and minimum supported save versions are unknown.** Then the migration chain cannot be
   declared contiguous, and no old character can be proven loadable.
7. **A value-bearing operation has no rate-limit row**, or its `enforced_at` is not `server`. A client
   timer is not a limit; the exploit is a packet loop.
8. **The fraud signals for this game cannot be named with a query over this package.** Then there is
   no review record, only a paragraph, and "we log anomalies" is not an artifact.
9. **The package cannot be exported without a running database and the deployment has no read replica
   or export job.** Say `UNAVAILABLE` and name the command that would produce it; do not hand-write
   the file from memory.
10. **Any value in the package is `TODO`, `TBD`, `unknown` or a placeholder.** The gate fails
    (`pkg.noTodo`), so there is nothing to report as done.

A stop is reported as a stop, with the missing artifact named. It is never replaced by an assumption.

## Required artifacts

| Path | What it is | Proven by |
|---|---|---|
| `backend/state-package.json` | the launch evidence bundle: provenance, currencies, accounts/characters/sessions/links, operations with transaction + guard + idempotency + audit, currency and inventory chains, audit rows, save schema and records, rate limits, anomaly rules, fraud policy and reviews, matchmaking, shards, handoff, live ops | `scripts/check-state-model.ps1`, exit 0 |
| `backend/live-ops.md` | the filled runbook for deploy, rollback, hotfix, economy correction and incident, copied from `templates/backend/live-ops.md` | reviewed; the `live_ops` section must agree with it |
| DB migration | `REVOKE UPDATE, DELETE` on the audit table, insert-only app role, the unique indexes named in `idempotency.unique_constraint` | reviewed; the gate cannot see the database |

Start from `templates/backend/state-package.template.json` - every `TODO` must be replaced, and the
gate refuses the copy (`pkg.noTodo`). Coverage the gate requires (`pkg.coverage`, `ops.coverage`): at
least one `currency_mutation`, one `inventory_event`, one audit row, one save record, one anomaly
rule, one fraud signal, and operations of kind `grant_item`, `grant_currency`, `shop_purchase` and
`craft_or_consume`, plus `trade` or `mail_claim`.

Run the gate from the repository root:

```powershell
powershell -NoProfile -File <skill-base>/scripts/check-state-model.ps1 -Package backend/state-package.json
```

Exit `0` = every check passed. Exit `1` = at least one `FAIL <check-id>` printed, and the FAIL SUMMARY
names it. Exit `2` = package missing or unparseable. Prove the checker itself before trusting it:

```powershell
powershell -NoProfile -File <skill-base>/scripts/check-state-model.ps1 -SelfTest
```

`-SelfTest` runs the checker over one passing and six failing fixtures and compares the exit code of
each (`SELFTEST PASSED (8/8)`, exit 0). A checker that has never failed is not a gate.

Five checks run before any phase: `pkg.schema` (the seventeen sections are present), `pkg.noTodo` (no
placeholder survived), `pkg.source` (game, stack, commit, a UTC export timestamp, the export command and
who ran it), `pkg.refs` (every operation, account and character reference resolves inside the package)
and `pkg.coverage` (no empty evidence section). They fail first because a package that cannot prove
where it came from cannot prove anything inside it.

## Reference template: `templates/online-server/`

When the owner wants a copyable online server rather than only the gate, start from the zero-dependency
Node 24 + SQLite reference backend in `templates/online-server/`. It implements the phases below as
runnable code: server-issued intents, conditional wallet/inventory debits, append-only ledger and audit
tables with gapless triggers, versioned cloud save 1 -> 2 with future-version refusal, server-clock
offline income capped at eight hours, rotating single-active sessions, a server-derived leaderboard and
fixed-window server rate limits. The same `core/rules.mjs` holds prices, recipes, rewards and caps so a
client can display them, while only the server commits them.

```powershell
cd templates/online-server
node --test tests/rules.test.mjs tests/reference.test.mjs
node --test tests/economy-correction.test.mjs
node --test tests/quests.test.mjs
node tests/run-cheat-tests.mjs --db var/evidence.sqlite
node scripts/export-state.mjs --db var/evidence.sqlite --out backend/state-package.json --exported-by operator --build local-test
powershell -NoProfile -File <skill-base>/scripts/check-state-model.ps1 -Package backend/state-package.json
```

The shipped template has been exercised locally: 29 cheat/fault checks pass (changed price, repeated
packet, client clock set forward, two logins at once, partial-craft rollback, rate limits, save version
refusal, append-only triggers, trusted-IP signup burst cap, raw JSON null/array 400s, forged quest
progress/outcome rejected, incomplete quest claim writes no ledger) plus file-backed economy-correction
and quest-lifecycle tests. Quests are server-authoritative main/daily/weekly/achievement boards with
UTC/Monday period keys, forward-only clock watermarks persisted even by GET, delete-protected quest
state, exactly-once ledger claims and server-decided
chest/level/battle triggers; tests cover period reset, backwards clock, rollback and restart persistence.
The file-backed export passes all 39 state-model checks, and a local
`VACUUM INTO` backup reports `integrity=ok`. SQLite has no role `GRANT`, so the template enforces
immutability with `BEFORE UPDATE`/`BEFORE DELETE` triggers; a PostgreSQL port must add the `REVOKE
UPDATE, DELETE, TRUNCATE` and insert-only grants named above.

Read `templates/online-server/README.md`, `docs/NAKAMA.md` and `docs/OPERATIONS.md` before claiming it is
production-ready. Its Docker/Caddy Compose files are **not executed** where Docker is absent. A real
Nakama 3.42 JavaScript runtime module now lives in `deploy/nakama/modules/main.js` and was started on
PostgreSQL 18.7 with real custom/email auth, versioned save, 12-quest board, server-decided chest/level/
battle intents, exactly-once claimed ledger rewards, replay refusal and restart persistence. A second
verified pass adds multi-day UTC/Monday resets and backwards-clock watermarks, welcome mail, shop/craft,
offline income, legacy stipend, leaderboard, chat, operation/chat rate limits, runtime-key admin
corrections/reversals, fraud scan/review, a Nakama-native exported snapshot and real parallel-commit
stress. Remaining Nakama limits: snapshot is not yet adapted to the Node state-package gate; email
recovery/account linking/device login/client-IP signup limits, signed correction approval, separate
inventory-event chain, crash-between-statements testing and multi-node/load-soak are unverified. The
Node 24 + SQLite reference remains the complete tested state-package target.

The scripted economy-correction runner ships in `scripts/economy-correction.mjs`; its direct `--approver`
is only an asserted label. `ops/approval-tool.mjs` and `ops/approved-correction.mjs` add Ed25519 signed
ticket verification for production use. Payment webhook verification and recovery email adapters live
under `ops/` but report `payment_provider_unconfigured` / `smtp_unconfigured` until the owner supplies
real credentials; no live payment or email delivery is claimed. Fraud review CLI records the existing
append-only policy without auto-ban. Local loopback HTTPS and restore drill are tested; public hosting,
DNS/TLS, live provider posting and multi-shard handoff are not claimed.

Realtime is an **opt-in separate gateway** under `realtime/`, not the HTTPS idle API. It implements a
zero-dependency authoritative 60 Hz simulation, 20 Hz snapshots, WebSocket transport, prediction with
blended reconciliation, interpolation, bounded server rewind, reliable resend/dedupe events, server-owned
damage/rewards and anti-cheat validation. A genuine 30-second loopback relay drill with 75 ms one-way
delay and 2% seeded frame drops measured RTT mean 157.57 ms, 64 blended corrections, max desync 0.153
units (< 1.0 threshold), zero permanent divergence and PASS. `check-netcode.mjs --root templates/online-server`
reports **PASS (470 checks, 0 violations)**; `scripts/export-net.mjs --check` reports authority=18 rows,
failures=14 rows. The relay impairs application protocol frames over TCP, not kernel netem/UDP/WAN;
production still needs TLS, bind real account sessions instead of the gateway resume token, and connect
realtime rewards to the HTTPS ledger. See `realtime/README.md` and `net/README.md`.

## Phase 1 - Identity: account, character, session

- **Account and character are different rows.** The account holds the wallet, the entitlements and the
  ban state; the character holds inventory and the save. `identity.model` states this in one sentence
  and `identity.accounts[].wallet_owner` must be `true` - a wallet on a character is a wallet that
  moves when the character is copied.
- **Sessions are short-lived and rotated.** Each session kind carries `ttl_seconds`, `refresh`,
  `rotation`, `revoked_on`, and a `client_storage` that is one of `memory`, `os_keychain`,
  `http_only_cookie`, `encrypted_store`. **A save file is not a credential store**: a client storage of
  `save_file` or `plaintext` is refused.
- **Platform identity is a linking table with a uniqueness rule.** `unique_constraint` must be the
  real index on `(provider, external_id)`; two accounts linking one Steam id is an account-takeover
  path. `unlink.effect` states what happens to the account and its characters - `link_removed_account_kept`,
  `account_deleted`, or `characters_transferred`. "An explicit unlink path" without that field is
  silence.
- **Recovery is email plus a support path, never security questions** (`identity.recovery.security_questions`
  must be `false`). Hashing, session cookie flags, token expiry and PII handling belong to
  `senior-app-security`; this phase supplies the game-side fields, not the auth mechanics.

**EVIDENCE:** `backend/state-package.json` +
`powershell -NoProfile -File <skill-base>/scripts/check-state-model.ps1 -Package backend/state-package.json`
-> `identity.accounts`, `identity.characters`, `identity.sessions`, `identity.recovery` and
`identity.platformLinks` PASS: wallet on the account, every character versioned, every session with a
TTL and a rotation rule, one platform id per account.

## Phase 2 - The dupe boundary: one operation, four fields

Every mutation that grants or removes value is one entry in `operations[]`, with four fields that are
not optional:

1. **Authority** - `decided_by: "server"`, and `client_sends[]` lists the fields the client may send.
   A field named `delta`, `amount`, `qty`, `quantity`, `balance`, `grant`, `reward`, `win`, `price` or
   `value` is refused (`ops.clientFields`): a client-chosen number is a grant with extra steps.
2. **Transaction** - `transaction.boundary` is `single_db_transaction` or `two_phase`, with `isolation`
   (or `lock_order` for two-phase) and the actual `statements`. `trade` must be `two_phase`; the lock
   order is written down, because "both sides locked" without an order is a deadlock.
3. **Idempotency** - `key_source` in `server_request_id`, `server_generated`, `payment_provider_ref`
   (`client_supplied` is refused), plus the `scope`, the real `unique_constraint`, the
   `replay_response`, and `payload_mismatch`: what happens when the same key arrives with a different
   payload. A retried packet with a different payload must not overwrite the first result.
4. **Audit** - the table and the seven fields: `at`, `actor`, `action`, `subject`, `before`, `after`,
   `request_id`.

The `guard` is the statement that makes the check atomic:

| Operation kind | Guard | Why |
|---|---|---|
| `grant_item`, `grant_currency` | `unique_insert` with `ON CONFLICT` on the idempotency index | the retry is a no-op, not a second grant |
| `craft_or_consume`, `deduct` | `conditional_update` whose `WHERE` carries `qty >= n` | decrement and check in one statement |
| `trade` | `row_lock` with `FOR UPDATE` in the declared order | both sides reserved before either is committed |
| `mail_claim` | `conditional_update` on `claimed_at IS NULL` | the mail row is marked, never deleted |

**Never** `SELECT qty` then `UPDATE qty = <computed>`: that is the lost update, `ops.guard` refuses a
`read_then_write` guard by name, and the exploit script is ten lines.

**The shop rule, stated for both payment kinds.** `payment: "real_money"` means the idempotency key
comes from the payment provider reference, never from the client. `payment: "game_currency"` means
there is no provider, so the key is the server request id - a game-currency purchase keyed on a
provider is refused because no provider exists to retry it.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 2 - The dupe boundary: one operation, four fields".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 2 - The dupe boundary: one operation, four fields". (2)
-> `ops.coverage`, `ops.idempotency`, `ops.transaction`, `ops.guard`, `ops.clientFields` and
`ops.audit` PASS: every operation names its boundary, its unique constraint and its guard, and no
operation lets the client choose a number.

## Phase 3 - Currency and inventory: the chain that proves no dupe

A balance is not a number you write; it is a number the mutation rows derive.

- **Integer minor units, exponent declared.** `currencies[].exponent` (0..4) is the instrument's
  fact - `JPY` 0, `EUR` 2, `KWD` 3. Every amount is an integer (`currency.declared`); a float balance
  is refused. Schema and indexes are `senior-database-design`; here the representation is fixed so the
  arithmetic can be checked.
- **The chain is the evidence.** Per account and currency, `sequence` is gapless from 1,
  `balance_before` equals the previous `balance_after`, and `balance_after = balance_before + delta`.
  Per character and item, the same rule on `qty`. A lost update breaks the chain; a hand-edited
  balance breaks it; a duplicated grant shows as two rows on one idempotency key
  (`currency.idempotency`, `inventory.idempotency`).
- **The declared balance must equal the derived one** (`currency.balances`). If `accounts[].balances`
  disagrees with the last mutation, one of the two is a read model that has drifted - and the player
  finds out first.
- **Nothing goes negative** (`currency.chain`, `inventory.chain`). A negative balance is a debt with
  no recovery path and almost always the trace of a duplication bug.
- **One transaction id per multi-leg change.** A craft that consumes ore and grants a sword is one
  `transaction_id` and two inventory events, with the two legs allowed to share one idempotency key -
  the unique index is per character **and item**, which is why the shared key is not a dupe.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 3 - Currency and inventory: the chain that proves no dupe".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 3 - Currency and inventory: the chain that proves no dupe". (2)
-> `currency.declared`, `currency.chain`, `currency.balances`, `currency.idempotency`,
`inventory.chain` and `inventory.idempotency` PASS: every chain contiguous from zero, every declared
balance derived from rows, no key reused on the same account+currency or character+item.

## Phase 4 - The audit log: the row that answers "where did this come from"

"Append-only" is a database property, not an adjective.

```sql
REVOKE UPDATE, DELETE, TRUNCATE ON audit_log FROM game_app;
GRANT INSERT, SELECT ON audit_log TO game_app;
```

plus a `seq` assigned only by the insert path, and a trigger or privilege set that rejects an `UPDATE`.
In the package, `audit_log` declares `insert_only: true`, `no_update_path: true`, and a
`sequence {from, to, gapless}` that must match the exported rows exactly - a hole in the sequence is an
edited or deleted row (`audit.appendOnly`).

- **Every value-bearing mutation joins to its audit row** (`audit.join`). This is the check that makes
  "where did this item come from" answerable: `currency_mutations[].audit_id` and
  `inventory_events[].audit_id` must exist in `audit_log.rows`. A mutation with no audit row is the
  defect the whole section exists for.
- **The row carries before and after**, the actor, the action, the subject and the `request_id` (the
  idempotency key) - so a retry and its stored response are the same row, not two (`audit.rows`).
- **Reading it is a privilege, not a feature.** Cross-player audit access is a support workflow with
  its own authorization (`senior-app-security`) and a retention rule; a query that any support agent
  can run over every player is a PII leak, not an audit log.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 4 - The audit log: the row that answers "where did this come from"".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 4 - The audit log: the row that answers "where did this come from"". (2)
-> `audit.appendOnly`, `audit.rows` and `audit.join` PASS: the sequence is gapless over the declared
range, every row is complete, and every mutation names an existing row.

## Phase 5 - Saves: the version, the chain, and the refusal

- **`save_version` is a field on the record, not a convention.** `save_schema.record_field` is
  `save_version`; every character carries it and every `save_records[]` entry agrees with the
  character row (`save.records`). Two sources of truth for the version is how an upgrade runs twice.
- **The chain is contiguous.** From `min_supported_version` to `current_version`, one migration per
  step, each with a description, a code path and a `reversible` flag (`save.chain`). A hole is a
  version no character can reach.
- **A save from the future is rejected, not guessed at.** `future_version_policy` must be `reject`,
  and no exported record may sit above `current_version` or below `min_supported_version`
  (`save.futureRejected`). The failure this prevents is silent corruption: a newer save read by an
  older build loses fields and then writes them back.
- **Hot data and durable value live in different places.** Session, presence and the matchmaking queue
  are Redis; inventory, currency and progression are relational, and the Redis copy is never
  authoritative - a flush must not be a rollback of player value.
- **Schema safety and the restore drill** are `senior-data-migration-safety` (expand/contract,
  backfill, restore evidence). This phase supplies the version fields those reviews need.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 5 - Saves: the version, the chain, and the refusal".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 5 - Saves: the version, the chain, and the refusal". (2)
-> `save.chain`, `save.records` and `save.futureRejected` PASS: the chain is contiguous, the record and
character versions agree, and the policy is `reject`.

## Phase 6 - Abuse controls: rate limits and anomaly rules

- **One rate-limit row per action** (`limits.coverage`, `limits.shape`): the `action` (every
  operation id, plus `login_attempt` and `chat`), the `dimension` (`player`, `account`, `character`,
  `ip`, `device`), `window_seconds`, `max_per_window`, `enforced_at: "server"`, the `on_limit`
  behaviour and a code path. A limit with no dimension is a global counter that locks the world out.
- **The auth-endpoint throttle mechanism is `senior-app-security` Phase 8** (`RateLimiter::for` on
  the login route, enumeration timing, the 403 log line). This package carries the row - the number,
  the dimension, the window - because a login limit that ignores the IP dimension is one credential
  stuff away from useless. It does not re-model how the throttle is implemented.
- **An anomaly logs or goes to review; it never bans** (`anomaly.noAutoBan`). Each rule has a
  `metric`, a `unit` ("value created per hour" with no unit is not a metric), a `threshold`, a
  `window_seconds` and an owner, and `action` is `log` or `review`. A false positive that bans a
  paying player costs more than the cheat it catches.
- **In-simulation action limits are `game-netcode` Phase 4** - fire rate, cast rate, movement speed,
  the rewind bound. They are checked against the simulation, not against a counter in the game
  server's economy path, and they are not restated here.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 6 - Abuse controls: rate limits and anomaly rules".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 6 - Abuse controls: rate limits and anomaly rules". (2)
-> `limits.coverage`, `limits.shape` and `anomaly.noAutoBan` PASS: every action has a server-enforced
limit with a dimension and a window; every anomaly rule has a unit and a threshold and no ban action.

## Phase 7 - Player-facing fraud: one owner, one review record

This is the section the old skill did not have, and the one a sibling already points at. `casino-wallet-ledger`
Phase 7 keeps **wallet-side** signals (bonus abuse, instrument reuse, reversal pattern) and its sibling
table assigns **player-facing fraud, collusion and account graphs to this skill**. That delegation is
only real if the artifact exists here, so:

| Signal | Owner | Where it is proved |
|---|---|---|
| `dupe_grant`, `trade_ring`, `rmt`, `account_share`, `economy_anomaly` | **this skill** (`fraud.signals`) | queries over `currency_mutations`, `inventory_events` and `audit_log` in this package |
| `bonus_abuse`, `instrument_reuse`, `reversal_pattern`, `chargeback_abuse` | `casino-wallet-ledger` Phase 7 | its ledger rows; `fraud.ownership` **refuses** these names here |
| `speed_hack`, `aim_snap`, `fire_rate` | `game-netcode` Phase 4 | the simulation; refused here for the same reason |

`fraud.owner` must be `game-backend`, every signal carries a `query` and a `threshold` that run against
this package, and the action is `review`. The review is a record, not a flag:

- `review_id`, `signal`, `player_ids[]`, `evidence_refs[]` (**mutation, event or audit ids that exist
  in this package** - `fraud.reviews` refuses a ref that does not), `reviewed_at`, `reviewer`,
  `decision` (`no_action`, `rollback_grant`, `compensation`, `account_suspend`, `refer_to_legal`) and
  a `note`.
- `review_policy.auto_ban` must be `false` and `reviewer_required` must be `true`. A suspension
  without a named reviewer is an auto-ban with a timestamp.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 7 - Player-facing fraud: one owner, one review record".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 7 - Player-facing fraud: one owner, one review record". (2)
-> `fraud.ownership`, `fraud.signals` and `fraud.reviews` PASS: the owned signals are the game-side
ones, the wallet-side names are refused, and every review names a person, a decision and evidence that
exists in the package.

## Phase 8 - Matchmaking, lobbies and shards

- **Matchmaking is a queue with declared bands** (`mm.bands`): `skill_band`, `latency_band_ms`,
  `max_wait_s` and `widen_every_s` per `mode`, with the widening cadence inside the wait window. Three
  numbers, in the package, checked - not "a widening rule, stated".
- **The lobby is server-owned and ownership migrates** (`mm.lobby`): `owner: "server"`, and an
  `owner_migration` with a `trigger` (typically `host_left`), the `path` (who is promoted, what happens
  to the members if nobody is) and the code path. A client-owned lobby is a session lost when the host
  closes the game.
- **A shard move is a transaction plus a rotated token** (`handoff.resumable`): `transaction_scope`
  states what commits together (player record, inventory rows, `shard_id`) **before** the new session
  token is issued; `session_token_rotated: true`; `resumable: true`; a `timeout_s`; and a
  `failure_path` that says what happens to a handoff that does not commit in time. A character lost
  mid-handoff is the third-largest support cost in an MMO after billing and account recovery.
- **`applicable: false` needs a reason.** A single-shard game has no handoff; a game with no
  matchmaking has no bands. The gate accepts the absence only with a stated `reason`, because a
  missing section and an intentionally absent one must not look alike.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 8 - Matchmaking, lobbies and shards".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 8 - Matchmaking, lobbies and shards". (2)
-> `mm.bands`, `mm.lobby` and `handoff.resumable` PASS (or name the `applicable: false` reason).

## Phase 9 - Operating a live game

The package's `live_ops` must agree with `backend/live-ops.md`, and the gate checks the parts that can
be checked (`live.ops`):

| Event | The prepared answer | Check |
|---|---|---|
| Deploy during live | `restart_strategy` states rolling or per-shard drain, with `drain_seconds` | `live.ops` |
| Hotfix | a feature flag or server-side data, never a client patch for a balance number | review (`live-ops.md` section 3) |
| Rollback | `rollback_build` names the previous deployable; the schema is expand/contract so it can | `live.ops` |
| Economy correction | `economy_correction.mechanism` is `scripted_audited` with an artifact and an approver - never manual SQL | `live.ops` |
| Incident | `incident_status` (player-facing) and `compensation_policy` stated in advance | `live.ops` |

A manual `UPDATE` that fixes an economy bug has no audit row, breaks the mutation chain, and the
second correction fixes the first one's mistake. That is why `manual_sql` is refused by name.

**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 9 - Operating a live game".
**EVIDENCE:** re-run the single gate command above; it must still exit 0 after "Phase 9 - Operating a live game". (2)
-> `live.ops` PASS, and `backend/live-ops.md` filled with a `Verified by` command per row.

## Siblings - what this skill does not own

| Ground | Owner |
|---|---|
| Client authority per system, prediction and reconciliation, tick rate, lag compensation, in-session rate limits | `game-netcode` |
| Money ledger for iGaming: double-entry, bets, settlement, bonus wallet, PSP, wallet-side fraud signals | `casino-wallet-ledger` |
| Auth mechanics, session cookie flags, password hashing, authorization, PII, privilege-change audit trail | `senior-app-security` |
| Trust boundaries and STRIDE, before implementation | `senior-threat-model` |
| Schema shape, keys, indexes (review) | `senior-database-design` |
| Migration safety, backfill, restore drill | `senior-data-migration-safety` |
| Whether tests prove the change | `senior-test-adequacy` |
| Artifact placement and deletion | `organizer` |
| The done/ship evidence block | `project-quality-chain` |

The ground this skill keeps is the one nothing else can see: **the value-bearing mutation, its
transaction boundary, its idempotency key, its audit row, and the save version under it.** Where a
sibling owns a mechanism, this skill points at it and carries only the field the review needs - it
does not re-model hashing, the ledger, the simulation or the threat model.

## Anti-default table

| Default | The shipped answer | Caught by |
|---|---|---|
| Client sends "I got the item" | server decides; `client_sends` lists intents only | `ops.clientFields` |
| `SELECT` then `UPDATE` | `conditional_update` with `qty >= n`, or `row_lock` | `ops.guard` |
| No idempotency | key source + unique constraint + replay + payload mismatch | `ops.idempotency` |
| A retried grant lands twice | one key = one mutation per account+currency | `currency.idempotency` |
| A balance column nobody derives | declared balance must equal the chain | `currency.balances` |
| "Audited" as an adjective | every mutation joins an audit row; gapless sequence | `audit.join`, `audit.appendOnly` |
| A save with no version | `save_version` on the record, contiguous chain | `save.records`, `save.chain` |
| A save from the future, guessed at | `future_version_policy: reject` | `save.futureRejected` |
| Sessions that never expire | TTL + rotation + revocation list, no save-file storage | `identity.sessions` |
| Redis as the source of truth for value | Redis hot state, relational durable value | review (`live-ops.md`) |
| One character per account | account holds wallet/entitlements/ban, characters hold inventory | `identity.accounts` |
| A rate limit on the client | `enforced_at: server`, with a dimension and a window | `limits.shape` |
| Auto-ban on an anomaly | `log` or `review`; a named reviewer decides | `anomaly.noAutoBan`, `fraud.reviews` |
| Wallet fraud modelled in the game server | refused by name; `casino-wallet-ledger` owns it | `fraud.ownership` |
| Deploy whenever | drain, drain timeout, previous build deployable | `live.ops` |
| Manual SQL to fix the economy | `scripted_audited` with an approver | `live.ops` |

## Definition of done

- `check-state-model.ps1 -Package backend/state-package.json` exits **0** with all 38 checks PASS.
- `-SelfTest` exits 0: the checker passes the complete package and fails each of the six broken ones.
- Every value-bearing operation is transactional, guarded and idempotent, and its mutations form a
  gapless chain that derives every declared balance.
- Every mutation names an audit row, and the audit log declares insert-only, no-update-path and a
  gapless sequence over the exported range.
- The save chain is contiguous from `min_supported_version` to `current_version`, and a future save is
  refused by policy and by check.
- Every operation and the auth/chat paths have a server-enforced rate limit with a dimension and a
  window; anomalies log or review and never ban.
- The fraud section carries the game-side signals only, with a review record per fired signal.
- `backend/live-ops.md` is filled, every row has a `Verified by` command, and the package's `live_ops`
  agrees with it.

## Failure mode -> check

| Failure | Detected by |
|---|---|
| Lost update on inventory | `inventory.chain`, `ops.guard` |
| Non-idempotent grant or purchase | `ops.idempotency`, `currency.idempotency`, `inventory.idempotency` |
| Balance that drifts from its rows | `currency.chain`, `currency.balances` |
| A mutation with no audit row | `audit.join` |
| An edited or deleted audit row | `audit.appendOnly` (gapless sequence) |
| Save silently corrupted by a newer version | `save.futureRejected`, `save.records` |
| A schema version nobody can reach | `save.chain` |
| A credential in the save file | `identity.sessions` (`client_storage`) |
| A rate limit that a client can ignore | `limits.shape` (`enforced_at`) |
| Anomaly auto-ban | `anomaly.noAutoBan`, `fraud.reviews` |
| Wallet fraud imported into the game server | `fraud.ownership` |
| A shard handoff that loses the character | `handoff.resumable` |
| An economy fix done with manual SQL | `live.ops` (`economy_correction.mechanism`) |

## What this gate does not prove

It validates the exported package, not the running system. A truthful export of a broken backend can
pass if the export omits the broken rows - which is why the export command, the gapless sequence, the
DB privilege revokes and the unique indexes are review items as well as gate inputs. It cannot
reproduce a race: it proves the *shape* that makes a dupe detectable (one key = one mutation, a
contiguous chain), not that two concurrent transactions never interleave. It cannot prove a rate
limiter is deployed, a backup restores, or an operator's audit export is complete. Those are
`senior-data-migration-safety`, `senior-reliability-review` and audit territory.

## Sources

- [OWASP Cheat Sheet Series - Session Management](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html)
  and [Authorization](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) -
  the session lifetime and object-ownership rules; the auth mechanics themselves are
  `senior-app-security`.
- [PostgreSQL - Concurrency Control](https://www.postgresql.org/docs/current/transaction-iso.html) and
  [`SELECT` / `FOR UPDATE`](https://www.postgresql.org/docs/current/sql-select.html#SQL-FOR-UPDATE-SHARE)
  - the isolation and row-lock semantics the `guard` field names.
- [PostgreSQL - `ON CONFLICT`](https://www.postgresql.org/docs/current/sql-insert.html#SQL-ON-CONFLICT)
  - the `unique_insert` guard and the idempotency constraint.
- [Redis - eviction policies](https://redis.io/docs/latest/develop/reference/eviction/) - why the
  Redis copy is never authoritative for player value. **`maxmemory-policy` in the deployed instance
  was not read - unverified for any specific deployment.**
- `game-netcode` - authority per system, prediction, lag compensation, in-session action limits.
- `casino-wallet-ledger` - the double-entry ledger, its `Phase 7` wallet-side fraud signals, and the
  sibling table that delegates player-facing fraud here.

"Verified live 2026-10-27" is removed from this file: the previous edition linked series homepages,
not the pages its rules rely on, and a date is not a check. The links above were read on 2026-12-10;
where a claim depends on a deployed configuration (Redis eviction, rate-limiter wiring) it is marked
`unverified` rather than implied.
