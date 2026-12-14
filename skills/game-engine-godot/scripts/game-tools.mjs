#!/usr/bin/env node
// What game tools does this computer already have? Looks first, downloads last.
//
//   node game-tools.mjs status [--json]          look only; never touches the network
//   node game-tools.mjs ensure <id ...|all>      list what is missing (file, source, size); downloads nothing
//   node game-tools.mjs ensure <id ...|all> --yes   download only what is missing, verify, install, record
//   node game-tools.mjs path <id>                print one tool's path, for use in another command
//
// Ids: godot, godot-templates, blender, kaykit-adventurers.
// Root: --root <dir>, else GAME_TOOLS_ROOT, else <home>/GameTools.
// Exit: 0 everything asked for is ready, 1 a download or install failed, 2 usage error, 3 something is missing.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const WIN = process.platform === "win32";
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const usage = (m) => { console.error(`usage error: ${m}\n  node game-tools.mjs status [--json] | ensure <id ...|all> [--yes] | path <id>   [--root <dir>]`); process.exit(2); };
const ROOT = resolve(value("--root") || process.env.GAME_TOOLS_ROOT || join(homedir(), "GameTools"));
const CACHE = join(ROOT, "_downloads");
const RECORD = join(ROOT, "tools.json");

const GODOT = "4.8";
const BLENDER = "5.3.1";
const KAYKIT = "672074b73ba276876a19e8816ecdc5241817ab47";
const gh = (v, f) => `https://github.com/godotengine/godot/releases/download/${v}-stable/${f}`;

const ls = (d) => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const subdirs = (d) => ls(d).filter((e) => e.isDirectory()).map((e) => join(d, e.name));
const run = (exe, args, ms = 60000) => spawnSync(exe, args, { encoding: "utf8", timeout: ms, windowsHide: true });

