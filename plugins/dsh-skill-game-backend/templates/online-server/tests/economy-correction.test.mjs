/** Owns file-backed tests for the scripted economy correction CLI: dry-run, apply, idempotency, reversal and refusal paths. */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { loadConfig } from "../server/config.mjs";
import { createAccount } from "../server/accounts.mjs";
import { openDatabase } from "../server/database.mjs";
import { creditCurrency } from "../server/ledger.mjs";
import { isoAt } from "../server/security.mjs";
import { parseCliArgs, runEconomyCorrection } from "../scripts/economy-correction.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEST_TMP_ROOT = join(HERE, ".tmp");
const APPROVER = "game-operations-lead";
const NOW_MS = Date.parse("2026-12-15T03:00:00.000Z");
const SEED_MINOR = 500;

function counts(dbPath, accountId) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const count = (table) => Number(db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total);
    const wallet = db.prepare("SELECT balance_minor FROM wallets WHERE account_id = ? AND currency = 'gold'").get(accountId);
    return {
      currency_mutations: count("currency_mutations"),
      audit_log: count("audit_log"),
      economy_corrections: count("economy_corrections"),
      rate_limit_buckets: count("rate_limit_buckets"),
      gold: Number(wallet.balance_minor),
    };
  } finally {
    db.close();
  }
}

function correctionRequest(overrides = {}) {
  return {
    request_id: "corr-test-0001",
    account_id: overrides.account_id,
    currency: "gold",
    delta_minor: 200,
    reason: "Approved service credit for verified outage window",
    reverses_request_id: null,
    ...overrides,
  };
}

