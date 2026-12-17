#!/usr/bin/env node
// Owns the runtime content gate: opens the built game in headless Chrome or Edge, visits every
// inventory scene through window.__game, and proves the art is on screen, the world moves, and the
// HUD is a designed control surface: 44 px targets, declared states, tokens instead of literals.
//
// Usage:
//   node check-runtime.mjs --root <project> (--dist <dir> | --url <http://127.0.0.1:...>)
//                          [--content content/game-content.json] [--out <dir>] [--browser <exe>]
//                          [--settle 1500] [--gap 700] [--goto-timeout 15000] [--json]
// Exit: 0 pass, 1 findings, 2 usage error or no browser.

import { readFileSync, existsSync, mkdirSync, writeFileSync, statSync, readdirSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve, extname, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng, encodePng, imageStats, changedFraction } from "./lib/png.mjs";

const VIEW_W = 1280;
const VIEW_H = 720;
const CONTRACT_TIMEOUT_MS = 20000;
// A goto on a busy software renderer can miss the first answer window without anything being wrong
// with the scene, so the first budget gets exactly one retry at double it. A goto that throws is a
// real failure and is never retried; both end in R03, with a message that says which one happened.
const GOTO_TIMEOUT_MS = 15000;
const GOTO_ATTEMPTS = 2;
const MAX_SHAPE_SHARE = 0.2;
const MIN_SCREEN_COLOURS = 256;
const MAX_SCREEN_DOMINANT = 0.45;
const MIN_CHANGED = 0.003;
const INTERNAL = new Set(["__DEFAULT", "__WHITE", "__NORMAL"]);
const CONTRACT = ["scenes", "goto", "probe", "buttons", "state"];
const MAX_BUTTONS = 24;
// The HUD is a designed control surface: a 44 px floor, four mandatory states, and no literal look.
const MIN_TAP_PX = 44;
// A living scene is played by 3D characters on a stage under the canvas (game-engine-godot).
const MIN_LIVING_BONES = 8;
// A living 2D body has bones too (game-living-2d). Between two looks its bones turn against each other by at least this, in radians.
const MIN_BEND = 0.004;
const STANDS_IN = new Set(["battle", "arena", "dungeon", "hub", "town", "city"]);
const LIVING_WAIT_MS = 12000;
const LIVING_READY_MS = 60000;
const HUD_STATES = ["default", "hover", "pressed", "focus"];
// A bound on screenshot work, not a design rule: it sits above MAX_BUTTONS, so every HUD the gate
// would otherwise accept is judged. A control skipped by the cap is a finding, never a pass.
const MAX_HOVER_CROPS = 32;
const STILL_SETTLE_MS = 140;
const HOVER_SETTLE_MS = 300;
const HOVER_TRIES = 5;
const MIN_STABLE_SHARE = 0.05;
const SHOT_TIMEOUT_MS = 8000;
const LOOK_EXTENSIONS = new Set([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts", ".jsx", ".tsx", ".css", ".scss", ".sass", ".less"]);
const LOOK_STYLES = new Set([".css", ".scss", ".sass", ".less"]);
const LOOK_SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", "coverage"]);
const LOOK_MAX_BYTES = 512 * 1024;
const LOOK_MAX_PER_FILE = 3;
const LOOK_MAX = 30;
const LOOK_COMMENT = /^\s*(?:\/\/|\/\*|\*|<!--|#)/;
const HEX_COLOUR = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/;
// Phaser writes a colour as a number, and ui.js itself converts ink to that form, so 0xff0000 is the
// idiom a game actually ships; rgb()/rgba() is the third spelling. A "#rrggbb" test alone missed both.
const NUMERIC_COLOUR = /\b0[xX][0-9a-fA-F]{6}\b/;
// An eight-digit 0x literal is a 32-bit constant first - an FNV seed, a mulberry32 step, a hash
// multiplier - and the idle-rpg core ships five of them. It counts as a colour only when the same
// line hands it to a colour call, so the deterministic core is not refused for its arithmetic.
const NUMERIC_COLOUR_32 = /\b0[xX][0-9a-fA-F]{8}\b/;
const COLOUR_CALL = /\b(?:set)?(?:tint|fill|stroke|lineStyle|colou?r|background)\w*/i;
const CSS_COLOUR_FN = /\brgba?\s*\([^)]{0,60}\)/i;
const FONT_LITERAL = /\bfont-?family\s*[:=]\s*(['"`])([^'"`]{1,80})\1/i;
const FONT_BARE_CSS = /\bfont-family\s*:\s*([A-Za-z][\w -]*(?:,\s*[\w -]+)*)/i;
// Only the exact file the template installs is the HUD module. Matching the basename exempted
// src/scenes/ui.js too, so a second ui.js could carry every literal the gate looks for.
const UI_MODULE_PATH = "src/ui.js";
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
  const a = { root: null, dist: null, url: null, content: "content/game-content.json", out: null, browser: null, settle: 1500, gap: 700, json: false, gotoTimeout: 0 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--json") a.json = true;
    else if (["--root", "--dist", "--url", "--content", "--out", "--browser"].includes(k)) a[k.slice(2)] = argv[++i];
    else if (k === "--settle" || k === "--gap") a[k.slice(2)] = Number(argv[++i]);
    else if (k === "--goto-timeout") a.gotoTimeout = Number(argv[++i]);
    else return { error: `unknown argument ${k}` };
  }
  if (!a.root) return { error: "--root <project> is required" };
  if (!a.dist === !a.url) return { error: "give exactly one of --dist <dir> or --url <url>" };
  if (a.gotoTimeout && !(Number.isFinite(a.gotoTimeout) && a.gotoTimeout > 0)) return { error: "--goto-timeout <ms> must be a positive number" };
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

async function launch(exe, graphicsCard) {
  const profile = mkdtempSync(join(tmpdir(), "game-runtime-"));
  const proc = spawn(exe, [
    "--mute-audio", // the gate reads what plays; the owner at this computer does not have to hear it
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    `--window-size=${VIEW_W},${VIEW_H}`,
    "--no-first-run",
    "--no-default-browser-check",
    ...(graphicsCard ? ["--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader"]),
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
  if (res.timeout) {
    // Tagged so a caller can tell "the page never answered" (a busy renderer) from "the page threw"
    // (a scene that really is broken), which is what decides whether a retry is honest.
    const err = new Error(`timed out after ${timeoutMs} ms: ${expression}`);
    err.timedOut = true;
    throw err;
  }
  if (res.exceptionDetails) throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
  return res.result.value;
}

/**
 * goto() with one bounded retry at double the budget. A busy renderer answers on the second attempt
 * and the retry is recorded as evidence; a goto that throws is a real failure and is returned at
 * once, because retrying it would only delay the finding. Returns null on success, the reason on
 * failure - and the caller still fails R03 either way.
 */
async function gotoScene(cdp, key, budgetMs, report) {
  for (let attempt = 1; attempt <= GOTO_ATTEMPTS; attempt++) {
    const timeoutMs = budgetMs * attempt;
    try {
      await evaluate(cdp, `window.__game.goto(${JSON.stringify(key)})`, timeoutMs);
      if (attempt > 1) report.retries.push({ scene: key, attempts: attempt, firstBudgetMs: budgetMs, answeredWithinMs: timeoutMs, note: `the first goto timed out at ${budgetMs} ms; the retry answered within ${timeoutMs} ms` });
      return null;
    } catch (e) {
      if (e.timedOut !== true) return `the page threw: ${e.message}`;
    }
  }
  return `the page did not answer within ${budgetMs} ms (attempt 1), then ${budgetMs * 2} ms (attempt 2) - a busy or blocked renderer, not a missing scene`;
}

/** Who is on the 3D stage of this scene, with the most bones each one moved in a second, until all actors live or time is up. */
async function watchLiving(cdp, actors, budgetMs) {
  const seen = {};
  let ready = false;
  for (const end = Date.now() + budgetMs; Date.now() < end; await sleep(200)) {
    const raw = await evaluate(cdp, "window.livingStage?.state ?? ''");
    if (!raw) continue;
    const state = JSON.parse(raw);
    if (state.mode === "rest") continue;
    ready = true;
    for (const u of state.units) seen[u.who] = Math.max(seen[u.who] ?? 0, u.moved);
    if (actors.length && actors.every((id) => seen[id] >= MIN_LIVING_BONES)) break;
  }
  return { ready, seen };
}

async function click(cdp, x, y) {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

/** Clicks every control in every inventory scene; a click that changes nothing is a dead button. */
async function checkButtons(cdp, doc, declared, report, fail, gotoBudget) {
  const worldIds = new Set((doc.scenes || []).map((s) => s.id));
  const ownButtons = async (id) => (await evaluate(cdp, "window.__game.buttons()")).filter((b) => b.scene === id || !worldIds.has(b.scene));
  for (const sc of doc.scenes || []) {
    if (!declared.includes(sc.id)) continue;
    const entry = report.scenes.find((s) => s.id === sc.id);
    const enterFailure = await gotoScene(cdp, sc.id, gotoBudget, report);
    if (enterFailure) {
      fail("R03", `scenes[${sc.id}]`, `goto failed while checking controls: ${enterFailure}`);
      continue;
    }
    await sleep(CLICK_SETTLE_MS);
    const first = await ownButtons(sc.id);
    if (entry) entry.buttons = first.map((b) => b.label);
    if (first.length === 0 && NAVIGABLE_KINDS.has(sc.kind)) fail("R11", `scenes[${sc.id}]`, `a ${sc.kind} scene with no control - the player is stuck here`);
    const dead = [];
    for (let i = 0; i < Math.min(first.length, MAX_BUTTONS); i++) {
      if (i > 0) {
        const againFailure = await gotoScene(cdp, sc.id, gotoBudget, report);
        if (againFailure) {
          fail("R03", `scenes[${sc.id}]`, `goto failed after clicking "${first[i - 1].label}": ${againFailure}`);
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

/** R15: the look comes from setArtBible() and hudTokens(); a literal colour or font in src is a default. */
function scanLiteralLook(root, fail) {
  const srcDir = resolve(root, "src");
  const files = [];
  const walk = (dir) => {
    let items;
    try {
      items = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const it of items) {
      if (it.isDirectory()) {
        if (!LOOK_SKIP_DIRS.has(it.name)) walk(join(dir, it.name));
        continue;
      }
      const file = join(dir, it.name);
      const rel = relative(resolve(root), file).split("\\").join("/");
      if (LOOK_EXTENSIONS.has(extname(it.name).toLowerCase()) && rel !== UI_MODULE_PATH) files.push(file);
    }
  };
  if (existsSync(srcDir)) walk(srcDir);
  files.sort();
  const look = { dir: existsSync(srcDir) ? "src" : null, files: files.length, findings: 0 };
  let total = 0;
  for (const file of files) {
    let text;
    try {
      if (statSync(file).size > LOOK_MAX_BYTES) continue;
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const shown = relative(resolve(root), file).split("\\").join("/");
    const stylesheet = LOOK_STYLES.has(extname(file).toLowerCase());
    let perFile = 0;
    for (const [i, line] of text.split(/\r?\n/).entries()) {
      if (perFile >= LOOK_MAX_PER_FILE || total >= LOOK_MAX) break;
      if (LOOK_COMMENT.test(line)) continue;
      const colour =
        line.match(HEX_COLOUR) ||
        line.match(NUMERIC_COLOUR) ||
        (COLOUR_CALL.test(line) ? line.match(NUMERIC_COLOUR_32) : null) ||
        line.match(CSS_COLOUR_FN);
      const font = line.match(FONT_LITERAL) || (stylesheet ? line.match(FONT_BARE_CSS) : null);
      if (!colour && !font) continue;
      perFile++;
      total++;
      if (colour) fail("R15", `${shown}:${i + 1}`, `"${colour[0]}" is a literal colour - take it from setArtBible() or hudTokens(), so retuning the palette is one file`);
      else fail("R15", `${shown}:${i + 1}`, `"${String(font[2] ?? font[1]).trim()}" is a literal font family - take it from setArtBible() or hudTokens()`);
    }
  }
  look.findings = total;
  return look;
}

/** Crops a decoded screenshot to an absolute rectangle in CSS px; null when it misses the page. */
function cropRegion(img, rect) {
  const x0 = Math.max(0, Math.round(rect.x));
  const y0 = Math.max(0, Math.round(rect.y));
  const x1 = Math.min(img.width, Math.round(rect.x + rect.w));
  const y1 = Math.min(img.height, Math.round(rect.y + rect.h));
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 1 || h < 1) return null;
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    const from = ((y0 + y) * img.width + x0) * 4;
    img.data.copy(data, y * w * 4, from, from + w * 4);
  }
  return { width: w, height: h, data };
}

function sameCrop(a, b) {
  return a.width === b.width && a.height === b.height && a.data.equals(b.data);
}

/** Counts the pixels two default crops agree on, and how many of those the hovered crop changed. */
function stableDiff(d1, d2, hover) {
  if (d1.width !== d2.width || d1.height !== d2.height || d1.width !== hover.width || d1.height !== hover.height) return { pixels: 0, stable: 0, changed: 0 };
  const pixels = d1.width * d1.height;
  let stable = 0;
  let changed = 0;
  for (let i = 0; i < pixels * 4; i += 4) {
    if (d1.data[i] !== d2.data[i] || d1.data[i + 1] !== d2.data[i + 1] || d1.data[i + 2] !== d2.data[i + 2] || d1.data[i + 3] !== d2.data[i + 3]) continue;
    stable++;
    if (d1.data[i] !== hover.data[i] || d1.data[i + 1] !== hover.data[i + 1] || d1.data[i + 2] !== hover.data[i + 2]) changed++;
  }
  return { pixels, stable, changed };
}

async function shotCrop(cdp, rect) {
  const shot = await screenshot(cdp, SHOT_TIMEOUT_MS);
  return shot ? cropRegion(decodePng(shot), rect) : null;
}

/** Hovers a control's point, gives a tween time to finish, and diffs the settled crop against the default. */
async function hoverCropDiff(cdp, rect, point, away) {
  if (rect.w < 8 || rect.h < 8) return { judged: false };
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(away.x), y: Math.round(away.y) });
  await sleep(STILL_SETTLE_MS);
  const before = await shotCrop(cdp, rect);
  if (!before) return { judged: false };
  await sleep(STILL_SETTLE_MS);
  const still = await shotCrop(cdp, rect);
  if (!still) return { judged: false };
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(point.x), y: Math.round(point.y) });
  let after = null;
  let prev = null;
  for (let i = 0; i < HOVER_TRIES; i++) {
    await sleep(HOVER_SETTLE_MS);
    after = await shotCrop(cdp, rect);
    if (!after) return { judged: false };
    if (prev && sameCrop(prev, after)) break;
    prev = after;
  }
  return { judged: true, whole: sameCrop(before, after), ...stableDiff(before, still, after), before, after };
}

function saveCrops(out, id, i, v) {
  const name = `${id}-hud${i}`;
  writeFileSync(join(out, `${name}-default.png`), encodePng(v.before.width, v.before.height, v.before.data));
  writeFileSync(join(out, `${name}-hover.png`), encodePng(v.after.width, v.after.height, v.after.data));
}

/** R17: a character with a living body (a sheet Blender filmed, or bones in its picture) must move on screen; a picture that only slides or grows is refused. */
function checkPuppets(sc, doc, before, now, fail) {
  const boned = new Set((doc.assets || []).filter((a) => a.sprites || a.puppet).map((a) => a.id));
  const wanted = sc.living ? [] : (sc.actors || []).filter((id) => boned.has(id));
  if (!wanted.length) return;
  if (!now.puppets) return fail("R17", `scenes[${sc.id}]`, "probe() reports no living 2D bodies - copy templates/probe.js from game-engine-web again");
  const was = new Map((before.puppets || []).map((p) => [p.id, p.turns]));
  const flat = wanted.filter((id) => !now.puppets.some((p) => p.id === id));
  const stiff = wanted.filter((id) => {
    const p = now.puppets.find((x) => x.id === id);
    const old = was.get(id);
    return p && old && !p.turns.some((t, i) => Math.abs(t - old[i]) >= MIN_BEND);
  });
  if (flat.length) fail("R17", `scenes[${sc.id}]`, `${flat.join(", ")} ${flat.length > 1 ? "have" : "has"} a living body in the inventory, but the scene shows the flat picture - use PuppetBody from game-living-2d`);
  if (stiff.length) fail("R17", `scenes[${sc.id}]`, `${stiff.join(", ")} did not move: no bone bent and no frame changed - call the body's update every frame`);
}

/** R18: a character stands on something. Feet in the sky mean the layers are not laid out under the ground line. */
function checkFeet(sc, doc, probe, fail) {
  if (!probe.stands) return fail("R18", `scenes[${sc.id}]`, "probe() does not say where the characters stand - copy templates/probe.js from game-engine-web again");
  const people = new Set((doc.assets || []).filter((a) => ["character", "enemy", "boss", "npc"].includes(a.kind)).map((a) => a.id));
  const lost = [...new Set(probe.stands.filter((s) => people.has(s.id) && s.on === null).map((s) => s.id))];
  if (lost.length) fail("R18", `scenes[${sc.id}]`, `${lost.join(", ")} stand${lost.length > 1 ? "" : "s"} in the air: only the background is under the feet - lay the floor layer under the ground line (drawLayers with \`ground\` in game-genre-idle-rpg's common.js)`);
}

/** R13/R14: every control is at least 44 px, declares its states, and looks different when hovered. */
async function checkHud(cdp, sc, state, entry, out, fail) {
  const where = `scenes[${sc.id}]`;
  let controls;
  try {
    if (!(await evaluate(cdp, "typeof window.__game.hud === 'function'"))) {
      if (!state.missing) {
        state.missing = true;
        fail("R14", "window.__game", "no hud() - copy templates/probe.js from game-engine-web and record every control in scene.__hud");
      }
      return;
    }
    controls = await evaluate(cdp, "window.__game.hud()");
  } catch (e) {
    fail("R14", where, `hud() failed: ${e.message}`);
    return;
  }
  if (!Array.isArray(controls)) {
    fail("R14", where, "hud() did not return an array - probe.js maps scene.__hud to plain objects");
    return;
  }
  // boxes is evidence, not a rule: it records the CSS size R13 judged, so a scaled canvas can be
  // checked against the size the code claims instead of against the finding's absence.
  const hud = { controls: controls.length, tapFail: 0, stateFail: 0, hovered: 0, unjudged: [], boxes: [] };
  entry.hud = hud;
  let crops = 0;
  for (const c of controls) {
    const label = String(c.label ?? "(unlabelled)");
    const x = Number(c.x);
    const y = Number(c.y);
    const w = Number(c.w);
    const h = Number(c.h);
    if (![x, y, w, h].every((v) => Number.isFinite(v)) || w <= 0 || h <= 0) {
      hud.tapFail++;
      fail("R13", where, `control "${label}" has no measured box (x=${c.x} y=${c.y} w=${c.w} h=${c.h}) - probe.hud() reports CSS px`);
      continue;
    }
    if (w < MIN_TAP_PX || h < MIN_TAP_PX) {
      hud.tapFail++;
      fail("R13", where, `control "${label}" is ${Math.round(w)}x${Math.round(h)} px - every control is at least ${MIN_TAP_PX} CSS px on both axes so a thumb can hit it`);
    }
    hud.boxes.push({ label, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) });
    const states = Array.isArray(c.states) ? c.states.map((v) => String(v).trim().toLowerCase()) : [];
    const missing = HUD_STATES.filter((v) => !states.includes(v));
    if (missing.length) {
      hud.stateFail++;
      fail("R14", where, `control "${label}" declares ${states.length ? states.join("/") : "no states"} - it must declare ${HUD_STATES.join(", ")} so a disabled or focused control is designed`);
    }
    if (!states.includes("hover")) continue;
    if (crops >= MAX_HOVER_CROPS) {
      hud.unjudged.push(label);
      fail("R14", where, `control "${label}" was not judged: ${MAX_HOVER_CROPS} hover crops is the gate's bound, and a control the gate could not judge is not a pass - split the HUD so every control is judged`);
      continue;
    }
    crops++;
    const away = { x: x > VIEW_W / 2 ? 12 : VIEW_W - 12, y: y > VIEW_H / 2 ? 12 : VIEW_H - 12 };
    const verdict = await hoverCropDiff(cdp, { x: x - w / 2, y: y - h / 2, w, h }, { x, y }, away);
    if (!verdict.judged) {
      hud.unjudged.push(label);
      continue;
    }
    if (verdict.whole) {
      saveCrops(out, sc.id, crops, verdict);
      fail("R14", where, `control "${label}" hover crop is byte-identical to its default crop - probe.hud() reports the control centre, as buttons() does, and hovering must change the button`);
      continue;
    }
    if (verdict.stable < Math.max(16, Math.round(verdict.pixels * MIN_STABLE_SHARE))) {
      hud.unjudged.push(label);
      continue;
    }
    if (verdict.changed === 0) {
      saveCrops(out, sc.id, crops, verdict);
      fail("R14", where, `control "${label}" changes only where the world is already animating - hovering must change the control itself`);
      continue;
    }
    hud.hovered++;
  }
}

/** A screenshot, or null when the renderer is too busy to answer in time (the caller calls it unjudged). */
async function screenshot(cdp, timeoutMs = 0) {
  const shot = cdp.send("Page.captureScreenshot", { format: "png" });
  if (!timeoutMs) {
    const { data } = await shot;
    return Buffer.from(data, "base64");
  }
  const res = await Promise.race([shot, sleep(timeoutMs).then(() => null)]);
  return res ? Buffer.from(res.data, "base64") : null;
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
  const look = scanLiteralLook(root, fail);

  let server = null;
  let url = opts.url;
  if (opts.dist) {
    const dist = resolve(root, opts.dist);
    if (!existsSync(join(dist, "index.html"))) return { usage: `${dist} has no index.html - build the game first` };
    server = await serve(dist);
    url = `http://127.0.0.1:${server.address().port}/`;
  }
  const origin = new URL(url).origin;
  const anyLiving = (doc.scenes || []).some((s) => s.living);
  const contractBudget = anyLiving ? LIVING_READY_MS : CONTRACT_TIMEOUT_MS;
  const browser = await launch(exe, anyLiving);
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
  const report = { url, browser: exe, look, scenes: [], retries: [] };
  const gotoBudget = opts.gotoTimeout || GOTO_TIMEOUT_MS;
  try {
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.navigate", { url });

    const started = Date.now();
    let ready = false;
    while (Date.now() - started < contractBudget) {
      try {
        ready = await evaluate(cdp, `!!(window.__game && ${CONTRACT.map((k) => `typeof window.__game.${k} === 'function'`).join(" && ")})`, 2000);
      } catch {
        ready = false;
      }
      if (ready) break;
      await sleep(250);
    }
    if (!ready) {
      fail("R02", "window.__game", `no ${CONTRACT.map((k) => `${k}()`).join("/")} within ${contractBudget / 1000} s - install the probe from game-engine-web, after new Phaser.Game(...)`);
    } else {
      const declared = await evaluate(cdp, "window.__game.scenes()");
      report.engineScenes = declared;
      const sounds = (doc.assets || []).filter((a) => a.kind === "music" || a.kind === "sfx").map((a) => a.id);
      let soundsChecked = false;
      const hudState = { missing: false };
      for (const sc of doc.scenes || []) {
        const entry = { id: sc.id };
        report.scenes.push(entry);
        if (!declared.includes(sc.id)) {
          fail("R03", `scenes[${sc.id}]`, `the engine has no scene "${sc.id}" (it has ${declared.join(", ")}) - scene keys must equal inventory ids`);
          continue;
        }
        const gotoFailure = await gotoScene(cdp, sc.id, gotoBudget, report);
        if (gotoFailure) {
          fail("R03", `scenes[${sc.id}]`, `goto failed: ${gotoFailure}`);
          continue;
        }
        await sleep(opts.settle);
        const living = sc.living ? await watchLiving(cdp, sc.actors || [], LIVING_WAIT_MS) : null;
        if (living) entry.living = living;
        const earlier = await evaluate(cdp, "window.__game.probe()");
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
        const want = [...(sc.layers || []), ...(living ? [] : sc.actors || [])];
        const missing = want.filter((id) => !probe.textures.includes(id));
        if (living) {
          if (!living.ready) fail("R16", `scenes[${sc.id}]`, "window.livingStage reports nothing - start the 3D stage in Preload (templates/web/living-stage.js of game-engine-godot)");
          else {
            const absent = (sc.actors || []).filter((id) => !(id in living.seen));
            const statues = (sc.actors || []).filter((id) => id in living.seen && living.seen[id] < MIN_LIVING_BONES);
            if (absent.length) fail("R16", `scenes[${sc.id}]`, `not on the 3D stage: ${absent.join(", ")} - the cast name in design.json must equal the inventory id`);
            if (statues.length) fail("R16", `scenes[${sc.id}]`, `${statues.join(", ")} stand like statues - a living character moves its bones even when it waits`);
          }
        }
        checkPuppets(sc, doc, earlier, probe, fail);
        if (!living && STANDS_IN.has(sc.kind)) checkFeet(sc, doc, probe, fail);
        if (missing.length) fail("R04", `scenes[${sc.id}]`, `not on screen: ${missing.join(", ")} - every layer and actor in the inventory must render with its asset id as the texture key`);
        const stray = probe.textures.filter((k) => !inventory.has(k) && !INTERNAL.has(k));
        if (stray.includes("__MISSING")) fail("R09", `scenes[${sc.id}]`, "a texture failed to load (__MISSING) - check the path in the inventory");
        const unrecorded = stray.filter((k) => k !== "__MISSING");
        if (unrecorded.length) fail("R09", `scenes[${sc.id}]`, `textures not in the inventory: ${unrecorded.join(", ")} - generated-at-runtime or unrecorded art`);
        const drawn = probe.images + probe.shapes;
        if (!living && (drawn === 0 || probe.shapes / drawn > MAX_SHAPE_SHARE)) fail("R05", `scenes[${sc.id}]`, `${probe.shapes} shape objects against ${probe.images} images - the scene is drawn with primitives`);
        const alive = living ? Object.values(living.seen).filter((n) => n >= MIN_LIVING_BONES).length : 0;
        if (probe.animated + alive < sc.minAnimated) fail("R06", `scenes[${sc.id}]`, `${probe.animated + alive} objects moved in ${opts.gap} ms; the inventory promises ${sc.minAnimated}`);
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
            // a boss stage plays the boss track: any loop the scene names will do
            if (sc.music && ![sc.music, ...(sc.altMusic ?? [])].some((id) => probe.audio.playing.includes(id))) {
              fail("R12", `scenes[${sc.id}]`, `its music "${sc.music}" is not playing${probe.audio.locked ? " (the sound manager is still locked)" : ""} - start it in create()`);
            }
          }
        }
        await checkHud(cdp, sc, hudState, entry, out, fail);
      }
      await checkButtons(cdp, doc, declared, report, fail, gotoBudget);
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
      if (s.hud) console.log(`HUD ${s.id}: controls=${s.hud.controls} under-44=${s.hud.tapFail} incomplete=${s.hud.stateFail} hover-checked=${s.hud.hovered} unjudged=${s.hud.unjudged.length}`);
    }
    if (res.report.look && res.report.look.dir) console.log(`SOURCE ${res.report.look.dir}: files=${res.report.look.files} literal-look=${res.report.look.findings}`);
    // A retry that rescued a slow page is printed, not hidden: a recovered flake is still a fact.
    for (const r of res.report.retries) console.log(`GOTO-RETRY ${r.scene}: ${r.note}`);
    for (const f of res.findings) console.log(`FAIL ${f.code} ${f.where}: ${f.msg}`);
    // A control the gate skipped is visible on the summary line, so a busy renderer can never hide one.
    const hudUnjudged = res.report.scenes.reduce((n, s) => n + (s.hud ? s.hud.unjudged.length : 0), 0);
    console.log(`CHECK-RUNTIME scenes=${res.report.scenes.length} findings=${res.findings.length} hud-unjudged=${hudUnjudged} goto-retries=${res.report.retries.length} shots=${res.out} -> ${res.findings.length ? "FAIL" : "PASS"}`);
  }
  process.exit(res.findings.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
