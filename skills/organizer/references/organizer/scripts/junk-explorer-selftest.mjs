#!/usr/bin/env node
/**
 * junk-explorer-selftest.mjs - proves the drive junk explorer removes generic stale junk safely.
 *
 * Builds fixture drives, TEMP and home folders under an explicit --out directory, then runs
 * junk-explorer.mjs in report mode and apply mode against them. Nothing outside --out is touched.
 * Exit 0 only when every check matches.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const EXPLORER = resolve(HERE, "junk-explorer.mjs");
const HOURS_TO_SECONDS = 3600;
const MILLISECONDS_PER_SECOND = 1000;
const SPAWN_TIMEOUT_MS = 120_000;
const AGE_HOURS = { expired: 100, old: 72, middle: 48, recent: 1 };
const PREVIEW_CHARS = 200;
const EXPECTED = { projects: 3, oldRuns: 2, oldTempEntries: 8, dshTmpEntries: 1, scratchDirs: 5, autoEntries: 14 };

function parseOut(argv) {
  let out = resolve(process.cwd(), ".work", `${new Date().toISOString().slice(0, 10)}-junk-explorer-selftest`);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") out = resolve(argv[++i] || "");
    else if (argv[i] === "--help" || argv[i] === "-h") { process.stdout.write("usage: node scripts/junk-explorer-selftest.mjs [--out <dir>]\n"); process.exit(0); }
    else { process.stderr.write(`unknown argument: ${argv[i]}\n`); process.exit(2); }
  }
  if (!out) { process.stderr.write("--out needs a path\n"); process.exit(2); }
  return out;
}

const outDir = parseOut(process.argv.slice(2));
const nowSeconds = Date.now() / MILLISECONDS_PER_SECOND;

function reset(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

function write(file, content, ageHours) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  if (ageHours !== undefined) { const at = nowSeconds - ageHours * HOURS_TO_SECONDS; utimesSync(file, at, at); }
}

function runFile(root, rel, ageHours) {
  write(join(root, rel), "fixture\n", ageHours);
}

function listAll(dir) {
  if (!existsSync(dir)) return [];
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) { found.push(`link:${path}`); continue; }
    if (entry.isDirectory()) { found.push(`dir:${path}`, ...listAll(path)); }
    else found.push(`file:${path}`);
  }
  return found.sort();
}

function localDate() {
  const d = new Date();
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

function buildFixtures(caseDir) {
  const drive = join(caseDir, "drive");
  const temp = join(caseDir, "temp");
  const home = join(caseDir, "home");
  reset(caseDir);
  runFile(drive, "proj-a/.work/2026-01-01-old/out/a.txt", AGE_HOURS.old);
  runFile(drive, "proj-a/.work/2026-01-10-current/out/a.txt", undefined);
  runFile(drive, "group/proj-b/.work/2026-01-02-old/raw/a.bin", AGE_HOURS.middle);
  runFile(drive, "group/proj-b/.work/2026-01-11-current/out/a.txt", undefined);
  runFile(drive, "group/proj-b/work/2026-01-03-legacy/out/a.txt", AGE_HOURS.middle);
  runFile(drive, "proj-c/.work/not-a-run/a.txt", AGE_HOURS.expired);
  runFile(drive, "proj-a/test-results/old/result.txt", AGE_HOURS.middle);
  runFile(drive, "proj-a/coverage/old/index.html", AGE_HOURS.middle);
  runFile(drive, "proj-a/tmp/old.tmp", AGE_HOURS.middle);
  runFile(drive, "proj-a/scratch/new.txt", AGE_HOURS.recent);
  runFile(drive, "group/proj-b/playwright-report/old/index.html", AGE_HOURS.middle);

  write(join(temp, "app-check-OLD1/profile/data.bin"), "old profile cache\n", AGE_HOURS.old);
  write(join(temp, "app-check-NEW1/profile/data.bin"), "recent profile cache\n", AGE_HOURS.recent);
  write(join(temp, "game-runtime-OLD1/files/a.txt"), "old runtime\n", AGE_HOURS.middle);
  write(join(temp, "app-fixture-keystore-OLD1/a.txt"), "old fixture\n", AGE_HOURS.middle);
  write(join(temp, "rpg-gate-OLD1/a.txt"), "old rpg gate\n", AGE_HOURS.middle);
  write(join(temp, "playwright-artifacts-OLD1/trace.zip"), "trace\n", AGE_HOURS.middle);
  write(join(temp, "playwright-download-OLD1/file.bin"), "download\n", AGE_HOURS.middle);
  write(join(temp, "unrelated-old/data.txt"), "another tool's leftover\n", AGE_HOURS.expired);
  write(join(temp, "installer-leftover.tmp"), "old temp file\n", AGE_HOURS.expired);
  const outside = join(caseDir, "outside", "keep-target");
  write(join(outside, "keep.txt"), "must survive\n", AGE_HOURS.old);
  symlinkSync(outside, join(temp, "app-check-LINK1"), process.platform === "win32" ? "junction" : "dir");

  write(join(home, ".dsh/tmp/ops/log.txt"), "ops scratch\n", AGE_HOURS.expired);
  write(join(home, "GameTools/_downloads/tool.zip"), "archive\n", AGE_HOURS.expired);
  write(join(home, ".dsh/attachments/v1/blob.bin"), "session evidence\n", AGE_HOURS.recent);
  return { drive, temp, home, outside };
}

function explore(paths, extra) {
  const args = [EXPLORER, "--roots", paths.drive, "--temp", paths.temp, "--home", paths.home, "--json", ...extra];
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: SPAWN_TIMEOUT_MS });
  let json = null;
  try { json = JSON.parse(result.stdout || "null"); } catch { json = null; }
  return { exit: result.status, json, stderr: result.stderr || "", stdout: result.stdout || "" };
}

const checks = [];
function expect(name, ok, detail = "") { checks.push({ name, ok, detail }); }

// 1. Report mode is read-only and classifies every fixture correctly.
const reportCase = join(outDir, "report");
const reportPaths = buildFixtures(reportCase);
const beforeDrive = listAll(reportPaths.drive).join("\n");
const beforeTemp = listAll(reportPaths.temp).join("\n");
const reportOut = join(reportCase, "explorer-out");
const reportRun = explore(reportPaths, ["--out", reportOut]);
const rj = reportRun.json;
expect("report mode exits 0 with JSON", reportRun.exit === 0 && rj !== null, `exit ${reportRun.exit}: ${reportRun.stderr.slice(0, PREVIEW_CHARS)}`);
expect("report mode writes nothing in the drive fixtures", listAll(reportPaths.drive).join("\n") === beforeDrive, "drive fixtures changed");
expect("report mode writes nothing in the temp fixtures and creates no out folder", listAll(reportPaths.temp).join("\n") === beforeTemp && !existsSync(reportOut), "temp fixtures or out changed");
const projectRoots = rj ? rj.projects.map((p) => p.root) : [];
expect("discovers proj-a, nested proj-b and the fixed non-run proj-c project", projectRoots.length === EXPECTED.projects && projectRoots.some((p) => p.endsWith("proj-a")) && projectRoots.some((p) => p.endsWith("proj-b")) && projectRoots.some((p) => p.endsWith("proj-c")), JSON.stringify(projectRoots));
const expiredPairs = rj ? rj.projects.flatMap((p) => p.expired.map((run) => `${p.root.split(/[\\/]/).pop()}:${run.name}`)) : [];
expect("names exactly the two expired runs", expiredPairs.sort().join(",") === "proj-a:2026-01-01-old,proj-b:2026-01-02-old", JSON.stringify(expiredPairs));
const autoNames = rj ? rj.temp.autoCandidates.map((item) => item.name).sort() : [];
expect("TEMP auto class covers old entries of any tool or prefix, folders and files", autoNames.length === EXPECTED.oldTempEntries && autoNames.join(",") === "app-check-OLD1,app-fixture-keystore-OLD1,game-runtime-OLD1,installer-leftover.tmp,playwright-artifacts-OLD1,playwright-download-OLD1,rpg-gate-OLD1,unrelated-old", JSON.stringify(autoNames));
expect("recent TEMP entry is kept out of auto candidates", rj && rj.temp.recentCount === 1 && !autoNames.includes("app-check-NEW1"), `recentCount ${rj && rj.temp.recentCount}`);
const dshNames = rj ? rj.dshTmp.autoCandidates.map((item) => item.name) : [];
expect("old harness tmp entry ops is automatic", dshNames.join(",") === "ops" && rj.dshTmp.autoCandidates.length === EXPECTED.dshTmpEntries, JSON.stringify(dshNames));
const scratchNames = rj ? rj.scratch.autoCandidates.map((item) => item.name).sort() : [];
expect("old generated project scratch dirs and the legacy dated work run are automatic", scratchNames.length === EXPECTED.scratchDirs && ["2026-01-03-legacy", "coverage", "playwright-report", "test-results", "tmp"].every((name) => scratchNames.includes(name)), JSON.stringify(scratchNames));
expect("recent project scratch is kept out", rj && !scratchNames.includes("scratch"), JSON.stringify(scratchNames));
const reviewKinds = rj ? rj.review.map((group) => group.kind).sort() : [];
expect("review groups cover tool archives and the harness attachment store", reviewKinds.join(",") === "harness-attachments,tool-archives", JSON.stringify(reviewKinds));
expect("junction temp folder is skipped, not classified", rj && rj.temp.skippedLinks === 1 && !autoNames.includes("app-check-LINK1"), `skippedLinks ${rj && rj.temp.skippedLinks}`);

// 2. Usage errors exit 2 and remove nothing.
const badApply = explore(reportPaths, ["--apply"]);
const badHours = explore(reportPaths, ["--hours", "0"]);
const badDepth = explore(reportPaths, ["--max-depth", "50"]);
expect("--apply without --out exits 2", badApply.exit === 2, `exit ${badApply.exit}`);
expect("--hours 0 and --max-depth 50 exit 2", badHours.exit === 2 && badDepth.exit === 2, `${badHours.exit}/${badDepth.exit}`);
expect("usage errors removed nothing", listAll(reportPaths.drive).join("\n") === beforeDrive && listAll(reportPaths.temp).join("\n") === beforeTemp, "fixtures changed");

// 3. Apply mode cleans generic old junk, keeps recent and review-only data, and records everything.
const applyCase = join(outDir, "apply");
const applyPaths = buildFixtures(applyCase);
const applyOut = join(applyCase, "explorer-out");
const applyRun = explore(applyPaths, ["--apply", "--out", applyOut]);
const aj = applyRun.json;
expect("apply exits 0", applyRun.exit === 0 && aj !== null, `exit ${applyRun.exit}: ${applyRun.stderr.slice(0, PREVIEW_CHARS)}`);
expect("expired runs are gone, fresh current runs and non-run entries survive", !existsSync(join(applyPaths.drive, "proj-a/.work/2026-01-01-old"))
  && !existsSync(join(applyPaths.drive, "group/proj-b/.work/2026-01-02-old")) && existsSync(join(applyPaths.drive, "proj-a/.work/2026-01-10-current/out/a.txt"))
  && existsSync(join(applyPaths.drive, "group/proj-b/.work/2026-01-11-current/out/a.txt")) && existsSync(join(applyPaths.drive, "proj-c/.work/not-a-run/a.txt")), "unexpected run state");
const today = localDate();
expect("each swept project gained its own sweep sink, manifest and retention log", existsSync(join(applyPaths.drive, "proj-a/.work", `${today}-drive-junk-sweep`, "MANIFEST.md"))
  && existsSync(join(applyPaths.drive, "group/proj-b/.work", `${today}-drive-junk-sweep`, "MANIFEST.md"))
  && readFileSync(join(applyPaths.drive, "proj-a/.work/retention-log.jsonl"), "utf8").includes("2026-01-01-old"), "project records missing");
expect("all old TEMP entries of any tool are gone, files included", ["app-check-OLD1", "game-runtime-OLD1", "app-fixture-keystore-OLD1", "rpg-gate-OLD1", "playwright-artifacts-OLD1", "playwright-download-OLD1", "unrelated-old", "installer-leftover.tmp"].every((name) => !existsSync(join(applyPaths.temp, name))), "an old TEMP entry survived");
expect("recent TEMP entry survives", existsSync(join(applyPaths.temp, "app-check-NEW1/profile/data.bin")), "recent folder removed");
expect("old harness tmp entry is gone", !existsSync(join(applyPaths.home, ".dsh/tmp/ops")) && existsSync(join(applyPaths.home, ".dsh/tmp")), "dsh tmp ops state unexpected");
expect("old generated project scratch and legacy work run are gone; recent scratch survives and work parent remains", !existsSync(join(applyPaths.drive, "proj-a/test-results")) && !existsSync(join(applyPaths.drive, "proj-a/coverage"))
  && !existsSync(join(applyPaths.drive, "proj-a/tmp")) && !existsSync(join(applyPaths.drive, "group/proj-b/playwright-report")) && !existsSync(join(applyPaths.drive, "group/proj-b/work/2026-01-03-legacy"))
  && existsSync(join(applyPaths.drive, "proj-a/scratch/new.txt")) && existsSync(join(applyPaths.drive, "group/proj-b/work")), "project scratch state unexpected");
expect("junction target outside TEMP survives", existsSync(join(applyPaths.outside, "keep.txt")), "junction target removed");
expect("review-only tool archives and harness attachments survive", existsSync(join(applyPaths.home, "GameTools/_downloads/tool.zip")) && existsSync(join(applyPaths.home, ".dsh/attachments/v1/blob.bin")), "review-only fixtures removed");
const journalFile = join(applyOut, `junk-journal-${today}.jsonl`);
const journalLines = existsSync(journalFile) ? readFileSync(journalFile, "utf8").trim().split(/\r?\n/).map((line) => JSON.parse(line)) : [];
const planned = journalLines.filter((line) => line.action === "purge-auto" && line.phase === "planned");
const purged = journalLines.filter((line) => line.action === "purge-auto" && line.phase === "result" && line.status === "purged");
expect("journal holds one planned and one result line per purged automatic entry", planned.length === EXPECTED.autoEntries && purged.length === EXPECTED.autoEntries, `planned ${planned.length}, purged ${purged.length}`);
expect("journal records the grant and both project sweeps", journalLines.some((line) => line["confirmed-by"] === "owner standing grant: junk explorer") && journalLines.filter((line) => line.action === "purge-work-runs" && line.status === "purged").length === EXPECTED.oldRuns, "grant or project rows missing");
expect("report and result files are written to --out", existsSync(join(applyOut, `junk-report-${today}.md`)) && existsSync(join(applyOut, `junk-result-${today}.json`)) && readFileSync(join(applyOut, `junk-report-${today}.md`), "utf8").includes("Mode: apply"), "report files missing");

// 4. A second apply finds nothing left to purge.
const secondRun = explore(applyPaths, ["--apply", "--out", applyOut]);
expect("second apply exits 0 with nothing expired and no automatic candidates left", secondRun.exit === 0 && secondRun.json && secondRun.json.projects.every((p) => p.expired.length === 0) && secondRun.json.temp.autoCandidates.length + secondRun.json.dshTmp.autoCandidates.length + secondRun.json.scratch.autoCandidates.length === 0, `exit ${secondRun.exit}`);

process.stdout.write(`junk-explorer selftest - fixtures under ${outDir}\n\n`);
for (const row of checks) process.stdout.write(`${row.ok ? "PASS" : "FAIL"}  ${row.name}${row.ok ? "" : `\n      ${row.detail}`}\n`);
const failed = checks.filter((row) => !row.ok).length;
process.stdout.write(`\nRESULT: ${failed === 0 ? "PASS" : "FAIL"} - ${checks.length - failed}/${checks.length} checks matched\n`);
process.exit(failed === 0 ? 0 : 1);
