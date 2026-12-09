# Schema decision record — checkout v1 (fixture: fail / defaults)

ENGINE: mysql
SCOPE: orders table for the new checkout feature
REVIEWED: 2026-12-10
OWNER: fixture-author
VERDICT: ACCEPT

## 1. Table inventory

| table | purpose | pk | pk_type | pk_deviation | rows_now | rows_36mo | rows_basis | break_at | response |
|---|---|---|---|---|---|---|---|---|---|
| orders | orders for the checkout | id | bigint-identity | - | 1000 | 3000000000 | observed | 2000000000 | none |

## 2. Column types

| table | column | type | null | bound | bound_src | why |
|---|---|---|---|---|---|---|
| orders | id | INT | NOT NULL | - | - | primary key auto increment |
| orders | customer_id | BIGINT | NOT NULL | - | - | the customer who ordered |
| orders | status | TINYINT(1) | NOT NULL | - | - | order status flag |
| orders | price | FLOAT | NOT NULL | - | - | order total in dollars |
| orders | note | VARCHAR(255) | NOT NULL | 255 | - | free text note |
| orders | created_at | TIMESTAMP | NOT NULL | - | - | when the order was created |

## 3. Uniqueness

| table | columns | kind | why |
|---|---|---|---|

## 4. Queries

| id | table | sql | freq | returns | plan |
|---|---|---|---|---|---|
| Q1 | orders | `SELECT id, price FROM orders WHERE status = 1` | 600/min | 500 | ref rows=2000 |

## 5. Indexes

| index | table | columns | query | card | plan |
|---|---|---|---|---|---|
| ix_status | orders | status | Q1 | 2 | ref rows=2000 |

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
