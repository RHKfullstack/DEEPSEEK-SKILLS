#!/usr/bin/env node
// gametools MCP: one catalogue (game-tools.mjs), fixed jobs, git restore points and local game services.
// Protocol: JSON-RPC 2.0, one JSON object per line on stdin/stdout.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix as pathPosix, relative, resolve, sep } from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WIN = process.platform === "win32";
const CATALOGUE = resolve(process.env.GAMETOOLS_SCRIPT || resolve(HERE, "..", "dsh-skill-game-engine-godot", "scripts", "game-tools.mjs"));
const SERVICES_ROOT = resolve(process.env.GAMETOOLS_SERVICES_ROOT || join(homedir(), "GameTools", "services"));
const WSL_DISTRO = process.env.GAMETOOLS_WSL_DISTRO || "Ubuntu";
const VERSION = "1.0.0";
const MAX_TIMEOUT_MS = 900000;
const DEFAULT_TOOL_TIMEOUT_MS = 120000;
const NA_KAMA_TIMEOUT_MS = 45000;
const OUT_LIMIT = 200000;

class ToolError extends Error {}
const fail = (message) => { throw new ToolError(message); };
const delay = (ms) => new Promise((done) => setTimeout(done, ms));

function redact(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets) if (typeof secret === "string" && secret.length >= 4) out = out.split(secret).join("[redacted]");
  return out;
}
function collectStrings(value, out = []) {
  if (typeof value === "string") out.push(value);
  else if (value && typeof value === "object") for (const v of Object.values(value)) collectStrings(v, out);
  return out;
}
function tail(text, limit = 8000) {
  const s = String(text ?? "");
  return s.length <= limit ? s : `...[${s.length - limit} earlier characters omitted]\n${s.slice(-limit)}`;
}
function bounded(text, limit = OUT_LIMIT) {
  const s = String(text ?? "");
  if (s.length <= limit) return s;
  const half = Math.floor(limit / 2);
  return `${s.slice(0, half)}\n...[${s.length - limit} characters omitted]...\n${s.slice(-half)}`;
}
function privateJson(file, value) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  try { chmodSync(tmp, 0o600); } catch {}
  renameSync(tmp, file);
  try { chmodSync(file, 0o600); } catch {}
}
function readJson(file, fallback) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return fallback; }
}
function assertObject(value, label = "arguments") {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(`${label} must be a JSON object`);
  return value;
}
function onlyKeys(obj, allowed) {
  for (const key of Object.keys(obj)) if (!allowed.includes(key)) fail(`unknown argument "${key}"`);
}
function shortId() { return randomBytes(6).toString("hex"); }
function normPath(p) { const s = WIN ? resolve(p).toLowerCase() : resolve(p); return s.replace(/[\\/]+$/, "") || s; }
function isInside(root, candidate) {
  const rel = relative(normPath(root), normPath(candidate));
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
}
function realResolve(input) {
  let abs = resolve(input);
  const rest = [];
  for (;;) {
    if (existsSync(abs)) {
      const base = realpathSync.native(abs);
      return rest.length ? join(base, ...rest) : base;
    }
    const parent = dirname(abs);
    if (parent === abs) return resolve(input);
    rest.unshift(basename(abs));
    abs = parent;
  }
}
function protectedPath(p) {
  const parts = String(p).replace(/\\/g, "/").toLowerCase().split("/");
  return parts.includes("dsh-skill-sandbox-mode") || parts.includes(".credentials.yaml");
}
function trimErr(r) {
  return tail(`${r.stderr || ""}${r.error && r.error.message ? `\n${r.error.message}` : ""}`.trim() || r.stdout || `exit ${r.status}`);
}

// ----------------------------------------------------------------------------------------------------
// Catalogue: the server never keeps a second tool list. Every lookup and install goes through the CLI.
// ----------------------------------------------------------------------------------------------------
function runCatalogue(args, timeoutMs = 120000) {
  if (!existsSync(CATALOGUE)) fail(`the game-tools catalogue was not found at ${CATALOGUE}`);
  const r = spawnSync(process.execPath, [CATALOGUE, ...args], {
    encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
  });
  let json = null;
  try { json = JSON.parse(String(r.stdout || "").trim()); } catch {}
  return { status: r.status, signal: r.signal, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error, json };
}
function getStatus() {
  const r = runCatalogue(["status", "--json"], 240000);
  if ((r.status !== 0 && r.status !== 3) || !r.json || !Array.isArray(r.json.tools)) {
    fail(`the catalogue status failed (exit ${r.status}${r.error ? `, ${r.error.message}` : ""}): ${tail(r.stderr || r.stdout, 1000)}`);
  }
  return r.json;
}
function ensureReady(id) {
  let status = getStatus();
  let entry = status.tools.find((t) => t.id === id);
  if (!entry) fail(`the catalogue has no tool "${id}"`);
  if (entry.ready) return entry;
  const r = runCatalogue(["ensure", id, "--yes", "--json"], MAX_TIMEOUT_MS - 20000);
  if (r.status !== 0 || !r.json || r.json.ok !== true) {
    const failed = r.json?.failed?.find?.((x) => x.id === id)?.error;
    const missing = r.json?.missing?.find?.((x) => x.id === id);
    const why = failed || missing?.reason || missing?.what || tail(r.stderr || r.stdout, 1200) || `exit ${r.status}`;
    fail(`could not make ${id} ready: ${why}`);
  }
  status = getStatus();
  entry = status.tools.find((t) => t.id === id);
  if (!entry?.ready) fail(`${id} was installed but the catalogue still does not list it as ready`);
  return entry;
}

