#!/usr/bin/env node
/**
 * junk-scan.mjs - the read-only half of the drive-wide junk explorer.
 *
 * Finds stale leftovers an agent session (or any crashed tool) can leave outside its workspace:
 *   - expired `.work/<run>/` directories in any project found under the scanned roots;
 *   - old top-level entries in the user's TEMP folder, whatever tool created them;
 *   - old top-level entries in the harness `~/.dsh/tmp` scratch folder;
 *   - old generated scratch folders beside a `.work` sink in a project: test-results, playwright-report,
 *     test-output, coverage, tmp, scratch, and dated children of a legacy `work/` folder.
 * Review-only candidates (downloaded tool archives, the harness attachment store, untracked scratch
 * files in git projects) are listed but never removed. This module never writes or removes.
 */

import { existsSync, lstatSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { spawnSync } from "node:child_process";
import {
  ageHoursOf, collectReferences, keepReasonsForRun, leftoverCandidates,
  listWorkEntries, measureTree, trackedRuns,
} from "./retention-scan.mjs";

export const KNOWN_LEAK_PREFIXES = ["app-check-", "game-runtime-", "app-fixture-", "rpg-gate-", "playwright-"];
export const AUTO_PROJECT_DIRS = ["test-results", "playwright-report", "test-output", "coverage", "tmp", "scratch", "temp"];
export const KNOWN_REVIEW_DIRS = [
  { kind: "tool-archives", parts: ["GameTools", "_downloads"], note: "downloaded tool installers kept by gametools; reusable cache, review before removing" },
  { kind: "harness-attachments", parts: [".dsh", "attachments"], note: "agent UI attachment store; session evidence, never removed automatically", alwaysList: true },
];
export const DEFAULT_MAX_DEPTH = 6;
export const MILLISECONDS_PER_HOUR = 3_600_000;
const GIT_TIMEOUT_MS = 60_000;
const SKIP_DIR_NAMES = new Set([
  "Windows", "Program Files", "Program Files (x86)", "ProgramData", "$Recycle.Bin", "System Volume Information",
  "Recovery", "PerfLogs", "MSOCache", "AppData", "node_modules", ".git", ".hg", ".svn", "__pycache__", ".venv", "venv",
  "vendor", ".vscode", ".cache", ".gradle", ".godot", "Library", "SteamLibrary", "Steam",
]);
const DATED_CHILD_RE = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]+$/;
const WORK_DIR_NAME = ".work";
const LEGACY_WORK_NAME = "work";
const lower = (value) => (process.platform === "win32" ? String(value).toLowerCase() : String(value));

function isDirectory(path) {
  try { return lstatSync(path).isDirectory(); } catch { return false; }
}

function newestOf(measured, path) {
  return measured.newestMs > 0 ? measured.newestMs : lstatSync(path).mtimeMs;
}

function listedAge(newestMs, nowMs) {
  return Number.isFinite(newestMs) ? (nowMs - newestMs) / MILLISECONDS_PER_HOUR : Number.POSITIVE_INFINITY;
}

/** Breadth-first directory walk for `.work` folders; links and heavy build trees are never entered. */
export function discoverWorkProjects({ roots, maxDepth = DEFAULT_MAX_DEPTH }) {
  const projects = [];
  const legacyWorkDirs = [];
  const seenProjects = new Set();
  const seenLegacy = new Set();
  for (const rawRoot of roots) {
    const root = resolve(rawRoot);
    if (!existsSync(root) || !isDirectory(root)) continue;
    const stack = [{ dir: root, depth: 0 }];
    while (stack.length) {
      const { dir, depth } = stack.pop();
      let entries;
      try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
      for (const entry of entries) {
        if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
        const path = resolve(dir, entry.name);
        if (entry.name === WORK_DIR_NAME) {
          if (!seenProjects.has(lower(dir))) { seenProjects.add(lower(dir)); projects.push(dir); }
          continue;
        }
        if (SKIP_DIR_NAMES.has(entry.name)) continue;
        if (entry.name === LEGACY_WORK_NAME && depth >= 1 && depth <= DEFAULT_MAX_DEPTH - 2 && !seenLegacy.has(lower(path))) {
          let children = [];
          try { children = readdirSync(path, { withFileTypes: true }).filter((child) => child.isDirectory()).map((child) => child.name); } catch { /* an unreadable folder is not a candidate */ }
          if (children.some((name) => DATED_CHILD_RE.test(name))) { seenLegacy.add(lower(path)); legacyWorkDirs.push(path); }
        }
        if (depth < maxDepth) stack.push({ dir: path, depth: depth + 1 });
      }
    }
  }
  return { projects: projects.sort((a, b) => a.localeCompare(b)), legacyWorkDirs: legacyWorkDirs.sort((a, b) => a.localeCompare(b)) };
}

