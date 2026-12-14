/** Owns canonical hashing, password derivation and opaque token helpers used by the reference server. */

import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";

const TOKEN_BYTES = 32;
const PASSWORD_SALT_BYTES = 16;
const SCRYPT_KEY_LENGTH = 64;
const SCRYPT_COST = 16_384;
const SCRYPT_BLOCK_SIZE = 8;
const SCRYPT_PARALLELIZATION = 1;
const PASSWORD_MIN_LENGTH = 10;
const PASSWORD_MAX_LENGTH = 200;

export function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(",")}}`;
}

export function sha256Hex(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function newOpaqueToken() {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

export function newId(prefix) {
  return `${prefix}-${randomUUID()}`;
}

export function hashPassword(password, salt = randomBytes(PASSWORD_SALT_BYTES).toString("hex")) {
  if (typeof password !== "string" || password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
    throw new Error(`Password must contain ${PASSWORD_MIN_LENGTH}-${PASSWORD_MAX_LENGTH} characters.`);
  }
  const derived = scryptSync(password, salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
  });
  return { hash: derived.toString("hex"), salt };
}

export function verifyPassword(password, encoded) {
  if (typeof password !== "string") return false;
  const candidate = scryptSync(password, encoded.salt, SCRYPT_KEY_LENGTH, {
    N: SCRYPT_COST,
    r: SCRYPT_BLOCK_SIZE,
    p: SCRYPT_PARALLELIZATION,
  });
  const expected = Buffer.from(encoded.hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function isoAt(nowMs) {
  return new Date(nowMs).toISOString();
}
