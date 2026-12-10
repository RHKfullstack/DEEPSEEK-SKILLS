#!/usr/bin/env node
// Renders an SVG to a square PNG with headless Chrome or Edge, for app and installer icons.
//
//   node <base>/scripts/render-icon.mjs build/icon.svg build/icon.png [--size 1024] [--browser <exe>]
//
// The background stays transparent. Exit 0 = written and checked, 1 = the PNG is wrong, 2 = usage or no browser.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

const args = process.argv.slice(2);
const opt = (flag, fallback) => {
  const i = args.indexOf(flag);
  if (i < 0) return fallback;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const size = Number(opt("--size", "1024"));
const browser = opt("--browser", BROWSERS.find((b) => existsSync(b)));
const [svg, png] = args;
if (!svg || !png || !Number.isInteger(size) || size < 16) {
  console.error("usage: render-icon.mjs <icon.svg> <icon.png> [--size 1024] [--browser <exe>]");
  process.exit(2);
}
if (!existsSync(svg)) {
  console.error(`render-icon: ${svg} not found`);
  process.exit(2);
}
if (!browser || !existsSync(browser)) {
  console.error("render-icon: no Chrome or Edge found - pass --browser <path>");
  process.exit(2);
}
const svgText = readFileSync(svg, "utf8");
if (!/<svg[\s>]/i.test(svgText) || !/viewBox\s*=/.test(svgText)) {
  console.error(`render-icon: ${svg} is not an SVG with a viewBox - give the <svg> a viewBox so it scales`);
  process.exit(2);
}

const work = mkdtempSync(join(tmpdir(), "render-icon-"));
let exitCode = 2;
try {
  const page = join(work, "icon.html");
  writeFileSync(page, `<!doctype html><html><head><style>html,body{margin:0;background:transparent;overflow:hidden}img{display:block;width:${size}px;height:${size}px}</style></head><body><img src="${pathToFileURL(resolve(svg)).href}"></body></html>`);
  const shot = join(work, "icon.png");
  const run = spawnSync(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000", `--window-size=${size},${size}`, `--user-data-dir=${join(work, "profile")}`, `--screenshot=${shot}`, pathToFileURL(page).href], { timeout: 60000 });
  if (!existsSync(shot)) throw new Error(`the browser wrote no screenshot (${String(run.stderr || "").split("\n").slice(-3).join(" ").trim()})`);
  const buf = readFileSync(shot);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  const colourType = buf[25];
  mkdirSync(dirname(resolve(png)), { recursive: true });
  writeFileSync(png, buf);
  const ok = w === size && h === size && colourType === 6;
  console.log(`ICON ${png} ${w}x${h} ${colourType === 6 ? "rgba" : `colour-type-${colourType}`} -> ${ok ? "ok" : "WRONG"}`);
  exitCode = ok ? 0 : 1;
} catch (e) {
  console.error(`render-icon: ${e.message}`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(exitCode);