/** One project's `.work` runs: which expired under the same keep reasons the successor sweep uses. */
export function analyzeWorkProject({ root, hours, nowMs }) {
  const workDir = resolve(root, WORK_DIR_NAME);
  const entries = listWorkEntries(workDir);
  const runs = entries.filter((entry) => entry.kind === "run");
  const measured = new Map(runs.map((run) => [run.name, measureTree(run.path)]));
  const latestName = runs.reduce((best, run) => (!best ? run.name : (measured.get(run.name).newestMs > measured.get(best).newestMs ? run.name : best)), null);
  const references = collectReferences({ root, runs });
  const git = trackedRuns(root);
  const expired = [];
  const keptByReason = {};
  for (const run of runs) {
    const stats = measured.get(run.name);
    const ageHours = stats.newestMs > 0 ? ageHoursOf(stats, nowMs) : Number.POSITIVE_INFINITY;
    const reasons = keepReasonsForRun({
      runDir: run.path, runName: run.name, root, measured: stats, references, git, isCurrent: false, isLatest: run.name === latestName, ageHours, hours,
    });
    if (reasons.length === 0) expired.push({ name: run.name, path: run.path, bytes: stats.bytes, files: stats.files, newestMs: stats.newestMs, ageHours });
    else keptByReason[reasons[0].code] = (keptByReason[reasons[0].code] || 0) + 1;
  }
  expired.sort((a, b) => a.newestMs - b.newestMs || a.name.localeCompare(b.name));
  return {
    root, workDir, totalRuns: runs.length, expired, keptByReason,
    expiredBytes: expired.reduce((sum, run) => sum + run.bytes, 0),
    notRuns: entries.filter((entry) => entry.kind !== "run").length,
    leftovers: leftoverCandidates(root),
  };
}

/**
 * Old top-level entries of one machine temp folder. Every name counts: the entry is stale by age
 * and by living in TEMP, not because a particular tool made it. Links and reparse points are skipped.
 */
function scanTempRoot({ dir, hours, nowMs, category, knownLeakPrefixes = [] }) {
  const result = { dir, category, autoCandidates: [], recentCount: 0, recentBytes: 0, skippedLinks: 0 };
  if (!existsSync(dir) || !isDirectory(dir)) return result;
  let entries = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return result; }
  for (const entry of entries) {
    const path = resolve(dir, entry.name);
    if (entry.isSymbolicLink()) { result.skippedLinks += 1; continue; }
    let kind;
    let bytes;
    let files;
    let newestMs;
    if (entry.isDirectory()) {
      const stats = measureTree(path);
      if (stats.hasReparse) { result.skippedLinks += 1; continue; }
      kind = "dir"; bytes = stats.bytes; files = stats.files; newestMs = newestOf(stats, path);
    } else if (entry.isFile()) {
      const stats = lstatSync(path);
      kind = "file"; bytes = stats.size; files = 1; newestMs = stats.mtimeMs;
    } else continue;
    const ageHours = (nowMs - newestMs) / MILLISECONDS_PER_HOUR;
    if (ageHours < hours) { result.recentCount += 1; result.recentBytes += bytes; continue; }
    result.autoCandidates.push({ name: entry.name, path, kind, bytes, files, newestMs, ageHours, category, knownLeak: knownLeakPrefixes.some((prefix) => entry.name.startsWith(prefix)) });
  }
  result.autoCandidates.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));
  return result;
}

export function scanTemp({ tempDir, hours, nowMs }) {
  return scanTempRoot({ dir: tempDir, hours, nowMs, category: "temp", knownLeakPrefixes: KNOWN_LEAK_PREFIXES });
}

export function scanDshTmp({ homeDir, hours, nowMs }) {
  return scanTempRoot({ dir: join(homeDir, ".dsh", "tmp"), hours, nowMs, category: "dsh-tmp" });
}

