/** Owns tests for Ed25519 and HMAC signed approval tickets and the correction wrapper's refusal paths. */

import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createReferenceAccount, makeTempDir } from "./ops-test-helpers.mjs";
import {
  ApprovalError, approvalRequestHash, normalizeApprovalRequest, signApprovalTicket, verifyApprovalTicket,
} from "../../ops/approval-ticket.mjs";
import { loadApprovalVerifierConfig, runApprovedCorrection } from "../../ops/approved-correction.mjs";

const NOW_MS = Date.parse("2026-12-15T01:00:00.000Z");
const ISSUED_AT_MS = NOW_MS - 60_000;
const EXPIRES_AT_MS = NOW_MS + 3_600_000;
const EXPIRED_ISSUED_AT_MS = NOW_MS - 7_200_000;
const EXPIRED_AT_MS = NOW_MS - 3_600_000;
const HOUR_MS = 3_600_000;

function readGoldBalance(dbPath, accountId) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return Number(db.prepare("SELECT balance_minor FROM wallets WHERE account_id = ? AND currency = 'gold'").get(accountId).balance_minor);
  } finally {
    db.close();
  }
}

function countCorrections(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return Number(db.prepare("SELECT COUNT(*) AS count FROM economy_corrections").get().count);
  } finally {
    db.close();
  }
}

function writeJson(dir, name, value) {
  const path = join(dir, name);
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
  return path;
}

function makeRequest(accountId, overrides = {}) {
  return {
    request_id: "corr-test-0001",
    account_id: accountId,
    currency: "gold",
    delta_minor: 200,
    reason: "Approved credit for local signed approval test",
    reverses_request_id: null,
    ...overrides,
  };
}

function makeEd25519Fixture() {
  const { dir, dbPath, account } = createReferenceAccount("approval-ed25519", NOW_MS);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const publicKeyPath = join(dir, "approval-public.pem");
  writeFileSync(publicKeyPath, publicKey.export({ type: "spki", format: "pem" }));
  const env = {
    OPS_APPROVAL_ALG: "ed25519",
    OPS_APPROVAL_KEY_ID: "ops-test-ed25519",
    OPS_APPROVAL_PUBLIC_KEY_FILE: publicKeyPath,
  };
  return { dir, dbPath, account, privateKey, publicKey, env };
}

