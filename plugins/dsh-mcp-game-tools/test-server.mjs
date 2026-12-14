#!/usr/bin/env node
// Tests the gametools MCP server through its real JSON-RPC stdio interface.
//   node test-server.mjs          no-network unit/integration checks (temp state under RUN/tmp)
//   node test-server.mjs --real   real download + Godot/Blender jobs + PostgreSQL/Nakama services; transcript in RUN/raw
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER = join(HERE, "server.mjs");
const RUN = resolve(HERE, "..", "..");
const TMP = join(RUN, "tmp");
const RAW = join(RUN, "raw");
const REAL = process.argv.includes("--real");
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const sha = (buf) => createHash("sha256").update(buf).digest("hex");

class RpcClient {
  constructor(env = {}) {
    this.transcript = [];
    this.responses = [];
    this.stderr = "";
    this.nextId = 1;
    this.waiting = new Map();
    this.child = spawn(process.execPath, [SERVER], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    let buf = "";
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
        if (!line) continue;
        let msg; try { msg = JSON.parse(line); } catch { this.stderr += `\nNON-JSON STDOUT: ${line}`; continue; }
        this.transcript.push({ dir: "in", at: new Date().toISOString(), msg });
        this.responses.push(msg);
        if (msg.id !== undefined && this.waiting.has(msg.id)) {
          const w = this.waiting.get(msg.id); this.waiting.delete(msg.id); clearTimeout(w.timer); w.resolve(msg);
        }
      }
    });
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (d) => { this.stderr += d; });
    this.exited = new Promise((done) => this.child.once("exit", (code, signal) => done({ code, signal })));
  }
  write(obj) {
    this.transcript.push({ dir: "out", at: new Date().toISOString(), msg: obj });
    this.child.stdin.write(JSON.stringify(obj) + "\n");
  }
  notify(method, params) { this.write({ jsonrpc: "2.0", method, ...(params === undefined ? {} : { params }) }); }
  request(method, params, timeoutMs = 30000) {
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`timeout waiting for ${method} id=${id}; stderr=${this.stderr.slice(-1000)}`)); }, timeoutMs);
      this.waiting.set(id, { resolve: resolvePromise, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
    });
  }
  async init() {
    const r = await this.request("initialize", { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "gametools-test", version: "1.0.0" } });
    this.notify("notifications/initialized", {});
    return r;
  }
  async call(name, args = {}, timeoutMs = 30000) {
    const msg = await this.request("tools/call", { name, arguments: args }, timeoutMs);
    if (msg.error) return { rpcError: msg.error, isError: true, data: null, text: msg.error.message };
    const text = msg.result?.content?.map((c) => c.text || "").join("\n") || "";
    let data = null; try { data = JSON.parse(text); } catch {}
    return { rpcError: null, isError: !!msg.result?.isError, data, text };
  }
  async close() {
    this.child.stdin.end();
    const result = await Promise.race([this.exited, new Promise((done) => setTimeout(() => done({ code: "still-running" }), 5000))]);
    if (result.code === "still-running") this.child.kill();
    return result;
  }
}

