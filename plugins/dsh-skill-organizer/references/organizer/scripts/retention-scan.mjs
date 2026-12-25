#!/usr/bin/env node
/**
 * retention-scan.mjs - measures the dated runs under one project's .work/ and names why each stays.
 *
 * The read-only half of the successor sweep. It walks each YYYY-MM-DD-<slug> run for its file count,
 * byte size and newest file time; reads the run's root records for a handoff, an unfinished plan, a
 * pending marker and a pin; reads the project's text files and every run's root records for a
 * citation of a run; asks git once what it tracks under .work/; and returns every keep reason it
 * found. It creates, changes and deletes nothing.
 */

import { existsSync, lstatSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseTables } from "./retention-tables.mjs";

export const RUN_NAME_RE = /^(\d{4}-\d{2}-\d{2})-([a-z0-9-]{3,40})$/;
export const KEEP_REASONS = [
  "current", "latest", "recent", "handoff", "plan", "pending", "pinned", "referenced",
  "tracked", "reparse", "nested-repo", "quarantine-protected", "long-path",
];

const MILLISECONDS_PER_HOUR = 3_600_000;
const MAX_RECORD_BYTES = 1024 * 1024;
const MAX_RECORD_PATH_LENGTH = 255;
const MAX_REFERENCE_BYTES = 2 * 1024 * 1024;
const MAX_REFERENCE_SOURCES_PER_RUN = 3;
const MAX_LISTED_PROTECTED_NAMES = 3;
const MAX_LEFTOVERS = 50;
const GIT_TIMEOUT_MS = 60_000;

const UNCHECKED_BOX_RE = /^\s*(?:[-*+]|\d+[.)])\s+\[ \]/;
const STATUS_LINE_RE = /^\s*(?:\*\*)?status(?:\*\*)?\s*[:=_-]?\s*\**\s*(?:pending|open|unfilled|in[- ]progress|blocked|awaiting|draft|todo|paused|baseline)\b/i;
const STATUS_KEY_RE = /"(?:status|state|stage)"\s*:\s*"(?:pending|open|unfilled|in[-_ ]progress|blocked|awaiting[^"]*|draft|todo|paused|baseline)"/i;
const RUN_REFERENCE_RE = /\.work[\\/]+(\d{4}-\d{2}-\d{2}-[a-z0-9-]{3,40})/g;
const HANDOFF_NAME_RE = /^handoff.*\.md$/;
const GIT_DIRECTORY_NAME = ".git";
const PROTECTED_QUARANTINE_NAME_RE = /(?:^\.env)|(?:\.pem|\.key|\.pfx|\.p12|\.kdbx|\.sqlite|\.db|\.sql|\.dump|\.bak)$|(?:^id_rsa|^id_ed25519|credential|secret)/i;
const LEFTOVER_NAME_RE = /^(?:tmp|temp|scratch|check|try|probe|debug|test|proof|shot|screen|scn|scan|req|resp|anon|nul)(?:[-_.]|\d|$)/i;
const LEFTOVER_EXTENSION_RE = /\.(?:png|jpe?g|webp|gif|txt|json|log|har|bin|body|headers|tmp|bak)$/i;

const RECORD_EXTENSIONS = new Set([".md", ".json", ".yaml", ".yml"]);
const REFERENCE_EXTENSIONS = new Set([
  ".md", ".txt", ".json", ".json5", ".ndjson", ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".env",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".vue", ".svelte", ".html", ".htm", ".xml", ".svg",
  ".ps1", ".psm1", ".py", ".sh", ".bat", ".cmd", ".lua", ".gd", ".tscn", ".godot", ".cs", ".java", ".kt",
  ".gradle", ".properties", ".rb", ".php", ".go", ".rs", ".sql", ".csv", ".log",
]);
const SKIPPED_TREE_DIRS = new Set([
  ".work", ".git", "node_modules", "vendor", ".venv", "venv", "__pycache__", ".gradle", ".godot", ".next", ".cache",
]);

export const lower = (p) => (process.platform === "win32" ? String(p).toLowerCase() : String(p));

/** Hours between a run's newest file and `nowMs`; negative when a file carries a future time. */
export function ageHoursOf(measured, nowMs) {
  return (nowMs - measured.newestMs) / MILLISECONDS_PER_HOUR;
}

function readText(file, maxBytes) {
  try {
    if (statSync(file).size > maxBytes) return null;
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function rootFileNames(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name);
  } catch {
    return [];
  }
}

/** The entries directly under .work/: only kind `run` is ever a candidate for the sweep. */
export function listWorkEntries(workDir) {
  let dirents;
  try { dirents = readdirSync(workDir, { withFileTypes: true }); } catch { return []; }
  return dirents.map((dirent) => {
    let kind = "other";
    if (dirent.isSymbolicLink()) kind = "link";
    else if (dirent.isDirectory()) kind = RUN_NAME_RE.test(dirent.name) ? "run" : "dir";
    else if (dirent.isFile()) kind = "file";
    return { name: dirent.name, path: resolve(workDir, dirent.name), kind };
  });
}