test("Ed25519 signed ticket gates dry-run, apply, duplicate replay and tamper refusal", () => {
  const fixture = makeEd25519Fixture();
  const request = makeRequest(fixture.account.account_id);
  const requestPath = writeJson(fixture.dir, "request.json", request);
  const ticket = signApprovalTicket({
    alg: "ed25519", kid: "ops-test-ed25519", signingKey: fixture.privateKey, request,
    ticketId: "OPS-TEST-001", issuedAtMs: ISSUED_AT_MS, expiresAtMs: EXPIRES_AT_MS,
  });
  const ticketPath = writeJson(fixture.dir, "ticket.json", ticket);
  const dryRun = runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath, mode: "dry_run", env: fixture.env, nowMs: NOW_MS });
  assert.equal(dryRun.status, "planned");
  assert.deepEqual(dryRun.writes, { currency_mutations: 0, audit_rows: 0, economy_corrections: 0 });
  assert.equal(dryRun.approval_verification.verified, true);
  assert.equal(dryRun.approval_verification.method, "ed25519");
  assert.equal(readGoldBalance(fixture.dbPath, fixture.account.account_id), 0);
  const applied = runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath, mode: "apply", env: fixture.env, nowMs: NOW_MS });
  assert.equal(applied.status, "applied");
  assert.deepEqual(applied.writes, { currency_mutations: 1, audit_rows: 1, economy_corrections: 1 });
  assert.equal(applied.balance_before_minor, 0);
  assert.equal(applied.balance_after_minor, 200);
  assert.equal(applied.approval_verification.key_id, "ops-test-ed25519");
  assert.equal(readGoldBalance(fixture.dbPath, fixture.account.account_id), 200);
  assert.equal(countCorrections(fixture.dbPath), 1);
  const duplicate = runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath, mode: "apply", env: fixture.env, nowMs: NOW_MS });
  assert.equal(duplicate.status, "already_applied");
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.writes, { currency_mutations: 0, audit_rows: 0, economy_corrections: 0 });
  assert.equal(countCorrections(fixture.dbPath), 1);

  const tamperedPath = writeJson(fixture.dir, "request-tampered.json", { ...request, delta_minor: 201 });
  assert.throws(
    () => runApprovedCorrection({ dbPath: fixture.dbPath, requestPath: tamperedPath, ticketPath, mode: "apply", env: fixture.env, nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_request_mismatch",
  );
  assert.equal(readGoldBalance(fixture.dbPath, fixture.account.account_id), 200);
  assert.equal(countCorrections(fixture.dbPath), 1);

  const tamperedTicket = structuredClone(ticket);
  tamperedTicket.payload.ticket_id = "OPS-TEST-999";
  const tamperedTicketPath = writeJson(fixture.dir, "ticket-tampered.json", tamperedTicket);
  assert.throws(
    () => runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath: tamperedTicketPath, mode: "apply", env: fixture.env, nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_signature_invalid",
  );

  const other = generateKeyPairSync("ed25519");
  const wrongKeyTicket = signApprovalTicket({
    alg: "ed25519", kid: "ops-test-ed25519", signingKey: other.privateKey, request,
    ticketId: "OPS-TEST-002", issuedAtMs: ISSUED_AT_MS, expiresAtMs: EXPIRES_AT_MS,
  });
  const wrongKeyPath = writeJson(fixture.dir, "ticket-wrong-key.json", wrongKeyTicket);
  assert.throws(
    () => runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath: wrongKeyPath, mode: "apply", env: fixture.env, nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_signature_invalid",
  );

  const wrongKid = signApprovalTicket({
    alg: "ed25519", kid: "another-key", signingKey: fixture.privateKey, request,
    ticketId: "OPS-TEST-003", issuedAtMs: ISSUED_AT_MS, expiresAtMs: EXPIRES_AT_MS,
  });
  const wrongKidPath = writeJson(fixture.dir, "ticket-wrong-kid.json", wrongKid);
  assert.throws(
    () => runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath: wrongKidPath, mode: "apply", env: fixture.env, nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_key_mismatch",
  );

  assert.throws(
    () => runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath, mode: "apply", env: {}, nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_verifier_unconfigured",
  );
  assert.equal(readGoldBalance(fixture.dbPath, fixture.account.account_id), 200);
  assert.equal(countCorrections(fixture.dbPath), 1);
});

