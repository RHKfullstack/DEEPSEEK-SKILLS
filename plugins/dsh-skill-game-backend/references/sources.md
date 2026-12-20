# Sources of the game backend skill

Part of the `game-backend` skill. `<base>` and every other path mean the same as in its SKILL.md.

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