function git(args, cwd) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  return { code: r.status, out: (r.stdout || "") + (r.stderr || "") };
}
function gitOk(args, cwd) {
  const r = git(args, cwd);
  if (r.code !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.out}`);
  return r.out.trim();
}
function initProject(dir) {
  mkdirSync(dir, { recursive: true });
  gitOk(["init", "-q"], dir);
  gitOk(["config", "user.name", "Gametools Test"], dir);
  gitOk(["config", "user.email", "gametools-test@localhost"], dir);
  writeFileSync(join(dir, ".gitignore"), "ignored.local\n.godot/\n__pycache__/\n*.blend1\n");
  writeFileSync(join(dir, "notes.txt"), "before snapshot\n");
  writeFileSync(join(dir, "untracked.txt"), "untracked but not ignored\n");
  writeFileSync(join(dir, "ignored.local"), "must not enter a restore point\n");
  gitOk(["add", ".gitignore", "notes.txt"], dir);
  gitOk(["commit", "-q", "-m", "fixture base"], dir);
}

async function runUnit() {
  mkdirSync(TMP, { recursive: true });
  const work = join(TMP, `server-unit-${process.pid}-${stamp}`);
  const project = join(work, "project");
  mkdirSync(work, { recursive: true });
  let pass = 0, bad = 0;
  const check = (name, ok, detail = "") => { if (ok) pass++; else bad++; console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : detail ? `\n     ${String(detail).slice(0, 600)}` : ""}`); };
  initProject(project);
  const indexBefore = sha(readFileSync(join(project, ".git", "index")));
  const statusBefore = gitOk(["status", "--porcelain"], project);
  const branchBefore = gitOk(["symbolic-ref", "HEAD"], project);
  const headBefore = gitOk(["rev-parse", "HEAD"], project);
  const c = new RpcClient({ GAMETOOLS_SERVICES_ROOT: join(work, "services") });
  try {
    const init = await c.init();
    check("initialize names gametools and echoes protocol", init.result?.serverInfo?.name === "gametools" && init.result?.protocolVersion === "2024-11-05" && !!init.result?.capabilities?.tools, JSON.stringify(init));
    const ping = await c.request("ping", {});
    check("ping returns an empty result", ping.result && Object.keys(ping.result).length === 0, JSON.stringify(ping));
    const listed = await c.request("tools/list", {});
    const names = (listed.result?.tools || []).map((t) => t.name);
    const expectedNames = ["tools_status", "tools_ensure", "tool_run", "project_snapshot", "project_restore_copy", "service_start", "service_stop"];
    check("tools/list exposes exactly the seven fixed tools", JSON.stringify(names) === JSON.stringify(expectedNames), JSON.stringify(names));
    check("every advertised tool has an object schema", (listed.result?.tools || []).every((t) => t.inputSchema?.type === "object" && t.description?.length > 20));

    const status = await c.call("tools_status", {}, 240000);
    const ids = (status.data?.tools || []).map((t) => t.id);
    const expectedIds = ["godot", "godot-templates", "blender", "kaykit-adventurers", "krita", "libresprite", "aseprite", "audacity", "nakama", "postgres", "redis", "git"];
    check("tools_status returns the single catalogue with all twelve ids", !status.isError && expectedIds.every((id) => ids.includes(id)), status.text);
    const metaOk = (status.data?.tools || []).every((t) => typeof t.what === "string" && typeof t.licence === "string" && typeof t.paid === "boolean" && typeof t.installable === "boolean" && typeof t.open_source === "boolean" && typeof t.ready === "boolean");
    check("catalogue entries expose licence, open-source, paid and installable facts", metaOk, status.text.slice(0, 1500));
    const aseprite = (status.data?.tools || []).find((t) => t.id === "aseprite");
    check("Aseprite is marked proprietary/paid and never auto-installable", aseprite && aseprite.paid === true && aseprite.open_source === false && aseprite.installable === false, JSON.stringify(aseprite));

    const ase = await c.call("tools_ensure", { ids: ["aseprite"] }, 60000);
    check("tools_ensure refuses missing paid Aseprite and offers LibreSprite without network", ase.isError && /paid|libresprite/i.test(ase.text) && !/INSTALL\s+aseprite/i.test(ase.text), ase.text);
    const unknown = await c.call("tools_ensure", { ids: ["unity"] });
    check("tools_ensure refuses an unknown id before calling the catalogue", unknown.isError && /unknown catalogue id/i.test(unknown.text), unknown.text);
    const badShape = await c.call("tools_ensure", { ids: ["krita"], shell: "rm -rf" });
    check("tools_ensure rejects unknown arguments", badShape.isError && /unknown argument/i.test(badShape.text), badShape.text);

    const snap = await c.call("project_snapshot", { project, message: "unit restore point" });
    check("project_snapshot returns a ref and commit under refs/gametools", !snap.isError && /^refs\/gametools\/snapshots\//.test(snap.data?.ref) && /^[0-9a-f]{40}$/.test(snap.data?.commit), snap.text);
    const indexAfter = sha(readFileSync(join(project, ".git", "index")));
    check("snapshot leaves the owner's index bytes unchanged", indexBefore === indexAfter);
    check("snapshot leaves HEAD, branch and git status unchanged", headBefore === gitOk(["rev-parse", "HEAD"], project) && branchBefore === gitOk(["symbolic-ref", "HEAD"], project) && statusBefore === gitOk(["status", "--porcelain"], project));
    const shown = gitOk(["show", `${snap.data.ref}:untracked.txt`], project);
    check("snapshot includes untracked non-ignored files", shown === "untracked but not ignored");
    check("snapshot excludes ignored files", git(["cat-file", "-e", `${snap.data.ref}:ignored.local`], project).code !== 0);
    check("snapshot object is reachable under refs/gametools", gitOk(["rev-parse", "--verify", snap.data.ref], project) === snap.data.commit);

    writeFileSync(join(project, "notes.txt"), "changed after snapshot\n");
    const dest = join(work, "restored-copy");
    const restored = await c.call("project_restore_copy", { project, ref: snap.data.ref, destination: dest });
    check("project_restore_copy extracts into a NEW folder", !restored.isError && existsSync(join(dest, "notes.txt")) && readFileSync(join(dest, "notes.txt"), "utf8") === "before snapshot\n", restored.text);
    check("project_restore_copy does not overwrite the live project", readFileSync(join(project, "notes.txt"), "utf8") === "changed after snapshot\n");
    check("restored copy includes untracked snapshot files and not ignored ones", existsSync(join(dest, "untracked.txt")) && !existsSync(join(dest, "ignored.local")));
    const again = await c.call("project_restore_copy", { project, ref: snap.data.ref, destination: dest });
    check("project_restore_copy refuses an existing destination", again.isError && /already exists/i.test(again.text), again.text);
    const inside = join(project, "restore-inside");
    const insideAttempt = await c.call("project_restore_copy", { project, ref: snap.data.ref, destination: inside });
    check("project_restore_copy refuses a folder inside the project and creates nothing", insideAttempt.isError && /outside the project/i.test(insideAttempt.text) && !existsSync(inside), insideAttempt.text);
    const badRef = await c.call("project_restore_copy", { project, ref: "HEAD", destination: join(work, "bad-ref-copy") });
    check("project_restore_copy only accepts refs/gametools restore points", badRef.isError && /refs\/gametools/i.test(badRef.text), badRef.text);

    const outward = await c.call("tool_run", { job: "blender_script", project, args: ["C:/Windows/System32/drivers/etc/hosts"] });
    check("tool_run refuses a script outside the project or a skill folder", outward.isError && /inside the project or an installed skill folder/i.test(outward.text), outward.text);
    const escape = await c.call("tool_run", { job: "godot_export", project, args: ["Windows", "../escape.exe"] });
    check("tool_run refuses an export output that escapes the project", escape.isError && /output must be inside the project/i.test(escape.text), escape.text);
    const badArgs = await c.call("tool_run", { job: "godot_import", project, args: ["--path", "C:/Windows"] });
    check("tool_run refuses arguments a fixed job does not take", badArgs.isError && /takes no args/i.test(badArgs.text), badArgs.text);
    const badJob = await c.call("tool_run", { job: "run_anything", project });
    check("tool_run refuses unknown jobs (no free shell)", badJob.isError && /job must be one of/i.test(badJob.text), badJob.text);
    const noFrames = await c.call("tool_run", { job: "blender_script", project, args: ["notes.txt"], frames: 5 });
    check("tool_run rejects frames on a non-Godot job", noFrames.isError && /frames is only valid/i.test(noFrames.text), noFrames.text);
    const optEscape = await c.call("tool_run", { job: "blender_script", project, args: ["notes.txt", "--output=../escape.txt"] });
    check("tool_run validates path-like values attached to script options", optEscape.isError && /args\[1\] must be inside the project/i.test(optEscape.text), optEscape.text);
    const nonGit = join(work, "not-a-repo"); mkdirSync(nonGit); writeFileSync(join(nonGit, "a.txt"), "x");
    const nonGitSnap = await c.call("project_snapshot", { project: nonGit });
    check("project_snapshot refuses a non-git project", nonGitSnap.isError && /not a git repository/i.test(nonGitSnap.text), nonGitSnap.text);

    const stopUntracked = await c.call("service_stop", { service: "postgres", project });
    check("service_stop refuses a service this server did not start", stopUntracked.isError && /not started by this server/i.test(stopUntracked.text), stopUntracked.text);
    const badService = await c.call("service_start", { service: "mysql", project });
    check("service_start only accepts postgres, redis or nakama", badService.isError && /postgres, redis or nakama/i.test(badService.text), badService.text);
    const nakamaFirst = await c.call("service_start", { service: "nakama", project });
    check("service_start nakama refuses to run without this server's project postgres", nakamaFirst.isError && /start the postgres service/i.test(nakamaFirst.text), nakamaFirst.text);

    const unknownMethod = await c.request("no/such/method", {});
    check("unknown JSON-RPC methods return -32601", unknownMethod.error?.code === -32601, JSON.stringify(unknownMethod));
    const unknownTool = await c.call("run_shell", { command: "whoami" });
    check("unknown tool names are rejected with -32602", unknownTool.rpcError?.code === -32602, JSON.stringify(unknownTool));
    check("no protocol corruption or stray stderr", c.stderr.trim() === "", c.stderr);
  } finally {
    await c.close();
    rmSync(work, { recursive: true, force: true });
  }
  console.log(`SERVER CASES ${pass + bad} | BAD ${bad}`);
  process.exit(bad ? 1 : 0);
}