/**
 * File count, byte size, newest file time, whether a junction or symbolic link sits inside, and
 * whether a git repository was cloned into the run (its history is not descended).
 */
export function measureTree(dir) {
  const result = { files: 0, bytes: 0, newestMs: 0, hasReparse: false, hasNestedRepo: false };
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) { result.hasReparse = true; continue; }
      const path = resolve(current, entry.name);
      const loweredName = entry.name.toLowerCase();
      const isGitPointer = loweredName === GIT_DIRECTORY_NAME;
      const isBareRepository = entry.isDirectory() && loweredName.endsWith(GIT_DIRECTORY_NAME);
      if (isGitPointer || isBareRepository) { result.hasNestedRepo = true; continue; }
      if (entry.isDirectory()) { stack.push(path); continue; }
      try {
        const stats = lstatSync(path);
        result.files += 1;
        result.bytes += stats.size;
        if (stats.mtimeMs > result.newestMs) result.newestMs = stats.mtimeMs;
      } catch { /* a file that vanished between listing and stat is not measured */ }
    }
  }
  return result;
}

function planMarker(runDir, loweredNames) {
  const hasPlanState = loweredNames.has("plan_state.md");
  const planText = loweredNames.has("master_plan.md") ? readText(resolve(runDir, "MASTER_PLAN.md"), MAX_RECORD_BYTES) : null;
  if (planText !== null) {
    return planText.split(/\r?\n/).some((line) => UNCHECKED_BOX_RE.test(line)) ? "MASTER_PLAN.md has an unchecked task" : null;
  }
  return hasPlanState ? "PLAN_STATE.md without MASTER_PLAN.md" : null;
}

function pendingMarker(runDir, fileNames) {
  for (const name of fileNames) {
    const lowered = name.toLowerCase();
    const isRecord = RECORD_EXTENSIONS.has(extname(lowered)) && lowered !== "manifest.md" && lowered !== "master_plan.md" && !HANDOFF_NAME_RE.test(lowered);
    if (!isRecord) continue;
    const text = readText(resolve(runDir, name), MAX_RECORD_BYTES);
    if (text === null) continue;
    for (const line of text.split(/\r?\n/)) {
      if (UNCHECKED_BOX_RE.test(line) || STATUS_LINE_RE.test(line)) return `${name}: ${line.trim().slice(0, 80)}`;
    }
    const keyMatch = text.match(STATUS_KEY_RE);
    if (keyMatch) return `${name}: ${keyMatch[0]}`;
  }
  return null;
}

function promoteTargetExists(runDir, fileNames) {
  if (!fileNames.some((n) => n.toLowerCase() === "manifest.md")) return false;
  const text = readText(resolve(runDir, "MANIFEST.md"), MAX_RECORD_BYTES);
  if (text === null) return false;
  for (const table of parseTables(text)) {
    const pathIndex = table.header.indexOf("path");
    const dispositionIndex = table.header.indexOf("disposition");
    if (pathIndex < 0 || dispositionIndex < 0) continue;
    for (const row of table.rows) {
      if (row.cells[dispositionIndex] !== "promote") continue;
      const target = row.cells[pathIndex];
      const absolute = /^[A-Za-z]:[\\/]/.test(target) || target.startsWith("/") ? target : resolve(runDir, target);
      if (existsSync(absolute)) return true;
    }
  }
  return false;
}

function pinMarker(runDir, fileNames) {
  if (fileNames.some((n) => n.toLowerCase() === ".keep")) return ".keep pins the run";
  return promoteTargetExists(runDir, fileNames) ? "a promote row in MANIFEST.md still has its target inside the run" : null;
}

function protectedQuarantineNames(runDir) {
  const names = [];
  const stack = [resolve(runDir, "quarantine")];
  while (stack.length && names.length < MAX_LISTED_PROTECTED_NAMES) {
    const current = stack.pop();
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { stack.push(resolve(current, entry.name)); continue; }
      if (PROTECTED_QUARANTINE_NAME_RE.test(entry.name)) names.push(entry.name);
    }
  }
  return names;
}

/** run name -> number of files git tracks under it; `answered` is false when git could not list. */
export function trackedRuns(root) {
  const tracked = new Map();
  if (!existsSync(resolve(root, ".git"))) return { tracked, answered: true };
  const result = spawnSync("git", ["-C", root, "ls-files", "--", ".work"], { encoding: "utf8", timeout: GIT_TIMEOUT_MS });
  if (result.error || result.status !== 0) return { tracked, answered: false };
  for (const line of result.stdout.split(/\r?\n/)) {
    const match = line.trim().match(/^\.work[\\/](\d{4}-\d{2}-\d{2}-[a-z0-9-]{3,40})(?:[\\/]|$)/);
    if (match) tracked.set(match[1], (tracked.get(match[1]) || 0) + 1);
  }
  return { tracked, answered: true };
}

/**
 * Every run a project file outside .work/, or another run's handoff or plan, cites as `.work/<run>`.
 * Other root records of a run (contracts, verdicts, manifests) are not read for citations: they
 * quote paths as history, and on the owner's projects they kept half the sink alive.
 * Returns run name -> the citing files, at most three per run.
 */
