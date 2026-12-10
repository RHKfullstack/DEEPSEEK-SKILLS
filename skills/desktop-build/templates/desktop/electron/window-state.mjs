// Reopen the window where the user left it: size, position and maximized state, kept in userData.
import { app, screen } from "electron";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const DEFAULT = { width: 1280, height: 800 };
const file = () => join(app.getPath("userData"), "window-state.json");

export function loadWindowState() {
  let saved;
  try {
    saved = JSON.parse(readFileSync(file(), "utf8"));
  } catch {
    return { bounds: DEFAULT, maximized: false }; // first run: no file yet
  }
  const b = saved?.bounds;
  if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) return { bounds: DEFAULT, maximized: false };
  const area = screen.getDisplayMatching(b).workArea;
  const width = Math.min(Math.max(b.width, 800), area.width);
  const height = Math.min(Math.max(b.height, 600), area.height);
  // a monitor that was unplugged since last time would leave the window off screen
  const onScreen = b.x + 80 > area.x && b.y + 40 > area.y && b.x < area.x + area.width - 80 && b.y < area.y + area.height - 40;
  return { bounds: onScreen ? { x: b.x, y: b.y, width, height } : { width, height }, maximized: saved.maximized === true };
}

export function trackWindowState(win) {
  win.on("close", () => {
    try {
      writeFileSync(file(), JSON.stringify({ bounds: win.getNormalBounds(), maximized: win.isMaximized() }));
    } catch (e) {
      console.error(`could not save the window position: ${e.message}`);
    }
  });
}
