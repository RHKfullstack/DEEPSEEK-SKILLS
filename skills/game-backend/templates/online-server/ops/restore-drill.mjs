/** Owns the backup restore drill that verifies snapshot hashes, restores a fresh copy and compares full table digests. */

import { createHash } from "node:crypto";
import { constants as fsConstants, copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const BUSY_TIMEOUT_MS = 5_000;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const USAGE_CODES = new Set(["usage_error", "source_missing", "snapshot_missing", "restore_dir_exists"]);
const USAGE = "usage: node ops/restore-drill.mjs --source <sqlite> --snapshot <sqlite> --expected-sha256 <hex> --restore-dir <new-dir> [--skip-source-compare]";

export class RestoreDrillError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = "RestoreDrillError";
    this.code = code;
    this.details = details;
  }
}

function sha256File(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function normalizeValue(value) {
  if (value instanceof Uint8Array) return { blob_base64: Buffer.from(value).toString("base64") };
  return value;
}

function normalizeRow(row) {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, normalizeValue(value)]));
}

function collectTableStats(db) {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
  const stats = {};
  for (const name of names) {
    const quoted = `"${name.replaceAll('"', '""')}"`;
    const rows = db.prepare(`SELECT * FROM ${quoted}`).all().map((row) => JSON.stringify(normalizeRow(row))).sort();
    const digest = createHash("sha256").update(rows.join("\n")).digest("hex");
    stats[name] = { rows: rows.length, sha256: digest };
  }
  return stats;
}

function inspectDatabase(dbPath, label) {
  let db;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
    const integrityRows = db.prepare("PRAGMA integrity_check").all().map((row) => String(Object.values(row)[0]));
    if (integrityRows.length !== 1 || integrityRows[0] !== "ok") {
      throw new RestoreDrillError("integrity_check_failed", `${label} SQLite integrity_check did not return ok.`, { database: label, results: integrityRows });
    }
    const foreignKeyRows = db.prepare("PRAGMA foreign_key_check").all();
    if (foreignKeyRows.length !== 0) {
      throw new RestoreDrillError("foreign_key_check_failed", `${label} SQLite foreign_key_check reported violations.`, { database: label, violations: foreignKeyRows.length });
    }
    return { integrity: "ok", foreignKeyViolations: 0, stats: collectTableStats(db) };
  } catch (error) {
    if (error instanceof RestoreDrillError) throw error;
    throw new RestoreDrillError("sqlite_inspection_failed", `${label} database could not be inspected: ${error.message}`, { database: label });
  } finally {
    if (db) db.close();
  }
}

function statsEqual(left, right) {
  const leftNames = Object.keys(left).sort();
  const rightNames = Object.keys(right).sort();
  if (leftNames.length !== rightNames.length || leftNames.some((name, index) => name !== rightNames[index])) return false;
  return leftNames.every((name) => left[name].rows === right[name].rows && left[name].sha256 === right[name].sha256);
}

