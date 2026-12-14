#!/usr/bin/env node
/** Owns the approved, idempotent, append-only CLI for scripted economy corrections and reversals. */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { CURRENCY_CODES, RuleError, isPlainObject } from "../core/rules.mjs";
import { withImmediateTransaction } from "../server/database.mjs";
import { creditCurrency, debitCurrency } from "../server/ledger.mjs";
import { consumeRateLimit } from "../server/rate-limits.mjs";
import { canonicalJson, isoAt, sha256Hex } from "../server/security.mjs";

const DEFAULT_DB_PATH = "var/reference.sqlite";
const REQUIRED_APPROVER = "game-operations-lead";
const APPROVAL_ASSERTION = "operator_asserted_label_not_authenticated";
const GRANT_OPERATION_ID = "op-admin-correction-grant";
const DEDUCT_OPERATION_ID = "op-admin-correction-deduct";
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const BUSY_TIMEOUT_MS = 5000;
const HTTP_BAD_REQUEST = 400;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const MIN_REQUEST_ID_LENGTH = 7;
const MAX_REQUEST_ID_LENGTH = 72;
const MIN_TICKET_LENGTH = 3;
const MAX_TICKET_LENGTH = 64;
const MIN_REASON_LENGTH = 8;
const MAX_REASON_LENGTH = 500;
const MAX_ACCOUNT_ID_LENGTH = 128;
const REQUEST_ID_PREFIX = "corr-";
const ALLOWED_ID_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-";
const REQUEST_FIELDS = Object.freeze(["request_id", "account_id", "currency", "delta_minor", "reason", "reverses_request_id"]);
const MODES = Object.freeze({ DRY_RUN: "dry_run", APPLY: "apply" });
const USAGE_ERROR_CODES = new Set(["usage_error", "request_file_missing", "request_file_unreadable", "database_missing"]);
const EMPTY_WRITES = Object.freeze({ currency_mutations: 0, audit_rows: 0, economy_corrections: 0 });
const UNIT_WRITES = Object.freeze({ currency_mutations: 1, audit_rows: 1, economy_corrections: 1 });

export function parseCliArgs(argv) {
  const options = { db: DEFAULT_DB_PATH, mode: null, request: null, ticket: null, approver: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--dry-run" || flag === "--apply") {
      if (options.mode !== null) throw usageError("Pass exactly one of --dry-run or --apply.");
      options.mode = flag === "--dry-run" ? MODES.DRY_RUN : MODES.APPLY;
      continue;
    }
    const value = argv[index + 1];
    if (!["--db", "--request", "--ticket", "--approver"].includes(flag) || value === undefined) {
      throw usageError("usage: node scripts/economy-correction.mjs --db path --request request.json --ticket id --approver game-operations-lead --dry-run|--apply");
    }
    if (flag === "--db") options.db = value;
    if (flag === "--request") options.request = value;
    if (flag === "--ticket") options.ticket = value;
    if (flag === "--approver") options.approver = value;
    index += 1;
  }
  if (options.mode === null || options.request === null || options.ticket === null || options.approver === null) {
    throw usageError("--request, --ticket, --approver and one of --dry-run|--apply are required.");
  }
  return options;
}

function usageError(message) {
  return new RuleError("usage_error", HTTP_BAD_REQUEST, message);
}

function hasValidRequestIdFormat(value) {
  if (typeof value !== "string" || value.length < MIN_REQUEST_ID_LENGTH || value.length > MAX_REQUEST_ID_LENGTH || !value.startsWith(REQUEST_ID_PREFIX)) return false;
  return [...value.slice(REQUEST_ID_PREFIX.length)].every((character) => ALLOWED_ID_CHARACTERS.includes(character));
}

function hasValidTicketFormat(value) {
  if (typeof value !== "string" || value.length < MIN_TICKET_LENGTH || value.length > MAX_TICKET_LENGTH) return false;
  return [...value].every((character) => ALLOWED_ID_CHARACTERS.includes(character));
}

function readCorrectionRequest(requestPath) {
  const absolutePath = resolve(process.cwd(), String(requestPath));
  if (!existsSync(absolutePath)) throw new RuleError("request_file_missing", HTTP_BAD_REQUEST, "Correction request file was not found.");
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(absolutePath, "utf8"));
  } catch {
    throw new RuleError("request_file_invalid", HTTP_BAD_REQUEST, "Correction request file is not valid JSON.");
  }
  return validateCorrectionRequest(parsed);
}