// ----------------------------------------------------------------------------------------------------
// Paths for fixed jobs. Files are allowed only inside the named project or an installed dsh-skill-* folder.
// ----------------------------------------------------------------------------------------------------
function projectDir(input) {
  if (typeof input !== "string" || !input.trim() || input.includes("\0")) fail("project must be a non-empty directory path");
  const lexical = resolve(input.trim());
  if (protectedPath(lexical)) fail("that path is protected and cannot be used as a project");
  if (!existsSync(lexical) || !statSync(lexical).isDirectory()) fail(`project directory does not exist: ${lexical}`);
  const real = realpathSync.native(lexical);
  if (protectedPath(real)) fail("that path is protected and cannot be used as a project");
  return real;
}
function skillFolderAllows(canonical) {
  if (protectedPath(canonical)) return false;
  const home = realpathSync.native(homedir());
  const extra = (process.env.GAMETOOLS_SKILL_ROOTS || "").split(sep).filter(Boolean);
  for (const root of [join(home, ".dsh", "plugins"), join(home, ".dsh", "profiles"), ...extra]) {
    if (!isInside(root, canonical)) continue;
    const parts = relative(normPath(root), normPath(canonical)).split(/[\\/]+/).filter(Boolean);
    if (root.endsWith("plugins")) {
      if (parts.length >= 2 && /^dsh-skill-[a-z0-9-]+$/.test(parts[0])) return true;
    } else if (root.endsWith("profiles")) {
      if (parts.length >= 4 && parts[1].toLowerCase() === "node_modules" && /^dsh-skill-[a-z0-9-]+$/.test(parts[2])) return true;
    } else if (parts.length >= 1) return true;
  }
  return false;
}
function allowedFile(input, root, { mustExist = true, allowSkill = true, label = "file" } = {}) {
  if (typeof input !== "string" || !input.trim() || input.includes("\0")) fail(`${label} must be a non-empty path string`);
  const lexical = isAbsolute(input) ? resolve(input) : resolve(root, input);
  if (protectedPath(lexical)) fail(`${label} is in a protected location`);
  const canonical = realResolve(lexical);
  const inProject = isInside(root, canonical);
  const inSkill = allowSkill && skillFolderAllows(canonical);
  if (!inProject && !inSkill) fail(`${label} must be inside the project or an installed skill folder: ${input}`);
  if (mustExist) {
    if (!existsSync(canonical) || !statSync(canonical).isFile()) fail(`${label} does not exist or is not a file: ${input}`);
  } else if (existsSync(canonical) && statSync(canonical).isDirectory()) fail(`${label} is a directory, not a file: ${input}`);
  return canonical;
}
function validateArgs(args) {
  if (args === undefined) return [];
  if (!Array.isArray(args)) fail("args must be an array of strings, never a shell command string");
  if (args.length > 32) fail("args has too many items (32 maximum)");
  for (const a of args) {
    if (typeof a !== "string") fail("every item in args must be a string");
    if (a.includes("\0")) fail("an argument contains a NUL byte");
    if (a.length > 4096) fail("an argument is too long");
  }
  return args;
}
function looksLikePath(arg) { return /[\\/]/.test(arg) || /^[A-Za-z]:/.test(arg) || arg === "." || arg === ".."; }

