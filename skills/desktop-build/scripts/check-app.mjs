#!/usr/bin/env node
// check-app.mjs - the no-placeholder gate for a web app.
//
// It reads app-spec.json, scans the source for placeholder work, serves the production build (or
// opens a running production server), visits every screen at desktop and phone width, clicks every
// visible control, and runs every flow the spec declares, each in a fresh browser profile.
//
//   node check-app.mjs --root <project> --dist dist [--spec app-spec.json] [--out dir] [--browser exe] [--json]
//   node check-app.mjs --root <project> --url http://127.0.0.1:8000 [...]
//
// Exit codes: 0 pass, 1 findings, 2 usage error or blocked (no browser, no build, server not running).
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, normalize, relative, resolve } from "node:path";
import { tmpdir } from "node:os";
import { createServer } from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { gunzipSync, inflateSync } from "node:zlib";

const DESKTOP = { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false };
const PHONE = { width: 390, height: 844, deviceScaleFactor: 2, mobile: true };
const NAV_TIMEOUT_MS = 15000;
const STEP_TIMEOUT_MS = 5000;
const EVAL_TIMEOUT_MS = 10000;
const SETTLE_QUIET_MS = 250;
const SETTLE_CAP_MS = 3000;
const CLICK_SETTLE_MS = 300;
const MAX_CONTROLS = 40;
const MIN_SCREEN_TEXT = 20;
const MAX_SHOT_HEIGHT = 4000;
const MAX_HITS_PER_FILE = 3;
const STEP_OPS = ["goto", "click", "fill", "select", "check", "uncheck", "press", "expectText", "expectNoText", "expectUrl", "reload", "wait", "chooseFile", "expectFile"];
// desktop mode (--exe): the packaged Electron app
const WINDOW = { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false };
const MIN_WINDOW = { width: 800, height: 600, deviceScaleFactor: 1, mobile: false };
const APP_START_MS = 20000;
const APP_QUIT_MS = 8000;
const FUSE_SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
const FUSES = ["RunAsNode", "EnableCookieEncryption", "EnableNodeOptionsEnvironmentVariable", "EnableNodeCliInspectArguments", "EnableEmbeddedAsarIntegrityValidation", "OnlyLoadAppFromAsar", "LoadBrowserProcessSpecificV8Snapshot", "GrantFileProtocolExtraPrivileges"];
const FUSE_WANT = {
  RunAsNode: ["0", "ELECTRON_RUN_AS_NODE turns the app into a plain Node runtime anyone can script"],
  EnableNodeOptionsEnvironmentVariable: ["0", "NODE_OPTIONS lets any environment inject code into the main process"],
  EnableNodeCliInspectArguments: ["0", "--inspect lets anyone attach a debugger to the main process"],
  OnlyLoadAppFromAsar: ["1", "the app can be swapped by dropping a resources/app folder next to app.asar"],
  EnableCookieEncryption: ["1", "cookies sit on disk in plain text"],
  GrantFileProtocolExtraPrivileges: ["0", "file:// pages get powers no web page has"],
};
const ASAR_SECRET = /(^|\/)(?:\.env(?:\.[\w-]+)?|\.npmrc|id_rsa|id_ed25519|[^/]+\.pem|[^/]+\.key|[^/]+\.p12|[^/]+\.pfx)$/i;
const ASAR_BUILD_TOOL = /^node_modules\/(?:vite|typescript|electron|electron-builder|vitest|esbuild|rollup|webpack|@vitejs\/[^/]+|@rollup\/[^/]+|@types\/[^/]+|@esbuild\/[^/]+)\//;
const ASAR_SOURCE = /^(?:src|test|tests)\/.+\.(?:tsx?|jsx|vue|svelte)$/;
const INSECURE_PREFS = [
  [/nodeIntegration\s*:\s*true/, "nodeIntegration: true gives every page full Node access"],
  [/nodeIntegrationIn(?:SubFrames|Worker)\s*:\s*true/, "Node in frames or workers"],
  [/contextIsolation\s*:\s*false/, "contextIsolation: false lets the page reach the preload's Electron objects"],
  [/sandbox\s*:\s*false/, "sandbox: false runs the page without Chromium's sandbox"],
  [/webSecurity\s*:\s*false/, "webSecurity: false turns off the same-origin policy"],
  [/allowRunningInsecureContent\s*:\s*true/, "allowRunningInsecureContent: true loads http scripts into the app"],
  [/experimentalFeatures\s*:\s*true|enableBlinkFeatures\s*:/, "experimental Blink features are switched on"],
  [/webviewTag\s*:\s*true/, "the <webview> tag is switched on"],
  [/exposeInMainWorld\([^)]*\bipcRenderer\b\s*\)/, "the preload hands ipcRenderer itself to the page"],
  [/\b(?:invoke|send|on)\s*:\s*\(\s*(?:channel|ch|name|event)\b/, "the preload exposes a function that takes any IPC channel name"],
];
const DEV_LOAD = /loadURL\(\s*[`"']https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])/;
const NATIVE_CALL = /\bdialog\.show\w+|\bshell\.(?:openExternal|openPath|showItemInFolder)\b/;
const MAIN_ERROR = /Error occurred in handler for|Uncaught Exception|Unhandled ?(?:Promise ?)?Rejection|^\s*(?:Type|Reference|Range|Syntax)Error\b|^Error:/;
const WRITE_ACTIONS = new Set(["create", "add", "edit", "update", "delete", "remove", "archive", "restore", "import", "reorder", "move", "complete", "toggle"]);
const VALUE_TYPES = new Set(["date", "time", "datetime-local", "month", "week", "color", "range"]);
const SOURCE_EXT = new Set([".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".vue", ".svelte", ".astro", ".html", ".php", ".json"]);
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".git", ".work", "coverage", ".next", ".nuxt", ".svelte-kit", ".output", "vendor", "storage", ".turbo", ".cache"]);
const TEST_PATH = /(^|\/)(__tests__|__mocks__|tests?|e2e|cypress|playwright|fixtures?|stories|storybook|seeds?|seeders|factories)(\/|$)|\.(test|spec|stories|story|cy)\.[cm]?[jt]sx?$/i;
const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
];
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".map": "application/json",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".avif": "image/avif", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".txt": "text/plain", ".xml": "application/xml",
  ".woff": "font/woff", ".woff2": "font/woff2", ".ttf": "font/ttf", ".otf": "font/otf",
  ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".mp4": "video/mp4", ".webm": "video/webm", ".pdf": "application/pdf",
};

// Text that marks unfinished work. Checked in the source (W10) and in what the browser renders (W23).
const PLACEHOLDER_TEXT = [
  [/lorem\s+ipsum|dolor\s+sit\s+amet/i, "lorem ipsum"],
  [/\bcoming\s+soon\b/i, "\"coming soon\""],
  [/\bunder\s+construction\b/i, "\"under construction\""],
  [/\b(?:not\s+(?:yet\s+)?implemented|to\s+be\s+implemented|implement\s+me)\b/i, "\"not implemented\""],
  [/\bplaceholder\s+(?:text|content|copy|image|data|page|screen|component|section)\b/i, "placeholder content"],
  [/\b(?:your|some|sample|example|dummy)\s+(?:text|content|copy|title|heading|description)\s+(?:goes\s+)?here\b/i, "\"your text here\""],
  [/\b(?:content|text|chart|table|form|image|feature|something)\s+goes\s+here\b/i, "\"... goes here\""],
  [/\b(?:john|jane)\s+(?:doe|smith)\b/i, "a stand-in person (John Doe)"],
  [/\bREPLACE\b/, "a REPLACE marker from a template"],
  [/\$\s?1,234\.56\b|\b123-456-7890\b|\b555-01\d\d\b/, "a stand-in number"],
];
const UNFINISHED_COMMENT = /(?:\/\/|\/\*|<!--|\{\/\*|^\s*\*|#)\s*(?:TODO|FIXME|XXX|HACK)\b/m;
const RENDER_JUNK = /(?:^|[\s(:>])(?:undefined|NaN|\[object Object\]|Invalid Date)(?=$|[\s).,<])/;
const MOCK_IDENT = /\b(?:mock|fake|dummy|stub)(?:ed)?(?=[A-Z_$])\w*|[a-z](?:Mock|Fake|Dummy)(?:ed)?(?=[A-Z])\w*|\b(?:MOCK|FAKE|DUMMY|STUB)_\w+|\bsample(?!Rate|Size|Count|Interval|Period|Width|Height)[A-Z]\w*/;
const MOCK_IMPORT = /(?:from\s*|require\(\s*|import\(\s*)["'](?:@faker-js\/faker|faker|msw(?:\/[\w-]+)?|miragejs|json-server|casual|chance|@mswjs\/data)["']/;
const MOCK_FILE = /(^|\/)(mocks?|fakes?|dummy|stubs?)(\/|$)|(^|\/)(mock|fake|dummy|stub)[-_.A-Z][^/]*$/;
const FAKE_LATENCY = /simulat(?:e|ed|es|ing)\s+(?:an?\s+|the\s+)?(?:api|network|server|backend|delay|latency|request|fetch|response|loading)/i;
const NATIVE_DIALOG = /(?<![\w$.])(?:window\.)?(alert|confirm|prompt)\s*\(/g;
const DEAD_HANDLER = [
  [/on(?:Click|Submit|Change|Press)\s*=\s*\{\s*\(\s*\w*\s*\)\s*=>\s*(?:\{\s*\}|null|undefined|void 0)\s*\}/, "an empty event handler"],
  [/on(?:Click|Submit|Press)\s*=\s*\{\s*\(\s*\w*\s*\)\s*=>\s*\{?\s*console\.\w+\(/, "a handler that only logs"],
  [/onSubmit\s*=\s*\{\s*\(?\s*(\w+)\s*\)?\s*=>\s*\{?\s*\1\.preventDefault\(\)\s*;?\s*\}?\s*\}/, "a submit handler that only calls preventDefault"],
  [/@click(?:\.prevent)?\s*=\s*["']\s*(?:\(\)\s*=>\s*\{\s*\}|)\s*["']/, "an empty Vue click handler"],
  [/\bhref\s*[:=]\s*\{?\s*["'](?:#|javascript:[^"']*)["']/, "a link to \"#\" or javascript:"],
  [/\bto\s*=\s*\{?\s*["']#["']/, "a router link to \"#\""],
];
const PLACEHOLDER_IMAGE_HOST = /\b(?:via\.placeholder\.com|placeholder\.com|placehold\.(?:co|it|jp)|dummyimage\.com|picsum\.photos|placekitten\.com|placebear\.com|loremflickr\.com|lorempixel\.com|fakeimg\.pl|source\.unsplash\.com|i\.pravatar\.cc|randomuser\.me\/api\/portraits|placeimg\.com|baconmockup\.com|placecats\.com)\b/i;
const SCAFFOLD_TEXT = /Vite \+ (?:React|Vue|Svelte|Preact|Lit|TS)|Vite App|React App|save to test HMR|Click on the Vite|Edit <code>src\/|count is \{?\s*count|Learn React|Welcome to (?:Next\.js|Nuxt|SvelteKit|Remix)|Get started by editing/;
const SCAFFOLD_FILES = ["public/vite.svg", "src/assets/react.svg", "src/assets/vue.svg", "src/assets/svelte.svg", "src/logo.svg", "public/next.svg", "public/vercel.svg"];
const DEFAULT_TITLE = /^(?:|Vite \+ .*|Vite App|React App|Document|Untitled|Home Page|My App|App|Index|Create Next App|Electron|Electron App|Hello World!?|REPLACE.*)$/i;
const NOT_FOUND_TEXT = /\b404\b|page not found|not found/i;
const ERROR_SCREEN = /Unexpected Application Error|Something went wrong|Application error: a client-side exception|Hey developer|Minified React error|Uncaught (?:Type|Reference)Error/i;
const DEV_SERVER = /\/@vite\/client|@react-refresh|__vite_plugin_react_preamble_installed__|\/_next\/static\/development\/|webpack-hmr|\/__webpack_hmr/;
const SOURCE_ENTRY = /<script[^>]+src=["']\/?src\/[^"']+\.(?:t|j)sx?["']/i;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const posix = (p) => p.replace(/\\/g, "/");

function parseArgs(argv) {
  const a = { root: null, dist: null, url: null, exe: null, apk: null, serial: null, adb: null, aapt2: null, spec: "app-spec.json", out: null, browser: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--json") a.json = true;
    else if (["--root", "--dist", "--url", "--exe", "--apk", "--serial", "--adb", "--aapt2", "--spec", "--out", "--browser"].includes(k)) a[k.slice(2)] = argv[++i];
    else return { error: `unknown argument ${k}` };
  }
  if (!a.root) return { error: "--root <project> is required" };
  if ([a.dist, a.url, a.exe, a.apk].filter(Boolean).length !== 1) return { error: "give exactly one of --dist <build dir>, --url <running production server>, --exe <packaged desktop app> or --apk <Android APK>" };
  return a;
}

// ---------------------------------------------------------------- spec

function hasReplace(v) {
  if (typeof v === "string") return /\bREPLACE\b/.test(v);
  if (Array.isArray(v)) return v.some(hasReplace);
  if (v && typeof v === "object") return Object.values(v).some(hasReplace);
  return false;
}

function checkSpec(spec, fail) {
  if (hasReplace(spec)) fail("W01", "app-spec.json", "still holds REPLACE values from the template - write the owner's real app into it");
  for (const k of ["app", "purpose", "ownerAsk"]) if (typeof spec[k] !== "string" || spec[k].trim().length < 3) fail("W01", `app-spec.json ${k}`, `${k} is missing - it names what the owner asked for`);
  if (!["local", "server"].includes(spec.data)) fail("W01", "app-spec.json data", "data must be \"local\" (IndexedDB in the browser) or \"server\" (a real backend and database)");
  const screens = Array.isArray(spec.screens) ? spec.screens : [];
  if (!screens.length) fail("W01", "app-spec.json screens", "no screens - list every screen the owner will open");
  const paths = new Set();
  for (const [i, s] of screens.entries()) {
    if (!s || typeof s.path !== "string" || !s.path.startsWith("/")) fail("W01", `app-spec.json screens[${i}]`, "each screen needs a path starting with /");
    else if (paths.has(s.path)) fail("W01", `app-spec.json screens[${i}]`, `path ${s.path} is listed twice`);
    else paths.add(s.path);
    if (!s || typeof s.name !== "string" || !s.name.trim()) fail("W01", `app-spec.json screens[${i}]`, "each screen needs a name");
  }
  const flows = Array.isArray(spec.flows) ? spec.flows : [];
  if (!flows.length) fail("W01", "app-spec.json flows", "no flows - every feature needs a flow the gate can run in a browser");
  const ids = new Set();
  const covered = new Map();
  for (const [i, f] of flows.entries()) {
    const where = `app-spec.json flows[${f && f.id ? f.id : i}]`;
    if (!f || typeof f.id !== "string" || !f.id.trim()) fail("W01", where, "each flow needs an id");
    else if (ids.has(f.id)) fail("W01", where, `flow id ${f.id} is used twice`);
    else ids.add(f.id);
    if (!f || !Array.isArray(f.steps) || !f.steps.length) {
      fail("W01", where, "a flow needs steps");
      continue;
    }
    for (const [j, step] of f.steps.entries()) {
      const keys = step && typeof step === "object" ? Object.keys(step) : [];
      if (keys.length !== 1 || !STEP_OPS.includes(keys[0])) fail("W01", `${where} step ${j + 1}`, `a step is one of ${STEP_OPS.join(", ")} - got ${JSON.stringify(step)}`);
    }
    for (const c of Array.isArray(f.covers) ? f.covers : []) {
      if (!covered.has(c)) covered.set(c, []);
      covered.get(c).push(f);
    }
  }
  const known = new Set();
  for (const [i, e] of (Array.isArray(spec.entities) ? spec.entities : []).entries()) {
    if (!e || typeof e.name !== "string" || !e.name.trim()) {
      fail("W01", `app-spec.json entities[${i}]`, "each entity needs a name");
      continue;
    }
    if (!Array.isArray(e.fields) || !e.fields.length) fail("W01", `app-spec.json entities[${e.name}]`, "list the entity's fields");
    for (const action of Array.isArray(e.actions) ? e.actions : []) {
      const key = `${e.name}.${action}`;
      known.add(key);
      const by = covered.get(key) || [];
      if (!by.length) {
        fail("W02", `app-spec.json entities[${e.name}]`, `${key} has no flow - add a flow with "covers": ["${key}"] that does it in the browser`);
        continue;
      }
      if (e.persist !== false && WRITE_ACTIONS.has(String(action).toLowerCase())) {
        const proves = by.some((f) => {
          const r = f.steps.findIndex((s) => s && "reload" in s);
          return r >= 0 && f.steps.slice(r + 1).some((s) => s && ("expectText" in s || "expectNoText" in s));
        });
        if (!proves) fail("W03", `app-spec.json entities[${e.name}]`, `no flow proves ${key} survives a reload - add {"reload": true} then an expectText (or expectNoText for a delete)`);
      }
    }
  }
  for (const [i, ft] of (Array.isArray(spec.features) ? spec.features : []).entries()) {
    const id = ft && (ft.id || ft.name);
    if (!id) {
      fail("W01", `app-spec.json features[${i}]`, "each feature needs an id");
      continue;
    }
    known.add(`feature:${id}`);
    if (!(covered.get(`feature:${id}`) || []).length) fail("W02", `app-spec.json features[${id}]`, `feature "${id}" has no flow - add a flow with "covers": ["feature:${id}"]`);
  }
  for (const c of covered.keys()) if (!known.has(c)) fail("W01", "app-spec.json flows", `covers "${c}" matches no entity action or feature`);
  return { screens, flows };
}

// ---------------------------------------------------------------- source scan

function walk(dir, base, out) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name), base, out);
    } else out.push(posix(relative(base, join(dir, e.name))));
  }
  return out;
}

function rendererText(root) {
  const dir = join(root, "src");
  if (!existsSync(dir)) return "";
  return walk(dir, root, [])
    .filter((p) => SOURCE_EXT.has(extname(p).toLowerCase()) && !TEST_PATH.test(p))
    .map((p) => readFileSync(join(root, p), "utf8"))
    .join("\n");
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

function scanSource(root, spec, fail, desktop = false) {
  const roots = Array.isArray(spec.source) && spec.source.length ? spec.source : ["src", "index.html", ...(desktop ? ["electron"] : [])];
  const files = [];
  for (const r of roots) {
    const p = resolve(root, r);
    if (!existsSync(p)) continue;
    if (statSync(p).isDirectory()) files.push(...walk(p, root, []));
    else files.push(posix(relative(root, p)));
  }
  let scanned = 0;
  for (const rel of files) {
    if (TEST_PATH.test(rel)) continue;
    if (MOCK_FILE.test(rel)) fail("W11", rel, "a mock, fake or stub file in the app source - the app reads real data from its store or server");
    if (!SOURCE_EXT.has(extname(rel).toLowerCase())) continue;
    const text = readFileSync(resolve(root, rel), "utf8");
    scanned++;
    const hits = new Map();
    const hit = (code, index, msg) => {
      const n = (hits.get(code) || 0) + 1;
      hits.set(code, n);
      if (n <= MAX_HITS_PER_FILE) fail(code, `${rel}:${lineOf(text, index)}`, msg);
    };
    for (const [re, what] of PLACEHOLDER_TEXT) {
      const m = re.exec(text);
      if (m) hit("W10", m.index, `${what} in the source - write the real content the owner gave, or ask for it`);
    }
    const todo = UNFINISHED_COMMENT.exec(text);
    if (todo) hit("W10", todo.index, "a TODO or FIXME left in the app - finish the work or remove the feature from the screen");
    const mi = MOCK_IDENT.exec(text);
    if (mi) hit("W11", mi.index, `"${mi[0]}" - mock or sample data in the app; read real records from the store or server`);
    const imp = MOCK_IMPORT.exec(text);
    if (imp) hit("W11", imp.index, "a fake-data or mock-server library imported by the app (allowed only in tests and seeders)");
    const lat = FAKE_LATENCY.exec(text);
    if (lat) hit("W11", lat.index, "simulated latency or a simulated API - call the real store or server");
    const defines = (n) => new RegExp(`(?:function|const|let|var)\\s+${n}\\b|[{,]\\s*${n}\\s*[,}]|import\\s+${n}\\b|\\b${n}\\s*:`).test(text);
    const inComment = (index) => {
      const start = text.lastIndexOf("\n", index) + 1;
      const before = text.slice(start, index);
      return before.includes("//") || /^\s*(?:\*|\/\*|<!--|\{\/\*)/.test(before);
    };
    for (const m of text.matchAll(NATIVE_DIALOG)) {
      if (inComment(m.index)) continue;
      if (m[1] !== "alert" && !/window\./.test(m[0]) && defines(m[1])) continue;
      hit("W12", m.index, `native ${m[1]}() - use the app's own dialog or toast`);
    }
    for (const [re, what] of DEAD_HANDLER) {
      const m = re.exec(text);
      if (m) hit("W12", m.index, `${what} - every control does its real job, or it is not on the screen`);
    }
    const img = PLACEHOLDER_IMAGE_HOST.exec(text);
    if (img) hit("W13", img.index, `${img[0]} is a placeholder image service - use the owner's images, generated art, or a designed empty state`);
    const sc = SCAFFOLD_TEXT.exec(text);
    if (sc) hit("W14", sc.index, `scaffold leftover "${sc[0]}" - replace the starter screen with the app`);
  }
  for (const f of SCAFFOLD_FILES) if (existsSync(resolve(root, f))) fail("W14", f, "a scaffold logo is still in the project - delete it and use the app's own icon");
  return scanned;
}