export function collectReferences({ root, runs }) {
  const references = new Map();
  const remember = (name, source) => {
    if (!references.has(name)) references.set(name, []);
    const sources = references.get(name);
    if (sources.length < MAX_REFERENCE_SOURCES_PER_RUN && !sources.includes(source)) sources.push(source);
  };
  const scanText = (text, source, ownName) => {
    for (const match of text.matchAll(RUN_REFERENCE_RE)) {
      if (match[1] !== ownName) remember(match[1], source);
    }
  };

  const stack = [root];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = readdirSync(current, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const path = resolve(current, entry.name);
      if (entry.isDirectory()) {
        if (SKIPPED_TREE_DIRS.has(entry.name)) continue;
        stack.push(path);
        continue;
      }
      if (!entry.isFile() || !REFERENCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
      const text = readText(path, MAX_REFERENCE_BYTES);
      if (text !== null) scanText(text, path.slice(root.length + 1), null);
    }
  }

  for (const run of runs) {
    for (const name of rootFileNames(run.path)) {
      const lowered = name.toLowerCase();
      const isHandoffOrPlan = HANDOFF_NAME_RE.test(lowered) || lowered === "master_plan.md" || lowered === "plan_state.md";
      if (!isHandoffOrPlan) continue;
      const text = readText(resolve(run.path, name), MAX_RECORD_BYTES);
      if (text !== null) scanText(text, `.work/${run.name}/${name}`, run.name);
    }
  }
  return references;
}

/**
 * Every keep reason that holds for one run, in KEEP_REASONS order. `measured` is measureTree's
 * result, `references` is collectReferences' map, and `git` is trackedRuns' result.
 */
export function keepReasonsForRun({ runDir, runName, root, measured, references, git, isCurrent, isLatest, ageHours, hours }) {
  const fileNames = rootFileNames(runDir);
  const lowered = new Set(fileNames.map((n) => n.toLowerCase()));
  const reasons = [];
  const add = (code, detail) => reasons.push({ code, detail });

  if (isCurrent) add("current", "the sink of the session running the sweep");
  if (isLatest) add("latest", "this run holds the newest file of the sink");
  if (ageHours < hours) add("recent", `its newest file is ${ageHours.toFixed(1)} h old`);
  const handoff = fileNames.find((n) => HANDOFF_NAME_RE.test(n.toLowerCase()));
  if (handoff) add("handoff", `${handoff} sits at the run root`);
  const plan = planMarker(runDir, lowered);
  if (plan) add("plan", plan);
  const pending = pendingMarker(runDir, fileNames);
  if (pending) add("pending", pending);
  const pin = pinMarker(runDir, fileNames);
  if (pin) add("pinned", pin);
  const citedBy = references.get(runName);
  if (citedBy) add("referenced", `cited by ${citedBy.join(", ")}`);
  if (!git.answered) add("tracked", "git could not list the files it tracks under .work/");
  else if (git.tracked.has(runName)) add("tracked", `${git.tracked.get(runName)} file(s) under the run are tracked by git`);
  if (measured.hasReparse) add("reparse", "the run is, or contains, a junction or symbolic link");
  if (measured.hasNestedRepo) add("nested-repo", "a git repository sits inside the run; unpushed work may be in it");
  const protectedNames = protectedQuarantineNames(runDir);
  if (protectedNames.length) add("quarantine-protected", `quarantine/ holds ${protectedNames.join(", ")}`);
  if (resolve(runDir).length > MAX_RECORD_PATH_LENGTH) add("long-path", "the path is too long to be written into a plan row");

  return reasons.sort((a, b) => KEEP_REASONS.indexOf(a.code) - KEEP_REASONS.indexOf(b.code));
}

/** Untracked files outside .work/ whose name looks like agent scratch: listed, never removed. */
export function leftoverCandidates(root) {
  if (!existsSync(resolve(root, ".git"))) return null;
  const result = spawnSync("git", ["-C", root, "status", "--porcelain", "--untracked-files=all"], { encoding: "utf8", timeout: GIT_TIMEOUT_MS });
  if (result.error || result.status !== 0) return null;
  const leftovers = [];
  for (const line of result.stdout.split(/\r?\n/)) {
    if (!line.startsWith("?? ")) continue;
    const path = line.slice(3).trim().replace(/^"|"$/g, "").replace(/\\\\/g, "/");
    const name = path.split("/").pop();
    if (path.startsWith(".work/") || !LEFTOVER_NAME_RE.test(name) || !LEFTOVER_EXTENSION_RE.test(name)) continue;
    let bytes = 0;
    let mtimeMs = 0;
    try {
      const stats = statSync(resolve(root, path));
      bytes = stats.size;
      mtimeMs = stats.mtimeMs;
    } catch { continue; }
    leftovers.push({ path, bytes, mtimeMs });
    if (leftovers.length >= MAX_LEFTOVERS) break;
  }
  return leftovers;
}
