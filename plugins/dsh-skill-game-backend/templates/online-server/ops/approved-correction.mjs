/** Owns the signed-ticket gate that loads verifier keys from the environment and delegates approved corrections. */

import { createPublicKey } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { runEconomyCorrection } from "../scripts/economy-correction.mjs";
import {
  APPROVAL_ALGORITHMS, ApprovalError, normalizeApprovalRequest, verifyApprovalTicket,
} from "./approval-ticket.mjs";

const MODE_DRY_RUN = "dry_run";
const MODE_APPLY = "apply";
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const MAX_KEY_FILE_BYTES = 16_384;
const MAX_JSON_FILE_BYTES = 65_536;
const MIN_HMAC_KEY_BYTES = 32;
const KID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const USAGE = "usage: node ops/approved-correction.mjs --db <sqlite> --request <request.json> --ticket <approval-ticket.json> --dry-run|--apply";
const USAGE_CODES = new Set(["usage_error", "approval_file_missing", "database_missing"]);
const ENV = Object.freeze({
  ALG: "OPS_APPROVAL_ALG",
  KEY_ID: "OPS_APPROVAL_KEY_ID",
  PUBLIC_KEY_FILE: "OPS_APPROVAL_PUBLIC_KEY_FILE",
  PUBLIC_KEY_PEM: "OPS_APPROVAL_PUBLIC_KEY_PEM",
  HMAC_KEY_FILE: "OPS_APPROVAL_HMAC_KEY_FILE",
  HMAC_KEY: "OPS_APPROVAL_HMAC_KEY",
});

export function loadApprovalVerifierConfig(env = process.env) {
  const alg = String(env[ENV.ALG] ?? "").trim().toLowerCase();
  const kid = String(env[ENV.KEY_ID] ?? "").trim();
  const missing = [];
  if (!APPROVAL_ALGORITHMS.includes(alg)) missing.push(ENV.ALG);
  if (!KID_PATTERN.test(kid)) missing.push(ENV.KEY_ID);
  if (missing.length > 0) {
    throw new ApprovalError("approval_verifier_unconfigured", `Approval verifier is not configured: set ${missing.join(", ")}.`, { missing });
  }
  if (alg === "ed25519") return loadEd25519Config(env, kid);
  return loadHmacConfig(env, kid);
}

function loadEd25519Config(env, kid) {
  let pem;
  let source;
  if (env[ENV.PUBLIC_KEY_FILE]) {
    pem = readBoundedFile(env[ENV.PUBLIC_KEY_FILE], "OPS_APPROVAL_PUBLIC_KEY_FILE");
    source = "file";
  } else if (env[ENV.PUBLIC_KEY_PEM]) {
    pem = env[ENV.PUBLIC_KEY_PEM];
    source = "env";
  } else {
    throw new ApprovalError("approval_verifier_unconfigured", "Ed25519 verifier requires OPS_APPROVAL_PUBLIC_KEY_FILE or OPS_APPROVAL_PUBLIC_KEY_PEM.", { missing: [ENV.PUBLIC_KEY_FILE] });
  }
  let verificationKey;
  try {
    verificationKey = createPublicKey({ key: pem, format: "pem", type: "spki" });
  } catch {
    throw new ApprovalError("approval_key_invalid", "Configured Ed25519 public key could not be loaded.");
  }
  if (verificationKey.asymmetricKeyType !== "ed25519") {
    throw new ApprovalError("approval_key_invalid", "Configured public key is not an Ed25519 key.");
  }
  return Object.freeze({ alg: "ed25519", kid, verificationKey, source });
}

function loadHmacConfig(env, kid) {
  let secret;
  let source;
  if (env[ENV.HMAC_KEY_FILE]) {
    secret = readBoundedFile(env[ENV.HMAC_KEY_FILE], "OPS_APPROVAL_HMAC_KEY_FILE").trim();
    source = "file";
  } else if (env[ENV.HMAC_KEY]) {
    secret = String(env[ENV.HMAC_KEY]);
    source = "env";
  } else {
    throw new ApprovalError("approval_verifier_unconfigured", "HMAC verifier requires OPS_APPROVAL_HMAC_KEY_FILE or OPS_APPROVAL_HMAC_KEY.", { missing: [ENV.HMAC_KEY_FILE] });
  }
  const verificationKey = Buffer.from(secret, "utf8");
  if (verificationKey.length < MIN_HMAC_KEY_BYTES) {
    throw new ApprovalError("approval_key_invalid", "Configured HMAC verification key must contain at least 32 bytes.");
  }
  return Object.freeze({ alg: "hmac-sha256", kid, verificationKey, source });
}

