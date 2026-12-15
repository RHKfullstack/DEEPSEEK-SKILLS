# Deployment runbook — self-hosted private server

This runbook targets the **verified reference topology**: one Node 24 API container with a persistent
SQLite volume behind a Caddy TLS reverse proxy. It is a single-node design intended for a small private
server; horizontal scaling and multi-region shards are not implemented. No public host, domain, TLS
certificate or container image is created by this template.

## 1. What is proven locally and what is not

Proven on Windows with Node v24.15.0 (no Docker):

- `node tests/run-cheat-tests.mjs` and `node --test tests/rules.test.mjs tests/reference.test.mjs` exercise
  the HTTP API, rotating sessions, versioned saves, ledger/audit chains, rate limits and cheat scenarios.
- `node scripts/export-state.mjs ...` exports a state package from the SQLite file and
  `check-state-model.ps1` passes it (39/39 checks).
- `node scripts/snapshot-db.mjs ...` takes a consistent `VACUUM INTO` snapshot and reports `integrity=ok`.
- `node scripts/export-net.mjs --check` confirms authority/failure rows match code locators.
- `node --test tests/economy-correction.test.mjs` proves the scripted correction runner's dry-run, apply,
  duplicate replay, reversal and refusal behaviour on a file-backed database.
- `node --test tests/quests.test.mjs` proves the server-authoritative quest catalogue, period
  boundaries, progress triggers, once-only claims, backwards-clock safety, append-only guards and
  state persistence after restart on a file-backed database.

Not proven here:

- Docker/Compose build and run (Docker is not installed on the build host).
- Caddy automatic TLS and public DNS/firewall setup.
- Nakama Docker Compose deployment; the JavaScript module was verified against a local Nakama 3.42 + PostgreSQL 18.7 runtime, see `docs/NAKAMA.md`.
- Off-host backup restore and production rollback drills.
- Running the correction runner against the owner's production-host database (local file-backed proof only).
- Verified approval identity/signed-ticket enforcement around the correction runner (the CLI `--approver`
  value is only an operator-asserted label, not authentication).

## 2. Local run (verified shape)

From the template root, with Node 24+:

```powershell
$env:DB_PATH = "var/reference.sqlite"
$env:HOST = "127.0.0.1"
$env:PORT = "8080"
node server/start.mjs
```

Useful endpoints:

```powershell
curl.exe -s http://127.0.0.1:8080/healthz
curl.exe -s http://127.0.0.1:8080/v1/catalog
curl.exe -s http://127.0.0.1:8080/v1/leaderboard
```

Run tests and gates from the template root:

```powershell
node --test tests/rules.test.mjs tests/reference.test.mjs
node tests/run-cheat-tests.mjs --db var/evidence.sqlite
node scripts/export-state.mjs --db var/evidence.sqlite --out backend/state-package.json --exported-by operator --build local-test
powershell -NoProfile -ExecutionPolicy Bypass -File C:/Users/admin/.dsh/plugins/dsh-skill-game-backend/scripts/check-state-model.ps1 -Package backend/state-package.json
node scripts/snapshot-db.mjs --db var/evidence.sqlite --out var/snapshot-2026-12-15.sqlite
node --test tests/economy-correction.test.mjs
node --test tests/quests.test.mjs
```

Quest board operations:

```powershell
# after login, with a bearer access token
curl.exe -s -H "Authorization: Bearer $env:GAME_ACCESS_TOKEN" http://127.0.0.1:8080/v1/quests
```

Quests use the same server-issued intent flow as the shop: `POST /v1/intents` with
`{"kind":"quest_claim","params":{"questId":"daily-win-1"}}`, then commit the returned `request_id`.
Progress is produced only by successful server transactions: `open_chest` (server-priced chest),
`level_up` (server-priced hero level) and `battle_stage` (server-computed outcome from hero level and
inventory). Clients cannot supply progress, reward, period key, target or battle outcome. Daily keys use
the UTC date; weekly keys use the Monday-start UTC date; main and achievements are permanent. The
SQLite `quest_clock` high-water dates only move forward, and `GET /v1/quests` persists the watermark
inside an immediate transaction even before any progress action, so a forward GET followed by a
clock-back GET cannot flip periods; a backwards server clock never resets a claimed period or pays
again. `quest_state` rows also reject raw DELETE via `quest_state_delete_forbidden`. The exported state
package includes a `quest_state` snapshot for audit
and restart verification. These gameplay hooks are reference rules; replace them with the real game's
server-validated simulation and call the same progress recorder inside its transaction.

Economy corrections use an explicit approved request and never manual SQL:

```powershell
node scripts/economy-correction.mjs --db var/evidence.sqlite --request corrections/grant.json --ticket OPS-1001 --approver game-operations-lead --dry-run
node scripts/economy-correction.mjs --db var/evidence.sqlite --request corrections/grant.json --ticket OPS-1001 --approver game-operations-lead --apply
```

The request JSON fields are `request_id` (`corr-...`), `account_id`, `currency`, non-zero integer
`delta_minor`, `reason` and optional `reverses_request_id`. Dry-run opens the database read-only and
writes nothing. Apply requires `--ticket` and `--approver game-operations-lead`, but **`--approver` is
only an operator-asserted CLI label, not authenticated approval**; anyone able to invoke the script with
database access can assert it. Production must enforce a verified OS/service identity or verify a signed
approval ticket before `--apply` (not implemented in this template). Apply commits the wallet change,
audit row, currency mutation and correction record in one transaction. Repeating the same request returns
the original receipt with `writes: 0`; changing its payload under the same id is refused. A reversal is a
new request id with the exact negated `delta_minor` and `reverses_request_id` set to the original; it
appends a new ledger/audit row and never edits the original.

