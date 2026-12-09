-- FIXTURE (fail / expected exit 1): the soft-delete remediation the previous SKILL.md recommended at L59 --
-- a unique key over (tenant_id, email, deleted_at) with deleted_at NULL for live rows. NULLs are distinct to
-- a unique index, so this constrains nothing among live rows. Tests C14 and nothing else.

CREATE TABLE members (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  tenant_id BIGINT UNSIGNED NOT NULL,
  email VARCHAR(254) NOT NULL,
  deleted_at DATETIME NULL,
  created_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY ux_members_live_email (tenant_id, email, deleted_at),
  CONSTRAINT fk_members_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