function validateCorrectionRequest(input) {
  if (!isPlainObject(input)) throw new RuleError("invalid_correction_request", HTTP_BAD_REQUEST, "Correction request must be a JSON object.");
  for (const key of Object.keys(input)) {
    if (!REQUEST_FIELDS.includes(key)) throw new RuleError("request_field_not_allowed", HTTP_BAD_REQUEST, `Correction request field '${key}' is not accepted.`);
  }
  const requestId = input.request_id;
  if (!hasValidRequestIdFormat(requestId)) {
    throw new RuleError("invalid_request_id", HTTP_BAD_REQUEST, "request_id must start with corr- and contain only letters, digits, dots, underscores or dashes.");
  }
  const accountId = input.account_id;
  if (typeof accountId !== "string" || accountId.length === 0 || accountId.length > MAX_ACCOUNT_ID_LENGTH) {
    throw new RuleError("invalid_account_id", HTTP_BAD_REQUEST, "account_id must be a non-empty account identifier.");
  }
  if (!CURRENCY_CODES.includes(input.currency)) {
    throw new RuleError("unknown_currency", HTTP_BAD_REQUEST, "currency is not declared by the game.");
  }
  if (!Number.isSafeInteger(input.delta_minor) || input.delta_minor === 0) {
    throw new RuleError("invalid_delta_minor", HTTP_BAD_REQUEST, "delta_minor must be a non-zero integer in minor units.");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_REASON_LENGTH) {
    throw new RuleError("invalid_reason", HTTP_BAD_REQUEST, `reason must contain ${MIN_REASON_LENGTH}-${MAX_REASON_LENGTH} characters.`);
  }
  const reversesRequestId = input.reverses_request_id ?? null;
  if (reversesRequestId !== null && !hasValidRequestIdFormat(reversesRequestId)) {
    throw new RuleError("invalid_reversal_target", HTTP_BAD_REQUEST, "reverses_request_id must be null or another correction request id.");
  }
  return { request_id: requestId, account_id: accountId, currency: input.currency, delta_minor: input.delta_minor, reason, reverses_request_id: reversesRequestId };
}

function validateApproval({ ticketId, approver }) {
  if (!hasValidTicketFormat(ticketId)) {
    throw new RuleError("invalid_ticket", HTTP_BAD_REQUEST, "An explicit ticket id (3-64 letters, digits, dots, underscores or dashes) is required.");
  }
  if (approver !== REQUIRED_APPROVER) {
    throw new RuleError("approver_not_authorized", HTTP_FORBIDDEN, `The asserted approver label must be ${REQUIRED_APPROVER}; this label is not authenticated identity.`);
  }
  return { ticketId, approver };
}

function hashRequest({ request, ticketId, approver }) {
  return sha256Hex(canonicalJson({ ...request, ticket_id: ticketId, approver }));
}

function openCorrectionDatabase(dbPath, mode) {
  const absolutePath = resolve(process.cwd(), String(dbPath));
  if (!existsSync(absolutePath)) throw new RuleError("database_missing", HTTP_BAD_REQUEST, "Correction database was not found.");
  const db = new DatabaseSync(absolutePath, mode === MODES.DRY_RUN ? { readOnly: true } : {});
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
  db.exec("PRAGMA foreign_keys = ON;");
  const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'economy_corrections'").get();
  if (!table) {
    db.close();
    throw new RuleError("schema_outdated", HTTP_CONFLICT, "Database has no economy_corrections table; initialize or restart the server with current db/schema.sql first.");
  }
  return db;
}

function findCorrection(db, requestId) {
  return db.prepare("SELECT * FROM economy_corrections WHERE request_id = ?").get(requestId) ?? null;
}

function correctionFields(plan) {
  return {
    request_id: plan.request.request_id,
    ticket_id: plan.ticketId,
    approver: plan.approver,
    account_id: plan.request.account_id,
    currency: plan.request.currency,
    delta_minor: plan.request.delta_minor,
    reason: plan.request.reason,
    reverses_request_id: plan.request.reverses_request_id,
  };
}