test("economy correction dry-run/apply/idempotency/reversal is append-only and balanced", () => {
  mkdirSync(TEST_TMP_ROOT, { recursive: true });
  const tempDir = mkdtempSync(join(TEST_TMP_ROOT, "correction-"));
  const dbPath = join(tempDir, "correction.sqlite");
  const config = loadConfig({ dbPath, now: () => NOW_MS, exportedBy: "correction-test" });
  let db;
  try {
    db = openDatabase(dbPath);
    const account = createAccount(db, config, { username: "corra", displayName: "Corra", password: "correct-horse-battery-9" });
    const accountId = account.account_id;
    creditCurrency(db, {
      accountId, currency: "gold", amountMinor: SEED_MINOR,
      operationId: "op-claim-quest", actionKind: "grant_currency", transactionId: "tx-seed-correction-test",
      idempotencyKey: "seed-corr-test", at: isoAt(NOW_MS), actorType: "system", actorId: "svc-test-seed",
      codeMarker: "server/ledger.mjs#creditCurrency",
    });
    db.close();
    db = null;

    const writeRequest = (name, body) => {
      const path = join(tempDir, name);
      writeFileSync(path, `${JSON.stringify(body, null, 2)}\n`, "utf8");
      return path;
    };
    const run = (requestPath, ticketId, mode, approver = APPROVER) => runEconomyCorrection({ dbPath, requestPath, ticketId, approver, mode, nowMs: NOW_MS });
    const grantPath = writeRequest("grant.json", correctionRequest({ account_id: accountId }));
    const base = { currency_mutations: 1, audit_log: 3, economy_corrections: 0, rate_limit_buckets: 1, gold: SEED_MINOR };
    assert.deepEqual(counts(dbPath, accountId), base);

    const dryRun = run(grantPath, "OPS-TEST-1", "dry_run");
    assert.equal(dryRun.mode, "dry_run");
    assert.equal(dryRun.status, "planned");
    assert.equal(dryRun.duplicate, false);
    assert.deepEqual(dryRun.writes, { currency_mutations: 0, audit_rows: 0, economy_corrections: 0 });
    assert.deepEqual(dryRun.would_write, { currency_mutations: 1, audit_rows: 1, economy_corrections: 1 });
    assert.equal(dryRun.balance_before_minor, 500);
    assert.equal(dryRun.balance_after_minor, 700);
    assert.equal(dryRun.operation_id, "op-admin-correction-grant");
    assert.equal(dryRun.approval_assertion, "operator_asserted_label_not_authenticated");
    assert.deepEqual(counts(dbPath, accountId), base, "dry-run must write nothing");

    assert.throws(() => run(grantPath, "OPS-TEST-1", "apply", "random-operator"), (error) => error.code === "approver_not_authorized");
    assert.deepEqual(counts(dbPath, accountId), base, "unauthorized approver must write nothing");

    const applied = run(grantPath, "OPS-TEST-1", "apply");
    assert.equal(applied.status, "applied");
    assert.equal(applied.duplicate, false);
    assert.deepEqual(applied.writes, { currency_mutations: 1, audit_rows: 1, economy_corrections: 1 });
    assert.equal(applied.operation_id, "op-admin-correction-grant");
    assert.equal(applied.balance_before_minor, 500);
    assert.equal(applied.balance_after_minor, 700);
    assert.equal(applied.applied_at, isoAt(NOW_MS));
    assert.equal(applied.approval_assertion, "operator_asserted_label_not_authenticated");
    const afterGrant = { currency_mutations: 2, audit_log: 4, economy_corrections: 1, rate_limit_buckets: 2, gold: 700 };
    assert.deepEqual(counts(dbPath, accountId), afterGrant);

    const reader = new DatabaseSync(dbPath, { readOnly: true });
    const grantMutation = reader.prepare("SELECT * FROM currency_mutations WHERE mutation_id = ?").get(applied.mutation_id);
    const grantAudit = reader.prepare("SELECT * FROM audit_log WHERE audit_id = ?").get(applied.audit_id);
    const grantRow = reader.prepare("SELECT * FROM economy_corrections WHERE request_id = ?").get("corr-test-0001");
    assert.equal(grantMutation.delta_minor, 200);
    assert.equal(grantMutation.balance_before_minor, 500);
    assert.equal(grantMutation.balance_after_minor, 700);
    assert.equal(grantMutation.operation_id, "op-admin-correction-grant");
    assert.equal(grantMutation.idempotency_key, "corr-test-0001");
    assert.equal(grantMutation.audit_id, applied.audit_id);
    assert.equal(grantAudit.actor_type, "admin");
    assert.equal(grantAudit.actor_id, APPROVER);
    assert.equal(grantAudit.action, "grant_currency");
    assert.equal(grantAudit.request_id, "corr-test-0001");
    assert.deepEqual(JSON.parse(grantAudit.before_json), { balance_minor: 500 });
    assert.deepEqual(JSON.parse(grantAudit.after_json), {
      balance_minor: 700, correction_request_id: "corr-test-0001", ticket_id: "OPS-TEST-1",
      correction_reason: "Approved service credit for verified outage window", approval_assertion: "operator_asserted_label_not_authenticated",
    });
    assert.equal(grantRow.ticket_id, "OPS-TEST-1");
    assert.equal(grantRow.reverses_request_id, null);
    assert.equal(grantRow.mutation_id, applied.mutation_id);
    assert.equal(grantRow.audit_id, applied.audit_id);
    reader.close();

    const duplicateApply = run(grantPath, "OPS-TEST-1", "apply");
    assert.equal(duplicateApply.status, "already_applied");
    assert.equal(duplicateApply.duplicate, true);
    assert.deepEqual(duplicateApply.writes, { currency_mutations: 0, audit_rows: 0, economy_corrections: 0 });
    assert.equal(duplicateApply.mutation_id, applied.mutation_id);
    assert.equal(duplicateApply.audit_id, applied.audit_id);
    assert.equal(duplicateApply.applied_at, applied.applied_at);
    const duplicateDryRun = run(grantPath, "OPS-TEST-1", "dry_run");
    assert.equal(duplicateDryRun.status, "already_applied");
    assert.equal(duplicateDryRun.duplicate, true);
    assert.deepEqual(counts(dbPath, accountId), afterGrant, "duplicate requests must not double-apply");

    const conflictPath = writeRequest("conflict.json", correctionRequest({ account_id: accountId, delta_minor: 250, reason: "Changed payload under same request id" }));
    assert.throws(() => run(conflictPath, "OPS-TEST-1", "apply"), (error) => error.code === "request_id_conflict");
    assert.deepEqual(counts(dbPath, accountId), afterGrant, "same request id with changed payload must be refused");

    const reversalPath = writeRequest("reversal.json", correctionRequest({
      request_id: "corr-test-0002", account_id: accountId, delta_minor: -200,
      reason: "Reverse original correction after duplicate-ticket audit", reverses_request_id: "corr-test-0001",
    }));
    const reversal = run(reversalPath, "OPS-TEST-2", "apply");
    assert.equal(reversal.status, "applied");
    assert.equal(reversal.duplicate, false);
    assert.equal(reversal.operation_id, "op-admin-correction-deduct");
    assert.equal(reversal.reverses_request_id, "corr-test-0001");
    assert.equal(reversal.balance_before_minor, 700);
    assert.equal(reversal.balance_after_minor, 500);
    assert.notEqual(reversal.mutation_id, applied.mutation_id);
    assert.notEqual(reversal.audit_id, applied.audit_id);
    const afterReversal = { currency_mutations: 3, audit_log: 5, economy_corrections: 2, rate_limit_buckets: 3, gold: 500 };
    assert.deepEqual(counts(dbPath, accountId), afterReversal);

    const check = new DatabaseSync(dbPath, { readOnly: true });
    const originalMutation = check.prepare("SELECT delta_minor, balance_after_minor FROM currency_mutations WHERE mutation_id = ?").get(applied.mutation_id);
    assert.deepEqual({ ...originalMutation }, { delta_minor: 200, balance_after_minor: 700 }, "reversal must not update original ledger row");
    const reversalMutation = check.prepare("SELECT * FROM currency_mutations WHERE mutation_id = ?").get(reversal.mutation_id);
    assert.equal(reversalMutation.delta_minor, -200);
    assert.equal(reversalMutation.balance_before_minor, 700);
    assert.equal(reversalMutation.balance_after_minor, 500);
    assert.equal(reversalMutation.operation_id, "op-admin-correction-deduct");
    const reversalAudit = check.prepare("SELECT * FROM audit_log WHERE audit_id = ?").get(reversal.audit_id);
    assert.equal(reversalAudit.actor_type, "admin");
    assert.equal(reversalAudit.action, "deduct");
    assert.equal(JSON.parse(reversalAudit.after_json).reverses_request_id, "corr-test-0001");
    const reversalRow = check.prepare("SELECT * FROM economy_corrections WHERE request_id = ?").get("corr-test-0002");
    assert.equal(reversalRow.reverses_request_id, "corr-test-0001");
    check.close();

    const duplicateReversal = run(reversalPath, "OPS-TEST-2", "apply");
    assert.equal(duplicateReversal.status, "already_applied");
    assert.equal(duplicateReversal.mutation_id, reversal.mutation_id);
    assert.deepEqual(counts(dbPath, accountId), afterReversal);

    const secondReversalPath = writeRequest("second-reversal.json", correctionRequest({
      request_id: "corr-test-0003", account_id: accountId, delta_minor: -200,
      reason: "Second reversal of the same correction must be refused", reverses_request_id: "corr-test-0001",
    }));
    assert.throws(() => run(secondReversalPath, "OPS-TEST-3", "apply"), (error) => error.code === "already_reversed");
    assert.deepEqual(counts(dbPath, accountId), afterReversal);

    const overdraftPath = writeRequest("overdraft.json", correctionRequest({
      request_id: "corr-test-0004", account_id: accountId, delta_minor: -501,
      reason: "Overdraft deduction must be refused without writes",
    }));
    assert.throws(() => run(overdraftPath, "OPS-TEST-4", "apply"), (error) => error.code === "insufficient_balance");
    assert.deepEqual(counts(dbPath, accountId), afterReversal, "deduct beyond balance must write nothing");

    const mismatchPath = writeRequest("reversal-mismatch.json", correctionRequest({
      request_id: "corr-test-0005", account_id: accountId, delta_minor: -150,
      reason: "Partial negation is not a valid full reversal", reverses_request_id: "corr-test-0001",
    }));
    assert.throws(() => run(mismatchPath, "OPS-TEST-5", "apply"), (error) => error.code === "reversal_delta_mismatch");
    assert.deepEqual(counts(dbPath, accountId), afterReversal);

    const deductPath = writeRequest("deduct.json", correctionRequest({
      request_id: "corr-test-0006", account_id: accountId, delta_minor: -100,
      reason: "Approved manual deduct within available balance",
    }));
    const deduct = run(deductPath, "OPS-TEST-6", "apply");
    assert.equal(deduct.status, "applied");
    assert.equal(deduct.operation_id, "op-admin-correction-deduct");
    assert.equal(deduct.balance_before_minor, 500);
    assert.equal(deduct.balance_after_minor, 400);
    assert.deepEqual(counts(dbPath, accountId), { currency_mutations: 4, audit_log: 6, economy_corrections: 3, rate_limit_buckets: 3, gold: 400 });

    const triggerDb = new DatabaseSync(dbPath);
    try {
      assert.throws(() => triggerDb.exec("UPDATE economy_corrections SET delta_minor = 0 WHERE request_id = 'corr-test-0001'"), /economy_corrections_append_only/);
      assert.throws(() => triggerDb.exec("DELETE FROM economy_corrections WHERE request_id = 'corr-test-0001'"), /economy_corrections_append_only/);
    } finally {
      triggerDb.close();
    }

    assert.throws(() => parseCliArgs(["--request", "r.json", "--ticket", "OPS-1", "--approver", APPROVER]), (error) => error.code === "usage_error");
    assert.throws(() => parseCliArgs(["--dry-run", "--apply"]), (error) => error.code === "usage_error");
  } finally {
    if (db) db.close();
    rmSync(tempDir, { recursive: true, force: true });
    try { rmdirSync(TEST_TMP_ROOT); } catch { /* Another test may still own the shared temporary root. */ }
  }
});
