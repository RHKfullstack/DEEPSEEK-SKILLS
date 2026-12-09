-- Expand step: add a nullable column with no default. Metadata-only on PostgreSQL, so it takes a
-- brief ACCESS EXCLUSIVE lock and rewrites nothing (PostgreSQL: ALTER TABLE, constant-default path).
SET lock_timeout = '3s';

ALTER TABLE orders ADD COLUMN IF NOT EXISTS currency text;
