#!/usr/bin/env node
// Turns a web app made from templates/starter into a Capacitor Android app, in place.
//
//   node <base>/scripts/add-mobile.mjs            (run in the project folder)
//
// It needs app-spec.json with a real "app" name and "purpose": the name becomes the Android label and
// the appId is derived from it, so it is never invented here. It copies capacitor.config.ts, adds the
// pinned Capacitor packages and the mobile scripts to package.json, runs `npx cap add android` when
// android/ is absent, writes android/local.properties, sets android:allowBackup="false", ignores the
// Android build output, and writes the app's own launcher icon over Capacitor's default blue one.
// The icon comes from build/icon.png, else public/icon.svg, else public/icon.png; with no artwork at
// all this stops, because an Android app without its own icon ships Capacitor's icon on the phone.
// Exit 0 = done, 2 = the project is not ready (the message says why).
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateSync, inflateSync } from "node:zlib";

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "templates", "mobile");
const CAPACITOR_VERSION = "9.1.1";
const SDK_VARIABLES = ["ANDROID_HOME", "ANDROID_SDK_ROOT"];
const ANDROID_IGNORE_ENTRIES = ["android/app/build/", "android/.gradle/", "android/local.properties"];
const ICON_SOURCES = ["build/icon.png", "public/icon.svg", "public/icon.png"];
const ICON_BROWSERS = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];
// An SVG has no pixels of its own: it is rasterised once at this size, then scaled to each density.
const SVG_RENDER_PX = 1024;
// Launcher icon sizes per density: 48dp legacy, 108dp adaptive layer (see Android icon design).
const ICON_DENSITIES = [
  { name: "mdpi", launcherPx: 48, foregroundPx: 108 },
  { name: "hdpi", launcherPx: 72, foregroundPx: 162 },
  { name: "xhdpi", launcherPx: 96, foregroundPx: 216 },
  { name: "xxhdpi", launcherPx: 144, foregroundPx: 324 },
  { name: "xxxhdpi", launcherPx: 192, foregroundPx: 432 },
];
// An adaptive icon layer is 108dp and only the middle 66dp is guaranteed to survive every mask.
const ADAPTIVE_CANVAS_DP = 108;
const ADAPTIVE_SAFE_ZONE_DP = 66;
const TOKEN_COLOUR_FILES = [join("src", "styles", "tokens.css"), join("src", "tokens.css")];
const TOKEN_COLOUR = /--(?:accent|brand|primary)\s*:\s*(#[0-9a-fA-F]{3,8})\b/;
const BACKGROUND_FALLBACK = "#ffffff";
const PNG_CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const root = process.cwd();
const copied = [];
const kept = [];
const notes = [];
const stop = (msg) => {
  console.error(`add-mobile: ${msg}`);
  process.exit(2);
};

function copyTree(from, to) {
  for (const entry of readdirSync(from)) {
    const src = join(from, entry);
    const dst = join(to, entry);
    if (statSync(src).isDirectory()) {
      mkdirSync(dst, { recursive: true });
      copyTree(src, dst);
    } else if (existsSync(dst)) kept.push(relative(root, dst));
    else {
      copyFileSync(src, dst);
      copied.push(relative(root, dst));
    }
  }
}

function sortByName(record) {
  return Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
}

function runStep(label, commandLine) {
  console.log(`RUN  ${label}: ${commandLine}`);
  const result = spawnSync(commandLine, { cwd: root, stdio: "inherit", shell: true });
  if (result.error) stop(`${label} did not start: ${result.error.message}`);
  if (result.status !== 0) stop(`${label} failed (exit ${result.status ?? result.signal})`);
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- the launcher icon
//
// Capacitor generates an Android project that carries Capacitor's own blue icon, and nothing else in
// this skill replaced it: every APK shipped with the same face as every other Capacitor app. This
// writes the owner's artwork instead - the five legacy mipmap densities, the round variant, the
// adaptive foreground and the two adaptive-icon XML files - from the project's own image.

/** The project's icon artwork, first match wins: build/icon.png, public/icon.svg, public/icon.png. */
function iconSource() {
  return ICON_SOURCES.map((path) => join(root, path)).find((path) => isFile(path)) || null;
}

function stopNoArtwork() {
  stop(`no app icon artwork: looked for ${ICON_SOURCES.join(", ")} and found none. Draw the app's icon in build/icon.svg, render it with scripts/render-icon.mjs, and run this again - an app without its own icon shows Capacitor's default blue icon on the phone`);
}

/** Writes every launcher-icon file Android reads, and returns what it wrote and where it came from. */
function writeLauncherIcon(androidDir) {
  const source = iconSource();
  if (!source) stopNoArtwork();
  const art = loadArtwork(source);
  const res = join(androidDir, "app", "src", "main", "res");
  if (!existsSync(res)) stop("android/app/src/main/res is missing - remove android/ and run this again to let Capacitor recreate it");
  const background = backgroundColour(art);
  const adaptive = join(res, "mipmap-anydpi-v26");
  mkdirSync(adaptive, { recursive: true });
  for (const name of ["ic_launcher", "ic_launcher_round"]) writeFileSync(join(adaptive, `${name}.xml`), adaptiveIconXml());
  for (const { name, launcherPx, foregroundPx } of ICON_DENSITIES) {
    const dir = join(res, `mipmap-${name}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "ic_launcher.png"), encodePng(resizeIcon(art, launcherPx)));
    writeFileSync(join(dir, "ic_launcher_round.png"), encodePng(roundMask(resizeIcon(art, launcherPx))));
    writeFileSync(join(dir, "ic_launcher_foreground.png"), encodePng(adaptiveForeground(art, foregroundPx)));
  }
  const values = join(res, "values");
  mkdirSync(values, { recursive: true });
  writeFileSync(join(values, "ic_launcher_background.xml"), `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">${background}</color>\n</resources>\n`);
  return { source: relative(root, source), background };
}

function loadArtwork(source) {
  const label = relative(root, source);
  try {
    return decodePng(/\.svg$/i.test(source) ? renderSvgToPng(source) : readFileSync(source), label);
  } catch (error) {
    return stop(`${label} cannot be used as the launcher icon: ${error.message}`);
  }
}

/** Chrome or Edge draws the SVG at one size; the PNG encoder downstream does the per-density scaling. */
function renderSvgToPng(svg) {
  const browser = ICON_BROWSERS.find((path) => existsSync(path));
  if (!browser) stop(`${relative(root, svg)} needs Chrome or Edge to be turned into pixels - render build/icon.png with scripts/render-icon.mjs, then run this again`);
  const text = readFileSync(svg, "utf8");
  if (!/<svg[\s>]/i.test(text) || !/viewBox\s*=/.test(text)) stop(`${relative(root, svg)} is not an SVG with a viewBox - give the <svg> a viewBox so it scales, or render build/icon.png`);
  const work = mkdtempSync(join(tmpdir(), "add-mobile-icon-"));
  const page = join(work, "icon.html");
  const shot = join(work, "icon.png");
  const size = SVG_RENDER_PX;
  writeFileSync(page, `<!doctype html><html><head><style>html,body{margin:0;background:transparent;overflow:hidden}img{display:block;width:${size}px;height:${size}px}</style></head><body><img src="${pathToFileURL(resolve(svg)).href}"></body></html>`);
  const run = spawnSync(browser, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--default-background-color=00000000", `--window-size=${size},${size}`, `--user-data-dir=${join(work, "profile")}`, `--screenshot=${shot}`, pathToFileURL(page).href], { timeout: 60000 });
  try {
    if (!isFile(shot)) throw new Error(`the browser wrote no icon (${String(run.stderr || "").split("\n").filter(Boolean).slice(-2).join(" ").trim() || `exit ${run.status}`})`);
    return readFileSync(shot);
  } catch (error) {
    return stop(`${relative(root, svg)} could not be rasterised: ${error.message}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

/** The adaptive background comes from the design tokens when the project has them, else the artwork's own corner. */
function backgroundColour(art) {
  for (const file of TOKEN_COLOUR_FILES.map((path) => join(root, path)).filter(isFile)) {
    const found = TOKEN_COLOUR.exec(readFileSync(file, "utf8"));
    if (found) return hexColour(found[1]);
  }
  const corner = art.pixels.subarray(0, 4);
  return corner[3] > 200 ? hexColour(corner) : BACKGROUND_FALLBACK;
}

function hexColour(value) {
  if (Buffer.isBuffer(value)) return `#${[value[0], value[1], value[2]].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;
  const digits = value.replace(/^#/, "");
  const full = digits.length <= 4 ? [...digits].map((digit) => `${digit}${digit}`).join("") : digits;
  return `#${full.slice(0, 6).toLowerCase()}`;
}

function adaptiveIconXml() {
  return `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
}

// ---------------------------------------------------------------- image work, in plain Node
//
// No image library is installed in the owner's project, so the icon is decoded, scaled and encoded
// here with node:zlib alone. Alpha is averaged premultiplied, so a transparent edge does not turn grey.

function resizeIcon(art, size) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const y0 = Math.floor((y * art.height) / size);
    const y1 = Math.max(y0 + 1, Math.ceil(((y + 1) * art.height) / size));
    for (let x = 0; x < size; x++) {
      const x0 = Math.floor((x * art.width) / size);
      const x1 = Math.max(x0 + 1, Math.ceil(((x + 1) * art.width) / size));
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;
      let count = 0;
      for (let sy = y0; sy < y1 && sy < art.height; sy++) {
        for (let sx = x0; sx < x1 && sx < art.width; sx++) {
          const at = (sy * art.width + sx) * 4;
          const weight = art.pixels[at + 3] / 255;
          red += art.pixels[at] * weight;
          green += art.pixels[at + 1] * weight;
          blue += art.pixels[at + 2] * weight;
          alpha += weight;
          count++;
        }
      }
      const to = (y * size + x) * 4;
      if (alpha > 0) {
        out[to] = Math.round(red / alpha);
        out[to + 1] = Math.round(green / alpha);
        out[to + 2] = Math.round(blue / alpha);
      }
      out[to + 3] = Math.round((alpha / count) * 255);
    }
  }
  return { width: size, height: size, pixels: out };
}

/** The launcher's round icon: the same artwork inside a circle, one pixel of antialiasing at the edge. */
function roundMask(image) {
  const radius = image.width / 2;
  for (let y = 0; y < image.height; y++) {
    for (let x = 0; x < image.width; x++) {
      const dx = x + 0.5 - radius;
      const dy = y + 0.5 - radius;
      const coverage = Math.min(1, Math.max(0, radius - Math.hypot(dx, dy) + 0.5));
      const at = (y * image.width + x) * 4;
      image.pixels[at + 3] = Math.round(image.pixels[at + 3] * coverage);
    }
  }
  return image;
}

/** The adaptive foreground: the artwork inset into the safe zone of a transparent 108dp canvas. */
function adaptiveForeground(art, size) {
  const canvas = { width: size, height: size, pixels: Buffer.alloc(size * size * 4) };
  const inner = resizeIcon(art, Math.round((size * ADAPTIVE_SAFE_ZONE_DP) / ADAPTIVE_CANVAS_DP));
  const offset = Math.floor((size - inner.width) / 2);
  for (let y = 0; y < inner.height; y++) inner.pixels.copy(canvas.pixels, ((y + offset) * size + offset) * 4, y * inner.width * 4, (y + 1) * inner.width * 4);
  return canvas;
}

function decodePng(buf, label) {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error(`${label} is not a PNG (or an SVG the browser could not draw)`);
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
  if (depth !== 8 || interlace !== 0 || !channels) throw new Error(`${label} must be an 8-bit, non-interlaced PNG (bit depth ${depth}, colour type ${colourType}, interlace ${interlace}) - open it in an image editor and save it as PNG8/PNG24/PNG32, or use build/icon.png from render-icon.mjs`);
  if (colourType === 3 && !palette) throw new Error(`${label} is a palette PNG without a palette chunk`);
  if (!width || !height) throw new Error(`${label} has no image size`);
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const start = y * (stride + 1);
    const line = Buffer.from(raw.subarray(start + 1, start + 1 + stride));
    unfilterLine(raw[start], line, previous, channels);
    for (let x = 0; x < width; x++) writeRgba(pixels, (y * width + x) * 4, line, x * channels, colourType, palette);
    previous = line;
  }
  return { width, height, pixels };
}

function unfilterLine(filter, line, previous, channels) {
  for (let i = 0; i < line.length; i++) {
    const left = i >= channels ? line[i - channels] : 0;
    const up = previous[i];
    const upLeft = i >= channels ? previous[i - channels] : 0;
    if (filter === 1) line[i] = (line[i] + left) & 0xff;
    else if (filter === 2) line[i] = (line[i] + up) & 0xff;
    else if (filter === 3) line[i] = (line[i] + ((left + up) >> 1)) & 0xff;
    else if (filter === 4) line[i] = (line[i] + paeth(left, up, upLeft)) & 0xff;
    else if (filter !== 0) throw new Error(`PNG row filter ${filter} is not one of the five`);
  }
}

function paeth(left, up, upLeft) {
  const guess = left + up - upLeft;
  const dLeft = Math.abs(guess - left);
  const dUp = Math.abs(guess - up);
  const dUpLeft = Math.abs(guess - upLeft);
  if (dLeft <= dUp && dLeft <= dUpLeft) return left;
  return dUp <= dUpLeft ? up : upLeft;
}

function writeRgba(out, to, line, from, colourType, palette) {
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

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

function encodePng(image) {
  const stride = image.width * 4;
  const raw = Buffer.alloc((stride + 1) * image.height);
  for (let y = 0; y < image.height; y++) image.pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(image.width, 0);
  header.writeUInt32BE(image.height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([PNG_SIGNATURE, pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(raw, { level: 9 })), pngChunk("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- the project

if (!existsSync(join(root, "package.json"))) stop("no package.json here - make the web app from templates/starter first, then run this in its folder");
if (!existsSync(join(root, "app-spec.json"))) stop("no app-spec.json here - write the spec first (webapp-build Step 1)");
let spec;
try {
  spec = JSON.parse(readFileSync(join(root, "app-spec.json"), "utf8"));
} catch (error) {
  stop(`app-spec.json is not valid JSON: ${error.message}`);
}
const name = typeof spec.app === "string" ? spec.app.trim() : "";
const purpose = typeof spec.purpose === "string" ? spec.purpose.trim() : "";
if (!name || /REPLACE/.test(name)) stop('app-spec.json has no real "app" name yet - ask the owner what the app is called');
if (!purpose || /REPLACE/.test(purpose)) stop('app-spec.json has no real "purpose" yet');
// The icon is the app's face on the phone, so it is refused here with the spec, before anything is written.
if (!iconSource()) stopNoArtwork();
const slug = name.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-") || "app";
const idSegment = slug.replace(/-/g, "");
const appId = `local.${/^[a-z]/i.test(idSegment) ? idSegment : `app${idSegment}`}`;

copyTree(TEMPLATE, root);
const configPath = join(root, "capacitor.config.ts");
const appNameLiteral = name.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
const configSource = readFileSync(configPath, "utf8");
if (/REPLACE_APP_ID|REPLACE_APP_NAME/.test(configSource)) {
  writeFileSync(configPath, configSource.replaceAll("REPLACE_APP_ID", appId).replaceAll("REPLACE_APP_NAME", appNameLiteral));
}
if (/REPLACE_APP_ID|REPLACE_APP_NAME/.test(readFileSync(configPath, "utf8"))) stop("capacitor.config.ts still holds REPLACE markers - fix templates/mobile/capacitor.config.ts");

const pkgPath = join(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
pkg.dependencies = sortByName({ ...pkg.dependencies, "@capacitor/core": CAPACITOR_VERSION, "@capacitor/android": CAPACITOR_VERSION });
pkg.devDependencies = sortByName({ ...pkg.devDependencies, "@capacitor/cli": CAPACITOR_VERSION });
pkg.scripts = {
  ...pkg.scripts,
  "mobile:add": "npm run build && npx cap add android",
  "mobile:sync": "npm run build && npx cap sync android",
  "mobile:apk": `npm run mobile:sync && cd android && ${process.platform === "win32" ? "gradlew.bat" : "./gradlew"} assembleDebug`,
};
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

const androidDir = join(root, "android");
if (!existsSync(androidDir)) {
  const needsInstall = !existsSync(join(root, "node_modules", "@capacitor", "android")) || !existsSync(join(root, "node_modules", "@capacitor", "cli"));
  if (needsInstall) runStep("npm install", "npm install --no-audit --no-fund");
  runStep("cap add android", "npx cap add android");
  if (!existsSync(androidDir)) stop("npx cap add android finished but android/ is still missing - read the Capacitor output above");
} else {
  notes.push("KEPT  android/ (already there, not re-added)");
}

const sdkDir = SDK_VARIABLES.map((variable) => process.env[variable]).find((value) => typeof value === "string" && value.trim() !== "");
if (!sdkDir) stop("ANDROID_HOME is not set - install the Android SDK, set ANDROID_HOME to its folder, and run this again");
const sdkProperty = sdkDir.trim().replace(/\\/g, "\\\\").replace(/:/g, "\\:");
writeFileSync(join(androidDir, "local.properties"), `sdk.dir=${sdkProperty}\n`);
notes.push(`WROTE android/local.properties sdk.dir=${sdkDir.trim()}`);

const manifestPath = join(androidDir, "app", "src", "main", "AndroidManifest.xml");
if (!existsSync(manifestPath)) stop("android/app/src/main/AndroidManifest.xml is missing - remove android/ and run this again to let Capacitor recreate it");
const manifestSource = readFileSync(manifestPath, "utf8");
let manifest = manifestSource;
if (manifest.includes('android:allowBackup="true"')) manifest = manifest.replace('android:allowBackup="true"', 'android:allowBackup="false"');
else if (!manifest.includes('android:allowBackup="false"')) manifest = manifest.replace("<application", '<application\n        android:allowBackup="false"');
if (!manifest.includes('android:allowBackup="false"')) stop("could not set android:allowBackup in AndroidManifest.xml - check the <application> tag");
if (manifest !== manifestSource) writeFileSync(manifestPath, manifest);
notes.push(`EDIT  android/app/src/main/AndroidManifest.xml allowBackup="false"${manifest === manifestSource ? " (already set)" : ""}`);

const icon = writeLauncherIcon(androidDir);
notes.push(`ICON android/app/src/main/res/mipmap-* launcher icon from ${icon.source} (5 densities, round, adaptive foreground, background ${icon.background})`);

const ignorePath = join(root, ".gitignore");
const ignoreSource = existsSync(ignorePath) ? readFileSync(ignorePath, "utf8") : "";
const ignoreLines = ignoreSource.split(/\r?\n/).map((line) => line.trim().replace(/\/$/, ""));
const missingIgnoreEntries = ANDROID_IGNORE_ENTRIES.filter((entry) => !ignoreLines.includes(entry.replace(/\/$/, "")));
if (missingIgnoreEntries.length) {
  const separator = ignoreSource === "" || ignoreSource.endsWith("\n") ? "" : "\n";
  appendFileSync(ignorePath, `${separator}${missingIgnoreEntries.join("\n")}\n`);
}
notes.push(missingIgnoreEntries.length ? `EDIT  .gitignore added ${missingIgnoreEntries.join(" ")}` : "KEPT  .gitignore android entries already present");

for (const file of copied) console.log(`ADDED ${file}`);
for (const file of kept) console.log(`KEPT  ${file} (already there, not overwritten)`);
for (const note of notes) console.log(note);
console.log(`PACKAGE @capacitor/core@${CAPACITOR_VERSION} @capacitor/android@${CAPACITOR_VERSION} @capacitor/cli@${CAPACITOR_VERSION}`);
console.log("NEXT npm run mobile:apk  (build + sync + gradlew assembleDebug), then check-app.mjs --apk android/app/build/outputs/apk/debug/app-debug.apk");
