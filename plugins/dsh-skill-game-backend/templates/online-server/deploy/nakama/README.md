# Nakama + PostgreSQL blueprint (not runtime-verified)

This folder is a deployment starting point, not a finished game backend. Docker is not installed on the
Windows build host where this template was prepared, so `compose.yaml` and `nakama.yml` have not been
started or tested. The verified implementation in this template is the zero-dependency Node 24 reference
server with SQLite; it is not wired into Nakama.

Before this blueprint can serve players:

1. Port the deterministic rules in `core/rules.mjs`, the intent/idempotency flow in `server/economy.mjs`,
   the ledger/audit tables in `db/schema.sql`, the save version chain and the rate-limit rows into Nakama
   runtime modules and RPCs. Do not add client-owned rewards.
2. Put a TLS reverse proxy (Caddy/Traefik/cloud load balancer) in front of Nakama's HTTP and realtime socket
   ports. Publish only 80/443; keep PostgreSQL, console 7351 and gRPC 7349 private.
3. Use strong generated values in `deploy/nakama/.env` for `POSTGRES_PASSWORD`, `NAKAMA_SERVER_KEY` and
   `NAKAMA_HTTP_KEY`; never commit that file. Confirm that the pinned image tags resolve before deploying.
4. Run the same state export and gates against the real Nakama/PostgreSQL deployment, prove backup restore
   and test the cheat scenarios through the public TLS endpoint before calling it production-ready.

The reference server's `docs/RUNBOOK.md` explains the verified single-node topology and what remains
unverified here. Until the steps above are complete, treat this folder as PLANNED, not shippable.