function existingResult({ db, row, mode, requestId }) {
  const mutation = db.prepare("SELECT balance_before_minor, balance_after_minor FROM currency_mutations WHERE mutation_id = ?").get(row.mutation_id);
  return {
    ok: true,
    mode,
    status: "already_applied",
    duplicate: true,
    writes: { ...EMPTY_WRITES },
    request_id: requestId,
    ticket_id: row.ticket_id,
    approver: row.approver,
    approval_assertion: APPROVAL_ASSERTION,
    account_id: row.account_id,
    currency: row.currency,
    delta_minor: Number(row.delta_minor),
    reason: row.reason,
    reverses_request_id: row.reverses_request_id,
    balance_before_minor: Number(mutation.balance_before_minor),
    balance_after_minor: Number(mutation.balance_after_minor),
    operation_id: row.operation_id,
    transaction_id: row.transaction_id,
    idempotency_key: row.request_id,
    mutation_id: row.mutation_id,
    audit_id: row.audit_id,
    applied_at: row.applied_at,
  };
}

function planCorrection({ db, request, ticketId, approver, requestHash, mode }) {
  const existing = findCorrection(db, request.request_id);
  if (existing) {
    if (existing.request_hash !== requestHash) {
      throw new RuleError("request_id_conflict", HTTP_CONFLICT, "This correction request id was already applied with a different payload, ticket, reversal or approver.", { request_id: request.request_id });
    }
    return { existing: true, result: existingResult({ db, row: existing, mode, requestId: request.request_id }) };
  }
  if (request.reverses_request_id !== null) validateReversal({ db, request });
  const account = db.prepare("SELECT account_id FROM accounts WHERE account_id = ?").get(request.account_id);
  if (!account) throw new RuleError("account_not_found", HTTP_NOT_FOUND, "Correction account does not exist.", { account_id: request.account_id });
  const wallet = db.prepare("SELECT balance_minor FROM wallets WHERE account_id = ? AND currency = ?").get(request.account_id, request.currency);
  if (!wallet) throw new RuleError("wallet_not_found", HTTP_NOT_FOUND, "Correction account has no wallet for that currency.", { account_id: request.account_id, currency: request.currency });
  const balanceBeforeMinor = Number(wallet.balance_minor);
  const balanceAfterMinor = balanceBeforeMinor + request.delta_minor;
  if (balanceAfterMinor < 0) {
    throw new RuleError("insufficient_balance", HTTP_CONFLICT, "Correction would make the wallet negative; deduct or reversal refused.", {
      account_id: request.account_id, currency: request.currency, balance_before_minor: balanceBeforeMinor, delta_minor: request.delta_minor,
    });
  }
  const isGrant = request.delta_minor > 0;
  return {
    existing: false, request, ticketId, approver, requestHash,
    operationId: isGrant ? GRANT_OPERATION_ID : DEDUCT_OPERATION_ID,
    transactionId: `tx-${request.request_id}`,
    balanceBeforeMinor, balanceAfterMinor,
  };
}

function validateReversal({ db, request }) {
  const target = findCorrection(db, request.reverses_request_id);
  if (!target) throw new RuleError("reversal_target_missing", HTTP_NOT_FOUND, "Reversal target correction does not exist.", { reverses_request_id: request.reverses_request_id });
  if (target.reverses_request_id !== null) throw new RuleError("reversal_of_reversal_refused", HTTP_CONFLICT, "A reversal cannot itself be reversed; submit a fresh correction instead.");
  if (target.account_id !== request.account_id || target.currency !== request.currency) {
    throw new RuleError("reversal_target_mismatch", HTTP_CONFLICT, "Reversal must target the same account and currency as the original correction.");
  }
  if (Number(target.delta_minor) !== -request.delta_minor) {
    throw new RuleError("reversal_delta_mismatch", HTTP_CONFLICT, "Reversal delta_minor must exactly negate the original correction delta_minor.", { original_delta_minor: Number(target.delta_minor), requested_delta_minor: request.delta_minor });
  }
  const priorReversal = db.prepare("SELECT request_id FROM economy_corrections WHERE reverses_request_id = ?").get(target.request_id);
  if (priorReversal) throw new RuleError("already_reversed", HTTP_CONFLICT, "That correction already has a reversal; apply a fresh correction if another adjustment is needed.", { reversed_by: priorReversal.request_id });
}

function buildDryRunPlan(plan) {
  return {
    ok: true, mode: MODES.DRY_RUN, status: "planned", duplicate: false,
    writes: { ...EMPTY_WRITES }, would_write: { ...UNIT_WRITES },
    approval_assertion: APPROVAL_ASSERTION,
    ...correctionFields(plan),
    balance_before_minor: plan.balanceBeforeMinor,
    balance_after_minor: plan.balanceAfterMinor,
    operation_id: plan.operationId,
    transaction_id: plan.transactionId,
    idempotency_key: plan.request.request_id,
  };
}

