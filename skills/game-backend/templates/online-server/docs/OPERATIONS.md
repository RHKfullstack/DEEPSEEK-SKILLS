# Operations guide — local private server and paid-launch controls

This guide covers the operations layer added under `ops/` for the Node 24 + SQLite reference backend. It records what was actually exercised locally on 2026-12-15, what is implemented but awaits owner credentials or a host, and what is not implemented. No file outside `ops/`, this document, `tests/ops/`, `out/part-d/`, and `tmp/ops/` was changed by this work.

## 1. Status matrix (honest, current as of 2026-12-15)

| Area | Status | Local evidence | Remaining boundary / prerequisite |
|---|---|---|---|
| Local private-server launch (`ops/managed-deployment.mjs`, `ops/launch-local.mjs`) | **PASSED locally** | `out/part-d/evidence/local-deployment.json`: real `server/start.mjs` child on `127.0.0.1`; `/healthz` 200, register 201, login 200, `/v1/quests` 200, server-decided `battle_stage` commit 200, `main-first-win` progress 1/1 claimable; listeners closed after stop. | Loopback only. Production process supervision (systemd/Windows service/Task Scheduler) is not configured. |
| Optional HTTPS reverse proxy (`ops/https-proxy.mjs`) | **PASSED locally with self-signed cert** | Same evidence: Node TLS client pinned the generated local cert as CA; all smoke calls succeeded over `https://127.0.0.1:<ephemeral>`; tests prove client `X-Forwarded-For`/`X-Forwarded-Proto` are overwritten from the socket and proxy headers stripped. | Local cert only, not public PKI. Production needs real domain, publicly trusted certificate and a chosen reverse proxy/host. Windows `curl.exe -k` hung during Schannel handshake to the IP-literal self-signed cert in this environment, so curl was not used as pass evidence. |
| Signed correction approval (`ops/approval-ticket.mjs`, `ops/approval-tool.mjs`, `ops/approved-correction.mjs`) | **PASSED locally for Ed25519 and HMAC-SHA256; wrapper boundary only** | `out/part-d/evidence/signed-approval.json`: ticket bound to normalized request hash; dry-run wrote 0 rows; apply credited 100 gold (25 → 125) with 1 mutation/1 audit/1 correction; duplicate replay wrote 0; tampered request `approval_request_mismatch`; tampered ticket `approval_signature_invalid`; unconfigured verifier `approval_verifier_unconfigured`. | `scripts/economy-correction.mjs` is unchanged and still callable directly with its asserted `--approver` label. It still writes `approval_assertion=operator_asserted_label_not_authenticated` into its DB audit metadata; the wrapper records separate verified approval metadata only in its output/evidence. Production must enforce wrapper-only execution via OS/service permissions or integrate verification into the trusted code path, protect the private signing key off-host, and run the drill on the real host. |
| Payment webhook verifier boundary (`ops/payment-webhook.mjs`) | **IMPLEMENTED; live provider UNAVAILABLE; synthetic local tests only** | `out/part-d/evidence/payment-webhook.json`: actual env lacks `OPS_PAYMENT_PROVIDER`, verifier fails closed with `payment_provider_unconfigured`; synthetic local HMAC proof accepts a signed test checkout, derives amount/currency/account from the verified event only, rejects tampered body `webhook_signature_invalid`, and applies no wallet credit. `tests/ops/payment-webhook.test.mjs` covers Stripe `Stripe-Signature` (`t` + `v1`), timestamp tolerance, rotated signatures, livemode/currency/paid-state checks. | No real Stripe/provider account, live webhook endpoint, real signing secret or real payment was used. No wallet-posting code exists; crediting verified receipts needs an idempotent service/ledger endpoint and stored provider event IDs. This boundary is not wired to any HTTP route. |
| Recovery email adapter (`ops/recovery-email.mjs`) | **IMPLEMENTED; live delivery UNAVAILABLE; local TLS SMTP protocol tested** | `out/part-d/evidence/recovery-email.json`: actual env returns `available:false`, reason `smtp_unconfigured`, and `sendRecovery` rejects `recovery_email_unavailable`. `tests/ops/recovery-email.test.mjs` runs real implicit-TLS SMTP against a loopback mock server: AUTH LOGIN, MAIL FROM, RCPT TO, DATA, reset link and wrong-password `smtp_auth_failed` all exercised; no plaintext password in message body. | Only implicit-TLS SMTPS is supported (port typically 465); STARTTLS is not implemented. Needs owner SMTP account/host/port/user/password/from/link base secrets. `POST /v1/recovery/request` still returns the existing support-handoff stub; the adapter is not wired into the HTTP route. No live email was sent. |
| Fraud review CLI (`ops/fraud-review.mjs`) | **PASSED locally** | `out/part-d/evidence/fraud-review.json`: record against existing `fraud_reviews` table wrote 1 row; identical replay `already_recorded` wrote 0; list filtered by player returned 1 review; conflicting reuse refused `review_id_conflict`; existing `scripts/export-state.mjs` exported `fraud.reviews` count 1 with `auto_ban:false`. | Records immutable human decisions only (`no_action`, `rollback_grant`, `compensation`, `account_suspend`, `refer_to_legal`). No automatic ban/rollback/compensation is performed; use the signed correction wrapper for any monetary follow-up. |
| Restore drill (`ops/restore-drill.mjs`) | **PASSED locally (offline SQLite copy)** | `out/part-d/evidence/restore-drill.json`: `snapshot-db.mjs` produced 258048 bytes, sha256 `2195acf2…62aa`, integrity ok; restored copy sha256 matched; restored `integrity_check=ok`, `foreign_key_check=0`; 20 tables / 25 rows with equal counts and full-row digests against snapshot and source; a second real server started on the restored copy accepted existing-account login and served quest progress 1/1. Backup was not deleted. | Local offline drill only. Production needs off-host encrypted backup storage, a drill on the chosen host, and a documented recovery-time objective. Backups contain account data and password/token hashes; keep them restricted. |
| Multi-shard / shard handoff | **NOT IMPLEMENTED — unresolved** | Existing export marks `shards` single primary and `handoff.applicable:false`. | Needs a shard key (account), single-writer ownership per shard, routing/load balancer, session revocation and handoff token, drained write freeze, export/import with watermark/version, cross-shard leaderboard reconciliation, rollback plan and tested failure modes. Do not claim horizontal scale. |
| Realtime netcode | **IMPLEMENTED as opt-in gateway; PASSED real drill** | `realtime/` authoritative 60 Hz simulation / 20 Hz snapshots / prediction+interpolation+rewind; genuine 30 s loopback relay at 75 ms each way and 2% frame drops PASS, max desync 0.153 units; `check-netcode.mjs` PASS 470 checks. |
| Realtime production boundary | **NOT YET WIRED into public TLS/account/ledger** | Gateway resume token is separate from HTTPS bearer sessions; no built-in TLS; impairment is application frames over TCP, not kernel netem/UDP/WAN; rewards mutate session score/gold only and durable wallet posting must be bridged to ledger. |
| Public deployment | **NOT PERFORMED — blocked on owner host/domain/tunnel decision** | Host probe below. No external account, purchase, DNS or existing tunnel config was changed. | See section 7. A temporary `trycloudflare` quick URL is ephemeral/public and not a durable deployment; it was not started. The running owner cloudflared tunnel was left untouched. |