// ---------------------------------------------------------------- page helper (runs inside the browser)

function pageHelper() {
  if (window.__checkApp) return;
  let lastMutation = performance.now();
  let printed = 0;
  let opened = 0;
  let copied = 0;
  new MutationObserver(() => {
    lastMutation = performance.now();
  }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  window.print = () => {
    printed++;
  };
  const nativeOpen = window.open;
  window.open = function (...args) {
    opened++;
    return nativeOpen.apply(window, args);
  };
  try {
    const clip = navigator.clipboard;
    if (clip && clip.writeText) {
      const write = clip.writeText.bind(clip);
      clip.writeText = (t) => {
        copied++;
        return write(t).catch(() => undefined);
      };
    }
  } catch {
    /* no clipboard here */
  }
  const norm = (s) => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  const low = (s) => norm(s).toLowerCase();
  const shown = (el) => {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return false;
    return el.checkVisibility ? el.checkVisibility({ opacityProperty: true, visibilityProperty: true, checkOpacity: true, checkVisibilityCSS: true }) : true;
  };
  const ownText = (el) => {
    const c = el.cloneNode(true);
    c.querySelectorAll("input,select,textarea,button,[aria-hidden='true']").forEach((n) => n.remove());
    return norm(c.textContent);
  };
  const byIds = (el) => {
    const ids = el.getAttribute("aria-labelledby");
    if (!ids) return "";
    return norm(ids.split(/\s+/).map((id) => {
      const n = document.getElementById(id);
      return n ? n.textContent : "";
    }).join(" "));
  };
  const nameOf = (el) => {
    const tag = el.tagName;
    const labelled = byIds(el) || norm(el.getAttribute("aria-label"));
    if (labelled) return labelled;
    if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") {
      if (el.labels && el.labels.length) {
        const t = norm([...el.labels].map(ownText).join(" "));
        if (t) return t;
      }
      if (["submit", "button", "reset"].includes(el.type)) return norm(el.value) || (el.type === "submit" ? "Submit" : "");
      return "";
    }
    if (el.isContentEditable || el.getAttribute("role") === "textbox" || el.getAttribute("role") === "combobox") return "";
    const t = norm(el.innerText);
    if (t) return t;
    const img = el.querySelector("img[alt]");
    if (img && norm(img.alt)) return norm(img.alt);
    const st = el.querySelector("svg title");
    if (st && norm(st.textContent)) return norm(st.textContent);
    return norm(el.getAttribute("title"));
  };
  const describe = (el) => {
    const tag = el.tagName.toLowerCase();
    const id = el.id ? `#${el.id}` : "";
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).slice(0, 2).join(".")}` : "";
    const t = norm(el.innerText || el.getAttribute("src") || el.getAttribute("name") || el.getAttribute("type") || "").slice(0, 40);
    return `${tag}${id}${cls}${t ? ` "${t}"` : ""}`;
  };
  const CONTROLS = "button, a[href], [role='button'], [role='link'], [role='tab'], [role='menuitem'], [role='menuitemradio'], [role='menuitemcheckbox'], [role='option'], [role='switch'], summary, input[type='submit'], input[type='button'], input[type='reset']";
  const FIELDS = "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='reset']):not([type='image']), select, textarea, [contenteditable='true'], [contenteditable=''], [role='textbox'], [role='combobox'], [role='checkbox'], [role='radio'], [role='switch'], [role='slider']";
  const disabled = (el) => el.disabled || el.getAttribute("aria-disabled") === "true" || !!el.closest("fieldset[disabled]") || !!el.closest("[inert]");
  const usable = (el) => shown(el) || !!(el.labels && [...el.labels].some(shown));
  const controlList = () => {
    const seen = new Map();
    return [...document.querySelectorAll(CONTROLS)].filter((el) => shown(el) && !disabled(el)).map((el) => {
      const name = nameOf(el);
      const key = `${el.tagName}|${name}`;
      const n = seen.get(key) || 0;
      seen.set(key, n + 1);
      const out = { key, n, name, tag: el.tagName.toLowerCase(), href: null, external: false, scheme: null, current: false };
      if (el.tagName === "A") {
        const raw = el.getAttribute("href") || "";
        out.href = raw;
        try {
          const u = new URL(el.href, location.href);
          out.scheme = u.protocol;
          out.external = u.origin !== location.origin;
          const strip = (p) => p.replace(/\/+$/, "") || "/";
          out.current = !raw.startsWith("#") && !out.external && strip(u.pathname) === strip(location.pathname) && u.search === location.search && (!u.hash || u.hash === location.hash);
        } catch {
          out.scheme = "bad";
        }
      }
      return out;
    });
  };
  const centre = (el) => {
    el.scrollIntoView({ block: "center", inline: "center" });
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    const hit = document.elementFromPoint(x, y);
    if (!hit || !(hit === el || el.contains(hit) || (el.labels && [...el.labels].some((l) => l === hit || l.contains(hit))))) return { covered: true, by: hit ? describe(hit) : "nothing", x, y };
    return { x, y };
  };
  const locateControl = (key, n) => {
    let k = 0;
    for (const el of document.querySelectorAll(CONTROLS)) {
      if (!shown(el) || disabled(el) || `${el.tagName}|${nameOf(el)}` !== key) continue;
      if (k++ === n) return centre(el);
    }
    return { missing: true };
  };
  const find = (kind, name, within) => {
    const want = low(name);
    const pool = kind === "field" ? [...document.querySelectorAll(FIELDS)] : [...document.querySelectorAll(`${CONTROLS}, input[type='checkbox'], input[type='radio']`)];
    const all = pool.filter((el) => !disabled(el) && usable(el)).map((el) => ({ el, name: low(nameOf(el)) })).filter((c) => c.name);
    let hits = all.filter((c) => c.name === want);
    if (!hits.length) hits = all.filter((c) => c.name.startsWith(want));
    if (!hits.length) hits = all.filter((c) => c.name.includes(want));
    if (within) {
      const w = low(within);
      hits = hits.map((c) => {
        let a = c.el.parentElement;
        while (a && !low(a.innerText).includes(w)) a = a.parentElement;
        return a ? { ...c, size: low(a.innerText).length } : null;
      }).filter(Boolean).sort((a, b) => a.size - b.size);
      if (hits.length) hits = hits.filter((c) => c.size === hits[0].size);
    }
    if (!hits.length) return { error: "not-found", names: [...new Set(all.map((c) => c.name))].slice(0, 30) };
    const el = hits[0].el;
    window.__checkAppTarget = el;
    const target = shown(el) ? el : [...el.labels].find(shown);
    const pos = centre(target);
    return { ...pos, tag: el.tagName.toLowerCase(), type: (el.getAttribute("type") || "").toLowerCase(), name: hits[0].name, matches: hits.length };
  };
  const setValue = (value) => {
    const el = window.__checkAppTarget;
    if (el.tagName === "SELECT") {
      const opt = [...el.options].find((o) => low(o.textContent) === low(value) || o.value === value) || [...el.options].find((o) => low(o.textContent).includes(low(value)));
      if (!opt) return { error: "no-option", options: [...el.options].map((o) => norm(o.textContent)) };
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, opt.value);
    } else {
      const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  };

  // ---------------------------------------------------------------- the select step
  // A dropdown can be the browser's <select> or the product's listbox. The frozen controls
  // contract: a role="combobox" button that opens a role="listbox" of role="option" rows,
  // the listbox hidden when closed. The gate clicks both; it never assumes either.
  const byName = (pool, label) => {
    const want = low(label);
    let hits = pool.filter((c) => c.name === want);
    if (!hits.length) hits = pool.filter((c) => c.name.startsWith(want));
    if (!hits.length) hits = pool.filter((c) => c.name.includes(want));
    return hits;
  };
  const selectNative = (label, value) => {
    const pool = [...document.querySelectorAll("select")]
      .filter((el) => !disabled(el) && usable(el))
      .map((el) => ({ el, name: low(nameOf(el)) }))
      .filter((c) => c.name);
    const hits = byName(pool, label);
    if (!hits.length) return { error: "no-select", names: pool.map((c) => c.name).slice(0, 20) };
    const el = hits[0].el;
    window.__checkAppTarget = el;
    const opt = [...el.options].find((o) => low(o.textContent) === low(value) || o.value === value) || [...el.options].find((o) => low(o.textContent).includes(low(value)));
    if (!opt) return { error: "no-option", tag: "select", options: [...el.options].map((o) => norm(o.textContent)) };
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(el, opt.value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, tag: "select" };
  };
  const comboboxPool = () =>
    [...document.querySelectorAll("[role='combobox']")]
      .filter((el) => !disabled(el) && usable(el))
      .map((el) => {
        const ids = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean);
        const fromIds = norm(ids.map((id) => document.getElementById(id)).filter(Boolean).map((n) => n.textContent).join(" "));
        return { el, name: low(fromIds || el.getAttribute("aria-label") || ""), list: el.getAttribute("aria-controls") || null };
      })
      .filter((c) => c.name);
  const comboboxTrigger = (label) => {
    const pool = comboboxPool();
    const hits = byName(pool, label);
    if (!hits.length) return { error: "no-combobox", names: pool.map((c) => c.name).slice(0, 20) };
    const el = hits[0].el;
    window.__checkAppTarget = el;
    const pos = centre(el);
    if (pos.covered) return { error: "covered", by: pos.by };
    return { ...pos, name: hits[0].name, list: hits[0].list, expanded: el.getAttribute("aria-expanded") };
  };
  // What the trigger shows after a choice: the contract's .choice-value span when the markup has
  // one, otherwise the trigger's own text. The chosen option is not the proof - the value left on
  // the trigger is, so a no-op onValueChange that only closes the list cannot pass.
  const comboboxText = (label, listId) => {
    const hits = byName(comboboxPool(), label);
    const byList = listId ? [...document.querySelectorAll("[role='combobox']")].find((el) => el.getAttribute("aria-controls") === listId) : null;
    const el = (hits[0] && hits[0].el) || byList;
    if (!el) return "";
    const value = el.querySelector(".choice-value");
    return norm((value ? value.textContent : el.textContent) || "");
  };
  const optionHit = (value, listId) => {
    const want = low(value);
    let scope = listId ? document.getElementById(listId) : document.querySelector("[role='listbox']:not([hidden])");
    if (!scope || (listId && !shown(scope))) scope = document.querySelector("[role='listbox']:not([hidden])");
    const all = (scope ? [...scope.querySelectorAll("[role='option']")] : []).filter(shown);
    let hits = all.filter((el) => low(el.textContent) === want);
    if (!hits.length) hits = all.filter((el) => low(el.textContent).includes(want));
    if (!hits.length) return { error: "no-option", options: all.map((el) => norm(el.textContent)).slice(0, 20) };
    const el = hits[0];
    window.__checkAppTarget = el;
    const pos = centre(el);
    if (pos.covered) return { error: "covered", by: pos.by };
    return { ...pos, text: norm(el.textContent) };
  };
  const listboxState = (listId) => {
    const open = [...document.querySelectorAll("[role='listbox']")].filter(shown);
    const own = listId ? document.getElementById(listId) : null;
    const target = own || open[0] || null;
    const trigger = [...document.querySelectorAll("[role='combobox']")].find((el) => (listId ? el.getAttribute("aria-controls") === listId : false));
    return { open: target ? shown(target) : open.length > 0, id: target ? target.id || null : null, expanded: trigger ? trigger.getAttribute("aria-expanded") : null };
  };
  const prepareTyping = () => {
    const el = window.__checkAppTarget;
    el.focus();
    if (el.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      return { value: el.textContent, editable: true };
    }
    if (typeof el.select === "function") el.select();
    return { value: el.value == null ? null : el.value, editable: false };
  };
  const valueOf = () => {
    const el = window.__checkAppTarget;
    return el.isContentEditable ? el.textContent : el.value == null ? null : el.value;
  };
  const checkedOf = () => {
    const el = window.__checkAppTarget;
    if ("checked" in el && (el.type === "checkbox" || el.type === "radio")) return el.checked;
    return el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true";
  };
  const hash = (str) => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `${(h >>> 0).toString(36)}:${str.length}`;
  };
  const sig = () => {
    const vals = [...document.querySelectorAll("input,select,textarea")].map((e) => (e.type === "checkbox" || e.type === "radio" ? (e.checked ? "1" : "0") : e.value)).join("\u0001");
    let storage = "";
    try {
      const dump = (s) => Object.keys(s).sort().map((k) => `${k}=${s.getItem(k)}`).join("\u0001");
      storage = `${dump(localStorage)}|${dump(sessionStorage)}`;
    } catch {
      /* storage blocked */
    }
    const canvas = [...document.querySelectorAll("canvas")].slice(0, 4).map((c) => {
      try {
        return hash(c.toDataURL());
      } catch {
        return "tainted";
      }
    }).join(",");
    const media = [...document.querySelectorAll("audio,video")].map((m) => `${m.paused}:${Math.round(m.currentTime)}`).join(",");
    return { href: location.href.replace(/#$/, ""), dom: hash(document.documentElement.outerHTML), title: document.title, canvas, media, vals, storage, scroll: `${Math.round(scrollX)},${Math.round(scrollY)}`, printed, opened, copied, cookie: document.cookie };
  };
  const audit = () => {
    const text = document.body ? norm(document.body.innerText) : "";
    // judge the screen by its main area when it has one, so a header and a nav alone do not count as content
    const main = document.querySelector("main, [role='main']") || document.body;
    const mainText = main ? norm(main.innerText) : "";
    const media = main ? [...main.querySelectorAll("img,svg,canvas,video,table,input,select,textarea,iframe")].filter(shown).length : 0;
    const imgs = [...document.images].filter(shown);
    const broken = imgs.filter((i) => i.complete && i.naturalWidth === 0).map((i) => i.currentSrc || i.getAttribute("src") || "(no src)");
    const unlabelled = [];
    for (const el of document.querySelectorAll(FIELDS)) if (usable(el) && !el.closest("[aria-hidden='true']") && !nameOf(el)) unlabelled.push(`field ${describe(el)}`);
    for (const el of document.querySelectorAll(CONTROLS)) if (shown(el) && !nameOf(el)) unlabelled.push(`control ${describe(el)}`);
    for (const i of imgs) if (!i.hasAttribute("alt")) unlabelled.push(`image ${describe(i)} has no alt`);
    const heads = [...document.querySelectorAll("h1,h2,[role='heading']")].filter(shown).map((h) => norm(h.innerText)).filter(Boolean).slice(0, 8);
    const placeholders = [...document.querySelectorAll("[placeholder]")].filter(shown).map((e) => e.getAttribute("placeholder"));
    const sources = [...imgs.map((i) => i.currentSrc || i.src), ...[...document.querySelectorAll("source[srcset],[style*='background']")].map((e) => e.getAttribute("srcset") || e.getAttribute("style"))];
    return { title: document.title, text: text.slice(0, 40000), textLength: text.length, mainText: mainText.slice(0, 400), mainLength: mainText.length, media, images: imgs.length, broken, unlabelled: unlabelled.slice(0, 20), heads, placeholders, sources, controls: controlList().length };
  };
  const overflow = (w) => {
    // a phone browser zooms out to fit wide content, so innerWidth grows; the layout width does not
    const layout = document.documentElement.clientWidth;
    if (layout > w + 1) return { scrollWidth: layout, width: w, offenders: [`the page lays out ${layout} px wide - add <meta name="viewport" content="width=device-width, initial-scale=1">`] };
    const sw = document.documentElement.scrollWidth;
    if (sw <= w + 1) return null;
    const wide = [...document.querySelectorAll("body *")].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.right > w + 1 && r.width > 0 && shown(el);
    });
    const outer = wide.filter((el) => !wide.some((o) => o !== el && o.contains(el))).slice(0, 3).map((el) => `${describe(el)} right=${Math.round(el.getBoundingClientRect().right)}px`);
    return { scrollWidth: sw, width: w, offenders: outer };
  };
  window.__checkApp = {
    quiet: () => performance.now() - lastMutation,
    text: () => (document.body ? norm(document.body.innerText) : ""),
    sig, controls: controlList, locateControl, find, setValue, prepareTyping, valueOf, checkedOf, audit, overflow,
    selectNative, comboboxTrigger, optionHit, listboxState, comboboxText,
  };
}

// ---------------------------------------------------------------- browser plumbing

function serve(dir) {
  return new Promise((ok) => {
    const root = normalize(dir);
    const server = createServer((req, res) => {
      const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
      let file = normalize(join(root, path));
      if (!file.startsWith(root)) {
        res.writeHead(403).end();
        return;
      }
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) {
        // history routing: an extension-less path is a screen, so the app shell answers it
        if (!extname(path)) file = join(root, "index.html");
        else {
          res.writeHead(404, { "Content-Type": "text/plain" }).end("not found");
          return;
        }
      }
      res.writeHead(200, { "Content-Type": MIME[extname(file).toLowerCase()] || "application/octet-stream", "Cache-Control": "no-store" });
      res.end(readFileSync(file));
    });
    server.listen(0, "127.0.0.1", () => ok(server));
  });
}

async function launch(exe) {
  const profile = mkdtempSync(join(tmpdir(), "app-check-"));
  const proc = spawn(exe, [
    "--headless=new",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    `--window-size=${DESKTOP.width},${DESKTOP.height}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--use-angle=swiftshader",
    "--enable-unsafe-swiftshader",
    "about:blank",
  ], { stdio: "ignore" });
  const portFile = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) {
    proc.kill();
    throw new Error("the browser did not open a DevTools port");
  }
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
        await sleep(300); // helper processes let go of their files a moment after exit
      }
    }
  };
  return { port, close };
}

