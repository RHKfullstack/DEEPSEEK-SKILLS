#!/usr/bin/env node
/**
 * Proof runner for the game-netcode gate. Not used by the skill at runtime.
 *
 * It proves two things the gate claims:
 *   1. a complete, honest design passes  - fixtures/pass exits 0;
 *   2. each named refusal actually fires - every case in fixtures/cases mutates one
 *      cell of the passing fixture and must fail with the expected rule id.
 *
 * Each case runs against its own copy under .gate-tmp/, which is removed at the end.
 *
 * Usage: node prove-gate.mjs
 * Exit:  0 every case behaved as declared, 1 a case did not.
 */

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const HERE = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(HERE, "..");
const PASS = join(SKILL_ROOT, "fixtures", "pass");
const CASES = join(SKILL_ROOT, "fixtures", "cases");
const SCRATCH = join(SKILL_ROOT, ".gate-tmp");
const CHECKER = join(HERE, "check-netcode.mjs");

function runChecker(root) {
  const result = spawnSync(process.execPath, [CHECKER, "--root", root], { encoding: "utf8" });
  return {
    exit: result.status,
    stdout: result.stdout ?? "",
    stderr: (result.stderr ?? "") + (result.stdout ?? ""),
  };
}

function applyMutation(caseDir, mutation) {
  const target = join(caseDir, mutation.file);
  const before = readFileSync(target, "utf8");
  if (!before.includes(mutation.find)) {
    throw new Error(
      `stale case: "${mutation.find}" is not in ${mutation.file} - the fixture changed and the case no longer tests anything`,
    );
  }
  writeFileSync(target, before.replace(mutation.find, mutation.replace), "utf8");
}

const results = [];
let failures = 0;

function record(label, expected, observed, ok, detail) {
  results.push({ label, expected, observed, ok, detail });
  if (!ok) failures += 1;
}

// ---------------------------------------------------------------- case 0: pass

const passRun = runChecker(PASS);
const passOk = passRun.exit === 0 && passRun.stdout.includes("PASS");
record("fixtures/pass", "exit 0", `exit ${passRun.exit}`, passOk, passRun.stdout.trim().split("\n")[0]);

// ---------------------------------------------------------------- mutation cases

const caseFiles = existsSync(CASES)
  ? readdirSync(CASES).filter((name) => name.endsWith(".json")).sort()
  : [];

if (caseFiles.length === 0) {
  console.error(`prove-gate: no cases in ${CASES}`);
  process.exit(1);
}

rmSync(SCRATCH, { recursive: true, force: true });
mkdirSync(SCRATCH, { recursive: true });

try {
  // The template must be refused: every enforcement cell is TODO and the gate does not read TODO as a value.
  const templateDir = join(SCRATCH, "template-check");
  mkdirSync(join(templateDir, "net"), { recursive: true });
  for (const artifact of ["authority.csv", "netconfig.json", "failures.csv"]) {
    cpSync(join(SKILL_ROOT, "templates", artifact), join(templateDir, "net", artifact));
  }
  const templateRun = runChecker(templateDir);
  const templateRule = /^\s{2}A3\s{2}/m.test(templateRun.stderr);
  record(
    "templates/ (unfilled)",
    "exit 1 / rule A3",
    `exit ${templateRun.exit}${templateRule ? " / rule A3" : " / rule missing"}`,
    templateRun.exit === 1 && templateRule,
    templateRun.stderr
      .split("\n")
      .filter((line) => line.startsWith("  A3  "))
      .map((line) => line.trim())
      .join(" | "),
  );

  for (const caseFile of caseFiles) {
    const spec = JSON.parse(readFileSync(join(CASES, caseFile), "utf8"));
    const caseDir = join(SCRATCH, spec.name);
    cpSync(PASS, caseDir, { recursive: true });

    try {
      for (const mutation of spec.mutate) applyMutation(caseDir, mutation);
    } catch (error) {
      record(spec.name, `exit ${spec.expectExit} / rule ${spec.expectRule}`, error.message, false, "");
      continue;
    }

    const run = runChecker(caseDir);
    const rulePattern = new RegExp(`^\\s{2}${spec.expectRule}\\s{2}`, "m");
    const ruleFired = rulePattern.test(run.stderr);
    const exitMatched = run.exit === spec.expectExit;
    const ok = exitMatched && ruleFired;

    const observed = `exit ${run.exit}${ruleFired ? ` / rule ${spec.expectRule}` : " / rule missing"}`;
    const detail = run.stderr
      .split("\n")
      .filter((line) => line.startsWith(`  ${spec.expectRule}  `))
      .map((line) => line.trim())
      .join(" | ");

    record(spec.name, `exit ${spec.expectExit} / rule ${spec.expectRule}`, observed, ok, detail);
  }
} finally {
  rmSync(SCRATCH, { recursive: true, force: true });
}

// ---------------------------------------------------------------- report

console.log("game-netcode gate proof - root " + SKILL_ROOT);
for (const result of results) {
  const status = result.ok ? "OK  " : "WRONG";
  console.log(`${status}  ${result.label.padEnd(32)} expected ${result.expected.padEnd(26)} observed ${result.observed}`);
  if (result.detail) {
    for (const line of result.detail.split(" | ")) console.log(`        ${line}`);
  }
}
console.log("");
console.log(`${results.length} case(s): ${results.length - failures} as expected, ${failures} wrong`);

process.exit(failures === 0 ? 0 : 1);
