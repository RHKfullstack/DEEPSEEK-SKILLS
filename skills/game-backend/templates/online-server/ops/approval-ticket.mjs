/** Owns signing and verification of request-bound Ed25519 or HMAC-SHA256 correction approval tickets. */

import { createHmac, createPrivateKey, createPublicKey, sign as cryptoSign, timingSafeEqual, verify as cryptoVerify } from "node:crypto";
import { CURRENCY_CODES } from "../core/rules.mjs";
import { canonicalJson, sha256Hex } from "../server/security.mjs";

const TICKET_VERSION = 1;
const APPROVER = "game-operations-lead";
const ALGORITHMS = Object.freeze(["ed25519", "hmac-sha256"]);
export const APPROVAL_ALGORITHMS = ALGORITHMS;
const PAYLOAD_FIELDS = Object.freeze([
  "version", "alg", "kid", "ticket_id", "approver", "request_id", "request_sha256", "issued_at", "expires_at",
]);
const REQUEST_FIELDS = Object.freeze(["request_id", "account_id", "currency", "delta_minor", "reason", "reverses_request_id"]);
const TICKET_ID_PATTERN = /^[A-Za-z0-9._-]{3,64}$/;
const KID_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const REQUEST_ID_PATTERN = /^corr-[A-Za-z0-9._-]{2,67}$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]+$/;
const MIN_HMAC_KEY_BYTES = 32;
const MAX_SIGNATURE_LENGTH = 256;
const MAX_ACCOUNT_ID_LENGTH = 128;
const MIN_REASON_LENGTH = 8;
const MAX_REASON_LENGTH = 500;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const CLOCK_SKEW_MS = 5 * MINUTE_MS;
const MAX_TICKET_LIFETIME_MS = 24 * HOUR_MS;

export class ApprovalError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "ApprovalError";
    this.code = code;
    this.details = details;
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertAllowedKeys(object, { allowed, errorCode, label }) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) throw new ApprovalError(errorCode, `${label} field '${key}' is not accepted.`);
  }
}

export function normalizeApprovalRequest(input) {
  if (!isPlainObject(input)) throw new ApprovalError("invalid_correction_request", "Correction request must be a JSON object.");
  assertAllowedKeys(input, { allowed: REQUEST_FIELDS, errorCode: "request_field_not_allowed", label: "Correction request" });
  if (typeof input.request_id !== "string" || !REQUEST_ID_PATTERN.test(input.request_id)) {
    throw new ApprovalError("invalid_request_id", "request_id must start with corr- and contain only letters, digits, dots, underscores or dashes.");
  }
  if (typeof input.account_id !== "string" || input.account_id.length === 0 || input.account_id.length > MAX_ACCOUNT_ID_LENGTH) {
    throw new ApprovalError("invalid_account_id", "account_id must be a non-empty account identifier.");
  }
  if (!CURRENCY_CODES.includes(input.currency)) throw new ApprovalError("unknown_currency", "currency is not declared by the game.");
  if (!Number.isSafeInteger(input.delta_minor) || input.delta_minor === 0) {
    throw new ApprovalError("invalid_delta_minor", "delta_minor must be a non-zero integer in minor units.");
  }
  const reason = typeof input.reason === "string" ? input.reason.trim() : "";
  if (reason.length < MIN_REASON_LENGTH || reason.length > MAX_REASON_LENGTH) {
    throw new ApprovalError("invalid_reason", `reason must contain ${MIN_REASON_LENGTH}-${MAX_REASON_LENGTH} characters.`);
  }
  const reversesRequestId = input.reverses_request_id ?? null;
  if (reversesRequestId !== null && (typeof reversesRequestId !== "string" || !REQUEST_ID_PATTERN.test(reversesRequestId))) {
    throw new ApprovalError("invalid_reversal_target", "reverses_request_id must be null or another correction request id.");
  }
  return {
    request_id: input.request_id,
    account_id: input.account_id,
    currency: input.currency,
    delta_minor: input.delta_minor,
    reason,
    reverses_request_id: reversesRequestId,
  };
}

export function approvalRequestHash(input) {
  return sha256Hex(canonicalJson(normalizeApprovalRequest(input)));
}