// ----------------------------------------------------------------------------------------------------
// Git restore points. The alternate index lives inside the common git dir; the owner's index is untouched.
// ----------------------------------------------------------------------------------------------------
function runGit(root, args, { env = {}, timeoutMs = 120000 } = {}) {
  return spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8", timeout: timeoutMs, windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env },
  });
}
function gitOk(root, args, opts) {
  const r = runGit(root, args, opts);
  if (r.status !== 0) fail(`git ${args[0]} failed: ${trimErr(r)}`);
  return String(r.stdout || "").trim();
}
function gitRoot(root) {
  const r = runGit(root, ["rev-parse", "--is-inside-work-tree"]);
  if (r.status !== 0 || String(r.stdout || "").trim() !== "true") {
    fail("project is not a git repository; a restore point is required before a job writes into it");
  }
  const top = realpathSync.native(gitOk(root, ["rev-parse", "--show-toplevel"]));
  if (protectedPath(top)) fail("that git project is in a protected location");
  return top;
}
function gitCommonDir(root) {
  const raw = gitOk(root, ["rev-parse", "--git-common-dir"]);
  const abs = isAbsolute(raw) ? raw : resolve(root, raw);
  return realpathSync.native(abs);
}
function snapshotProject(input, message) {
  const startRoot = projectDir(input);
  const root = gitRoot(startRoot);
  let note = "gametools restore point";
  if (message !== undefined) {
    if (typeof message !== "string") fail("message must be a string");
    note = message.replace(/[\r\n\t]+/g, " ").trim().slice(0, 200) || note;
  }
  const common = gitCommonDir(root);
  const store = join(common, "gametools");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const index = join(store, `index-${process.pid}-${Date.now()}-${shortId()}.tmp`);
  if (existsSync(index)) fail("the temporary snapshot index already exists");
  const env = {
    GIT_INDEX_FILE: index,
    GIT_AUTHOR_NAME: "gametools", GIT_AUTHOR_EMAIL: "gametools@localhost",
    GIT_COMMITTER_NAME: "gametools", GIT_COMMITTER_EMAIL: "gametools@localhost",
  };
  try {
    gitOk(root, ["add", "-A", "--", "."], { env, timeoutMs: 180000 });
    const tree = gitOk(root, ["write-tree"], { env });
    const head = runGit(root, ["rev-parse", "--verify", "HEAD^{commit}"]);
    const parent = head.status === 0 ? String(head.stdout || "").trim() : null;
    const commitArgs = ["commit-tree", tree];
    if (parent) commitArgs.push("-p", parent);
    commitArgs.push("-m", note);
    const commit = gitOk(root, commitArgs, { env });
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
    const ref = `refs/gametools/snapshots/${stamp}-${shortId()}`;
    gitOk(root, ["update-ref", ref, commit]);
    const files = gitOk(root, ["ls-tree", "-r", "--name-only", commit]).split(/\r?\n/).filter(Boolean).length;
    return { ok: true, project: root, ref, commit, tree, parent, files, message: note, created_at: new Date().toISOString() };
  } finally {
    try { rmSync(index, { force: true }); } catch {}
    try { rmSync(`${index}.lock`, { force: true }); } catch {}
  }
}
function restoreCopy(input) {
  const { project, ref, destination } = assertObject(input);
  onlyKeys(input, ["project", "ref", "destination"]);
  const startRoot = projectDir(project);
  const root = gitRoot(startRoot);
  if (typeof ref !== "string" || !/^refs\/gametools\/snapshots\/[A-Za-z0-9][A-Za-z0-9._-]*$/.test(ref)) {
    fail("ref must name a restore point under refs/gametools/snapshots/");
  }
  const commit = gitOk(root, ["rev-parse", "--verify", `${ref}^{commit}`]);
  if (typeof destination !== "string" || !destination.trim() || destination.includes("\0")) fail("destination must be a new folder path");
  const requested = resolve(destination.trim());
  if (existsSync(requested)) fail(`destination already exists; refusing to overwrite: ${requested}`);
  const parent = dirname(requested);
  if (!existsSync(parent) || !statSync(parent).isDirectory()) fail(`destination parent folder does not exist: ${parent}`);
  const realParent = realpathSync.native(parent);
  const dest = join(realParent, basename(requested));
  if (protectedPath(dest)) fail("destination is in a protected location");
  if (isInside(root, dest)) fail("destination must be a NEW folder outside the project; refusing to write into the project");
  try { mkdirSync(dest); } catch (e) { fail(`could not create new destination folder: ${e.message}`); }
  const common = gitCommonDir(root);
  const store = join(common, "gametools");
  mkdirSync(store, { recursive: true, mode: 0o700 });
  const zip = join(store, `restore-${process.pid}-${Date.now()}-${shortId()}.zip`);
  try {
    const a = spawnSync("git", ["-C", root, "-c", "core.autocrlf=false", "-c", "core.eol=lf", "archive", "--format=zip", `--output=${zip}`, commit], {
      encoding: "utf8", timeout: 180000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
    if (a.status !== 0) throw new Error(`git archive failed: ${trimErr(a)}`);
    const tar = WIN ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
    const x = spawnSync(tar, ["-xf", zip, "-C", dest], { encoding: "utf8", timeout: 180000, windowsHide: true, maxBuffer: 16 * 1024 * 1024 });
    if (x.status !== 0) throw new Error(`could not extract the restore copy: ${trimErr(x)}`);
    const files = gitOk(root, ["ls-tree", "-r", "--name-only", commit]).split(/\r?\n/).filter(Boolean).length;
    return { ok: true, project: root, ref, commit, destination: realpathSync.native(dest), files };
  } catch (e) {
    try { rmSync(dest, { recursive: true, force: true }); } catch {}
    fail(e instanceof ToolError ? e.message : `restore copy failed: ${e.message}`);
  } finally {
    try { rmSync(zip, { force: true }); } catch {}
  }
}

// ----------------------------------------------------------------------------------------------------
// Fixed game-tool jobs. Jobs are named operations, not a catalogue: binaries come from game-tools.mjs.
// ----------------------------------------------------------------------------------------------------
const JOBS = {
  godot_import: { tool: "godot" },
  godot_headless: { tool: "godot" },
  godot_export: { tool: "godot" },
  blender_script: { tool: "blender" },
  krita_export: { tool: "krita" },
  libresprite_export: { tool: "libresprite" },
  aseprite_export: { tool: "aseprite" },
  audacity_open: { tool: "audacity" },
};
const TOOL_IDS = Object.keys(JOBS).map((job) => JOBS[job].tool);

function commandPath(entry, preflight = false) {
  if (preflight) return "preflight";
  // Krita ships krita.com as its console launcher so batch export can attach stdout/stderr.
  const p = entry.id === "krita" && entry.consolePath ? entry.consolePath : entry.path;
  if (typeof p !== "string" || !p) fail(`${entry.id} has no executable path`);
  if (entry.via === "wsl") fail(`${entry.id} is a WSL service, not a local job executable`);
  if (!existsSync(p)) fail(`${entry.id} executable is missing at ${p}`);
  return p;
}
function godotCommand(entry, preflight = false) {
  const p = commandPath(entry, preflight);
  if (preflight) return p;
  if (WIN && /\.exe$/i.test(p) && !/_console\.exe$/i.test(p)) {
    const consoleExe = p.replace(/\.exe$/i, "_console.exe");
    if (existsSync(consoleExe)) return consoleExe;
  }
  return p;
}
function validateScriptArg(arg, root, index) {
  let candidate = arg;
  if (arg.startsWith("-")) {
    const eq = arg.indexOf("=");
    if (eq < 0) return;
    candidate = arg.slice(eq + 1);
  }
  if (!looksLikePath(candidate)) return;
  allowedFile(candidate, root, { mustExist: false, allowSkill: true, label: `args[${index}]` });
}
function buildJob(job, input, root, project, entry, args, frames, preflight = false) {
  switch (job) {
    case "godot_import": {
      if (args.length) fail("godot_import takes no args; it runs the project's import step");
      return { exe: godotCommand(entry, preflight), argv: ["--headless", "--path", project, "--import"], snapshotBefore: true };
    }
    case "godot_headless": {
      return { exe: godotCommand(entry, preflight), argv: ["--headless", "--path", project, "--quit-after", String(frames), "--", ...args], snapshotBefore: true };
    }
    case "godot_export": {
      if (args.length !== 2) fail("godot_export args must be [preset, output]");
      const [preset, outArg] = args;
      if (!/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,63}$/.test(preset)) fail("godot_export preset contains unsupported characters");
      const out = allowedFile(outArg, root, { mustExist: false, allowSkill: false, label: "output" });
      return { exe: godotCommand(entry, preflight), argv: ["--headless", "--path", project, "--export-release", preset, out], snapshotBefore: true, outputs: [out], mkdirs: [dirname(out)] };
    }
    case "blender_script": {
      if (args.length < 1) fail("blender_script args must be [scriptFile, ...scriptArgs]");
      const script = allowedFile(args[0], root, { mustExist: true, allowSkill: true, label: "script" });
      args.slice(1).forEach((arg, i) => validateScriptArg(arg, root, i + 1));
      return {
        exe: commandPath(entry, preflight),
        argv: ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--", ...args.slice(1)],
        snapshotBefore: true, script,
      };
    }
    case "krita_export":
    case "libresprite_export":
    case "aseprite_export": {
      if (args.length !== 2) fail(`${job} args must be [input, output]`);
      const source = allowedFile(args[0], root, { mustExist: true, allowSkill: true, label: "input" });
      const out = allowedFile(args[1], root, { mustExist: false, allowSkill: false, label: "output" });
      const exe = commandPath(entry, preflight);
      let argv;
      // Krita manual: krita importfilename --export --export-filename exportfilename
      if (job === "krita_export") argv = [source, "--export", "--export-filename", out];
      else argv = ["--batch", source, "--save-as", out];
      return { exe, argv, snapshotBefore: true, outputs: [out], input: source, mkdirs: [dirname(out)] };
    }
    case "audacity_open": {
      if (args.length > 1) fail("audacity_open args is optional [audioFile]");
      const audio = args.length ? allowedFile(args[0], root, { mustExist: true, allowSkill: true, label: "input" }) : null;
      return { exe: commandPath(entry, preflight), argv: audio ? [audio] : [], snapshotBefore: false, detached: true };
    }
    default: fail(`unknown job "${job}"`);
  }
}
async function toolRun(raw) {
  const input = assertObject(raw);
  onlyKeys(input, ["job", "project", "args", "frames", "timeout_ms"]);
  const { job } = input;
  if (typeof job !== "string" || !Object.hasOwn(JOBS, job)) fail(`job must be one of: ${Object.keys(JOBS).join(", ")}`);
  const root = projectDir(input.project);
  const args = validateArgs(input.args);
  let frames = 60;
  if (input.frames !== undefined) {
    if (!Number.isInteger(input.frames) || input.frames < 1 || input.frames > 100000) fail("frames must be an integer from 1 to 100000");
    frames = input.frames;
  }
  if (job !== "godot_headless" && input.frames !== undefined) fail("frames is only valid for godot_headless");
  let timeoutMs = DEFAULT_TOOL_TIMEOUT_MS;
  if (input.timeout_ms !== undefined) {
    if (!Number.isInteger(input.timeout_ms) || input.timeout_ms < 100 || input.timeout_ms > MAX_TIMEOUT_MS) fail("timeout_ms must be an integer from 100 to 900000");
    timeoutMs = input.timeout_ms;
  }
  // Validate job arguments before installing anything or taking a snapshot.
  buildJob(job, input, root, root, { id: JOBS[job].tool, path: "preflight" }, args, frames, true);

  const entry = ensureReady(JOBS[job].tool);
  const plan = buildJob(job, input, root, root, entry, args, frames);
  let snapshot = null;
  if (plan.snapshotBefore) snapshot = snapshotProject(root, `gametools: before ${job}`);
  for (const dir of plan.mkdirs || []) mkdirSync(dir, { recursive: true });

  if (plan.detached) {
    try {
      const child = spawn(plan.exe, plan.argv, { cwd: root, detached: true, stdio: "ignore", windowsHide: false, shell: false });
      child.unref();
      if (!child.pid) fail(`could not start ${JOBS[job].tool}`);
      return {
        ok: true, job, tool: JOBS[job].tool, pid: child.pid, snapshot,
        note: job === "audacity_open"
          ? "opened for the owner; Audacity 4 has no external scripting pipe/macro, so this call only opens the GUI and does not claim batch control"
          : "opened; this call does not wait for the GUI to close",
      };
    } catch (e) { fail(`could not open ${JOBS[job].tool}: ${e.message}`); }
  }

  const started = Date.now();
  const r = spawnSync(plan.exe, plan.argv, {
    cwd: root, encoding: "utf8", timeout: timeoutMs, windowsHide: true, shell: false, maxBuffer: 32 * 1024 * 1024,
  });
  const timedOut = r.error?.code === "ETIMEDOUT" || r.signal === "SIGTERM";
  const result = {
    ok: !timedOut && !r.error && r.status === 0,
    job, tool: JOBS[job].tool, exit_code: r.status,
    timed_out: timedOut, duration_ms: Date.now() - started,
    stdout: bounded(r.stdout || ""), stderr: bounded(r.stderr || ""),
    snapshot, outputs: plan.outputs || [],
  };
  if (r.error && !timedOut) result.error = r.error.message;
  if (timedOut) result.error = `job exceeded its ${timeoutMs} ms time limit and was stopped`;
  return result;
}

// ----------------------------------------------------------------------------------------------------
// Localhost-only services, state and secrets outside git, only processes this server started are stopped.
// ----------------------------------------------------------------------------------------------------
const startedServices = new Map();
const allocationsFile = join(SERVICES_ROOT, "allocations.json");

function shaHash(root) { return createHash("sha256").update(normPath(root)).digest("hex").slice(0, 16); }
function servicePaths(root) {
  const hash = shaHash(root);
  const dir = join(SERVICES_ROOT, hash);
  return {
    hash, dir, state: join(dir, "state.json"), secrets: join(dir, "secrets.json"),
    nakamaDir: join(dir, "nakama"), nakamaData: join(dir, "nakama", "data"), nakamaModules: join(dir, "nakama", "modules"),
    nakamaConfig: join(dir, "nakama", "local.yml"),
  };
}
function loadSecrets(paths) {
  let changed = false;
  const doc = readJson(paths.secrets, {});
  const need = (obj, key) => {
    if (typeof obj[key] !== "string" || obj[key].length < 16) { obj[key] = randomBytes(24).toString("base64url"); changed = true; }
    return obj[key];
  };
  need(doc, "postgresPassword"); need(doc, "redisPassword");
  if (!doc.nakama || typeof doc.nakama !== "object") { doc.nakama = {}; changed = true; }
  need(doc.nakama, "socketServerKey"); need(doc.nakama, "sessionEncryptionKey");
  need(doc.nakama, "refreshEncryptionKey"); need(doc.nakama, "runtimeHttpKey"); need(doc.nakama, "consolePassword");
  if (doc.nakama.consoleUsername !== "gametools") { doc.nakama.consoleUsername = "gametools"; changed = true; }
  if (changed) privateJson(paths.secrets, doc);
  return doc;
}
function portsForSlot(slot) {
  const http = 57350 + slot * 4;
  return { postgres: 55432 + slot, redis: 56379 + slot, nakamaHttp: http, nakamaGrpc: http - 1, nakamaConsole: http + 1, nakamaConsoleGrpc: http - 2 };
}
function portFree(port) {
  return new Promise((done) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => done(false));
    server.listen({ host: "127.0.0.1", port, exclusive: true }, () => server.close(() => done(true)));
  });
}
async function tcpOpen(port, timeoutMs = 700) {
  return await new Promise((done) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let settled = false;
    const finish = (v) => { if (settled) return; settled = true; socket.destroy(); done(v); };
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once("connect", () => finish(true));
    socket.once("error", () => finish(false));
  });
}
async function waitTcp(port, open, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await tcpOpen(port)) === open) return true;
    await delay(200);
  }
  return (await tcpOpen(port)) === open;
}
async function allocationFor(root, paths) {
  const all = readJson(allocationsFile, {});
  if (all[paths.hash] && Number.isInteger(all[paths.hash].slot)) return all[paths.hash];
  const used = new Set(Object.values(all).map((x) => x.slot).filter(Number.isInteger));
  for (let slot = 0; slot < 300; slot++) {
    if (used.has(slot)) continue;
    const p = portsForSlot(slot);
    const ports = [p.postgres, p.redis, p.nakamaHttp, p.nakamaGrpc, p.nakamaConsole, p.nakamaConsoleGrpc];
    let free = true;
    for (const port of ports) if (!(await portFree(port))) { free = false; break; }
    if (!free) continue;
    const entry = { slot, project: root, ports: p, created_at: new Date().toISOString() };
    all[paths.hash] = entry;
    privateJson(allocationsFile, all);
    return entry;
  }
  fail("no free localhost port slot is available for a new project");
}