test("expired and overlong approval tickets are refused before any correction write", () => {
  const fixture = makeEd25519Fixture();
  const request = makeRequest(fixture.account.account_id, { request_id: "corr-test-expired" });
  const requestPath = writeJson(fixture.dir, "request-expired.json", request);
  const expired = signApprovalTicket({
    alg: "ed25519", kid: "ops-test-ed25519", signingKey: fixture.privateKey, request,
    ticketId: "OPS-TEST-EXP", issuedAtMs: EXPIRED_ISSUED_AT_MS, expiresAtMs: EXPIRED_AT_MS,
  });
  const expiredPath = writeJson(fixture.dir, "ticket-expired.json", expired);
  assert.throws(
    () => runApprovedCorrection({ dbPath: fixture.dbPath, requestPath, ticketPath: expiredPath, mode: "apply", env: fixture.env, nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_ticket_expired",
  );
  assert.equal(readGoldBalance(fixture.dbPath, fixture.account.account_id), 0);
  assert.equal(countCorrections(fixture.dbPath), 0);
  assert.throws(
    () => signApprovalTicket({
      alg: "ed25519", kid: "ops-test-ed25519", signingKey: fixture.privateKey, request,
      ticketId: "OPS-TEST-LONG", issuedAtMs: NOW_MS, expiresAtMs: NOW_MS + HOUR_MS * 25,
    }),
    (error) => error instanceof ApprovalError && error.code === "approval_ticket_invalid",
  );
  const future = signApprovalTicket({
    alg: "ed25519", kid: "ops-test-ed25519", signingKey: fixture.privateKey, request,
    ticketId: "OPS-TEST-FUTURE", issuedAtMs: NOW_MS + HOUR_MS, expiresAtMs: NOW_MS + HOUR_MS * 2,
  });
  assert.throws(
    () => verifyApprovalTicket({ ticket: future, request, verificationKey: fixture.publicKey, alg: "ed25519", kid: "ops-test-ed25519", nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_ticket_not_yet_valid",
  );
});

test("HMAC-SHA256 approval tickets verify from a key file and reject a wrong key", () => {
  const { dir, dbPath, account } = createReferenceAccount("approval-hmac", NOW_MS);
  const secret = randomBytes(48).toString("hex");
  const keyPath = join(dir, "hmac.key");
  writeFileSync(keyPath, secret, { mode: 0o600 });
  const env = { OPS_APPROVAL_ALG: "hmac-sha256", OPS_APPROVAL_KEY_ID: "ops-test-hmac", OPS_APPROVAL_HMAC_KEY_FILE: keyPath };
  const request = makeRequest(account.account_id, { request_id: "corr-test-hmac-01", delta_minor: 75 });
  const requestPath = writeJson(dir, "request.json", request);
  const ticket = signApprovalTicket({
    alg: "hmac-sha256", kid: "ops-test-hmac", signingKey: secret, request,
    ticketId: "OPS-HMAC-001", issuedAtMs: ISSUED_AT_MS, expiresAtMs: EXPIRES_AT_MS,
  });
  const ticketPath = writeJson(dir, "ticket.json", ticket);
  const config = loadApprovalVerifierConfig(env);
  assert.equal(config.alg, "hmac-sha256");
  assert.equal(JSON.stringify(config).includes(secret), false);
  const dryRun = runApprovedCorrection({ dbPath, requestPath, ticketPath, mode: "dry_run", env, nowMs: NOW_MS });
  assert.equal(dryRun.status, "planned");
  assert.equal(dryRun.approval_verification.method, "hmac-sha256");
  const applied = runApprovedCorrection({ dbPath, requestPath, ticketPath, mode: "apply", env, nowMs: NOW_MS });
  assert.equal(applied.status, "applied");
  assert.equal(applied.balance_after_minor, 75);
  assert.equal(readGoldBalance(dbPath, account.account_id), 75);
  const wrongSecret = randomBytes(48).toString("hex");
  const wrongKeyTicket = signApprovalTicket({
    alg: "hmac-sha256", kid: "ops-test-hmac", signingKey: wrongSecret, request,
    ticketId: "OPS-HMAC-002", issuedAtMs: ISSUED_AT_MS, expiresAtMs: EXPIRES_AT_MS,
  });
  const wrongPath = writeJson(dir, "ticket-wrong.json", wrongKeyTicket);
  assert.throws(
    () => runApprovedCorrection({ dbPath, requestPath, ticketPath: wrongPath, mode: "apply", env, nowMs: NOW_MS }),
    (error) => error instanceof ApprovalError && error.code === "approval_signature_invalid",
  );
  assert.equal(readGoldBalance(dbPath, account.account_id), 75);
  const normalized = normalizeApprovalRequest({ ...request, reason: `  ${request.reason}  `, reverses_request_id: undefined });
  assert.equal(approvalRequestHash(normalized), approvalRequestHash(request));
  assert.throws(
    () => normalizeApprovalRequest({ ...request, price_minor: 1 }),
    (error) => error instanceof ApprovalError && error.code === "request_field_not_allowed",
  );
  const expiryDir = makeTempDir("approval-key-errors");
  const shortKeyPath = join(expiryDir, "short.key");
  writeFileSync(shortKeyPath, "too-short-secret");
  assert.throws(
    () => loadApprovalVerifierConfig({ OPS_APPROVAL_ALG: "hmac-sha256", OPS_APPROVAL_KEY_ID: "k", OPS_APPROVAL_HMAC_KEY_FILE: shortKeyPath }),
    (error) => error instanceof ApprovalError && error.code === "approval_key_invalid",
  );
});