## 3. Prepare the owner-chosen host (when authorised)

Prerequisites the owner must decide before any spend or DNS change: provider/VPS, region, domain name,
admin contact and update window. Do not buy hosting or choose a domain automatically.

1. Provision a small current Linux VPS with Docker Engine and Compose v2. Keep the host OS patched.
2. Point the chosen domain's `A`/`AAAA` records at the host. For IPv6 also open `443/udp` for HTTP/3.
3. Host firewall/security group: allow public TCP 80 and 443 (and UDP 443 if used); allow SSH only from
   the administrator's address or VPN, never `0.0.0.0/0` if avoidable. Do not publish 8080, 5432, 6379,
   7349, 7350 or 7351.
4. Copy this `online-server` folder to the host (excluding local `var/` data and any test backups).
5. From `deploy/`, copy `.env.example` to `.env`, set `GAME_DOMAIN` to the real DNS name, set a unique
   `BUILD_ID`, then run:

```sh
cd deploy
docker compose --env-file .env -f compose.reference.yaml build game-api
docker compose --env-file .env -f compose.reference.yaml up -d
docker compose --env-file .env -f compose.reference.yaml ps
curl -fsS "https://${GAME_DOMAIN}/healthz"
```

Caddy obtains and renews TLS automatically on ports 80/443. The API port is only on the internal Compose
network. `TRUST_PROXY=1` tells the API to read the single client IP supplied by Caddy for login rate
limits; do not publish the API directly or untrusted clients could spoof that header.

## 4. Backups and restore verification

The named volume `game-data` contains the only durable copy of accounts, saves, ledgers and audit rows.

```sh
docker compose --env-file .env -f compose.reference.yaml exec game-api \
  node scripts/snapshot-db.mjs --db /data/reference.sqlite --out /data/snapshots/reference-$(date -u +%Y%m%dT%H%M%SZ).sqlite
docker compose --env-file .env -f compose.reference.yaml cp game-api:/data/snapshots/<file>.sqlite ./<file>.sqlite
```

Copy the backup off-host to encrypted storage with access limited to the operator. Keep at least one
verified previous copy. `snapshot-db.mjs` prints bytes, sha256 and `integrity=ok`; record that receipt.
Restore drill (on a disposable copy, not over live data):

```sh
node scripts/snapshot-db.mjs --db /path/to/restored-copy.sqlite --out /path/to/restored-copy-check.sqlite
# expect integrity=ok and matching account/ledger counts via the state export
node scripts/export-state.mjs --db /path/to/restored-copy.sqlite --out /tmp/restored-state.json
```

Never delete the only verified backup. Backups contain account data and token/password hashes; encrypt
them and never paste them into tickets or chat.

## 5. Update and rollback

1. Before updating, take and copy a backup as in section 4.
2. Set a new immutable `BUILD_ID` in `deploy/.env`; build `game-api:${BUILD_ID}`.
3. Announce the short maintenance window, run `docker compose ... up -d game-api` (30 s stop grace, then
   recreate). This single-node design has a short restart gap; it is not zero-downtime.
4. Verify `/healthz`, leaderboard, a test login and `check-state-model` export.
5. Keep the previous `game-api:<tag>` image. Roll back only to a build compatible with the current
   schema and `save_version` range:

```sh
BUILD_ID=<previous-tag> docker compose --env-file .env -f compose.reference.yaml up -d --no-build game-api
```

If a migration is not backward-compatible, stop and restore the pre-deploy backup instead of forcing an
old binary onto new data. Do not raise `SAVE_MIN_SUPPORTED_VERSION` while old saves still exist.

## 6. Secrets and hardening

- No passwords or API keys are committed. Account passwords use scrypt with per-user random salts;
  access and refresh tokens are random opaque values stored only as SHA-256 hashes.
- Keep `deploy/.env` out of version control and restrict it to the operator account. Protect the Docker
  volume and backups. Rotate any leaked hosting or database credentials immediately.
- Keep the API container non-root with `cap_drop: ALL`, read-only root filesystem, `no-new-privileges`,
  and only the named data volume writable. Caddy keeps only `NET_BIND_SERVICE`.
- Review Caddy JSON access logs without logging request bodies, Authorization headers or tokens.
- Before exposing the server, read the residual gaps in the template README: no email delivery for
  recovery, no real-money payment provider, no production-host correction drill, no multi-shard
  handoff, no verified correction-approver identity/signed-ticket enforcement, and no real Nakama runtime
  proof.

## 7. Nakama + PostgreSQL runtime

`deploy/nakama/modules/main.js` is a real runtime module exercised on local Nakama 3.42 + PostgreSQL 18.7:
auth, versioned save, 12 quests, intents/rewards, shop/craft/offline/mail/stipend, leaderboard/chat,
rate limits, admin corrections, fraud scan/review, clock rollover and restart persistence. The compose
stack itself remains unexecuted because Docker is absent. It is not yet full parity: snapshot export is
Nakama-native rather than state-package gate input, recovery/linking/client-IP limits/signed correction
approval and multi-node soak remain gaps. See `docs/NAKAMA.md` and `deploy/nakama/README.md`.

## 8. Incident and stop conditions

Follow `backend/live-ops.md` for player-facing status updates, compensation, hotfix limits and stop
conditions. Stop the launch if TLS fails, the backup restore drill fails, the approved correction drill
has not been rehearsed on the chosen host while paid/competitive value is live, or any deploy would
require manual SQL ledger edits.
