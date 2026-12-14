#!/usr/bin/env node
// Owns the single game-tool catalogue and its look-first, checksum-verified install commands.
//
//   node game-tools.mjs status [--json]                    look only; never uses the network
//   node game-tools.mjs ensure <id ...|all> [--yes] [--json]  list what is missing; --yes installs only missing auto tools
//   node game-tools.mjs path <id> [--json]                 print one tool's executable path or status object
//
// Ids: godot, godot-templates, blender, kaykit-adventurers,
//      krita, libresprite, aseprite, audacity, nakama, postgres, redis, git.
// `all` keeps meaning the four original tools only. Ask for new ids explicitly.
// Root: --root <dir>, else GAME_TOOLS_ROOT, else <home>/GameTools.
// Machine output: --json writes exactly one JSON value to stdout for status, path and ensure.
// Exit: 0 everything asked for is ready, 1 a refusal/download/install failed, 2 usage error, 3 something is missing.
// Test isolation: GAME_TOOLS_IGNORE_PROGRAM_LIST=1 skips Windows uninstall-registry discovery.
//   PATH, --root and the ProgramFiles/LOCALAPPDATA environment variables still apply.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const WIN = process.platform === "win32";
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const JSON_OUT = flag("--json");
const usage = (m) => {
  console.error(`usage error: ${m}\n  node game-tools.mjs status [--json] | ensure <id ...|all> [--yes] [--json] | path <id> [--json]   [--root <dir>]`);
  process.exit(2);
};
const ROOT = resolve(value("--root") || process.env.GAME_TOOLS_ROOT || join(homedir(), "GameTools"));
const CACHE = join(ROOT, "_downloads");
const RECORD = join(ROOT, "tools.json");

const GODOT = "4.8";
const BLENDER = "5.3.1";
const KAYKIT = "672074b73ba276876a19e8816ecdc5241817ab47";
const KAYKIT_SHA256 = "00777a7b9811a7c7f8dd3fda4e56604f6a93b33673d64557153f354d677b47af";
const KAYKIT_SIZE = 6147593;
const KRITA = "5.3.5";
const LIBRESPRITE = "1.3";
const AUDACITY = "4.0.2";
const NAKAMA = "3.42.0";
const POSTGRES = "18.7";
const REDIS = "8.0.5";
const GIT = "2.53.0";
const WSL_DISTRO = "Ubuntu";
const IGNORE_PROGRAM_LIST = /^(1|true|yes)$/i.test(process.env.GAME_TOOLS_IGNORE_PROGRAM_LIST || "");
const SHA256_HEX = /^[0-9a-f]{64}$/i;
const MAX_CAPTURE_BYTES = 64 * 1024 * 1024;
const TAR_TIMEOUT_MS = 900000;
const LEGACY_IDS = Object.freeze(["godot", "godot-templates", "blender", "kaykit-adventurers"]);
const PG_WINDOWS_URL = "https://get.enterprisedb.com/postgresql/postgresql-18.7-4-windows-x64-binaries.zip";
const gh = (v, f) => `https://github.com/godotengine/godot/releases/download/${v}-stable/${f}`;
const ghAsset = (repo, tag, f) => `https://github.com/${repo}/releases/download/${tag}/${f}`;
const posixJoin = (dir, name) => `${dir.replace(/\/+$/, "")}/${name}`;

const ls = (d) => { try { return readdirSync(d, { withFileTypes: true }); } catch { return []; } };
const run = (exe, args, ms = 60000) => spawnSync(exe, args, { encoding: "utf8", timeout: ms, windowsHide: true, maxBuffer: MAX_CAPTURE_BYTES });
const logHuman = (line) => { if (!JSON_OUT) console.log(line); };
const progress = (line) => { if (JSON_OUT) console.error(line); else console.log(line); };

