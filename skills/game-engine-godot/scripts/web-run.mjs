// Runs an exported web game in the real browser of this computer and reports what a visitor would get.
// Used by check-godot.mjs --web. No packages: node's own WebSocket talks to Chrome or Edge.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { gzipSync } from "node:zlib";

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".png": "image/png", ".json": "application/json", ".css": "text/css" };

export function findBrowser() {
  const p = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter(Boolean);
  return [process.env.CHROME_PATH, ...p.map((d) => join(d, "Google/Chrome/Application/chrome.exe")), ...p.map((d) => join(d, "Microsoft/Edge/Application/msedge.exe")),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"].find((f) => f && existsSync(f));
}

/** What a visitor downloads: every file, compressed as a web server sends it, in megabytes. */
export function downloadSize(dir) {
  let sum = 0;
  for (const f of readdirSync(dir, { withFileTypes: true })) sum += f.isDirectory() ? downloadSize(join(dir, f.name)) : gzipSync(readFileSync(join(dir, f.name)), { level: 6 }).length / 1048576;
  return sum;
}

/** Plays the demo of the game in `dir` until `cast` has been seen or the time is over. Pictures go to `shots`. */
export async function runWeb({ dir, cast, shots, seconds = 75 }) {
  const out = { errors: [], seen: {}, fps: [], pictures: [], ready: false, gpu: "" };
  const server = createServer((q, r) => {
    const path = normalize(decodeURIComponent(new URL(q.url, "http://x").pathname)).replace(/^[\\/]+/, "") || "index.html"; const f = join(dir, path);
    if (path.includes("..") || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
    let body = readFileSync(f); if (path === "index.html") body = Buffer.from(body.toString("utf8").replace(/"args":\[[^\]]*\]/, '"args":["--","--demo"]'));
    r.writeHead(200, { "content-type": TYPES[extname(f)] ?? "application/octet-stream", "cache-control": "no-store" }); r.end(body);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const home = mkdtempSync(join(tmpdir(), "godot-web-"));
  const chrome = spawn(findBrowser(), ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${home}`, "--window-size=1280,720", "--no-first-run", "--no-default-browser-check", "--mute-audio", "--autoplay-policy=no-user-gesture-required", "--enable-gpu", "--ignore-gpu-blocklist", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
  let ws;
  try {
    const port = await new Promise((ok, no) => { let t = ""; chrome.stderr.on("data", (d) => { t += d; const m = /ws:\/\/127\.0\.0\.1:(\d+)\//.exec(t); if (m) ok(m[1]); }); chrome.on("exit", () => no(new Error("the browser closed at once"))); setTimeout(() => no(new Error("the browser did not start in 30 s")), 30000).unref(); });
    const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page");
    ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r)); let n = 0; const waiting = new Map();
    const say = (t) => { if (t && !/resources still in use|Screen-space AA|^\s*at: /.test(t) && !out.errors.includes(t)) out.errors.push(t); };
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id) { waiting.get(m.id)?.(m.result ?? {}); waiting.delete(m.id); }
      else if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") { const t = m.params.args.map((a) => a.value ?? a.description ?? "").join(" "); if (!/^\s*WARNING:/.test(t)) say(t); }
      else if (m.method === "Runtime.exceptionThrown") say(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      else if (m.method === "Inspector.targetCrashed") say("the page crashed");
    };
    const send = (method, params = {}, ms = 20000) => Promise.race([new Promise((r) => { const id = ++n; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); }), wait(ms).then(() => ({}))]);
    const ask = async (expression, ms) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, ms)).result?.value;
    for (const d of ["Runtime", "Page", "Inspector"]) await send(`${d}.enable`);
    // Every moment the page stood still for longer than a tenth of a second: a new visitor has nothing built yet.
    await send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__still=[];let t0=performance.now();(function f(){const t=performance.now();if(t-t0>100)window.__still.push([t0,t-t0]);t0=t;requestAnimationFrame(f)})()" });
    await send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    out.gpu = (await ask(`(()=>{const g=document.createElement("canvas").getContext("webgl2");if(!g)return "none";const e=g.getExtension("WEBGL_debug_renderer_info");return e?g.getParameter(e.UNMASKED_RENDERER_WEBGL):"unknown"})()`)) ?? "";
    mkdirSync(shots, { recursive: true }); const start = Date.now(); let next = 0;
    while (Date.now() - start < seconds * 1000) {
      await wait(400); const raw = await ask(`window.livingStage && window.livingStage.state || ""`, 5000); if (!raw) { if (out.errors.length) break; continue; }
      const s = JSON.parse(raw); if (!s.ready) continue; if (!out.ready) { out.ready = true; out.loaded = (Date.now() - start) / 1000; out.since = await ask("performance.now()"); next = Date.now() + 1500; }
      for (const u of s.units) { const was = (out.seen[u.who] ??= { moved: 0, bones: u.bones }); was.moved = Math.max(was.moved, u.moved); }
      if (s.fps > 1) out.fps.push(s.fps);
      if (Date.now() > next && out.pictures.length < 8) {
        next = Date.now() + 1600; const p = await send("Page.captureScreenshot", { format: "png" }); if (!p.data) continue;
        writeFileSync(join(shots, `web-${out.pictures.length + 1}.png`), Buffer.from(p.data, "base64"));
        out.pictures.push(await ask(`(async()=>{const b=await createImageBitmap(await (await fetch("data:image/png;base64,${p.data}")).blob());const c=new OffscreenCanvas(96,54).getContext("2d");c.drawImage(b,0,0,96,54);const d=c.getImageData(0,0,96,54).data;const l=[];for(let i=0;i<d.length;i+=4)l.push((0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2])/255);const m=l.reduce((a,x)=>a+x,0)/l.length;return{mean:m,spread:Math.sqrt(l.reduce((a,x)=>a+(x-m)**2,0)/l.length),white:l.filter(x=>x>0.97).length/l.length,l}})()`));
      }
      if (out.pictures.length >= 6 && cast.every((c) => out.seen[c]?.moved >= 8)) break;
    }
    out.still = Math.max(0, ...JSON.parse((await ask("JSON.stringify(window.__still)")) || "[]").filter(([at]) => at > out.since).map(([, ms]) => ms)) / 1000;
    await send("Browser.close", {}, 2000);
  } catch (e) { out.errors.push(e.message); }
  finally { try { ws?.close(); } catch {} chrome.kill(); server.close(); server.closeAllConnections?.(); await wait(600); try { rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {} }
  out.pictures = out.pictures.filter(Boolean);
  out.change = out.pictures.slice(1).map((p, i) => p.l.reduce((a, x, k) => a + Math.abs(x - out.pictures[i].l[k]), 0) / p.l.length).reduce((a, x) => a + x, 0) / Math.max(1, out.pictures.length - 1);
  return out;
}
