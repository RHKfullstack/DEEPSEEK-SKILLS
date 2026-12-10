#!/usr/bin/env node
// Turns a web app made from templates/starter into an Electron desktop app, in place.
//
//   node <base>/scripts/add-desktop.mjs            (run in the project folder)
//
// It needs app-spec.json with a real "app" name and "purpose": the name becomes the window title, the
// installer name and the userData folder, so it is never invented here.
// It copies electron/, src/lib/desktop.ts and electron-builder.json, never overwriting a file that exists,
// and edits package.json: name, productName, description, main, the start/package/dist scripts, and the
// Electron tools. React and the other screen libraries move to devDependencies, because Vite bundles them
// into dist/ and the packaged app needs nothing else.
// Exit 0 = done, 2 = the project is not ready (the message says why).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "templates", "desktop");
const ELECTRON = "^45.7.0";
const BUILDER = "^26.18.0";
const root = process.cwd();
const stop = (msg) => {
  console.error(`add-desktop: ${msg}`);
  process.exit(2);
};

if (!existsSync(join(root, "package.json"))) stop("no package.json here - make the web app from templates/starter first, then run this in its folder");
if (!existsSync(join(root, "app-spec.json"))) stop("no app-spec.json here - write the spec first (webapp-build Step 1)");
let spec;
try {
  spec = JSON.parse(readFileSync(join(root, "app-spec.json"), "utf8"));
} catch (e) {
  stop(`app-spec.json is not valid JSON: ${e.message}`);
}
const name = typeof spec.app === "string" ? spec.app.trim() : "";
const purpose = typeof spec.purpose === "string" ? spec.purpose.trim() : "";
if (!name || /REPLACE/.test(name)) stop('app-spec.json has no real "app" name yet - ask the owner what the app is called');
if (!purpose || /REPLACE/.test(purpose)) stop('app-spec.json has no real "purpose" yet');
const slug = name.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-") || "app";

const copied = [];
const kept = [];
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
copyTree(TEMPLATE, root);

const builderPath = join(root, "electron-builder.json");
const builder = JSON.parse(readFileSync(builderPath, "utf8"));
if (builder.productName === "REPLACE") builder.productName = name;
if (builder.appId === "REPLACE") builder.appId = `local.${slug.replace(/-/g, "")}`;
writeFileSync(builderPath, `${JSON.stringify(builder, null, 2)}\n`);

const pkgPath = join(root, "package.json");
const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
if (!pkg.name || pkg.name === "app") pkg.name = slug;
pkg.productName = name;
pkg.description = purpose;
pkg.main = "electron/main.mjs";
pkg.scripts = {
  ...pkg.scripts,
  start: "npm run build && electron .",
  package: "npm run build && electron-builder --dir",
  dist: "npm run build && electron-builder",
};
pkg.devDependencies = { ...pkg.dependencies, ...pkg.devDependencies, electron: ELECTRON, "electron-builder": BUILDER };
pkg.dependencies = {};
pkg.devDependencies = Object.fromEntries(Object.entries(pkg.devDependencies).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);

const ignore = join(root, ".gitignore");
if (!existsSync(ignore) || !/^release\/?$/m.test(readFileSync(ignore, "utf8"))) appendFileSync(ignore, "release/\n");

for (const f of copied) console.log(`ADDED ${f}`);
for (const f of kept) console.log(`KEPT  ${f} (already there, not overwritten)`);
console.log(`PACKAGE name=${pkg.name} productName="${name}" main=${pkg.main}`);
console.log("NEXT npm install; draw build/icon.svg and render build/icon.png (render-icon.mjs); npm run package; then check-app.mjs --exe");
