#!/usr/bin/env node
// Owns the proof that check-rpg.mjs refuses what it claims: one run per fixture project, asserting the
// exit code and the exact refusal codes, plus the core's own tests on the passing project.
//
// Usage: node run-fixtures.mjs [--keep <dir>]     Exit 0 only when every case matches.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CASES, buildCase } from "./fixtures/build.mjs";

const gate = join(dirname(fileURLToPath(import.meta.url)), "check-rpg.mjs");
const argv = process.argv.slice(2);
const keep = argv.includes("--keep") ? argv[argv.indexOf("--keep") + 1] : null;
const root = keep || mkdtempSync(join(tmpdir(), "rpg-gate-"));

let mismatches = 0;
for (const kase of CASES) {
  const dir = buildCase(root, kase);
  const run = spawnSync(process.execPath, [gate, "--root", dir, "--json"], { encoding: "utf8" });
  let codes;
  try {
    codes = [...new Set(JSON.parse(run.stdout).findings.map((f) => f.code))].sort();
  } catch {
    codes = [`<exit ${run.status}: ${(run.stderr || "").trim().slice(0, 160)}>`];
  }
  const codesOk = kase.expectCodesInclude
    ? kase.expectCodesInclude.every((c) => codes.includes(c))
    : JSON.stringify(codes) === JSON.stringify([...kase.expectCodes].sort());
  const ok = run.status === kase.expectExit && codesOk;
  if (!ok) mismatches++;
  console.log(`${ok ? "MATCH   " : "MISMATCH"} ${kase.name.padEnd(20)} exit=${run.status} codes=${codes.join(",") || "-"} expected exit=${kase.expectExit} codes=${kase.expectCodesInclude ? `>=${kase.expectCodesInclude.join(",")}` : kase.expectCodes.join(",") || "-"}`);
}
if (!keep) rmSync(root, { recursive: true, force: true });
console.log(`CASES ${CASES.length} | MISMATCH ${mismatches}`);
process.exit(mismatches ? 1 : 0);