function toIsoTimestamp(value, fieldName) {
  if (!Number.isFinite(value)) throw new ApprovalError("approval_ticket_invalid", `${fieldName} must be a finite epoch millisecond value.`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new ApprovalError("approval_ticket_invalid", `${fieldName} is not a valid timestamp.`);
  return date.toISOString();
}

function assertHmacKey(secret) {
  const key = Buffer.isBuffer(secret) ? secret : Buffer.from(String(secret ?? ""), "utf8");
  if (key.length < MIN_HMAC_KEY_BYTES) throw new ApprovalError("approval_key_invalid", "HMAC signing key must contain at least 32 bytes.");
  return key;
}

export function signApprovalTicket({
  alg,
  kid,
  signingKey,
  request,
  ticketId,
  approver = APPROVER,
  issuedAtMs,
  expiresAtMs,
}) {
  if (!ALGORITHMS.includes(alg)) throw new ApprovalError("approval_algorithm_unsupported", "Approval algorithm must be ed25519 or hmac-sha256.");
  if (typeof kid !== "string" || !KID_PATTERN.test(kid)) throw new ApprovalError("approval_key_invalid", "Key id must match [A-Za-z0-9._-]{1,64}.");
  if (typeof ticketId !== "string" || !TICKET_ID_PATTERN.test(ticketId)) throw new ApprovalError("invalid_ticket", "Ticket id must match [A-Za-z0-9._-]{3,64}.");
  if (approver !== APPROVER) throw new ApprovalError("approver_not_authorized", `The approval ticket approver must be ${APPROVER}.`);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs) || expiresAtMs <= issuedAtMs) {
    throw new ApprovalError("approval_ticket_invalid", "Approval ticket expiry must be later than its issue time.");
  }
  if (expiresAtMs - issuedAtMs > MAX_TICKET_LIFETIME_MS) {
    throw new ApprovalError("approval_ticket_invalid", "Approval ticket lifetime must not exceed 24 hours.");
  }
  const normalizedRequest = normalizeApprovalRequest(request);
  const payload = {
    version: TICKET_VERSION,
    alg,
    kid,
    ticket_id: ticketId,
    approver,
    request_id: normalizedRequest.request_id,
    request_sha256: approvalRequestHash(normalizedRequest),
    issued_at: toIsoTimestamp(issuedAtMs, "issuedAtMs"),
    expires_at: toIsoTimestamp(expiresAtMs, "expiresAtMs"),
  };
  const message = Buffer.from(canonicalJson(payload), "utf8");
  let signature;
  if (alg === "ed25519") {
    const privateKey = typeof signingKey === "string" || Buffer.isBuffer(signingKey) ? createPrivateKey(signingKey) : signingKey;
    if (privateKey?.asymmetricKeyType !== "ed25519") throw new ApprovalError("approval_key_invalid", "Ed25519 signing key has the wrong key type.");
    signature = cryptoSign(null, message, privateKey).toString("base64url");
  } else {
    signature = createHmac("sha256", assertHmacKey(signingKey)).update(message).digest("base64url");
  }
  return { payload, signature };
}

function assertPayloadShape(payload) {
  if (!isPlainObject(payload)) throw new ApprovalError("approval_ticket_invalid", "Approval ticket payload must be a JSON object.");
  assertAllowedKeys(payload, { allowed: PAYLOAD_FIELDS, errorCode: "approval_ticket_invalid", label: "Approval ticket payload" });
  for (const field of PAYLOAD_FIELDS) {
    if (!(field in payload)) throw new ApprovalError("approval_ticket_invalid", `Approval ticket payload is missing '${field}'.`);
  }
  if (payload.version !== TICKET_VERSION) throw new ApprovalError("approval_ticket_version_unsupported", "Approval ticket version is not supported.");
}

function verifySignature({ payload, signature, verificationKey, alg }) {
  if (typeof signature !== "string" || signature.length === 0 || signature.length > MAX_SIGNATURE_LENGTH || !SIGNATURE_PATTERN.test(signature)) {
    throw new ApprovalError("approval_signature_invalid", "Approval ticket signature is missing or malformed.");
  }
  const message = Buffer.from(canonicalJson(payload), "utf8");
  const signatureBytes = Buffer.from(signature, "base64url");
  if (alg === "ed25519") {
    const publicKey = typeof verificationKey === "string" || Buffer.isBuffer(verificationKey)
      ? createPublicKey({ key: verificationKey, format: "pem", type: "spki" })
      : verificationKey;
    if (publicKey?.type !== "public" || publicKey?.asymmetricKeyType !== "ed25519") {
      throw new ApprovalError("approval_key_invalid", "Ed25519 verification key must be a public Ed25519 SPKI key.");
    }
    let isValid = false;
    try {
      isValid = cryptoVerify(null, message, publicKey, signatureBytes);
    } catch {
      isValid = false;
    }
    if (!isValid) throw new ApprovalError("approval_signature_invalid", "Approval ticket signature verification failed.");
    return;
  }
  const expected = createHmac("sha256", assertHmacKey(verificationKey)).update(message).digest();
  if (signatureBytes.length !== expected.length || !timingSafeEqual(signatureBytes, expected)) {
    throw new ApprovalError("approval_signature_invalid", "Approval ticket signature verification failed.");
  }
}

