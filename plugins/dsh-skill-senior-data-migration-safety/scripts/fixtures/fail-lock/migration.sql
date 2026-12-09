-- Both statements take a lock that blocks writes, nothing sets lock_timeout, and the type change
-- has to be measured before anyone can say what it costs.
CREATE INDEX idx_orders_legacy_total ON orders (legacy_total);

ALTER TABLE orders ALTER COLUMN currency TYPE numeric(18,4);
