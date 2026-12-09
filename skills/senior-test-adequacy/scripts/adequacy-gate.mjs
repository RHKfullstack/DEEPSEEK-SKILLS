#!/usr/bin/env node
/**
 * adequacy-gate.mjs - Class B half of the senior-test-adequacy gate.
 *
 * Validates a filled templates/ADEQUACY.md and cross-checks it against the JSON that
 * scripts/mutation-probe.mjs actually produced. It does not re-run anything, so it is cheap;
 * what it proves is that the report is complete, internally consistent, and consistent with a
 * real mutation run - and that the verdict does not outrun the evidence.
 *
 * Exit codes:
 *   0  report valid AND verdict VERIFIED with every adequacy rule satisfied
 *   1  at least one check failed, or the verdict is not supported by the evidence
 *   2  usage error, or the report cannot be read
 *
 * Usage:
 *   node scripts/adequacy-gate.mjs --report .work/2026-10-12-checkout/out/ADEQUACY.md
 *   node scripts/adequacy-gate.mjs --report ... --json
 */

import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";

const EXIT = { PASS: 0, FAIL: 1, USAGE: 2 };

// --------------------------------------------------------------------------- arguments

function usage(msg) {
  if (msg) process.stderr.write(`adequacy-gate: ${msg}\n\n`);
  process.stderr.write("usage: adequacy-gate.mjs --report <ADEQUACY.md> [--json]\n");
  process.exit(EXIT.USAGE);
}

const argv = process.argv.slice(2);
let reportArg = null;
let asJson = false;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "-h" || a === "--help") usage();
  else if (a === "--json") asJson = true;
  else if (a === "--report") reportArg = argv[++i];
  else if (a.startsWith("--report=")) reportArg = a.slice("--report=".length);
  else usage(`unexpected argument: ${a}`);
}
if (!reportArg) usage("--report is required");

const reportPath = resolve(reportArg);
if (!existsSync(reportPath)) usage(`report not found: ${reportPath}`);

// --------------------------------------------------------------------------- schema

const BLOCK_KEYS = new Set(["survivors", "negative_paths"]);
const STRING_KEYS = [
  "claim",
  "head_sha",
  "changed_source",
  "changed_tests",
  "runner",
  "revert_command",
  "coverage_command",
  "order_variant_command",
  "env_variant_command",
  "verdict",
  "caveats",
];
const INTEGER_KEYS = [
  "test_count",
  "revert_exit",
  "restore_exit",
  "changed_lines_total",
  "changed_lines_covered",
  "mutants_total",
  "mutants_killed",
  "mutants_survived",
  "equivalent_survivors",
  "repeat_runs",
  "repeat_failures",
  "order_variant_exit",
  "env_variant_exit",
  "skipped_or_xfail",
  "focused_only",
  "retry_only_passes",
];
const NUMBER_KEYS = ["changed_lines_percent", "coverage_threshold", "branches_percent", "mutation_score"];
const REQUIRED = [
  ...STRING_KEYS,
  ...INTEGER_KEYS,
  ...NUMBER_KEYS,
  "mutation_report",
  "snapshot_regenerated",
  "survivors",
  "negative_paths",
];
const VERDICTS = ["VERIFIED", "VERIFIED_WITH_CAVEATS", "UNVERIFIED", "INADEQUATE"];

// `none` is a real answer only where the field is asking "was there anything":
// zero survivors, and no caveats. Everywhere else it is a placeholder.
const NONE_ALLOWED = new Set(["survivors", "caveats"]);
const PLACEHOLDER = /(\b(todo|tbd|fixme|unknown|placeholder|xxx)\b|<[a-z][^>]*>|\.\.\.|…)/i;

// --------------------------------------------------------------------------- parse

const raw = readFileSync(reportPath, "utf8");
const lines = raw.split(/\r?\n/);
const fields = new Map(); // key -> { value, line, block? }
const dupes = [];

for (let i = 0; i < lines.length; i++) {
  const m = /^([a-z][a-z0-9_]*):\s*(.*)$/.exec(lines[i]);
  if (!m) continue;
  const key = m[1];
  const value = m[2].trim();
  const entry = { value, line: i + 1 };
  if (BLOCK_KEYS.has(key) && value === "") {
    const rows = [];
    let j = i + 1;
    while (j < lines.length && /^\s*\|/.test(lines[j])) {
      rows.push({ text: lines[j], line: j + 1 });
      j++;
    }
    entry.block = rows;
    i = j - 1;
  }
  if (fields.has(key)) dupes.push(key);
  fields.set(key, entry);
}

