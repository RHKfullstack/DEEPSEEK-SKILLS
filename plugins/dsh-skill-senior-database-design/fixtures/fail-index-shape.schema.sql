-- FIXTURE (fail / expected exit 1): types are mostly reasonable, but the index layer, the uniqueness rule
-- and the denormalised counter are not. Tests C11, C14, C17, C18 and C19.

CREATE TABLE accounts (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email VARCHAR(254) NULL,
  status VARCHAR(16) NOT NULL,
  order_count INT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ux_accounts_email (email),
  KEY ix_accounts_status (status),
  KEY ix_accounts_created (created_at),
  KEY ix_accounts_status_created (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