export function verifyApprovalTicket({
  ticket,
  request,
  verificationKey,
  alg,
  kid,
  nowMs = Date.now(),
  maxLifetimeMs = MAX_TICKET_LIFETIME_MS,
  allowedApprover = APPROVER,
}) {
  if (!ALGORITHMS.includes(alg)) throw new ApprovalError("approval_algorithm_unsupported", "Approval algorithm must be ed25519 or hmac-sha256.");
  if (!isPlainObject(ticket)) throw new ApprovalError("approval_ticket_invalid", "Approval ticket must be a JSON object.");
  assertAllowedKeys(ticket, { allowed: ["payload", "signature"], errorCode: "approval_ticket_invalid", label: "Approval ticket" });
  assertPayloadShape(ticket.payload);
  if (ticket.payload.alg !== alg) throw new ApprovalError("approval_algorithm_mismatch", "Approval ticket algorithm does not match the configured verifier.");
  if (typeof kid !== "string" || !KID_PATTERN.test(kid) || ticket.payload.kid !== kid) {
    throw new ApprovalError("approval_key_mismatch", "Approval ticket key id does not match the configured verification key.");
  }
  verifySignature({ payload: ticket.payload, signature: ticket.signature, verificationKey, alg });
  const payload = ticket.payload;
  if (typeof payload.ticket_id !== "string" || !TICKET_ID_PATTERN.test(payload.ticket_id)) {
    throw new ApprovalError("invalid_ticket", "Approval ticket id is malformed.");
  }
  if (payload.approver !== allowedApprover) throw new ApprovalError("approver_not_authorized", "Approval ticket approver is not authorized.");
  const normalizedRequest = normalizeApprovalRequest(request);
  if (payload.request_id !== normalizedRequest.request_id) {
    throw new ApprovalError("approval_request_mismatch", "Approval ticket is bound to a different correction request id.");
  }
  if (typeof payload.request_sha256 !== "string" || !HASH_PATTERN.test(payload.request_sha256)) {
    throw new ApprovalError("approval_ticket_invalid", "Approval ticket request hash is malformed.");
  }
  const computedHash = approvalRequestHash(normalizedRequest);
  if (payload.request_sha256 !== computedHash) {
    throw new ApprovalError("approval_request_mismatch", "Approval ticket is bound to different correction request contents.");
  }
  if (typeof payload.issued_at !== "string" || typeof payload.expires_at !== "string") {
    throw new ApprovalError("approval_ticket_invalid", "Approval ticket timestamps must be ISO strings.");
  }
  const issuedAtMs = Date.parse(payload.issued_at);
  const expiresAtMs = Date.parse(payload.expires_at);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs) || toIsoTimestamp(issuedAtMs, "issued_at") !== payload.issued_at
    || toIsoTimestamp(expiresAtMs, "expires_at") !== payload.expires_at) {
    throw new ApprovalError("approval_ticket_invalid", "Approval ticket timestamps are not canonical ISO-8601 UTC values.");
  }
  if (expiresAtMs <= issuedAtMs || expiresAtMs - issuedAtMs > maxLifetimeMs) {
    throw new ApprovalError("approval_ticket_invalid", "Approval ticket lifetime is outside the configured window.");
  }
  if (!Number.isFinite(nowMs)) throw new ApprovalError("approval_ticket_invalid", "Verification clock must be a finite epoch millisecond value.");
  if (nowMs + CLOCK_SKEW_MS < issuedAtMs) throw new ApprovalError("approval_ticket_not_yet_valid", "Approval ticket is not yet valid.");
  if (nowMs >= expiresAtMs) throw new ApprovalError("approval_ticket_expired", "Approval ticket has expired.");
  return {
    verified: true,
    alg,
    kid,
    ticket_id: payload.ticket_id,
    approver: payload.approver,
    request_id: payload.request_id,
    request_sha256: payload.request_sha256,
    issued_at: payload.issued_at,
    expires_at: payload.expires_at,
  };
}
