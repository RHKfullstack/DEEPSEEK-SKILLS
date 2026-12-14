#!/usr/bin/env node
/** Owns exporting authority/failure CSV rows from source markers and checking that net artifacts stay current. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUTHORITY_POLICY, FAILURE_POLICY } from "../server/net-policy.mjs";
import { PROJECT_ROOT, locateMarker } from "./source-locator.mjs";

const CHECK_MODE = process.argv.includes("--check");
const UNKNOWN_ARG = process.argv.slice(2).some((arg) => arg !== "--check");
if (UNKNOWN_ARG) {
  console.error("usage: node scripts/export-net.mjs [--check]");
  process.exit(2);
}

function csvCell(value) {
  const text = String(value ?? "");
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

function toCsv(header, rows) {
  return `${[header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n")}\n`;
}

const authorityCsv = toCsv(
  ["system", "owner", "reward", "reconcile", "tolerance_ms", "reject_rule", "evidence", "notes"],
  AUTHORITY_POLICY.map((row) => [
    row.system, row.owner, row.reward, row.reconcile, row.toleranceMs, row.rejectRule,
    locateMarker(row.file, row.marker), row.notes,
  ]),
);

const failuresCsv = toCsv(
  ["failure", "response", "code_path", "notes"],
  FAILURE_POLICY.map((row) => [row.failure, row.response, locateMarker(row.file, row.marker), row.notes]),
);

const netDir = join(PROJECT_ROOT, "net");
const targets = [
  { name: "authority.csv", content: authorityCsv, rows: AUTHORITY_POLICY.length },
  { name: "failures.csv", content: failuresCsv, rows: FAILURE_POLICY.length },
];
if (CHECK_MODE) {
  let drifted = 0;
  for (const target of targets) {
    const path = join(netDir, target.name);
    const actual = existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n/g, "\n") : "";
    if (actual !== target.content) {
      console.error(`DRIFT net/${target.name} is stale; run node scripts/export-net.mjs`);
      drifted += 1;
    }
  }
  if (drifted > 0) process.exit(1);
  console.log(`NET EXPORT CURRENT: authority=${AUTHORITY_POLICY.length} rows, failures=${FAILURE_POLICY.length} rows`);
  process.exit(0);
}
mkdirSync(netDir, { recursive: true });
for (const target of targets) {
  writeFileSync(join(netDir, target.name), target.content, "utf8");
  console.log(`exported net/${target.name} rows=${target.rows}`);
}
