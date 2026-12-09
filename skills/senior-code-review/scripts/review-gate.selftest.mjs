#!/usr/bin/env node
// Asserts the usage contract of review-gate.mjs - the class of defect that made
// `--dismiss D3` (no '=') report PASS from R15 while checking nothing.
//
//   node scripts/review-gate.selftest.mjs      exit 0 = contract holds
//
// No fixtures and no writes: every case below is a usage error that must be decided
// before any file is read. That order is itself part of the contract - a malformed
// invocation must never reach a check and never produce a PASS.

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const GATE = fileURLToPath(new URL("./review-gate.mjs", import.meta.url));
const LONG = "a reason long enough to pass the length rule";

const cases = [
  { name: "--dismiss D3 (no '=') must not be accepted", args: ["record", "missing.md", "--dismiss", "D3"], err: "including the '='" },
  { name: "--dismiss D3= (empty reason)", args: ["record", "missing.md", "--dismiss", "D3="], err: "needs a reason of 20+ characters" },
  { name: "--dismiss D3=short", args: ["record", "missing.md", "--dismiss", "D3=short"], err: "needs a reason of 20+ characters" },
  { name: "--dismiss with an unquoted value split by the shell", args: ["record", "missing.md", "--dismiss", "D3=the", "route", "group", "applies"], err: "Quote the whole value" },
  { name: "--dismiss R1=... (a record check, not a residue)", args: ["record", "missing.md", "--dismiss", `R1=${LONG}`], err: "not a dismissable check" },
  { name: "--dismiss S3=... (a stop condition)", args: ["record", "missing.md", "--dismiss", `S3=${LONG}`], err: "S3 is a stop condition" },
  { name: "--dismiss with no value", args: ["record", "missing.md", "--dismiss"], err: "needs a value" },
  { name: "no arguments prints the usage, including the dismissal form", args: [], err: null, out: "dismissal form:" },
  { name: "--help prints the usage", args: ["--help"], err: null, out: "dismissal form:" },
  { name: "-h prints the usage", args: ["-h"], err: null, out: "dismissal form:" },
];

let failures = 0;
for (const testCase of cases) {
  const run = spawnSync(process.execPath, [GATE, ...testCase.args], { encoding: "utf8" });
  const expectedExit = testCase.err ? 2 : 0;
  const out = run.stdout || "";
  const err = run.stderr || "";
  let ok = run.status === expectedExit;
  let why = ok ? "" : `exit ${run.status}, expected ${expectedExit}`;
  if (ok && testCase.err && !err.includes(testCase.err)) {
    ok = false;
    why = `stderr lacks "${testCase.err}"`;
  }
  if (ok && testCase.out && !out.includes(testCase.out)) {
    ok = false;
    why = `stdout lacks "${testCase.out}"`;
  }
  if (ok) {
    console.log(`ok    exit ${run.status}  ${testCase.name}`);
  } else {
    failures += 1;
    console.log(`FAIL  exit ${run.status}  ${testCase.name}  -- ${why}`);
    for (const line of `${err}${out}`.split(/\r?\n/).filter(Boolean).slice(0, 3)) console.log(`        ${line}`);
  }
}

console.log(`\n${cases.length - failures}/${cases.length} usage cases matched, ${failures} mismatch(es)`);
process.exit(failures === 0 ? 0 : 1);
