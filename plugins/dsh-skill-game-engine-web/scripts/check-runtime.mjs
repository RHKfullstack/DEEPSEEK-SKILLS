#!/usr/bin/env node
// Owns the runtime content gate: opens the built game in headless Chrome or Edge, visits every
// inventory scene through window.__game, and proves the art is on screen and the world moves.
//
// Usage:
//   node check-runtime.mjs --root <project> (--dist <dir> | --url <http://127.0.0.1:...>)
//                          [--content content/game-content.json] [--out <dir>] [--browser <exe>]
//                          [--settle 1500] [--gap 700] [--json]
// Exit: 0 pass, 1 findings, 2 usage error or no browser.

import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, imageStats, changedFraction } from "./lib/png.mjs";

const VIEW_W = 1280;
const VIEW_H = 720;
const CONTRACT_TIMEOUT_MS = 20000;
const GOTO_TIMEOUT_MS = 15000;
const MAX_SHAPE_SHARE = 0.2;
const MIN_SCREEN_COLOURS = 256;
const MAX_SCREEN_DOMINANT = 0.45;
const MIN_CHANGED = 0.003;
const INTERNAL = new Set(["__DEFAULT", "__WHITE", "__NORMAL"]);
const CONTRACT = ["scenes", "goto", "probe", "buttons", "state"];
const MAX_BUTTONS = 24;
// Frame times are reported, never judged: headless Chrome on a software renderer is not the player's
// machine. The release numbers come from game-quality-gate on real hardware.
const FRAME_SAMPLE_MS = 1000;
const FRAMES_JS = `new Promise((ok) => { const t = []; let last = performance.now(); const end = last + ${FRAME_SAMPLE_MS}; const f = (now) => { t.push(now - last); last = now; if (now < end) requestAnimationFrame(f); else ok(t); }; requestAnimationFrame(f); })`;

/** Nearest-rank percentile, the method game-quality-gate pins. */
function percentile(sorted, p) {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}
const CLICK_SETTLE_MS = 400;
const NAVIGABLE_KINDS = new Set(["menu", "hub", "town", "city", "map"]);
const CLICK_SIGNATURE = "JSON.stringify([window.__game.probe().scenes, window.__game.state(), window.__game.buttons().map((b) => b.label).sort()])";
const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ogg": "audio/ogg", ".mp3": "audio/mpeg", ".wav": "audio/wav", ".woff2": "font/woff2", ".ttf": "font/ttf" };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const a = { root: null, dist: null, url: null, content: "content/game-content.json", out: null, browser: null, settle: 1500, gap: 700, json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--json") a.json = true;
    else if (["--root", "--dist", "--url", "--content", "--out", "--browser"].includes(k)) a[k.slice(2)] = argv[++i];
    else if (k === "--settle" || k === "--gap") a[k.slice(2)] = Number(argv[++i]);
    else return { error: `unknown argument ${k}` };
  }
  if (!a.root) return { error: "--root <project> is required" };
  if (!a.dist === !a.url) return { error: "give exactly one of --dist <dir> or --url <url>" };
  return a;
}

function serve(dir) {
  return new Promise((ok) => {
    const server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
      let file = normalize(join(dir, path));
      if (!file.startsWith(normalize(dir))) {
        res.writeHead(403).end();
        return;
      }
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "Content-Type": MIME[extname(file).toLowerCase()] || "application/octet-stream" });
      res.end(readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => ok(server));
  });
}

