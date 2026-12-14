#!/usr/bin/env node
// Proves game-tools.mjs looks before it downloads, never fetches refused/unavailable tools, and checks hashes.
// Needs the four original tools and WSL Ubuntu with PostgreSQL/Redis; makes NO real downloads or network calls.
// The test sets GAME_TOOLS_IGNORE_PROGRAM_LIST=1 and overrides ProgramFiles/PATH so temp roots are isolated.
// Exit: 0 every case behaved, 1 a case did not, 2 the original four tools are not installed yet.
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, "game-tools.mjs");
const offline = pathToFileURL(join(here, "fixtures", "no-network.mjs")).href;
const fakeFetch = pathToFileURL(join(here, "fixtures", "fake-archive.mjs")).href;
const legacyIds = ["godot", "godot-templates", "blender", "kaykit-adventurers"];
const expectedIds = [...legacyIds, "krita", "libresprite", "aseprite", "audacity", "nakama", "postgres", "redis", "git"];
const KAYKIT_SHA256 = "00777a7b9811a7c7f8dd3fda4e56604f6a93b33673d64557153f354d677b47af";
const KAYKIT_SIZE = 6147593;
const baseEnv = Object.fromEntries(Object.entries({
  SystemRoot: process.env.SystemRoot, SystemDrive: process.env.SystemDrive, windir: process.env.windir,
  ComSpec: process.env.ComSpec, PATHEXT: process.env.PATHEXT, USERPROFILE: process.env.USERPROFILE,
  HOMEDRIVE: process.env.HOMEDRIVE, HOMEPATH: process.env.HOMEPATH, APPDATA: process.env.APPDATA,
  LOCALAPPDATA: process.env.LOCALAPPDATA, ProgramFiles: process.env.ProgramFiles,
  "ProgramFiles(x86)": process.env["ProgramFiles(x86)"], PATH: process.env.PATH || process.env.Path,
  TEMP: process.env.TEMP, TMP: process.env.TMP,
}).filter(([, v]) => typeof v === "string"));
const go = (args, { env = {}, preload = offline } = {}) => {
  // Pass a small clean environment: spreading all of process.env made Windows keep the real ProgramFiles.
  const r = spawnSync(process.execPath, ["--import", preload, tool, ...args], {
    encoding: "utf8", env: { ...baseEnv, ...env, GAME_TOOLS_IGNORE_PROGRAM_LIST: "1" },
  });
  return { code: r.status, stdout: r.stdout || "", stderr: r.stderr || "", out: (r.stdout || "") + (r.stderr || "") };
};
const asJson = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
let bad = 0, n = 0;
const check = (name, ok, r, detail = "") => {
  n++; if (!ok) bad++;
  console.log(`${ok ? "ok  " : "BAD "} ${name}${ok ? "" : `\n     exit=${r.code} ${detail || r.out.trim().split("\n").slice(-4).join("\n     ")}`}`);
};