async function connectBrowser(port) {
  const ver = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const ws = new WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((ok, bad) => {
    ws.onopen = ok;
    ws.onerror = bad;
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { ok, bad } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) bad(new Error(msg.error.message));
      else ok(msg.result);
    } else if (msg.method) for (const l of listeners.get(msg.sessionId || "") || []) l(msg);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, bad) => {
      pending.set(++id, { ok, bad });
      ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  const on = (sessionId, l) => {
    if (!listeners.has(sessionId)) listeners.set(sessionId, new Set());
    listeners.get(sessionId).add(l);
    return () => listeners.get(sessionId).delete(l);
  };
  return { send, on, close: () => ws.close() };
}

const newPage = () => ({ log: [], requests: 0, inflight: new Set(), urls: new Map(), errors: [], failures: [], dialogs: [], downloads: 0, popups: 0, waiters: [], offs: [] });

async function openPage(browser, viewport, origin) {
  const { browserContextId } = await browser.send("Target.createBrowserContext", { disposeOnDetach: true });
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank", browserContextId });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const page = newPage();
  await bindPage(browser, sessionId, targetId, page, origin, browserContextId);
  page.close = async () => {
    for (const off of page.offs.splice(0)) off();
    await browser.send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
  };
  await setViewport(page, viewport);
  return page;
}

