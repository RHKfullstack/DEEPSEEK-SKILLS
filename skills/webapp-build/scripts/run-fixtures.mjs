#!/usr/bin/env node
// Runs check-app.mjs on every fixture and compares the exit code and the finding codes with what the
// case expects. Prints one CASE line each and "CASES n | MISMATCH m"; exits 1 on any mismatch.
//   node run-fixtures.mjs [--only name] [--keep] [--browser exe]
//   node run-fixtures.mjs --desktop [--electron <node_modules/electron/dist>] [--only name] [--keep]
// The desktop cases need an Electron runtime: npm install electron in any scratch folder, run
// node node_modules/electron/install.js once, and pass that dist folder (or run from that folder).
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CASES, buildCase } from "./fixtures/build.mjs";
import { DESKTOP_CASES, buildDesktopCase, prepareRuntime } from "./fixtures/desktop.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = join(HERE, "check-app.mjs");
const desktop = process.argv.includes("--desktop");
const PARALLEL = desktop ? 2 : 3;

const argv = process.argv.slice(2);
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1] : null;
const keep = argv.includes("--keep");
const browser = argv.includes("--browser") ? argv[argv.indexOf("--browser") + 1] : null;
const electronDist = argv.includes("--electron") ? argv[argv.indexOf("--electron") + 1] : join(process.cwd(), "node_modules", "electron", "dist");
let runtime = null;
let runtimeDir = null;
if (desktop) {
  if (!existsSync(join(electronDist, "electron.exe")) && !existsSync(join(electronDist, "electron"))) {
    console.log(`BLOCKED no Electron runtime at ${electronDist} - npm install electron in a scratch folder, run node node_modules/electron/install.js, and pass --electron <that folder>/node_modules/electron/dist`);
    process.exit(2);
  }
  runtimeDir = mkdtempSync(join(tmpdir(), "app-desktop-runtime-"));
  runtime = prepareRuntime(electronDist, runtimeDir);
}

function run(args) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [GATE, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (code) => ok({ code, out, err }));
  });
}

async function runCase(kase) {
  const dir = mkdtempSync(join(tmpdir(), `app-fixture-${kase.name}-`));
  const exe = desktop ? buildDesktopCase(dir, kase, runtime) : buildCase(dir, kase) && null;
  const extra = kase.args || [];
  const args = ["--root", dir, "--out", join(dir, ".work", "app-check"), "--json"];
  if (desktop && !extra.includes("--exe")) args.push("--exe", exe);
  if (!desktop && !extra.includes("--dist")) args.push("--dist", "dist");
  if (browser && !extra.includes("--browser")) args.push("--browser", browser);
  const res = await run([...args, ...extra]);
  let codes = [];
  if (res.code !== 2) {
    try {
      codes = [...new Set(JSON.parse(res.out).findings.map((f) => f.code))].sort();
    } catch {
      codes = ["(unparsable output)"];
    }
  }
  const wantCodes = kase.include || kase.codes || [];
  const codesOk = kase.codes ? codes.length === 0 : wantCodes.every((c) => codes.includes(c));
  const ok = res.code === kase.exit && codesOk;
  if (!keep) rmSync(dir, { recursive: true, force: true });
  return { kase, res, codes, ok, dir };
}

const list = (desktop ? DESKTOP_CASES : CASES).filter((c) => !only || c.name === only);
const results = [];
for (let i = 0; i < list.length; i += PARALLEL) results.push(...(await Promise.all(list.slice(i, i + PARALLEL).map(runCase))));
let bad = 0;
for (const r of results) {
  if (!r.ok) bad++;
  console.log(`CASE ${r.kase.name.padEnd(24)} exit=${r.res.code} expected=${r.kase.exit} codes=[${r.codes.join(",")}]${r.kase.include ? ` must-include=[${r.kase.include.join(",")}]` : ""} -> ${r.ok ? "ok" : "MISMATCH"}${keep ? ` ${r.dir}` : ""}`);
  if (!r.ok) {
    let detail = r.res.err.trim();
    try {
      detail = JSON.parse(r.res.out).findings.map((f) => `${f.code} ${f.where}: ${f.msg}`).join("\n    ");
    } catch {
      /* usage output is plain text */
    }
    console.log(`    ${detail.slice(0, 2000)}`);
  }
}
if (runtimeDir) rmSync(runtimeDir, { recursive: true, force: true });
console.log(`${desktop ? "DESKTOP " : ""}CASES ${results.length} | MISMATCH ${bad}`);
process.exit(bad ? 1 : 0);
