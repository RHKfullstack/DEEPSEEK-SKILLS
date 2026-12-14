/** Owns the operator CLI for offline Ed25519 key generation and request-bound correction ticket issuance. */

import { generateKeyPairSync } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { APPROVAL_ALGORITHMS, ApprovalError, normalizeApprovalRequest, signApprovalTicket } from "./approval-ticket.mjs";

const APPROVER = "game-operations-lead";
const DEFAULT_TTL_MINUTES = 30;
const MIN_TTL_MINUTES = 1;
const MAX_TTL_MINUTES = 1_440;
const MINUTE_MS = 60_000;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const PRIVATE_KEY_MODE = 0o600;
const MAX_JSON_BYTES = 65_536;
const USAGE = [
  "usage:",
  "  node ops/approval-tool.mjs generate-ed25519 --private-key <new.pem> --public-key <new.pem>",
  "  node ops/approval-tool.mjs issue --alg ed25519|hmac-sha256 --kid <id> --request <request.json> --ticket-id <id> --out <new-ticket.json> (--private-key <pem> | --hmac-key-file <file>) [--issued-at <iso>] [--ttl-minutes 30] [--approver game-operations-lead]",
].join("\n");
const USAGE_CODES = new Set(["usage_error", "file_exists", "file_missing"]);

function parseFlags(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--help") return { help: true };
    if (!flag.startsWith("--")) throw new ApprovalError("usage_error", `Unexpected argument '${flag}'. ${USAGE}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new ApprovalError("usage_error", `Flag ${flag} requires a value. ${USAGE}`);
    options[flag.slice(2)] = value;
    index += 1;
  }
  return options;
}

function assertOnlyKeys(options, allowed, command) {
  for (const key of Object.keys(options)) {
    if (!allowed.includes(key)) throw new ApprovalError("usage_error", `Unknown flag --${key} for ${command}. ${USAGE}`);
  }
}

function resolveOutputPath(value, label) {
  if (!value) throw new ApprovalError("usage_error", `--${label} is required. ${USAGE}`);
  const absolutePath = resolve(process.cwd(), value);
  if (existsSync(absolutePath)) throw new ApprovalError("file_exists", `Refusing to overwrite existing ${label} file.`);
  mkdirSync(dirname(absolutePath), { recursive: true });
  return absolutePath;
}

function readJson(path, label) {
  const absolutePath = resolve(process.cwd(), String(path ?? ""));
  if (!path || !existsSync(absolutePath)) throw new ApprovalError("file_missing", `${label} file was not found.`);
  const bytes = readFileSync(absolutePath, { encoding: "utf8" });
  if (Buffer.byteLength(bytes) > MAX_JSON_BYTES) throw new ApprovalError("usage_error", `${label} file is too large.`);
  try {
    return JSON.parse(bytes);
  } catch {
    throw new ApprovalError("usage_error", `${label} file is not valid JSON.`);
  }
}

function generateEd25519(options) {
  assertOnlyKeys(options, ["private-key", "public-key"], "generate-ed25519");
  const privatePath = resolveOutputPath(options["private-key"], "private-key");
  const publicPath = resolveOutputPath(options["public-key"], "public-key");
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  writeFileSync(privatePath, privateKey.export({ type: "pkcs8", format: "pem" }), { flag: "wx", mode: PRIVATE_KEY_MODE });
  writeFileSync(publicPath, publicKey.export({ type: "spki", format: "pem" }), { flag: "wx" });
  return {
    ok: true,
    alg: "ed25519",
    private_key_path: privatePath,
    public_key_path: publicPath,
    key_material_logged: false,
  };
}

function issueTicket(options) {
  assertOnlyKeys(options, ["alg", "kid", "request", "ticket-id", "out", "private-key", "hmac-key-file", "issued-at", "ttl-minutes", "approver"], "issue");
  const alg = options.alg;
  if (!APPROVAL_ALGORITHMS.includes(alg)) throw new ApprovalError("usage_error", "--alg must be ed25519 or hmac-sha256.");
  const kid = options.kid;
  const request = normalizeApprovalRequest(readJson(options.request, "request"));
  const nowMs = options["issued-at"] ? Date.parse(options["issued-at"]) : Date.now();
  if (!Number.isFinite(nowMs)) throw new ApprovalError("usage_error", "--issued-at must be an ISO-8601 timestamp.");
  const ttlMinutes = options["ttl-minutes"] === undefined ? DEFAULT_TTL_MINUTES : Number(options["ttl-minutes"]);
  if (!Number.isInteger(ttlMinutes) || ttlMinutes < MIN_TTL_MINUTES || ttlMinutes > MAX_TTL_MINUTES) {
    throw new ApprovalError("usage_error", `--ttl-minutes must be an integer from ${MIN_TTL_MINUTES} to ${MAX_TTL_MINUTES}.`);
  }
  const expiresAtMs = nowMs + ttlMinutes * MINUTE_MS;
  let signingKey;
  if (alg === "ed25519") {
    if (!options["private-key"]) throw new ApprovalError("usage_error", "Ed25519 issuance requires --private-key.");
    const keyPath = resolve(process.cwd(), options["private-key"]);
    if (!existsSync(keyPath)) throw new ApprovalError("file_missing", "Ed25519 private key file was not found.");
    signingKey = readFileSync(keyPath, "utf8");
  } else {
    if (!options["hmac-key-file"]) throw new ApprovalError("usage_error", "HMAC issuance requires --hmac-key-file.");
    const keyPath = resolve(process.cwd(), options["hmac-key-file"]);
    if (!existsSync(keyPath)) throw new ApprovalError("file_missing", "HMAC key file was not found.");
    signingKey = readFileSync(keyPath, "utf8").trim();
  }
  const ticket = signApprovalTicket({
    alg,
    kid,
    signingKey,
    request,
    ticketId: options["ticket-id"],
    approver: options.approver ?? APPROVER,
    issuedAtMs: nowMs,
    expiresAtMs,
  });
  const outPath = resolveOutputPath(options.out, "ticket output");
  writeFileSync(outPath, `${JSON.stringify(ticket, null, 2)}\n`, { flag: "wx" });
  return {
    ok: true,
    alg,
    kid,
    ticket_id: ticket.payload.ticket_id,
    request_id: ticket.payload.request_id,
    request_sha256: ticket.payload.request_sha256,
    issued_at: ticket.payload.issued_at,
    expires_at: ticket.payload.expires_at,
    ticket_path: outPath,
    key_material_logged: false,
  };
}

export function runApprovalTool(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "help") {
    console.log(USAGE);
    return 0;
  }
  const parsed = parseFlags(rest);
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  let result;
  if (command === "generate-ed25519") result = generateEd25519(parsed);
  else if (command === "issue") result = issueTicket(parsed);
  else throw new ApprovalError("usage_error", `Unknown command '${command}'. ${USAGE}`);
  console.log(JSON.stringify(result, null, 2));
  return 0;
}

export function main(argv = process.argv.slice(2)) {
  try {
    return runApprovalTool(argv);
  } catch (error) {
    const code = error?.code ?? "approval_tool_failed";
    console.error(JSON.stringify({ ok: false, error: { code, message: error?.message ?? "Approval tool failed." } }, null, 2));
    return USAGE_CODES.has(code) ? EXIT_USAGE : EXIT_REFUSED;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