function wslRun(args, { input, timeoutMs = 60000 } = {}) {
  return spawnSync("wsl.exe", ["-d", WSL_DISTRO, "-u", "root", "--", ...args], {
    encoding: "utf8", input, timeout: timeoutMs, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
  });
}
function wslChecked(args, opts) {
  const r = wslRun(args, opts);
  if (r.status !== 0) throw new Error(tail(`${r.stderr || ""}${r.error?.message ? `\n${r.error.message}` : ""}`.trim() || r.stdout || `wsl ${args[0]} exit ${r.status}`, 1500));
  return String(r.stdout || "");
}
function ensureGametoolsUser() {
  if (wslRun(["id", "-u", "gametools"]).status === 0) return false;
  const r = wslRun(["useradd", "--system", "--user-group", "--create-home", "--home-dir", "/home/gametools", "--shell", "/bin/bash", "gametools"]);
  if (r.status !== 0) throw new Error(`could not create the gametools WSL user: ${trimErr(r)}`);
  return true;
}
function ensureWslDir(path) {
  wslChecked(["install", "-d", "-o", "gametools", "-g", "gametools", "-m", "700", path]);
}
function wslAs(args, opts) { return wslRun(["runuser", "-u", "gametools", "--", ...args], opts); }
function wslWritePrivate(path, text) {
  const r = wslAs(["tee", path], { input: text, timeoutMs: 30000 });
  if (r.status !== 0) throw new Error(`could not write private service file ${path}: ${trimErr(r)}`);
  wslChecked(["runuser", "-u", "gametools", "--", "chmod", "600", path]);
}
function wslBase(hash) { return `/home/gametools/.gametools/${hash}`; }
function wslToolBin(tool, id) {
  let p = tool.path;
  if (typeof p !== "string" || !p.startsWith("/")) {
    if (id === "postgres") p = "/usr/lib/postgresql/18/bin/postgres";
    else if (id === "redis") p = "/usr/bin/redis-server";
  }
  if (id === "postgres") return p.endsWith("/postgres") ? p : pathPosix.join(p, "postgres");
  return p.endsWith("/redis-server") ? p : "/usr/bin/redis-server";
}
async function redisCommand(port, password, commands, timeoutMs = 3000, expectedReplies = commands.length) {
  return await new Promise((done, reject) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    let data = "";
    let settled = false;
    const finish = (err, value) => { if (settled) return; settled = true; socket.destroy(); if (err) reject(err); else done(value); };
    socket.setTimeout(timeoutMs, () => finish(new Error("redis command timed out")));
    socket.once("error", (e) => finish(e));
    socket.on("data", (chunk) => {
      data += chunk.toString("utf8");
      if ((data.match(/\r\n/g) || []).length >= expectedReplies) finish(null, data);
    });
    socket.once("close", () => finish(null, data));
    socket.once("connect", () => {
      const parts = [];
      for (const command of commands) {
        parts.push(`*${command.length}\r\n`);
        for (const item of command) { const b = Buffer.byteLength(String(item)); parts.push(`$${b}\r\n${item}\r\n`); }
      }
      socket.write(parts.join(""));
    });
  });
}
async function redisPing(port, password) {
  try { const reply = await redisCommand(port, password, [["AUTH", password], ["PING"]]); return /\+PONG/.test(reply); }
  catch { return false; }
}
function publicService(entry, extra = {}) {
  if (entry.type === "postgres") return {
    ok: true, service: "postgres", project: entry.root, host: "127.0.0.1", port: entry.port,
    version: entry.version || "18.7", database: "gametools", user: "gametools", via: "wsl", distro: WSL_DISTRO,
    data_dir: entry.data, pid: entry.pid, password_file: entry.secretsFile, ...extra,
  };
  if (entry.type === "redis") return {
    ok: true, service: "redis", project: entry.root, host: "127.0.0.1", port: entry.port,
    version: entry.version || "8.0.5", via: "wsl", distro: WSL_DISTRO, data_dir: entry.data,
    pid: entry.pid, password_file: entry.secretsFile, ...extra,
  };
  return {
    ok: true, service: "nakama", project: entry.root, host: "127.0.0.1",
    api_url: `http://127.0.0.1:${entry.http}`, console_url: `http://127.0.0.1:${entry.console}`,
    http_port: entry.http, grpc_port: entry.http - 1, console_port: entry.console,
    version: entry.version || "3.42.0", connected_postgres_port: entry.pgPort,
    secrets_file: entry.secretsFile, pid: entry.pid, ...extra,
  };
}
function keyFor(hash, service) { return `${hash}:${service}`; }

