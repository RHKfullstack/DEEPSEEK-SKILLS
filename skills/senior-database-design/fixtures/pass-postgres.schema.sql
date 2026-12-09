-- FIXTURE (pass, PostgreSQL dialect): proves the parser handles BIGSERIAL, TIMESTAMPTZ, a table-level
-- foreign key and a partial unique index created outside CREATE TABLE.

CREATE TABLE widgets (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL,
  label VARCHAR(80) NOT NULL,
  deleted_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL,
  CONSTRAINT fk_widgets_tenant FOREIGN KEY (tenant_id) REFERENCES tenants (id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX ux_widgets_live_label ON widgets (tenant_id, label) WHERE deleted_at IS NULL;

CREATE INDEX ix_widgets_created ON widgets (created_at);
