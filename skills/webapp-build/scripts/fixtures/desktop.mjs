// Builds the desktop fixtures for check-app.mjs --exe: the Errands app packaged the way electron-builder
// packages it (an Electron runtime renamed to Errands.exe, fuses set, the app in resources/app.asar) with
// the starter's own electron/ files, and copies of it with exactly one desktop defect each.
// The runtime is hard-linked from an Electron dist folder, so each case costs almost no disk.
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP, ICON, INDEX, STYLE, finish, passSpec, swap, write } from "./build.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const STARTER = join(HERE, "..", "..", "templates", "desktop");
const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX";
// fuse order: RunAsNode, CookieEncryption, NodeOptions, NodeCliInspect, AsarIntegrity, OnlyLoadAppFromAsar, V8Snapshot, FileProtocolPrivileges
const GOOD_FUSES = { 0: "0", 1: "1", 2: "0", 3: "0", 5: "1", 7: "0" };
// a 1x1 transparent PNG: the gate only asks that an icon file exists
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");

const DESKTOP_JS = `// Desktop-only actions: export through the save dialog, and the File menu's command.
document.addEventListener("click", async (ev) => {
  if (ev.target.id !== "export") return;
  const list = JSON.parse(localStorage.getItem("errands.v1") || "[]");
  const saved = await window.desktop.saveTextFile("errands.txt", list.map((e) => e.title).join("\\n") + "\\n", [{ name: "Text", extensions: ["txt"] }]);
  if (!saved) return;
  const note = document.createElement("p");
  note.setAttribute("role", "status");
  note.textContent = "Saved " + list.length + (list.length === 1 ? " errand" : " errands");
  document.querySelector("main").append(note);
});
window.desktop.onMenu((command) => {
  if (command !== "new-errand") return;
  history.pushState(null, "", "/errands");
  dispatchEvent(new PopStateEvent("popstate"));
});
`;

export function desktopSpec() {
  const s = passSpec();
  return {
    ...s,
    features: [...s.features, { id: "export-list", name: "Export the list to a text file" }],
    flows: [
      ...s.flows,
      {
        id: "export-list",
        covers: ["feature:export-list"],
        steps: [{ goto: "/errands" }, { click: "New errand" }, { fill: { Title: "Buy stamps" } }, { click: "Save" }, { click: "Export list" }, { expectText: "Saved 1 errand" }, { expectFile: { name: "errands.txt", contains: "Buy stamps" } }],
      },
    ],
  };
}

/** Writes an asar archive: a size pickle, a header pickle holding the JSON file tree, then the files. */
export function writeAsar(file, entries) {
  const tree = { files: {} };
  const chunks = [];
  let offset = 0;
  for (const [path, body] of entries) {
    const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
    const parts = path.split("/");
    let node = tree;
    for (const dir of parts.slice(0, -1)) node = node.files[dir] ??= { files: {} };
    node.files[parts.at(-1)] = { size: buf.length, offset: String(offset) };
    offset += buf.length;
    chunks.push(buf);
  }
  const json = Buffer.from(JSON.stringify(tree), "utf8");
  const pad = (4 - (json.length % 4)) % 4;
  const header = Buffer.alloc(8 + json.length + pad);
  header.writeUInt32LE(4 + json.length + pad, 0);
  header.writeUInt32LE(json.length, 4);
  json.copy(header, 8);
  const size = Buffer.alloc(8);
  size.writeUInt32LE(4, 0);
  size.writeUInt32LE(header.length, 4);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.concat([size, header, ...chunks]));
}

function setFuses(exe, wanted) {
  const buf = readFileSync(exe);
  const at = buf.indexOf(SENTINEL);
  if (at < 0) throw new Error(`${exe} has no fuse wire`);
  const pos = at + SENTINEL.length + 2;
  for (const [i, v] of Object.entries(wanted)) buf[pos + Number(i)] = v.charCodeAt(0);
  writeFileSync(exe, buf);
}

