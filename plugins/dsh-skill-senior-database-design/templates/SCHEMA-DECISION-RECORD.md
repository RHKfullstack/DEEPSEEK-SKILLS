# Schema decision record — <change>

A filled copy of `templates/SCHEMA-DECISION-RECORD.md`. It ships beside the scoped DDL snapshot and is read by
`scripts/check-schema.ps1`. The gate resolves every row against the DDL: a claim the DDL does not support is a
failure, not a note.

Rules for filling it:

- One row per table, one row per column, one row per index, one row per `*_id` column. No prose substitutes.
- Cells are plain text. Do not use the pipe character inside a cell; write `\|` if you must.
- Enumerations are literal: `NOT NULL` / `NULL`, `unique` / `not-unique-by-design`, `observed` /
  `owner-estimate` / `model:<assumption>`, `none` / `index:<name>` / `partition:<columns>` /
  `archive:<rule>` / `shard:<key>` / `summarise:<rule>`.
- A cell that cannot be answered truthfully is a stop condition (S1–S9 in `SKILL.md`), not `TODO`.
- Delete every `_example_` row before running the gate. The gate refuses placeholder and example values.
- `VERDICT` is filled after the gate runs: `ACCEPT` only when the gate exits 0; otherwise `REVISE` (schema
  changes and the gate is re-run) or `REJECT` (the design is not fixable inside this change).

ENGINE: mysql
SCOPE: <one sentence: the change being decided and the tables it touches>
REVIEWED: <YYYY-MM-DD>
OWNER: <name>
VERDICT: REVISE

## 1. Table inventory

`pk` must match the DDL primary key columns in order. `pk_type` is `bigint-identity`, `bigint-manual`,
`composite`, `natural`, `uuid-v4`, `uuid-v7` or `ulid`; anything outside the first three needs `pk_deviation`
(after the because). `rows_basis` says where the numbers come from: `observed` (a real count),
`owner-estimate` (the product owner said so), or `model:<the assumption>`. `break_at` is the row count at
which the table stops working as designed; `response` is what changes then.

| table | purpose | pk | pk_type | pk_deviation | rows_now | rows_36mo | rows_basis | break_at | response |
|---|---|---|---|---|---|---|---|---|---|
| _example_orders | <what the table is for> | id | bigint-identity | - | 1000 | 500000 | observed | never | none |

## 2. Column types

Every column of every table in the scoped DDL, exactly as the DDL declares it (`type` must match character for
character after case and spacing are normalised). `bound` is the declared length for `VARCHAR`/`CHAR` and `-`
otherwise; `bound_src` is `spec:<path>`, `validation:<rule>`, `observed:<n>` or `-`. `why` is the decision, not
a restatement of the type. Every date/time column's `why` states the storage zone (`UTC`).

| table | column | type | null | bound | bound_src | why |
|---|---|---|---|---|---|---|
| _example_orders | id | BIGINT UNSIGNED | NOT NULL | - | - | <why this key type> |
| _example_orders | note | VARCHAR(120) | NOT NULL | 120 | validation:note.max=120 | <why 120 and not the default 255> |

## 3. Uniqueness

Every unique index in the DDL appears here, and every business uniqueness rule the DDL does not enforce is
`not-unique-by-design` with the dedupe or re-creation policy in `why`. `columns` is a comma-separated list
(order-insensitive for uniqueness).

| table | columns | kind | why |
|---|---|---|---|
| _example_orders | external_ref | unique | <what duplicate would mean and why the DB must stop it> |

## 4. Queries

The queries this schema exists to serve, taken from the code or the report — not invented for the record. `id`
is `Q1`, `Q2`, …; `freq` is a rate (`120/min`, `3/s`, `1/day`), not an adjective; `returns` is the typical row
count; `plan` is the access type and `rows=` from an `EXPLAIN` that was actually run, or `pk:<table>` for a
primary-key lookup. `ALL` and low-cardinality indexes must be accepted explicitly (see §5).

| id | table | sql | freq | returns | plan |
|---|---|---|---|---|---|
| Q1 | _example_orders | `SELECT id FROM _example_orders WHERE external_ref = ?` | 2/min | 1 | const rows=1 |

## 5. Indexes

Every non-primary index in the DDL appears here with the query it exists for. `columns` is the DDL order.
`card` is the estimated number of distinct keys (a number). `plan` is `EXPLAIN`'s `type` and `rows=` from the
named query. An escape is written inside the plan: `index rows=900 (accepted: covering scan of the lookup
table)`; `card` of 2 or less, or an `ALL` scan, without an accepted note fails the gate.

| index | table | columns | query | card | plan |
|---|---|---|---|---|---|
| ux_example_orders_ref | _example_orders | external_ref | Q1 | 500000 | const rows=1 |

## 6. Relationships

Every `*_id` column except the primary key appears here. `references` is `table(column)`, `external:<system>`
or `none`; `on_delete` is `RESTRICT`, `CASCADE`, `SET NULL` or `NO ACTION`. A nullable foreign key needs
`null_why` (what a NULL means and which row shape produces it). A `none`/`external:` needs `why_db`
(the mechanism that keeps integrity instead — "the ORM", "performance" and "legacy" are not mechanisms).

| table | column | references | on_delete | null | null_why | why_db |
|---|---|---|---|---|---|---|
| _example_orders | customer_id | customers(id) | RESTRICT | NOT NULL | - | - |

## 7. Denormalised values

Every column that stores a copy — `*_count`, `*_total`, `*_sum`, `*_balance`, `*_avg`, `*_cache` — appears
here. `source` is the table.column that is the source of truth; `maintained_by` names the writer:
`transaction:<path>#<method>`, `trigger:<name>`, `job:<name>` or `path:<path>`. A denormalised value with no
writer is a stale value waiting to happen.

| table | column | source | maintained_by |
|---|---|---|---|
| _example_orders | line_count | order_lines.order_id | transaction:app/Services/OrderService.php#place |

## 8. Invariants

Business rules the database enforces, each with the DDL fragment that enforces it (the gate checks that the
fragment exists). If a rule cannot be enforced in the database, say which level enforces it and why the database
cannot — that is a `REVISE` finding, not a silent omission.

| table | invariant | ddl_fragment | why_db |
|---|---|---|---|
| _example_orders | total never negative | `CHECK (total_amount >= 0)` | <why the last write barrier is the table> |

## 9. Findings

Required when `VERDICT` is `REVISE` or `REJECT`: one row per failing check id, in the gate's own order. `action`
is the change or the accepted risk, `owner` is a person.

| check | action | owner |
|---|---|---|
| C14 | <what changes, or why the risk is accepted> | <name> |
