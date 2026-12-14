/** Owns append-only currency and inventory mutations with joined audit rows inside a caller transaction. */

import { RuleError } from "../core/rules.mjs";
import { newId } from "./security.mjs";

const HTTP_CONFLICT = 409;

export function appendAudit(db, entry) {
  const next = db.prepare("SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM audit_log").get();
  const seq = Number(next.seq);
  const auditId = `a-${seq}`;
  db.prepare(`
    INSERT INTO audit_log (audit_id, seq, at, actor_type, actor_id, action, subject_type, subject_id, before_json, after_json, request_id, code_path)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    auditId,
    seq,
    entry.at,
    entry.actorType,
    entry.actorId,
    entry.action,
    entry.subjectType,
    entry.subjectId,
    entry.before === null ? null : JSON.stringify(entry.before),
    JSON.stringify(entry.after),
    entry.requestId,
    entry.codeMarker,
  );
  return { auditId, seq };
}

export function debitCurrency(db, options) {
  const { accountId, currency, amountMinor, operationId, actionKind, transactionId, idempotencyKey, at, actorType = "player", actorId, codeMarker, auditDetails } = options;
  const result = db.prepare(`
    UPDATE wallets SET balance_minor = balance_minor - ?
    WHERE account_id = ? AND currency = ? AND balance_minor >= ?
  `).run(amountMinor, accountId, currency, amountMinor);
  if (Number(result.changes) !== 1) {
    throw new RuleError("insufficient_funds", HTTP_CONFLICT, `Not enough ${currency} for this operation.`, { currency, required_minor: amountMinor });
  }
  const after = Number(db.prepare("SELECT balance_minor FROM wallets WHERE account_id = ? AND currency = ?").get(accountId, currency).balance_minor);
  return recordCurrencyMutation(db, {
    accountId, currency, deltaMinor: -amountMinor, before: after + amountMinor, after,
    operationId, actionKind, transactionId, idempotencyKey, at, actorType, actorId, codeMarker, auditDetails,
  });
}

export function creditCurrency(db, options) {
  const { accountId, currency, amountMinor, operationId, actionKind, transactionId, idempotencyKey, at, actorType = "player", actorId, codeMarker, auditDetails } = options;
  const result = db.prepare(`
    UPDATE wallets SET balance_minor = balance_minor + ?
    WHERE account_id = ? AND currency = ?
  `).run(amountMinor, accountId, currency);
  if (Number(result.changes) !== 1) throw new RuleError("wallet_missing", HTTP_CONFLICT, "The account wallet is missing.");
  const after = Number(db.prepare("SELECT balance_minor FROM wallets WHERE account_id = ? AND currency = ?").get(accountId, currency).balance_minor);
  return recordCurrencyMutation(db, {
    accountId, currency, deltaMinor: amountMinor, before: after - amountMinor, after,
    operationId, actionKind, transactionId, idempotencyKey, at, actorType, actorId, codeMarker, auditDetails,
  });
}

function recordCurrencyMutation(db, entry) {
  const { auditId, seq } = appendAudit(db, {
    at: entry.at,
    actorType: entry.actorType,
    actorId: entry.actorId,
    action: entry.actionKind,
    subjectType: "currency",
    subjectId: `${entry.accountId}:${entry.currency}`,
    before: { balance_minor: entry.before },
    after: { balance_minor: entry.after, ...(entry.auditDetails ?? {}) },
    requestId: entry.idempotencyKey,
    codeMarker: entry.codeMarker,
  });
  const next = db.prepare(`
    SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
    FROM currency_mutations WHERE account_id = ? AND currency = ?
  `).get(entry.accountId, entry.currency);
  const mutationId = `cm-${seq}`;
  db.prepare(`
    INSERT INTO currency_mutations
      (mutation_id, account_id, currency, sequence, delta_minor, balance_before_minor, balance_after_minor,
       operation_id, transaction_id, idempotency_key, audit_id, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    mutationId, entry.accountId, entry.currency, Number(next.sequence), entry.deltaMinor, entry.before, entry.after,
    entry.operationId, entry.transactionId, entry.idempotencyKey, auditId, entry.at,
  );
  return { mutationId, auditId, balanceAfterMinor: entry.after };
}

export function creditInventory(db, options) {
  const { characterId, itemId, delta, operationId, actionKind, transactionId, idempotencyKey, at, actorType = "player", actorId, codeMarker } = options;
  db.prepare("INSERT INTO inventory (character_id, item_id, qty) VALUES (?, ?, 0) ON CONFLICT(character_id, item_id) DO NOTHING").run(characterId, itemId);
  db.prepare("UPDATE inventory SET qty = qty + ? WHERE character_id = ? AND item_id = ?").run(delta, characterId, itemId);
  const after = Number(db.prepare("SELECT qty FROM inventory WHERE character_id = ? AND item_id = ?").get(characterId, itemId).qty);
  return recordInventoryEvent(db, {
    characterId, itemId, delta, before: after - delta, after,
    operationId, actionKind, transactionId, idempotencyKey, at, actorType, actorId, codeMarker,
  });
}

export function debitInventory(db, options) {
  const { characterId, itemId, amount, operationId, actionKind, transactionId, idempotencyKey, at, actorType = "player", actorId, codeMarker } = options;
  const result = db.prepare(`
    UPDATE inventory SET qty = qty - ?
    WHERE character_id = ? AND item_id = ? AND qty >= ?
  `).run(amount, characterId, itemId, amount);
  if (Number(result.changes) !== 1) {
    throw new RuleError("insufficient_items", HTTP_CONFLICT, `Not enough ${itemId} for this operation.`, { item_id: itemId, required: amount });
  }
  const after = Number(db.prepare("SELECT qty FROM inventory WHERE character_id = ? AND item_id = ?").get(characterId, itemId).qty);
  return recordInventoryEvent(db, {
    characterId, itemId, delta: -amount, before: after + amount, after,
    operationId, actionKind, transactionId, idempotencyKey, at, actorType, actorId, codeMarker,
  });
}

function recordInventoryEvent(db, entry) {
  const { auditId, seq } = appendAudit(db, {
    at: entry.at,
    actorType: entry.actorType,
    actorId: entry.actorId,
    action: entry.actionKind,
    subjectType: "inventory",
    subjectId: `${entry.characterId}:${entry.itemId}`,
    before: { qty: entry.before },
    after: { qty: entry.after },
    requestId: entry.idempotencyKey,
    codeMarker: entry.codeMarker,
  });
  const next = db.prepare(`
    SELECT COALESCE(MAX(sequence), 0) + 1 AS sequence
    FROM inventory_events WHERE character_id = ? AND item_id = ?
  `).get(entry.characterId, entry.itemId);
  const eventId = `ie-${seq}`;
  db.prepare(`
    INSERT INTO inventory_events
      (event_id, character_id, item_id, sequence, delta, qty_before, qty_after,
       operation_id, transaction_id, idempotency_key, audit_id, at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    eventId, entry.characterId, entry.itemId, Number(next.sequence), entry.delta, entry.before, entry.after,
    entry.operationId, entry.transactionId, entry.idempotencyKey, auditId, entry.at,
  );
  return { eventId, auditId, qtyAfter: entry.after };
}

export function newTransactionId() {
  return newId("tx");
}