function linkTree(from, to, skip) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(from)) {
    if (skip.has(name)) continue;
    const src = join(from, name);
    const dst = join(to, name);
    if (statSync(src).isDirectory()) linkTree(src, dst, new Set());
    else {
      try {
        linkSync(src, dst);
      } catch {
        copyFileSync(src, dst); // another volume: a copy works too
      }
    }
  }
}

/** One fused runtime per fuse setting, shared by every case through hard links. */
export function prepareRuntime(electronDist, work) {
  const exeName = existsSync(join(electronDist, "electron.exe")) ? "electron.exe" : "electron";
  const make = (name, fuses) => {
    const exe = join(work, `${name}${exeName.endsWith(".exe") ? ".exe" : ""}`);
    copyFileSync(join(electronDist, exeName), exe);
    if (fuses) setFuses(exe, fuses);
    return exe;
  };
  return { dist: electronDist, exeName, good: make("runtime-good", GOOD_FUSES), stock: make("runtime-stock", null) };
}

const PASS_ELECTRON = () => {
  const files = {};
  for (const name of readdirSync(join(STARTER, "electron"))) files[`electron/${name}`] = readFileSync(join(STARTER, "electron", name), "utf8");
  files["electron/menu.mjs"] = swap(files["electron/menu.mjs"], [["export const COMMANDS = [];", 'export const COMMANDS = [{ menu: "File", label: "New errand", accelerator: "CmdOrCtrl+N", command: "new-errand" }];']]);
  return files;
};

/** Each case: one desktop defect, the exit code the gate must give, and codes it must raise. */
export const DESKTOP_CASES = [
  { name: "desktop-pass", exit: 0, codes: [] },
  {
    name: "desktop-fail-node-integration", exit: 1, include: ["W43"],
    main: [["      contextIsolation: true,\n      sandbox: true,\n      nodeIntegration: false,", "      contextIsolation: false,\n      sandbox: false,\n      nodeIntegration: true,"]],
  },
  { name: "desktop-fail-fuses", exit: 1, include: ["W42"], runtime: "stock" },
  { name: "desktop-fail-loose-files", exit: 1, include: ["W40"], loose: true },
  { name: "desktop-fail-bare-runtime", exit: 1, include: ["W40"], bare: true },
  {
    name: "desktop-fail-not-persisted", exit: 1, include: ["W31"],
    app: [
      ["const save = (list) => localStorage.setItem(KEY, JSON.stringify(list));", "let memory = [];\nconst save = (list) => {\n  memory = list;\n};"],
      ["return JSON.parse(localStorage.getItem(KEY)) || [];", "return memory.map((e) => ({ ...e }));"],
    ],
  },
  { name: "desktop-fail-no-csp", exit: 1, include: ["W44"], main: [[', "content-security-policy": CSP', ""]] },
  { name: "desktop-fail-dev-server", exit: 1, include: ["W29"], main: [["  win.loadURL(`${ORIGIN}/`);", '  win.loadURL("http://localhost:5173/");']] },
  { name: "desktop-fail-file-protocol", exit: 1, include: ["W46"], main: [["  win.loadURL(`${ORIGIN}/`);", '  win.loadFile(join(DIST, "index.html"));']] },
  { name: "desktop-fail-default-menu", exit: 1, include: ["W45"], main: [["    setMenu(\n      menuTemplate({", "    String(\n      menuTemplate({"]] },
  { name: "desktop-fail-menu-unhandled", exit: 1, include: ["W45"], menu: [["command: \"new-errand\" }];", 'command: "new-errand" }, { menu: "File", label: "Print list", accelerator: "CmdOrCtrl+P", command: "print-list" }];']] },
  { name: "desktop-fail-devtools", exit: 1, include: ["W45"], main: [["  trackWindowState(win);", '  trackWindowState(win);\n  win.webContents.openDevTools({ mode: "detach" });']] },
  {
    name: "desktop-fail-raw-shell", exit: 1, include: ["W47"],
    main: [
      ['import { app, BrowserWindow, ipcMain, protocol, session } from "electron";', 'import { app, BrowserWindow, ipcMain, protocol, session, shell } from "electron";'],
      ['handle("app:info",', 'handle("help:open", () => shell.openExternal("https://errands.example/help"));\nhandle("app:info",'],
    ],
  },
  {
    name: "desktop-fail-no-window-guard", exit: 1, include: ["W48"],
    main: [
      ["  win.webContents.setWindowOpenHandler(({ url }) => {\n    openExternal(url).catch((e) => console.error(e.message));\n    return { action: \"deny\" };\n  });\n", ""],
      ["  win.webContents.on(\"will-navigate\", (event, url) => {\n    if (url.startsWith(`${ORIGIN}/`)) return;\n    event.preventDefault();\n    openExternal(url).catch((e) => console.error(e.message));\n  });\n", ""],
    ],
  },
  { name: "desktop-fail-secrets", exit: 1, include: ["W41"], extraAsar: { ".env": "API_KEY=sk_live_example\n", "node_modules/vite/package.json": '{"name":"vite","version":"8.4.2"}' } },
  { name: "desktop-fail-no-icon", exit: 1, include: ["W49"], noIcon: true },
  { name: "desktop-fail-export-dead", exit: 1, include: ["W30"], main: [['handle("file:save",', 'handle("file:save-unused",']] },
  { name: "desktop-usage-no-exe", exit: 2, args: ["--exe", "release/win-unpacked/Nothing.exe"] },
];