async function startPostgres(root, paths, alloc, secrets, status) {
  const tool = status.tools.find((t) => t.id === "postgres");
  if (!tool?.ready) fail("postgres is not available: " + (tool?.reason || "start it or install PostgreSQL 18.7 manually"));
  if (!tool.via && tool.via !== "wsl" && !(typeof tool.path === "string" && tool.path.startsWith("/"))) fail("postgres is not available through WSL Ubuntu on this PC");
  const key = keyFor(paths.hash, "postgres");
  const existing = startedServices.get(key);
  if (existing) {
    const alive = wslRun(["runuser", "-u", "gametools", "--", pathPosix.join(existing.bindir, "pg_ctl"), "-D", existing.data, "status"]).status === 0;
    if (alive) return publicService(existing, { already_running: true });
    startedServices.delete(key);
  }
  try { ensureGametoolsUser(); } catch (e) { fail(e.message); }
  const bin = wslToolBin(tool, "postgres");
  const bindir = pathPosix.dirname(bin);
  const base = wslBase(paths.hash);
  const pgDir = `${base}/postgres`, data = `${pgDir}/data`, runDir = `${pgDir}/run`, logFile = `${pgDir}/server.log`;
  try {
    ensureWslDir("/home/gametools/.gametools");
    ensureWslDir(base); ensureWslDir(pgDir); ensureWslDir(runDir);
    const port = alloc.ports.postgres;
    if (wslRun(["runuser", "-u", "gametools", "--", pathPosix.join(bindir, "pg_ctl"), "-D", data, "status"]).status === 0) {
      fail("a PostgreSQL instance for this project is already running but was not started by this server; refusing to attach to or stop it");
    }
    if (!(await portFree(port))) fail(`127.0.0.1:${port} is already in use; refusing to touch the process that owns it`);
    if (wslRun(["test", "-s", `${data}/PG_VERSION`]).status !== 0) {
      const pwfile = `${pgDir}/.initdb.pw`;
      try {
        wslWritePrivate(pwfile, secrets.postgresPassword);
        wslChecked([
          "runuser", "-u", "gametools", "--", pathPosix.join(bindir, "initdb"),
          "-D", data, "--username=gametools", "--auth-local=trust", "--auth-host=scram-sha-256",
          "--encoding=UTF8", `--pwfile=${pwfile}`,
        ], { timeoutMs: 120000 });
      } catch (e) {
        wslRun(["rm", "-f", pwfile]);
        wslRun(["rm", "-rf", data]);
        throw e;
      }
      wslRun(["rm", "-f", pwfile]);
    }
    const options = `-h 127.0.0.1 -p ${port} -k ${runDir}`;
    const start = wslRun(["runuser", "-u", "gametools", "--", pathPosix.join(bindir, "pg_ctl"), "-D", data, "-l", logFile, "-o", options, "-w", "-t", "30", "start"], { timeoutMs: 45000 });
    if (start.status !== 0) {
      wslRun(["runuser", "-u", "gametools", "--", pathPosix.join(bindir, "pg_ctl"), "-D", data, "-m", "immediate", "-w", "stop"], { timeoutMs: 15000 });
      fail(redact(`PostgreSQL did not start: ${trimErr(start)}`, collectStrings(secrets)));
    }
    try {
      const psql = pathPosix.join(bindir, "psql"), createdb = pathPosix.join(bindir, "createdb");
      const hasDb = wslRun(["runuser", "-u", "gametools", "--", psql, "-h", runDir, "-p", String(port), "-U", "gametools", "-d", "postgres", "-tAc", "SELECT 1 FROM pg_database WHERE datname='gametools'"], { timeoutMs: 20000 });
      if (hasDb.status !== 0) throw new Error(redact(`could not query the new PostgreSQL instance: ${trimErr(hasDb)}`, collectStrings(secrets)));
      if (String(hasDb.stdout || "").trim() !== "1") {
        const made = wslRun(["runuser", "-u", "gametools", "--", createdb, "-h", runDir, "-p", String(port), "-U", "gametools", "gametools"], { timeoutMs: 20000 });
        if (made.status !== 0) throw new Error(`could not create the gametools database: ${trimErr(made)}`);
      }
      if (!(await waitTcp(port, true, 10000))) throw new Error(`PostgreSQL is not reachable on 127.0.0.1:${port}`);
      const pidText = wslRun(["head", "-1", `${data}/postmaster.pid`]).stdout || "";
      const entry = {
        type: "postgres", root, hash: paths.hash, port, version: tool.version || "18.7", data, bindir,
        pid: Number(pidText.trim()) || null, secretsFile: paths.secrets, startedAt: new Date().toISOString(),
      };
      startedServices.set(key, entry);
      return publicService(entry, { already_running: false });
    } catch (e) {
      wslRun(["runuser", "-u", "gametools", "--", pathPosix.join(bindir, "pg_ctl"), "-D", data, "-m", "fast", "-w", "stop"], { timeoutMs: 20000 });
      throw e;
    }
  } catch (e) {
    fail(e instanceof ToolError ? e.message : redact(e.message, collectStrings(secrets)));
  }
}