// ---- where a tool can already be -------------------------------------------------------------------
/** Every executable on PATH whose file name matches. */
function onPath(re) {
  const out = [];
  for (const d of (process.env.PATH || "").split(delimiter).filter(Boolean)) for (const e of ls(d)) if (!e.isDirectory() && re.test(e.name)) out.push(join(d, e.name));
  return out;
}
/** Install folders Windows records for a program, machine-wide and per user. Disabled in isolated tests. */
let uninstall;
function registered(re) {
  if (!WIN || IGNORE_PROGRAM_LIST) return [];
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
    const probe = spec.probe ? spec.probe(path) : path;
    if (!probe) continue;
    const r = run(probe, ["--version"]);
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

function findKrita() {
  const f = findExe({
    exe: /^krita\.exe$/i, folder: /krita/i, rootDir: "krita", min: KRITA,
    version: /^(?:krita\s+)?v?(\d+\.\d+(?:\.\d+)?)\b/im,
    // The portable package ships krita.com beside krita.exe for console output.
    probe: (path) => { const com = path.replace(/\.exe$/i, ".com"); return existsSync(com) ? com : path; },
  });
  if (!f?.path) return f;
  const com = f.path.replace(/\.exe$/i, ".com");
  return existsSync(com) ? { ...f, consolePath: com } : f;
}

// ---- WSL runtime: PostgreSQL and Redis are found inside Ubuntu first ---------------------------------
let wslCache;
function wslRuntime() {
  if (wslCache !== undefined) return wslCache;
  if (!WIN) return (wslCache = { ok: false, error: "WSL discovery only applies on Windows", postgres: null, redis: null });
  const script = `
pgbin="$(pg_config --bindir 2>/dev/null || true)"
if [ -z "$pgbin" ] || [ ! -x "$pgbin/postgres" ]; then
  pgbin=""
  for d in /usr/lib/postgresql/*/bin; do
    if [ -x "$d/postgres" ]; then pgbin="$d"; fi
  done
fi
if [ -n "$pgbin" ] && [ -x "$pgbin/postgres" ]; then
  printf 'PG_BIN=%s\\n' "$pgbin"
  "$pgbin/postgres" --version 2>/dev/null || true
fi
p="$(command -v psql 2>/dev/null || true)"; [ -n "$p" ] && printf 'PG_PSQL=%s\\n' "$p"
r="$(command -v redis-server 2>/dev/null || true)"; if [ -n "$r" ]; then printf 'REDIS_SERVER=%s\\n' "$r"; redis-server --version 2>/dev/null || true; fi
c="$(command -v redis-cli 2>/dev/null || true)"; [ -n "$c" ] && printf 'REDIS_CLI=%s\\n' "$c"
exit 0
`;
  // A multiline argument is mangled by wsl.exe argument parsing; pass one base64 token instead.
  const encoded = Buffer.from(script, "utf8").toString("base64");
  const r = spawnSync("wsl.exe", ["-d", WSL_DISTRO, "--", "sh", "-lc", `echo ${encoded} | base64 -d | sh`], { encoding: "utf8", timeout: 30000, windowsHide: true, maxBuffer: MAX_CAPTURE_BYTES });
  const out = (r.stdout || "").replace(/\0/g, "");
  if (r.error || r.status !== 0) {
    const error = (r.error?.message || (r.stderr || "").replace(/\0/g, "").trim() || `wsl.exe exited ${r.status}`).slice(0, 180);
    return (wslCache = { ok: false, error, postgres: null, redis: null });
  }
  const field = (name) => { const prefix = `${name}=`; const line = out.split(/\r?\n/).find((l) => l.startsWith(prefix)); return line ? line.slice(prefix.length).trim() || null : null; };
  const pgBin = field("PG_BIN");
  const pgVersion = out.match(/^postgres \(PostgreSQL\)\s+(\d+\.\d+(?:\.\d+)?)/m)?.[1] || null;
  const pgClient = field("PG_PSQL");
  const postgres = pgBin && pgVersion ? {
    path: posixJoin(pgBin, "postgres"), version: pgVersion, binDir: pgBin,
    clientPath: pgClient || posixJoin(pgBin, "psql"),
    executables: { postgres: posixJoin(pgBin, "postgres"), initdb: posixJoin(pgBin, "initdb"), pg_ctl: posixJoin(pgBin, "pg_ctl"), psql: posixJoin(pgBin, "psql") },
  } : null;
  const redisServer = field("REDIS_SERVER");
  const redisCli = field("REDIS_CLI");
  const redisVersion = out.match(/^Redis server v=(\d+\.\d+(?:\.\d+)?)/m)?.[1] || null;
  const redis = redisServer && redisVersion ? {
    path: redisServer, version: redisVersion, binDir: redisServer.replace(/\/[^/]+$/, ""), clientPath: redisCli,
    executables: { server: redisServer, cli: redisCli },
  } : null;
  return (wslCache = { ok: true, error: null, postgres, redis });
}
function wslFound(info, min) {
  if (!info) return null;
  if (atLeast(info.version, min)) return { ...info, via: "wsl", distro: WSL_DISTRO, linuxPath: info.path };
  return { old: [`${info.version} at wsl:${WSL_DISTRO}:${info.path}`] };
}

// ---- the catalogue ----------------------------------------------------------------------------------
// `what`, `licence`, `paid`, `openSource`, `automation` and `automationNote` are status facts.
// Only free, open-source specs whose `get()` returns a pinned URL, exact size and fixed SHA-256 can install.
const TOOLS = {
  godot: {
    what: "Godot engine: runs, tests and exports the game", licence: "MIT", paid: false, openSource: true,
    automation: "headless_cli", automationNote: "Headless import, run and export through the Godot command line.",
    find: findGodot,
    get: () => ({ file: `Godot_v${GODOT}-stable_win64.exe.zip`, url: gh(GODOT, `Godot_v${GODOT}-stable_win64.exe.zip`), size: 70001334, sha256: "a7e86c1dcbf8a1846f5f26c3d35a2bdd222459b5fc74c52f13f4422941e38001", into: join(ROOT, "godot", GODOT) }),
    // Self-contained: settings and templates stay beside the exe, so one folder is the whole install.
    after: (dir) => { writeFileSync(join(dir, "_sc_"), ""); godotFound = undefined; },
  },
  "godot-templates": {
    what: "Godot export templates: turn the project into a .exe, a web build or an APK", licence: "MIT", paid: false, openSource: true,
    automation: "engine_managed", automationNote: "Used by Godot export commands; not a standalone interactive program.",
    needs: "godot",
    find: () => { const g = findGodot(); if (!g?.path) return null; const d = templatesDir(g); return existsSync(join(d, "version.txt")) && existsSync(join(d, WIN ? "windows_release_x86_64.exe" : "version.txt")) ? { path: d, version: g.version } : null; },
    get: () => {
      const g = findGodot(); const v = g?.version || GODOT; const file = `Godot_v${v}-stable_export_templates.tpz`;
      const pinned = v === GODOT ? { size: 1351038273, sha256: "b8469c093e25fab3b78c8e3e12474cd962550116ba363eac7bb83adc9c730c78" } : {};
      return { file, url: gh(v, file), ...pinned, into: g?.path ? templatesDir(g) : null, strip: "templates" };
    },
  },
  blender: {
    what: "Blender: models, rigs, animates and exports glTF without opening a window", licence: "GPL; what you make with it is yours", paid: false, openSource: true,
    automation: "headless_script", automationNote: "Runs Python scripts with --background --python.",
    find: () => findExe({ exe: WIN ? /^blender\.exe$/i : /^blender$/i, folder: /blender/i, rootDir: "blender", version: /^Blender (\d+\.\d+(?:\.\d+)?)/m, min: "4.2" }),
    get: () => ({ file: `blender-${BLENDER}-windows-x64.zip`, url: `https://download.blender.org/release/Blender${BLENDER.replace(/\.\d+$/, "")}/blender-${BLENDER}-windows-x64.zip`, size: 425321584, sha256: "7545c1e6e505297e8ba63d2cd6939daeba6c90c91946a8f6b7ef741e334b8005", into: join(ROOT, "blender") }),
  },
  "kaykit-adventurers": {
    what: "Rigged and animated 3D adventurers (glTF) by Kay Lousberg", licence: "CC0", paid: false, openSource: true,
    automation: "asset_only", automationNote: "Static CC0 glTF assets the AI can load or copy; not an interactive program.",
    find: () => { const [f] = filesUnder(join(ROOT, "assets", "kaykit-adventurers"), /^Knight\.glb$/i, 8); return f ? { path: dirname(f), version: "1.0" } : null; },
    get: () => ({ file: `kaykit-adventurers-${KAYKIT.slice(0, 7)}.zip`, url: `https://codeload.github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/zip/${KAYKIT}`, size: KAYKIT_SIZE, sha256: KAYKIT_SHA256, into: join(ROOT, "assets", "kaykit-adventurers") }),
  },
  krita: {
    what: "Krita: open-source paint and illustration editor with non-interactive export", licence: "GPL-3.0", paid: false, openSource: true,
    automation: "cli_export", automationNote: "Exports with --export/--export-filename; version is read through the packaged krita.com console launcher. General GUI scripting is not claimed.",
    find: findKrita,
    get: () => ({ file: `krita-x64-${KRITA}.zip`, url: `https://download.kde.org/stable/krita/${KRITA}/krita-x64-${KRITA}.zip`, size: 227826063, sha256: "9a14d5c6330516d803f8a67c7edde50a49261064ec1e0f8318c75f35dfcf3e50", into: join(ROOT, "krita"), singleRoot: true }),
  },
  libresprite: {
    what: "LibreSprite: open-source pixel-art and sprite-sheet editor", licence: "GPL-2.0", paid: false, openSource: true,
    automation: "batch_cli", automationNote: "Batch export via --batch --save-as/--sheet/--data; --version prints and exits.",
    find: () => findExe({ exe: /^libresprite\.exe$/i, folder: /libresprite/i, rootDir: "libresprite", min: LIBRESPRITE, version: /v?(\d+\.\d+(?:\.\d+)?)\b/i }),
    get: () => ({ file: `libresprite-v${LIBRESPRITE}-windows-x86_64.zip`, url: ghAsset("LibreSprite/LibreSprite", `v${LIBRESPRITE}`, `libresprite-v${LIBRESPRITE}-windows-x86_64.zip`), size: 43595037, sha256: "8408d2f962121948e9fbee053756b5e1e7e88d6d645120574d13fca66d475874", into: join(ROOT, "libresprite") }),
  },
  aseprite: {
    what: "Aseprite: proprietary paid pixel-art editor; refused sentinel, use open-source LibreSprite instead", licence: "Proprietary commercial licence (paid, USD 19.99)", paid: true, openSource: false,
    automation: "batch_cli_if_installed", automationNote: "Only used when the owner already has a licensed copy; gametools never downloads it. Prefer open-source libresprite.",
    find: () => findExe({ exe: /^aseprite\.exe$/i, folder: /aseprite/i, rootDir: "aseprite", min: "1.0", version: /v?(\d+\.\d+(?:\.\d+)?)\b/i }),
  },
  audacity: {
    what: "Audacity: open-source audio editor; verified to open, batch control is not verified", licence: "GPL-3.0", paid: false, openSource: true,
    automation: "open", automationNote: "Only opening the editor or audio files non-interactively is claimed. No batch export or script-pipe automation is verified for Audacity 4.",
    find: () => findExe({ exe: /^audacity\.exe$/i, folder: /audacity/i, rootDir: "audacity", min: AUDACITY, version: /^audacity\s+v?(\d+\.\d+(?:\.\d+)?)\b/im }),
    get: () => ({ file: `audacity-win-${AUDACITY}-x86_64.7z`, url: ghAsset("audacity/audacity", `Audacity-${AUDACITY}`, `audacity-win-${AUDACITY}-x86_64.7z`), size: 44336109, sha256: "6f375602254672b4f0db959e8b1e6fd46a97462aeab85b7ff21e1e9d9a54c5b3", into: join(ROOT, "audacity"), singleRoot: true }),
  },
  nakama: {
    what: "Nakama: game backend server for accounts, storage and leaderboards", licence: "Apache-2.0", paid: false, openSource: true,
    automation: "cli_server", automationNote: "Headless server with --version, migrate and configuration flags.",
    find: () => findExe({ exe: /^nakama\.exe$/i, folder: /nakama/i, rootDir: "nakama", min: NAKAMA, version: /^(\d+\.\d+\.\d+)\b/m }),
    get: () => ({ file: `nakama-${NAKAMA}-windows-amd64.tar.gz`, url: ghAsset("heroiclabs/nakama", `v${NAKAMA}`, `nakama-${NAKAMA}-windows-amd64.tar.gz`), size: 20004082, sha256: "79384b422fd1991d3d83985684579ad046d904c143ebda784f35dfe3e14068ae", into: join(ROOT, "nakama") }),
  },
  postgres: {
    what: "PostgreSQL: database server used by Nakama", licence: "PostgreSQL", paid: false, openSource: true, runtime: "wsl",
    licenceSource: "/usr/share/doc/postgresql-18/copyright",
    automation: "cli_server", automationNote: "Headless server binaries in WSL Ubuntu (postgres, initdb, pg_ctl, psql).",
    find: () => wslFound(wslRuntime().postgres, POSTGRES),
  },
  redis: {
    what: "Redis: optional game service, started only when a feature needs it", licence: "AGPL-3.0-only OR SSPL-1.0 OR RSALv2 (installed Ubuntu package offers a choice)", paid: false, openSource: true, runtime: "wsl",
    licenceSource: "/usr/share/doc/redis-server/copyright",
    automation: "cli_server", automationNote: "Headless redis-server and redis-cli in WSL Ubuntu.",
    find: () => wslFound(wslRuntime().redis, REDIS),
  },
  git: {
    what: "Git: snapshots and restore points for the project", licence: "GPL", paid: false, openSource: true,
    automation: "cli", automationNote: "Command-line snapshots and restore copies; gametools only looks for Git and never installs it.",
    find: () => findExe({ exe: /^git\.exe$/i, folder: /^git$/i, rootDir: "git", min: GIT, version: /^git version (\d+\.\d+(?:\.\d+)?)\b/im }),
  },
};
const WSL_EXTRA_KEYS = ["via", "distro", "linuxPath", "binDir", "clientPath", "executables"];
const EXE_EXTRA_KEYS = ["consolePath"];

/** Returns the archive spec only when it is free/open and resolves to a fixed SHA-256 (never a remote checksum list). */
function pinnedArchive(spec) {
  if (typeof spec.get !== "function" || spec.openSource !== true || spec.paid === true) return null;
  try {
    const g = spec.get();
    return typeof g?.sha256 === "string" && SHA256_HEX.test(g.sha256) && g.url && Number.isFinite(g.size) ? g : null;
  } catch { return null; }
}

// ---- the record ------------------------------------------------------------------------------------
function recorded() { try { return JSON.parse(readFileSync(RECORD, "utf8")); } catch { return {}; } }
function remember(id, entry) { mkdirSync(ROOT, { recursive: true }); writeFileSync(RECORD, JSON.stringify({ ...recorded(), [id]: entry }, null, 2) + "\n"); }

const mb = (n) => `${Math.round(n / 1048576)} MB`;
async function digest(file, algo) { const h = createHash(algo); await pipeline(createReadStream(file), h); return h.digest("hex"); }
/** A verified archive in the cache is used again; a half download continues where it stopped. */
async function fetchArchive(g) {
  const sha256 = typeof g.sha256 === "string" && SHA256_HEX.test(g.sha256) ? g.sha256.toLowerCase() : null;
  if (!sha256) throw new Error(`${g.file || "archive"} has no fixed SHA-256 digest; refusing to download without a verified checksum`);
  const want = ["sha256", sha256];
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, g.file);
  if (existsSync(file)) {
    if ((await digest(file, want[0])) === want[1]) { progress(`  cached  ${file}`); return file; }
    rmSync(file);
  }
  const part = `${file}.part`;
  const have = existsSync(part) ? statSync(part).size : 0;
  const r = await fetch(g.url, { headers: have ? { Range: `bytes=${have}-` } : {} });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${g.url}`);
  const resumed = r.status === 206;
  const total = Number(r.headers.get("content-length") || 0) + (resumed ? have : 0);
  progress(`  ${resumed ? `resume at ${mb(have)}` : "download"}  ${g.url}${total ? ` (${mb(total)})` : ""}`);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(part, { flags: resumed ? "a" : "w" }));
  const got = await digest(part, want[0]); if (got !== want[1]) { rmSync(part); throw new Error(`${g.file} has ${want[0]} ${got}, expected ${want[1]}; the file was deleted`); } progress(`  ${want[0]} ok`);
  renameSync(part, file);
  return file;
}

const tarExe = () => (WIN ? join(process.env.SystemRoot || "C:\\Windows", "System32", "tar.exe") : "tar");
const inside = (base, target) => { const rel = relative(resolve(base), resolve(target)); return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)); };

/** Reject traversal names and links before bsdtar writes anything outside the private unpack folder. */
function checkArchiveListing(tar, archive, tmp) {
  const names = run(tar, ["-tf", archive], 300000);
  if (names.status !== 0) throw new Error(`could not list ${basename(archive)}: ${(names.stderr || names.error?.message || "").trim().slice(0, 300)}`);
  const entries = (names.stdout || "").split(/\r?\n/).filter(Boolean);
  if (!entries.length) throw new Error(`${basename(archive)} is empty or unreadable`);
  for (const entry of entries) {
    if (/^[A-Za-z]:/.test(entry) || entry.startsWith("/") || entry.startsWith("\\") || entry.includes(":")) throw new Error(`refusing unsafe archive path: ${entry.slice(0, 160)}`);
    if (entry.split(/[\\/]+/).includes("..") || !inside(tmp, resolve(tmp, entry))) throw new Error(`refusing archive path outside the unpack folder: ${entry.slice(0, 160)}`);
  }
  const verbose = run(tar, ["-tvf", archive], 300000);
  if (verbose.status !== 0) throw new Error(`could not inspect ${basename(archive)}: ${(verbose.stderr || verbose.error?.message || "").trim().slice(0, 300)}`);
  for (const line of (verbose.stdout || "").split(/\r?\n/)) {
    if (/^[lhbcps]/i.test(line)) throw new Error(`refusing link or special archive entry: ${line.trim().slice(0, 160)}`);
  }
}
function checkExtractedTree(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, e.name);
    if (e.isSymbolicLink()) throw new Error(`refusing symbolic link extracted from archive: ${e.name}`);
    if (e.isDirectory()) checkExtractedTree(path);
  }
}
function unpack(archive, g) {
  const tmp = `${g.into}.unpack`;
  rmSync(tmp, { recursive: true, force: true }); mkdirSync(tmp, { recursive: true });
  const tar = tarExe();
  try {
    checkArchiveListing(tar, archive, tmp);
    const r = run(tar, ["-xf", archive, "-C", tmp], TAR_TIMEOUT_MS);
    if (r.status !== 0) throw new Error(`could not unpack ${basename(archive)}: ${(r.stderr || r.error?.message || "").trim().slice(0, 300)}`);
    checkExtractedTree(tmp);
    let source = tmp;
    if (g.strip) { source = join(tmp, g.strip); if (!existsSync(source)) throw new Error(`${basename(archive)} has no ${g.strip} folder`); }
    else if (g.singleRoot) { const top = ls(tmp); if (top.length === 1 && top[0].isDirectory() && !top[0].isSymbolicLink()) source = join(tmp, top[0].name); }
    rmSync(g.into, { recursive: true, force: true }); mkdirSync(dirname(g.into), { recursive: true });
    renameSync(source, g.into);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

// ---- commands --------------------------------------------------------------------------------------
function look(id) {
  const spec = TOOLS[id];
  const f = spec.find();
  const archive = pinnedArchive(spec);
  const s = {
    id, ready: !!f?.path, path: f?.path ?? null, version: f?.version ?? null, old: f?.old ?? [],
    what: spec.what, licence: spec.licence, paid: spec.paid === true, open_source: spec.openSource === true,
    installable: archive !== null, automation: spec.automation, automation_note: spec.automationNote,
  };
  if (spec.licenceSource) s.licence_source = spec.licenceSource;
  for (const key of EXE_EXTRA_KEYS) if (f?.[key] !== undefined) s[key] = f[key];
  if (spec.runtime === "wsl") { s.via = "wsl"; s.distro = WSL_DISTRO; s.linuxPath = f?.path ?? null; for (const key of WSL_EXTRA_KEYS.slice(3)) if (f?.[key] !== undefined) s[key] = f[key]; }
  if (archive) { s.source = archive.url; s.sizeBytes = archive.size; s.sha256 = archive.sha256.toLowerCase(); }
  return s;
}
function unavailableReason(id) {
  const spec = TOOLS[id];
  if (spec.paid || !spec.openSource) return `${id} is paid proprietary software and is never downloaded by gametools; use the open-source libresprite alternative instead`;
  if (id === "godot-templates") {
    const detected = findGodot()?.version ? `Godot ${findGodot().version}` : "the detected Godot version";
    return `godot-templates is auto-installed only for pinned Godot 4.8 with a fixed SHA-256; ${detected} needs its export templates installed manually (SHA-512 checksum-list downloads are disabled)`;
  }
  if (id === "git") return "git is look-only in gametools; install Git yourself, then run status again";
  if (id === "postgres") {
    const error = wslRuntime().error ? ` (${wslRuntime().error})` : "";
    return `PostgreSQL was not found in WSL ${WSL_DISTRO}${error}. Install it inside WSL Ubuntu or manually. The Windows zip at ${PG_WINDOWS_URL} (about 372 MB) has no published SHA-256 for this file, so gametools refuses to auto-download it`;
  }
  if (id === "redis") return `Redis was not found in WSL ${WSL_DISTRO}. There is no official Windows build, so gametools cannot auto-install it; install redis-server in WSL Ubuntu and run status again`;
  return `${id} is not installed and has no verified automatic installation path`;
}
const show = (s) => console.log(s.ready ? `READY    ${s.id.padEnd(20)} ${String(s.version).padEnd(7)} ${s.path}` : `MISSING  ${s.id.padEnd(20)} ${s.old.length ? `only an older one: ${s.old.join("; ")}` : TOOLS[s.id].what}`);

const [cmd, ...rest] = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--root");
if (cmd === "status") {
  const all = Object.keys(TOOLS).map(look);
  if (JSON_OUT) process.stdout.write(JSON.stringify({ root: ROOT, tools: all }, null, 2) + "\n");
  else { all.forEach(show); console.log(`GAME-TOOLS ready=${all.filter((s) => s.ready).length} missing=${all.filter((s) => !s.ready).length} root=${ROOT}`); }
  process.exit(all.every((s) => s.ready) ? 0 : 3);
} else if (cmd === "path") {
  const id = rest[0];
  if (!TOOLS[id]) usage(`unknown tool "${id ?? ""}"; known: ${Object.keys(TOOLS).join(", ")}`);
  const s = look(id);
  if (!s.ready) { if (JSON_OUT) process.stdout.write(JSON.stringify(s, null, 2) + "\n"); else console.error(`${id} is not installed; run: node game-tools.mjs ensure ${id}`); process.exit(3); }
  if (JSON_OUT) process.stdout.write(JSON.stringify(s, null, 2) + "\n"); else console.log(s.path);
} else if (cmd === "ensure") {
  const ids = rest.includes("all") ? [...LEGACY_IDS] : rest;
  if (!ids.length) usage("name a tool, or all");
  for (const id of ids) if (!TOOLS[id]) usage(`unknown tool "${id}"; known: ${Object.keys(TOOLS).join(", ")}`);
  if (!WIN && flag("--yes")) usage("the pinned downloads are Windows builds; on this system install the tool with its own package manager, then run status");
  let skipped = 0, installed = 0, missing = 0, failed = 0;
  const report = { ok: true, requested: ids, skipped: [], installed: [], missing: [], failed: [] };
  for (const id of ids) {
    const spec = TOOLS[id];
    const before = look(id);
    if (before.ready) {
      skipped++; report.skipped.push(before);
      logHuman(`SKIP     ${id.padEnd(20)} already installed: ${before.version} ${before.path}`);
      continue;
    }
    if (!before.installable) {
      const reason = unavailableReason(id);
      if (spec.paid || !spec.openSource) {
        failed++; report.failed.push({ id, error: reason });
        logHuman(`REFUSED  ${id.padEnd(20)} ${reason}`);
      } else {
        missing++; report.missing.push({ ...before, reason });
        logHuman(`NEEDS    ${id.padEnd(20)} ${reason}`);
      }
      continue;
    }
    const g = spec.get();
    if (!flag("--yes")) {
      missing++;
      report.missing.push({ ...before, file: g.file, source: g.url, sizeBytes: g.size ?? null, sha256: g.sha256 ?? null, reason: `not installed; run ensure ${id} --yes to download and install` });
      logHuman(`NEEDS    ${id.padEnd(20)} ${g.file}${g.size ? `, ${g.approx ? "about " : ""}${mb(g.size)}` : ""}, from ${new URL(g.url).host} (${spec.licence})${before.old.length ? `; found only ${before.old.join("; ")}` : ""}`);
      continue;
    }
    progress(`INSTALL  ${id}`);
    try {
      if (!g.into) throw new Error(`install ${spec.needs} first`);
      const archive = await fetchArchive(g); unpack(archive, g); spec.after?.(g.into);
      const now = look(id); if (!now.ready) throw new Error(`it was unpacked to ${g.into} but does not answer`);
      const sha256 = await digest(archive, "sha256");
      remember(id, { version: now.version, path: now.path, archive, source: g.url, sha256, licence: spec.licence, installedAt: new Date().toISOString() });
      installed++; report.installed.push({ ...now, archive, source: g.url, sha256 });
      if (!JSON_OUT) show(now);
    } catch (e) {
      failed++; report.failed.push({ id, error: e.message });
      progress(`FAILED   ${id}: ${e.message}`);
    }
  }
  report.ok = missing === 0 && failed === 0;
  if (JSON_OUT) process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  else console.log(`GAME-TOOLS skipped=${skipped} installed=${installed} missing=${missing} failed=${failed}${missing ? " - ask the owner, then run again with --yes" : ""}`);
  process.exit(failed ? 1 : missing ? 3 : 0);
} else usage(cmd ? `unknown command "${cmd}"` : "name a command");
