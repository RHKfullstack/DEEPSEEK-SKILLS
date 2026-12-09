# Schema decision record — checkout v1 (fixture: pass)

ENGINE: mysql
SCOPE: checkout v1 adds orders and order_lines and reads customers and tenants
REVIEWED: 2026-12-10
OWNER: fixture-author
VERDICT: ACCEPT

## 1. Table inventory

| table | purpose | pk | pk_type | pk_deviation | rows_now | rows_36mo | rows_basis | break_at | response |
|---|---|---|---|---|---|---|---|---|---|
| tenants | one row per tenant | id | bigint-identity | - | 900 | 1200 | observed | never | none |
| customers | the buyer inside a tenant | id | bigint-identity | - | 220000 | 900000 | observed | 5000000 | none |
| orders | the checkout header | id | bigint-identity | - | 4800000 | 21000000 | owner-estimate | 10000000 | partition:created_at |
| order_lines | one row per SKU on an order | id | bigint-identity | - | 14000000 | 63000000 | owner-estimate | 24000000 | partition:order_id |

## 2. Column types

| table | column | type | null | bound | bound_src | why |
|---|---|---|---|---|---|---|
| tenants | id | BIGINT UNSIGNED | NOT NULL | - | - | surrogate key; sequential inserts keep the clustered index dense |
| tenants | name | VARCHAR(80) | NOT NULL | 80 | validation:tenant-name.max=80 | operator-facing handle; 80 is the UI field limit |
| tenants | created_at | DATETIME | NOT NULL | - | - | UTC instant written by the application |
| customers | id | BIGINT UNSIGNED | NOT NULL | - | - | surrogate key; a natural key would change on merge |
| customers | tenant_id | BIGINT UNSIGNED | NOT NULL | - | - | tenant scope; foreign key to tenants.id |
| customers | email | VARCHAR(254) | NOT NULL | 254 | spec:docs/schema/EMAIL-LIMIT.md#254 | stored as typed; case folding comes from the collation, not LOWER() in queries |
| customers | display_name | VARCHAR(80) | NOT NULL | 80 | validation:customer-name.max=80 | the name the operator sees; 80 is the UI limit |
| customers | deleted_at | DATETIME | NULL | - | - | UTC, NULL means live; soft delete only |
| customers | deleted_key | BIGINT UNSIGNED | NOT NULL | - | - | 0 while live and the row id once deleted; discriminator so uniqueness applies to live rows |
| customers | created_at | DATETIME | NOT NULL | - | - | UTC instant of creation |
| orders | id | BIGINT UNSIGNED | NOT NULL | - | - | surrogate key |
| orders | tenant_id | BIGINT UNSIGNED | NOT NULL | - | - | tenant scope; foreign key to tenants.id |
| orders | customer_id | BIGINT UNSIGNED | NOT NULL | - | - | the ordering customer; foreign key to customers.id |
| orders | status | ENUM('draft','placed','paid','shipped','cancelled') | NOT NULL | - | - | five-state lifecycle; the enum keeps an unknown state out of the table |
| orders | total_amount | DECIMAL(12,2) | NOT NULL | - | - | fixed-precision money; currency is the adjacent column, no float anywhere |
| orders | currency | CHAR(3) | NOT NULL | 3 | spec:ISO 4217 alpha-3 | ISO code for total_amount, checked against the supported list |
| orders | line_count | INT UNSIGNED | NOT NULL | - | - | stored count of order_lines, maintained in the placing transaction |
| orders | placed_at | DATETIME | NULL | - | - | UTC, NULL until the order leaves draft |
| orders | created_at | DATETIME | NOT NULL | - | - | UTC instant of creation |
| orders | updated_at | DATETIME | NOT NULL | - | - | UTC instant of the last application write |
| order_lines | id | BIGINT UNSIGNED | NOT NULL | - | - | surrogate key |
| order_lines | order_id | BIGINT UNSIGNED | NOT NULL | - | - | owning order; cascade delete because a line has no life of its own |
| order_lines | sku | VARCHAR(40) | NOT NULL | 40 | validation:sku.max=40 | catalogue SKU; 40 is the catalogue system's limit |
| order_lines | quantity | SMALLINT UNSIGNED | NOT NULL | - | - | units ordered; the check keeps it positive |
| order_lines | unit_price_amount | DECIMAL(12,2) | NOT NULL | - | - | fixed-precision money captured at order time; currency inherited from orders.currency in the same transaction |

