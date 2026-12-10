// Everything that leaves the window goes through this file: file dialogs, message boxes, links that open
// in the browser, and the application menu. Keep every `dialog.*` and `shell.*` call here.
//
// When webapp-build's gate (check-app.mjs --exe) runs the packaged app, it sets APP_CHECK_DIR to an empty
// folder it owns and marks it with a `check-dir` file. Then nothing native opens:
//   - a save dialog answers <dir>/saved/<suggested name>
//   - an open dialog answers the newest file in <dir>/open
//   - a message box answers its default button
//   - a link is recorded instead of opened
//   - the menu is written to <dir>/menu.json
// Every call is appended to <dir>/os-calls.jsonl. That is how the gate drives an export button, reads the
// file it wrote, and tells a working button from a dead one. Without the marker file nothing changes.
import { dialog, Menu, shell } from "electron";
import { appendFileSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";

const CHECK_DIR = (() => {
  const dir = process.env.APP_CHECK_DIR;
  return dir && isAbsolute(dir) && existsSync(join(dir, "check-dir")) ? dir : null;
})();

function record(op, detail) {
  if (CHECK_DIR) appendFileSync(join(CHECK_DIR, "os-calls.jsonl"), `${JSON.stringify({ op, ...detail, at: Date.now() })}\n`);
}

/** Ask where to save. Resolves `{ canceled, filePath }` like dialog.showSaveDialog. */
export async function saveDialog(win, options) {
  if (CHECK_DIR) {
    const dir = join(CHECK_DIR, "saved");
    mkdirSync(dir, { recursive: true });
    const filePath = join(dir, basename(options.defaultPath || "untitled"));
    record("save-dialog", { filePath });
    return { canceled: false, filePath };
  }
  return win ? dialog.showSaveDialog(win, options) : dialog.showSaveDialog(options);
}

/** Ask for a file to open. Resolves `{ canceled, filePaths }` like dialog.showOpenDialog. */
export async function openDialog(win, options) {
  if (CHECK_DIR) {
    const dir = join(CHECK_DIR, "open");
    const files = existsSync(dir)
      ? readdirSync(dir)
          .map((name) => join(dir, name))
          .filter((file) => statSync(file).isFile())
          .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
          .slice(0, 1)
      : [];
    record("open-dialog", { filePaths: files });
    return { canceled: files.length === 0, filePaths: files };
  }
  return win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options);
}

/** A native message box. Resolves `{ response, checkboxChecked }` like dialog.showMessageBox. */
export async function messageBox(win, options) {
  if (CHECK_DIR) {
    record("message-box", { message: String(options.message ?? "") });
    return { response: options.defaultId ?? 0, checkboxChecked: false };
  }
  return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
}

/** Open an https or mailto link in the user's browser or mail app. Anything else is refused. */
export async function openExternal(url) {
  let protocol;
  try {
    protocol = new URL(url).protocol;
  } catch {
    throw new Error(`refused to open "${String(url).slice(0, 60)}": not an address`);
  }
  if (protocol !== "https:" && protocol !== "mailto:") throw new Error(`refused to open ${protocol} links: only https and mailto leave the app`);
  if (CHECK_DIR) {
    record("open-external", { url });
    return;
  }
  await shell.openExternal(url);
}

const describe = (items) =>
  items
    .filter((item) => item.type !== "separator" && item.visible !== false)
    .map((item) => ({
      label: item.label,
      role: item.role ?? null,
      accelerator: item.accelerator ?? null,
      command: item.id || null,
      ...(item.submenu ? { submenu: describe(item.submenu.items) } : {}),
    }));

/** Build and set the application menu. */
export function setMenu(template) {
  const menu = Menu.buildFromTemplate(template);
  Menu.setApplicationMenu(menu);
  if (CHECK_DIR) writeFileSync(join(CHECK_DIR, "menu.json"), JSON.stringify(describe(menu.items), null, 2));
}
