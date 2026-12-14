#!/usr/bin/env node
/** Owns consistent online SQLite snapshots with integrity verification and a sha256 receipt. */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

const EXIT_USAGE = 2;
const BUSY_TIMEOUT_MS = 5000;
const args = process.argv.slice(2);
let dbArg = "var/reference.sqlite";
let outArg = null;
for (let index = 0; index < args.length; index += 1) {
  if (args[index] === "--db" && args[index + 1]) {
    dbArg = args[index + 1];
    index += 1;
  } else if (args[index] === "--out" && args[index + 1]) {
    outArg = args[index + 1];
    index += 1;
  } else {
    console.error("usage: node scripts/snapshot-db.mjs --db path --out new-snapshot.sqlite");
    process.exit(EXIT_USAGE);
  }
}
if (!outArg) {
  console.error("snapshot-db: --out is required and must name a new file");
  process.exit(EXIT_USAGE);
}
const dbPath = resolve(process.cwd(), dbArg);
const outPath = resolve(process.cwd(), outArg);
if (!existsSync(dbPath)) {
  console.error(`snapshot-db: database not found: ${dbPath}`);
  process.exit(EXIT_USAGE);
}
if (existsSync(outPath)) {
  console.error(`snapshot-db: refusing to overwrite existing snapshot: ${outPath}`);
  process.exit(EXIT_USAGE);
}
mkdirSync(dirname(outPath), { recursive: true });
const source = new DatabaseSync(dbPath);
try {
  source.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS};`);
  const escapedPath = outPath.replaceAll("'", "''");
  source.exec(`VACUUM INTO '${escapedPath}';`);
} finally {
  source.close();
}
const backup = new DatabaseSync(outPath, { readOnly: true });
let integrity = "";
try {
  integrity = String(backup.prepare("PRAGMA integrity_check").get().integrity_check);
} finally {
  backup.close();
}
const bytes = readFileSync(outPath);
const sha256 = createHash("sha256").update(bytes).digest("hex");
console.log(`backup path=${outPath} bytes=${statSync(outPath).size} sha256=${sha256} integrity=${integrity}`);
if (integrity !== "ok") process.exit(1);