export function runRestoreDrill({ sourcePath, snapshotPath, expectedSha256, restoreDir, compareSource = true }) {
  if (typeof expectedSha256 !== "string" || !HASH_PATTERN.test(expectedSha256)) {
    throw new RestoreDrillError("usage_error", "--expected-sha256 must be a 64-character lowercase hex digest.");
  }
  const sourceAbsolute = resolve(process.cwd(), String(sourcePath ?? ""));
  const snapshotAbsolute = resolve(process.cwd(), String(snapshotPath ?? ""));
  const restoreAbsolute = resolve(process.cwd(), String(restoreDir ?? ""));
  if (!sourcePath || !existsSync(sourceAbsolute)) throw new RestoreDrillError("source_missing", "Source database was not found.");
  if (!snapshotPath || !existsSync(snapshotAbsolute)) throw new RestoreDrillError("snapshot_missing", "Snapshot database was not found.");
  if (!restoreDir) throw new RestoreDrillError("usage_error", "--restore-dir is required.");
  if (existsSync(restoreAbsolute)) throw new RestoreDrillError("restore_dir_exists", "Restore directory already exists; refusing to overwrite.");
  const snapshotSha256 = sha256File(snapshotAbsolute);
  if (snapshotSha256 !== expectedSha256) {
    throw new RestoreDrillError("snapshot_hash_mismatch", "Snapshot sha256 does not match the recorded snapshot receipt.", {
      expected_sha256: expectedSha256,
      actual_sha256: snapshotSha256,
    });
  }
  mkdirSync(dirname(restoreAbsolute), { recursive: true });
  mkdirSync(restoreAbsolute, { recursive: false });
  const restoredPath = resolve(restoreAbsolute, "restored.sqlite");
  copyFileSync(snapshotAbsolute, restoredPath, fsConstants.COPYFILE_EXCL);
  const restoredSha256 = sha256File(restoredPath);
  if (restoredSha256 !== snapshotSha256) {
    throw new RestoreDrillError("restored_hash_mismatch", "Restored copy sha256 does not match the snapshot.", {
      snapshot_sha256: snapshotSha256,
      restored_sha256: restoredSha256,
    });
  }
  const restored = inspectDatabase(restoredPath, "restored");
  const snapshot = inspectDatabase(snapshotAbsolute, "snapshot");
  if (!statsEqual(restored.stats, snapshot.stats)) {
    throw new RestoreDrillError("restored_content_mismatch", "Restored table counts or content digests differ from the snapshot.");
  }
  let source = null;
  if (compareSource) {
    source = inspectDatabase(sourceAbsolute, "source");
    if (!statsEqual(restored.stats, source.stats)) {
      throw new RestoreDrillError("source_snapshot_mismatch", "Source table counts or content digests differ from the snapshot; quiesce writes or skip source comparison for online snapshots.");
    }
  }
  const tableCounts = Object.fromEntries(Object.entries(restored.stats).map(([name, stat]) => [name, stat.rows]));
  const totalRows = Object.values(restored.stats).reduce((sum, stat) => sum + stat.rows, 0);
  return {
    ok: true,
    status: "PASSED",
    expected_sha256: expectedSha256,
    snapshot_sha256: snapshotSha256,
    restored_sha256: restoredSha256,
    restored_path: restoredPath,
    bytes: statSync(restoredPath).size,
    integrity: restored.integrity,
    foreign_key_violations: restored.foreignKeyViolations,
    tables_compared: Object.keys(restored.stats).length,
    table_row_counts: tableCounts,
    total_rows: totalRows,
    row_counts_match: true,
    content_digests_match: true,
    source_compared: compareSource,
  };
}

export function parseRestoreArgs(argv) {
  const options = { source: null, snapshot: null, expectedSha256: null, restoreDir: null, compareSource: true };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--help") return { help: true };
    if (flag === "--skip-source-compare") {
      options.compareSource = false;
      continue;
    }
    const value = argv[index + 1];
    if (!["--source", "--snapshot", "--expected-sha256", "--restore-dir"].includes(flag) || value === undefined) {
      throw new RestoreDrillError("usage_error", USAGE);
    }
    if (flag === "--source") options.source = value;
    if (flag === "--snapshot") options.snapshot = value;
    if (flag === "--expected-sha256") options.expectedSha256 = value;
    if (flag === "--restore-dir") options.restoreDir = value;
    index += 1;
  }
  if (!options.source || !options.snapshot || !options.expectedSha256 || !options.restoreDir) {
    throw new RestoreDrillError("usage_error", USAGE);
  }
  return options;
}

export function main(argv = process.argv.slice(2)) {
  try {
    const options = parseRestoreArgs(argv);
    if (options.help) {
      console.log(USAGE);
      return 0;
    }
    const report = runRestoreDrill({
      sourcePath: options.source,
      snapshotPath: options.snapshot,
      expectedSha256: options.expectedSha256,
      restoreDir: options.restoreDir,
      compareSource: options.compareSource,
    });
    console.log(JSON.stringify(report, null, 2));
    return 0;
  } catch (error) {
    const code = error?.code ?? "restore_drill_failed";
    const payload = { ok: false, status: "FAILED", error: { code, message: error?.message ?? "Restore drill failed.", details: error?.details ?? {} } };
    console.error(JSON.stringify(payload, null, 2));
    return USAGE_CODES.has(code) ? EXIT_USAGE : EXIT_REFUSED;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
