# Schema decision record — tenant members (fixture: fail / soft delete)

ENGINE: mysql
SCOPE: members table for the tenant portal soft-delete change
REVIEWED: 2026-12-10
OWNER: fixture-author
VERDICT: REVISE

## 1. Table inventory

| table | purpose | pk | pk_type | pk_deviation | rows_now | rows_36mo | rows_basis | break_at | response |
|---|---|---|---|---|---|---|---|---|---|
| members | one row per tenant member | id | bigint-identity | - | 50000 | 120000 | observed | 1000000 | none |

## 2. Column types

| table | column | type | null | bound | bound_src | why |
|---|---|---|---|---|---|---|
| members | id | BIGINT UNSIGNED | NOT NULL | - | - | surrogate key |
| members | tenant_id | BIGINT UNSIGNED | NOT NULL | - | - | tenant scope; foreign key to tenants.id |
| members | email | VARCHAR(254) | NOT NULL | 254 | spec:docs/schema/EMAIL-LIMIT.md#254 | the member address; case folding comes from the collation |
| members | deleted_at | DATETIME | NULL | - | - | UTC, NULL means live; soft delete only |
| members | created_at | DATETIME | NOT NULL | - | - | UTC instant of creation |

## 3. Uniqueness

| table | columns | kind | why |
|---|---|---|---|
| members | tenant_id, email, deleted_at | unique | including the deleted timestamp lets a deleted member be re-created while live rows stay unique |

## 4. Queries

| id | table | sql | freq | returns | plan |
|---|---|---|---|---|---|
| Q1 | members | `SELECT id FROM members WHERE tenant_id = ? AND email = ? AND deleted_at IS NULL` | 120/min | 1 | ref rows=1 |

## 5. Indexes

| index | table | columns | query | card | plan |
|---|---|---|---|---|---|
| ux_members_live_email | members | tenant_id, email, deleted_at | Q1 | 120000 | ref rows=1 |

## 6. Relationships

| table | column | references | on_delete | null | null_why | why_db |
|---|---|---|---|---|---|---|
| members | tenant_id | tenants(id) | RESTRICT | NOT NULL | - | - |

## 7. Denormalised values

| table | column | source | maintained_by |
|---|---|---|---|

## 8. Invariants

| table | invariant | ddl_fragment | why_db |
|---|---|---|---|

## 9. Findings

| check | action | owner |
|---|---|---|---|
| C14 | replace the nullable deleted_at in the unique key with a discriminator or a partial unique index | fixture-author |
