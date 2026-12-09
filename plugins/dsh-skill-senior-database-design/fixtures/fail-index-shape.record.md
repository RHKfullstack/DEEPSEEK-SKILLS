# Schema decision record — accounts (fixture: fail / index shape)

ENGINE: mysql
SCOPE: customer accounts table and its indexes for the portal
REVIEWED: 2026-12-10
OWNER: fixture-author
VERDICT: REVISE

## 1. Table inventory

| table | purpose | pk | pk_type | pk_deviation | rows_now | rows_36mo | rows_basis | break_at | response |
|---|---|---|---|---|---|---|---|---|---|
| accounts | one row per customer account | id | bigint-identity | - | 1000000 | 4000000 | observed | 20000000 | none |

## 2. Column types

| table | column | type | null | bound | bound_src | why |
|---|---|---|---|---|---|---|
| accounts | id | BIGINT UNSIGNED | NOT NULL | - | - | surrogate key |
| accounts | email | VARCHAR(254) | NULL | 254 | spec:docs/schema/EMAIL-LIMIT.md#254 | the login identity; may be absent for imported rows |
| accounts | status | VARCHAR(16) | NOT NULL | 16 | validation:account-status.max=16 | the account lifecycle state |
| accounts | order_count | INT UNSIGNED | NOT NULL | - | - | number of orders on this account |
| accounts | created_at | DATETIME | NOT NULL | - | - | UTC instant of creation |

## 3. Uniqueness

| table | columns | kind | why |
|---|---|---|---|
| accounts | email | unique | an account is identified by its email address |

## 4. Queries

| id | table | sql | freq | returns | plan |
|---|---|---|---|---|---|
| Q1 | accounts | `SELECT id, email FROM accounts WHERE status = 'active' AND created_at > ?` | 60/min | 50 | range rows=50 |
| Q2 | accounts | `SELECT id FROM accounts WHERE id > ?` | 10/min | 2000 | range rows=2000 |

## 5. Indexes

| index | table | columns | query | card | plan |
|---|---|---|---|---|---|
| ux_accounts_email | accounts | email | Q1 | 1000000 | ref rows=1 |
| ix_accounts_status | accounts | status | Q1 | 2 | ref rows=50 |
| ix_accounts_created | accounts | created_at | Q9 | 1000000 | range rows=50 |
| ix_accounts_status_created | accounts | status, created_at | Q1 | 1000000 | range rows=50 |

## 6. Relationships

| table | column | references | on_delete | null | null_why | why_db |
|---|---|---|---|---|---|---|

## 7. Denormalised values

| table | column | source | maintained_by |
|---|---|---|---|

## 8. Invariants

| table | invariant | ddl_fragment | why_db |
|---|---|---|---|

## 9. Findings

| check | action | owner |
|---|---|---|---|
| C11 | replace the status string with an enum backed by a check constraint | fixture-author |
| C14 | document how null emails are constrained by the unique key | fixture-author |
| C17 | register the query for the created index and delete the dead query reference | fixture-author |
| C18 | drop the single status index and accept the low cardinality explicitly | fixture-author |
| C19 | add the denormalised row naming the source and the writer for order_count | fixture-author |