function gitTracks(root, name) {
  if (!existsSync(join(root, ".git"))) return false;
  const run = spawnSync("git", ["-C", root, "ls-files", "--", name], { encoding: "utf8", timeout: GIT_TIMEOUT_MS });
  if (run.error || run.status !== 0) return true;
  return run.stdout.trim().length > 0;
}

/** Old generated scratch folders sitting beside a project's .work sink, plus dated legacy work/ runs. */
export function scanProjectScratch({ projectRoots, legacyWorkDirs, hours, nowMs, homeDir }) {
  const result = { autoCandidates: [] };
  const dshHome = lower(resolve(homeDir, ".dsh")) + sep;
  const pushDir = ({ path, name, category, root }) => {
    if (!existsSync(path) || !isDirectory(path)) return;
    let stats;
    try { stats = lstatSync(path); } catch { return; }
    if (stats.isSymbolicLink()) return;
    const measured = measureTree(path);
    if (measured.hasReparse) return;
    const newestMs = newestOf(measured, path);
    const ageHours = (nowMs - newestMs) / MILLISECONDS_PER_HOUR;
    if (ageHours < hours) return;
    result.autoCandidates.push({ name, path, kind: "dir", bytes: measured.bytes, files: measured.files, newestMs, ageHours, category, root });
  };
  for (const projectRoot of projectRoots) {
    // Harness profile folders can contain a .work sink too, but their tmp/ is application state, not project scratch.
    if ((lower(resolve(projectRoot)) + sep).startsWith(dshHome)) continue;
    for (const name of AUTO_PROJECT_DIRS) {
      if (gitTracks(projectRoot, name)) continue;
      pushDir({ path: join(projectRoot, name), name, category: "project-scratch", root: projectRoot });
    }
  }
  for (const workDir of legacyWorkDirs) {
    let children = [];
    try { children = readdirSync(workDir, { withFileTypes: true }); } catch { continue; }
    for (const child of children) {
      if (child.isSymbolicLink() || !child.isDirectory() || !DATED_CHILD_RE.test(child.name)) continue;
      pushDir({ path: join(workDir, child.name), name: child.name, category: "legacy-work-run", root: dirname(workDir) });
    }
  }
  result.autoCandidates.sort((a, b) => b.bytes - a.bytes || a.path.localeCompare(b.path));
  return result;
}

/** Discretionary stores that are never cleaned automatically, only listed with their size and age. */
export function reviewGroups({ homeDir, hours, nowMs }) {
  const groups = [];
  for (const spec of KNOWN_REVIEW_DIRS) {
    const path = join(homeDir, ...spec.parts);
    if (!existsSync(path) || !isDirectory(path)) continue;
    const stats = measureTree(path);
    if (stats.hasReparse) continue;
    const newestMs = newestOf(stats, path);
    const ageHours = listedAge(newestMs, nowMs);
    if (!spec.alwaysList && (ageHours < hours || stats.files === 0)) continue;
    groups.push({ kind: spec.kind, path, bytes: stats.bytes, files: stats.files, newestMs, ageHours, note: spec.note });
  }
  return groups;
}

/** Runs the read-only scan for every root, the TEMP folder, the harness tmp folder and project scratch. */
export function collectJunk(options) {
  const { roots, tempDir, hours, maxDepth = DEFAULT_MAX_DEPTH, homeDir = homedir(), nowMs = Date.now() } = options;
  const discovered = discoverWorkProjects({ roots, maxDepth });
  const projects = discovered.projects.map((root) => analyzeWorkProject({ root, hours, nowMs }));
  const temp = scanTemp({ tempDir, hours, nowMs });
  const dshTmp = scanDshTmp({ homeDir, hours, nowMs });
  const scratch = scanProjectScratch({ projectRoots: discovered.projects, legacyWorkDirs: discovered.legacyWorkDirs, hours, nowMs, homeDir });
  for (const project of projects) {
    if (!project.leftovers) continue;
    project.leftovers.forEach((item) => { item.ageHours = listedAge(item.mtimeMs, nowMs); });
  }
  return {
    scannedAt: new Date(nowMs).toISOString(), hours, roots, tempDir, homeDir, projects, temp, dshTmp, scratch,
    review: reviewGroups({ homeDir, hours, nowMs }),
  };
}
