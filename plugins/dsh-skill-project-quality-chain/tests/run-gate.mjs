#!/usr/bin/env node
/**
 * Proves the delivery gate on this plugin's own fixtures: the honest artifact passes, each dishonest
 * one fails for the stated reason, the template is refused until it is filled, the worked example in
 * SKILL.md is a valid artifact, stdin works, and a missing file is a usage error rather than a pass.
 *
 * Every case prints the exit code it actually observed, because an exit code is the only claim a
 * build can act on.
 */

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const CHECKER = join(ROOT, "scripts", "check-delivery.mjs");
const FIXTURES = join(ROOT, "tests", "fixtures");

const failures = [];
let cases = 0;

function run(args, input) {
  const result = spawnSync(process.execPath, [CHECKER, ...args], {
    cwd: ROOT,
    encoding: "utf8",
    input,
  });
  let report = null;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    report = null;
  }
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "", report };
}

function codesOf(runResult) {
  return [...new Set((runResult.report?.findings ?? []).map((finding) => finding.code))].sort();
}

function expect(label, runResult, expectedStatus, expectedCodes = []) {
  cases += 1;
  const problems = [];
  if (runResult.status !== expectedStatus) {
    problems.push(`exit ${runResult.status}, expected ${expectedStatus}`);
  }
  if (expectedStatus === 1 && runResult.report === null) {
    problems.push("no JSON report on stderr/stdout");
  }
  const codes = codesOf(runResult);
  for (const code of expectedCodes) {
    if (!codes.includes(code)) problems.push(`missing finding ${code} (got ${codes.join(", ") || "none"})`);
  }
  if (runResult.status === 1 && codes.length === 0) {
    problems.push("refused without a finding code");
  }

  const verdict = problems.length === 0 ? "PASS" : "FAIL";
  if (problems.length > 0) failures.push(`${label}: ${problems.join("; ")}`);
  console.log(`${verdict}  ${label.padEnd(46)} exit ${String(runResult.status).padStart(2)}   ${problems.join("; ")}`);
  return runResult;
}

console.log("cases");

expect("honest artifact", run([join(FIXTURES, "pass-small.md"), "--json"]), 0);

expect("no command on the gate row", run([join(FIXTURES, "fail-no-command.md"), "--json"]), 1, [
  "E_CMD_MISSING",
  "E_OBS_STEP_RULE",
]);

expect("prose output + no not-verified line", run([join(FIXTURES, "fail-prose-output.md"), "--json"]), 1, [
  "E_OBS_PROSE",
  "E_FIELD_MISSING",
]);

expect("DONE with unverified work, self-audit on LARGE", run([join(FIXTURES, "fail-done-with-unverified.md"), "--json"]), 1, [
  "E_VERDICT_CONTRADICTION",
  "E_AUDIT_INDEPENDENCE",
]);

expect("missing release row + PASS with exit 1", run([join(FIXTURES, "fail-inconsistent.md"), "--json"]), 1, [
  "E_STEP_MISSING",
  "E_EXIT_INCONSISTENT",
]);

expect("dispositions do not add up", run([join(FIXTURES, "fail-dispositions.md"), "--json"]), 1, [
  "E_DISPOSITION",
]);

expect("the old skill's paragraph, refused", run([join(FIXTURES, "fail-generic-answer.md"), "--json"]), 1, [
  "E_CLAIM_GENERIC",
  "E_CMD_MISSING",
  "E_FIELD_NOT_VERIFIED",
  "E_STEP_MISSING",
]);

expect("template refused unchanged", run([join(ROOT, "templates", "delivery-check.md"), "--json"]), 1, [
  "E_PLACEHOLDER",
]);

expect("missing file is a usage error", run([join(ROOT, "tests", "fixtures", "does-not-exist.md")]), 2);

const skill = readFileSync(join(ROOT, "SKILL.md"), "utf8");
const example = skill.match(/```md\r?\n(## Delivery check[\s\S]*?)\r?\n```/);
if (!example) {
  failures.push("SKILL.md: no ```md delivery check example found");
  console.log("FAIL  SKILL.md example                   exit   -   no fenced example");
} else {
  expect("SKILL.md worked example", run(["-", "--json"], example[1]), 0);
}

expect("same artifact on stdin", run(["-", "--json"], readFileSync(join(FIXTURES, "pass-small.md"), "utf8")), 0);

const checked = existsSync(CHECKER);
if (!checked) failures.push("checker missing");

console.log("");
if (failures.length > 0) {
  console.error(`FAIL  ${failures.length} case(s)`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}
console.log(`PASS  ${cases} cases, every exit code observed`);
process.exit(0);
