#!/usr/bin/env node
// Turns a web app made from templates/starter into a Capacitor Android app, in place.
//
//   node <base>/scripts/add-mobile.mjs            (run in the project folder)
//
// It needs app-spec.json with a real "app" name and "purpose": the name becomes the Android label and
// the appId is derived from it, so it is never invented here. It copies capacitor.config.ts, adds the
// pinned Capacitor packages and the mobile scripts to package.json, runs `npx cap add android` when
// android/ is absent, writes android/local.properties, sets android:allowBackup="false", and ignores
// the Android build output. Exit 0 = done, 2 = the project is not ready (the message says why).
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "templates", "mobile");
const CAPACITOR_VERSION = "9.1.1";
const SDK_VARIABLES = ["ANDROID_HOME", "ANDROID_SDK_ROOT"];
const ANDROID_IGNORE_ENTRIES = ["android/app/build/", "android/.gradle/", "android/local.properties"];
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