const statusRun = go(["status", "--json"]);
const status = asJson(statusRun.stdout);
if (!status?.tools) { console.log("BAD status --json did not return a JSON object"); process.exit(1); }
const byId = Object.fromEntries(status.tools.map((t) => [t.id, t]));
if (!legacyIds.every((id) => byId[id]?.ready)) {
  console.log("BLOCKED install the original four tools first: node game-tools.mjs ensure all --yes");
  process.exit(2);
}
const at = Object.fromEntries(status.tools.map((t) => [t.id, t.path]));
const tmp = mkdtempSync(join(tmpdir(), "game-tools-"));
const empty = join(tmp, "empty-root");
const bare = { PATH: "C:\\Windows\\System32", ProgramFiles: tmp, "ProgramFiles(x86)": tmp, LOCALAPPDATA: tmp };
const newAuto = {
  krita: {
    file: "krita-x64-5.3.5.zip", size: 227826063, sizeText: "217 MB", host: "download.kde.org",
    source: "https://download.kde.org/stable/krita/5.3.5/krita-x64-5.3.5.zip",
    sha256: "9a14d5c6330516d803f8a67c7edde50a49261064ec1e0f8318c75f35dfcf3e50",
  },
  libresprite: {
    file: "libresprite-v1.3-windows-x86_64.zip", size: 43595037, sizeText: "42 MB", host: "github.com",
    source: "https://github.com/LibreSprite/LibreSprite/releases/download/v1.3/libresprite-v1.3-windows-x86_64.zip",
    sha256: "8408d2f962121948e9fbee053756b5e1e7e88d6d645120574d13fca66d475874",
  },
  audacity: {
    file: "audacity-win-4.0.2-x86_64.7z", size: 44336109, sizeText: "42 MB", host: "github.com",
    source: "https://github.com/audacity/audacity/releases/download/Audacity-4.0.2/audacity-win-4.0.2-x86_64.7z",
    sha256: "6f375602254672b4f0db959e8b1e6fd46a97462aeab85b7ff21e1e9d9a54c5b3",
  },
  nakama: {
    file: "nakama-3.42.0-windows-amd64.tar.gz", size: 20004082, sizeText: "19 MB", host: "github.com",
    source: "https://github.com/heroiclabs/nakama/releases/download/v3.42.0/nakama-3.42.0-windows-amd64.tar.gz",
    sha256: "79384b422fd1991d3d83985684579ad046d904c143ebda784f35dfe3e14068ae",
  },
};
const fixedDigestTools = {
  ...newAuto,
  "kaykit-adventurers": {
    file: "kaykit-adventurers-672074b.zip", size: KAYKIT_SIZE, sizeText: "6 MB", host: "codeload.github.com",
    source: "https://codeload.github.com/KayKit-Game-Assets/KayKit-Character-Pack-Adventures-1.0/zip/672074b73ba276876a19e8816ecdc5241817ab47",
    sha256: KAYKIT_SHA256,
  },
};
const meta = {
  godot: [false, true, true, "headless_cli"],
  "godot-templates": [false, true, true, "engine_managed"],
  blender: [false, true, true, "headless_script"],
  "kaykit-adventurers": [false, true, true, "asset_only"],
  krita: [false, true, true, "cli_export"],
  libresprite: [false, true, true, "batch_cli"],
  aseprite: [true, false, false, "batch_cli_if_installed"],
  audacity: [false, true, true, "open"],
  nakama: [false, true, true, "cli_server"],
  postgres: [false, true, false, "cli_server"],
  redis: [false, true, false, "cli_server"],
  git: [false, true, false, "cli"],
};
const licences = {
  godot: /^MIT$/, "godot-templates": /^MIT$/, blender: /^GPL/, "kaykit-adventurers": /^CC0$/,
  krita: /^GPL-3\.0$/, libresprite: /^GPL-2\.0$/, aseprite: /proprietary/i, audacity: /^GPL-3\.0$/,
  nakama: /^Apache-2\.0$/, postgres: /^PostgreSQL$/, redis: /^AGPL-3\.0-only OR /, git: /^GPL$/,
};
try {
  check("status --json lists all 12 ids once in catalogue order", JSON.stringify(status.tools.map((t) => t.id)) === JSON.stringify(expectedIds) && Boolean(status.root), statusRun);
  check("status --json exits 0 only when every id is ready, else 3", statusRun.code === (status.tools.every((t) => t.ready) ? 0 : 3), statusRun);
  const required = ["id", "ready", "path", "version", "old", "what", "licence", "paid", "open_source", "installable", "automation", "automation_note"];
  const shapeErrors = [];
  for (const t of status.tools) {
    for (const key of required) if (!(key in t)) shapeErrors.push(`${t.id} missing ${key}`);
    if (typeof t.ready !== "boolean" || typeof t.paid !== "boolean" || typeof t.open_source !== "boolean" || typeof t.installable !== "boolean" || !Array.isArray(t.old)) shapeErrors.push(`${t.id} has wrong field types`);
  }
  check("every status entry carries the required machine metadata", shapeErrors.length === 0, statusRun, shapeErrors.join("; "));
  const metaErrors = [];
  for (const [id, [paid, openSource, installable, automation]] of Object.entries(meta)) {
    const t = byId[id];
    if (t.paid !== paid || t.open_source !== openSource || t.installable !== installable || t.automation !== automation) metaErrors.push(`${id}: paid=${t.paid} open_source=${t.open_source} installable=${t.installable} automation=${t.automation}`);
    if (!licences[id].test(t.licence)) metaErrors.push(`${id}: licence=${t.licence}`);
  }
  check("open-source, paid, installable, automation and licence facts match the catalogue", metaErrors.length === 0, statusRun, metaErrors.join("; "));
  const factErrors = [];
  for (const [id, want] of Object.entries(newAuto)) {
    const t = byId[id];
    if (t.source !== want.source || t.sizeBytes !== want.size || t.sha256 !== want.sha256) factErrors.push(`${id}: source/size/sha mismatch`);
  }
  check("new auto tools expose pinned official source, byte size and SHA-256", factErrors.length === 0, statusRun, factErrors.join("; "));
  const pinnedInstallables = ["godot", "godot-templates", "blender", "kaykit-adventurers", "krita", "libresprite", "audacity", "nakama"];
  const actualInstallables = status.tools.filter((t) => t.installable).map((t) => t.id);
  const unpinned = status.tools.filter((t) => t.installable && !(typeof t.sha256 === "string" && /^[0-9a-f]{64}$/.test(t.sha256) && Number.isFinite(t.sizeBytes) && typeof t.source === "string" && t.source.startsWith("https://")));
  check("only the eight pinned free/open tools are installable and none lacks a fixed SHA-256 or size", JSON.stringify(actualInstallables) === JSON.stringify(pinnedInstallables) && unpinned.length === 0, statusRun, `installables=${actualInstallables.join(",")}; unpinned=${unpinned.map((t) => t.id).join(",")}`);
  const kk = byId["kaykit-adventurers"];
  check("KayKit is pinned to its official cached archive SHA-256 and exact byte size", kk.ready === true && kk.installable === true && kk.sha256 === KAYKIT_SHA256 && kk.sizeBytes === KAYKIT_SIZE && kk.source === fixedDigestTools["kaykit-adventurers"].source, statusRun, JSON.stringify(kk));
  check("git is found on this PC as a ready, look-only CLI", byId.git.ready && byId.git.version === "2.53.0" && byId.git.path.toLowerCase().endsWith("git.exe") && !byId.git.installable, statusRun, JSON.stringify(byId.git));
  const pg = byId.postgres;
  check("postgres 18.7 is found first through WSL Ubuntu with service binary metadata", pg.ready && pg.version === "18.7" && pg.via === "wsl" && pg.distro === "Ubuntu" && pg.path === pg.linuxPath && /^\/usr\/lib\/postgresql\/\d+\/bin\/postgres$/.test(pg.path) && pg.binDir === dirname(pg.path).replace(/\\/g, "/") && pg.clientPath === "/usr/bin/psql" && pg.executables?.postgres === pg.path && pg.executables?.initdb === `${pg.binDir}/initdb` && pg.executables?.pg_ctl === `${pg.binDir}/pg_ctl` && pg.executables?.psql === `${pg.binDir}/psql`, statusRun, JSON.stringify(pg));
  const rd = byId.redis;
  check("redis 8.0.5 is found through WSL Ubuntu with server and client metadata", rd.ready && rd.version === "8.0.5" && rd.via === "wsl" && rd.distro === "Ubuntu" && rd.path === "/usr/bin/redis-server" && rd.linuxPath === rd.path && rd.binDir === "/usr/bin" && rd.clientPath === "/usr/bin/redis-cli" && rd.executables?.server === rd.path && rd.executables?.cli === "/usr/bin/redis-cli", statusRun, JSON.stringify(rd));
  const humanStatus = go(["status"]);
  const summary = humanStatus.stdout.match(/^GAME-TOOLS ready=(\d+) missing=(\d+) root=(.+)$/m);
  check("default human status keeps its summary shape and counts every id", Boolean(summary) && Number(summary[1]) + Number(summary[2]) === 12 && Number(summary[1]) === status.tools.filter((t) => t.ready).length && humanStatus.code === statusRun.code, humanStatus);

  let r = go(["path", "godot", "--json"]);
  check("path godot --json prints the same status object as status", r.code === 0 && JSON.stringify(asJson(r.stdout)) === JSON.stringify(byId.godot), r);
  r = go(["path", "postgres", "--json"]);
  check("path postgres --json includes WSL path, binDir and executables", r.code === 0 && JSON.stringify(asJson(r.stdout)) === JSON.stringify(byId.postgres), r);
  r = go(["path", "krita", "--json", "--root", empty], { env: bare });
  const missingPath = asJson(r.stdout);
  check("path --json for a missing tool prints one status object and exits 3", r.code === 3 && missingPath?.id === "krita" && missingPath.ready === false && missingPath.path === null && missingPath.installable === true && r.stderr === "", r);

  r = go(["ensure", "all", "--yes"]);
  check("second ensure all skips the original four and uses no network", r.code === 0 && (r.stdout.match(/^SKIP/gm) || []).length === 4 && /skipped=4 installed=0/.test(r.stdout) && !/NETWORK/.test(r.out), r);
  r = go(["ensure", "all", "--yes", "--json"]);
  let j = asJson(r.stdout);
  check("ensure all --yes --json keeps all as the original four and prints one object", r.code === 0 && j?.ok === true && JSON.stringify(j.requested) === JSON.stringify(legacyIds) && j.skipped.length === 4 && j.installed.length === 0 && j.missing.length === 0 && j.failed.length === 0 && r.stderr === "" && !/NETWORK/.test(r.out), r);

  r = go(["ensure", "blender", "--yes", "--root", empty], { env: { ...bare, PATH: `${dirname(at.blender)};C:\\Windows\\System32` } });
  check("a Blender installed elsewhere is found on PATH", r.code === 0 && /^SKIP/m.test(r.stdout) && !/NETWORK/.test(r.out), r);
  const pf = join(tmp, "Godot_4.8"); mkdirSync(pf); copyFileSync(at.godot, join(pf, "godot.exe"));
  r = go(["ensure", "godot", "--yes", "--root", empty], { env: bare });
  check("a Godot under Program Files is found without PATH", r.code === 0 && r.stdout.includes(pf) && /^SKIP/m.test(r.stdout) && !/NETWORK/.test(r.out), r);
  rmSync(pf, { recursive: true });
  const left = join(tmp, "Blender Foundation", "Blender 5.3"); mkdirSync(left, { recursive: true }); writeFileSync(join(left, "blender.exe"), "left over");
  r = go(["ensure", "blender", "--root", empty], { env: bare });
  check("a leftover folder that does not answer is not called installed", r.code === 3 && /^NEEDS/m.test(r.stdout) && !/NETWORK/.test(r.out), r);
  r = go(["ensure", "blender", "--root", empty], { env: bare });
  check("without --yes blender is only listed with size and source", r.code === 3 && /406 MB/.test(r.stdout) && r.stdout.includes("download.blender.org") && !/NETWORK|INSTALL/.test(r.out), r);
  r = go(["ensure", "unity"]);
  check("an unknown tool is a usage error", r.code === 2, r);
  r = go(["path", "godot"]);
  check("path prints only the original executable", r.code === 0 && r.stdout.trim() === at.godot, r);

  r = go(["ensure", "postgres", "redis", "--yes", "--json", "--root", empty], { env: bare });
  j = asJson(r.stdout);
  check("WSL postgres and redis are skipped on --yes without downloads", r.code === 0 && j?.ok === true && JSON.stringify(j.skipped.map((t) => t.id)) === JSON.stringify(["postgres", "redis"]) && j.installed.length === 0 && j.missing.length === 0 && j.failed.length === 0 && r.stderr === "" && !/NETWORK/.test(r.out), r);
  r = go(["ensure", "git", "krita", "--json", "--root", empty], { env: { ...bare, PATH: `${dirname(at.git)};C:\\Windows\\System32` } });
  j = asJson(r.stdout);
  check("ensure --json mixes skipped and missing ids with exit 3", r.code === 3 && j?.ok === false && JSON.stringify(j.requested) === JSON.stringify(["git", "krita"]) && j.skipped.length === 1 && j.skipped[0].id === "git" && j.missing.length === 1 && j.missing[0].id === "krita" && j.installed.length === 0 && j.failed.length === 0 && r.stderr === "", r);
  r = go(["ensure", "git", "--yes", "--json", "--root", empty], { env: bare });
  j = asJson(r.stdout);
  check("git is look-only: missing tells the owner to install it and never fetches", r.code === 3 && j?.ok === false && j.missing.length === 1 && j.missing[0].id === "git" && /look-only/i.test(j.missing[0].reason) && /install Git yourself/i.test(j.missing[0].reason) && j.failed.length === 0 && j.installed.length === 0 && r.stderr === "" && !/NETWORK/.test(r.out), r);

  r = go(["ensure", "aseprite", "--yes", "--json", "--root", empty], { env: bare });
  j = asJson(r.stdout);
  check("aseprite is refused as paid/proprietary, exits 1 and never fetches", r.code === 1 && j?.ok === false && j.failed.length === 1 && j.failed[0].id === "aseprite" && /paid/i.test(j.failed[0].error) && /proprietary/i.test(j.failed[0].error) && /libresprite/i.test(j.failed[0].error) && j.installed.length === 0 && j.skipped.length === 0 && j.missing.length === 0 && r.stderr === "" && !/NETWORK/.test(r.out) && !existsSync(join(empty, "_downloads")) && !existsSync(join(empty, "tools.json")), r);
  r = go(["ensure", "aseprite", "--yes", "--root", empty], { env: bare });
  check("human aseprite refusal names paid/libresprite and uses no network", r.code === 1 && /^REFUSED\s+aseprite\b/m.test(r.stdout) && /paid/i.test(r.stdout) && /libresprite/i.test(r.stdout) && !/NETWORK/.test(r.out), r);

  for (const [id, want] of Object.entries(fixedDigestTools)) {
    r = go(["ensure", id, "--root", empty], { env: bare });
    check(`${id} missing in isolated root lists file, size and source without network`, r.code === 3 && new RegExp(`^NEEDS\\s+${id}\\b`, "m").test(r.stdout) && r.stdout.includes(want.file) && r.stdout.includes(want.sizeText) && r.stdout.includes(`from ${want.host}`) && !/NETWORK|INSTALL/.test(r.out), r);
    r = go(["ensure", id, "--json", "--root", empty], { env: bare });
    j = asJson(r.stdout);
    const m = j?.missing?.[0];
    check(`${id} ensure --json without --yes is one structured missing object with exit 3`, r.code === 3 && j?.ok === false && JSON.stringify(j.requested) === JSON.stringify([id]) && j.skipped.length === 0 && j.installed.length === 0 && j.failed.length === 0 && j.missing.length === 1 && m.id === id && m.file === want.file && m.source === want.source && m.sizeBytes === want.size && m.sha256 === want.sha256 && m.installable === true && m.open_source === true && typeof m.reason === "string" && r.stderr === "" && !/NETWORK/.test(r.out), r);
  }
  for (const [id, want] of Object.entries(fixedDigestTools)) {
    const badRoot = join(tmp, `bad-checksum-${id}`);
    r = go(["ensure", id, "--yes", "--json", "--root", badRoot], { env: bare, preload: fakeFetch });
    j = asJson(r.stdout);
    const fetchLines = r.stderr.split(/\r?\n/).filter((line) => line.startsWith("FAKE-FETCH "));
    const err = j?.failed?.[0]?.error || "";
    check(`${id} wrong SHA-256 is refused, exits 1 and deletes .part`, r.code === 1 && j?.ok === false && JSON.stringify(j.requested) === JSON.stringify([id]) && j.installed.length === 0 && j.skipped.length === 0 && j.missing.length === 0 && j.failed.length === 1 && j.failed[0].id === id && err.includes(want.file) && /has sha256 [0-9a-f]{64}/.test(err) && err.includes(`expected ${want.sha256}`) && /the file was deleted/.test(err) && fetchLines.length === 1 && fetchLines[0] === `FAKE-FETCH ${want.source}` && !/NETWORK/.test(r.out) && !existsSync(join(badRoot, "_downloads", `${want.file}.part`)) && !existsSync(join(badRoot, "_downloads", want.file)) && !existsSync(join(badRoot, "tools.json")), r, `stdout=${r.stdout.slice(0, 500)} stderr=${r.stderr.slice(0, 500)}`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
console.log(`TOOL CASES ${n} | BAD ${bad}`);
process.exit(bad ? 1 : 0);