## 2. Host capability probe (read-only, 2026-12-15)

Observed without printing credentials:

- Node `v24.15.0`, Python 3.14, Windows `curl.exe` present.
- Docker: missing. Caddy: missing. Tailscale: missing.
- `openssl` is not on `PATH`; Git-bundled OpenSSL 3.5.5 exists at `C:\Program Files\Git\usr\bin\openssl.exe`, and WSL Ubuntu has `/usr/bin/openssl`. A local test cert was generated with the Git-bundled binary under `tmp/ops/tls/`.
- `cloudflared` 2026.5.0 is installed at `C:\Program Files (x86)\cloudflared\cloudflared.exe`.
- An owner `cloudflared` process is already running from `C:\Users\admin\.cloudflared\ak-paste.yml`. Safe structural summary only: config has `tunnel`, `credentials-file`, 3 hostname ingress rules and 1 catch-all service; credential file exists; `cert.pem` and 2 credential JSON files exist; no hostname mentions game/ops; no `trycloudflare` in config. The config/credentials/process were not modified, restarted or reused.
- Environment names checked (values not read/printed): `DOMAIN`, `PUBLIC_DOMAIN`, `SERVER_DOMAIN`, `TLS_DOMAIN`, `HOST`, `PAYMENT_PROVIDER`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `CORRECTION_HMAC_KEY`, `CORRECTION_APPROVAL_KEY`, `APPROVAL_KEY`, `RECOVERY_SMTP_HOST`, `EMAIL_SMTP_HOST`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_TUNNEL_TOKEN`, `TUNNEL_TOKEN`, `OPS_SMTP_HOST`, `OPS_SMTP_PORT`, `OPS_PAYMENT_PROVIDER`, `OPS_APPROVAL_PUBLIC_KEY_FILE` — all unset.

## 3. Local launch and HTTPS

From the template root (`stage/dsh-skill-game-backend/templates/online-server`):

```powershell
# 1) Test suite (15 tests; writes only under RUN/tmp/ops/tests and RUN/tmp/ops/tls)
node --test --test-concurrency=1 tests/ops/*.test.mjs

# 2) Optional local self-signed cert for localhost only (Git-bundled OpenSSL)
$openssl = 'C:\Program Files\Git\usr\bin\openssl.exe'
$tlsDir = 'C:\Users\admin\Downloads\skills-plugins\.work\2026-12-15-game-tools-mcp\tmp\ops\tls'
& $openssl req -x509 -newkey rsa:2048 -nodes `
  -keyout "$tlsDir\localhost-key.pem" -out "$tlsDir\localhost-cert.pem" -days 2 `
  -subj '/CN=localhost' -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1' `
  -addext 'basicConstraints=critical,CA:TRUE' `
  -addext 'keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign' `
  -addext 'extendedKeyUsage=serverAuth'

# 3) Launch managed loopback API (HTTP without TLS flags, HTTPS when both cert/key supplied)
node ops/launch-local.mjs --db ..\..\..\tmp\ops\manual-local.sqlite --port 0 `
  --tls-cert "$tlsDir\localhost-cert.pem" --tls-key "$tlsDir\localhost-key.pem"
# Prints one JSON listening line with the chosen loopback URL. Stop with Ctrl+C.

# 4) Full offline evidence drill (HTTPS smoke, snapshot, restore drill, recovered login,
#    signed correction apply/refusals, fraud review record/list/export, fail-closed boundaries)
node ops/run-ops-evidence.mjs `
  --out-dir ..\..\..\out\part-d\evidence `
  --tls-cert "$tlsDir\localhost-cert.pem" --tls-key "$tlsDir\localhost-key.pem"
```

`launch-local.mjs` and `https-proxy.mjs` bind only `127.0.0.1`. The HTTPS proxy strips hop-by-hop headers and any client-supplied forwarding headers, then sets `X-Forwarded-For` from the socket peer and `X-Forwarded-Proto: https`; the backend runs with `TRUST_PROXY=1` only in proxy mode. The launcher prints no secrets and the smoke script keeps account passwords/tokens in memory only.

Verification note: local TLS was validated by the Node `https` client with the generated cert passed as its CA (`requestJson(..., { caPath })`). No `rejectUnauthorized:false` is used anywhere in `ops/`.

## 4. Signed approval workflow for economy corrections

Algorithms: `ed25519` (preferred; verifier needs only public key) and `hmac-sha256` (shared secret, ≥32 bytes). Ticket JSON is `{ "payload": {...}, "signature": "<base64url>" }`; signature covers canonical JSON of the payload. The payload binds `version`, `alg`, `kid`, `ticket_id`, `approver`, `request_id`, normalized request `request_sha256`, `issued_at`, `expires_at`. Rules: `approver` must be exactly `game-operations-lead`; lifetime ≤24 hours; 5-minute not-before skew; expired tickets, wrong key id, wrong algorithm and any payload/ticket-id mismatch are refused before the correction runner is called.

```powershell
# Operator/offline signer: generate an Ed25519 pair once (refuses overwrite; keep private key off the game host)
node ops/approval-tool.mjs generate-ed25519 --private-key <protected-dir>\ed25519-private.pem --public-key <protected-dir>\ed25519-public.pem

# Issue one request-bound ticket (default TTL 30 min; --issued-at optional ISO timestamp)
node ops/approval-tool.mjs issue --alg ed25519 --kid ops-key-1 --request <path>\request.json `
  --ticket-id OPS-1001 --private-key <protected-dir>\ed25519-private.pem --out <path>\approval-ticket.json

# Verifier/wrapper host: only the public key is needed; no --approver flag is accepted
$env:OPS_APPROVAL_ALG = 'ed25519'
$env:OPS_APPROVAL_KEY_ID = 'ops-key-1'
$env:OPS_APPROVAL_PUBLIC_KEY_FILE = '<path>\approval-public.pem'
node ops/approved-correction.mjs --db <sqlite> --request <path>\request.json --ticket <path>\approval-ticket.json --dry-run
node ops/approved-correction.mjs --db <sqlite> --request <path>\request.json --ticket <path>\approval-ticket.json --apply
```

HMAC alternative: set `OPS_APPROVAL_ALG=hmac-sha256`, `OPS_APPROVAL_KEY_ID`, and `OPS_APPROVAL_HMAC_KEY_FILE` (or `OPS_APPROVAL_HMAC_KEY`); issue with `--alg hmac-sha256 --hmac-key-file <file>` instead of `--private-key`. Ed25519 also accepts `OPS_APPROVAL_PUBLIC_KEY_PEM` instead of the file. Missing verifier config returns `approval_verifier_unconfigured`.

**Important integration limit:** the existing `scripts/economy-correction.mjs` was not modified (outside this task's write scope). Direct invocation of that script still accepts its asserted `--approver game-operations-lead`. The wrapper is the verified gate; production must make the wrapper the only OS-permitted correction path or move signature verification into the trusted script itself, and consider persisting verified ticket metadata (currently verification is printed in wrapper JSON, while DB rows retain the original asserted-label marker). Test signer key material stays under `RUN/tmp/ops/<run>/approval-keys/` and is never copied to evidence.

## 5. Payment receipt boundary (no live payments)

`createPaymentWebhookVerifier(env)` supports provider `stripe` only and fails closed when incomplete or unknown. Configuration names: `OPS_PAYMENT_PROVIDER=stripe`, `STRIPE_WEBHOOK_SECRET` (≥16 chars, real `whsec_…` from provider), `OPS_PAYMENT_CURRENCY` (3-letter lowercase), `OPS_PAYMENT_LIVEMODE` (`true`/`false`, must match event), optional `OPS_PAYMENT_TOLERANCE_SECONDS` (30–900, default 300).

It verifies the raw request body against the `Stripe-Signature` header (`t` plus one or more `v1` HMAC-SHA256 signatures), enforces timestamp tolerance, then derives the receipt solely from the verified event: `checkout.session.completed` requires `payment_status=paid` and `amount_total`; `payment_intent.succeeded` requires `status=succeeded` and `amount_received`; both require matching currency/livemode, a valid object id and `metadata.account_id`. Any client-supplied amount, unverified webhook, unknown event or missing account binding is rejected. It returns a normalized receipt with `wallet_credit_applied:false`; there is no posting to wallets or HTTP route.

Before charging money: choose and register the payment provider account, store its webhook secret as an environment secret, expose an HTTPS webhook endpoint on the real host, implement an idempotent receipt-posting service keyed by provider event id and ledger operation, reconcile with provider payouts, and execute provider test-mode then live-mode smoke. No real Stripe account, webhook or payment was used or verified here.

## 6. Recovery email, fraud review, restore drill

### Recovery email

Configuration names: `OPS_SMTP_HOST`, `OPS_SMTP_PORT`, `OPS_SMTP_SECURE=true` (implicit TLS only; `false` is rejected), `OPS_SMTP_USER`, `OPS_SMTP_PASSWORD`, `OPS_SMTP_FROM`, `OPS_RECOVERY_LINK_BASE` (HTTPS URL, no query/hash); optional `OPS_SMTP_CA_FILE`, `OPS_SMTP_EHLO_NAME`. `describeRecoveryEmail(env)` exposes only availability/reason/missing/invalid names; never password. `sendRecovery({to, token, expiresMinutes})` validates recipient/token (16–512 URL-safe chars)/expiry (5–240 min), sends via certificate-verified SMTP (AUTH LOGIN preferred, AUTH PLAIN fallback), returns acceptance-for-delivery (not mailbox delivery proof). Unconfigured sends throw `recovery_email_unavailable` with reason `smtp_unconfigured`.

Not wired into `server/accounts.mjs`; the existing route is still a support-handoff stub. Wiring requires server changes to generate/store one-time recovery tokens, deliver asynchronously without leaking account existence, and rate-limit reset attempts. No live delivery has been verified.

### Fraud review CLI

Backed by the existing `fraud_reviews` table; no schema change. Inputs are validated (review id, signal pattern, 1–50 unique player ids, 1–50 evidence refs, ISO reviewed_at, reviewer, decision enum, note). Extra fields are rejected. Records are immutable (no update/delete commands); identical replay is idempotent, changed content under the same id returns `review_id_conflict`.

```powershell
node ops/fraud-review.mjs record --db <sqlite> --input <review.json>
node ops/fraud-review.mjs record --db <sqlite> --signal value_spike --player-ids acc-...,acc-... `
  --evidence-refs ledger:42,audit:a-77 --reviewer ops-lead --decision no_action `
  --note "Reviewed spike against ledger; no action."
node ops/fraud-review.mjs list --db <sqlite> [--signal <name>] [--decision <decision>] [--player-id <id>]
```

Review JSON keys: `review_id` (optional; auto `fr-<uuid>`), `signal`, `player_ids`, `evidence_refs`, `reviewed_at`, `reviewer`, `decision`, `note`. Recording `rollback_grant`/`compensation` does not move money; submit a separately signed correction request through the approval wrapper.

### Restore drill

```powershell
# Snapshot creates a new file and prints bytes/sha256/integrity=ok; save that receipt
node scripts/snapshot-db.mjs --db <live.sqlite> --out <tmp>\snapshot.sqlite
# Restore into a NEW directory only; compares snapshot hash receipt, copy hash, integrity,
# foreign keys, and every table count + full-row digest against snapshot and (optionally) source
node ops/restore-drill.mjs --source <live.sqlite> --snapshot <tmp>\snapshot.sqlite `
  --expected-sha256 <64-hex-from-receipt> --restore-dir <tmp>\restore-drill
```

Use `--skip-source-compare` for online snapshots where the source may advance after backup. The drill refuses an existing restore directory and never deletes a backup. Local evidence used an offline post-smoke snapshot and then started a real server on `restored.sqlite` to prove login and quest progress survived.

## 7. Public deployment prerequisites (not done)

No public endpoint, DNS record, tunnel, firewall rule or cloud account was created or changed. Before a durable public launch:

1. Owner selects host/region/admin (VPS/own machine), a domain name, and who controls DNS. Do not buy or register anything without the owner's explicit decision.
2. Provision the chosen host; install Docker+Caddy or nginx/caddy directly, or allocate a dedicated named Cloudflare tunnel/hostname with isolated credentials. Do not reuse the currently running owner `ak-paste` tunnel/config for game traffic; no game/ops hostname exists in it today.
3. Create DNS `A`/`AAAA` record(s) for the chosen domain pointing at the host/tunnel. Firewall/security group: allow public TCP 80/443 (UDP 443 optional for HTTP/3); allow SSH only to admin/VPN; never expose 8080 or databases. If using a tunnel, the backend still binds only `127.0.0.1`; Cloudflare terminates public TLS.
4. Supply real TLS via Caddy/ACME or tunnel certificate; set `TRUST_PROXY=1` only behind the trusted proxy that overwrites forwarding headers. Set `GAME_DOMAIN`, production `DB_PATH`, immutable `BUILD_ID`, and (if used) the secrets above via the host's environment/secret store.
5. Deploy the reference backend with a durable data volume/backups, run `/healthz`, register/login/quests smoke over the real public HTTPS URL, run the restore and signed-correction drills on that host, and verify the tunnel/proxy exposes only the API routes.
6. Start paid monetization only after live payment webhook verification/posting and recovery delivery are wired and tested; until then keep payments disabled and label recovery as support-handoff.

`cloudflared tunnel --url http://127.0.0.1:<port>` quick tunnels are ephemeral and public (`trycloudflare.com`), not durable private-server hosting; they were not started here.

## 8. Files and evidence index

- Ops modules: `ops/launch-local.mjs`, `ops/managed-deployment.mjs`, `ops/https-proxy.mjs`, `ops/local-smoke.mjs`, `ops/approval-ticket.mjs`, `ops/approval-tool.mjs`, `ops/approved-correction.mjs`, `ops/payment-webhook.mjs`, `ops/recovery-email.mjs`, `ops/fraud-review.mjs`, `ops/restore-drill.mjs`, `ops/run-ops-evidence.mjs`.
- Tests: `tests/ops/ops-test-helpers.mjs`, `tests/ops/approval.test.mjs`, `tests/ops/payment-webhook.test.mjs`, `tests/ops/recovery-email.test.mjs`, `tests/ops/fraud-review.test.mjs`, `tests/ops/restore-drill.test.mjs`, `tests/ops/managed-deployment.test.mjs` — 15 tests, 15 pass, 0 fail.
- Evidence: `out/part-d/evidence/{drill-run,local-deployment,restore-drill,signed-approval,fraud-review,payment-webhook,recovery-email}.json`; logs under `out/part-d/logs/ops-tests-final.log` and `out/part-d/logs/ops-evidence-run.log`.
- Temporary run data (private keys, synthetic DBs, snapshots, restored copies, state exports) stays under `tmp/ops/`; none of it is required for a clean checkout and none should be committed or shared.