async function bindPage(browser, sessionId, targetId, page, origin, browserContextId) {
  page.targetId = targetId;
  page.send = (method, params) => browser.send(method, params, sessionId);
  const offPage = browser.on(sessionId, (m) => {
    const p = m.params || {};
    switch (m.method) {
      case "Network.requestWillBeSent":
        if (!p.request.url.startsWith("data:") && !p.request.url.startsWith("blob:")) {
          page.inflight.add(p.requestId);
          // the browser refetches the page icon on same-document navigation, and analytics beacons fire on
          // any click: neither shows that a control did its job
          if (!["Other", "Ping", "CSPViolationReport", "Preflight"].includes(p.type)) {
            page.requests++;
            page.log.push(`${p.type || "?"} ${p.request.url}`);
          }
          page.urls.set(p.requestId, p.request.url);
        }
        break;
      case "Network.loadingFinished":
        page.inflight.delete(p.requestId);
        break;
      case "Network.loadingFailed":
        page.inflight.delete(p.requestId);
        if (!p.canceled && !/ERR_ABORTED|ERR_BLOCKED_BY_CLIENT|ERR_CACHE_MISS/.test(p.errorText || "")) page.failures.push(`${page.urls.get(p.requestId) || "a request"} failed: ${p.errorText}`);
        break;
      case "Network.responseReceived":
        if (p.response.status >= 400) page.failures.push(`${p.response.url} answered HTTP ${p.response.status}`);
        break;
      case "Runtime.exceptionThrown": {
        const d = p.exceptionDetails || {};
        page.errors.push(`uncaught: ${(d.exception && (d.exception.description || d.exception.value)) || d.text}`.split("\n")[0]);
        break;
      }
      case "Runtime.consoleAPICalled":
        if (p.type === "error" || p.type === "assert") page.errors.push(`console.${p.type}: ${(p.args || []).map((a) => (a.value !== undefined ? a.value : a.description || "")).join(" ")}`.split("\n")[0].slice(0, 300));
        break;
      case "Log.entryAdded":
        if (p.entry.level === "error" && !["network", "violation", "intervention"].includes(p.entry.source)) page.errors.push(`${p.entry.source}: ${p.entry.text}`.slice(0, 300));
        break;
      case "Page.javascriptDialogOpening":
        page.dialogs.push(`${p.type}("${String(p.message).slice(0, 60)}")`);
        page.send("Page.handleJavaScriptDialog", { accept: true, promptText: "" }).catch(() => {});
        break;
      case "Page.downloadWillBegin":
        page.downloads++;
        break;
      default:
        break;
    }
    for (const w of [...page.waiters]) if (w.method === m.method) {
      page.waiters.splice(page.waiters.indexOf(w), 1);
      w.ok(p);
    }
  });
  page.offs.push(offPage);
  const offTargets = browser.on("", (m) => {
    if (m.method === "Target.targetCreated" && m.params.targetInfo.openerId === targetId) page.popups++;
    if (m.method === "Browser.downloadWillBegin") page.downloads++;
  });
  page.offs.push(offTargets);
  page.waitFor = (method, ms) =>
    new Promise((ok, bad) => {
      const w = { method, ok };
      page.waiters.push(w);
      setTimeout(() => {
        const i = page.waiters.indexOf(w);
        if (i >= 0) {
          page.waiters.splice(i, 1);
          bad(new Error(`${method} did not arrive within ${ms} ms`));
        }
      }, ms);
    });
  page.eval = async (expression, ms = EVAL_TIMEOUT_MS) => {
    const res = await Promise.race([
      page.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
      sleep(ms).then(() => ({ timeout: true })),
    ]);
    if (res.timeout) throw new Error(`the page did not answer within ${ms} ms`);
    if (res.exceptionDetails) throw new Error((res.exceptionDetails.exception && res.exceptionDetails.exception.description) || res.exceptionDetails.text);
    return res.result.value;
  };
  page.drain = () => ({ errors: page.errors.splice(0), failures: page.failures.splice(0), dialogs: page.dialogs.splice(0) });
  await armPage(page);
  if (browserContextId) {
    await browser.send("Browser.setDownloadBehavior", { behavior: "deny", browserContextId, eventsEnabled: true }).catch(() => {});
    await browser.send("Browser.grantPermissions", { origin, browserContextId, permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"] }).catch(() => {});
  }
}

// Enables the domains a page check needs and installs the in-page helper. Separate from bindPage
// because an Android cold start opens a fresh CDP connection that has none of this yet.
async function armPage(page) {
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Network.enable");
  await page.send("Log.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${pageHelper.toString()})();` });
}

// ---------------------------------------------------------------- mobile (Android) plumbing
//
// --apk drives the app that is inside an Android package: it installs the APK on an attached
// emulator or phone, starts it cold for every screen and flow, finds the WebView's DevTools socket,
// forwards it over adb and speaks CDP to it. The screen, control and flow checks are the same ones
// the web and desktop modes use; only the transport and the two Android-only checks differ.

const APK_INSTALL_MS = 240000;
const APP_OPEN_MS = 30000;
const WEBVIEW_WAIT_MS = 40000;
const DANGEROUS_PERMISSIONS = [
  ["android.permission.CAMERA", "the camera"],
  ["android.permission.RECORD_AUDIO", "the microphone"],
  ["android.permission.READ_CONTACTS", "the contact list"],
  ["android.permission.ACCESS_FINE_LOCATION", "precise location"],
  ["android.permission.ACCESS_COARSE_LOCATION", "location"],
  ["android.permission.READ_SMS", "text messages"],
  ["android.permission.SEND_SMS", "text messages"],
  ["android.permission.READ_CALL_LOG", "the call log"],
  ["android.permission.CALL_PHONE", "phone calls"],
  ["android.permission.READ_PHONE_STATE", "the phone identity"],
  ["android.permission.READ_EXTERNAL_STORAGE", "shared storage"],
  ["android.permission.WRITE_EXTERNAL_STORAGE", "shared storage"],
  ["android.permission.ACCESS_BACKGROUND_LOCATION", "background location"],
];

function isFile(p) {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

function findAdb(a) {
  const names = process.platform === "win32" ? ["adb.exe"] : ["adb"];
  const cands = [];
  if (a.adb) cands.push(a.adb);
  for (const env of ["ANDROID_HOME", "ANDROID_SDK_ROOT"]) {
    const v = process.env[env];
    if (v) cands.push(join(v, "platform-tools", names[0]));
  }
  cands.push(names[0]);
  for (const c of cands) {
    if (!c.includes("/") && !c.includes("\\")) {
      const r = spawnSync(c, ["version"], { encoding: "utf8", timeout: 15000 });
      if (r.status === 0) return c;
      continue;
    }
    if (isFile(c)) return c;
  }
  return null;
}

function adbRun(adb, serial, args, timeout = 60000) {
  const res = spawnSync(adb, serial ? ["-s", serial, ...args] : args, { encoding: "utf8", timeout, maxBuffer: 64 * 1024 * 1024 });
  return { code: res.status, out: String(res.stdout || "").trim(), err: String(res.stderr || "").trim(), error: res.error ? res.error.message : null };
}

function adbDevices(adb) {
  const r = adbRun(adb, null, ["devices"], 20000);
  const list = r.out
    .split(/\r?\n/)
    .slice(1)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const [serial, state] = l.split(/\s+/);
      return { serial, state };
    });
  return { ...r, list };
}

function findAapt2(a) {
  if (a.aapt2) return isFile(a.aapt2) ? a.aapt2 : null;
  const bin = process.platform === "win32" ? "aapt2.exe" : "aapt2";
  for (const root of [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT].filter(Boolean)) {
    const bt = join(root, "build-tools");
    if (!existsSync(bt)) continue;
    const vers = readdirSync(bt).filter((v) => isFile(join(bt, v, bin)));
    if (vers.length) {
      vers.sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
      return join(bt, vers[vers.length - 1], bin);
    }
  }
  return null;
}

function readManifest(aapt2, apk) {
  const run = (args) => {
    const r = spawnSync(aapt2, args, { encoding: "utf8", timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
    return { out: String(r.stdout || ""), err: String(r.stderr || ""), code: r.status };
  };
  const badge = run(["dump", "badging", apk]);
  const tree = run(["dump", "xmltree", "--file", "AndroidManifest.xml", apk]);
  const pick = (re, text) => {
    const m = re.exec(text);
    return m ? m[1] : null;
  };
  return {
    ok: badge.code === 0 && badge.out.length > 0,
    error: badge.err || tree.err,
    pkg: pick(/package: name='([^']+)'/, badge.out),
    label: pick(/application-label:'([^']*)'/, badge.out),
    activity: pick(/launchable-activity: name='([^']+)'/, badge.out),
    permissions: [...badge.out.matchAll(/uses-permission: name='([^']+)'/g)].map((m) => m[1]),
    debuggable: /application-debuggable/.test(badge.out) || /debuggable\(0x0101000f\)=true/.test(tree.out),
    // allowBackup defaults to true: only an explicit false turns it off
    allowBackup: !/allowBackup\(0x01010280\)=false/.test(tree.out),
    // usesCleartextTraffic defaults to false from targetSdk 28 on: only an explicit true turns it on
    cleartext: /usesCleartextTraffic\(0x010104ec\)=true/.test(tree.out),
  };
}

const MIPMAP_DENSITIES = ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"];
const CAPACITOR_ANDROID_RES = join("node_modules", "@capacitor", "android", "capacitor", "src", "main", "res");
const CAPACITOR_CLI_TEMPLATE = join("node_modules", "@capacitor", "cli", "assets", "android-template.tar.gz");
const TEMPLATE_RES_PREFIX = "app/src/main/res/";
const LAUNCHER_ICON_NAMES = ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"];
// A PNG re-encoded by add-mobile.mjs keeps the pixels and loses the bytes, so the launcher icon is
// compared as an 8x8 average-colour grid: the same artwork lands inside a small drift, artwork that
// was actually drawn by someone else does not.
const ICON_GRID_SIDE = 8;
// Measured: resampling one artwork across the five densities moves a cell by up to 24 of 255, and
// artwork that was actually drawn by someone else sits above 200. 30 catches the first, the second
// cannot reach it.
const ICON_GRID_TOLERANCE = 30;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

/** The tar entries of the Capacitor Android template, so the icons inside it can be read without unpacking it. */
function readTarGz(file) {
  const buf = gunzipSync(readFileSync(file));
  const entries = new Map();
  for (let at = 0; at + 512 <= buf.length; ) {
    const name = buf.subarray(at, at + 100).toString("utf8").replace(/\0.*$/, "");
    if (!name) break;
    const size = parseInt(buf.subarray(at + 124, at + 136).toString("utf8").replace(/\0.*$/, "").trim() || "0", 8);
    entries.set(name, Buffer.from(buf.subarray(at + 512, at + 512 + size)));
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return entries;
}

/**
 * An 8-bit, non-interlaced PNG decoded to RGBA. This is the same subset add-mobile.mjs writes, so a
 * gate on a machine with no image library still compares the icon that actually ships.
 */
function decodePngImage(buf, label) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error(`${label} is not a PNG`);
  let at = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colourType = -1;
  let interlace = 0;
  let palette = null;
  const data = [];
  while (at + 8 <= buf.length) {
    const length = buf.readUInt32BE(at);
    const type = buf.subarray(at + 4, at + 8).toString("latin1");
    const body = buf.subarray(at + 8, at + 8 + length);
    at += 12 + length;
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      depth = body[8];
      colourType = body[9];
      interlace = body[12];
    } else if (type === "PLTE") palette = body;
    else if (type === "IDAT") data.push(body);
    else if (type === "IEND") break;
  }
  const channels = PNG_CHANNELS[colourType];
  if (depth !== 8 || interlace !== 0 || !channels) throw new Error(`${label} must be an 8-bit, non-interlaced PNG`);
  if (!width || !height) throw new Error(`${label} has no image size`);
  if (colourType === 3 && !palette) throw new Error(`${label} is a palette PNG without a palette`);
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    unfilterPngLine(raw[start], line, previous, channels);
    for (let x = 0; x < width; x++) writePngPixel(pixels, (y * width + x) * 4, line, x * channels, colourType, palette);
    previous = line;
  }
  return { width, height, pixels };
}

function unfilterPngLine(filter, line, previous, channels) {
  for (let i = 0; i < line.length; i++) {
    const left = i >= channels ? line[i - channels] : 0;
    const up = previous[i];
    const upLeft = i >= channels ? previous[i - channels] : 0;
    if (filter === 1) line[i] = (line[i] + left) & 0xff;
    else if (filter === 2) line[i] = (line[i] + up) & 0xff;
    else if (filter === 3) line[i] = (line[i] + ((left + up) >> 1)) & 0xff;
    else if (filter === 4) line[i] = (line[i] + pngPaeth(left, up, upLeft)) & 0xff;
    else if (filter !== 0) throw new Error(`PNG row filter ${filter} is not one of the five`);
  }
}

function pngPaeth(left, up, upLeft) {
  const guess = left + up - upLeft;
  const dLeft = Math.abs(guess - left);
  const dUp = Math.abs(guess - up);
  const dUpLeft = Math.abs(guess - upLeft);
  if (dLeft <= dUp && dLeft <= dUpLeft) return left;
  return dUp <= dUpLeft ? up : upLeft;
}

function writePngPixel(out, to, line, from, colourType, palette) {
  if (colourType === 6) {
    out[to] = line[from];
    out[to + 1] = line[from + 1];
    out[to + 2] = line[from + 2];
    out[to + 3] = line[from + 3];
  } else if (colourType === 2) {
    out[to] = line[from];
    out[to + 1] = line[from + 1];
    out[to + 2] = line[from + 2];
    out[to + 3] = 255;
  } else if (colourType === 4) {
    out[to] = line[from];
    out[to + 1] = line[from];
    out[to + 2] = line[from];
    out[to + 3] = line[from + 1];
  } else if (colourType === 0) {
    out[to] = line[from];
    out[to + 1] = line[from];
    out[to + 2] = line[from];
    out[to + 3] = 255;
  } else {
    const entry = line[from] * 3;
    out[to] = palette[entry];
    out[to + 1] = palette[entry + 1];
    out[to + 2] = palette[entry + 2];
    out[to + 3] = 255;
  }
}

/** The image as an 8x8 grid: each cell the alpha-weighted colour and the alpha share of its pixels. */
function iconGrid(image) {
  const cells = [];
  for (let cy = 0; cy < ICON_GRID_SIDE; cy++) {
    for (let cx = 0; cx < ICON_GRID_SIDE; cx++) {
      const x0 = Math.floor((cx * image.width) / ICON_GRID_SIDE);
      const x1 = Math.max(x0 + 1, Math.ceil(((cx + 1) * image.width) / ICON_GRID_SIDE));
      const y0 = Math.floor((cy * image.height) / ICON_GRID_SIDE);
      const y1 = Math.max(y0 + 1, Math.ceil(((cy + 1) * image.height) / ICON_GRID_SIDE));
      let red = 0;
      let green = 0;
      let blue = 0;
      let cover = 0;
      let pixels = 0;
      for (let y = y0; y < y1 && y < image.height; y++) {
        for (let x = x0; x < x1 && x < image.width; x++) {
          const at = (y * image.width + x) * 4;
          const alpha = image.pixels[at + 3] / 255;
          red += image.pixels[at] * alpha;
          green += image.pixels[at + 1] * alpha;
          blue += image.pixels[at + 2] * alpha;
          cover += alpha;
          pixels++;
        }
      }
      cells.push(pixels && cover
        ? { red: red / cover, green: green / cover, blue: blue / cover, alpha: cover / pixels }
        : { red: 0, green: 0, blue: 0, alpha: 0 });
    }
  }
  return cells;
}

/** True when both PNGs decode to the same artwork inside the grid tolerance, whatever their bytes. */
function sameIconArtwork(left, right) {
  const a = iconGrid(decodePngImage(left, "the project launcher icon"));
  const b = iconGrid(decodePngImage(right, "Capacitor's launcher icon"));
  return a.every((cell, at) => {
    const other = b[at];
    if (Math.abs(cell.alpha - other.alpha) * 255 > ICON_GRID_TOLERANCE) return false;
    if (cell.alpha * 255 < ICON_GRID_TOLERANCE && other.alpha * 255 < ICON_GRID_TOLERANCE) return true;
    return Math.abs(cell.red - other.red) <= ICON_GRID_TOLERANCE
      && Math.abs(cell.green - other.green) <= ICON_GRID_TOLERANCE
      && Math.abs(cell.blue - other.blue) <= ICON_GRID_TOLERANCE;
  });
}

/**
 * Capacitor's own launcher icons, per icon name and mipmap density, or null when this install keeps
 * them somewhere else. Capacitor 9 carries them only in the CLI's android template tarball; older
 * releases ship the same files in @capacitor/android, so the dependency is read first and the
 * tarball fills whatever it does not carry.
 */
function capacitorDefaultIcons(root) {
  const found = new Map(LAUNCHER_ICON_NAMES.map((name) => [name, new Map()]));
  const add = (name, density, body) => {
    if (!found.get(name).has(density)) found.get(name).set(density, body);
  };
  for (const name of LAUNCHER_ICON_NAMES) {
    for (const density of MIPMAP_DENSITIES) {
      const file = join(root, CAPACITOR_ANDROID_RES, `mipmap-${density}`, name);
      if (isFile(file)) add(name, density, readFileSync(file));
    }
  }
  const template = join(root, CAPACITOR_CLI_TEMPLATE);
  if (isFile(template)) {
    try {
      const entries = readTarGz(template);
      for (const name of LAUNCHER_ICON_NAMES) {
        for (const density of MIPMAP_DENSITIES) {
          const body = entries.get(`${TEMPLATE_RES_PREFIX}mipmap-${density}/${name}`);
          if (body) add(name, density, body);
        }
      }
    } catch {
      // a corrupt tarball leaves whatever @capacitor/android itself carries
    }
  }
  return [...found.values()].some((byDensity) => byDensity.size) ? found : null;
}

/**
 * W60: the launcher icon is still Capacitor's own. Every name Android reads - the square icon, the
 * round variant and the adaptive foreground - is compared with its own stock counterpart, by pixels
 * rather than bytes, so a re-encode of Capacitor's artwork is still Capacitor's artwork. The check
 * fails closed: with nothing to compare, the APK run fails instead of passing the icon unseen.
 */
