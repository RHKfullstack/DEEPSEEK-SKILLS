-- Every field in the manifest is filled and the concurrent build is correct. The only thing wrong
-- is the number: the measured blocking exceeds the budget the service owner set.
SET lock_timeout = '3s';

CREATE INDEX CONCURRENTLY idx_orders_currency ON orders (currency);
