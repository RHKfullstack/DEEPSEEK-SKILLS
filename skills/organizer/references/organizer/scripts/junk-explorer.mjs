#!/usr/bin/env node
/**
 * junk-explorer.mjs - drive-wide explorer that finds and cleans stale junk outside the workspace.
 *
 * Scans the named roots (default C:\ and D:\) for project `.work` folders, the user's TEMP folder
 * and the harness `~/.dsh/tmp` scratch folder. Report mode is read-only. With --apply and --out:
 *   - expired `.work` runs of every discovered project are purged by sink-retention.mjs itself;
 *   - top-level TEMP entries (files or folders, any tool) older than the window are removed;
 *   - old entries of `~/.dsh/tmp` are removed;
 *   - old generated scratch folders beside a project's `.work` sink (test-results, playwright-report,
 *     test-output, coverage, tmp, scratch, temp when untracked) and old dated legacy `work/<run>/`
 *     children are removed.
 * Before each automatic removal a planned journal line is written; a result line follows. Links and
 * reparse points are never followed. Review-only stores (tool installer archives, the harness
 * attachment store, untracked scratch files inside git projects) are listed and never removed here.
 *
 * Exit codes: 0 ran, 1 an apply failed or was refused, 2 usage or I/O error.
 */

import { appendFileSync, existsSync, lstatSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { AUTO_PROJECT_DIRS, DEFAULT_MAX_DEPTH, collectJunk } from "./junk-scan.mjs";

const VERSION = "1.0.0";
const HERE = dirname(fileURLToPath(import.meta.url));
const SWEEP = resolve(HERE, "sink-retention.mjs");
const DEFAULT_ROOTS = ["C:\\", "D:\\"];
const DEFAULT_HOURS = 24;
const MAX_DEPTH_CEILING = 12;
const BYTES_PER_MB = 1024 ** 2;
const RM_MAX_RETRIES = 3;
const RM_RETRY_DELAY_MS = 200;
const SWEEP_TIMEOUT_MS = 600_000;
const MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const GRANT_DATE = "2026-12-25";
const GRANT_LABEL = "owner standing grant: junk explorer";
const TOP_REVIEW_ROWS = 15;
const TOP_AUTO_ROWS = 25;
const DATED_RUN_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;

const USAGE = [
  `junk-explorer ${VERSION} - find and clean stale junk across drives (read-only by default)`,
  "",
  "Usage:",
  "  node scripts/junk-explorer.mjs [--roots C:\\;D:\\] [--temp <dir>] [--home <dir>] [--hours <n>] [--max-depth <n>]",
  "                                 [--apply --out <run-sink-out-dir>] [--json]",
  "",
  "  --roots       drive or folder roots to explore for project .work folders (default: C:\\;D:\\)",
  "  --temp        TEMP folder to inspect (default: the user's TEMP)",
  "  --hours       retention window in hours (default: 24)",
  "  --max-depth   folder depth for .work discovery (default: 6, ceiling: 12)",
  "  --apply       remove the automatic classes; needs --out",
  "  --out         folder receiving junk-report-<date>.md, junk-result-<date>.json and junk-journal-<date>.jsonl",
  "  --json        machine-readable result on stdout",
  "",
  "Automatic with --apply, when the newest file is older than the window and the path is not a link:",
  "  1. expired dated runs under <project>/.work/ (through sink-retention.mjs, all keep reasons hold);",
  "  2. top-level entries of the user's TEMP folder, any name, file or folder;",
  "  3. top-level entries of the harness ~/.dsh/tmp scratch folder;",
  "  4. generated scratch folders beside a project's .work sink: test-results, playwright-report,",
  "     test-output, coverage, tmp, scratch, temp (never when git tracks them), and dated legacy work/ children.",
  "Everything else (GameTools installer archives, the harness attachment store, untracked scratch files in",
  "git projects) is listed for review only and never removed here.",
].join("\n");

function fail2(message) {
  process.stderr.write(`junk-explorer: ${message}\n\n${USAGE}\n`);
  process.exit(2);
}

function parseRoots(value) {
  return String(value).split(/[;,]/).map((part) => part.trim()).filter(Boolean).map((part) => resolve(part));
}

function parseArgs(argv) {
  const options = { roots: DEFAULT_ROOTS, tempDir: tmpdir(), homeDir: homedir(), hours: DEFAULT_HOURS, maxDepth: DEFAULT_MAX_DEPTH, apply: false, json: false, outDir: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") { process.stdout.write(USAGE + "\n"); process.exit(0); }
    else if (arg === "--apply") options.apply = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--roots") options.roots = parseRoots(argv[++i] || "");
    else if (arg === "--temp") options.tempDir = resolve(argv[++i] || "");
    else if (arg === "--home") options.homeDir = resolve(argv[++i] || "");
    else if (arg === "--out") options.outDir = resolve(argv[++i] || "");
    else if (arg === "--hours") options.hours = Number(argv[++i]);
    else if (arg === "--max-depth") options.maxDepth = Number(argv[++i]);
    else fail2(`unknown argument: ${arg}`);
  }
  if (!options.roots.length) fail2("--roots needs at least one folder");
  if (!Number.isInteger(options.hours) || options.hours < 1) fail2("--hours needs a whole number of at least 1");
  if (!Number.isInteger(options.maxDepth) || options.maxDepth < 1 || options.maxDepth > MAX_DEPTH_CEILING) fail2(`--max-depth needs a whole number from 1 to ${MAX_DEPTH_CEILING}`);
  if (options.apply && !options.outDir) fail2("--apply needs --out: the run sink's out folder receives the journal and report");
  return options;
}

const lower = (value) => (process.platform === "win32" ? String(value).toLowerCase() : String(value));
const megabytes = (bytes) => `${(bytes / BYTES_PER_MB).toFixed(1)} MB`;
const roundHours = (value) => (Number.isFinite(value) ? value.toFixed(1) : "empty");

function localDate(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

function appendJournal(file, entry) {
  appendFileSync(file, JSON.stringify(entry) + "\n", "utf8");
}

/** Re-checks every guard on one automatic candidate right before it is removed. */
function autoGuard({ candidate, tempRoot, dshTmpRoot, outDir }) {
  const target = resolve(candidate.path);
  const parent = dirname(target);
  const name = basename(target);
  const category = candidate.category;
  if (category === "temp") { if (lower(parent) !== lower(tempRoot)) return "the target is not directly under the TEMP folder"; }
  else if (category === "dsh-tmp") { if (lower(parent) !== lower(dshTmpRoot)) return "the target is not directly under .dsh/tmp"; }
  else if (category === "project-scratch") {
    if (!candidate.root || lower(parent) !== lower(resolve(candidate.root))) return "the target is not directly under its project root";
    if (!AUTO_PROJECT_DIRS.includes(name)) return "the folder name is not a generated scratch name";
  } else if (category === "legacy-work-run") {
    if (!candidate.root || lower(parent) !== lower(join(resolve(candidate.root), "work"))) return "the target is not under the project's legacy work folder";
    if (!DATED_RUN_RE.test(name)) return "the legacy work child is not a dated run";
  } else return "the category is not automatic";
  const outLower = lower(outDir);
  if (outLower === lower(target) || outLower.startsWith(`${lower(target)}${sep}`)) return "the explorer output folder lives inside the target";
  let stats;
  try { stats = lstatSync(target); } catch { return "the target cannot be read"; }
  if (stats.isSymbolicLink()) return "the target is a junction or symbolic link";
  if (candidate.kind === "dir" && !stats.isDirectory()) return "the target is not a directory";
  if (candidate.kind === "file" && !stats.isFile()) return "the target is not a file";
  return null;
}

function applyAutoCandidates({ candidates, tempDir, dshTmpDir, outDir, journalFile }) {
  const results = [];
  const tempRoot = resolve(tempDir);
  const dshTmpRoot = resolve(dshTmpDir);
  for (const candidate of candidates) {
    const target = resolve(candidate.path);
    const problem = autoGuard({ candidate, tempRoot, dshTmpRoot, outDir });
    const entry = { ts: new Date().toISOString(), action: "purge-auto", category: candidate.category, path: target, kind: candidate.kind, bytes: candidate.bytes, files: candidate.files,
      newest: new Date(candidate.newestMs).toISOString(), rule: "stale junk older than the window", "confirmed-by": GRANT_LABEL, "confirmed-at": GRANT_DATE };
    if (problem) { appendJournal(journalFile, { ...entry, phase: "refused", problem }); results.push({ path: target, category: candidate.category, status: "refused", problem, bytes: candidate.bytes }); continue; }
    appendJournal(journalFile, { ...entry, phase: "planned" });
    let status = "purged";
    let error = null;
    try {
      rmSync(target, { recursive: true, force: false, maxRetries: RM_MAX_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
      if (existsSync(target)) { status = "failed"; error = "the target still exists after the removal"; }
    } catch (caught) { status = "failed"; error = caught.code || caught.message; }
    appendJournal(journalFile, { ...entry, phase: "result", status, ...(error ? { error } : {}) });
    results.push({ path: target, category: candidate.category, status, bytes: candidate.bytes, ...(error ? { error } : {}) });
  }
  return results;
}

function applyWorkProjects({ projects, hours, nowMs, journalFile }) {
  const results = [];
  for (const project of projects.filter((item) => item.expired.length > 0)) {
    const sink = join(project.root, ".work", `${localDate(nowMs)}-drive-junk-sweep`);
    const args = [SWEEP, "--root", project.root, "--sink", sink, "--hours", String(hours), "--apply", "--json"];
    const run = spawnSync(process.execPath, args, { encoding: "utf8", timeout: SWEEP_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES });
    let parsed = null;
    try { parsed = JSON.parse(run.stdout || "null"); } catch { parsed = null; }
    const entry = { ts: new Date().toISOString(), action: "purge-work-runs", root: project.root, sink, hours, "confirmed-by": GRANT_LABEL, "confirmed-at": GRANT_DATE };
    if (run.status === 0 && parsed) {
      const failed = Array.isArray(parsed.failed) ? parsed.failed : [];
      const row = { root: project.root, sink, status: failed.length ? "partial" : "purged", purged: parsed.purged || [], bytesReclaimed: parsed.bytesReclaimed || 0, failed, exit: run.status };
      appendJournal(journalFile, { ...entry, phase: "result", ...row });
      results.push(row);
    } else {
      const error = (run.error && run.error.message) || (run.stderr || "").trim().split(/\r?\n/).pop() || "sink-retention exited without a JSON result";
      appendJournal(journalFile, { ...entry, phase: "failed", exit: run.status, error });
      results.push({ root: project.root, sink, status: "failed", purged: [], bytesReclaimed: 0, failed: [{ problem: error }], exit: run.status });
    }
  }
  return results;
}

function autoCandidatesOf(data) {
  return [...data.temp.autoCandidates, ...data.dshTmp.autoCandidates, ...data.scratch.autoCandidates].sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
}

function leftoversReview(projects) {
  const rows = [];
  for (const project of projects) {
    if (!project.leftovers || project.leftovers.length === 0) continue;
    rows.push({ kind: "untracked-scratch", path: project.root, bytes: project.leftovers.reduce((sum, item) => sum + item.bytes, 0), files: project.leftovers.length,
      ageHours: Math.min(...project.leftovers.map((item) => item.ageHours)), note: "untracked scratch files outside .work in a git project; review and name them explicitly" });
  }
  return rows;
}

function renderReport(data, applied, options) {
  const lines = [`# Drive junk explorer — ${data.roots.join("; ")} — ${localDate(Date.parse(data.scannedAt))}`, ""];
  lines.push(`Mode: ${applied ? "apply" : "report (read-only)"}. Window: ${data.hours} h. Scanned at ${data.scannedAt}. TEMP: ${data.tempDir}. Harness tmp: ${join(data.homeDir, ".dsh", "tmp")}.`, "");
  const expired = data.projects.flatMap((project) => project.expired.map((run) => ({ ...run, root: project.root })));
  const expiredBytes = expired.reduce((sum, run) => sum + run.bytes, 0);
  const autoAll = autoCandidatesOf(data);
  const autoBytes = autoAll.reduce((sum, item) => sum + item.bytes, 0);
  const reviewRows = [...leftoversReview(data.projects), ...data.review];
  const reviewBytes = reviewRows.reduce((sum, item) => sum + item.bytes, 0);
  const autoApplied = applied ? applied.auto : [];
  const workApplied = applied ? applied.projects : [];
  lines.push("## Summary", "", "| class | entries | size | action |", "|---|---|---|---|");
  lines.push(`| expired .work runs in ${data.projects.length} discovered projects | ${expired.length} | ${megabytes(expiredBytes)} | ${applied ? "purged through sink-retention.mjs" : "would be purged with --apply"} |`);
  lines.push(`| old top-level entries in TEMP (any tool) | ${data.temp.autoCandidates.length} | ${megabytes(data.temp.autoCandidates.reduce((sum, item) => sum + item.bytes, 0))} | ${applied ? "purged directly with a journal line each" : "would be purged with --apply"} |`);
  lines.push(`| old entries in harness ~/.dsh/tmp | ${data.dshTmp.autoCandidates.length} | ${megabytes(data.dshTmp.autoCandidates.reduce((sum, item) => sum + item.bytes, 0))} | ${applied ? "purged directly with a journal line each" : "would be purged with --apply"} |`);
  lines.push(`| old generated project scratch dirs | ${data.scratch.autoCandidates.length} | ${megabytes(data.scratch.autoCandidates.reduce((sum, item) => sum + item.bytes, 0))} | ${applied ? "purged directly with a journal line each" : "would be purged with --apply"} |`);
  lines.push(`| review-only stores and untracked scratch | ${reviewRows.length} groups | ${megabytes(reviewBytes)} | listed only, never removed by this script |`);
  lines.push(`| recent temp entries kept (TEMP and ~/.dsh/tmp) | ${data.temp.recentCount + data.dshTmp.recentCount} | ${megabytes(data.temp.recentBytes + data.dshTmp.recentBytes)} | younger than ${data.hours} h |`, "");

  lines.push(`## Expired .work runs${applied ? "" : " (plan only; nothing removed)"}`, "");
  if (!expired.length) lines.push("None. Every discovered run is held by a keep reason.", "");
  else {
    lines.push("| project | run | size | files | age | result |", "|---|---|---|---|---|---|");
    for (const run of expired) {
      const done = workApplied.flatMap((row) => row.purged.map((name) => ({ root: row.root, name }))).some((row) => row.root === run.root && row.name === run.name);
      const failedRow = workApplied.find((row) => row.root === run.root && row.failed.some((item) => item.name === run.name));
      const outcome = applied ? (done ? "purged" : failedRow ? "failed" : "not applied") : "expires";
      lines.push(`| ${run.root} | ${run.name} | ${megabytes(run.bytes)} | ${run.files} | ${roundHours(run.ageHours)} h | ${outcome} |`);
    }
    lines.push("");
  }
  lines.push("Projects discovered:", "", "| project | runs | expired | kept by reason |", "|---|---|---|---|");
  for (const project of data.projects) {
    const kept = Object.entries(project.keptByReason).map(([code, count]) => `${code}=${count}`).join(", ") || "-";
    lines.push(`| ${project.root} | ${project.totalRuns} | ${project.expired.length} | ${kept} |`);
  }
  if (!data.projects.length) lines.push("| none | - | - | - |");
  lines.push("");

  lines.push(`## Automatic junk older than ${data.hours} h (largest ${TOP_AUTO_ROWS} shown; full list in --json)`, "");
  if (!autoAll.length) lines.push("None.", "");
  else {
    lines.push("| category | path | size | files | newest age | result |", "|---|---|---|---|---|---|");
    for (const item of autoAll.slice(0, TOP_AUTO_ROWS)) {
      const outcome = applied ? (autoApplied.find((row) => row.path === item.path)?.status || "not applied") : "would purge";
      lines.push(`| ${item.category}${item.knownLeak ? " (known leak)" : ""} | ${item.path} | ${megabytes(item.bytes)} | ${item.files} | ${roundHours(item.ageHours)} h | ${outcome} |`);
    }
    if (autoAll.length > TOP_AUTO_ROWS) lines.push("", `${autoAll.length - TOP_AUTO_ROWS} more automatic entries are in the JSON result (use --json).`);
    lines.push("");
  }
  lines.push("## Review-only candidates (never removed by this script)", "");
  if (!reviewRows.length) lines.push("None.", "");
  else {
    lines.push("| kind | path | size | files | newest age | note |", "|---|---|---|---|---|---|");
    for (const row of reviewRows.slice(0, TOP_REVIEW_ROWS)) lines.push(`| ${row.kind} | ${row.path} | ${megabytes(row.bytes)} | ${row.files} | ${roundHours(row.ageHours)} h | ${row.note} |`);
    if (reviewRows.length > TOP_REVIEW_ROWS) lines.push("", `${reviewRows.length - TOP_REVIEW_ROWS} smaller review groups are in the JSON result.`);
    lines.push("");
  }
  if (data.projects.some((project) => project.leftovers && project.leftovers.length)) {
    lines.push("Untracked scratch files found outside .work in git projects (review only):", "");
    for (const project of data.projects) for (const item of project.leftovers || []) lines.push(`- ${join(project.root, item.path)} — ${item.bytes} bytes, ${roundHours(item.ageHours)} h old`);
    lines.push("");
  }
  lines.push("## Limits", "",
    `- Only directories named .work found within depth ${options.maxDepth} of the roots are explored for runs; links, system folders and build trees are not entered.`,
    "- TEMP and ~/.dsh/tmp cleanup covers top-level entries only, files or folders, any tool, when the newest content is older than the window; locked or refused entries are reported and left.",
    "- Tool installer archives, the harness attachment store and untracked scratch files in git projects are review-only. Tracked files are never removed.",
    "- A removal refused or failed is reported and never retried by another command.", "");
  if (applied) {
    const failedAuto = autoApplied.filter((row) => row.status !== "purged");
    const failedWork = workApplied.filter((row) => row.status !== "purged");
    const purgedAuto = autoApplied.filter((row) => row.status === "purged");
    lines.push("## Applied", "", `Work projects swept: ${workApplied.length} (${workApplied.reduce((sum, row) => sum + row.purged.length, 0)} runs, ${workApplied.reduce((sum, row) => sum + row.bytesReclaimed, 0)} bytes). Automatic junk entries purged: ${purgedAuto.length} of ${autoApplied.length} (${purgedAuto.reduce((sum, row) => sum + row.bytes, 0)} bytes). Failures or refusals: ${failedAuto.length + failedWork.length}.`, "");
    for (const row of failedAuto) lines.push(`- not removed ${row.path}: ${row.problem || row.error}`);
    for (const row of failedWork) for (const item of row.failed) lines.push(`- project ${row.root}: ${item.problem}`);
    if (failedAuto.length || failedWork.length) lines.push("");
  }
  return lines.join("\n") + "\n";
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const nowMs = Date.now();
  let data;
  try { data = collectJunk({ roots: options.roots, tempDir: options.tempDir, hours: options.hours, maxDepth: options.maxDepth, homeDir: options.homeDir, nowMs }); }
  catch (error) { fail2(`scan failed: ${error.message}`); }
  const autoAll = autoCandidatesOf(data);
  if (options.apply) {
    const outDir = options.outDir;
    mkdirSync(outDir, { recursive: true });
    const date = localDate(nowMs);
    const journalFile = join(outDir, `junk-journal-${date}.jsonl`);
    const work = applyWorkProjects({ projects: data.projects, hours: options.hours, nowMs, journalFile });
    const auto = applyAutoCandidates({ candidates: autoAll, tempDir: options.tempDir, dshTmpDir: join(options.homeDir, ".dsh", "tmp"), outDir, journalFile });
    const applied = { projects: work, auto };
    const report = renderReport(data, applied, options);
    writeFileSync(join(outDir, `junk-report-${date}.md`), report, "utf8");
    writeFileSync(join(outDir, `junk-result-${date}.json`), JSON.stringify({ version: VERSION, ...data, applied, journalFile }, null, 2) + "\n", "utf8");
    if (options.json) process.stdout.write(JSON.stringify({ version: VERSION, mode: "apply", ...data, applied, outDir, journalFile }, null, 2) + "\n");
    else process.stdout.write(report);
    const failures = work.filter((row) => row.status !== "purged").length + auto.filter((row) => row.status !== "purged").length;
    process.exit(failures ? 1 : 0);
  }
  const report = renderReport(data, null, options);
  if (options.json) process.stdout.write(JSON.stringify({ version: VERSION, mode: "report", ...data, applied: null }, null, 2) + "\n");
  else process.stdout.write(report);
  process.exit(0);
}

main();