async function startRedis(root, paths, alloc, secrets, status) {
  const tool = status.tools.find((t) => t.id === "redis");
  if (!tool?.ready) fail("redis is not available: " + (tool?.reason || "there is no official Windows Redis build; install it in WSL Ubuntu or ask the owner"));
  if (tool.via && tool.via !== "wsl") fail("redis is not available through WSL Ubuntu on this PC");
  const key = keyFor(paths.hash, "redis");
  const existing = startedServices.get(key);
  if (existing && await redisPing(existing.port, secrets.redisPassword)) return publicService(existing, { already_running: true });
  if (existing) startedServices.delete(key);
  try { ensureGametoolsUser(); } catch (e) { fail(e.message); }
  const bin = wslToolBin(tool, "redis");
  const base = wslBase(paths.hash), dir = `${base}/redis`, conf = `${dir}/redis.conf`, pidfile = `${dir}/redis.pid`, logFile = `${dir}/redis.log`;
  try {
    ensureWslDir("/home/gametools/.gametools"); ensureWslDir(base); ensureWslDir(dir);
    const port = alloc.ports.redis;
    if (!(await portFree(port))) fail(`127.0.0.1:${port} is already in use; refusing to touch the process that owns it`);
    const priorPid = Number((wslRun(["cat", pidfile]).stdout || "").trim());
    if (Number.isInteger(priorPid) && priorPid > 1 && wslRun(["kill", "-0", String(priorPid)]).status === 0) {
      fail("a Redis instance for this project is already running but was not started by this server; refusing to attach to or stop it");
    }
    wslRun(["rm", "-f", pidfile]);
    const cfg = [
      "bind 127.0.0.1", "protected-mode yes", `port ${port}`, `dir ${dir}`, `pidfile ${pidfile}`,
      `logfile ${logFile}`, "daemonize yes", "save \"\"", "appendonly no", "requirepass " + secrets.redisPassword, "",
    ].join("\n");
    wslWritePrivate(conf, cfg);
    const start = wslAs([bin, conf], { timeoutMs: 30000 });
    if (start.status !== 0) fail(redact(`Redis did not start: ${trimErr(start)}`, collectStrings(secrets)));
    const deadline = Date.now() + 15000;
    let ready = false;
    while (Date.now() < deadline) { if (await redisPing(port, secrets.redisPassword)) { ready = true; break; } await delay(200); }
    if (!ready) {
      const pid = Number((wslRun(["cat", pidfile]).stdout || "").trim());
      if (Number.isInteger(pid) && pid > 1) wslRun(["kill", "-TERM", String(pid)]);
      fail("Redis did not answer PING on its localhost port");
    }
    const pid = Number((wslRun(["cat", pidfile]).stdout || "").trim());
    const entry = { type: "redis", root, hash: paths.hash, port, version: tool.version || "8.0.5", data: dir, pid: Number.isInteger(pid) ? pid : null, secretsFile: paths.secrets, startedAt: new Date().toISOString() };
    startedServices.set(key, entry);
    return publicService(entry, { already_running: false });
  } catch (e) {
    fail(e instanceof ToolError ? e.message : redact(e.message, collectStrings(secrets)));
  }
}