// ---- where a tool can already be -------------------------------------------------------------------
/** Every executable on PATH whose file name matches. */
function onPath(re) {
  const out = [];
  for (const d of (process.env.PATH || "").split(delimiter).filter(Boolean)) for (const e of ls(d)) if (!e.isDirectory() && re.test(e.name)) out.push(join(d, e.name));
  return out;
}
/** Install folders Windows records for a program, machine-wide and per user. */
let uninstall;
function registered(re) {
  if (!WIN) return [];
  if (!uninstall) {
    uninstall = [];
    for (const hive of ["HKLM\\SOFTWARE", "HKLM\\SOFTWARE\\WOW6432Node", "HKCU\\SOFTWARE"]) {
      const r = run("reg.exe", ["query", `${hive}\\Microsoft\\Windows\\CurrentVersion\\Uninstall`, "/s"]);
      let cur = {};
      for (const line of `${r.stdout || ""}\nHKEY_END`.split(/\r?\n/)) {
        if (/^HKEY_/.test(line)) { if (cur.name) uninstall.push(cur); cur = {}; continue; }
        const m = line.match(/^\s+(DisplayName|InstallLocation|DisplayIcon)\s+REG_\w+\s+(.+)$/);
        if (m) cur[{ DisplayName: "name", InstallLocation: "dir", DisplayIcon: "icon" }[m[1]]] = m[2].trim().replace(/^"|"$/g, "");
      }
    }
  }
  return uninstall.filter((u) => re.test(u.name)).map((u) => u.dir || (u.icon ? dirname(u.icon.replace(/,\d+$/, "")) : "")).filter(Boolean);
}
function steamGames() {
  const roots = WIN ? [join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Steam")] : [join(homedir(), ".steam/steam"), join(homedir(), "Library/Application Support/Steam")];
  const libs = new Set(roots);
  for (const r of roots) try { for (const m of readFileSync(join(r, "steamapps/libraryfolders.vdf"), "utf8").matchAll(/"path"\s+"([^"]+)"/g)) libs.add(m[1].replace(/\\\\/g, "\\")); } catch {}
  return [...libs].map((l) => join(l, "steamapps", "common"));
}
const programDirs = () => (WIN ? [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], join(process.env.LOCALAPPDATA || "", "Programs"), join(process.env.LOCALAPPDATA || "", "Microsoft/WinGet/Packages"), join(homedir(), "scoop/apps"), "C:\\ProgramData\\chocolatey\\lib"] : ["/Applications", "/opt", "/usr/local"]).filter(Boolean);
/** Files matching re under dir, at most depth folders down. */
function filesUnder(dir, re, depth) {
  const out = [];
  for (const e of ls(dir)) {
    if (e.isDirectory()) { if (depth > 0 && e.name !== "_downloads") out.push(...filesUnder(join(dir, e.name), re, depth - 1)); }
    else if (re.test(e.name)) out.push(join(dir, e.name));
  }
  return out;
}
function candidates({ exe, folder, rootDir }) {
  const list = [recorded()[rootDir]?.path, ...filesUnder(join(ROOT, rootDir), exe, 4), ...onPath(exe)];
  for (const d of registered(folder)) list.push(...filesUnder(d, exe, 2));
  for (const base of [...programDirs(), ...steamGames(), join(homedir(), "Downloads"), join(homedir(), "Desktop"), ...(WIN ? ["C:\\", "D:\\"] : [])])
    for (const e of ls(base)) {
      if (e.isDirectory() && folder.test(e.name)) list.push(...filesUnder(join(base, e.name), exe, 3));
      else if (!e.isDirectory() && exe.test(e.name)) list.push(join(base, e.name));
    }
  return [...new Set(list.filter((p) => p && existsSync(p)).map((p) => resolve(p)))];
}
const atLeast = (have, want) => { const [a, b] = [have, want].map((v) => v.split(".").map(Number)); for (let i = 0; i < 3; i++) if ((a[i] || 0) !== (b[i] || 0)) return (a[i] || 0) > (b[i] || 0); return true; };

// A tool counts as installed only when it answers with its version: a folder left by an uninstall does not.
function findExe(spec) {
  const old = [];
  for (const path of candidates(spec)) {
    const r = run(path, ["--version"]);
    const version = (r.stdout || "").match(spec.version)?.[1];
    if (!version) continue;
    if (atLeast(version, spec.min)) return { path, version };
    old.push(`${version} at ${path}`);
  }
  return old.length ? { old } : null;
}
let godotFound;
const findGodot = () => (godotFound ??= findExe({ exe: WIN ? /^godot(?!.*console).*\.exe$/i : /^godot/i, folder: /godot/i, rootDir: "godot", version: /^(\d+\.\d+(?:\.\d+)?)\.stable/m, min: "4.6" }) ?? false) || null;
/** Godot reads templates beside itself in self-contained mode, else from the per-user data folder. */
function templatesDir(godot) {
  const here = dirname(godot.path);
  const data = existsSync(join(here, "_sc_")) || existsSync(join(here, "._sc_")) ? join(here, "editor_data") : WIN ? join(process.env.APPDATA, "Godot") : process.platform === "darwin" ? join(homedir(), "Library/Application Support/Godot") : join(homedir(), ".local/share/godot");
  return join(data, "export_templates", `${godot.version}.stable`);
}

const TOOLS = {
  godot: {
    what: "Godot engine: runs, tests and exports the game", licence: "MIT",
    find: findGodot,
    get: () => ({ file: `Godot_v${GODOT}-stable_win64.exe.zip`, url: gh(GODOT, `Godot_v${GODOT}-stable_win64.exe.zip`), size: 70001334, sha256: "a7e86c1dcbf8a1846f5f26c3d35a2bdd222459b5fc74c52f13f4422941e38001", into: join(ROOT, "godot", GODOT) }),
    // Self-contained: settings and templates stay beside the exe, so one folder is the whole install.
    after: (dir) => { writeFileSync(join(dir, "_sc_"), ""); godotFound = undefined; },
  },
  "godot-templates": {
    what: "Godot export templates: turn the project into a .exe, a web build or an APK", licence: "MIT", needs: "godot",
    find: () => { const g = findGodot(); if (!g?.path) return null; const d = templatesDir(g); return existsSync(join(d, "version.txt")) && existsSync(join(d, WIN ? "windows_release_x86_64.exe" : "version.txt")) ? { path: d, version: g.version } : null; },
    get: () => {
      const g = findGodot(); const v = g?.version || GODOT; const file = `Godot_v${v}-stable_export_templates.tpz`;
      const pinned = v === GODOT ? { size: 1351038273, sha256: "b8469c093e25fab3b78c8e3e12474cd962550116ba363eac7bb83adc9c730c78" } : { sums: gh(v, "SHA512-SUMS.txt") };
      return { file, url: gh(v, file), ...pinned, into: g?.path ? templatesDir(g) : null, strip: "templates" };
    },
  },
  blender: {
    what: "Blender: models, rigs, animates and exports glTF without opening a window", licence: "GPL; what you make with it is yours",
    find: () => findExe({ exe: WIN ? /^blender\.exe$/i : /^blender$/i, folder: /blender/i, rootDir: "blender", version: /^Blender (\d+\.\d+(?:\.\d+)?)/m, min: "4.2" }),
    get: () => ({ file: `blender-${BLENDER}-windows-x64.zip`, url: `https://download.blender.org/release/Blender${BLENDER.replace(/\.\d+$/, "")}/blender-${BLENDER}-windows-x64.zip`, size: 425321584, sha256: "7545c1e6e505297e8ba63d2cd6939daeba6c90c91946a8f6b7ef741e334b8005", into: join(ROOT, "blender"), }),
  },
  "kaykit-adventurers": {
    what: "Rigged and animated 3D adventurers (glTF) by Kay Lousberg", licence: "CC0",
    find: () => { const [f] = filesUnder(join(ROOT, "assets", "kaykit-adventurers"), /^Knight\.glb$/i, 8); return f ? { path: dirname(f), version: "1.0" } : null; },
    get: () => ({ file: `kaykit-adventurers-${KAYKIT.slice(0, 7)}.zip`, url: `https://codeload.github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/zip/${KAYKIT}`, size: 25e6, approx: true, into: join(ROOT, "assets", "kaykit-adventurers") }),
  },
};

// ---- the record ------------------------------------------------------------------------------------
function recorded() { try { return JSON.parse(readFileSync(RECORD, "utf8")); } catch { return {}; } }
function remember(id, entry) { mkdirSync(ROOT, { recursive: true }); writeFileSync(RECORD, JSON.stringify({ ...recorded(), [id]: entry }, null, 2) + "\n"); }

const mb = (n) => `${Math.round(n / 1048576)} MB`;
async function digest(file, algo) { const h = createHash(algo); await pipeline(createReadStream(file), h); return h.digest("hex"); }
async function expected(g) {
  if (g.sha256) return ["sha256", g.sha256];
  if (!g.sums) return null;
  const r = await fetch(g.sums); if (!r.ok) throw new Error(`no checksum list at ${g.sums}: HTTP ${r.status}`);
  const line = (await r.text()).split("\n").find((l) => l.trim().endsWith(g.file)); if (!line) throw new Error(`${g.file} is not in ${g.sums}`);
  return ["sha512", line.trim().split(/\s+/)[0]];
}
/** A verified archive in the cache is used again; a half download continues where it stopped. */
async function fetchArchive(g) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, g.file); const want = await expected(g);
  if (existsSync(file)) {
    if (!want || (await digest(file, want[0])) === want[1]) { console.log(`  cached  ${file}`); return file; }
    rmSync(file);
  }
  const part = `${file}.part`;
  const have = existsSync(part) && want ? statSync(part).size : 0;
  const r = await fetch(g.url, { headers: have ? { Range: `bytes=${have}-` } : {} });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${g.url}`);
  const resumed = r.status === 206;
  const total = Number(r.headers.get("content-length") || 0) + (resumed ? have : 0);
  console.log(`  ${resumed ? `resume at ${mb(have)}` : "download"}  ${g.url}${total ? ` (${mb(total)})` : ""}`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(part, { flags: resumed ? "a" : "w" }));
  if (want) { const got = await digest(part, want[0]); if (got !== want[1]) { rmSync(part); throw new Error(`${g.file} has ${want[0]} ${got}, expected ${want[1]}; the file was deleted`); } console.log(`  ${want[0]} ok`); }
  renameSync(part, file);
  return file;
}
function unpack(archive, g) {
  const tmp = `${g.into}.unpack`; rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const tar = WIN ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar";
  const r = run(tar, ["-xf", archive, "-C", tmp], 900000);
  if (r.status !== 0) { rmSync(tmp, { recursive: true, force: true }); throw new Error(`could not unpack ${basename(archive)}: ${(r.stderr || r.error?.message || "").trim().slice(0, 300)}`); }
  rmSync(g.into, { recursive: true, force: true }); mkdirSync(dirname(g.into), { recursive: true });
  renameSync(g.strip ? join(tmp, g.strip) : tmp, g.into); rmSync(tmp, { recursive: true, force: true });
}

// ---- commands --------------------------------------------------------------------------------------
const [cmd, ...rest] = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--root");
const look = (id) => { const f = TOOLS[id].find(); return { id, ready: !!f?.path, path: f?.path ?? null, version: f?.version ?? null, old: f?.old ?? [] }; };
const show = (s) => console.log(s.ready ? `READY    ${s.id.padEnd(20)} ${s.version.padEnd(7)} ${s.path}` : `MISSING  ${s.id.padEnd(20)} ${s.old.length ? `only an older one: ${s.old.join("; ")}` : TOOLS[s.id].what}`);

if (cmd === "status") {
  const all = Object.keys(TOOLS).map(look);
  if (flag("--json")) console.log(JSON.stringify({ root: ROOT, tools: all }, null, 2));
  else { all.forEach(show); console.log(`GAME-TOOLS ready=${all.filter((s) => s.ready).length} missing=${all.filter((s) => !s.ready).length} root=${ROOT}`); }
  process.exit(all.every((s) => s.ready) ? 0 : 3);
} else if (cmd === "path") {
  if (!TOOLS[rest[0]]) usage(`unknown tool "${rest[0] ?? ""}"; known: ${Object.keys(TOOLS).join(", ")}`);
  const s = look(rest[0]); if (!s.ready) { console.error(`${rest[0]} is not installed; run: node game-tools.mjs ensure ${rest[0]}`); process.exit(3); }
  console.log(s.path);
} else if (cmd === "ensure") {
  const ids = rest.includes("all") ? Object.keys(TOOLS) : rest;
  if (!ids.length) usage("name a tool, or all");
  for (const id of ids) if (!TOOLS[id]) usage(`unknown tool "${id}"; known: ${Object.keys(TOOLS).join(", ")}`);
  if (!WIN && flag("--yes")) usage("the pinned downloads are Windows builds; on this system install the tool with its own package manager, then run status");
  let skipped = 0, installed = 0, missing = 0, failed = 0;
  for (const id of ids) {
    const s = look(id);
    if (s.ready) { skipped++; console.log(`SKIP     ${id.padEnd(20)} already installed: ${s.version} ${s.path}`); continue; }
    const g = TOOLS[id].get();
    if (!flag("--yes")) { missing++; console.log(`NEEDS    ${id.padEnd(20)} ${g.file}${g.size ? `, ${g.approx ? "about " : ""}${mb(g.size)}` : ""}, from ${new URL(g.url).host} (${TOOLS[id].licence})${s.old.length ? `; found only ${s.old.join("; ")}` : ""}`); continue; }
    console.log(`INSTALL  ${id}`);
    try {
      if (!g.into) throw new Error(`install ${TOOLS[id].needs} first`);
      const archive = await fetchArchive(g); unpack(archive, g); TOOLS[id].after?.(g.into);
      const now = look(id); if (!now.ready) throw new Error(`it was unpacked to ${g.into} but does not answer`);
      remember(id, { version: now.version, path: now.path, archive, source: g.url, sha256: await digest(archive, "sha256"), licence: TOOLS[id].licence, installedAt: new Date().toISOString() });
      installed++; show(now);
    } catch (e) { failed++; console.log(`FAILED   ${id}: ${e.message}`); }
  }
  console.log(`GAME-TOOLS skipped=${skipped} installed=${installed} missing=${missing} failed=${failed}${missing ? " - ask the owner, then run again with --yes" : ""}`);
  process.exit(failed ? 1 : missing ? 3 : 0);
} else usage(cmd ? `unknown command "${cmd}"` : "name a command");
