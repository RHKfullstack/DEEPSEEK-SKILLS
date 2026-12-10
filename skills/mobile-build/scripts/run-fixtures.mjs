#!/usr/bin/env node
// Runs check-app.mjs on every fixture and compares the exit code and the finding codes with what the
// case expects. Prints one CASE line each and "CASES n | MISMATCH m"; exits 1 on any mismatch.
//   node run-fixtures.mjs [--only name] [--keep] [--browser exe]
//   node run-fixtures.mjs --desktop [--electron <node_modules/electron/dist>] [--only name] [--keep]
//   node run-fixtures.mjs --mobile [--only name] [--keep]
// The desktop cases need an Electron runtime: npm install electron in any scratch folder, run
// node node_modules/electron/install.js once, and pass that dist folder (or run from that folder).
// The mobile cases need the Android SDK (aapt2, zipalign, apksigner, d8) and a JDK: set ANDROID_HOME.
// The two PASS cases also need a device or emulator: without one they print SKIP, not a failure.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CASES, buildCase } from "./fixtures/build.mjs";
import { DESKTOP_CASES, buildDesktopCase, prepareRuntime } from "./fixtures/desktop.mjs";
import { MOBILE_CASES, buildMobileCase, mobileSdk } from "./fixtures/mobile.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const GATE = join(HERE, "check-app.mjs");
const argv = process.argv.slice(2);
const desktop = argv.includes("--desktop");
const mobile = argv.includes("--mobile");
const PARALLEL = mobile ? 1 : desktop ? 2 : 3;
const only = argv.includes("--only") ? argv[argv.indexOf("--only") + 1] : null;
const keep = argv.includes("--keep");
const browser = argv.includes("--browser") ? argv[argv.indexOf("--browser") + 1] : null;
const electronDist = argv.includes("--electron") ? argv[argv.indexOf("--electron") + 1] : join(process.cwd(), "node_modules", "electron", "dist");
const childEnv = { ...process.env };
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
if (mobile) {
  let sdk;
  try {
    sdk = mobileSdk();
  } catch (e) {
    console.log(`BLOCKED ${e.message}`);
    process.exit(2);
  }
  // The gate finds aapt2 and adb through these when it is not given --aapt2 / --adb.
  if (!childEnv.ANDROID_HOME) childEnv.ANDROID_HOME = sdk.root;
  if (!childEnv.ANDROID_SDK_ROOT) childEnv.ANDROID_SDK_ROOT = sdk.root;
}

function run(args) {
  return new Promise((ok) => {
    const p = spawn(process.execPath, [GATE, ...args], { stdio: ["ignore", "pipe", "pipe"], env: childEnv });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (code) => ok({ code, out, err }));
  });
}

async function runCase(kase) {
  const dir = mkdtempSync(join(tmpdir(), `app-fixture-${kase.name}-`));
  let exe = null;
  let apk = null;
  let blocked = null;
  try {
    if (desktop) exe = buildDesktopCase(dir, kase, runtime);
    else if (mobile) apk = buildMobileCase(dir, kase);
    else buildCase(dir, kase);
  } catch (e) {
    blocked = e.message;
  }
  if (blocked) {
    if (!keep) rmSync(dir, { recursive: true, force: true });
    return { kase, res: { code: null, out: "", err: blocked }, codes: [], ok: false, blocked, dir };
  }
  const extra = kase.args || [];
  const args = ["--root", kase.root || dir, "--out", join(dir, ".work", "app-check"), "--json"];
  if (desktop && !extra.includes("--exe")) args.push("--exe", exe);
  if (mobile && !extra.includes("--apk")) args.push("--apk", apk);
  if (!desktop && !mobile && !extra.includes("--dist")) args.push("--dist", "dist");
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
  const excludes = kase.exclude || [];
  const codesOk = kase.codes ? codes.length === 0 : wantCodes.every((c) => codes.includes(c)) && excludes.every((c) => !codes.includes(c));
  const exitOk = kase.exitAnyOf ? kase.exitAnyOf.includes(res.code) : res.code === kase.exit;
  const skip = mobile && kase.device && res.code === 2 && /no emulator or phone attached|is unauthorized|is offline|no adb found|adb could not list|more than one device is attached/.test(res.err);
  const ok = !skip && exitOk && codesOk;
  if (!keep && !skip) rmSync(dir, { recursive: true, force: true });
  return { kase, res, codes, ok, skip: Boolean(skip), dir };
}

const list = (mobile ? MOBILE_CASES : desktop ? DESKTOP_CASES : CASES).filter((c) => !only || c.name === only);
const results = [];
for (let i = 0; i < list.length; i += PARALLEL) results.push(...(await Promise.all(list.slice(i, i + PARALLEL).map(runCase))));
let bad = 0;
let blocked = 0;
let skipped = 0;
for (const r of results) {
  if (r.blocked) blocked++;
  else if (r.skip) skipped++;
  else if (!r.ok) bad++;
  const expected = r.blocked ? "blocked" : r.skip ? "skip" : `expected=${r.kase.exitAnyOf ? r.kase.exitAnyOf.join("|") : r.kase.exit}`;
  const verdict = r.blocked ? `BLOCKED ${r.blocked}` : r.skip ? "SKIP no device attached" : r.ok ? "ok" : "MISMATCH";
  console.log(`CASE ${r.kase.name.padEnd(24)} exit=${r.res.code === null ? "none" : r.res.code} ${expected} codes=[${r.codes.join(",")}]${r.kase.include ? ` must-include=[${r.kase.include.join(",")}]` : ""}${r.kase.exclude ? ` must-exclude=[${r.kase.exclude.join(",")}]` : ""} -> ${verdict}${keep ? ` ${r.dir}` : ""}`);
  if (!r.ok && !r.skip && !r.blocked) {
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
console.log(`${desktop ? "DESKTOP " : mobile ? "MOBILE " : ""}CASES ${results.length - skipped} | MISMATCH ${bad}`);
if (mobile && skipped) console.log(`SKIPPED ${skipped} (needs a device)`);
process.exit(bad || blocked ? 1 : 0);
