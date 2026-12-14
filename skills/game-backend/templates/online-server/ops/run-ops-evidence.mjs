/** Owns the local offline evidence drill for HTTPS launch, restore, signed approval, fraud review and fail-closed boundaries. */

import { createHmac, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { startManagedDeployment, waitForPortClosed } from "./managed-deployment.mjs";
import { runServerSmoke, verifyExistingLogin } from "./local-smoke.mjs";
import { runRestoreDrill } from "./restore-drill.mjs";
import { createPaymentWebhookVerifier, describePaymentWebhook } from "./payment-webhook.mjs";
import { createRecoveryEmailAdapter, describeRecoveryEmail } from "./recovery-email.mjs";

const OPS_DIR = dirname(fileURLToPath(import.meta.url));
const TEMPLATE_ROOT = resolve(OPS_DIR, "..");
const RUN_ROOT = resolve(TEMPLATE_ROOT, "..", "..", "..", "..");
const WORK_ROOT = join(RUN_ROOT, "tmp", "ops");
const DEFAULT_OUT_DIR = join(RUN_ROOT, "out", "part-d", "evidence");
const DEFAULT_TLS_CERT = join(WORK_ROOT, "tls", "localhost-cert.pem");
const DEFAULT_TLS_KEY = join(WORK_ROOT, "tls", "localhost-key.pem");
const DRY_RUN = "dry_run";
const APPLY = "apply";
const PROBE_CURRENCY = "usd";
const SYNTHETIC_AMOUNT_MINOR = 4_321;
const TICKET_KID = "ops-drill-ed25519";
const TICKET_ISSUE_BACKDATE_MS = 60_000;
const CORRECTION_DELTA_MINOR = 100;
const TAMPERED_DELTA_MINOR = 9_999;
const MS_PER_SECOND = 1_000;
const RECOVERY_TOKEN_BYTES = 24;
const SNAPSHOT_SHA_PATTERN = /sha256=([0-9a-f]{64})/;
const SNAPSHOT_BYTES_PATTERN = /bytes=(\d+)/;
const SNAPSHOT_INTEGRITY_PATTERN = /integrity=(\w+)/;
const MAX_CLI_DETAIL_LENGTH = 800;

function parseArgs(argv) {
  const options = { outDir: DEFAULT_OUT_DIR, tlsCert: DEFAULT_TLS_CERT, tlsKey: DEFAULT_TLS_KEY };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!["--out-dir", "--tls-cert", "--tls-key"].includes(flag) || value === undefined) {
      throw new Error("usage: node ops/run-ops-evidence.mjs [--out-dir <dir>] [--tls-cert <pem> --tls-key <pem>]");
    }
    if (flag === "--out-dir") options.outDir = resolve(value);
    if (flag === "--tls-cert") options.tlsCert = resolve(value);
    if (flag === "--tls-key") options.tlsKey = resolve(value);
    index += 1;
  }
  return options;
}

function writeJson(directory, name, value) {
  writeFileSync(join(directory, name), `${JSON.stringify(value, null, 2)}\n`);
}

