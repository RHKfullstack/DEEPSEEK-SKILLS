# The field that forbids each default

Part of the `game-backend` skill. `<base>` and every other path mean the same as in its SKILL.md.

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
