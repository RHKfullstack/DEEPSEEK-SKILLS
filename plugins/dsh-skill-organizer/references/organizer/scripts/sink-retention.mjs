#!/usr/bin/env node
/**
 * sink-retention.mjs - the successor sweep over one project's .work/ runs.
 *
 * The organizer rule this executes: the next run purges the finished runs of the same project whose
 * newest file is older than the retention window, and touches nothing else. Only a directory directly
 * under <root>/.work/ named YYYY-MM-DD-<slug> is a run. A run stays when any keep reason holds
 * (retention-scan.mjs). With no --apply the sweep reports and writes nothing outside its own sink.
 *
 * With --apply each expired run is removed one literal path at a time behind purgeTarget()'s guards,
 * after the purge is recorded (manifest row, plan row, journal line); the purge is then logged in
 * .work/retention-log.jsonl. A failure on one run never stops the others.
 *
 * Exit codes: 0 = ran (also when nothing expired), 1 = a purge failed or a guard refused a target,
 * 2 = usage or I/O error.
 */

import { existsSync, lstatSync, mkdirSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import {
  RUN_NAME_RE, ageHoursOf, collectReferences, keepReasonsForRun, leftoverCandidates, listWorkEntries,
  lower, measureTree, trackedRuns,
} from "./retention-scan.mjs";
import { recordFinishedPurge, recordPlannedPurge } from "./retention-record.mjs";

const VERSION = "1.0.0";
// The owner set the window to 24 hours on 2026-12-25 (GRANT_DATE), after a first answer of 14 days.
const DEFAULT_RETENTION_HOURS = 24;
const GRANT_DATE = "2026-12-25";
const BYTES_PER_GIGABYTE = 1024 ** 3;
const RM_MAX_RETRIES = 3;
const RM_RETRY_DELAY_MS = 200;
const MAX_PRINTED_KEPT_RUNS = 40;

const USAGE = [
  `sink-retention ${VERSION} - the successor sweep over one project's .work/ runs`,
  "",
  "Usage:",
  "  node scripts/sink-retention.mjs [--root <project-root>] [--sink <current-run>] [--hours <n>]",
  "                               [--apply] [--json] [--no-reference-scan]",
  "",
  "  --root               project that owns .work/ (default: current directory)",
  "  --sink               the run performing the sweep; kept as the current run and given the report",
  "  --hours              retention window in hours (default: 24)",
  "  --apply              purge the expired runs; requires --sink, which is created when missing",
  "  --json               machine-readable result on stdout",
  "  --no-reference-scan  skip reading the project's text files for citations of a run",
  "",
  "Only a directory directly under <root>/.work/ named YYYY-MM-DD-<slug> is ever removed. A run stays",
  "when it is current, latest or recent, holds a handoff, an unfinished plan, a pending marker or a pin,",
  "is cited by a project file, is tracked by git, is or contains a link, holds a git repository or a",
  "protected file in quarantine/.",
  "",
  "Exit codes: 0 ran (also when nothing expired), 1 a purge failed or a guard refused a target,",
  "2 usage or I/O error.",
].join("\n");

function fail2(message) {
  process.stderr.write(`sink-retention: ${message}\n\n${USAGE}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const options = { root: process.cwd(), sink: null, hours: DEFAULT_RETENTION_HOURS, apply: false, json: false, referenceScan: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") { process.stdout.write(USAGE + "\n"); process.exit(0); }
    else if (arg === "--apply") options.apply = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--no-reference-scan") options.referenceScan = false;
    else if (arg === "--root") options.root = argv[++i];
    else if (arg === "--sink") options.sink = argv[++i];
    else if (arg === "--hours") options.hours = Number(argv[++i]);
    else fail2(`unknown argument: ${arg}`);
  }
  options.root = resolve(options.root || "");
  if (!existsSync(options.root) || !lstatSync(options.root).isDirectory()) fail2(`--root is not a directory: ${options.root}`);
  if (!Number.isInteger(options.hours) || options.hours < 1) fail2("--hours needs a whole number of at least 1");
  const workDir = safeWorkDir(options.root);
  if (workDir === null) fail2(`.work under ${options.root} is a junction or symbolic link; refusing to sweep through it`);
  if (options.sink) {
    options.sink = resolve(options.root, options.sink);
    if (lower(dirname(options.sink)) !== lower(workDir)) fail2(`--sink must be a run directory directly under ${workDir}`);
    if (!RUN_NAME_RE.test(basename(options.sink))) fail2(`--sink must be named YYYY-MM-DD-<slug>: ${options.sink}`);
    let sinkStats = null;
    try { sinkStats = lstatSync(options.sink); } catch { sinkStats = null; }
    if (sinkStats) {
      if (sinkStats.isSymbolicLink()) fail2(`--sink must be a real run directory, not a junction or symbolic link: ${options.sink}`);
      if (!sinkStats.isDirectory()) fail2(`--sink is not a directory: ${options.sink}`);
    }
  } else if (options.apply) {
    fail2("--apply needs --sink: the run performing the sweep records every purge it makes");
  }
  return options;
}

/** The literal .work path, or null when .work itself is a link (a sweep must not follow it). */
function safeWorkDir(root) {
  const workDir = resolve(root, ".work");
  if (!existsSync(workDir)) return workDir;
  try { return lstatSync(workDir).isSymbolicLink() ? null : workDir; } catch { return null; }
}

function guardProblem({ workDir, name, target, currentSinkReal, hasReparse }) {
  if (!RUN_NAME_RE.test(name)) return "the name is not YYYY-MM-DD-<slug>";
  if (lower(dirname(target)) !== lower(workDir)) return "the target is not directly under .work/";
  if (currentSinkReal && lower(target) === lower(currentSinkReal)) return "the target is the current sink";
  if (hasReparse) return "the run is, or contains, a junction or symbolic link";
  let stats;
  try { stats = lstatSync(target); } catch { return "the target cannot be read"; }
  if (stats.isSymbolicLink()) return "the target is a link";
  if (!stats.isDirectory()) return "the target is not a directory";
  try {
    const realTarget = realpathSync(target);
    if (currentSinkReal && lower(realTarget) === lower(currentSinkReal)) return "the target's real path is the current sink";
    if (lower(realTarget) !== lower(resolve(realpathSync(workDir), name))) return "the real path differs from the literal path";
  } catch {
    return "the real path cannot be resolved";
  }
  return null;
}

/** Removes one run behind the guards, and reports a refusal instead of forcing it. */
function purgeTarget(context) {
  const problem = guardProblem(context);
  if (problem) return { ok: false, problem };
  try {
    rmSync(context.target, { recursive: true, force: false, maxRetries: RM_MAX_RETRIES, retryDelay: RM_RETRY_DELAY_MS });
  } catch (error) {
    return { ok: false, problem: `the removal failed: ${error.code || error.message}` };
  }
  return existsSync(context.target) ? { ok: false, problem: "the directory still exists after the removal" } : { ok: true };
}

const EXPIRED_EVIDENCE = "no keep reason holds: not current or latest, no handoff, no unfinished plan, no pending marker, no pin, no citation, no tracked file, no link, no protected file in quarantine";

function localDate(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
}

function localTime(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function gigabytes(bytes) {
  return (bytes / BYTES_PER_GIGABYTE).toFixed(2);
}

function sweep(options) {
  const workDir = safeWorkDir(options.root);
  if (workDir === null) return { options, workDir: resolve(options.root, ".work"), absent: true, runs: [], decisions: [], notRuns: [], leftovers: null, purged: [], failed: [] };
  if (!existsSync(workDir)) {
    return { options, workDir, absent: true, runs: [], decisions: [], notRuns: [], leftovers: null, purged: [], failed: [] };
  }
  const entries = listWorkEntries(workDir);
  const runs = entries.filter((entry) => entry.kind === "run");
  const currentSink = options.sink ? resolve(options.sink) : null;
  // A sink named on the command line may not exist yet; --apply creates it below.
  const currentSinkReal = currentSink && existsSync(currentSink) ? realpathSync(currentSink) : null;
  const workDirReal = realpathSync(workDir);
  const nowMs = Date.now();
  const measured = new Map(runs.map((run) => [run.name, measureTree(run.path)]));
  const latestName = runs.reduce((best, run) => {
    if (!best) return run.name;
    return measured.get(run.name).newestMs > measured.get(best).newestMs ? run.name : best;
  }, null);
  const references = options.referenceScan ? collectReferences({ root: options.root, runs }) : new Map();
  const git = trackedRuns(options.root);

  const decisions = runs.map((run) => {
    const stats = measured.get(run.name);
    const ageHours = ageHoursOf(stats, nowMs);
    const reasons = keepReasonsForRun({
      runDir: run.path, runName: run.name, root: options.root, measured: stats, references, git,
      isCurrent: currentSinkReal !== null && lower(resolve(workDirReal, run.name)) === lower(currentSinkReal),
      isLatest: run.name === latestName,
      ageHours, hours: options.hours,
    });
    return { name: run.name, path: run.path, files: stats.files, bytes: stats.bytes, newestMs: stats.newestMs,
      ageHours, reasons, expired: reasons.length === 0, hasReparse: stats.hasReparse };
  }).sort((a, b) => a.newestMs - b.newestMs || a.name.localeCompare(b.name));

  const result = { options, workDir, absent: false, runs, decisions, purged: [], failed: [],
    notRuns: entries.filter((entry) => entry.kind !== "run"), leftovers: leftoverCandidates(options.root) };

  if (!options.apply) return result;
  if (!existsSync(currentSink)) mkdirSync(currentSink, { recursive: true });
  for (const run of decisions.filter((decision) => decision.expired)) {
    const stats = measured.get(run.name);
    try {
      recordPlannedPurge({ sink: currentSink, runPath: run.path, measured: stats, ageHours: run.ageHours,
        hours: options.hours, grantDate: GRANT_DATE, reason: EXPIRED_EVIDENCE });
    } catch (error) {
      result.failed.push({ name: run.name, problem: `the purge record could not be written: ${error.code || error.message}` });
      continue;
    }
    const outcome = purgeTarget({ workDir, name: run.name, target: run.path, currentSinkReal, hasReparse: stats.hasReparse });
    if (outcome.ok) {
      try {
        recordFinishedPurge({ workDir, runPath: run.path, measured: stats, hours: options.hours, sink: currentSink });
      } catch { /* the run is removed; the sink journal still holds its purge line */ }
      result.purged.push(run.name);
    } else {
      result.failed.push({ name: run.name, problem: outcome.problem });
    }
  }
  return result;
}

function renderReport(result) {
  const { options, decisions } = result;
  const lines = [
    `# Sink retention — ${options.root} — ${localDate()}`,
    "",
    `Window: ${options.hours} h. Mode: ${options.apply ? "apply" : "report"}. Swept at ${new Date().toISOString()}.`,
    "",
  ];
  if (result.absent) return [...lines, "No `.work/` folder exists under this project; nothing to sweep."].join("\n");

  const expired = decisions.filter((decision) => decision.expired);
  const kept = decisions.filter((decision) => !decision.expired);
  lines.push("## Expired runs", "", "| run | GB | files | newest file (age) | result |", "|---|---|---|---|---|");
  for (const run of expired) {
    const outcome = result.purged.includes(run.name) ? "purged"
      : result.failed.find((failure) => failure.name === run.name)?.problem || "expires; not purged in report mode";
    lines.push(`| ${run.name} | ${gigabytes(run.bytes)} | ${run.files} | ${new Date(run.newestMs).toISOString()} (${run.ageHours.toFixed(1)} h) | ${outcome} |`);
  }
  if (!expired.length) lines.push("| none | - | - | - | - |");

  const byReason = new Map();
  for (const run of kept) {
    const code = run.reasons[0].code;
    byReason.set(code, (byReason.get(code) || 0) + 1);
  }
  lines.push("", "## Kept runs", "",
    `| reason | runs |`, `|---|---|`,
    ...[...byReason.entries()].map(([code, count]) => `| ${code} | ${count} |`), "",
    "| run | GB | reason | detail |", "|---|---|---|---|");
  for (const run of kept) lines.push(`| ${run.name} | ${gigabytes(run.bytes)} | ${run.reasons[0].code} | ${run.reasons.map((r) => `${r.code}: ${r.detail}`).join("; ")} |`);
  if (!kept.length) lines.push("| none | - | - | - |");

  lines.push("", "## Entries under .work that are not runs (never removed)", "", "| name | kind |", "|---|---|");
  for (const entry of result.notRuns) lines.push(`| ${entry.name} | ${entry.kind} |`);
  if (!result.notRuns.length) lines.push("| none | - |");

  lines.push("", "## Leftovers outside the sink (listed, never removed)", "");
  if (result.leftovers === null) lines.push("Not listed: the project is not a git repository, or git could not answer.");
  else if (!result.leftovers.length) lines.push("None found among the untracked files.");
  else {
    lines.push("| path | KB | modified |", "|---|---|---|");
    for (const item of result.leftovers) lines.push(`| ${item.path} | ${(item.bytes / 1024).toFixed(1)} | ${localDate(new Date(item.mtimeMs))} |`);
  }

  const reclaimed = decisions.filter((run) => result.purged.includes(run.name)).reduce((sum, run) => sum + run.bytes, 0);
  lines.push("", "## Summary", "",
    `${decisions.length} runs: ${expired.length} expired, ${result.purged.length} purged (${gigabytes(reclaimed)} GB reclaimed), `
    + `${result.failed.length} failed, ${kept.length} kept, ${result.notRuns.length} entries that are not runs.`, "");
  return lines.join("\n");
}

function jsonResult(result) {
  const slim = (run) => ({ run: run.name, path: run.path, bytes: run.bytes, files: run.files, ageHours: Number(run.ageHours.toFixed(2)),
    reasons: run.reasons.map((r) => ({ code: r.code, detail: r.detail })) });
  return {
    tool: "sink-retention", version: VERSION, root: result.options.root, sink: result.options.sink,
    hours: result.options.hours, mode: result.options.apply ? "apply" : "report",
    expired: result.decisions.filter((run) => run.expired).map(slim),
    kept: result.decisions.filter((run) => !run.expired).map(slim),
    notRuns: result.notRuns.map((entry) => ({ name: entry.name, kind: entry.kind })),
    leftovers: result.leftovers, purged: result.purged, failed: result.failed,
    bytesReclaimed: result.decisions.filter((run) => result.purged.includes(run.name)).reduce((sum, run) => sum + run.bytes, 0),
  };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const result = sweep(options);
  const report = renderReport(result);
  if (options.sink && !result.absent) {
    mkdirSync(resolve(options.sink, "out"), { recursive: true });
    writeFileSync(resolve(options.sink, "out", `sink-retention-${localDate()}.md`), report + "\n", "utf8");
  }
  if (options.json) {
    process.stdout.write(JSON.stringify(jsonResult(result), null, 2) + "\n");
  } else {
    process.stdout.write(truncateKeptRows(report.split("\n")) + "\n");
  }
  const refused = result.failed.length;
  process.exit(refused ? 1 : 0);
}

// The kept-run table can hold hundreds of rows; the report file keeps them all, stdout shows the first ones.
function truncateKeptRows(lines) {
  const tableStart = lines.indexOf("| run | GB | reason | detail |") + 2;
  if (tableStart < 2) return lines.join("\n");
  const rows = [];
  let index = tableStart;
  while (index < lines.length && lines[index].startsWith("|")) { rows.push(lines[index]); index++; }
  const hidden = rows.length - MAX_PRINTED_KEPT_RUNS;
  if (hidden <= 0) return lines.join("\n");
  return [...lines.slice(0, tableStart + MAX_PRINTED_KEPT_RUNS), `| … ${hidden} more kept runs are in the report file | | | |`, ...lines.slice(index)].join("\n");
}

main();