function launcherIconCheck(root, fail) {
  const own = [];
  for (const name of LAUNCHER_ICON_NAMES) {
    for (const density of MIPMAP_DENSITIES) {
      const file = join(root, "android", "app", "src", "main", "res", `mipmap-${density}`, name);
      if (isFile(file)) own.push({ label: `mipmap-${density}/${name}`, name, density, file });
    }
  }
  if (!own.length) {
    const reason = "no android/app/src/main/res/mipmap-*/ic_launcher*.png under --root - run add-mobile.mjs in the project first";
    fail("W60", "android/app/src/main/res/mipmap-*", "there is no launcher icon to compare, so nothing proves the icon is the app's own - run add-mobile.mjs in the project first");
    return { status: "not-run", reason };
  }
  const defaults = capacitorDefaultIcons(root);
  if (!defaults) {
    const reason = "node_modules holds no @capacitor launcher icon, so Capacitor's default cannot be identified - run npm install, then check again";
    fail("W60", "node_modules/@capacitor", "Capacitor's own icon cannot be identified, so nothing proves the launcher icon is the app's own - run npm install, then check again");
    return { status: "not-run", reason };
  }
  const stock = [];
  const unreadable = [];
  const names = LAUNCHER_ICON_NAMES.map((name) => ({ name, compared: 0, stock: [], unreadable: [] }));
  let compared = 0;
  for (const entry of own) {
    const counterpart = defaults.get(entry.name).get(entry.density);
    if (!counterpart) continue;
    compared++;
    const bucket = names.find((n) => n.name === entry.name);
    bucket.compared++;
    try {
      if (sameIconArtwork(readFileSync(entry.file), counterpart)) {
        stock.push(entry.label);
        bucket.stock.push(entry.label);
      }
    } catch {
      unreadable.push(entry.label);
      bucket.unreadable.push(entry.label);
    }
  }
  if (!compared) {
    const reason = `Capacitor's own icon is not in node_modules at this project's densities, so none of the ${own.length} launcher icon file(s) could be compared - run npm install, then check again`;
    fail("W60", "node_modules/@capacitor", reason);
    return { status: "not-run", reason };
  }
  if (stock.length) {
    fail("W60", "android/app/src/main/res/mipmap-*", `the launcher icon is still Capacitor's default (${stock.join(", ")} the same image Capacitor generates) - the launcher icon is the app's face on the phone: draw it, render build/icon.png (render-icon.mjs) and run add-mobile.mjs`);
  }
  if (unreadable.length) {
    fail("W60", "android/app/src/main/res/mipmap-*", `${unreadable.join(", ")} could not be read as a PNG, so it cannot be proven to be the app's own - re-render build/icon.png (render-icon.mjs) and run add-mobile.mjs`);
  }
  const status = stock.length ? "stock" : unreadable.length ? "unreadable" : "ok";
  return { status, compared, stock, names, ...(unreadable.length ? { unreadable } : {}) };
}

/** One line for the launcher-icon check, printed whether or not a device is attached. */
function iconLine(icon) {
  if (icon.status === "not-run") return `SKIP  W60 launcher icon: ${icon.reason}`;
  if (icon.status === "unreadable") return `ICON  launcher icon: ${icon.unreadable.join(", ")} could not be read as a PNG`;
  return `ICON  launcher icon: ${icon.status === "stock" ? "Capacitor's default" : `the app's own (${icon.compared} icon file(s) compared with @capacitor)`}`;
}

function appPid(adb, serial, pkg) {
  const r = adbRun(adb, serial, ["shell", "pidof", pkg], 15000);
  return (r.out || "").split(/\s+/).filter(Boolean)[0] || null;
}

function webviewSocketFor(adb, serial, pid) {
  const r = adbRun(adb, serial, ["shell", "cat", "/proc/net/unix"], 25000);
  const names = (r.out.match(/@webview_devtools_remote_\d+/g) || []).map((s) => s.slice(1));
  if (!names.length || !pid) return null;
  // strictly this app's socket: another app's WebView on the same device must never be driven by this gate
  return names.find((n) => n.endsWith(`_${pid}`)) || null;
}

async function waitForWebView(adb, serial, pkg, deadlineMs) {
  const end = Date.now() + deadlineMs;
  let pid = null;
  while (Date.now() < end) {
    pid = appPid(adb, serial, pkg);
    if (pid) {
      const socket = webviewSocketFor(adb, serial, pid);
      if (socket) return { pid, socket };
    }
    await sleep(400);
  }
  return null;
}

function forwardSocket(adb, serial, socket) {
  const r = adbRun(adb, serial, ["forward", "tcp:0", `localabstract:${socket}`], 30000);
  const port = Number((r.out || "").split(/\s+/).filter(Boolean)[0]);
  if (!Number.isFinite(port) || port <= 0) return { port: null, error: r.err || r.out || `adb forward exited ${r.code}` };
  return { port, error: null };
}

async function devtoolsPage(port, deadlineMs) {
  const end = Date.now() + deadlineMs;
  let last = "no answer";
  while (Date.now() < end) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(4000) });
      const list = await res.json();
      const page = Array.isArray(list) ? list.find((t) => t.type === "page" && t.webSocketDebuggerUrl) : null;
      if (page) return page;
      last = "the DevTools endpoint lists no page";
    } catch (e) {
      last = e.message;
    }
    await sleep(500);
  }
  return { error: last };
}

// One CDP connection that can be pointed at a new WebView socket without losing its listeners: a
// cold start gives the app a new pid and therefore a new socket, but the page checks continue.
function makeTransport() {
  const pending = new Map();
  const listeners = new Map();
  let ws = null;
  let id = 0;
  const dispatch = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { ok, bad } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) bad(new Error(m.error.message));
      else ok(m.result);
    } else if (m.method) for (const l of listeners.get(m.sessionId || "") || []) l(m);
  };
  const send = (method, params = {}) =>
    new Promise((ok, bad) => {
      if (!ws) return bad(new Error("the WebView connection is closed"));
      pending.set(++id, { ok, bad });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const on = (key, l) => {
    const k = key || "";
    if (!listeners.has(k)) listeners.set(k, new Set());
    listeners.get(k).add(l);
    return () => listeners.get(k).delete(l);
  };
  const connect = async (url) => {
    if (ws) {
      try {
        ws.close();
      } catch {
        /* already gone */
      }
    }
    for (const [, p] of pending) p.bad(new Error("the WebView connection was replaced"));
    pending.clear();
    const next = new WebSocket(url);
    await new Promise((ok, bad) => {
      next.onopen = ok;
      next.onerror = () => bad(new Error(`could not attach to the WebView at ${url}`));
    });
    next.onmessage = dispatch;
    ws = next;
  };
  return { send, on, connect, close: () => ws && ws.close() };
}

async function makeApkRuntime(adb, serial, pkg, activity) {
  const transport = makeTransport();
  const rt = {
    adb,
    serial,
    pkg,
    activity,
    transport,
    origin: null,
    port: null,
    socket: null,
    target: null,
    async restart({ clear = false } = {}) {
      if (clear) adbRun(adb, serial, ["shell", "pm", "clear", pkg], 30000);
      adbRun(adb, serial, ["shell", "am", "force-stop", pkg], 30000);
      const start = adbRun(adb, serial, ["shell", "am", "start", "-W", "-n", `${pkg}/${activity}`], APP_OPEN_MS);
      if (start.code !== 0 || /\bError:/i.test(start.out) || /does not exist/i.test(start.out)) {
        throw new Error(`could not start ${pkg}/${activity}: ${(start.out || start.err || `adb exited ${start.code}`).split(/\r?\n/).slice(0, 2).join(" ")}`);
      }
      const found = await waitForWebView(adb, serial, pkg, WEBVIEW_WAIT_MS);
      if (!found) throw new Error(`no WebView DevTools socket for ${pkg} after ${WEBVIEW_WAIT_MS / 1000}s - is this a WebView app, and is WebView debugging on?`);
      const fwd = forwardSocket(adb, serial, found.socket);
      if (!fwd.port) throw new Error(`adb could not forward ${found.socket}: ${fwd.error}`);
      const page = await devtoolsPage(fwd.port, WEBVIEW_WAIT_MS);
      if (!page || page.error) throw new Error(`the WebView accepted the forward but answered no page: ${(page && page.error) || "empty"}`);
      await transport.connect(page.webSocketDebuggerUrl);
      rt.port = fwd.port;
      rt.socket = found.socket;
      rt.target = page;
      rt.origin = (() => {
        try {
          return new URL(page.url).origin;
        } catch {
          return null;
        }
      })();
      return page;
    },
    async detach() {
      if (rt.port) adbRun(adb, serial, ["forward", `--remove`, `tcp:${rt.port}`], 15000);
      transport.close();
      rt.port = null;
    },
  };
  return rt;
}

async function openApkPage(rt, viewport, root) {
  // a new screen or flow starts from a clean app, the way a fresh browser profile does on the web
  await rt.restart({ clear: true });
  const page = newPage();
  page.root = root;
  page.mobile = true;
  page.origin = rt.origin;
  page.targetId = rt.target.id;
  page.viewport = viewport;
  await bindPage(rt.transport, undefined, rt.target.id, page, rt.origin, null);
  page.close = async () => {
    for (const off of page.offs.splice(0)) off();
    await rt.detach().catch(() => {});
  };
  // a reload on a phone is the app starting again: force-stop, start, and come back to the same path.
  // The data is NOT cleared here: surviving this restart is exactly what a reload is testing.
  page.restart = async () => {
    const where = await page.eval("location.pathname + location.search").catch(() => "/");
    await rt.restart({ clear: false });
    await armPage(page);
    // the device metrics belong to the CDP session, so a new connection starts at the device's own size
    await setViewport(page, page.viewport);
    const target = new URL(where || "/", rt.origin).href;
    const current = await page.eval("location.href").catch(() => "");
    if (current === target) await reload(page);
    else await navigate(page, target);
  };
  await setViewport(page, viewport);
  return page;
}

// ---------------------------------------------------------------- desktop (Electron) plumbing

function resourcesOf(exe) {
  const mac = exe.replace(/\\/g, "/").match(/^(.*\.app)\/Contents\/MacOS\/[^/]+$/);
  return mac ? join(mac[1], "Contents", "Resources") : join(dirname(exe), "resources");
}

/** The file list of an asar archive, and a reader for one entry. */
function readAsar(file) {
  const buf = readFileSync(file);
  const headerSize = buf.readUInt32LE(4);
  const jsonSize = buf.readUInt32LE(12);
  const header = JSON.parse(buf.toString("utf8", 16, 16 + jsonSize));
  const dataStart = 8 + headerSize;
  const files = new Map();
  const visit = (node, prefix) => {
    for (const [name, n] of Object.entries(node.files || {})) {
      const p = prefix ? `${prefix}/${name}` : name;
      if (n.files) visit(n, p);
      else if (!n.link) files.set(p, n);
    }
  };
  visit(header, "");
  const text = (p) => {
    const n = files.get(p);
    if (!n || n.unpacked) return null;
    const at = dataStart + Number(n.offset);
    return buf.toString("utf8", at, at + n.size);
  };
  return { files, text };
}

function readFuses(exe) {
  const buf = readFileSync(exe);
  const at = buf.indexOf(FUSE_SENTINEL);
  if (at < 0) return null;
  const pos = at + FUSE_SENTINEL.length;
  const fuses = {};
  for (let i = 0; i < buf[pos + 1] && i < FUSES.length; i++) fuses[FUSES[i]] = String.fromCharCode(buf[pos + 2 + i]);
  return fuses;
}

/** What the package holds, checked before anything runs. Returns the main-process files, or null when the app cannot run. */
function checkPackage(root, exe, fail) {
  const res = resourcesOf(exe);
  if (existsSync(join(res, "default_app.asar")) && !existsSync(join(res, "app.asar"))) {
    fail("W40", "--exe", `${basename(exe)} is the bare Electron runtime, not a packaged app - run npm run package and pass release/<platform>-unpacked/<product name>${extname(exe)}`);
    return null;
  }
  if (!existsSync(join(res, "app.asar"))) {
    fail("W40", "--exe", existsSync(join(res, "app")) ? "the app's files sit loose in resources/app - package with asar (electron-builder does by default)" : `no resources/app.asar next to ${basename(exe)} - pass the packaged app`);
    return null;
  }
  let asar;
  try {
    asar = readAsar(join(res, "app.asar"));
  } catch (e) {
    fail("W40", "resources/app.asar", `unreadable: ${e.message}`);
    return null;
  }
  const paths = [...asar.files.keys()];
  const secrets = paths.filter((p) => ASAR_SECRET.test(p));
  const tools = [...new Set(paths.filter((p) => ASAR_BUILD_TOOL.test(p)).map((p) => p.split("/").slice(0, p.startsWith("node_modules/@") ? 3 : 2).join("/")))];
  const sources = paths.filter((p) => ASAR_SOURCE.test(p));
  if (secrets.length) fail("W41", "resources/app.asar", `ships ${secrets.slice(0, 3).join(", ")} - keys and env files never go into the package; read them at run time or leave them out`);
  if (tools.length) fail("W41", "resources/app.asar", `ships build tools (${tools.slice(0, 4).join(", ")}) - move them to devDependencies so they stay out of the package`);
  if (sources.length) fail("W41", "resources/app.asar", `ships source files (${sources.slice(0, 3).join(", ")}) - package dist/ and electron/ only (electron-builder "files")`);
  let pkg = {};
  try {
    pkg = JSON.parse(asar.text("package.json") || "{}");
  } catch {
    pkg = {};
  }
  if (!pkg.main || !asar.files.has(String(pkg.main).replace(/^\.\//, ""))) fail("W40", "resources/app.asar", `package.json "main" (${pkg.main || "missing"}) is not in the package`);
  const fuses = readFuses(exe);
  if (!fuses) fail("W42", "--exe", `no Electron fuse wire in ${basename(exe)} - is this an Electron app?`);
  else for (const [fuse, [want, why]] of Object.entries(FUSE_WANT)) {
    if (fuses[fuse] !== undefined && fuses[fuse] !== want) fail("W42", `fuse ${fuse}`, `is ${want === "0" ? "on" : "off"}: ${why} - set electronFuses in electron-builder.json as the starter does`);
  }
  const mainFiles = paths.filter((p) => /\.(?:m?js|cjs)$/.test(p) && !p.startsWith("node_modules/") && !p.startsWith("dist/")).map((p) => ({ path: p, text: asar.text(p) || "" }));
  const all = mainFiles.map((f) => f.text).join("\n");
  for (const f of mainFiles) {
    for (const [re, why] of INSECURE_PREFS) if (re.test(f.text)) fail("W43", f.path, `${why} - keep contextIsolation, sandbox and webSecurity on, nodeIntegration off, and expose one named function per job`);
    if (DEV_LOAD.test(f.text)) fail("W29", f.path, "the packaged app loads a development server - serve dist/ from the app:// protocol as electron/main.mjs does");
    if (NATIVE_CALL.test(f.text) && !/(^|\/)os\.[cm]?js$/.test(f.path)) fail("W47", f.path, `calls ${f.text.match(NATIVE_CALL)[0]} directly - route dialogs and links through electron/os.mjs, so the gate can drive them and every one is validated in one place`);
  }
  if (mainFiles.length && !/setWindowOpenHandler/.test(all)) fail("W48", "main process", "no setWindowOpenHandler - window.open and target=_blank links open new app windows; deny them and open https links outside");
  if (mainFiles.length && !/will-navigate/.test(all)) fail("W48", "main process", "no will-navigate guard - a link can navigate the app window to any site");
  const builder = ["electron-builder.json", "electron-builder.json5", "electron-builder.yml", "electron-builder.yaml"].map((f) => join(root, f)).find((f) => existsSync(f));
  const builderText = builder ? readFileSync(builder, "utf8") : "";
  if (/\bREPLACE\b/.test(builderText)) fail("W10", basename(builder), "still has REPLACE values - give the app its real id and product name");
  const iconRef = (builderText.match(/"icon"\s*:\s*"([^"]+)"/) || [])[1];
  const icons = [iconRef, "build/icon.png", "build/icon.ico", "build/icon.icns"].filter(Boolean).map((p) => join(root, p));
  if (!icons.some((p) => existsSync(p))) fail("W49", "build/icon.png", "the app has no icon, so it ships with Electron's - draw build/icon.svg and render build/icon.png (render-icon.mjs)");
  return { mainFiles, pkg };
}

function appEnv(osDir) {
  const env = { ...process.env, APP_CHECK_DIR: osDir };
  // a tool that runs inside Electron may carry these; the app under test must start as itself
  for (const k of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "ELECTRON_NO_ATTACH_CONSOLE", "ELECTRON_ENABLE_LOGGING"]) delete env[k];
  return env;
}

async function launchApp(exe, dirs, page) {
  // a window behind other windows is throttled by Chromium; these keep it running while the gate drives it
  const awake = ["--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling", "--disable-features=CalculateNativeWinOcclusion"];
  const proc = spawn(exe, ["--remote-debugging-port=0", `--user-data-dir=${dirs.userData}`, ...awake], { env: appEnv(dirs.osDir), stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  const take = (d) => {
    const chunk = String(d);
    out += chunk;
    for (const line of chunk.split(/\r?\n/)) if (line && !line.startsWith("[") && MAIN_ERROR.test(line)) page.errors.push(`main process: ${line.trim()}`.slice(0, 300));
  };
  proc.stdout.on("data", take);
  proc.stderr.on("data", take);
  let code = null;
  const exited = new Promise((ok) => proc.once("exit", (c) => ok((code = c ?? "signal"))));
  let ws = null;
  for (let t = 0; t < APP_START_MS / 100 && !ws && code === null; t++) {
    ws = (/DevTools listening on (ws:\/\/\S+)/.exec(out) || [])[1] || null;
    if (!ws) await sleep(100);
  }
  if (!ws) {
    try {
      proc.kill();
    } catch {
      /* already gone */
    }
    const tail = out.split(/\r?\n/).filter((l) => l && !l.startsWith("[")).slice(-3).join(" | ");
    throw new Error(code !== null ? `the app quit at start (exit ${code})${tail ? `: ${tail}` : ""}` : "the app opened no DevTools port within 20 s");
  }
  return { proc, ws, port: new URL(ws).port, exited, alive: () => code === null };
}

async function findWindow(port) {
  const end = Date.now() + APP_START_MS;
  let list = [];
  while (Date.now() < end) {
    try {
      list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    } catch {
      list = [];
    }
    const win = list.find((t) => t.type === "page" && !t.url.startsWith("devtools://") && t.url !== "about:blank" && t.url !== "");
    if (win) return { id: win.id, url: win.url, devtools: list.some((t) => t.url.startsWith("devtools://")) };
    await sleep(150);
  }
  throw new Error("the app opened no window within 20 s");
}

async function connectWs(url) {
  const port = new URL(url).port;
  return connectBrowser(port);
}

/** A page in a freshly started copy of the packaged app, with its own empty userData folder. */
async function openAppPage(exe, viewport, root) {
  const work = mkdtempSync(join(tmpdir(), "app-desktop-"));
  const dirs = { work, userData: join(work, "user-data"), osDir: join(work, "os") };
  mkdirSync(join(dirs.osDir, "open"), { recursive: true });
  writeFileSync(join(dirs.osDir, "check-dir"), "");
  const page = newPage();
  page.root = root;
  page.desktop = dirs;
  page.viewport = viewport;
  const start = async () => {
    page.app = await launchApp(exe, dirs, page);
    page.browser = await connectWs(page.app.ws);
    const win = await findWindow(page.app.port);
    page.devtoolsOpen = win.devtools;
    const { sessionId } = await page.browser.send("Target.attachToTarget", { targetId: win.id, flatten: true });
    await bindPage(page.browser, sessionId, win.id, page, null, null);
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true }).catch(() => {});
    await reload(page); // the page helper only reaches documents loaded after it was registered
    await setViewport(page, page.viewport);
    page.origin = await page.eval("location.origin");
  };
  const stop = async () => {
    for (const off of page.offs.splice(0)) off();
    if (page.app && page.app.alive()) {
      await page.eval("setTimeout(() => window.close(), 20), 1", 2000).catch(() => {});
      const how = await Promise.race([page.app.exited, sleep(APP_QUIT_MS).then(() => "timeout")]);
      if (how === "timeout") {
        page.errors.push("main process: the app did not quit within 8 s of its window closing");
        try {
          page.app.proc.kill();
        } catch {
          /* already gone */
        }
        await Promise.race([page.app.exited, sleep(3000)]);
      }
    }
    if (page.browser) page.browser.close();
  };
  page.osCalls = () => {
    const f = join(dirs.osDir, "os-calls.jsonl");
    return existsSync(f) ? readFileSync(f, "utf8").split("\n").filter(Boolean).length : 0;
  };
  page.restart = async () => {
    const at = await page.eval("location.href").catch(() => null);
    await stop();
    await start();
    if (at && at !== (await page.eval("location.href").catch(() => null))) await navigate(page, at);
  };
  page.close = async () => {
    await stop();
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        rmSync(work, { recursive: true, force: true });
        return;
      } catch {
        await sleep(300); // helper processes let go of their files a moment after exit
      }
    }
  };
  try {
    await start();
  } catch (e) {
    await page.close();
    throw e;
  }
  return page;
}

async function setViewport(page, v) {
  await page.send("Emulation.setDeviceMetricsOverride", { width: v.width, height: v.height, deviceScaleFactor: v.deviceScaleFactor, mobile: v.mobile });
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: v.mobile, maxTouchPoints: v.mobile ? 5 : 0 }).catch(() => {});
}

