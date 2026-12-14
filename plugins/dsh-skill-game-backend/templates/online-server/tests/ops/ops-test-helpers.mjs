/** Owns shared temporary-directory, SQLite account and local TLS fixture helpers for the ops test suite. */

import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../server/config.mjs";
import { openDatabase } from "../../server/database.mjs";
import { createAccount } from "../../server/accounts.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
export const TEMPLATE_ROOT = resolve(HERE, "..", "..");
export const RUN_ROOT = resolve(TEMPLATE_ROOT, "..", "..", "..", "..");
export const TEST_TMP_ROOT = join(RUN_ROOT, "tmp", "ops", "tests");
const TLS_DIR = join(RUN_ROOT, "tmp", "ops", "tls");
const TLS_CERT_PATH = join(TLS_DIR, "localhost-cert.pem");
const TLS_KEY_PATH = join(TLS_DIR, "localhost-key.pem");
const TEST_PASSWORD = "OpsTestPassword!123";
const CREDENTIAL_BYTES = 6;
const CERT_DAYS = "2";
const OPENSSL_CANDIDATES = [
  process.env.OPENSSL_BIN,
  "openssl",
  "C:/Program Files/Git/usr/bin/openssl.exe",
  "/usr/bin/openssl",
].filter(Boolean);

export function makeTempDir(prefix) {
  mkdirSync(TEST_TMP_ROOT, { recursive: true });
  return mkdtempSync(join(TEST_TMP_ROOT, `${prefix}-`));
}

export function findOpenSsl() {
  for (const candidate of OPENSSL_CANDIDATES) {
    const probe = spawnSync(candidate, ["version"], { encoding: "utf8" });
    if (!probe.error && probe.status === 0) return candidate;
  }
  return null;
}

export function ensureLocalTlsFixture() {
  if (existsSync(TLS_CERT_PATH) && existsSync(TLS_KEY_PATH)) {
    return { certPath: TLS_CERT_PATH, keyPath: TLS_KEY_PATH, caPath: TLS_CERT_PATH, generated: false };
  }
  const openssl = findOpenSsl();
  if (!openssl) return null;
  mkdirSync(TLS_DIR, { recursive: true });
  const result = spawnSync(openssl, [
    "req", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-keyout", TLS_KEY_PATH, "-out", TLS_CERT_PATH, "-days", CERT_DAYS,
    "-subj", "/CN=localhost",
    "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1",
    "-addext", "basicConstraints=critical,CA:TRUE",
    "-addext", "keyUsage=critical,digitalSignature,keyEncipherment,keyCertSign",
    "-addext", "extendedKeyUsage=serverAuth",
  ], { encoding: "utf8" });
  if (result.status !== 0 || !existsSync(TLS_CERT_PATH) || !existsSync(TLS_KEY_PATH)) return null;
  return { certPath: TLS_CERT_PATH, keyPath: TLS_KEY_PATH, caPath: TLS_CERT_PATH, generated: true };
}

export function createReferenceAccount(prefix, nowMs) {
  const dir = makeTempDir(prefix);
  const dbPath = join(dir, "reference.sqlite");
  const db = openDatabase(dbPath);
  try {
    const config = loadConfig({ dbPath, now: () => nowMs });
    const account = createAccount(db, config, {
      username: `ops_${randomBytes(CREDENTIAL_BYTES).toString("hex")}`,
      password: TEST_PASSWORD,
      displayName: "Ops Test",
    });
    return { dir, dbPath, account, password: TEST_PASSWORD };
  } finally {
    db.close();
  }
}
