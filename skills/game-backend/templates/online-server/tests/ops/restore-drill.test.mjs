/** Owns tests for snapshot receipt hash checks, fresh-copy restore verification, table digest comparison and failure refusal. */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  TEMPLATE_ROOT, createReferenceAccount, makeTempDir,
} from "./ops-test-helpers.mjs";
import { RestoreDrillError, runRestoreDrill } from "../../ops/restore-drill.mjs";

const NOW_MS = Date.parse("2026-12-15T03:00:00.000Z");

function takeSnapshot(dbPath, snapshotPath) {
  const result = spawnSync(process.execPath, [join(TEMPLATE_ROOT, "scripts", "snapshot-db.mjs"), "--db", dbPath, "--out", snapshotPath], {
    cwd: TEMPLATE_ROOT,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  const match = result.stdout.match(/sha256=([0-9a-f]{64}) integrity=ok/);
  assert.ok(match, `snapshot receipt missing sha256/integrity: ${result.stdout}`);
  return match[1];
}

function assertDrillError(fn, expectedCode) {
  assert.throws(fn, (error) => error instanceof RestoreDrillError && (expectedCode ? error.code === expectedCode : true));
}

test("offline snapshot restore drill verifies hashes, integrity, foreign keys and every table digest", () => {
  const { dir, dbPath, account } = createReferenceAccount("restore-ok", NOW_MS);
  const snapshotPath = join(dir, "reference-snapshot.sqlite");
  const expectedSha256 = takeSnapshot(dbPath, snapshotPath);
  const restoreDir = join(dir, "restore-one");
  const report = runRestoreDrill({ sourcePath: dbPath, snapshotPath, expectedSha256, restoreDir });
  assert.equal(report.ok, true);
  assert.equal(report.status, "PASSED");
  assert.equal(report.integrity, "ok");
  assert.equal(report.foreign_key_violations, 0);
  assert.equal(report.snapshot_sha256, expectedSha256);
  assert.equal(report.restored_sha256, expectedSha256);
  assert.equal(report.source_compared, true);
  assert.equal(report.row_counts_match, true);
  assert.equal(report.content_digests_match, true);
  assert.ok(report.tables_compared >= 10);
  assert.equal(report.table_row_counts.accounts, 1);
  assert.equal(report.table_row_counts.wallets, 2);
  assert.ok(report.table_row_counts.inventory_events >= 2);
  const restored = new DatabaseSync(report.restored_path, { readOnly: true });
  try {
    const row = restored.prepare("SELECT account_id, username FROM accounts WHERE account_id = ?").get(account.account_id);
    assert.equal(row.account_id, account.account_id);
    assert.equal(restored.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  } finally {
    restored.close();
  }
  assertDrillError(() => runRestoreDrill({ sourcePath: dbPath, snapshotPath, expectedSha256, restoreDir }), "restore_dir_exists");
  assertDrillError(() => runRestoreDrill({ sourcePath: dbPath, snapshotPath, expectedSha256: "0".repeat(64), restoreDir: join(dir, "restore-bad-hash") }), "snapshot_hash_mismatch");
});

test("restore drill detects corruption with a matching receipt and live-source drift", () => {
  const { dir, dbPath } = createReferenceAccount("restore-bad", NOW_MS);
  const snapshotPath = join(dir, "reference-snapshot.sqlite");
  const expectedSha256 = takeSnapshot(dbPath, snapshotPath);
  const corruptPath = join(dir, "corrupted-snapshot.sqlite");
  const originalBytes = readFileSync(snapshotPath);
  const bytes = Buffer.from(originalBytes.subarray(0, Math.floor(originalBytes.length / 2)));
  writeFileSync(corruptPath, bytes);
  const corruptSha = createHash("sha256").update(bytes).digest("hex");
  assertDrillError(
    () => runRestoreDrill({ sourcePath: dbPath, snapshotPath: corruptPath, expectedSha256: corruptSha, restoreDir: join(dir, "restore-corrupt"), compareSource: false }),
    null,
  );
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("CREATE TABLE drift_after_snapshot (id INTEGER PRIMARY KEY, note TEXT NOT NULL)");
    db.prepare("INSERT INTO drift_after_snapshot (note) VALUES (?)").run("written after snapshot");
  } finally {
    db.close();
  }
  assertDrillError(
    () => runRestoreDrill({ sourcePath: dbPath, snapshotPath, expectedSha256, restoreDir: join(dir, "restore-drift") }),
    "source_snapshot_mismatch",
  );
  const skipped = runRestoreDrill({ sourcePath: dbPath, snapshotPath, expectedSha256, restoreDir: join(dir, "restore-skip-source"), compareSource: false });
  assert.equal(skipped.status, "PASSED");
  assert.equal(skipped.source_compared, false);
  assertDrillError(
    () => runRestoreDrill({ sourcePath: join(dir, "missing.sqlite"), snapshotPath, expectedSha256, restoreDir: join(dir, "restore-missing") }),
    "source_missing",
  );
});