function applyCorrectionDelta({ db, plan, at }) {
  const auditDetails = {
    correction_request_id: plan.request.request_id,
    ticket_id: plan.ticketId,
    correction_reason: plan.request.reason,
    approval_assertion: APPROVAL_ASSERTION,
    ...(plan.request.reverses_request_id === null ? {} : { reverses_request_id: plan.request.reverses_request_id }),
  };
  const common = {
    accountId: plan.request.account_id,
    currency: plan.request.currency,
    operationId: plan.operationId,
    actionKind: plan.request.delta_minor > 0 ? "grant_currency" : "deduct",
    transactionId: plan.transactionId,
    idempotencyKey: plan.request.request_id,
    at,
    actorType: "admin",
    actorId: plan.approver,
    auditDetails,
  };
  const ledger = plan.request.delta_minor > 0
    ? creditCurrency(db, { ...common, amountMinor: plan.request.delta_minor, codeMarker: "server/ledger.mjs#creditCurrency" })
    : debitCurrency(db, { ...common, amountMinor: -plan.request.delta_minor, codeMarker: "server/ledger.mjs#debitCurrency" });
  if (ledger.balanceAfterMinor !== plan.balanceAfterMinor) throw new Error("Correction balance changed inside the transaction.");
  db.prepare(`
    INSERT INTO economy_corrections
      (request_id, ticket_id, account_id, currency, delta_minor, reason, reverses_request_id, approver,
       request_hash, operation_id, transaction_id, mutation_id, audit_id, applied_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    plan.request.request_id, plan.ticketId, plan.request.account_id, plan.request.currency, plan.request.delta_minor,
    plan.request.reason, plan.request.reverses_request_id, plan.approver, plan.requestHash, plan.operationId,
    plan.transactionId, ledger.mutationId, ledger.auditId, at,
  );
  return ledger;
}

function buildAppliedResult({ plan, ledger, appliedAt }) {
  return {
    ok: true, mode: MODES.APPLY, status: "applied", duplicate: false,
    writes: { ...UNIT_WRITES },
    approval_assertion: APPROVAL_ASSERTION,
    ...correctionFields(plan),
    balance_before_minor: plan.balanceBeforeMinor,
    balance_after_minor: plan.balanceAfterMinor,
    operation_id: plan.operationId,
    transaction_id: plan.transactionId,
    idempotency_key: plan.request.request_id,
    mutation_id: ledger.mutationId,
    audit_id: ledger.auditId,
    applied_at: appliedAt,
  };
}

export function runEconomyCorrection(options) {
  const mode = options.mode;
  if (mode !== MODES.DRY_RUN && mode !== MODES.APPLY) throw usageError("Mode must be dry_run or apply.");
  const { ticketId, approver } = validateApproval({ ticketId: options.ticketId, approver: options.approver });
  const request = options.request ?? readCorrectionRequest(options.requestPath);
  const requestHash = hashRequest({ request, ticketId, approver });
  const db = openCorrectionDatabase(options.dbPath ?? DEFAULT_DB_PATH, mode);
  try {
    const nowMs = options.nowMs ?? Date.now();
    if (mode === MODES.DRY_RUN) {
      const plan = planCorrection({ db, request, ticketId, approver, requestHash, mode });
      return plan.existing ? plan.result : buildDryRunPlan(plan);
    }
    return withImmediateTransaction(db, () => {
      const plan = planCorrection({ db, request, ticketId, approver, requestHash, mode });
      if (plan.existing) return plan.result;
      const operationId = plan.operationId;
      consumeRateLimit(db, { action: operationId, subject: plan.request.account_id, nowMs });
      const at = isoAt(nowMs);
      const ledger = applyCorrectionDelta({ db, plan, at });
      return buildAppliedResult({ plan, ledger, appliedAt: at });
    });
  } finally {
    db.close();
  }
}

export function main(argv = process.argv.slice(2)) {
  try {
    const options = parseCliArgs(argv);
    const result = runEconomyCorrection({
      dbPath: options.db, requestPath: options.request, ticketId: options.ticket, approver: options.approver, mode: options.mode,
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    const code = error instanceof RuleError ? error.code : "correction_failed";
    const payload = { ok: false, error: { code, message: error?.message ?? "Correction failed.", details: error instanceof RuleError ? error.details : {} } };
    console.error(JSON.stringify(payload, null, 2));
    return USAGE_ERROR_CODES.has(code) ? EXIT_USAGE : EXIT_REFUSED;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
