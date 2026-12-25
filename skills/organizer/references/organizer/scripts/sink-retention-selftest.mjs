#!/usr/bin/env node
/**
 * sink-retention-selftest.mjs - proves the successor sweep removes only an expired run and records it.
 *
 * A test harness, not part of the workflow. It builds small project trees under an explicit --out
 * directory (default: .work/<date>-sink-retention-selftest under the current directory) and runs
 * sink-retention.mjs and organizer-gate.mjs against each case.
 *
 * Exit 0 only when every case matches its expected exit code, purged runs and keep reasons.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SWEEP = resolve(HERE, "sink-retention.mjs");
const GATE = resolve(HERE, "organizer-gate.mjs");

const HOURS_TO_SECONDS = 3600;
const MILLISECONDS_PER_SECOND = 1000;
// Back-dating of the fixture files, in hours: far past the 24 h window, past it, inside it.
const AGE_HOURS = { expired: 72, old: 48, recent: 10, current: 30 };
// How much of a record a failing check prints, so the failure line stays readable.
const DETAIL_PREVIEW_CHARS = 200;
const SPAWN_TIMEOUT_MS = 60000;

function parseOut(argv) {
  let out = resolve(process.cwd(), ".work", `${new Date().toISOString().slice(0, AGE_HOURS.recent)}-sink-retention-selftest`);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out") out = resolve(argv[++i] || "");
    else if (argv[i] === "--help" || argv[i] === "-h") {
      process.stdout.write("usage: node scripts/sink-retention-selftest.mjs [--out <dir>]\n");
      process.exit(0);
    } else {
      process.stderr.write(`unknown argument: ${argv[i]}\n`);
      process.exit(2);
    }
  }
  if (!out) {
    process.stderr.write("--out needs a path\n");
    process.exit(2);
  }
  return out;
}

const outDir = parseOut(process.argv.slice(2));
const nowSeconds = Date.now() / MILLISECONDS_PER_SECOND;

function reset(dir) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** Writes a file and backdates it by `ageHours`; an omitted age leaves it fresh. */
function write(file, content, ageHours) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, "utf8");
  if (ageHours !== undefined) {
    const at = nowSeconds - ageHours * HOURS_TO_SECONDS;
    utimesSync(file, at, at);
  }
}

function run(rootName, file, ageHours) {
  write(join(rootName, ".work", file), "x\n", ageHours);
}

function listFiles(dir) {
  const found = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) { found.push(join(dir, entry.name)); continue; }
    if (entry.isDirectory()) found.push(...listFiles(join(dir, entry.name)));
    else found.push(join(dir, entry.name));
  }
  return found.sort();
}

function sweep(root, extra) {
  const result = spawnSync(process.execPath, [SWEEP, "--root", root, "--json", ...extra], { encoding: "utf8", timeout: SPAWN_TIMEOUT_MS });
  let json = null;
  try { json = JSON.parse(result.stdout || "null"); } catch { /* a usage error prints no JSON */ }
  return { exit: result.status, json };
}

function gate(root, sink) {
  const result = spawnSync(process.execPath, [GATE, "--root", root, "--sink", sink, "--json"], { encoding: "utf8", timeout: SPAWN_TIMEOUT_MS });
  let json = null;
  try { json = JSON.parse(result.stdout || "null"); } catch { /* reported as null */ }
  return { exit: result.status, json };
}

function reasonOf(json, runName) {
  const run = json && json.kept.find((kept) => kept.run === runName);
  return run ? run.reasons[0].code : null;
}

/** A missing file reads as an empty string, so one absent record fails its own check and not the run. */
function read(file) {
  return existsSync(file) ? readFileSync(file, "utf8") : "";
}

/** Every file under a directory joined into one text, or "" when the directory is absent. */
function readAll(dir) {
  return existsSync(dir) ? readdirSync(dir).map((name) => read(join(dir, name))).join("") : "";
}

