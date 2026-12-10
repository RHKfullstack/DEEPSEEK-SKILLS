// The main process: one window, the built screens served from app://local/, one menu, and a few named
// IPC jobs. Every native dialog and outside link goes through os.mjs.
import { app, BrowserWindow, ipcMain, protocol, session } from "electron";
import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, isAbsolute, join, normalize, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { menuTemplate } from "./menu.mjs";
import { openDialog, openExternal, saveDialog, setMenu } from "./os.mjs";
import { loadWindowState, trackWindowState } from "./window-state.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIST = join(HERE, "..", "dist");
const SCHEME = "app";
const ORIGIN = `${SCHEME}://local`;
const MAX_OPEN_BYTES = 10 * 1024 * 1024;
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".map": "application/json",
};

// app:// behaves like a secure web origin: routes, IndexedDB, fetch and the CSP all work as on the web,
// which file:// does not give.
protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

async function serveApp(request) {
  const url = new URL(request.url);
  if (url.host !== "local") return new Response("not found", { status: 404 });
  const path = decodeURIComponent(url.pathname);
  const file = extname(path) ? normalize(join(DIST, path)) : join(DIST, "index.html"); // a route, not a file: the app shell answers
  const rel = relative(DIST, file);
  if (rel.startsWith("..") || isAbsolute(rel)) return new Response("forbidden", { status: 403 });
  try {
    const body = await readFile(file);
    return new Response(body, { headers: { "content-type": MIME[extname(file).toLowerCase()] ?? "application/octet-stream", "content-security-policy": CSP } });
  } catch {
    return new Response("not found", { status: 404 });
  }
}

const fromApp = (event) => (event.senderFrame?.url ?? "").startsWith(`${ORIGIN}/`);

function handle(channel, job) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromApp(event)) throw new Error(`${channel} refused: the call did not come from the app's own page`);
    return job(BrowserWindow.fromWebContents(event.sender), ...args);
  });
}

const cleanFilters = (filters) =>
  Array.isArray(filters)
    ? filters
        .filter((f) => f && typeof f.name === "string" && Array.isArray(f.extensions))
        .map((f) => ({ name: f.name, extensions: f.extensions.map((e) => String(e).replace(/[^\w]/g, "")).filter(Boolean) }))
    : [];

handle("file:save", async (win, { suggestedName, text, filters } = {}) => {
  if (typeof suggestedName !== "string" || typeof text !== "string") throw new TypeError("file:save needs a file name and the text to write");
  const choice = await saveDialog(win, { defaultPath: join(app.getPath("documents"), basename(suggestedName)), filters: cleanFilters(filters) });
  if (choice.canceled || !choice.filePath) return null;
  await writeFile(choice.filePath, text, "utf8");
  return choice.filePath;
});

handle("file:open", async (win, { filters } = {}) => {
  const choice = await openDialog(win, { properties: ["openFile"], filters: cleanFilters(filters) });
  const file = choice.filePaths?.[0];
  if (choice.canceled || !file) return null;
  if ((await stat(file)).size > MAX_OPEN_BYTES) throw new Error(`${basename(file)} is larger than 10 MB`);
  return { name: basename(file), text: await readFile(file, "utf8") };
});

handle("external:open", (_win, url) => openExternal(String(url)));
handle("app:info", () => ({ name: app.getName(), version: app.getVersion() }));

function createWindow() {
  const state = loadWindowState();
  const win = new BrowserWindow({
    ...state.bounds,
    minWidth: 800,
    minHeight: 600,
    show: false,
    title: app.getName(),
    webPreferences: {
      preload: join(HERE, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: true,
    },
  });
  if (state.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());
  // new windows and outside addresses open in the user's browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url).catch((e) => console.error(e.message));
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(`${ORIGIN}/`)) return;
    event.preventDefault();
    openExternal(url).catch((e) => console.error(e.message));
  });
  trackWindowState(win);
  win.loadURL(`${ORIGIN}/`);
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  app.whenReady().then(() => {
    protocol.handle(SCHEME, serveApp);
    // no camera, microphone, location or notifications unless a feature needs one: add it here by name
    const allowed = new Set(["clipboard-sanitized-write"]);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
    setMenu(
      menuTemplate({
        appName: app.getName(),
        isMac: process.platform === "darwin",
        isPackaged: app.isPackaged,
        send: (command) => (BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0])?.webContents.send("menu", command),
        about: () => app.showAboutPanel(),
      }),
    );
    createWindow();
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
