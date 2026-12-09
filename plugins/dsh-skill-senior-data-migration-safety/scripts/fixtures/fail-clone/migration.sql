-- Identical to pass-additive. The SQL is safe; the manifest is the lie.
SET lock_timeout = '3s';

ALTER TABLE orders ADD COLUMN IF NOT EXISTS currency text;