/** The full tree: one expired run and one run per keep reason, plus entries that are not runs. */
function buildFull(dir) {
  reset(dir);
  run(dir, "2026-01-01-expired/tmp/a.txt", AGE_HOURS.expired);
  run(dir, "2026-01-01-expired/.work/nested/b.txt", AGE_HOURS.expired);
  write(join(dir, ".work", "2026-02-01-referenced", "raw", "a.bin"), "capture\n", AGE_HOURS.old);
  run(dir, "2026-01-02-handoff/raw/a.txt", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-02-handoff", "HANDOFF.md"), "# handoff\n\n## Next actions\n", AGE_HOURS.old);
  run(dir, "2026-01-03-pin/raw/a.txt", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-03-pin", ".keep"), "", AGE_HOURS.old);
  run(dir, "2026-01-04-promote/out/report.md", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-04-promote", "MANIFEST.md"),
    "# MANIFEST\n\n| path | class | safety class | disposition | evidence |\n|---|---|---|---|---|\n"
    + "| out/report.md | keep | - | promote | `node report.mjs` wrote it; copied after review |\n", AGE_HOURS.old);
  run(dir, "2026-01-05-plan/out/a.txt", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-05-plan", "MASTER_PLAN.md"), "## Phase 1\n\n- [ ] Part 1: Read `plans/PART1_PLAN.ai.md`\n", AGE_HOURS.old);
  run(dir, "2026-01-06-pending/out/a.txt", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-06-pending", "NOTES.md"), "# Notes\n\n- [ ] confirm the export with the owner\n", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-07-secrets", "quarantine", ".env"), "TOKEN=fixture\n", AGE_HOURS.old);
  run(dir, "2026-01-07-secrets/quarantine/old.css", AGE_HOURS.old);
  run(dir, "2026-01-08-fresh/out/a.txt");
  run(dir, "2026-01-09-recent/out/a.txt", AGE_HOURS.recent);
  run(dir, "2026-01-10-current/out/a.txt", AGE_HOURS.current);
  run(dir, "2026-01-12-repo/tmp/clone/src/a.txt", AGE_HOURS.old);
  mkdirSync(join(dir, ".work", "2026-01-12-repo", "tmp", "clone", ".git"), { recursive: true });
  write(join(dir, ".work", "2026-01-13-linked", "tmp", "checkout", ".git"), "gitdir: C:/elsewhere/.git/worktrees/checkout\n", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-14-bare", "tmp", "mirror.git", "HEAD"), "ref: refs/heads/main\n", AGE_HOURS.old);
  write(join(dir, ".work", "2026-01-15-upper", "tmp", "checkout", ".GIT", "HEAD"), "ref: refs/heads/main\n", AGE_HOURS.old);
  write(join(dir, "docs", "notes.md"), "The capture lives in `.work/2026-02-01-referenced/raw/a.bin`.\n");
  write(join(dir, ".work", "not-a-run", "a.txt"), "loose\n", AGE_HOURS.old);
  write(join(dir, ".work", "loose.txt"), "loose\n", AGE_HOURS.old);
  const outside = join(dir, "outside-target");
  write(join(outside, "keep.txt"), "must survive\n");
  mkdirSync(join(dir, ".work", "2026-01-11-link-run"), { recursive: true });
  symlinkSync(outside, join(dir, ".work", "2026-01-11-link-run", "link"), process.platform === "win32" ? "junction" : "dir");
  return dir;
}

/** An agent-written artifact set with a seven-column plan, as organizer-gate's own selftest builds. */
function buildSevenColumnPlan(dir) {
  reset(dir);
  run(dir, "2026-01-01-old/raw/a.txt", AGE_HOURS.expired);
  run(dir, "2026-01-10-current/raw/a.txt", AGE_HOURS.current);
  const sink = join(dir, ".work", "2026-01-10-current");
  write(join(sink, "MANIFEST.md"), "# MANIFEST\n\n| path | class | safety class | disposition | evidence |\n|---|---|---|---|---|\n"
    + "| raw/a.txt | keep | - | keep | capture of `GET /login`; unreferenced by application code |\n"
    + "| " + [join(dir, "public", "build", "app.js"), "disposable", "S2", "purge", "generated by `npm run build`; `git ls-files` returns nothing"].join(" | ") + " |\n");
  write(join(sink, "out", "plan-2026-01-10-current.md"), "# PLAN\n\n## Removal candidates\n\n"
    + "| path | bytes | class | safety class | action | undo | evidence |\n|---|---|---|---|---|---|---|\n"
    + "| " + [join(dir, "public", "build", "app.js"), "1048576", "disposable", "S2", "purge", "npm run build", "generated by `npm run build`; `git ls-files` returns nothing"].join(" | ") + " |\n\n"
    + "## Protected, not planned\n\n- none\n\n## Unsure, deferred\n\n- none\n");
  write(join(sink, "logs", "journal-2026-01-10.jsonl"), JSON.stringify({ ts: "2026-01-10T02:42:19+08:00", action: "purge",
    from: join(dir, "public", "build", "app.js"), class: "S2", reason: "build output; regenerated by npm run build", undo: "npm run build" }) + "\n");
  return sink;
}

function gitTracked(dir) {
  reset(dir);
  run(dir, "2026-01-01-tracked/raw/a.txt", AGE_HOURS.expired);
  run(dir, "2026-01-10-current/out/a.txt", AGE_HOURS.current);
  write(join(dir, ".gitignore"), ".work/\n");
  const git = (...args) => spawnSync("git", ["-C", dir, "-c", "user.name=selftest", "-c", "user.email=selftest@example.invalid", ...args], { encoding: "utf8", timeout: SPAWN_TIMEOUT_MS });
  const initialized = git("init", "-q");
  if (initialized.status !== 0) return false;
  git("add", "-f", ".work/2026-01-01-tracked/raw/a.txt");
  git("commit", "-q", "-m", "fixture");
  return true;
}

const results = [];
function expect(name, ok, detail) {
  results.push({ name, ok, detail: ok ? "" : detail });
}

// 1. Report mode writes nothing.
{
  const dir = buildFull(join(outDir, "report"));
  const before = listFiles(dir);
  const { exit, json } = sweep(dir, []);
  const expired = json && json.expired.map((run) => run.run).join(",");
  expect("report exits 0 and names the runs past the window", exit === 0 && expired === "2026-01-01-expired,2026-01-10-current", `exit ${exit}, expired ${expired}`);
  expect("report writes nothing", listFiles(dir).join("\n") === before.join("\n"), "the tree changed");
  expect("report keeps every run for its reason", ["2026-02-01-referenced:referenced", "2026-01-02-handoff:handoff", "2026-01-03-pin:pinned",
    "2026-01-04-promote:pinned", "2026-01-05-plan:plan", "2026-01-06-pending:pending", "2026-01-07-secrets:quarantine-protected",
    "2026-01-08-fresh:latest", "2026-01-09-recent:recent", "2026-01-11-link-run:reparse", "2026-01-12-repo:nested-repo",
    "2026-01-13-linked:nested-repo", "2026-01-14-bare:nested-repo", "2026-01-15-upper:nested-repo"]
    .every((pair) => reasonOf(json, pair.split(":")[0]) === pair.split(":")[1]), JSON.stringify(json && json.kept));
  const short = sweep(dir, ["--hours", "1"]);
  const shortExpired = short.json && short.json.expired.map((run) => run.run);
  expect("--hours 1 expires a 10 h old run that the 24 h window keeps", short.exit === 0 && shortExpired.includes("2026-01-09-recent")
    && !shortExpired.includes("2026-01-08-fresh"), JSON.stringify(shortExpired));
}

// 2. Apply removes the expired run, keeps the rest and records the purge.
{
  const dir = buildFull(join(outDir, "apply"));
  const sink = join(dir, ".work", "2026-01-10-current");
  const { exit, json } = sweep(dir, ["--sink", sink, "--apply"]);
  expect("apply exits 0 and purges only the expired run", exit === 0 && json && json.purged.join(",") === "2026-01-01-expired"
    && json.failed.length === 0, `exit ${exit}, purged ${json && json.purged}, failed ${json && json.failed}`);
  expect("the expired run is gone and its nested .work went with it", !existsSync(join(dir, ".work", "2026-01-01-expired")), "still present");
  expect("the junction target outside .work survives", existsSync(join(dir, "outside-target", "keep.txt")), "target missing");
  expect("entries that are not runs are untouched", existsSync(join(dir, ".work", "not-a-run", "a.txt")) && existsSync(join(dir, ".work", "loose.txt")), "removed");
  const journal = readAll(join(sink, "logs"));
  expect("the journal holds an S3 purge line naming the run and the grant", journal.includes("\"action\":\"purge\"")
    && journal.includes("2026-01-01-expired") && journal.includes("owner standing grant"), journal.slice(0, DETAIL_PREVIEW_CHARS));
  const plan = readdirSync(join(sink, "out")).filter((name) => name.startsWith("plan-")).map((name) => read(join(sink, "out", name))).join("");
  expect("the plan row carries the confirmation columns", plan.includes("confirmed-by") && plan.includes("2026-01-01-expired"), plan.slice(0, DETAIL_PREVIEW_CHARS));
  const log = read(join(dir, ".work", "retention-log.jsonl"));
  expect("the project log records the purge", log.includes("\"action\":\"expire\"") && log.includes("2026-01-01-expired"), log.slice(0, DETAIL_PREVIEW_CHARS));
  const gateResult = gate(dir, sink);
  expect("organizer-gate passes on the swept sink", gateResult.exit === 0, JSON.stringify(gateResult.json && gateResult.json.findings));
  const again = sweep(dir, ["--sink", sink, "--apply"]);
  expect("a second sweep expires nothing and exits 0", again.exit === 0 && again.json && again.json.expired.length === 0, JSON.stringify(again.json && again.json.expired));
}

// 3. A seven-column plan written by an agent gains the confirmation columns.
{
  const dir = join(outDir, "seven-column-plan");
  const sink = buildSevenColumnPlan(dir);
  const { exit, json } = sweep(dir, ["--sink", sink, "--apply"]);
  const planText = readAll(join(sink, "out"));
  expect("apply purges the old run beside an agent-written plan", exit === 0 && json && json.purged.join(",") === "2026-01-01-old", JSON.stringify(json && json.purged));
  expect("the agent's plan row is kept and the columns are widened", planText.includes("app.js") && planText.includes("confirmed-by"), planText.slice(0, DETAIL_PREVIEW_CHARS));
  const gateResult = gate(dir, sink);
  expect("organizer-gate accepts the widened plan", gateResult.exit === 0, JSON.stringify(gateResult.json && gateResult.json.findings));
}

// 4. Usage errors remove nothing.
{
  const dir = buildFull(join(outDir, "usage"));
  const noSink = sweep(dir, ["--apply"]);
  const outside = sweep(dir, ["--apply", "--sink", dir]);
  const badHours = sweep(dir, ["--hours", "0"]);
  expect("--apply without --sink exits 2", noSink.exit === 2, `exit ${noSink.exit}`);
  expect("--sink outside .work exits 2", outside.exit === 2, `exit ${outside.exit}`);
  expect("--hours 0 exits 2", badHours.exit === 2, `exit ${badHours.exit}`);
  expect("no usage error removed a run", existsSync(join(dir, ".work", "2026-01-01-expired")), "removed");
}

// 5. A file git tracks inside a run keeps that run.
if (gitTracked(join(outDir, "tracked"))) {
  const dir = join(outDir, "tracked");
  const { json } = sweep(dir, []);
  expect("a tracked file keeps its run", reasonOf(json, "2026-01-01-tracked") === "tracked", JSON.stringify(json && json.kept));
} else {
  expect("a tracked file keeps its run", false, "git could not initialise the fixture");
}

// 6. A --sink given as a junction into an expired run is refused before anything is recorded or removed.
{
  const dir = join(outDir, "junction-sink");
  reset(dir);
  run(dir, "2026-01-01-target/out/a.txt", AGE_HOURS.expired);
  const alias = join(dir, ".work", "2026-01-10-alias");
  symlinkSync(join(dir, ".work", "2026-01-01-target"), alias, process.platform === "win32" ? "junction" : "dir");
  const refused = sweep(dir, ["--apply", "--sink", alias]);
  expect("--sink given as a junction into a run exits 2", refused.exit === 2, `exit ${refused.exit}`);
  expect("the refused junction sink removes nothing and writes no record into the run", existsSync(join(dir, ".work", "2026-01-01-target", "out", "a.txt"))
    && !existsSync(join(dir, ".work", "2026-01-01-target", "logs")) && !existsSync(join(dir, ".work", "2026-01-01-target", "MANIFEST.md")), "target or a record changed");
}

// 7. A missing dated sink is created by --apply; an undated existing directory is refused as --sink.
{
  const dir = join(outDir, "sink-name");
  reset(dir);
  run(dir, "2026-01-01-old/out/a.txt", AGE_HOURS.expired);
  run(dir, "2026-01-10-running/out/a.txt");
  const fresh = join(dir, ".work", "2026-01-20-fresh-sweep");
  const created = sweep(dir, ["--apply", "--sink", fresh]);
  expect("--apply with a missing dated --sink creates it and exits 0", created.exit === 0 && existsSync(fresh), `exit ${created.exit}`);
  expect("the new sink is kept as the current run while the old run is purged", created.json !== null && created.json.purged.join(",") === "2026-01-01-old", JSON.stringify(created.json && created.json.failed));

  const dir2 = join(outDir, "sink-undated");
  reset(dir2);
  run(dir2, "2026-01-01-old2/out/a.txt", AGE_HOURS.expired);
  mkdirSync(join(dir2, ".work", "scratch"), { recursive: true });
  const refused = sweep(dir2, ["--apply", "--sink", join(dir2, ".work", "scratch")]);
  expect("--sink named as an undated directory exits 2", refused.exit === 2, `exit ${refused.exit}`);
  expect("the refused undated sink removes nothing", existsSync(join(dir2, ".work", "2026-01-01-old2", "out", "a.txt")), "the expired run was removed");
}

// 8. A dangling junction named as --sink is refused with the usage error, never a stack trace.
{
  const dir = join(outDir, "dangling-sink");
  reset(dir);
  run(dir, "2026-01-01-old/out/a.txt", AGE_HOURS.expired);
  const alias = join(dir, ".work", "2026-01-21-dangling");
  symlinkSync(join(dir, "target-that-does-not-exist"), alias, process.platform === "win32" ? "junction" : "dir");
  const refused = sweep(dir, ["--apply", "--sink", alias]);
  expect("--sink named as a dangling junction exits 2 with no JSON on stdout", refused.exit === 2 && refused.json === null, `exit ${refused.exit}`);
  expect("the dangling-junction refusal removes nothing", existsSync(join(dir, ".work", "2026-01-01-old", "out", "a.txt")), "the expired run was removed");
}

process.stdout.write(`sink-retention selftest - fixtures under ${outDir}\n\n`);
for (const row of results) process.stdout.write(`${row.ok ? "PASS" : "FAIL"}  ${row.name}${row.ok ? "" : `\n      ${row.detail}`}\n`);
const failed = results.filter((row) => !row.ok).length;
process.stdout.write(`\nRESULT: ${failed === 0 ? "PASS" : "FAIL"} - ${results.length - failed}/${results.length} checks matched\n`);
process.exit(failed === 0 ? 0 : 1);