function val(key) {
  return fields.get(key)?.value ?? null;
}
function num(key) {
  const v = val(key);
  return v === null ? NaN : Number(v);
}
function tableRows(entry) {
  if (!entry?.block) return [];
  const parsed = entry.block.map((r) => ({
    ...r,
    cells: r.text.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim()),
  }));
  // A separator row (|---|:--:|) belongs to the header, so drop it together with the row above it.
  const rows = [];
  for (const row of parsed) {
    if (row.cells.every((c) => /^:?-{2,}:?$/.test(c) || c === "")) {
      rows.pop();
      continue;
    }
    rows.push(row);
  }
  return rows;
}

const checks = [];
function check(id, ok, okText, failText) {
  checks.push({ id, ok: Boolean(ok), detail: ok ? okText : failText });
}

const round1 = (n) => Math.round(n * 10) / 10;

// --------------------------------------------------------------------------- G01-G05 integrity

check("G01", true, `report read: ${reportPath}`, "");

const missing = REQUIRED.filter((k) => !fields.has(k));
check("G02", missing.length === 0 && dupes.length === 0, "every required field is present exactly once", `missing: ${missing.join(", ") || "none"}${dupes.length ? `; duplicated: ${[...new Set(dupes)].join(", ")}` : ""}`);

const empty = [...fields.entries()].filter(([, v]) => v.value === "" && !v.block?.length).map(([k]) => k);
check("G03", empty.length === 0, "no empty value", `empty value(s): ${empty.join(", ")}`);

const badNone = [...fields.entries()]
  .filter(([k, v]) => !NONE_ALLOWED.has(k) && !BLOCK_KEYS.has(k) && /^(none|n\/a|null|-)$/i.test(v.value))
  .map(([k]) => k);
const placeholders = [...fields.entries()].filter(([, v]) => PLACEHOLDER.test(v.value)).map(([k]) => k);
check("G04", badNone.length === 0 && placeholders.length === 0, "no placeholder or TODO value", `${badNone.length ? `placeholder-only value in: ${badNone.join(", ")}. ` : ""}${placeholders.length ? `TODO/unknown/ellipsis in: ${placeholders.join(", ")}` : ""}`);

const badInt = INTEGER_KEYS.filter((k) => !/^-?\d+$/.test(val(k) ?? ""));
const badNum = NUMBER_KEYS.filter((k) => val(k) === null || val(k) === "" || Number.isNaN(Number(val(k))));
const badSha = !/^([0-9a-f]{7,40}|no-vcs:\S.*)$/i.test(val("head_sha") ?? "");
const badSnapshot = !/^(yes|no)$/i.test(val("snapshot_regenerated") ?? "");
const badVerdictWord = !VERDICTS.includes(val("verdict") ?? "");
check("G05", !badInt.length && !badNum.length && !badSha && !badSnapshot && !badVerdictWord, "every typed field parses", `not an integer: ${badInt.join(", ") || "-"}; not a number: ${badNum.join(", ") || "-"}${badSha ? "; head_sha is neither a hex revision nor no-vcs:<reason>" : ""}${badSnapshot ? "; snapshot_regenerated must be yes or no" : ""}${badVerdictWord ? "; verdict is not one of the four terms" : ""}`);

// --------------------------------------------------------------------------- G06-G08 arithmetic

const lineTotal = num("changed_lines_total");
const lineCovered = num("changed_lines_covered");
const linePercent = num("changed_lines_percent");
const expectedPercent = lineTotal > 0 ? round1((lineCovered / lineTotal) * 100) : NaN;
check("G06", lineTotal > 0 && lineCovered >= 0 && lineCovered <= lineTotal && linePercent === expectedPercent, `changed-line coverage ${linePercent}% = ${lineCovered}/${lineTotal}`, `changed_lines_percent ${linePercent} does not equal ${lineCovered}/${lineTotal} (= ${expectedPercent})${lineCovered > lineTotal ? ", and covered exceeds total" : ""}`);

const mTotal = num("mutants_total");
const mKilled = num("mutants_killed");
const mSurvived = num("mutants_survived");
const mScore = num("mutation_score");
const expectedScore = mTotal > 0 ? round1((mKilled / mTotal) * 100) : NaN;
check("G07", mTotal > 0 && mKilled + mSurvived === mTotal && mScore === expectedScore, `mutation score ${mScore}% = ${mKilled}/${mTotal}`, `mutation_score ${mScore} does not equal killed/total (${mKilled}/${mTotal} = ${expectedScore})${mKilled + mSurvived !== mTotal ? `, and killed+survived (${mKilled + mSurvived}) != total (${mTotal})` : ""}`);

