# Schema decision record — tenant widgets (fixture: pass, PostgreSQL)

ENGINE: postgres
SCOPE: widgets table for the tenant portal, replacing the labels table
REVIEWED: 2026-12-10
OWNER: fixture-author
VERDICT: ACCEPT

## 1. Table inventory

| table | purpose | pk | pk_type | pk_deviation | rows_now | rows_36mo | rows_basis | break_at | response |
|---|---|---|---|---|---|---|---|---|---|
| widgets | one row per tenant widget | id | bigint-identity | - | 400000 | 1200000 | observed | 5000000 | none |

## 2. Column types

| table | column | type | null | bound | bound_src | why |
|---|---|---|---|---|---|---|
| widgets | id | BIGSERIAL | NOT NULL | - | - | surrogate key; sequence-generated and 64-bit |
| widgets | tenant_id | BIGINT | NOT NULL | - | - | tenant scope; foreign key to tenants.id |
| widgets | label | VARCHAR(80) | NOT NULL | 80 | validation:widget-label.max=80 | the operator label; 80 is the UI limit |
| widgets | deleted_at | TIMESTAMPTZ | NULL | - | - | UTC instant; NULL means live, soft delete only |
| widgets | created_at | TIMESTAMPTZ | NOT NULL | - | - | UTC instant of creation |

## 3. Uniqueness

| table | columns | kind | why |
|---|---|---|---|
| widgets | tenant_id, label | unique | live labels are unique per tenant; the partial index excludes deleted rows so a deleted widget's label can be reused |

## 4. Queries

| id | table | sql | freq | returns | plan |
|---|---|---|---|---|---|
| Q1 | widgets | `SELECT id FROM widgets WHERE tenant_id = ? AND label = ? AND deleted_at IS NULL` | 120/min | 1 | ref rows=1 |
| Q2 | widgets | `SELECT id, label FROM widgets WHERE created_at > ? ORDER BY created_at DESC LIMIT 50` | 6/min | 50 | range rows=50 |

## 5. Indexes

| index | table | columns | query | card | plan |
|---|---|---|---|---|---|
| ux_widgets_live_label | widgets | tenant_id, label | Q1 | 500000 | ref rows=1 |
| ix_widgets_created | widgets | created_at | Q2 | 500000 | range rows=50 |

## 6. Relationships

| table | column | references | on_delete | null | null_why | why_db |
|---|---|---|---|---|---|---|
| widgets | tenant_id | tenants(id) | RESTRICT | NOT NULL | - | - |

## 7. Denormalised values

| table | column | source | maintained_by |
|---|---|---|---|

## 8. Invariants

| table | invariant | ddl_fragment | why_db |
|---|---|---|---|

## 9. Findings

| check | action | owner |
|---|---|---|---|