async function launch(exe) {
  const profile = mkdtempSync(join(tmpdir(), "game-runtime-"));
  const proc = spawn(exe, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    `--window-size=${VIEW_W},${VIEW_H}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "--autoplay-policy=no-user-gesture-required",
    "about:blank",
  ], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) throw new Error("the browser did not open a DevTools port");
  const port = Number(readFileSync(portFile, "utf8").split(/\r?\n/)[0]);
  const exited = new Promise((ok) => proc.once("exit", ok));
  const close = async () => {
    try {
      proc.kill();
    } catch {
      /* already gone */
    }
    await Promise.race([exited, sleep(5000)]);
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        rmSync(profile, { recursive: true, force: true });
        return;
      } catch {
        await sleep(300); // Chrome's helper processes release their files a moment after exit
      }
    }
  };
  return { port, close };
}

async function connect(port) {
  const target = await (await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })).json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, bad) => {
    ws.onopen = ok;
    ws.onerror = bad;
  });
  let id = 0;
  const pending = new Map();
  const listeners = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, bad } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) bad(new Error(msg.error.message));
      else ok(msg.result);
    } else if (msg.method) listeners.forEach((l) => l(msg));
  };
  const send = (method, params = {}) =>
    new Promise((ok, bad) => {
      pending.set(++id, { ok, bad });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { send, on: (l) => listeners.push(l), close: () => ws.close() };
}

async function evaluate(cdp, expression, timeoutMs = GOTO_TIMEOUT_MS) {
  const res = await Promise.race([
    cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
    sleep(timeoutMs).then(() => ({ timeout: true })),
  ]);
  if (res.timeout) throw new Error(`timed out after ${timeoutMs} ms: ${expression}`);
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}

async function click(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

/** Clicks every control in every inventory scene; a click that changes nothing is a dead button. */
async function checkButtons(cdp, doc, declared, report, fail) {
  const worldIds = new Set((doc.scenes || []).map((s) => s.id));
  const ownButtons = async (id) => (await evaluate(cdp, "window.__game.buttons()")).filter((b) => b.scene === id || !worldIds.has(b.scene));
  for (const sc of doc.scenes || []) {
    if (!declared.includes(sc.id)) continue;
    const entry = report.scenes.find((s) => s.id === sc.id);
    try {
      await evaluate(cdp, `window.__game.goto(${JSON.stringify(sc.id)})`);
    } catch (e) {
      fail("R03", `scenes[${sc.id}]`, `goto failed while checking controls: ${e.message}`);
      continue;
    }
    await sleep(CLICK_SETTLE_MS);
    const first = await ownButtons(sc.id);
    if (entry) entry.buttons = first.map((b) => b.label);
    if (first.length === 0 && NAVIGABLE_KINDS.has(sc.kind)) fail("R11", `scenes[${sc.id}]`, `a ${sc.kind} scene with no control - the player is stuck here`);
    const dead = [];
    for (let i = 0; i < Math.min(first.length, MAX_BUTTONS); i++) {
      if (i > 0) {
        try {
          await evaluate(cdp, `window.__game.goto(${JSON.stringify(sc.id)})`);
        } catch (e) {
          fail("R03", `scenes[${sc.id}]`, `goto failed after clicking "${first[i - 1].label}": ${e.message}`);
          break;
        }
        await sleep(CLICK_SETTLE_MS);
      }
      const b = (await ownButtons(sc.id))[i] ?? first[i];
      const before = await evaluate(cdp, CLICK_SIGNATURE);
      await click(cdp, b.x, b.y);
      await sleep(CLICK_SETTLE_MS);
      if ((await evaluate(cdp, CLICK_SIGNATURE)) === before) dead.push(b.label);
    }
    if (dead.length) fail("R10", `scenes[${sc.id}]`, `clicking ${dead.map((d) => `"${d}"`).join(", ")} changed nothing - every control changes the screen, the game state, or shows a message`);
  }
}

async function screenshot(cdp) {
  const { data } = await cdp.send("Page.captureScreenshot", { format: "png" });
  return Buffer.from(data, "base64");
}

export async function checkRuntime(opts) {
  const findings = [];
  const fail = (code, where, msg) => findings.push({ code, where, msg });
  const root = resolve(opts.root);
  const doc = JSON.parse(readFileSync(resolve(root, opts.content), "utf8"));
  const inventory = new Set((doc.assets || []).map((a) => a.id));
  const out = resolve(opts.out || join(root, ".work", "game-runtime"));
  mkdirSync(out, { recursive: true });

  const exe = opts.browser || BROWSERS.find((b) => existsSync(b));
  if (!exe || !existsSync(exe)) return { usage: "no Chrome or Edge found; pass --browser <path>" };

  let server = null;
  let url = opts.url;
  if (opts.dist) {
    const dist = resolve(root, opts.dist);
    if (!existsSync(join(dist, "index.html"))) return { usage: `${dist} has no index.html - build the game first` };
    server = await serve(dist);
    url = `http://127.0.0.1:${server.address().port}/`;
  }
  const origin = new URL(url).origin;
  const browser = await launch(exe);
  const cdp = await connect(browser.port);
  const pageErrors = [];
  cdp.on((m) => {
    if (m.method === "Runtime.exceptionThrown") pageErrors.push(`uncaught: ${m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text}`);
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") pageErrors.push(`console.error: ${m.params.args.map((x) => x.value ?? x.description).join(" ")}`);
    if (m.method === "Network.responseReceived") {
      const r = m.params.response;
      if (r.status >= 400 && r.url.startsWith(origin) && !r.url.endsWith("/favicon.ico")) pageErrors.push(`HTTP ${r.status}: ${r.url}`);
    }
    if (m.method === "Network.loadingFailed" && !m.params.canceled) pageErrors.push(`load failed: ${m.params.errorText}`);
  });
  const report = { url, browser: exe, scenes: [] };
  try {
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.navigate", { url });

    const started = Date.now();
    let ready = false;
    while (Date.now() - started < CONTRACT_TIMEOUT_MS) {
      try {
        ready = await evaluate(cdp, `!!(window.__game && ${CONTRACT.map((k) => `typeof window.__game.${k} === 'function'`).join(" && ")})`, 2000);
      } catch {
        ready = false;
      }
      if (ready) break;
      await sleep(250);
    }
    if (!ready) {
      fail("R02", "window.__game", `no ${CONTRACT.map((k) => `${k}()`).join("/")} within ${CONTRACT_TIMEOUT_MS / 1000} s - install the probe from game-engine-web, after new Phaser.Game(...)`);
    } else {
      const declared = await evaluate(cdp, "window.__game.scenes()");
      report.engineScenes = declared;
      const sounds = (doc.assets || []).filter((a) => a.kind === "music" || a.kind === "sfx").map((a) => a.id);
      let soundsChecked = false;
      for (const sc of doc.scenes || []) {
        const entry = { id: sc.id };
        report.scenes.push(entry);
        if (!declared.includes(sc.id)) {
          fail("R03", `scenes[${sc.id}]`, `the engine has no scene "${sc.id}" (it has ${declared.join(", ")}) - scene keys must equal inventory ids`);
          continue;
        }
        try {
          await evaluate(cdp, `window.__game.goto(${JSON.stringify(sc.id)})`);
        } catch (e) {
          fail("R03", `scenes[${sc.id}]`, `goto failed: ${e.message}`);
          continue;
        }
        await sleep(opts.settle);
        await evaluate(cdp, "window.__game.probe()");
        const shotA = await screenshot(cdp);
        await sleep(opts.gap);
        const probe = await evaluate(cdp, "window.__game.probe()");
        const shotB = await screenshot(cdp);
        writeFileSync(join(out, `${sc.id}-a.png`), shotA);
        writeFileSync(join(out, `${sc.id}-b.png`), shotB);
        let frames = null;
        try {
          const t = (await evaluate(cdp, FRAMES_JS, FRAME_SAMPLE_MS + 4000)).slice(1).sort((x, y) => x - y);
          if (t.length) frames = { samples: t.length, p50: Number(percentile(t, 50).toFixed(2)), p95: Number(percentile(t, 95).toFixed(2)), max: Number(t[t.length - 1].toFixed(2)), note: "headless software rendering - a smoke number, not a release measurement" };
        } catch {
          // report-only: a page that cannot be sampled is judged by the other checks
        }
        const imgA = decodePng(shotA);
        const imgB = decodePng(shotB);
        const stats = imageStats(imgA);
        const changed = changedFraction(imgA, imgB);
        Object.assign(entry, { probe, frames, screen: { colours: stats.distinctColours, dominantShare: Number(stats.dominantShare.toFixed(3)), changed: Number(changed.toFixed(4)) }, shots: [`${sc.id}-a.png`, `${sc.id}-b.png`] });

        if (!probe.scenes.includes(sc.id)) fail("R03", `scenes[${sc.id}]`, `after goto the active scenes are ${probe.scenes.join(", ")}`);
        const want = [...(sc.layers || []), ...(sc.actors || [])];
        const missing = want.filter((id) => !probe.textures.includes(id));
        if (missing.length) fail("R04", `scenes[${sc.id}]`, `not on screen: ${missing.join(", ")} - every layer and actor in the inventory must render with its asset id as the texture key`);
        const stray = probe.textures.filter((k) => !inventory.has(k) && !INTERNAL.has(k));
        if (stray.includes("__MISSING")) fail("R09", `scenes[${sc.id}]`, "a texture failed to load (__MISSING) - check the path in the inventory");
        const unrecorded = stray.filter((k) => k !== "__MISSING");
        if (unrecorded.length) fail("R09", `scenes[${sc.id}]`, `textures not in the inventory: ${unrecorded.join(", ")} - generated-at-runtime or unrecorded art`);
        const drawn = probe.images + probe.shapes;
        if (drawn === 0 || probe.shapes / drawn > MAX_SHAPE_SHARE) fail("R05", `scenes[${sc.id}]`, `${probe.shapes} shape objects against ${probe.images} images - the scene is drawn with primitives`);
        if (probe.animated < sc.minAnimated) fail("R06", `scenes[${sc.id}]`, `${probe.animated} objects moved in ${opts.gap} ms; the inventory promises ${sc.minAnimated}`);
        if (stats.distinctColours < MIN_SCREEN_COLOURS || stats.dominantShare > MAX_SCREEN_DOMINANT) {
          fail("R07", `scenes[${sc.id}]`, `the screen has ${stats.distinctColours} colours and one colour covers ${(stats.dominantShare * 100).toFixed(0)}% - blank or flat`);
        }
        if (changed < MIN_CHANGED) fail("R08", `scenes[${sc.id}]`, `${(changed * 100).toFixed(2)}% of the screen changed in ${opts.gap} ms - the world is a still picture`);
        if (sounds.length || sc.music) {
          if (!probe.audio) fail("R12", `scenes[${sc.id}]`, "probe() reports no audio - copy templates/probe.js from game-engine-web again");
          else {
            if (!soundsChecked) {
              soundsChecked = true;
              const notLoaded = sounds.filter((id) => !probe.audio.loaded.includes(id));
              if (notLoaded.length) fail("R12", "audio", `not loaded: ${notLoaded.join(", ")} - load every music and sfx asset in Preload with its asset id as the key`);
            }
            if (sc.music && !probe.audio.playing.includes(sc.music)) {
              fail("R12", `scenes[${sc.id}]`, `its music "${sc.music}" is not playing${probe.audio.locked ? " (the sound manager is still locked)" : ""} - start it in create()`);
            }
          }
        }
      }
      await checkButtons(cdp, doc, declared, report, fail);
    }
  } finally {
    cdp.close();
    await browser.close();
    if (server) server.close();
  }
  const uniqueErrors = [...new Set(pageErrors)];
  uniqueErrors.forEach((e) => fail("R01", "page", e));
  report.findings = findings;
  writeFileSync(join(out, "runtime-report.json"), JSON.stringify(report, null, 2));
  return { findings, report, out };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`usage error: ${args.error}`);
    process.exit(2);
  }
  if (!existsSync(resolve(args.root, args.content))) {
    console.error(`usage error: ${args.content} not found under ${args.root} - game-art-pipeline writes it`);
    process.exit(2);
  }
  const res = await checkRuntime(args);
  if (res.usage) {
    console.error(`usage error: ${res.usage}`);
    process.exit(2);
  }
  if (args.json) console.log(JSON.stringify({ findings: res.findings, report: res.report }, null, 2));
  else {
    for (const s of res.report.scenes) {
      if (s.probe) console.log(`SCENE ${s.id}: images=${s.probe.images} shapes=${s.probe.shapes} animated=${s.probe.animated} colours=${s.screen.colours} changed=${(s.screen.changed * 100).toFixed(2)}%${s.frames ? ` frame-p50=${s.frames.p50}ms p95=${s.frames.p95}ms` : ""}`);
    }
    for (const f of res.findings) console.log(`FAIL ${f.code} ${f.where}: ${f.msg}`);
    console.log(`CHECK-RUNTIME scenes=${res.report.scenes.length} findings=${res.findings.length} shots=${res.out} -> ${res.findings.length ? "FAIL" : "PASS"}`);
  }
  process.exit(res.findings.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