/** Writes the project and its packaged app; returns the path to pass as --exe. */
export function buildDesktopCase(dir, kase, runtime) {
  const app = finish(swap(swap(APP, [["/*TOOLBAR*/", '<button type="button" id="export">Export list</button>']]), kase.app || []));
  const electron = PASS_ELECTRON();
  electron["electron/main.mjs"] = swap(electron["electron/main.mjs"], kase.main || []);
  electron["electron/menu.mjs"] = swap(electron["electron/menu.mjs"], kase.menu || []);
  const index = INDEX("Errands").replace('<script src="/app.js"></script>', '<script src="/app.js"></script>\n<script src="/desktop.js"></script>');
  const dist = { "index.html": index, "app.js": app, "desktop.js": DESKTOP_JS, "style.css": STYLE, "icon.svg": ICON };
  const builder = JSON.parse(readFileSync(join(STARTER, "electron-builder.json"), "utf8"));
  builder.appId = "local.errands";
  builder.productName = "Errands";
  write(dir, { "app-spec.json": desktopSpec(), "src/app.js": app, "src/desktop.js": DESKTOP_JS, "electron-builder.json": builder, ...electron });
  if (!kase.noIcon) write(dir, { "build/icon.png": PNG });

  const out = join(dir, "release", "win-unpacked");
  linkTree(runtime.dist, out, new Set([runtime.exeName, "resources"]));
  mkdirSync(join(out, "resources"), { recursive: true });
  const exe = join(out, runtime.exeName.endsWith(".exe") ? "Errands.exe" : "errands");
  linkSync(kase.bare ? runtime.stock : kase.runtime === "stock" ? runtime.stock : runtime.good, exe);
  if (kase.bare) {
    linkSync(join(runtime.dist, "resources", "default_app.asar"), join(out, "resources", "default_app.asar"));
    return exe;
  }
  const pkg = JSON.stringify({ name: "errands", productName: "Errands", version: "1.0.0", main: "electron/main.mjs" }, null, 2);
  const entries = new Map([["package.json", pkg], ...Object.entries(dist).map(([k, v]) => [`dist/${k}`, v]), ...Object.entries(electron), ...Object.entries(kase.extraAsar || {})]);
  if (kase.loose) write(join(out, "resources", "app"), Object.fromEntries(entries));
  else writeAsar(join(out, "resources", "app.asar"), entries);
  return exe;
}
