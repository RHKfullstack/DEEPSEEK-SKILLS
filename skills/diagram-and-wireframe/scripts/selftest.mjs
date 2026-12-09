#!/usr/bin/env node
/**
 * selftest.mjs — proves the gate still fails what it claims to fail.
 *
 *   node scripts/selftest.mjs
 *
 * Each fixture declares the exit code it must produce and the rule ids that must appear.
 * A fixture that stops failing is a regression in the gate, and this script exits 1.
 *
 * Zero dependencies. Node >= 18.
 */
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = join(HERE, "check-diagrams.mjs");

const CASES = [
  { fixture: "pass", expect: 0, rules: [] },
  { fixture: "fail-no-question", expect: 1, rules: ["C04"] },
  { fixture: "fail-unlabeled-edge", expect: 1, rules: ["C12"] },
  { fixture: "fail-placeholder", expect: 1, rules: ["C03"] },
  { fixture: "fail-wireframe-states", expect: 1, rules: ["C13"] },
  { fixture: "fail-orphan-source", expect: 1, rules: ["C16"] },
  { fixture: "fail-node-budget", expect: 1, rules: ["C11"] },
  { fixture: "fail-styled-wireframe", expect: 1, rules: ["C18"] },
  { fixture: "fail-render-skip", expect: 1, rules: ["C09"] },
  { fixture: "fail-question-drift", expect: 1, rules: ["C05"] },
  { fixture: "fail-duplicate-question", expect: 1, rules: ["C15"] },
  { fixture: "fail-missing-source", expect: 1, rules: ["C07"] },
  { fixture: "fail-no-legend", expect: 1, rules: ["C10"] },
  { fixture: "fail-no-primary-action", expect: 1, rules: ["C14"] },
  { fixture: "fail-settles-restated", expect: 1, rules: ["C17"] },
];

let bad = 0;
const rows = [];

for (const testCase of CASES) {
  const set = join(HERE, "fixtures", testCase.fixture, "diagram-set.json");
  const run = spawnSync(process.execPath, [GATE, set], { encoding: "utf8" });
  const status = run.status;
  const output = `${run.stdout || ""}${run.stderr || ""}`;
  const codeOk = status === testCase.expect;
  const missing = testCase.rules.filter((rule) => !output.includes(`${rule}  `));
  const ok = codeOk && missing.length === 0;
  if (!ok) bad += 1;
  rows.push(
    `  ${ok ? "ok  " : "FAIL"} ${testCase.fixture.padEnd(24)} exit ${status} (wanted ${testCase.expect})` +
      (missing.length ? `  missing rule(s): ${missing.join(", ")}` : "") +
      (codeOk ? "" : `\n         output: ${run.stderr ? run.stderr.trim().split("\n")[0] : "(none)"}`),
  );
}

process.stdout.write(`DIAGRAM GATE SELFTEST · ${CASES.length} fixtures\n${rows.join("\n")}\n`);
if (bad) {
  process.stdout.write(`FAIL · ${bad} fixture(s) did not behave as declared\n`);
  process.exit(1);
}
process.stdout.write("PASS · every fixture produced the exit code and rule it declares\n");
process.exit(0);