const survivorEntry = fields.get("survivors");
const survivorRows = tableRows(survivorEntry);
const survivorsInlineNone = /^none$/i.test(survivorEntry?.value ?? "");
let survivorDetail = "";
let survivorOk;
if (mSurvived === 0) {
  survivorOk = survivorsInlineNone;
  survivorDetail = survivorOk ? "survivors: none, consistent with 0 survivors" : `mutants_survived is 0 but survivors block is not "none"`;
} else if (survivorsInlineNone) {
  survivorOk = false;
  survivorDetail = `mutants_survived is ${mSurvived} but the survivors block says none`;
} else {
  const equivalent = survivorRows.filter((r) => /^equivalent$/i.test(r.cells[4] ?? "")).length;
  const badRows = survivorRows.filter((r) => r.cells.length !== 5 || !/:\d+$/.test(r.cells[0] ?? "") || !/^(equivalent|untested)$/i.test(r.cells[4] ?? ""));
  survivorOk = survivorRows.length === mSurvived && equivalent === num("equivalent_survivors") && badRows.length === 0;
  survivorDetail = survivorOk
    ? `${survivorRows.length} survivor row(s), ${equivalent} equivalent`
    : `survivors table has ${survivorRows.length} row(s) for ${mSurvived} survivor(s), ${equivalent} marked equivalent for equivalent_survivors=${val("equivalent_survivors")}; malformed row(s): ${badRows.map((r) => r.line).join(", ") || "none"} (need file:line, operator, mutation, cause, verdict)`;
}
check("G08", survivorOk, survivorDetail, survivorDetail);

// --------------------------------------------------------------------------- G09-G14 cross-check with the real run

const probePath = resolve(dirname(reportPath), val("mutation_report") ?? "");
let probe = null;
try {
  if (val("mutation_report") && existsSync(probePath)) probe = JSON.parse(readFileSync(probePath, "utf8"));
} catch {
  probe = null;
}
check("G09", probe !== null && probe.schema === "dsh-senior-test-adequacy/mutation-report@1", `mutation report loaded: ${probePath}`, `mutation_report does not name a readable report from scripts/mutation-probe.mjs (looked at ${probePath}). A hand-written score is not evidence.`);

const probeBefore = probe?.module_sha256_before;
const probeAfter = probe?.module_sha256_after;
check("G10", Boolean(probe && probeBefore && probeBefore === probeAfter && probe.result !== "RESTORE_FAILED"), "probe restored the module byte-for-byte (sha256 match)", `the probe did not restore the module (${probeBefore} -> ${probeAfter}). The run is invalid and its score must not be used.`);

const probeModule = probe?.module ?? "";
check("G11", Boolean(probeModule) && (val("changed_source") ?? "").includes(probeModule), `probe measured a module named in changed_source (${probeModule})`, `the probe measured "${probeModule}", which is not among changed_source (${val("changed_source")}). The score is for a different file.`);

check("G12", probe?.test_command === val("runner"), `runner matches the command the probe executed (${probe?.test_command})`, `runner is "${val("runner")}" but the probe ran "${probe?.test_command}". One of the two is wrong.`);

const probeRuns = Array.isArray(probe?.baseline?.runs) ? probe.baseline.runs : [];
const probeFailures = probeRuns.filter((r) => r.exit !== 0).length;
check(
  "G13",
  probeRuns.length > 0 && probeRuns.length === num("repeat_runs") && probeFailures === num("repeat_failures"),
  `determinism matches the probe: ${probeRuns.length} run(s), ${probeFailures} failure(s)`,
  `repeat_runs/repeat_failures (${val("repeat_runs")}/${val("repeat_failures")}) do not match the probe's baseline (${probeRuns.length} run(s), ${probeFailures} failure(s))`,
);

const pt = probe?.totals ?? null;
const totalsMatch =
  Boolean(pt) && pt.total === mTotal && pt.killed === mKilled && pt.survived === mSurvived && round1(pt.score) === mScore;
check(
  "G14",
  totalsMatch && probe?.result === "ALL_KILLED",
  `mutation totals match the probe: ${pt?.killed}/${pt?.total}, result ${probe?.result}`,
  !pt
    ? "the probe report has no totals - it did not complete a mutation run"
    : probe.result !== "ALL_KILLED"
      ? `the probe's run ended ${probe.result} (${pt.killed}/${pt.total} killed), not ALL_KILLED. Add the missing test or classify the survivor as equivalent.`
      : `reported ${mKilled}/${mTotal} score ${mScore} but the probe recorded ${pt.killed}/${pt.total} score ${round1(pt.score)}. The report cites a run that did not produce these numbers.`,
);

// --------------------------------------------------------------------------- G15-G19 the adequacy rules

const revertExit = num("revert_exit");
check("G15", Number.isInteger(revertExit) && revertExit !== 0, `revert experiment failed the suite (exit ${revertExit})`, `revert_exit is ${val("revert_exit")}. The suite still passes with the change reverted, so it does not verify this change.`);

check("G16", num("restore_exit") === 0, "restored experiment passed (exit 0)", `restore_exit is ${val("restore_exit")}; the change was not shown to work with its own tests.`);