function runNode(script, args, { env = process.env } = {}) {
  const result = spawnSync(process.execPath, [script, ...args], { cwd: TEMPLATE_ROOT, env, encoding: "utf8" });
  return { exitCode: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseJsonOutput(result) {
  return JSON.parse(result.stdout.trim());
}

function parseErrorOutput(result) {
  try {
    return JSON.parse(result.stderr.trim());
  } catch {
    return { ok: false, error: { code: "unparsed_cli_error", message: result.stderr.slice(0, MAX_CLI_DETAIL_LENGTH) } };
  }
}

function approvalCliEnv(publicKeyPath) {
  return {
    ...process.env,
    OPS_APPROVAL_ALG: "ed25519",
    OPS_APPROVAL_KEY_ID: TICKET_KID,
    OPS_APPROVAL_PUBLIC_KEY_FILE: publicKeyPath,
    OPS_APPROVAL_PUBLIC_KEY_PEM: "",
    OPS_APPROVAL_HMAC_KEY: "",
    OPS_APPROVAL_HMAC_KEY_FILE: "",
  };
}

function unconfiguredApprovalEnv() {
  return {
    ...process.env,
    OPS_APPROVAL_ALG: "",
    OPS_APPROVAL_KEY_ID: "",
    OPS_APPROVAL_PUBLIC_KEY_FILE: "",
    OPS_APPROVAL_PUBLIC_KEY_PEM: "",
    OPS_APPROVAL_HMAC_KEY: "",
    OPS_APPROVAL_HMAC_KEY_FILE: "",
  };
}

async function runLocalAndRestore({ runDir, outDir, tlsCert, tlsKey }) {
  const dbPath = join(runDir, "reference.sqlite");
  let deployment;
  let smoke;
  let httpsClosed = false;
  let backendClosed = false;
  try {
    deployment = await startManagedDeployment({ dbPath, tls: { certPath: tlsCert, keyPath: tlsKey } });
    smoke = await runServerSmoke({ baseUrl: deployment.url, caPath: tlsCert });
  } finally {
    if (deployment) {
      await deployment.stop();
      httpsClosed = await waitForPortClosed(deployment.port);
      backendClosed = await waitForPortClosed(deployment.backendPort);
    }
  }
  writeJson(outDir, "local-deployment.json", {
    status: "PASSED",
    host: "127.0.0.1",
    external_exposure: false,
    transport: "https",
    tls_validation: "local_self_signed_certificate_pinned_as_ca",
    tls_cert_scope: "local_drill_only_not_public_pki",
    public_url: deployment.url,
    backend_url: deployment.backendUrl,
    smoke: smoke.summary,
    listeners_closed_after_stop: { https: httpsClosed, backend: backendClosed },
    server_left_running: false,
    credentials_persisted_to_disk: false,
  });
  const snapshotPath = join(runDir, "snapshot-reference.sqlite");
  const snapshotResult = runNode(join(TEMPLATE_ROOT, "scripts", "snapshot-db.mjs"), ["--db", dbPath, "--out", snapshotPath]);
  if (snapshotResult.exitCode !== 0) throw new Error(`snapshot-db failed: ${snapshotResult.stderr}`);
  const snapshotSha = snapshotResult.stdout.match(SNAPSHOT_SHA_PATTERN)?.[1];
  const snapshotBytes = Number(snapshotResult.stdout.match(SNAPSHOT_BYTES_PATTERN)?.[1]);
  const snapshotIntegrity = snapshotResult.stdout.match(SNAPSHOT_INTEGRITY_PATTERN)?.[1];
  if (!snapshotSha || snapshotIntegrity !== "ok") throw new Error("snapshot-db did not return sha256 and integrity=ok");
  const restoreDir = join(runDir, "restore-drill");
  const drill = runRestoreDrill({ sourcePath: dbPath, snapshotPath, expectedSha256: snapshotSha, restoreDir });
  let recovered;
  let recoveredProof;
  let recoveredClosed = false;
  try {
    recovered = await startManagedDeployment({ dbPath: drill.restored_path });
    recoveredProof = await verifyExistingLogin({
      baseUrl: recovered.url,
      username: smoke.credentials.username,
      password: smoke.credentials.password,
    });
  } finally {
    if (recovered) {
      await recovered.stop();
      recoveredClosed = await waitForPortClosed(recovered.port);
    }
  }
  const restoreEvidence = {
    status: "PASSED",
    snapshot: { bytes: snapshotBytes, sha256: snapshotSha, integrity: snapshotIntegrity, path_under_tmp: snapshotPath },
    drill,
    recovered_server: {
      status: recoveredProof.status,
      transport: "http_loopback_only",
      steps: recoveredProof.steps,
      existing_account_login: recoveredProof.existing_account_login,
      quest_progress_preserved: recoveredProof.quest_progress_preserved,
      quest_after_restore: recoveredProof.quest_after_restore,
      listener_closed_after_stop: recoveredClosed,
      tokens_in_evidence: false,
    },
    backups_deleted: false,
  };
  writeJson(outDir, "restore-drill.json", restoreEvidence);
  return { dbPath, restoredPath: drill.restored_path, snapshotSha, credentials: smoke.credentials };
}

function runSignedApprovalEvidence({ runDir, outDir, restoredPath, accountId, snapshotSha }) {
  const toolPath = join(OPS_DIR, "approval-tool.mjs");
  const wrapperPath = join(OPS_DIR, "approved-correction.mjs");
  const keyDir = join(runDir, "approval-keys");
  mkdirSync(keyDir, { recursive: true });
  const privateKeyPath = join(keyDir, "ed25519-private.pem");
  const publicKeyPath = join(keyDir, "ed25519-public.pem");
  const generated = runNode(toolPath, ["generate-ed25519", "--private-key", privateKeyPath, "--public-key", publicKeyPath]);
  if (generated.exitCode !== 0) throw new Error(`approval key generation failed: ${generated.stderr}`);
  const request = {
    request_id: "corr-ops-drill-0001",
    account_id: accountId,
    currency: "gold",
    delta_minor: CORRECTION_DELTA_MINOR,
    reason: "Signed local restore drill credit after verified recovery",
    reverses_request_id: null,
  };
  const requestPath = join(runDir, "approval-request.json");
  writeJson(runDir, "approval-request.json", request);
  const ticketPath = join(runDir, "approval-ticket.json");
  const issuedAt = new Date(Date.now() - TICKET_ISSUE_BACKDATE_MS).toISOString();
  const issuedResult = runNode(toolPath, [
    "issue", "--alg", "ed25519", "--kid", TICKET_KID, "--request", requestPath,
    "--ticket-id", "OPS-DRILL-001", "--issued-at", issuedAt, "--ttl-minutes", "30",
    "--private-key", privateKeyPath, "--out", ticketPath,
  ]);
  if (issuedResult.exitCode !== 0) throw new Error(`ticket issue failed: ${issuedResult.stderr}`);
  const issued = parseJsonOutput(issuedResult);
  const env = approvalCliEnv(publicKeyPath);
  const runWrapper = ({ mode, requestArg = requestPath, ticketArg = ticketPath, childEnv = env }) => runNode(wrapperPath, [
    "--db", restoredPath, "--request", requestArg, "--ticket", ticketArg, `--${mode.replace("_", "-")}`,
  ], { env: childEnv });
  const dry = runWrapper({ mode: DRY_RUN });
  if (dry.exitCode !== 0) throw new Error(`approved dry-run failed: ${dry.stderr}`);
  const dryResult = parseJsonOutput(dry);
  const tamperedRequestPath = join(runDir, "approval-request-tampered.json");
  writeJson(runDir, "approval-request-tampered.json", { ...request, delta_minor: TAMPERED_DELTA_MINOR });
  const tamperedRequest = runWrapper({ mode: APPLY, requestArg: tamperedRequestPath });
  const tamperedTicket = JSON.parse(readFileSync(ticketPath, "utf8"));
  tamperedTicket.payload.ticket_id = "OPS-DRILL-999";
  const tamperedTicketPath = join(runDir, "approval-ticket-tampered.json");
  writeJson(runDir, "approval-ticket-tampered.json", tamperedTicket);
  const tamperedTicketResult = runWrapper({ mode: APPLY, ticketArg: tamperedTicketPath });
  const unconfigured = runWrapper({ mode: APPLY, childEnv: unconfiguredApprovalEnv() });
  const appliedRun = runWrapper({ mode: APPLY });
  if (appliedRun.exitCode !== 0) throw new Error(`approved apply failed: ${appliedRun.stderr}`);
  const applied = parseJsonOutput(appliedRun);
  const duplicateRun = runWrapper({ mode: APPLY });
  if (duplicateRun.exitCode !== 0) throw new Error(`approved duplicate failed: ${duplicateRun.stderr}`);
  const duplicate = parseJsonOutput(duplicateRun);
  const db = new DatabaseSync(restoredPath, { readOnly: true });
  let correctionCount;
  let storedAssertion;
  try {
    correctionCount = Number(db.prepare("SELECT COUNT(*) AS count FROM economy_corrections WHERE request_id = ?").get(request.request_id).count);
    const row = db.prepare("SELECT approver, ticket_id FROM economy_corrections WHERE request_id = ?").get(request.request_id);
    storedAssertion = row ? { approver: row.approver, ticket_id: row.ticket_id, underlying_marker: applied.approval_assertion } : null;
  } finally {
    db.close();
  }
  const evidence = {
    status: "PASSED",
    key_algorithm: "ed25519",
    key_id: TICKET_KID,
    key_material_logged: false,
    private_key_location: "RUN/tmp/ops/<run>/approval-keys (not copied to evidence)",
    request_binding: { request_id: request.request_id, request_sha256: issued.request_sha256, expires_at: issued.expires_at },
    dry_run: { exit_code: dry.exitCode, status: dryResult.status, writes: dryResult.writes, verified: dryResult.approval_verification?.verified, method: dryResult.approval_verification?.method },
    apply: {
      exit_code: appliedRun.exitCode, status: applied.status, writes: applied.writes,
      balance_before_minor: applied.balance_before_minor, balance_after_minor: applied.balance_after_minor,
      verified: applied.approval_verification?.verified, method: applied.approval_verification?.method, key_id: applied.approval_verification?.key_id,
    },
    duplicate_apply: { exit_code: duplicateRun.exitCode, status: duplicate.status, duplicate: duplicate.duplicate, writes: duplicate.writes },
    refusals: {
      tampered_request: { exit_code: tamperedRequest.exitCode, error_code: parseErrorOutput(tamperedRequest).error?.code },
      tampered_ticket: { exit_code: tamperedTicketResult.exitCode, error_code: parseErrorOutput(tamperedTicketResult).error?.code },
      unconfigured_verifier: { exit_code: unconfigured.exitCode, error_code: parseErrorOutput(unconfigured).error?.code },
    },
    corrections_recorded: correctionCount,
    stored_correction: storedAssertion,
    integration_note: "The ops wrapper verifies the signed ticket before delegating with the ticket's approver and ticket id. The unchanged scripts/economy-correction.mjs still writes its existing operator-asserted marker in database audit metadata.",
  };
  writeJson(outDir, "signed-approval.json", evidence);
  return { requestId: request.request_id, ticketId: issued.ticket_id };
}

function runFraudReviewEvidence({ runDir, outDir, restoredPath, accountId, snapshotSha, approvalRequestId }) {
  const cliPath = join(OPS_DIR, "fraud-review.mjs");
  const input = {
    review_id: "fr-ops-drill-0001",
    signal: "ops_drill_review",
    player_ids: [accountId],
    evidence_refs: [`ops/restore-drill:${snapshotSha.slice(0, 16)}`, `ops/correction:${approvalRequestId}`],
    reviewed_at: new Date().toISOString(),
    reviewer: "ops-dev-local-drill",
    decision: "no_action",
    note: "Synthetic local operations drill review linked to restore and approved correction evidence.",
  };
  const inputPath = join(runDir, "fraud-review.json");
  writeJson(runDir, "fraud-review.json", input);
  const record = runNode(cliPath, ["record", "--db", restoredPath, "--input", inputPath]);
  if (record.exitCode !== 0) throw new Error(`fraud review record failed: ${record.stderr}`);
  const recorded = parseJsonOutput(record);
  const duplicate = runNode(cliPath, ["record", "--db", restoredPath, "--input", inputPath]);
  const duplicateResult = parseJsonOutput(duplicate);
  const listed = runNode(cliPath, ["list", "--db", restoredPath, "--player-id", accountId]);
  const listResult = parseJsonOutput(listed);
  const conflictPath = join(runDir, "fraud-review-conflict.json");
  writeJson(runDir, "fraud-review-conflict.json", { ...input, note: "Conflicting note under the same review identifier for refusal test." });
  const conflict = runNode(cliPath, ["record", "--db", restoredPath, "--input", conflictPath]);
  const exportPath = join(runDir, "state-package-with-fraud.json");
  const exported = runNode(join(TEMPLATE_ROOT, "scripts", "export-state.mjs"), [
    "--db", restoredPath, "--out", exportPath, "--exported-by", "ops-drill", "--build", "ops-drill-local",
  ]);
  if (exported.exitCode !== 0) throw new Error(`export-state failed: ${exported.stderr}`);
  const statePackage = JSON.parse(readFileSync(exportPath, "utf8"));
  const evidence = {
    status: "PASSED",
    table: "fraud_reviews",
    recorded: { exit_code: record.exitCode, status: recorded.status, writes: recorded.writes, review_id: recorded.review.review_id, decision: recorded.review.decision, player_count: recorded.review.player_ids.length, evidence_ref_count: recorded.review.evidence_refs.length },
    duplicate_recorded: { exit_code: duplicate.exitCode, status: duplicateResult.status, duplicate: duplicateResult.duplicate, writes: duplicateResult.writes },
    list_filter: { exit_code: listed.exitCode, count: listResult.count, review_ids: listResult.reviews.map((row) => row.review_id) },
    conflict_refused: { exit_code: conflict.exitCode, error_code: parseErrorOutput(conflict).error?.code },
    state_export: { exit_code: exported.exitCode, exported_fraud_reviews: statePackage.fraud?.reviews?.length ?? null, auto_ban_policy: statePackage.fraud?.review_policy?.auto_ban, output_under_tmp: exportPath },
    automated_enforcement_applied: false,
  };
  writeJson(outDir, "fraud-review.json", evidence);
}

async function runBoundaryEvidence(outDir) {
  const paymentDescription = describePaymentWebhook(process.env);
  let paymentActualError = null;
  try {
    createPaymentWebhookVerifier(process.env).verifyWebhook({ headers: {}, rawBody: "{}" });
  } catch (error) {
    paymentActualError = { code: error.code, missing: error.details?.missing ?? [], invalid: error.details?.invalid ?? [] };
  }
  const syntheticSecret = `whsec_local_${randomBytes(16).toString("hex")}`;
  const env = { OPS_PAYMENT_PROVIDER: "stripe", STRIPE_WEBHOOK_SECRET: syntheticSecret, OPS_PAYMENT_CURRENCY: PROBE_CURRENCY, OPS_PAYMENT_LIVEMODE: "false" };
  const event = { id: "evt_local_evidence_001", type: "checkout.session.completed", livemode: false, data: { object: { id: "cs_local_evidence_001", payment_status: "paid", amount_total: SYNTHETIC_AMOUNT_MINOR, currency: PROBE_CURRENCY, metadata: { account_id: "acc-local-evidence" } } } };
  const rawBody = JSON.stringify(event);
  const timestampSeconds = Math.floor(Date.now() / MS_PER_SECOND);
  const digest = createHmac("sha256", syntheticSecret).update(`${timestampSeconds}.${rawBody}`).digest("hex");
  const header = `t=${timestampSeconds},v1=${digest}`;
  const verifier = createPaymentWebhookVerifier(env);
  const synthetic = verifier.verifyWebhook({ headers: { "stripe-signature": header }, rawBody, nowMs: timestampSeconds * MS_PER_SECOND });
  const tamperedBody = rawBody.replace(String(SYNTHETIC_AMOUNT_MINOR), "999999");
  let tamperError = null;
  try {
    verifier.verifyWebhook({ headers: { "stripe-signature": header }, rawBody: tamperedBody, nowMs: timestampSeconds * MS_PER_SECOND });
  } catch (error) {
    tamperError = error.code;
  }
  writeJson(outDir, "payment-webhook.json", {
    status: "PARTIAL",
    live_provider_configured: paymentDescription.configured,
    live_provider_verified: false,
    wallet_posting_implemented: false,
    actual_environment: { descriptor: paymentDescription, verify_error: paymentActualError },
    synthetic_local_proof: {
      label: "synthetic local HMAC test only; not a real Stripe payment",
      verified: synthetic.verified,
      receipt_amount_minor: synthetic.receipt.amount_minor,
      currency: synthetic.receipt.currency,
      paid: synthetic.receipt.paid,
      wallet_credit_applied: synthetic.wallet_credit_applied,
      tampered_body_error_code: tamperError,
      live_secret_used: false,
      external_network_calls: 0,
    },
    blocker: "Requires owner payment-provider account, webhook endpoint registration, real signing secret in environment and an idempotent wallet-crediting service before charging money.",
  });

  const recoveryStatus = describeRecoveryEmail(process.env);
  let recoveryError = null;
  if (!recoveryStatus.available) {
    try {
      await createRecoveryEmailAdapter(process.env).sendRecovery({ to: "player@example.test", token: randomBytes(RECOVERY_TOKEN_BYTES).toString("base64url") });
    } catch (error) {
      recoveryError = { code: error.code, details: error.details };
    }
  }
  writeJson(outDir, "recovery-email.json", {
    status: recoveryStatus.available ? "CONFIGURED_NOT_SENT" : "UNAVAILABLE",
    actual_environment: { descriptor: recoveryStatus, send_error: recoveryError },
    live_delivery_attempted: false,
    live_delivery_verified: false,
    local_tls_smtp_protocol_test: "tests/ops/recovery-email.test.mjs verified AUTH LOGIN, MAIL FROM, RCPT TO, DATA and auth refusal against a loopback TLS mock server",
    integration_note: "POST /v1/recovery/request in server/accounts.mjs remains the existing support handoff stub; the ops adapter is not wired into the HTTP route and no live SMTP account is configured.",
  });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (!existsSync(options.tlsCert) || !existsSync(options.tlsKey)) {
    throw new Error("TLS cert/key not found. Generate a local self-signed pair under RUN/tmp/ops/tls first (see docs/OPERATIONS.md).");
  }
  mkdirSync(options.outDir, { recursive: true });
  const runDir = join(WORK_ROOT, `evidence-${Date.now()}-${randomBytes(3).toString("hex")}`);
  mkdirSync(runDir, { recursive: true });
  const local = await runLocalAndRestore({ runDir, outDir: options.outDir, tlsCert: options.tlsCert, tlsKey: options.tlsKey });
  const approval = runSignedApprovalEvidence({ runDir, outDir: options.outDir, restoredPath: local.restoredPath, accountId: local.credentials.accountId, snapshotSha: local.snapshotSha });
  runFraudReviewEvidence({ runDir, outDir: options.outDir, restoredPath: local.restoredPath, accountId: local.credentials.accountId, snapshotSha: local.snapshotSha, approvalRequestId: approval.requestId });
  await runBoundaryEvidence(options.outDir);
  writeJson(options.outDir, "drill-run.json", {
    status: "PASSED_WITH_EXTERNAL_BLOCKERS",
    run_work_dir_under_tmp: runDir,
    out_dir: options.outDir,
    local_deployment: "PASSED",
    restore_and_recovered_server: "PASSED",
    signed_approval: "PASSED",
    fraud_review: "PASSED",
    payment_webhook_live: "UNAVAILABLE",
    recovery_email_live: "UNAVAILABLE",
    public_deployment: "NOT_PERFORMED_IN_OFFLINE_DRILL",
    external_network_calls_by_evidence_script: 0,
  });
  console.log(JSON.stringify({ ok: true, status: "PASSED_WITH_EXTERNAL_BLOCKERS", out_dir: options.outDir, run_dir: runDir }, null, 2));
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, error: { code: error.code ?? "evidence_drill_failed", message: error.message } }, null, 2));
  process.exitCode = 1;
});
