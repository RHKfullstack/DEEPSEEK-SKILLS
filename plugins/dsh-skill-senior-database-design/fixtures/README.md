# Fixtures for `scripts/check-schema.ps1`

Two artifacts per case — a scoped DDL snapshot and a decision record — across five cases. They are
**synthetic**: no real system was reviewed to produce them; they exist to prove the gate passes the good shape
and refuses the bad ones.

Run one case from the plugin directory:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-schema.ps1 `
  -Record fixtures/pass-orders.record.md `
  -Ddl    fixtures/pass-orders.schema.sql
```

`pwsh -File scripts/check-schema.ps1 ...` runs the same script on PowerShell 7.

| Case | Files | Expected |
|---|---|---|
| pass (MySQL) | `pass-orders.schema.sql` + `pass-orders.record.md` | exit 0, 22 checks pass |
| pass (PostgreSQL) | `pass-postgres.schema.sql` + `pass-postgres.record.md` | exit 0; proves `BIGSERIAL`, `TIMESTAMPTZ`, a table-level FK and a partial unique index parse |
| defaults | `fail-defaults.schema.sql` + `fail-defaults.record.md` | exit 1; 10 checks fail: C06, C09, C10, C11, C16, C17, C18, C20, C21, C22; 14 findings |
| index shape | `fail-index-shape.schema.sql` + `fail-index-shape.record.md` | exit 1; 5 checks fail: C11, C14, C17, C18, C19; 7 findings |
| soft delete | `fail-soft-delete.schema.sql` + `fail-soft-delete.record.md` | exit 1; C14 only; 1 finding — the remediation the previous SKILL.md recommended is refused |

The `defaults` and `index shape` records are deliberately plausible: every section is present, the tables,
columns and most indexes match the DDL, and the prose reads confident. That is the point — the gate fails them
on the decisions, not on the formatting.

`fail-soft-delete` reproduces the old advice exactly: `UNIQUE (tenant_id, email, deleted_at)` with `deleted_at
NULL` for live rows. A unique index treats `NULL` as distinct, so live duplicates pass. The gate names the
problem and gives the two correct forms.