async function settle(page, minMs = 120) {
  const start = Date.now();
  await sleep(minMs);
  while (Date.now() - start < SETTLE_CAP_MS) {
    let quiet = 0;
    try {
      quiet = await page.eval("window.__checkApp ? window.__checkApp.quiet() : 99999", 2000);
    } catch {
      quiet = 0;
    }
    if (page.inflight.size === 0 && quiet >= SETTLE_QUIET_MS) return;
    await sleep(60);
  }
}

async function navigate(page, url) {
  const loaded = page.waitFor("Page.loadEventFired", NAV_TIMEOUT_MS);
  const res = await page.send("Page.navigate", { url });
  if (res.errorText) {
    loaded.catch(() => {});
    throw new Error(`could not open ${url}: ${res.errorText}`);
  }
  await loaded;
  await settle(page);
}

async function reload(page) {
  const loaded = page.waitFor("Page.loadEventFired", NAV_TIMEOUT_MS);
  await page.send("Page.reload", {});
  await loaded;
  await settle(page);
}

async function click(page, x, y) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

const KEYS = {
  Enter: { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" },
  Escape: { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 },
  Tab: { key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 },
  Backspace: { key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 },
  Delete: { key: "Delete", code: "Delete", windowsVirtualKeyCode: 46 },
  Space: { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", windowsVirtualKeyCode: 39 },
};

async function press(page, name) {
  const k = KEYS[name];
  if (!k) throw new Error(`press supports ${Object.keys(KEYS).join(", ")} - got "${name}"`);
  await page.send("Input.dispatchKeyEvent", { type: k.text ? "keyDown" : "rawKeyDown", ...k });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...k, text: undefined });
}

async function screenshot(page, file, full) {
  let params = { format: "png" };
  if (full) {
    const m = await page.send("Page.getLayoutMetrics");
    const size = m.cssContentSize || m.contentSize;
    const vp = m.cssLayoutViewport || m.layoutViewport;
    const height = Math.min(Math.ceil(size.height), MAX_SHOT_HEIGHT);
    params = { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: vp.clientWidth, height, scale: 1 } };
  }
  const { data } = await page.send("Page.captureScreenshot", params);
  writeFileSync(file, Buffer.from(data, "base64"));
  return file;
}

// ---------------------------------------------------------------- flows

async function locate(page, kind, name, within) {
  const end = Date.now() + STEP_TIMEOUT_MS;
  let last;
  for (;;) {
    last = await page.eval(`window.__checkApp.find(${JSON.stringify(kind)}, ${JSON.stringify(String(name))}, ${JSON.stringify(within || null)})`);
    if (!last.error && !last.covered) return last;
    if (Date.now() > end) break;
    await sleep(150);
  }
  if (last.covered) throw new Error(`the ${kind} "${name}" is covered by ${last.by} - something sits on top of it`);
  const seen = last.names.length ? last.names.map((n) => `"${n}"`).join(", ") : "none";
  throw new Error(`no ${kind} named "${name}"${within ? ` inside the part showing "${within}"` : ""}. Named ${kind}s on screen: ${seen}`);
}

async function fill(page, label, value) {
  const t = await locate(page, "field", label);
  if (t.tag === "select" || VALUE_TYPES.has(t.type)) {
    const r = await page.eval(`window.__checkApp.setValue(${JSON.stringify(value)})`);
    if (r.error) throw new Error(`"${label}" has no option "${value}" - options: ${r.options.join(", ")}`);
    return;
  }
  await click(page, t.x, t.y);
  const before = await page.eval("window.__checkApp.prepareTyping()");
  if (value === "") {
    if (before.value) await press(page, "Backspace");
    return;
  }
  await page.send("Input.insertText", { text: value });
  const now = await page.eval("window.__checkApp.valueOf()");
  if (now === "" || (now !== value && now === before.value)) throw new Error(`typed "${value}" into "${label}" but the field did not take it - a controlled input with no change handler, or a read-only field`);
}

// The select step drives whichever dropdown the app built: a native <select> when one
// matches the label, and otherwise the product's listbox - click the combobox, click the
// option by its text, then wait for the list to close. The DOM contract is frozen in the
// controls contract (role=combobox button over a role=listbox of role=option rows).
async function selectValue(page, label, value) {
  const native = await page.eval(`window.__checkApp.selectNative(${JSON.stringify(label)}, ${JSON.stringify(value)})`);
  if (native.ok) return;
  if (native.error === "no-option") throw new Error(`"${label}" has no option "${value}" - options: ${native.options.join(", ")}`);

  const trigger = await page.eval(`window.__checkApp.comboboxTrigger(${JSON.stringify(label)})`);
  if (trigger.error === "covered") throw new Error(`the dropdown "${label}" is covered by ${trigger.by} - something sits on top of it`);
  if (trigger.error) {
    const seen = trigger.names.length ? ` Named dropdowns on screen: ${trigger.names.map((n) => `"${n}"`).join(", ")}.` : "";
    throw new Error(`"${label}" is neither a <select> nor a role="combobox"${seen} Give the dropdown the ChoiceField markup (a role=combobox button over a role=listbox).`);
  }
  await click(page, trigger.x, trigger.y);
  await settle(page, 200);

  const list = trigger.list || null;
  let opt;
  const optEnd = Date.now() + STEP_TIMEOUT_MS;
  for (;;) {
    opt = await page.eval(`window.__checkApp.optionHit(${JSON.stringify(value)}, ${JSON.stringify(list)})`);
    if (!opt.error || opt.error === "covered") break;
    if (Date.now() > optEnd) break;
    await sleep(150);
  }
  if (opt.error === "covered") throw new Error(`the option "${value}" in "${label}" is covered by ${opt.by} - something sits on top of the list`);
  if (opt.error) {
    const seen = opt.options.length ? ` - options: ${opt.options.join(", ")}` : " - clicking the combobox opened no listbox";
    throw new Error(`the listbox for "${label}" has no option "${value}"${seen}`);
  }
  await click(page, opt.x, opt.y);
  await settle(page, 200);

  // The contract is not "the list closed" but "the trigger now shows the choice": a no-op
  // onValueChange that only closes the list leaves the old value on the trigger, so read it back.
  const wanted = String(value).replace(/\s+/g, " ").trim().toLowerCase();
  let state = { open: true, expanded: "true" };
  let shownValue = "";
  const closeEnd = Date.now() + STEP_TIMEOUT_MS;
  for (;;) {
    state = await page.eval(`window.__checkApp.listboxState(${JSON.stringify(list)})`);
    shownValue = await page.eval(`window.__checkApp.comboboxText(${JSON.stringify(label)}, ${JSON.stringify(list)})`);
    if (!state.open && state.expanded !== "true" && shownValue.toLowerCase().includes(wanted)) return;
    if (Date.now() > closeEnd) break;
    await sleep(150);
  }
  if (!state.open && state.expanded !== "true") {
    throw new Error(`chose "${value}" in "${label}" but the combobox still reads "${shownValue}" - the click closed the list without setting the value (a no-op onValueChange)`);
  }
  throw new Error(`choosing "${value}" in "${label}" left its listbox open (aria-expanded=${state.expanded}) - the contract is that it closes on select`);
}

async function expectText(page, wanted, present) {
  const list = Array.isArray(wanted) ? wanted : [wanted];
  const end = Date.now() + STEP_TIMEOUT_MS;
  let text = "";
  for (;;) {
    text = await page.eval("window.__checkApp.text()");
    const low = text.toLowerCase();
    const missing = list.filter((w) => !low.includes(String(w).replace(/\s+/g, " ").trim().toLowerCase()));
    const ok = present ? missing.length === 0 : missing.length === list.length;
    if (ok) return;
    if (Date.now() > end) {
      const bad = present ? missing : list.filter((w) => !missing.includes(w));
      throw new Error(`${present ? "did not find" : "still shows"} ${bad.map((w) => `"${w}"`).join(", ")}. The screen reads: "${text.slice(0, 240)}${text.length > 240 ? "..." : ""}"`);
    }
    await sleep(150);
  }
}

