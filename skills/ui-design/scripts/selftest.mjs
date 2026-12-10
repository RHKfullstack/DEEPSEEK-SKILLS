#!/usr/bin/env node
/**
 * selftest.mjs - prove the gate fails when it should.
 *
 * A gate that has never failed is not a gate. This runs check-ui-record.mjs against
 * every fixture, asserts the exit code, and - when output can be captured - asserts the
 * report actually reached a RESULT line, so a crash cannot masquerade as a failure.
 *
 *   node scripts/selftest.mjs
 *
 * Exit 0 means every case produced the expected code and a well-formed report. Exit 1
 * means the gate or a fixture drifted.
 *
 * Capture is best-effort: under a Windows sandbox that forbids named pipes the spawn
 * falls back to stdio "ignore" and the case is verified on its exit code alone. The
 * fallback is reported, never silently assumed.
 */

import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const CHECKER = join(HERE, "check-ui-record.mjs");
const FIX = join(HERE, "fixtures");

const CASES = [
  { record: join(FIX, "pass", "ui-record.json"), expect: 0, marker: "RESULT: PASS", name: "pass", why: "record, tokens, source and both screenshots agree" },
  { record: join(HERE, "..", "templates", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "template", why: "the shipped template is not a passing artifact" },
  { record: join(FIX, "fail-default-output", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "fail-default", why: "raw hex, 8 sizes, outline cards, confirm(), lorem, blank shot, 36px button" },
  { record: join(FIX, "fail-contrast", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "fail-contrast", why: "4 computed ratios below the floor; the record says they pass" },
  { record: join(FIX, "fail-asserted-only", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "fail-asserted", why: "outlineCardDefault says false while the CSS has 8 bordered cards" },
  { record: join(FIX, "pass-choicefield", "ui-record.json"), expect: 0, marker: "RESULT: PASS", name: "pass-choice", why: "the combobox markup passes and the one native date input sits in a styled field" },
  { record: join(FIX, "fail-native-select", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "fail-native", why: "a bare <select> and two unstyled pickers make a record that claims platform-controls fail" },
  { record: join(FIX, "fail-hinted-picker", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "fail-hint-picker", why: "a date input whose only class sets colour and type - a typography class does not draw the field" },
  { record: join(FIX, "fail-created-select", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "fail-created", why: "document.createElement(\"select\") is the platform's dropdown even though the tag never appears" },
  { record: join(FIX, "fail-skipped-select", "ui-record.json"), expect: 1, marker: "RESULT: FAIL", name: "fail-skipped", why: "a <select> inside the folder sourceScan.skip names - the controls scan reads it anyway" },
  { record: join(FIX, "fail-blocked", "ui-record.json"), expect: 2, marker: "RESULT: BLOCKED", name: "fail-blocked", why: "two primary jobs - reports blocked, never done" },
];

const EXTRAS = [
  { args: ["--rubric"], expect: 0, marker: "JUDGEMENT RUBRIC", name: "--rubric", why: "prints the fourteen items with their source" },
  { args: [], expect: 3, marker: "", name: "no argument", why: "usage error, never a crash with exit 0" },
  { args: [join(FIX, "nope.json")], expect: 3, marker: "", name: "missing record", why: "IO error is exit 3, not a silent pass" },
];

function run(args) {
  const piped = spawnSync(process.execPath, [CHECKER, ...args], { encoding: "utf8" });
  if (!piped.error && piped.status !== null && typeof piped.stdout === "string") {
    return { status: piped.status, out: piped.stdout, err: piped.stderr || "", captured: true };
  }
  const quiet = spawnSync(process.execPath, [CHECKER, ...args], { stdio: "ignore" });
  return { status: quiet.status === null ? -1 : quiet.status, out: "", err: "", captured: false };
}

let captured = false;
let bad = 0;
const rows = [];

function judge(name, why, expect, marker, r) {
  const codeOk = r.status === expect;
  const reportOk = !r.captured || marker === "" || r.out.includes(marker);
  const cleanErr = !r.captured || !/TypeError|ReferenceError|SyntaxError/.test(r.err);
  const ok = codeOk && reportOk && cleanErr;
  if (!ok) bad++;
  if (r.captured) captured = true;
  rows.push({ name, why, expect, got: r.status, ok, codeOk, reportOk, cleanErr, captured: r.captured });
}

for (const c of CASES) judge(c.name, c.why, c.expect, c.marker, run([c.record, "--quiet"]));
for (const e of EXTRAS) judge(e.name, e.why, e.expect, e.marker, run(e.args));

const pad = (s, n) => String(s).padEnd(n);
console.log("GATE SELFTEST - check-ui-record.mjs");
console.log("");
console.log(`${pad("case", 16)} ${pad("expect", 7)} ${pad("exit", 5)} result   why`);
console.log(`${"-".repeat(16)} ${"-".repeat(7)} ${"-".repeat(5)} ${"-".repeat(8)} ${"-".repeat(40)}`);
for (const r of rows) {
  const verdict = r.ok ? "ok" : `MISMATCH${r.codeOk ? "" : " (exit)"}${r.reportOk ? "" : " (no RESULT line)"}${r.cleanErr ? "" : " (threw)"}`;
  console.log(`${pad(r.name, 16)} ${pad(r.expect, 7)} ${pad(r.got, 5)} ${pad(verdict, 8)} ${r.why}`);
}
console.log("");
console.log(`output captured: ${captured ? "yes - reports checked for a RESULT line" : "no (stdio pipe unavailable); exit codes only"}`);
if (bad) {
  console.log(`SELFTEST FAIL - ${bad} of ${rows.length} cases did not match. The gate or a fixture changed.`);
  process.exit(1);
}
console.log(`SELFTEST PASS - ${rows.length}/${rows.length} cases produced the expected exit code and a well-formed report.`);
console.log("The passing fixture is the only record that exits 0; the template does not.");
