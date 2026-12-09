#!/usr/bin/env node
/**
 * Proves the encoding gate on this plugin's own files: the clean fixture passes, each corrupt
 * fixture fails for the right reason, an exemption is honoured by default and audited on request,
 * a report that does not describe the tree is refused, and the plugin root is clean.
 *
 * Every case prints the exit code it actually observed, because an exit code is the only claim a
 * build can act on.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SCAN = join(ROOT, "scripts", "scan.mjs");
const FIXTURES = join(ROOT, "tests", "fixtures");
const TMP = join(ROOT, "tests", ".tmp");

const failures = [];

function runScan(args) {
  const result = spawnSync(process.execPath, [SCAN, ...args], { cwd: ROOT, encoding: "utf8" });
  return { status: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

function parseReport(result) {
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

function kindsOf(report) {
  const kinds = new Set();
  for (const file of report?.findingFiles ?? []) for (const finding of file.findings) kinds.add(finding.kind);
  return [...kinds].sort();
}

function caseRun(label, args, expectedStatus, assert) {
  const result = runScan(args);
  const problems = [];
  if (result.status !== expectedStatus) {
    problems.push(`exit ${result.status}, expected ${expectedStatus}`);
  }
  if (assert && problems.length === 0) assert(result, problems);

  const verdict = problems.length === 0 ? "PASS" : "FAIL";
  if (problems.length > 0) failures.push(`${label}: ${problems.join("; ")}`);
  console.log(`${verdict}  ${label.padEnd(34)} exit ${String(result.status).padStart(2)}   ${problems.join("; ")}`);
  return result;
}

function writeRawBytes(name, bytes) {
  writeFileSync(join(TMP, name), bytes);
}

function firstBytes(path, count = 8) {
  return [...readFileSync(path).subarray(0, count)].map((b) => b.toString(16).padStart(2, "0")).join(" ");
}

// --- fixtures on disk, so the reader can check them with a hex viewer ---------------------------
console.log("fixtures");
for (const name of ["clean-utf8.md", "bom-utf8.md", "mojibake.md", "invalid-utf8.md"]) {
  const path = join(FIXTURES, name);
  console.log(`  ${name.padEnd(18)} first bytes ${firstBytes(path).padEnd(24)}`);
}

mkdirSync(TMP, { recursive: true });
try {
  // Two containers a marker cannot excuse, written as raw bytes at run time.
  writeRawBytes("utf16le.txt", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("hello", "utf16le")]));
  writeRawBytes("nul-bytes.txt", Buffer.from([0x61, 0x00, 0x62, 0x00, 0x63, 0x00]));
  console.log("  generated           tests/.tmp/utf16le.txt (ff fe ...) and tests/.tmp/nul-bytes.txt (a 00 b 00)");

  console.log("");
  console.log("cases");

  caseRun("clean fixture alone", ["--json", join(FIXTURES, "clean-utf8.md")], 0, (result, problems) => {
    const report = parseReport(result);
    if (!report) return problems.push("stdout was not JSON");
    if (report.totals.scanned !== 1) problems.push(`scanned ${report.totals.scanned}, expected 1`);
    if (report.totals.findings !== 0) problems.push(`${report.totals.findings} findings on a clean file`);
  });

  const defaultRun = caseRun("fixtures, default (exemptions)", ["--json", FIXTURES], 0, (result, problems) => {
    const report = parseReport(result);
    if (!report) return problems.push("stdout was not JSON");
    const exempt = (report.exemptFiles ?? []).map((path) => path.split(/[\\/]/).pop()).sort();
    const wanted = ["bom-utf8.md", "invalid-utf8.md", "mojibake.md"];
    if (JSON.stringify(exempt) !== JSON.stringify(wanted)) {
      problems.push(`exempt list ${JSON.stringify(exempt)}, expected ${JSON.stringify(wanted)}`);
    }
    if (report.totals.findings !== 0) problems.push(`${report.totals.findings} findings counted through an exemption`);
  });

  caseRun("fixtures, --include-exempt", ["--json", FIXTURES, "--include-exempt"], 1, (result, problems) => {
    const report = parseReport(result);
    if (!report) return problems.push("stdout was not JSON");
    const kinds = kindsOf(report);
    const wanted = ["invalid-utf8", "mojibake", "utf8-bom"];
    if (JSON.stringify(kinds) !== JSON.stringify(wanted)) {
      problems.push(`kinds ${JSON.stringify(kinds)}, expected ${JSON.stringify(wanted)}`);
    }
    if (report.totals.findings !== 3) problems.push(`${report.totals.findings} findings, expected 3`);
  });

  caseRun("invalid bytes are located", ["--json", join(FIXTURES, "invalid-utf8.md"), "--include-exempt"], 1, (result, problems) => {
    const report = parseReport(result);
    const finding = report?.findingFiles?.[0]?.findings?.find((f) => f.kind === "invalid-utf8");
    if (!finding) problems.push("no invalid-utf8 finding");
    else if (typeof finding.first?.byteOffset !== "number") problems.push("the finding has no byte offset");
    else if (finding.first.line < 1) problems.push("the finding has no line");
  });

  caseRun("utf-16 BOM container", ["--json", join(TMP, "utf16le.txt")], 1, (result, problems) => {
    const kinds = kindsOf(parseReport(result));
    if (!kinds.includes("utf16-bom")) problems.push(`kinds ${JSON.stringify(kinds)}, expected utf16-bom`);
  });

  caseRun("NUL bytes without a BOM", ["--json", join(TMP, "nul-bytes.txt")], 1, (result, problems) => {
    const kinds = kindsOf(parseReport(result));
    if (!kinds.includes("nul-bytes")) problems.push(`kinds ${JSON.stringify(kinds)}, expected nul-bytes`);
  });

  // --out writes the report itself, because a shell redirect is not encoding-neutral: PowerShell 5.1
  // turns `node scan.mjs --json . > report.json` into a UTF-16LE file. This case fails if that
  // regresses, and it is the reason --out exists at all.
  const auditPath = join(TMP, "audit-report.json");
  caseRun("report written by --out", ["--out", auditPath, FIXTURES], 0, (result, problems) => {
    if (!existsSync(auditPath)) return problems.push("no report file was written");
    const first = readFileSync(auditPath).subarray(0, 2).toString("hex");
    if (first !== "7b0a") problems.push(`report starts ${first}, expected 7b0a (a JSON object, no BOM, not UTF-16)`);
  });

  const stale = JSON.parse(readFileSync(auditPath, "utf8"));
  stale.findingFiles[0].findings[0].count += 1;
  writeFileSync(join(TMP, "stale-report.json"), JSON.stringify(stale, null, 2));

  caseRun("stale report is refused", ["--verify-report", join(TMP, "stale-report.json")], 3);
  caseRun("fresh report is accepted", ["--verify-report", auditPath], 0, (result, problems) => {
    if (!result.stdout.includes("matches the tree")) problems.push("no confirmation on stdout");
  });

  caseRun("the scanner does not exempt itself", ["--json", SCAN], 0, (result, problems) => {
    const report = parseReport(result);
    if ((report?.exemptFiles ?? []).length !== 0) problems.push("the scanner carries the exemption marker");
    if ((report?.totals?.findings ?? 0) !== 0) problems.push("the scanner has findings");
  });

  // The two generated containers must not be in the tree when the plugin's own gate runs, or the
  // gate would report its own fixtures as corruption.
  rmSync(TMP, { recursive: true, force: true });

  caseRun("the plugin root is clean", ["--json", ROOT], 0, (result, problems) => {
    const report = parseReport(result);
    if ((report?.totals?.findings ?? 0) !== 0) {
      problems.push(`${report.totals.findings} findings in the plugin itself: ${kindsOf(report).join(",")}`);
    }
  });
} finally {
  rmSync(TMP, { recursive: true, force: true });
}

console.log("");
if (failures.length > 0) {
  console.log(`FAIL  ${failures.length} of the gate's own cases did not behave:\n  ${failures.join("\n  ")}`);
  process.exit(1);
}
console.log("PASS  the gate passes clean files, fails each corrupt fixture, and refuses a stale report");