async function runStep(page, origin, step) {
  const op = Object.keys(step)[0];
  const arg = step[op];
  switch (op) {
    case "goto":
      return navigate(page, new URL(String(arg), origin).href);
    case "reload":
      return page.restart ? page.restart() : reload(page);
    case "chooseFile": {
      if (!page.desktop) throw new Error("chooseFile answers a native open dialog: it needs --exe");
      const src = resolve(page.root, String(arg));
      if (!existsSync(src)) throw new Error(`${arg} not found under the project`);
      const dir = join(page.desktop.osDir, "open");
      for (const f of readdirSync(dir)) rmSync(join(dir, f), { force: true });
      copyFileSync(src, join(dir, basename(src)));
      return undefined;
    }
    case "expectFile": {
      if (!page.desktop) throw new Error("expectFile reads what a native save dialog wrote: it needs --exe");
      const { name, contains } = typeof arg === "string" ? { name: arg } : arg || {};
      const re = new RegExp(`^${String(name).replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");
      const dir = join(page.desktop.osDir, "saved");
      const end = Date.now() + STEP_TIMEOUT_MS;
      for (;;) {
        const hit = existsSync(dir) ? readdirSync(dir).find((f) => re.test(f)) : null;
        if (hit) {
          const body = readFileSync(join(dir, hit), "utf8");
          const missing = [].concat(contains ?? []).map(String).filter((t) => !body.includes(t));
          if (!missing.length) return undefined;
          if (Date.now() > end) throw new Error(`${hit} was saved but does not contain ${missing.map((m) => `"${m}"`).join(", ")}`);
        } else if (Date.now() > end) throw new Error(`no file named ${name} was saved${existsSync(dir) ? ` (saved: ${readdirSync(dir).join(", ") || "none"})` : " - the save dialog was never opened"}`);
        await sleep(150);
      }
    }
    case "click": {
      const { name, within } = typeof arg === "string" ? { name: arg } : arg || {};
      const t = await locate(page, "control", name, within);
      await click(page, t.x, t.y);
      return settle(page, 200);
    }
    case "fill":
      for (const [label, value] of Object.entries(arg || {})) await fill(page, label, String(value));
      return settle(page);
    case "select":
      for (const [label, value] of Object.entries(arg || {})) await selectValue(page, label, String(value));
      return settle(page);
    case "check":
    case "uncheck": {
      const want = op === "check";
      const t = await locate(page, "field", arg);
      if ((await page.eval("window.__checkApp.checkedOf()")) !== want) {
        await click(page, t.x, t.y);
        await settle(page);
        if ((await page.eval("window.__checkApp.checkedOf()")) !== want) throw new Error(`"${arg}" did not become ${want ? "checked" : "unchecked"} when clicked`);
      }
      return undefined;
    }
    case "press":
      await press(page, String(arg));
      return settle(page, 200);
    case "expectText":
      return expectText(page, arg, true);
    case "expectNoText":
      return expectText(page, arg, false);
    case "expectUrl": {
      const end = Date.now() + STEP_TIMEOUT_MS;
      for (;;) {
        const at = await page.eval("location.pathname + location.search + location.hash");
        if (at.includes(String(arg))) return undefined;
        if (Date.now() > end) throw new Error(`the address is ${at}, expected it to contain ${arg}`);
        await sleep(150);
      }
    }
    case "wait":
      return sleep(Math.min(Math.max(Number(arg) || 0, 0), 5000));
    default:
      throw new Error(`unknown step ${op}`);
  }
}

// ---------------------------------------------------------------- screens

function reportPageEvents(page, where, fail) {
  const { errors, failures, dialogs } = page.drain();
  for (const e of [...new Set(errors)].slice(0, 5)) fail("W21", where, `${e} - fix the error; a working screen logs none`);
  for (const f of [...new Set(failures)].slice(0, 5)) fail("W22", where, `${f} - every file and request the screen needs must load`);
  for (const d of [...new Set(dialogs)].slice(0, 3)) fail("W12", where, `the page opened a native ${d} - use the app's own dialog or toast`);
}

function auditText(a, where, fail, seenTitle) {
  const hits = [];
  for (const [re, what] of PLACEHOLDER_TEXT) {
    const m = re.exec(a.text);
    if (m) hits.push(`${what} ("${a.text.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20).trim()}")`);
  }
  const junk = RENDER_JUNK.exec(a.text);
  if (junk) hits.push(`"${junk[0].trim()}" printed on screen ("${a.text.slice(Math.max(0, junk.index - 30), junk.index + junk[0].length + 30).trim()}")`);
  for (const p of a.placeholders) for (const [re, what] of PLACEHOLDER_TEXT) if (re.test(p)) hits.push(`${what} in an input hint ("${p}")`);
  const sc = SCAFFOLD_TEXT.exec(a.text);
  if (sc) hits.push(`scaffold text "${sc[0]}"`);
  for (const h of hits.slice(0, 4)) fail("W23", where, `${h} - the screen shows unfinished work`);
  if (!seenTitle.done && DEFAULT_TITLE.test(String(a.title).trim())) {
    seenTitle.done = true;
    fail("W23", where, `the page title is "${a.title}" - give the app its real name in <title>`);
  }
  for (const s of a.sources) if (s && PLACEHOLDER_IMAGE_HOST.test(s)) {
    fail("W24", where, `an image comes from a placeholder service (${s.slice(0, 80)})`);
    break;
  }
  for (const b of a.broken.slice(0, 3)) fail("W24", where, `the image ${b.slice(0, 100)} did not load`);
  for (const u of a.unlabelled.slice(0, 5)) fail("W27", where, `${u} has no accessible name - give it a visible label (or aria-label for an icon button, alt for an image)`);
}

function screenState(a) {
  const heads = a.heads.join(" | ");
  if (ERROR_SCREEN.test(a.text)) return `it shows an error screen ("${(a.text.match(ERROR_SCREEN) || [""])[0]}")`;
  if (a.heads.some((h) => NOT_FOUND_TEXT.test(h)) || (a.mainLength < 200 && NOT_FOUND_TEXT.test(a.mainText))) return `it shows a not-found page (${heads || a.text.slice(0, 80)})`;
  if (a.mainLength < MIN_SCREEN_TEXT && a.media === 0) return `its main area is empty (${a.mainLength} characters of text, no images, tables or fields)`;
  return null;
}

async function checkControls(page, url, where, report, fail) {
  const list = (await page.eval("window.__checkApp.controls()")).slice(0, MAX_CONTROLS);
  const results = [];
  let fresh = true;
  for (const c of list) {
    const label = c.name ? `"${c.name}"` : `an unnamed ${c.tag}`;
    if (c.tag === "a" && (c.external || ["mailto:", "tel:", "sms:"].includes(c.scheme))) {
      const ok = ["http:", "https:", "mailto:", "tel:", "sms:"].includes(c.scheme);
      if (!ok) fail("W25", where, `the link ${label} points at ${c.href} - not a real address`);
      results.push({ name: c.name, result: ok ? "external-link" : "bad-link" });
      continue;
    }
    if (c.current) {
      results.push({ name: c.name, result: "current-page-link" });
      continue;
    }
    if (!fresh) await navigate(page, url);
    const pos = await page.eval(`window.__checkApp.locateControl(${JSON.stringify(c.key)}, ${c.n})`);
    if (pos.missing || pos.covered) {
      results.push({ name: c.name, result: pos.missing ? "gone-after-reload" : `covered by ${pos.by}` });
      fresh = true;
      continue;
    }
    const before = await page.eval("window.__checkApp.sig()");
    const counts = [page.requests, page.downloads, page.popups, page.dialogs.length, page.osCalls ? page.osCalls() : 0];
    await click(page, pos.x, pos.y);
    await settle(page, CLICK_SETTLE_MS);
    let after;
    try {
      after = await page.eval("window.__checkApp.sig()");
    } catch {
      after = { href: "(navigated)" };
    }
    const changed = Object.keys(before).filter((k) => before[k] !== after[k]);
    if (page.requests > counts[0]) changed.push(`network(${page.log.slice(-(page.requests - counts[0])).join(" ")})`);
    if (page.downloads > counts[1]) changed.push("download");
    if (page.popups > counts[2]) changed.push("new-window");
    if (page.dialogs.length > counts[3]) changed.push("dialog");
    if (page.osCalls && page.osCalls() > counts[4]) changed.push("native-call");
    fresh = changed.length === 0;
    if (!changed.length) fail("W25", where, `clicking ${label} changed nothing - no screen change, no request, no saved data. Wire it to its real job or remove it`);
    results.push({ name: c.name, result: changed.length ? changed.join(",") : "dead" });
  }
  report.controls = results;
  return list.length;
}

// ---------------------------------------------------------------- main check

export async function checkApp(opts) {
  const findings = [];
  const fail = (code, where, msg) => findings.push({ code, where, msg });
  const root = resolve(opts.root);
  const specPath = resolve(root, opts.spec);
  if (!existsSync(specPath)) return { usage: `${opts.spec} not found under ${root} - copy templates/app-spec.template.json and write the owner's app into it` };
  let spec;
  try {
    spec = JSON.parse(readFileSync(specPath, "utf8"));
  } catch (e) {
    fail("W01", "app-spec.json", `not valid JSON: ${e.message}`);
    spec = {};
  }
  const out = resolve(opts.out || join(root, ".work", "app-check"));
  let origin;
  let server = null;
  if (opts.dist) {
    const dist = resolve(root, opts.dist);
    if (!existsSync(join(dist, "index.html"))) return { usage: `${dist} has no index.html - run the production build first (npm run build)` };
    const html = readFileSync(join(dist, "index.html"), "utf8");
    if (SOURCE_ENTRY.test(html) || DEV_SERVER.test(html)) {
      fail("W29", "--dist", `${opts.dist}/index.html loads source files, not a build - run npm run build and point --dist at its output`);
    }
  } else if (opts.url) {
    let html = "";
    try {
      const res = await fetch(opts.url, { signal: AbortSignal.timeout(8000) });
      html = await res.text();
    } catch (e) {
      return { usage: `${opts.url} did not answer (${e.message}) - start the production server first` };
    }
    if (DEV_SERVER.test(html)) fail("W29", "--url", `${opts.url} is a development server (hot reload is on) - build the app and serve the production output`);
  }
  const appExe = opts.exe ? resolve(root, opts.exe) : null;
  if (appExe && (!existsSync(appExe) || statSync(appExe).isDirectory())) return { usage: `${opts.exe} not found - run npm run package and pass the app it builds (on Windows release/win-unpacked/<product name>.exe)` };
  // Android: the APK is read before anything is installed, so a broken package is reported as such
  const apk = opts.apk ? resolve(root, opts.apk) : null;
  let android = null;
  let iconCheck = null;
  let adb = null;
  let serial = null;
  if (apk) {
    const size = isFile(apk) ? statSync(apk).size : 0;
    if (!size) {
      fail("W50", "--apk", `${opts.apk} is missing or empty - build it first, then pass android/app/build/outputs/apk/debug/app-debug.apk`);
    } else if (readFileSync(apk).subarray(0, 2).toString("latin1") !== "PK") {
      fail("W50", "--apk", `${opts.apk} is not a zip container - an APK is a zip; pass the file gradle assembled`);
    } else {
      const aapt2 = findAapt2(opts);
      if (!aapt2) {
        fail("W50", "--apk", "no aapt2 in build-tools - point ANDROID_HOME at the Android SDK, or pass --aapt2 <path>");
      } else {
        const m = readManifest(aapt2, apk);
        if (!m.ok || !m.pkg) fail("W50", "--apk", `aapt2 could not read the manifest of ${opts.apk}: ${String(m.error || "no package name").slice(0, 200)}`);
        else android = m;
      }
    }
    if (android) {
      if (android.allowBackup) fail("W51", "android:allowBackup", 'the manifest leaves allowBackup on (it defaults to true), so adb backup copies the app\'s data off the phone - set android:allowBackup="false" on <application>');
      if (android.cleartext) fail("W52", "android:usesCleartextTraffic", "the manifest allows cleartext traffic - http requests and pages are readable on the network; remove usesCleartextTraffic");
      const looksDebug = /(^|[\\/])debug[\\/]/i.test(apk) || /-debug\.apk$/i.test(basename(apk));
      if (android.debuggable && !looksDebug) fail("W53", "android:debuggable", "this package is debuggable - a release APK must not be, or anyone who gets the file can attach a debugger and read the app's data");
      const wanted = android.permissions.filter((p) => DANGEROUS_PERMISSIONS.some(([n]) => n === p));
      if (wanted.length) fail("W54", "AndroidManifest permissions", `it requests ${wanted.map((p) => { const d = DANGEROUS_PERMISSIONS.find(([n]) => n === p); return `${d[1]} (${p.split(".").pop()})`; }).join(", ")} - a booking app has no use for these, and each one is a permission prompt the user has to refuse`);
    }
    iconCheck = launcherIconCheck(root, fail);
  }
  const exe = appExe || apk ? null : opts.browser || BROWSERS.find((b) => existsSync(b));
  if (!appExe && !apk && (!exe || !existsSync(exe))) return { usage: `no Chrome or Edge found${opts.browser ? ` at ${opts.browser}` : ""} - pass --browser <path>` };

  const { screens, flows } = checkSpec(spec, fail);
  const scanned = scanSource(root, spec, fail, Boolean(appExe));
  const report = { mode: apk ? "apk" : appExe ? "desktop" : "web", app: spec.app || null, data: spec.data || null, sourceFiles: scanned, screens: [], flows: [] };
  if (apk) report.apk = { path: apk, package: android ? android.pkg : null, activity: android ? android.activity : null, device: null, icon: iconCheck };

  // the device is only needed to run the app; a package that already proves a defect is reported first
  let deviceProblem = null;
  if (apk && android) {
    adb = findAdb(opts);
    if (!adb) deviceProblem = "no adb found - install platform-tools and set ANDROID_HOME, or pass --adb <path>";
    else {
      const devs = adbDevices(adb);
      if (devs.error || devs.code !== 0) deviceProblem = `adb could not list devices: ${devs.error || devs.err || `exit ${devs.code}`}`;
      else {
        const ready = devs.list.filter((d) => d.state === "device");
        if (opts.serial) {
          const one = devs.list.find((d) => d.serial === opts.serial);
          if (!one) deviceProblem = `${opts.serial} is not attached - start it, or pass another --serial`;
          else if (one.state !== "device") deviceProblem = `${one.serial} is ${one.state} - confirm the USB debugging prompt on the phone, then run again`;
          else serial = one.serial;
        } else if (ready.length > 1) {
          deviceProblem = `more than one device is attached (${ready.map((d) => d.serial).join(", ")}) - pass --serial with the one to check`;
        } else if (!ready.length) {
          const other = devs.list.map((d) => `${d.serial} is ${d.state}`).join(", ");
          deviceProblem = `${other ? `${other} - ` : "no emulator or phone attached - "}start one (emulator -avd <name>) or connect a phone with USB debugging on`;
        } else serial = ready[0].serial;
      }
    }
    if (serial) report.apk.device = serial;
    if (deviceProblem) {
      if (findings.length) return { findings, report, out };
      return { usage: deviceProblem, report };
    }
  }

  if (appExe && !checkPackage(root, appExe, fail)) return { findings, report, out };
  if (findings.some((f) => f.code === "W29" || f.code === "W50")) return { findings, report, out };

  mkdirSync(out, { recursive: true });
  if (opts.dist) {
    server = await serve(resolve(root, opts.dist));
    origin = `http://127.0.0.1:${server.address().port}`;
  } else if (opts.url) origin = new URL(opts.url).origin;
  let base = opts.dist ? origin : opts.url ? opts.url.replace(/\/+$/, "") : null;
  const small = appExe ? MIN_WINDOW : PHONE;
  let apkRuntime = null;
  const open = (v) => (apk ? openApkPage(apkRuntime, v, root) : appExe ? openAppPage(appExe, v, root) : openPage(browser, v, origin));
  let runnable = true;

  let browserProc;
  let browser;
  const seenTitle = { done: false };
  let totalControls = 0;
  try {
    if (apk) {
      const inst = adbRun(adb, serial, ["install", "-r", "-t", apk], APK_INSTALL_MS);
      if (!/Success/i.test(inst.out)) {
        // adb puts the reason on stderr; stdout only carries the progress lines
        const why = (inst.err || inst.out || `exit ${inst.code}`)
          .split(/\r?\n/)
          .filter((l) => l.trim() && !/Incremental Install|Streamed Install|Performing/i.test(l))
          .slice(-2)
          .join(" ");
        fail("W55", "--apk", `adb install failed: ${why || `adb exited ${inst.code}`}`);
        runnable = false;
      } else {
        apkRuntime = await makeApkRuntime(adb, serial, android.pkg, android.activity);
        // one cold start to read what the app is before any screen is checked
        let probe = null;
        try {
          probe = await open(PHONE);
          const href = await probe.eval("location.href");
          const u = new URL(href);
          const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
          if (href.startsWith("chrome-error:")) {
            fail("W58", "webview", `the app opened the browser error page instead of its screens (${href.slice(0, 60)}) - the packaged build did not load`);
            runnable = false;
          } else if (u.protocol === "file:") {
            fail("W59", "origin", `the WebView loads its screens from ${href.slice(0, 80)} - ship the build inside the APK (npm run mobile:sync)`);
            runnable = false;
          } else if (!local || u.port) {
            fail("W59", "origin", `the WebView loads ${u.origin} - that is a development server, not the build inside the APK (npm run mobile:sync)`);
            runnable = false;
          } else {
            base = u.origin;
            report.origin = u.origin;
          }
          const text = await probe.eval("document.body.innerText.replace(/\\s+/g, ' ').trim()");
          if (!text || text.length < MIN_SCREEN_TEXT) {
            fail("W58", "webview", `the app opened but its WebView shows ${text ? `only "${text.slice(0, 60)}"` : "nothing"} - the packaged build did not load`);
            runnable = false;
          }
          await screenshot(probe, join(out, "app-start.png"), false).catch(() => null);
          reportPageEvents(probe, "app start", fail);
        } catch (e) {
          const sock = /WebView DevTools socket/.test(e.message);
          fail(sock ? "W57" : "W56", sock ? "webview" : "activity", e.message);
          runnable = false;
        } finally {
          if (probe) await probe.close();
        }
      }
    } else if (!appExe) {
      browserProc = await launch(exe);
      browser = await connectBrowser(browserProc.port);
      await browser.send("Target.setDiscoverTargets", { discover: true });
    } else {
      // one start of the packaged app to read what it is before any screen is checked
      let probe = null;
      try {
        probe = await open(WINDOW);
        let href = await probe.eval("location.href");
        if (href.startsWith("chrome-error:")) {
          const history = await probe.send("Page.getNavigationHistory").catch(() => null);
          const tried = history && history.entries[history.currentIndex] ? history.entries[history.currentIndex].url : "";
          fail("W20", "window", `the window could not load ${tried || "its page"} and shows the browser error page instead`);
          runnable = false;
          if (/^[a-z][\w+.-]*:/i.test(tried) && !tried.startsWith("chrome-error:")) href = tried;
        }
        const proto = new URL(href).protocol;
        report.origin = probe.origin;
        if (proto === "file:") {
          fail("W46", "window", `the app loads its screens from ${href.slice(0, 80)} - serve dist/ from the app:// protocol (electron/main.mjs): routes, storage and the CSP depend on a real origin`);
          runnable = false;
        } else if (/^https?:$/.test(proto)) {
          const local = /^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(href).hostname);
          fail(local ? "W29" : "W46", "window", local ? `the packaged app shows a development server (${href}) - serve the build from the app:// protocol` : `the app window shows a web site (${href}) - a desktop app ships its screens inside the package`);
          runnable = false;
        }
        if (!/^[a-z][\w+.-]*:\/\/[^/]+$/i.test(String(probe.origin))) runnable = false;
        else base = probe.origin;
        const reach = Object.entries(await probe.eval("({ require: typeof require, process: typeof process, module: typeof module, Buffer: typeof Buffer })")).filter(([, t]) => t !== "undefined").map(([k]) => k);
        if (reach.length) fail("W43", "renderer", `the page can reach Node (${reach.join(", ")} defined) - turn nodeIntegration off and contextIsolation and sandbox on`);
        const csp = await probe.eval('new Promise((ok) => { const s = document.createElement("script"); s.textContent = "window.__cspProbe = 1"; document.head.append(s); s.remove(); setTimeout(() => ok(window.__cspProbe === 1 ? "ran" : "blocked"), 50); })');
        if (csp === "ran") fail("W44", "renderer", "an injected inline script ran: the app sends no Content-Security-Policy - send one with every response from the app:// handler, as electron/main.mjs does");
        probe.drain(); // the blocked probe logs a CSP error of the gate's own making
        const targets = await (await fetch(`http://127.0.0.1:${probe.app.port}/json/list`)).json().catch(() => []);
        if (probe.devtoolsOpen || targets.some((t) => String(t.url).startsWith("devtools://"))) fail("W45", "window", "the packaged app opens DevTools - open them only when !app.isPackaged");
        const menuFile = join(probe.desktop.osDir, "menu.json");
        if (!existsSync(menuFile)) fail("W45", "menu", "the app set no menu through electron/os.mjs setMenu, so Electron's default menu (Reload, Toggle Developer Tools) is what the user sees");
        else {
          const items = [];
          const flat = (list) => {
            for (const i of list) {
              items.push(i);
              if (i.submenu) flat(i.submenu);
            }
          };
          flat(JSON.parse(readFileSync(menuFile, "utf8")));
          const dev = items.filter((i) => ["toggledevtools", "reload", "forcereload"].includes(String(i.role).toLowerCase()));
          if (dev.length) fail("W45", "menu", `the packaged app's menu has ${dev.map((i) => i.role).join(", ")} - developer items belong in development builds only`);
          const screensText = rendererText(root);
          for (const i of items.filter((x) => x.command)) {
            if (!screensText.includes(`"${i.command}"`) && !screensText.includes(`'${i.command}'`)) fail("W45", `menu "${String(i.label).replace(/&/g, "")}"`, `sends "${i.command}" but no screen handles it - handle it with useMenuCommands, or remove the item`);
          }
          report.menu = items.filter((i) => i.command || i.accelerator).map((i) => ({ label: String(i.label).replace(/&/g, ""), command: i.command, accelerator: i.accelerator }));
        }
        await screenshot(probe, join(out, "app-start.png"), false).catch(() => null);
        reportPageEvents(probe, "app start", fail);
      } catch (e) {
        fail("W20", "--exe", `${e.message} - the packaged app must start and open its window`);
        runnable = false;
      } finally {
        if (probe) await probe.close();
      }
    }
    const before = Array.isArray(spec.before) ? spec.before : [];
    const runBefore = async (page, where) => {
      for (const [i, step] of before.entries()) {
        try {
          await runStep(page, base, step);
        } catch (e) {
          fail("W30", `${where} before step ${i + 1}`, e.message);
          return false;
        }
      }
      return true;
    };

    for (const screen of (runnable ? screens : []).filter((s) => s && typeof s.path === "string" && s.path.startsWith("/"))) {
      if (screen.path.includes(":")) continue; // a screen with a parameter is reached by a flow
      const where = `screens[${screen.path}]`;
      const url = new URL(screen.path, `${base}/`).href;
      const entry = { path: screen.path, name: screen.name, desktop: null, phone: null, controls: [], shots: [] };
      report.screens.push(entry);
      let page;
      try {
        page = await open(apk ? PHONE : appExe ? WINDOW : DESKTOP);
      } catch (e) {
        fail("W20", where, e.message);
        continue;
      }
      try {
        if (!(await runBefore(page, where))) continue;
        try {
          await navigate(page, url);
        } catch (e) {
          fail("W20", where, e.message);
          continue;
        }
        const a = await page.eval("window.__checkApp.audit()");
        entry.desktop = { textLength: a.textLength, media: a.media, images: a.images, controls: a.controls, headings: a.heads };
        const slug = screen.path.replace(/[^\w]+/g, "_") || "root";
        const shot = join(out, `screen-${slug}-${apk ? "phone" : "desktop"}.png`);
        entry.shots.push(await screenshot(page, shot, true));
        const state = screenState(a);
        if (state) fail("W20", where, `${state} - the screen the spec lists must show its real content`);
        auditText(a, where, fail, seenTitle);
        reportPageEvents(page, where, fail);
        if (!state) {
          if (a.controls === 0) fail("W26", where, "no button or link on this screen - the user cannot go anywhere from here");
          totalControls += await checkControls(page, url, where, entry, fail);
          reportPageEvents(page, `${where} clicks`, fail);
        }
        if (apk) {
          // the app is already at phone width on the device: check the same page for sideways scroll
          const ov = await page.eval(`window.__checkApp.overflow(${PHONE.width})`);
          entry.phone = { overflow: ov };
          if (ov) fail("W28", where, `on a ${PHONE.width} px phone the page is ${ov.scrollWidth} px wide and scrolls sideways (${ov.offenders.join("; ")}) - make it fit the width`);
        } else {
          await setViewport(page, small);
          await navigate(page, url);
          const ov = await page.eval(`window.__checkApp.overflow(${small.width})`);
          entry.phone = { overflow: ov };
          entry.shots.push(await screenshot(page, join(out, `screen-${slug}-${appExe ? "small" : "phone"}.png`), true));
          if (ov) fail("W28", where, appExe ? `at the 800x600 smallest window the page is ${ov.scrollWidth} px wide and scrolls sideways (${ov.offenders.join("; ")}) - make it fit` : `on a 390 px phone the page is ${ov.scrollWidth} px wide and scrolls sideways (${ov.offenders.join("; ")}) - make it fit the width`);
          reportPageEvents(page, `${where} phone`, fail);
        }
      } catch (e) {
        fail("W20", where, `the check could not finish this screen: ${e.message}`);
      } finally {
        await page.close();
      }
    }

    const visited = new Set();
    for (const flow of (runnable ? flows : []).filter((f) => f && Array.isArray(f.steps) && f.steps.length)) {
      const where = `flows[${flow.id}]`;
      const entry = { id: flow.id, steps: flow.steps.length, done: 0, ok: false, shot: null };
      report.flows.push(entry);
      let page;
      try {
        page = await open(apk ? PHONE : appExe ? WINDOW : DESKTOP);
      } catch (e) {
        fail("W30", where, e.message);
        continue;
      }
      try {
        if (!(await runBefore(page, where))) continue;
        let reloaded = false;
        let broke = false;
        for (const [i, step] of flow.steps.entries()) {
          const op = step && Object.keys(step)[0];
          if (!STEP_OPS.includes(op)) {
            broke = true;
            break;
          }
          try {
            await runStep(page, base, step);
          } catch (e) {
            const code = reloaded && op !== "goto" ? "W31" : "W30";
            const hint = code !== "W31" ? "" : appExe ? " - after the app restarted the data is gone: it lived in memory. Save it in the store (IndexedDB), which keeps it in the app's userData folder" : " - after a reload the data is gone: it lived in memory. Save it in the store (IndexedDB) or on the server";
            fail(code, `${where} step ${i + 1} ${op}`, `${e.message}${hint}`);
            entry.shot = await screenshot(page, join(out, `flow-${String(flow.id).replace(/[^\w-]+/g, "_")}-failed.png`), false).catch(() => null);
            broke = true;
            break;
          }
          if (op === "reload") reloaded = true;
          entry.done = i + 1;
          visited.add(await page.eval("location.pathname").catch(() => ""));
        }
        entry.ok = !broke;
        if (!broke) entry.shot = await screenshot(page, join(out, `flow-${String(flow.id).replace(/[^\w-]+/g, "_")}-end.png`), false);
        reportPageEvents(page, where, fail);
      } catch (e) {
        fail("W30", where, `the check could not finish this flow: ${e.message}`);
      } finally {
        await page.close();
      }
    }
    for (const s of (runnable ? screens : []).filter((x) => x && typeof x.path === "string" && x.path.includes(":"))) {
      const re = new RegExp(`^${s.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:\w+/g, "[^/]+")}/?$`);
      if (![...visited].some((v) => re.test(v))) fail("W02", `screens[${s.path}]`, "no flow reaches this screen - add a flow that opens it the way a user would");
    }
  } finally {
    if (browser) browser.close();
    if (browserProc) await browserProc.close();
    if (server) server.close();
    if (apkRuntime) await apkRuntime.detach().catch(() => {});
  }
  report.controlsClicked = totalControls;
  writeFileSync(join(out, "app-report.json"), JSON.stringify({ findings, report }, null, 2));
  return { findings, report, out };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`usage error: ${args.error}`);
    process.exit(2);
  }
  const res = await checkApp(args);
  if (res.usage) {
    // the static checks ran before the device was needed, so what they found is said even when blocked
    if (!args.json && res.report && res.report.apk && res.report.apk.icon) console.log(iconLine(res.report.apk.icon));
    console.error(`usage error: ${res.usage}`);
    process.exit(2);
  }
  if (args.json) console.log(JSON.stringify({ findings: res.findings, report: res.report }, null, 2));
  else {
    for (const s of res.report.screens) {
      const d = s.desktop;
      const dead = (s.controls || []).filter((c) => c.result === "dead").length;
      console.log(`SCREEN ${s.path}: ${d ? `text=${d.textLength} images=${d.images} controls=${d.controls} clicked=${(s.controls || []).length} dead=${dead}` : "not loaded"}${s.phone ? ` ${res.report.mode === "desktop" ? "small-window" : "phone"}-overflow=${s.phone.overflow ? "yes" : "no"}` : ""}`);
    }
    for (const f of res.report.flows) console.log(`FLOW ${f.id}: steps=${f.done}/${f.steps} -> ${f.ok ? "ok" : "broken"}`);
    if (res.report.apk && res.report.apk.icon) console.log(iconLine(res.report.apk.icon));
    for (const f of res.findings) console.log(`FAIL ${f.code} ${f.where}: ${f.msg}`);
    console.log(`CHECK-APP${res.report.mode && res.report.mode !== "web" ? ` mode=${res.report.mode}` : ""} screens=${res.report.screens.length} flows=${res.report.flows.length} controls=${res.report.controlsClicked || 0} findings=${res.findings.length} shots=${res.out} -> ${res.findings.length ? "FAIL" : "PASS"}`);
  }
  process.exit(res.findings.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
