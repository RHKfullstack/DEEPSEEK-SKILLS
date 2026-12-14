-- SQLite reference schema: durable wallets, append-only ledgers/audit, and idempotency indexes.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS accounts (
  account_id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name TEXT NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  ban_state TEXT NOT NULL DEFAULT 'active' CHECK (ban_state IN ('active', 'banned', 'suspended')),
  created_at TEXT NOT NULL,
  last_seen_at_ms INTEGER NOT NULL CHECK (last_seen_at_ms >= 0)
);

CREATE TABLE IF NOT EXISTS characters (
  character_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL UNIQUE REFERENCES accounts(account_id),
  save_version INTEGER NOT NULL CHECK (save_version BETWEEN 1 AND 2),
  save_json TEXT NOT NULL CHECK (json_valid(save_json)),
  upgraded_from INTEGER,
  created_at TEXT NOT NULL,
  save_updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS platform_links (
  link_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_platform_link ON platform_links(provider, external_id);

CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  access_token_hash TEXT NOT NULL UNIQUE,
  refresh_token_hash TEXT NOT NULL UNIQUE,
  issued_at TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  refresh_expires_at_ms INTEGER NOT NULL,
  revoked_at TEXT,
  revoked_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_active_session ON sessions(account_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS wallets (
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  currency TEXT NOT NULL,
  balance_minor INTEGER NOT NULL CHECK (balance_minor >= 0),
  PRIMARY KEY (account_id, currency)
);

CREATE TABLE IF NOT EXISTS inventory (
  character_id TEXT NOT NULL REFERENCES characters(character_id),
  item_id TEXT NOT NULL,
  qty INTEGER NOT NULL CHECK (qty >= 0),
  PRIMARY KEY (character_id, item_id)
);

CREATE TABLE IF NOT EXISTS mail (
  mail_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  mail_key TEXT NOT NULL,
  items_json TEXT NOT NULL CHECK (json_valid(items_json)),
  created_at TEXT NOT NULL,
  claimed_at TEXT,
  claimed_by_character_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_mail_account_key ON mail(account_id, mail_key);

CREATE TABLE IF NOT EXISTS reward_claims (
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  claim_key TEXT NOT NULL,
  request_id TEXT NOT NULL,
  claimed_at TEXT NOT NULL,
  PRIMARY KEY (account_id, claim_key)
);

CREATE TABLE IF NOT EXISTS intents (
  request_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  character_id TEXT NOT NULL REFERENCES characters(character_id),
  operation_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  params_json TEXT NOT NULL CHECK (json_valid(params_json)),
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'completed')),
  response_status INTEGER,
  response_json TEXT CHECK (response_json IS NULL OR json_valid(response_json)),
  created_at TEXT NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_intents_account ON intents(account_id, created_at);

CREATE TABLE IF NOT EXISTS audit_log (
  audit_id TEXT PRIMARY KEY,
  seq INTEGER NOT NULL CHECK (seq >= 1),
  at TEXT NOT NULL,
  actor_type TEXT NOT NULL CHECK (actor_type IN ('player', 'system', 'admin')),
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  subject_type TEXT NOT NULL CHECK (subject_type IN ('currency', 'inventory', 'account', 'character')),
  subject_id TEXT NOT NULL,
  before_json TEXT CHECK (before_json IS NULL OR json_valid(before_json)),
  after_json TEXT NOT NULL CHECK (json_valid(after_json)),
  request_id TEXT NOT NULL,
  code_path TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_audit_sequence ON audit_log(seq);
CREATE INDEX IF NOT EXISTS ix_audit_request ON audit_log(request_id);
CREATE TRIGGER IF NOT EXISTS audit_log_sequence_guard
BEFORE INSERT ON audit_log
WHEN NEW.seq != COALESCE((SELECT MAX(seq) FROM audit_log), 0) + 1
BEGIN
  SELECT RAISE(ABORT, 'audit_sequence_gap');
END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_update
BEFORE UPDATE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log_append_only');
END;
CREATE TRIGGER IF NOT EXISTS audit_log_no_delete
BEFORE DELETE ON audit_log
BEGIN
  SELECT RAISE(ABORT, 'audit_log_append_only');
END;

CREATE TABLE IF NOT EXISTS currency_mutations (
  mutation_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  currency TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence >= 1),
  delta_minor INTEGER NOT NULL,
  balance_before_minor INTEGER NOT NULL CHECK (balance_before_minor >= 0),
  balance_after_minor INTEGER NOT NULL CHECK (balance_after_minor >= 0),
  operation_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  audit_id TEXT NOT NULL REFERENCES audit_log(audit_id),
  at TEXT NOT NULL,
  CHECK (balance_after_minor = balance_before_minor + delta_minor)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_currency_mutation ON currency_mutations(account_id, currency, idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS uq_currency_sequence ON currency_mutations(account_id, currency, sequence);
CREATE TRIGGER IF NOT EXISTS currency_mutations_chain_guard
BEFORE INSERT ON currency_mutations
WHEN NEW.sequence != COALESCE((SELECT MAX(sequence) FROM currency_mutations WHERE account_id = NEW.account_id AND currency = NEW.currency), 0) + 1
  OR NEW.balance_before_minor != COALESCE((SELECT balance_after_minor FROM currency_mutations WHERE account_id = NEW.account_id AND currency = NEW.currency ORDER BY sequence DESC LIMIT 1), 0)
BEGIN
  SELECT RAISE(ABORT, 'currency_chain_violation');
END;
CREATE TRIGGER IF NOT EXISTS currency_mutations_no_update
BEFORE UPDATE ON currency_mutations
BEGIN
  SELECT RAISE(ABORT, 'currency_mutations_append_only');
END;
CREATE TRIGGER IF NOT EXISTS currency_mutations_no_delete
BEFORE DELETE ON currency_mutations
BEGIN
  SELECT RAISE(ABORT, 'currency_mutations_append_only');
END;

CREATE TABLE IF NOT EXISTS inventory_events (
  event_id TEXT PRIMARY KEY,
  character_id TEXT NOT NULL REFERENCES characters(character_id),
  item_id TEXT NOT NULL,
  sequence INTEGER NOT NULL CHECK (sequence >= 1),
  delta INTEGER NOT NULL,
  qty_before INTEGER NOT NULL CHECK (qty_before >= 0),
  qty_after INTEGER NOT NULL CHECK (qty_after >= 0),
  operation_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  audit_id TEXT NOT NULL REFERENCES audit_log(audit_id),
  at TEXT NOT NULL,
  CHECK (qty_after = qty_before + delta)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_event ON inventory_events(character_id, item_id, idempotency_key);
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_sequence ON inventory_events(character_id, item_id, sequence);
CREATE TRIGGER IF NOT EXISTS inventory_events_chain_guard
BEFORE INSERT ON inventory_events
WHEN NEW.sequence != COALESCE((SELECT MAX(sequence) FROM inventory_events WHERE character_id = NEW.character_id AND item_id = NEW.item_id), 0) + 1
  OR NEW.qty_before != COALESCE((SELECT qty_after FROM inventory_events WHERE character_id = NEW.character_id AND item_id = NEW.item_id ORDER BY sequence DESC LIMIT 1), 0)
BEGIN
  SELECT RAISE(ABORT, 'inventory_chain_violation');
END;
CREATE TRIGGER IF NOT EXISTS inventory_events_no_update
BEFORE UPDATE ON inventory_events
BEGIN
  SELECT RAISE(ABORT, 'inventory_events_append_only');
END;
CREATE TRIGGER IF NOT EXISTS inventory_events_no_delete
BEFORE DELETE ON inventory_events
BEGIN
  SELECT RAISE(ABORT, 'inventory_events_append_only');
END;

CREATE TABLE IF NOT EXISTS economy_corrections (
  request_id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  currency TEXT NOT NULL,
  delta_minor INTEGER NOT NULL CHECK (delta_minor <> 0),
  reason TEXT NOT NULL,
  reverses_request_id TEXT REFERENCES economy_corrections(request_id),
  approver TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  operation_id TEXT NOT NULL,
  transaction_id TEXT NOT NULL,
  mutation_id TEXT NOT NULL REFERENCES currency_mutations(mutation_id),
  audit_id TEXT NOT NULL REFERENCES audit_log(audit_id),
  applied_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_correction_mutation ON economy_corrections(mutation_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_correction_reversal ON economy_corrections(reverses_request_id) WHERE reverses_request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_correction_account ON economy_corrections(account_id, applied_at);
CREATE TRIGGER IF NOT EXISTS economy_corrections_no_update
BEFORE UPDATE ON economy_corrections
BEGIN
  SELECT RAISE(ABORT, 'economy_corrections_append_only');
END;
CREATE TRIGGER IF NOT EXISTS economy_corrections_no_delete
BEFORE DELETE ON economy_corrections
BEGIN
  SELECT RAISE(ABORT, 'economy_corrections_append_only');
END;

CREATE TABLE IF NOT EXISTS heroes (
  character_id TEXT PRIMARY KEY REFERENCES characters(character_id),
  level INTEGER NOT NULL CHECK (level >= 1),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quest_clock (
  character_id TEXT PRIMARY KEY REFERENCES characters(character_id),
  last_daily_date TEXT NOT NULL,
  last_weekly_monday TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS quest_state (
  character_id TEXT NOT NULL REFERENCES characters(character_id),
  quest_id TEXT NOT NULL,
  period_key TEXT NOT NULL,
  progress INTEGER NOT NULL CHECK (progress >= 0),
  claimed_at TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (character_id, quest_id, period_key)
);
CREATE INDEX IF NOT EXISTS ix_quest_state_character ON quest_state(character_id, quest_id);
CREATE TRIGGER IF NOT EXISTS quest_state_progress_no_regress
BEFORE UPDATE ON quest_state
WHEN NEW.progress < OLD.progress
BEGIN
  SELECT RAISE(ABORT, 'quest_progress_regression');
END;
CREATE TRIGGER IF NOT EXISTS quest_state_claim_irreversible
BEFORE UPDATE ON quest_state
WHEN OLD.claimed_at IS NOT NULL AND (NEW.claimed_at IS NULL OR NEW.claimed_at != OLD.claimed_at)
BEGIN
  SELECT RAISE(ABORT, 'quest_claim_irreversible');
END;
CREATE TRIGGER IF NOT EXISTS quest_state_delete_forbidden
BEFORE DELETE ON quest_state
BEGIN
  SELECT RAISE(ABORT, 'quest_state_delete_forbidden');
END;

CREATE TABLE IF NOT EXISTS rate_limit_buckets (
  action TEXT NOT NULL,
  subject TEXT NOT NULL,
  window_start_s INTEGER NOT NULL,
  request_count INTEGER NOT NULL CHECK (request_count >= 0),
  PRIMARY KEY (action, subject, window_start_s)
);

CREATE TABLE IF NOT EXISTS chat_messages (
  chat_id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id TEXT NOT NULL REFERENCES accounts(account_id),
  character_id TEXT NOT NULL REFERENCES characters(character_id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS fraud_reviews (
  review_id TEXT PRIMARY KEY,
  signal TEXT NOT NULL,
  player_ids_json TEXT NOT NULL CHECK (json_valid(player_ids_json)),
  evidence_refs_json TEXT NOT NULL CHECK (json_valid(evidence_refs_json)),
  reviewed_at TEXT NOT NULL,
  reviewer TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('no_action', 'rollback_grant', 'compensation', 'account_suspend', 'refer_to_legal')),
  note TEXT NOT NULL
);
