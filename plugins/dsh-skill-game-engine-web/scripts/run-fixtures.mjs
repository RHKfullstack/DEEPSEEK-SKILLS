#!/usr/bin/env node
// Owns the proof that check-runtime.mjs still refuses what it claims: one headless run per fixture,
// asserting the exit code and the exact refusal codes.
//
// Usage: node run-fixtures.mjs [--keep <dir>] [--browser <exe>]     Exit 0 only when every case matches.
//
// A case is bounded: a browser that stops answering is reported as a MISMATCH, never waited on.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CASES, buildCase } from "./fixtures/build.mjs";

const CASE_TIMEOUT_MS = 240000;
const here = dirname(fileURLToPath(import.meta.url));
const gate = join(here, "check-runtime.mjs");
const argv = process.argv.slice(2);
const keep = argv.includes("--keep") ? argv[argv.indexOf("--keep") + 1] : null;
const browser = argv.includes("--browser") ? ["--browser", argv[argv.indexOf("--browser") + 1]] : [];
const root = keep || mkdtempSync(join(tmpdir(), "runtime-gate-"));

let mismatches = 0;
for (const kase of CASES) {
  const dir = buildCase(root, kase);
  const run = spawnSync(process.execPath, [gate, "--root", dir, "--dist", "dist", "--gap", "500", "--settle", "800", "--json", ...(kase.args || []), ...browser], { encoding: "utf8", timeout: CASE_TIMEOUT_MS });
  let codes;
  try {
    codes = [...new Set(JSON.parse(run.stdout).findings.map((f) => f.code))].sort();
  } catch {
    codes = [`<exit ${run.status}: ${(run.stderr || "").trim().slice(0, 120)}>`];
  }
  const timedOut = run.error?.code === "ETIMEDOUT";
  const ok = run.status === kase.expectExit && JSON.stringify(codes) === JSON.stringify([...kase.expectCodes].sort());
  if (!ok) mismatches++;
  console.log(`${ok ? "MATCH   " : "MISMATCH"} ${kase.name.padEnd(20)} exit=${run.status} codes=${codes.join(",") || "-"} expected exit=${kase.expectExit} codes=${kase.expectCodes.join(",") || "-"}${timedOut ? ` TIMEOUT after ${CASE_TIMEOUT_MS / 1000} s` : ""}`);
}
if (!keep) rmSync(root, { recursive: true, force: true });
console.log(`CASES ${CASES.length} | MISMATCH ${mismatches}`);
process.exit(mismatches ? 1 : 0);
