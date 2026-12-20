# The reference server

Part of the `game-backend` skill. `<base>` and every other path mean the same as in its SKILL.md.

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