function readBoundedFile(path, label) {
  const absolutePath = resolve(process.cwd(), String(path));
  if (!existsSync(absolutePath)) throw new ApprovalError("approval_key_unreadable", `${label} file was not found.`);
  let bytes;
  try {
    bytes = readFileSync(absolutePath);
  } catch {
    throw new ApprovalError("approval_key_unreadable", `${label} file could not be read.`);
  }
  if (bytes.byteLength > MAX_KEY_FILE_BYTES) throw new ApprovalError("approval_key_invalid", `${label} file is too large.`);
  return bytes.toString("utf8");
}

function readJsonFile(path, label) {
  const absolutePath = resolve(process.cwd(), String(path));
  if (!existsSync(absolutePath)) throw new ApprovalError("approval_file_missing", `${label} file was not found.`, { file: label });
  let text;
  try {
    const bytes = readFileSync(absolutePath);
    if (bytes.byteLength > MAX_JSON_FILE_BYTES) throw new Error("too_large");
    text = bytes.toString("utf8");
  } catch {
    throw new ApprovalError("approval_file_invalid", `${label} file could not be read.`);
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ApprovalError("approval_file_invalid", `${label} file is not valid JSON.`);
  }
}

export function runApprovedCorrection({
  dbPath,
  requestPath,
  ticketPath,
  mode,
  env = process.env,
  nowMs = Date.now(),
  runCorrection = runEconomyCorrection,
}) {
  if (mode !== MODE_DRY_RUN && mode !== MODE_APPLY) throw new ApprovalError("usage_error", "Mode must be dry_run or apply.");
  const request = normalizeApprovalRequest(readJsonFile(requestPath, "request"));
  const ticket = readJsonFile(ticketPath, "approval_ticket");
  const config = loadApprovalVerifierConfig(env);
  const verified = verifyApprovalTicket({
    ticket,
    request,
    verificationKey: config.verificationKey,
    alg: config.alg,
    kid: config.kid,
    nowMs,
  });
  const result = runCorrection({
    dbPath,
    request,
    ticketId: verified.ticket_id,
    approver: verified.approver,
    mode,
    nowMs,
  });
  return {
    ...result,
    approval_verification: {
      verified: true,
      method: verified.alg,
      key_id: verified.kid,
      ticket_id: verified.ticket_id,
      approver: verified.approver,
      request_id: verified.request_id,
      request_sha256: verified.request_sha256,
      expires_at: verified.expires_at,
    },
  };
}

export function parseApprovedCorrectionArgs(argv) {
  const options = { db: null, request: null, ticket: null, mode: null };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--help") return { help: true };
    if (flag === "--dry-run" || flag === "--apply") {
      if (options.mode !== null) throw new ApprovalError("usage_error", "Pass exactly one of --dry-run or --apply.");
      options.mode = flag === "--dry-run" ? MODE_DRY_RUN : MODE_APPLY;
      continue;
    }
    const value = argv[index + 1];
    if (!["--db", "--request", "--ticket"].includes(flag) || value === undefined) {
      throw new ApprovalError("usage_error", USAGE);
    }
    if (flag === "--db") options.db = value;
    if (flag === "--request") options.request = value;
    if (flag === "--ticket") options.ticket = value;
    index += 1;
  }
  if (!options.db || !options.request || !options.ticket || options.mode === null) {
    throw new ApprovalError("usage_error", `--db, --request, --ticket and one of --dry-run|--apply are required. ${USAGE}`);
  }
  return options;
}

export function main(argv = process.argv.slice(2)) {
  try {
    const options = parseApprovedCorrectionArgs(argv);
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    const result = runApprovedCorrection({
      dbPath: options.db,
      requestPath: options.request,
      ticketPath: options.ticket,
      mode: options.mode,
    });
    console.log(JSON.stringify(result, null, 2));
    return 0;
  } catch (error) {
    const code = error?.code ?? "approved_correction_failed";
    const payload = { ok: false, error: { code, message: error?.message ?? "Approved correction failed." } };
    console.error(JSON.stringify(payload, null, 2));
    return USAGE_CODES.has(code) ? EXIT_USAGE : EXIT_REFUSED;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