async function runReal() {
  mkdirSync(TMP, { recursive: true }); mkdirSync(RAW, { recursive: true });
  const project = join(TMP, "server-real-project");
  if (!project.startsWith(TMP) || !project.endsWith("server-real-project")) throw new Error("unsafe real fixture path");
  if (existsSync(project)) rmSync(project, { recursive: true, force: true });
  mkdirSync(project, { recursive: true });
  writeFileSync(join(project, ".gitignore"), ".godot/\n__pycache__/\n*.blend1\n");
  writeFileSync(join(project, "project.godot"), [
    "config_version=5",
    "",
    "[application]",
    "config/name=\"GametoolsMcpProbe\"",
    "run/main_scene=\"res://main.tscn\"",
    "",
    "[display]",
    "window/size/viewport_width=320",
    "window/size/viewport_height=180",
    "",
    "[rendering]",
    "renderer/rendering_method=\"gl_compatibility\"",
    "",
  ].join("\n"));
  writeFileSync(join(project, "main.tscn"), [
    "[gd_scene load_steps=2 format=3]",
    "",
    "[ext_resource type=\"Script\" path=\"res://main.gd\" id=\"1\"]",
    "",
    "[node name=\"Main\" type=\"Node2D\"]",
    "script = ExtResource(\"1\")",
    "",
  ].join("\n"));
  writeFileSync(join(project, "main.gd"), [
    "extends Node2D",
    "",
    "func _ready() -> void:",
    "\tprint(\"GAMETOOLS_GODOT_HEADLESS_OK\")",
    "\tget_tree().quit()",
    "",
  ].join("\n"));
  writeFileSync(join(project, "blender_probe.py"), [
    "import bpy",
    "import os",
    "out = os.path.join(os.path.dirname(os.path.abspath(__file__)), \"blender-probe.txt\")",
    "with open(out, \"w\", encoding=\"utf-8\") as f:",
    "    f.write(\"GAMETOOLS_BLENDER_OK \" + bpy.app.version_string + \"\\n\")",
    "print(\"GAMETOOLS_BLENDER_STDOUT_OK\")",
    "",
  ].join("\n"));
  gitOk(["init", "-q"], project);
  gitOk(["config", "user.name", "Gametools Test"], project);
  gitOk(["config", "user.email", "gametools-test@localhost"], project);
  gitOk(["add", "."], project);
  gitOk(["commit", "-q", "-m", "real probe project"], project);

  const c = new RpcClient();
  let pass = 0, bad = 0;
  const rows = [];
  const check = (name, ok, detail = "") => {
    if (ok) pass++; else bad++;
    rows.push({ name, ok, detail: String(detail || "").slice(0, 3000) });
    console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : detail ? `\n     ${String(detail).slice(0, 3000)}` : ""}`);
  };
  let pgStarted = false, nakamaStarted = false;
  let secretsFile = null;
  try {
    const init = await c.init();
    check("initialize over real JSON-RPC", init.result?.serverInfo?.name === "gametools", JSON.stringify(init));
    const listed = await c.request("tools/list", {});
    check("tools/list over real JSON-RPC returns seven tools", listed.result?.tools?.length === 7, JSON.stringify(listed).slice(0, 1000));

    const st = await c.call("tools_status", {}, 240000);
    const tools = st.data?.tools || [];
    const kritaBefore = tools.find((t) => t.id === "krita");
    check("tools_status works through JSON-RPC and shows installed/missing facts", !st.isError && tools.length === 12 && tools.some((t) => t.ready) && tools.some((t) => !t.ready), st.text.slice(0, 1500));
    console.log(`     tools_status: ready=${st.data?.ready} missing=${st.data?.missing}; krita ready before=${kritaBefore?.ready}`);

    const t0 = Date.now();
    const first = await c.call("tools_ensure", { ids: ["krita"] }, 880000);
    const firstSeconds = Math.round((Date.now() - t0) / 1000);
    const firstInstalled = (first.data?.installed || []).some((x) => x.id === "krita");
    check("tools_ensure krita first call succeeds", !first.isError && first.data?.ok === true && (firstInstalled || kritaBefore?.ready === true), first.text.slice(0, 2500));
    if (kritaBefore && !kritaBefore.ready) check("tools_ensure krita first call was a real download/install", firstInstalled, first.text.slice(0, 2500));
    console.log(`     krita first ensure: ${firstSeconds}s, installed=${firstInstalled}`);
    const t1 = Date.now();
    const second = await c.call("tools_ensure", { ids: ["krita"] }, 120000);
    const secondSeconds = Math.round((Date.now() - t1) / 1000);
    const skippedKrita = (second.data?.skipped || []).some((x) => x.id === "krita");
    const secondInstalled = (second.data?.installed || []).length;
    check("tools_ensure krita second call downloads nothing", !second.isError && second.data?.ok === true && skippedKrita && secondInstalled === 0, second.text.slice(0, 2000));
    console.log(`     krita second ensure: ${secondSeconds}s, installed=${secondInstalled}, skipped=${skippedKrita}`);
    const krita = (second.data?.skipped || []).find((x) => x.id === "krita");
    check("tools_ensure returns a real installed Krita executable path", krita && typeof krita.path === "string" && existsSync(krita.path), JSON.stringify(krita));

    const godot = await c.call("tool_run", { job: "godot_headless", project, frames: 30, timeout_ms: 120000 }, 150000);
    check("tool_run Godot headless exits 0 and runs the project script", !godot.isError && godot.data?.ok === true && godot.data?.exit_code === 0 && String(godot.data?.stdout).includes("GAMETOOLS_GODOT_HEADLESS_OK"), godot.text.slice(0, 3000));
    check("Godot job took a restore point under refs/gametools first", /^refs\/gametools\/snapshots\//.test(godot.data?.snapshot?.ref || "") && gitOk(["rev-parse", "--verify", godot.data.snapshot.ref], project) === godot.data.snapshot.commit, JSON.stringify(godot.data?.snapshot));

    const blender = await c.call("tool_run", { job: "blender_script", project, args: ["blender_probe.py"], timeout_ms: 180000 }, 200000);
    const blendFile = join(project, "blender-probe.txt");
    check("tool_run Blender script exits 0 and prints its marker", !blender.isError && blender.data?.ok === true && blender.data?.exit_code === 0 && String(blender.data?.stdout).includes("GAMETOOLS_BLENDER_STDOUT_OK"), blender.text.slice(0, 3500));
    check("Blender script wrote its real output inside the project", existsSync(blendFile) && /GAMETOOLS_BLENDER_OK/.test(readFileSync(blendFile, "utf8")), existsSync(blendFile) ? readFileSync(blendFile, "utf8") : "missing");
    check("Blender job took its own restore point first", /^refs\/gametools\/snapshots\//.test(blender.data?.snapshot?.ref || "") && blender.data?.snapshot?.ref !== godot.data?.snapshot?.ref, JSON.stringify(blender.data?.snapshot));
    const refs = gitOk(["for-each-ref", "--format=%(refname)", "refs/gametools"], project).split(/\r?\n/).filter(Boolean);
    check("both restore points are real refs and the project branch was not committed to", refs.length >= 2 && gitOk(["rev-list", "--count", "HEAD"], project) === "1", `refs=${refs.length} headCount=${gitOk(["rev-list", "--count", "HEAD"], project)}`);

    const pg = await c.call("service_start", { service: "postgres", project }, 120000);
    pgStarted = !pg.isError && pg.data?.ok === true;
    check("service_start postgres succeeds on 127.0.0.1 only", pgStarted && pg.data?.host === "127.0.0.1" && Number.isInteger(pg.data?.port) && existsSync(pg.data?.password_file || ""), pg.text.slice(0, 2500));
    if (pgStarted) { secretsFile = pg.data.password_file; console.log(`     postgres: 127.0.0.1:${pg.data.port}, data_dir=${pg.data.data_dir}`); }

    const na = pgStarted ? await c.call("service_start", { service: "nakama", project }, 880000) : { isError: true, text: "skipped because postgres failed", data: null };
    nakamaStarted = !na.isError && na.data?.ok === true;
    check("service_start nakama (installing it when missing) reaches its health check", nakamaStarted && na.data?.host === "127.0.0.1" && typeof na.data?.api_url === "string", na.text.slice(0, 4000));
    if (nakamaStarted) {
      secretsFile = na.data.secrets_file || secretsFile;
      let health = null;
      try { const r = await fetch(`${na.data.api_url}/healthcheck`, { signal: AbortSignal.timeout(3000) }); health = { status: r.status, body: (await r.text()).slice(0, 200) }; } catch (e) { health = { error: e.message }; }
      check("Nakama HTTP endpoint answers on its localhost port", health.status === 200, JSON.stringify(health));
      console.log(`     nakama: ${na.data.api_url}, grpc=${na.data.grpc_port}, console=${na.data.console_url}, health=${JSON.stringify(health)}`);
    }

    if (secretsFile && existsSync(secretsFile)) {
      const secretDoc = JSON.parse(readFileSync(secretsFile, "utf8"));
      const values = [];
      // consoleUsername is intentionally public ("gametools"); only passwords and keys are secret.
      const secretKeys = new Set(["postgresPassword", "redisPassword", "socketServerKey", "sessionEncryptionKey", "refreshEncryptionKey", "runtimeHttpKey", "consolePassword"]);
      const walk = (v, key) => {
        if (typeof v === "string") { if (secretKeys.has(key)) values.push(v); }
        else if (v && typeof v === "object") for (const [k, child] of Object.entries(v)) walk(child, k);
      };
      walk(secretDoc, "");
      const protocolText = JSON.stringify(c.responses);
      const leaked = values.filter((v) => v.length >= 8 && protocolText.includes(v));
      check("generated service passwords and keys never appear in any JSON-RPC response", values.length >= 7 && leaked.length === 0, `secret values=${values.length}, leaked=${leaked.length}`);
      check("passwords live in a file outside the git project", !resolve(secretsFile).toLowerCase().startsWith(resolve(project).toLowerCase() + "\\"), secretsFile);
    } else check("service secrets file exists outside git", false, String(secretsFile));

    if (nakamaStarted) {
      const stopNa = await c.call("service_stop", { service: "nakama", project }, 30000);
      check("service_stop stops the Nakama process this server started", !stopNa.isError && stopNa.data?.stopped === true, stopNa.text);
      if (!stopNa.isError) nakamaStarted = false;
    }
    if (pgStarted) {
      const stopPg = await c.call("service_stop", { service: "postgres", project }, 60000);
      check("service_stop stops the PostgreSQL process this server started", !stopPg.isError && stopPg.data?.stopped === true, stopPg.text);
      if (!stopPg.isError) pgStarted = false;
    }
  } catch (e) {
    check("real integration completed without an uncaught exception", false, e.message);
  } finally {
    if (nakamaStarted) { const r = await c.call("service_stop", { service: "nakama", project }, 30000).catch(() => null); console.log(`cleanup nakama: ${r ? r.text.slice(0, 300) : "failed"}`); }
    if (pgStarted) { const r = await c.call("service_stop", { service: "postgres", project }, 60000).catch(() => null); console.log(`cleanup postgres: ${r ? r.text.slice(0, 300) : "failed"}`); }
    const exit = await c.close();
    check("server exits cleanly when stdin closes", exit.code === 0, JSON.stringify(exit));
    check("server wrote nothing to stderr during real calls", c.stderr.trim() === "", c.stderr.slice(-2000));
    const transcriptFile = join(RAW, `${stamp}-server-real-transcript.jsonl`);
    writeFileSync(transcriptFile, c.transcript.map((e) => JSON.stringify(e)).join("\n") + "\n");
    const resultFile = join(RAW, `${stamp}-server-real-result.json`);
    writeFileSync(resultFile, JSON.stringify({ at: new Date().toISOString(), pass, bad, rows, transcript: transcriptFile }, null, 2) + "\n");
    console.log(`transcript=${transcriptFile}`);
    console.log(`result=${resultFile}`);
    console.log(`SERVER REAL CASES ${pass + bad} | BAD ${bad}`);
    process.exit(bad ? 1 : 0);
  }
}

if (REAL) await runReal(); else await runUnit();