## 3. Uniqueness

| table | columns | kind | why |
|---|---|---|---|
| tenants | name | unique | the operator handle; two tenants with one name is a support incident the database can prevent |
| customers | tenant_id, email, deleted_key | unique | live rows share deleted_key 0 so tenant plus email is unique among live rows; a deleted row keeps its own id there so history may repeat the email. Sentinel discriminator because MySQL has no partial unique index. |
| order_lines | order_id, sku | unique | one line per SKU per order; a repeated SKU is a double-added line, not a second line |

## 4. Queries

| id | table | sql | freq | returns | plan |
|---|---|---|---|---|---|
| Q1 | orders | `SELECT id, total_amount, currency, created_at FROM orders WHERE tenant_id = ? AND status = ? ORDER BY created_at DESC LIMIT 50` | 240/min | 50 | ref rows=120 |
| Q2 | orders | `SELECT id, total_amount, created_at FROM orders WHERE customer_id = ? ORDER BY created_at DESC LIMIT 20` | 30/min | 20 | ref rows=40 |
| Q3 | orders | `SELECT id, status, total_amount, currency FROM orders WHERE id = ?` | 600/min | 1 | pk:orders |
| Q4 | customers | `SELECT id, display_name FROM customers WHERE tenant_id = ? AND email = ? AND deleted_key = 0` | 120/min | 1 | const rows=1 |
| Q5 | order_lines | `SELECT sku, quantity, unit_price_amount FROM order_lines WHERE order_id = ? ORDER BY id` | 240/min | 8 | ref rows=8 |
| Q6 | tenants | `SELECT id, name FROM tenants WHERE name = ?` | 1/min | 1 | const rows=1 |

## 5. Indexes

| index | table | columns | query | card | plan |
|---|---|---|---|---|---|
| ux_tenants_name | tenants | name | Q6 | 900 | const rows=1 |
| ux_customers_live_email | customers | tenant_id, email, deleted_key | Q4 | 220000 | const rows=1 |
| ix_orders_tenant_status_created | orders | tenant_id, status, created_at | Q1 | 21000000 | ref rows=120 |
| ix_orders_customer | orders | customer_id, created_at | Q2 | 21000000 | ref rows=40 |
| ux_order_lines_order_sku | order_lines | order_id, sku | Q5 | 20000000 | ref rows=8 |

## 6. Relationships

| table | column | references | on_delete | null | null_why | why_db |
|---|---|---|---|---|---|---|
| customers | tenant_id | tenants(id) | RESTRICT | NOT NULL | - | - |
| orders | tenant_id | tenants(id) | RESTRICT | NOT NULL | - | - |
| orders | customer_id | customers(id) | RESTRICT | NOT NULL | - | - |
| order_lines | order_id | orders(id) | CASCADE | NOT NULL | - | the line has no lifecycle of its own; it is deleted in the same transaction as its order |

## 7. Denormalised values

| table | column | source | maintained_by |
|---|---|---|---|
| orders | line_count | order_lines.order_id | transaction:app/Services/OrderService.php#place |

## 8. Invariants

| table | invariant | ddl_fragment | why_db |
|---|---|---|---|
| orders | total never negative | `CHECK (total_amount >= 0)` | the table is the last write barrier whatever the caller does |
| orders | currency is a supported ISO code | `CHECK (currency IN ('USD','EUR','GBP','PHP'))` | the supported list is duplicated on purpose; it is the write barrier |
| order_lines | quantity is positive | `CHECK (quantity > 0)` | a zero-quantity line is a pricing bug, not a row |

## 9. Findings

| check | action | owner |
|---|---|---|