function yamlQuote(s) { return JSON.stringify(String(s)); }
async function waitNakamaHealth(child, port, output, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) return { ok: false, why: `Nakama exited during startup with code ${child.exitCode}` };
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthcheck`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) return { ok: true, body: (await r.text()).slice(0, 500) };
    } catch {}
    await delay(300);
  }
  return { ok: false, why: `Nakama did not answer its health check on 127.0.0.1:${port} within ${timeoutMs} ms` };
}
async function stopChild(child, timeoutMs = 10000) {
  const alive = () => {
    if (child.exitCode !== null) return false;
    if (!child.pid) return false;
    try { process.kill(child.pid, 0); return true; }
    catch (e) { return e.code === "EPERM"; }
  };
  if (!alive()) return true;
  try { child.kill(); } catch {}
  const gracefulUntil = Date.now() + Math.min(3000, timeoutMs);
  while (Date.now() < gracefulUntil && alive()) await delay(100);
  if (alive() && child.pid) {
    spawnSync("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { encoding: "utf8", windowsHide: true, timeout: 10000 });
    const forcedUntil = Date.now() + timeoutMs;
    while (Date.now() < forcedUntil && alive()) await delay(100);
  }
  return !alive();
}
async function startNakama(root, paths, alloc, secrets, status) {
  const keyPg = keyFor(paths.hash, "postgres");
  const pg = startedServices.get(keyPg);
  if (!pg) fail("start the postgres service for this project first; Nakama uses that project database");
  if (!(await tcpOpen(pg.port))) { startedServices.delete(keyPg); fail("the project's PostgreSQL service is not reachable; start postgres again"); }
  const key = keyFor(paths.hash, "nakama");
  const existing = startedServices.get(key);
  if (existing) {
    if (existing.child.exitCode === null) return publicService(existing, { already_running: true });
    startedServices.delete(key);
  }
  const tool = ensureReady("nakama");
  const exe = commandPath(tool);
  const ports = alloc.ports;
  for (const port of [ports.nakamaHttp, ports.nakamaGrpc, ports.nakamaConsole, ports.nakamaConsoleGrpc]) {
    if (!(await portFree(port))) fail(`127.0.0.1:${port} is already in use; refusing to touch the process that owns it`);
  }
  mkdirSync(paths.nakamaData, { recursive: true });
  mkdirSync(paths.nakamaModules, { recursive: true });
  mkdirSync(paths.dir, { recursive: true, mode: 0o700 });
  const n = secrets.nakama;
  const addr = `gametools:${secrets.postgresPassword}@127.0.0.1:${pg.port}/gametools?sslmode=disable`;
  const dirYaml = paths.nakamaDir.replace(/\\/g, "/");
  const dataYaml = paths.nakamaData.replace(/\\/g, "/");
  const modulesYaml = paths.nakamaModules.replace(/\\/g, "/");
  const cfg = [
    // Nakama requires a node name of 1-16 characters.
    `name: ${yamlQuote("gametools-" + paths.hash.slice(0, 6))}`,
    `data_dir: ${yamlQuote(dataYaml)}`,
    "logger:",
    "  level: \"info\"",
    "  stdout: true",
    "database:",
    "  address:",
    `    - ${yamlQuote(addr)}`,
    "runtime:",
    `  path: ${yamlQuote(modulesYaml)}`,
    `  http_key: ${yamlQuote(n.runtimeHttpKey)}`,
    "socket:",
    "  address: \"127.0.0.1\"",
    "  protocol: \"tcp4\"",
    `  port: ${ports.nakamaHttp}`,
    `  server_key: ${yamlQuote(n.socketServerKey)}`,
    "session:",
    `  encryption_key: ${yamlQuote(n.sessionEncryptionKey)}`,
    `  refresh_encryption_key: ${yamlQuote(n.refreshEncryptionKey)}`,
    "  token_expiry_sec: 7200",
    "  refresh_token_expiry_sec: 604800",
    "console:",
    "  address: \"127.0.0.1\"",
    `  port: ${ports.nakamaConsole}`,
    `  username: ${yamlQuote(n.consoleUsername)}`,
    `  password: ${yamlQuote(n.consolePassword)}`,
    "",
  ].join("\n");
  privateJson(paths.nakamaConfig, {}); // ensure the parent exists with private permissions
  writeFileSync(paths.nakamaConfig, cfg, { mode: 0o600 });
  try { chmodSync(paths.nakamaConfig, 0o600); } catch {}
  void dirYaml;
  const secretsList = collectStrings(secrets);
  let child = null;
  let output = "";
  try {
    const mig = spawnSync(exe, ["migrate", "up", "--config", paths.nakamaConfig], {
      cwd: paths.nakamaDir, encoding: "utf8", timeout: 120000, windowsHide: true, maxBuffer: 16 * 1024 * 1024,
    });
    if (mig.status !== 0) fail(redact(`Nakama database migration failed (exit ${mig.status}): ${tail(`${mig.stdout || ""}\n${mig.stderr || ""}`.trim(), 2000)}`, secretsList));
    child = spawn(exe, ["--config", paths.nakamaConfig], { cwd: paths.nakamaDir, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], shell: false });
    const keep = () => { if (output.length > 24000) output = output.slice(-24000); };
    child.stdout.on("data", (d) => { output += d.toString("utf8"); keep(); });
    child.stderr.on("data", (d) => { output += d.toString("utf8"); keep(); });
    const health = await waitNakamaHealth(child, ports.nakamaHttp, output, NA_KAMA_TIMEOUT_MS);
    if (!health.ok) {
      await stopChild(child, 3000);
      fail(redact(`${health.why}: ${tail(output, 1800)}`, secretsList));
    }
    const entry = {
      type: "nakama", root, hash: paths.hash, child, http: ports.nakamaHttp, grpc: ports.nakamaGrpc,
      console: ports.nakamaConsole, consoleGrpc: ports.nakamaConsoleGrpc, pgPort: pg.port,
      version: tool.version || "3.42.0", secretsFile: paths.secrets, startedAt: new Date().toISOString(),
      pid: child.pid, get output() { return output; }, health: health.body,
    };
    startedServices.set(key, entry);
    return publicService(entry, { already_running: false });
  } catch (e) {
    if (child && child.exitCode === null) await stopChild(child, 3000);
    fail(e instanceof ToolError ? e.message : redact(e.message, secretsList));
  }
}

async function serviceStart(raw) {
  const input = assertObject(raw);
  onlyKeys(input, ["service", "project"]);
  const { service } = input;
  if (!["postgres", "redis", "nakama"].includes(service)) fail("service must be postgres, redis or nakama");
  const root = projectDir(input.project);
  const paths = servicePaths(root);
  const alloc = await allocationFor(root, paths);
  const secrets = loadSecrets(paths);
  const status = getStatus();
  if (service === "postgres") return await startPostgres(root, paths, alloc, secrets, status);
  if (service === "redis") return await startRedis(root, paths, alloc, secrets, status);
  return await startNakama(root, paths, alloc, secrets, status);
}
async function serviceStop(raw) {
  const input = assertObject(raw);
  onlyKeys(input, ["service", "project"]);
  const { service } = input;
  if (!["postgres", "redis", "nakama"].includes(service)) fail("service must be postgres, redis or nakama");
  const root = projectDir(input.project);
  const paths = servicePaths(root);
  const key = keyFor(paths.hash, service);
  const entry = startedServices.get(key);
  if (!entry) fail(`${service} for this project was not started by this server; refusing to stop it`);
  const secrets = loadSecrets(paths);
  const secretsList = collectStrings(secrets);
  if (service === "postgres") {
    if (startedServices.has(keyFor(paths.hash, "nakama"))) fail("Nakama for this project is still running; stop nakama first");
    try {
      const r = wslRun(["runuser", "-u", "gametools", "--", pathPosix.join(entry.bindir, "pg_ctl"), "-D", entry.data, "-m", "fast", "-w", "stop"], { timeoutMs: 30000 });
      if (r.status !== 0) fail(redact(`PostgreSQL did not stop cleanly: ${trimErr(r)}`, secretsList));
      if (!(await waitTcp(entry.port, false, 10000))) fail(`PostgreSQL stop returned but 127.0.0.1:${entry.port} still accepts connections`);
      startedServices.delete(key);
      return { ok: true, service, stopped: true, project: root, port: entry.port };
    } catch (e) { fail(e instanceof ToolError ? e.message : redact(e.message, secretsList)); }
  }
  if (service === "redis") {
    try {
      await redisCommand(entry.port, secrets.redisPassword, [["AUTH", secrets.redisPassword], ["SHUTDOWN", "NOSAVE"]]).catch(() => "");
      if (!(await waitTcp(entry.port, false, 8000))) {
        const pidText = (wslRun(["cat", `${entry.data}/redis.pid`]).stdout || "").trim();
        if (Number(pidText) === entry.pid && entry.pid > 1) wslRun(["kill", "-TERM", String(entry.pid)]);
        if (!(await waitTcp(entry.port, false, 5000))) fail(`Redis did not stop on 127.0.0.1:${entry.port}`);
      }
      startedServices.delete(key);
      return { ok: true, service, stopped: true, project: root, port: entry.port };
    } catch (e) { fail(redact(e.message, secretsList)); }
  }
  try {
    const stopped = await stopChild(entry.child, 10000);
    if (!stopped) fail("Nakama did not exit after termination was requested");
    startedServices.delete(key);
    return { ok: true, service, stopped: true, project: root, ports: [entry.http, entry.grpc, entry.console, entry.consoleGrpc] };
  } catch (e) { fail(e instanceof ToolError ? e.message : redact(e.message, secretsList)); }
}

// ----------------------------------------------------------------------------------------------------
// MCP tool definitions.
// ----------------------------------------------------------------------------------------------------
const TOOLS = [
  {
    name: "tools_status",
    description: "List every tool in the gametools catalogue: installed or missing, version, path, licence and what it does. Read-only and never uses the network. For postgres and redis the catalogue looks inside WSL Ubuntu first.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "tools_ensure",
    description: "Make catalogue tools ready: look first, then install only the missing listed free tools pinned to one version and official SHA-256, without asking again. Returns the catalogue JSON with paths. Refuses unknown ids, paid Aseprite (use it only when already installed; LibreSprite is the free alternative), look-only Git, and tools needing an agreement or administrator rights. A second call for a ready tool downloads nothing.",
    inputSchema: {
      type: "object",
      properties: { ids: { type: "array", minItems: 1, maxItems: 12, items: { type: "string", minLength: 1, maxLength: 40 }, description: "Explicit catalogue ids, for example [\"krita\"] or [\"nakama\"]." } },
      required: ["ids"], additionalProperties: false,
    },
  },
  {
    name: "tool_run",
    description: "Run one fixed game-tool job for a project. Arguments are an argv list, never a shell string. File arguments must live inside the project or an installed skill folder. Jobs that may write into the project first take a git restore point under refs/gametools, so such a project must be a git repository; the owner's branch and index are never changed. A missing free listed tool is installed on first need through the catalogue. Jobs: godot_import (args []); godot_headless (args are user args after --; frames default 60, 1..100000); godot_export (args [preset, output]); blender_script (args [scriptFile, ...scriptArgs]); krita_export, libresprite_export, aseprite_export (args [inputFile, outputFile]); audacity_open (args optional [audioFile]; opens GUI and returns a pid).",
    inputSchema: {
      type: "object",
      properties: {
        job: { type: "string", enum: Object.keys(JOBS) },
        project: { type: "string", description: "Existing project directory. Relative file args resolve inside it." },
        args: { type: "array", maxItems: 32, items: { type: "string", maxLength: 4096 }, description: "Job-specific argv items; see the tool description." },
        frames: { type: "integer", minimum: 1, maximum: 100000, description: "godot_headless only: --quit-after frame budget." },
        timeout_ms: { type: "integer", minimum: 100, maximum: MAX_TIMEOUT_MS, description: "Time limit for this job, default 120000 ms." },
      },
      required: ["job", "project"], additionalProperties: false,
    },
  },
  {
    name: "project_snapshot",
    description: "Create a restore point of a git project, including tracked changes and untracked non-ignored files, stored as a git commit under refs/gametools/snapshots/. Uses its own index file and never touches the owner's branch, index or commits. Returns the ref and commit hash.",
    inputSchema: {
      type: "object", properties: { project: { type: "string" }, message: { type: "string", maxLength: 200 } },
      required: ["project"], additionalProperties: false,
    },
  },
  {
    name: "project_restore_copy",
    description: "Extract a restore point (a ref returned by project_snapshot) into a NEW folder outside the project. Refuses an existing destination and never writes over the project.",
    inputSchema: {
      type: "object", properties: { project: { type: "string" }, ref: { type: "string" }, destination: { type: "string" } },
      required: ["project", "ref", "destination"], additionalProperties: false,
    },
  },
  {
    name: "service_start",
    description: "Start postgres, redis or nakama for one project on 127.0.0.1 only, in its own folder with its own ports and generated passwords per project. A missing free Nakama is installed through the catalogue. Start postgres before nakama. Passwords live in a private file outside git and are never printed. Only services started by this server process can be stopped by service_stop.",
    inputSchema: {
      type: "object", properties: { service: { type: "string", enum: ["postgres", "redis", "nakama"] }, project: { type: "string" } },
      required: ["service", "project"], additionalProperties: false,
    },
  },
  {
    name: "service_stop",
    description: "Stop a postgres, redis or nakama service for a project, but only when this server process started it. Refuses to stop unrelated processes. Stop nakama before postgres.",
    inputSchema: {
      type: "object", properties: { service: { type: "string", enum: ["postgres", "redis", "nakama"] }, project: { type: "string" } },
      required: ["service", "project"], additionalProperties: false,
    },
  },
];
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

async function callTool(name, rawArgs) {
  const args = rawArgs === undefined ? {} : rawArgs;
  if (name === "tools_status") {
    const st = getStatus();
    return { root: st.root, ready: st.tools.filter((t) => t.ready).length, missing: st.tools.filter((t) => !t.ready).length, tools: st.tools };
  }
  if (name === "tools_ensure") {
    const a = assertObject(args); onlyKeys(a, ["ids"]);
    if (!Array.isArray(a.ids) || a.ids.length === 0) fail("ids must be a non-empty array of catalogue ids");
    if (a.ids.length > 12) fail("ids has too many items (12 maximum)");
    const ids = [...new Set(a.ids)];
    for (const id of ids) {
      if (typeof id !== "string" || !/^[a-z][a-z0-9-]{0,39}$/.test(id)) fail(`invalid catalogue id "${String(id)}"`);
    }
    const status = getStatus();
    const known = new Set(status.tools.map((t) => t.id));
    for (const id of ids) if (!known.has(id)) fail(`unknown catalogue id "${id}"; known: ${[...known].join(", ")}`);
    const r = runCatalogue(["ensure", ...ids, "--yes", "--json"], MAX_TIMEOUT_MS - 20000);
    if (r.status !== 0) {
      const out = r.json || { ok: false, requested: ids, error: tail(r.stderr || r.stdout, 1500) || `exit ${r.status}` };
      return { __isError: true, value: out };
    }
    if (!r.json || r.json.ok !== true) fail(`catalogue ensure returned no usable JSON: ${tail(r.stderr || r.stdout, 1200)}`);
    return r.json;
  }
  if (name === "tool_run") return await toolRun(args);
  if (name === "project_snapshot") {
    const a = assertObject(args); onlyKeys(a, ["project", "message"]);
    return snapshotProject(a.project, a.message);
  }
  if (name === "project_restore_copy") return restoreCopy(args);
  if (name === "service_start") return await serviceStart(args);
  if (name === "service_stop") return await serviceStop(args);
  fail(`unknown tool "${name}"`);
}

// ----------------------------------------------------------------------------------------------------
// JSON-RPC over newline-delimited stdin/stdout.
// ----------------------------------------------------------------------------------------------------
function send(message) { process.stdout.write(JSON.stringify(message) + "\n"); }
function reply(id, result) { send({ jsonrpc: "2.0", id, result }); }
function rpcFail(id, code, message) { send({ jsonrpc: "2.0", id, error: { code, message } }); }

async function handle(msg) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) { rpcFail(null, -32600, "invalid request"); return; }
  const { id, method, params } = msg;
  if (typeof method !== "string") { if (id !== undefined) rpcFail(id, -32600, "invalid request"); return; }
  if (method === "initialize") {
    reply(id, {
      protocolVersion: (params && params.protocolVersion) || "2024-11-05",
      capabilities: { tools: {} },
      serverInfo: { name: "gametools", version: VERSION },
      instructions: "gametools finds or installs free pinned game tools, runs fixed game-tool jobs with restore points, and starts localhost-only postgres, redis or nakama services per project. Use tools_status first; passwords are never returned.",
    });
    return;
  }
  if (method === "notifications/initialized" || method === "initialized" || method.startsWith("notifications/")) return;
  if (method === "ping") { if (id !== undefined) reply(id, {}); return; }
  if (method === "tools/list") { reply(id, { tools: TOOLS }); return; }
  if (method === "tools/call") {
    const name = params && params.name;
    if (!TOOL_NAMES.has(name)) { rpcFail(id, -32602, `unknown tool "${String(name)}"`); return; }
    try {
      const out = await callTool(name, params && params.arguments);
      if (out && out.__isError) reply(id, { content: [{ type: "text", text: JSON.stringify(out.value, null, 2) }], isError: true });
      else reply(id, { content: [{ type: "text", text: JSON.stringify(out, null, 2) }], isError: false });
    } catch (e) {
      const message = e instanceof ToolError ? e.message : `gametools error: ${e.message}`;
      reply(id, { content: [{ type: "text", text: JSON.stringify({ ok: false, error: message }, null, 2) }], isError: true });
    }
    return;
  }
  if (id !== undefined) rpcFail(id, -32601, `method not found: ${method}`);
}

let buffer = "";
let pending = Promise.resolve();
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); }
    catch (e) { send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: `parse error: ${e.message}` } }); continue; }
    pending = pending.then(() => handle(msg)).catch((e) => {
      if (msg && msg.id !== undefined) rpcFail(msg.id, -32603, `internal error: ${e.message}`);
    });
  }
});
process.stdin.on("end", () => { pending.finally(() => process.exit(0)); });