const orderExit = num("order_variant_exit");
const envExit = num("env_variant_exit");
check(
  "G17",
  num("repeat_runs") >= 2 && num("repeat_failures") === 0 && orderExit === 0 && envExit === 0,
  `${num("repeat_runs")} repeated run(s) with no failures; order variant exit 0, environment variant exit 0`,
  `determinism is not demonstrated: repeat_runs=${val("repeat_runs")} (need >= 2), repeat_failures=${val("repeat_failures")} (need 0), order_variant_exit=${val("order_variant_exit")} (need 0), env_variant_exit=${val("env_variant_exit")} (need 0)`,
);

const threshold = num("coverage_threshold");
check("G18", linePercent >= threshold, `changed-line coverage ${linePercent}% meets the stated ${threshold}%`, `changed-line coverage ${linePercent}% is below the project's stated threshold ${threshold}%`);

const branchesPercent = num("branches_percent");
check("G19", branchesPercent === 100, `changed branch coverage ${branchesPercent}%`, `branch coverage on the changed lines is ${branchesPercent}%. A covered line with an unexecuted branch is untested logic.`);

const untested = mSurvived - num("equivalent_survivors");
check("G20", untested === 0, "no untested survivors", `${untested} surviving mutant(s) are not classified as equivalent. Each is a behaviour no test distinguishes.`);

const negativeRows = tableRows(fields.get("negative_paths"));
const negativeBad = negativeRows.filter((r) => r.cells.length !== 3 || !/^(pass|fail|missing|partial)$/i.test(r.cells[2] ?? ""));
const negativeMissing = negativeRows.filter((r) => !/^pass$/i.test(r.cells[2] ?? ""));
check(
  "G21",
  negativeRows.length >= 1 && negativeBad.length === 0 && negativeMissing.length === 0,
  `${negativeRows.length} negative/boundary path(s), all passing`,
  `${negativeRows.length === 0 ? "no negative or boundary path is recorded. " : ""}${negativeMissing.length ? `not passing: ${negativeMissing.map((r) => `${r.cells[0]} (${r.cells[2]})`).join(", ")}. ` : ""}${negativeBad.length ? `malformed row(s) at line ${negativeBad.map((r) => r.line).join(", ")} - need branch | negative test | pass|fail|missing.` : ""}`,
);

check(
  "G22",
  num("focused_only") === 0 && num("skipped_or_xfail") === 0 && num("retry_only_passes") === 0,
  "no focused/skipped/retry-only tests",
  `honesty mechanisms are not clean: focused_only=${val("focused_only")}, skipped_or_xfail=${val("skipped_or_xfail")}, retry_only_passes=${val("retry_only_passes")}. A suite that disables or retries tests is not evidence.`,
);

check("G23", /^no$/i.test(val("snapshot_regenerated") ?? ""), "no snapshot was regenerated in this change", `snapshot_regenerated is "${val("snapshot_regenerated")}"; a regenerated snapshot moves a regression from detected to committed.`);

// --------------------------------------------------------------------------- G24 verdict support

const failed = checks.filter((c) => !c.ok);
const verdict = val("verdict");
const caveats = val("caveats") ?? "";
const cleanCaveats = /^none$/i.test(caveats);
const supported = failed.length === 0 && verdict === "VERIFIED" && cleanCaveats;
const verdictWhy =
  verdict === "VERIFIED"
    ? failed.length > 0
      ? `VERIFIED is not supported: ${failed.map((c) => c.id).join(", ")} failed`
      : !cleanCaveats
        ? `VERIFIED requires caveats: none. A limit the tests cannot close is VERIFIED_WITH_CAVEATS, and it does not pass this gate.`
        : "VERIFIED is supported by every check above"
    : `verdict is ${verdict}; this gate exits 0 only for VERIFIED with no failed check`;
check("G24", supported, verdictWhy, verdictWhy);

// --------------------------------------------------------------------------- report

const ok = checks.every((c) => c.ok);
if (asJson) {
  process.stdout.write(JSON.stringify({ report: reportPath, ok, verdict, checks }, null, 2) + "\n");
} else {
  const width = Math.max(...checks.map((c) => c.id.length));
  for (const c of checks) {
    process.stdout.write(`${c.id.padEnd(width)}  ${c.ok ? "ok  " : "FAIL"}  ${c.detail}\n`);
  }
  const passed = checks.filter((c) => c.ok).length;
  process.stdout.write(`\nadequacy-gate: ${passed}/${checks.length} checks passed  verdict=${verdict ?? "-"}  report=${reportPath}\n`);
  if (!ok) process.stdout.write("adequacy-gate: FAIL\n");
  else process.stdout.write("adequacy-gate: PASS\n");
}
process.exit(ok ? EXIT.PASS : EXIT.FAIL);
