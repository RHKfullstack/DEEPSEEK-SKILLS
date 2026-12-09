# audit-map.md - one row per regulator question, answerable from the database

Every row needs a **runnable query**, not a table name. "From the database" is not an answer.

| # | Question | Table(s) | Columns | Query | As-of mechanism | Retention | Owner |
|---|---|---|---|---|---|---|---|
| 1 | Who registered, from where, with what verification | registration | | ```SELECT ...``` | valid_from/valid_to | | |
| 2 | Every deposit and withdrawal, method and status | (owned by casino-wallet-ledger - reference it, do not re-model) | | ```SELECT ...``` | immutable ledger | | |
| 3 | Every bet, outcome, settlement, fairness material | (owned by casino-rng-provably-fair - seed + client seed + nonce) | | ```SELECT ...``` | append-only | | |
| 4 | Every limit, exclusion and the actor who set it | rg_action | | ```SELECT ...``` | valid_from/valid_to | | |
| 5 | Every bonus grant, terms at grant, wagering progress | (owned by casino-wallet-ledger) | | ```SELECT ...``` | terms_version pinned | | |
| 6 | Every admin action: balance, limit, bonus, KYC status | (append-only log owned by senior-app-security) | | ```SELECT ...``` | append-only + hash chain | | |
| 7 | Every complaint and its resolution | complaint | | ```SELECT ...``` | created_at | | |

Rules:

- the **query** column holds a statement that runs; a row without one is not a row;
- **as-of** must be temporal: either `valid_from`/`valid_to` columns or an event log, because the
  regulator asks "what was this player's limit on 2024-03-01";
- **retention** comes from the market row in `markets.json`, not from a guess;
- **immutability**: name the mechanism (append-only table, revoked UPDATE/DELETE, hash chain, WORM);
  "records altered" is a worse finding than "records missing".
