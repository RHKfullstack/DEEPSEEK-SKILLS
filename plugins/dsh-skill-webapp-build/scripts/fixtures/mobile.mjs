// Fixture APKs for check-app.mjs --apk: every case is one real Android package built by aapt2 from the
// installed SDK and signed with the debug key, carrying exactly one manifest defect. W50-W54 are decided
// from the file and aapt2 alone, and W60 from the project tree beside it, so the suite needs no emulator
// to prove them.
// The package declares no launcher activity on purpose: after the manifest checks the gate stops at
// W56 "did not open" in about a second instead of waiting a WebView that a fixture cannot serve.
// The two clean-manifest cases carry no W50-W54 defect: they are the "nothing false" side of the suite,
// and they still cannot reach exit 0 without a real app, so they accept that W56 and prove only that
// the manifest checks stay silent.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { deflateRawSync, deflateSync } from "node:zlib";

const WIN = process.platform === "win32";
const EXE = WIN ? ".exe" : "";
const BATCH = WIN ? ".bat" : "";
const PACKAGE = "local.ledger";
const LABEL = "Ledger";

// ---------------------------------------------------------------- SDK and tools

let sdkCache = null;

function findSdk() {
  const roots = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, join(homedir(), "Android", "Sdk"), join(process.env.LOCALAPPDATA || "", "Android", "Sdk")].filter(Boolean);
  for (const root of roots) {
    const buildToolsRoot = join(root, "build-tools");
    if (!existsSync(buildToolsRoot)) continue;
    const versions = readdirSync(buildToolsRoot).filter((v) => existsSync(join(buildToolsRoot, v, `aapt2${EXE}`))).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const platformsRoot = join(root, "platforms");
    const platforms = existsSync(platformsRoot) ? readdirSync(platformsRoot).filter((p) => existsSync(join(platformsRoot, p, "android.jar"))) : [];
    if (!versions.length || !platforms.length) continue;
    const tools = join(buildToolsRoot, versions.at(-1));
    return {
      root,
      aapt2: join(tools, `aapt2${EXE}`),
      zipalign: join(tools, `zipalign${EXE}`),
      apksigner: join(tools, `apksigner${BATCH}`),
      d8: join(tools, `d8${BATCH}`),
      androidJar: join(platformsRoot, platforms.sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).at(-1), "android.jar"),
    };
  }
  return null;
}

/** The installed Android SDK, or a thrown reason the fixture run reports as BLOCKED. */
export function mobileSdk() {
  sdkCache ??= findSdk();
  if (!sdkCache) throw new Error("no Android SDK with build-tools/aapt2 and platforms/android.jar - set ANDROID_HOME, or install the SDK command-line tools");
  return sdkCache;
}

/** Runs one SDK tool; a Windows .bat needs cmd.exe, and a failure reports the tool's own last lines. */
function run(tool, args) {
  const quote = (part) => (/[\s"]/.test(part) ? `"${part}"` : part);
  const res = WIN && /\.(bat|cmd)$/i.test(tool)
    ? spawnSync(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", [tool, ...args].map(quote).join(" ")], { encoding: "utf8", timeout: 240000, maxBuffer: 32 * 1024 * 1024 })
    : spawnSync(tool, args, { encoding: "utf8", timeout: 240000, maxBuffer: 32 * 1024 * 1024 });
  if (res.error) throw new Error(`${basename(tool)} could not start: ${res.error.message}`);
  if (res.status !== 0) {
    const detail = String(res.stderr || res.stdout || "").trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" | ");
    throw new Error(`${basename(tool)} ${args[0]} exited ${res.status}: ${detail || "no output"}`);
  }
  return res;
}

let keystorePath = null;

/** One stable debug key for every case: an APK installed by one case is replaced cleanly by the next. */
function debugKeystore() {
  if (keystorePath) return keystorePath;
  const shared = join(homedir(), ".android", "debug.keystore");
  if (existsSync(shared)) {
    keystorePath = shared;
    return keystorePath;
  }
  const dir = mkdtempSync(join(tmpdir(), "app-fixture-keystore-"));
  const generated = join(dir, "debug.keystore");
  run("keytool", ["-genkeypair", "-keystore", generated, "-storepass", "android", "-alias", "androiddebugkey", "-keypass", "android", "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000", "-dname", "CN=Android Debug,O=Android,C=US"]);
  keystorePath = generated;
  return keystorePath;
}

// ---------------------------------------------------------------- zip container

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

/** Entries of a zip with the raw bytes each one stores, so a repack keeps every compression method. */
function readZip(file) {
  const buf = readFileSync(file);
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66560); i--) {
    if (buf.length - i >= 22 && buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`${file} is not a zip container`);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error(`${file}: bad central directory at entry ${i}`);
    const method = buf.readUInt16LE(p + 10);
    const crc = buf.readUInt32LE(p + 16);
    const csize = buf.readUInt32LE(p + 20);
    const usize = buf.readUInt32LE(p + 24);
    const nameLength = buf.readUInt16LE(p + 28);
    const extraLength = buf.readUInt16LE(p + 30);
    const commentLength = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLength).toString("latin1");
    const dataOffset = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    entries.push({ name, method, crc, csize, usize, data: buf.subarray(dataOffset, dataOffset + csize) });
    p += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function writeZip(file, entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "latin1");
    const local = Buffer.alloc(30 + name.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(entry.method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(entry.crc >>> 0, 14);
    local.writeUInt32LE(entry.data.length, 18);
    local.writeUInt32LE(entry.usize, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    name.copy(local, 30);
    const header = Buffer.alloc(46 + name.length);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(0x0800, 8);
    header.writeUInt16LE(entry.method, 10);
    header.writeUInt16LE(0, 12);
    header.writeUInt16LE(0x21, 14);
    header.writeUInt32LE(entry.crc >>> 0, 16);
    header.writeUInt32LE(entry.data.length, 20);
    header.writeUInt32LE(entry.usize, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt16LE(0, 30);
    header.writeUInt16LE(0, 32);
    header.writeUInt16LE(0, 34);
    header.writeUInt16LE(0, 36);
    header.writeUInt32LE(0, 38);
    header.writeUInt32LE(offset, 42);
    name.copy(header, 46);
    locals.push(local, entry.data);
    central.push(header);
    offset += local.length + entry.data.length;
  }
  const directory = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(directory.length, 12);
  eocd.writeUInt32LE(offset, 16);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, Buffer.concat([...locals, directory, eocd]));
}

function addToZip(source, target, additions) {
  const entries = readZip(source).filter((entry) => !additions.some((a) => a.name === entry.name));
  for (const { name, body } of additions) {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
    entries.push({ name, method: 8, crc: crc32(raw), usize: raw.length, data: deflateRawSync(raw) });
  }
  writeZip(target, entries);
}

// ---------------------------------------------------------------- android fixtures

function manifestXml(options) {
  const attrs = [`android:label="${LABEL}"`];
  if (options.allowBackup !== null) attrs.push(`android:allowBackup="${options.allowBackup ? "true" : "false"}"`);
  if (options.cleartext) attrs.push('android:usesCleartextTraffic="true"');
  if (options.debuggable) attrs.push('android:debuggable="true"');
  const permissions = options.permissions.map((p) => `  <uses-permission android:name="${p}" />`).join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${PACKAGE}">
  <uses-sdk android:minSdkVersion="26" android:targetSdkVersion="37" />
${permissions ? `${permissions}\n` : ""}  <application ${attrs.join(" ")} />
</manifest>
`;
}

const SPEC = {
  app: LABEL,
  purpose: "Write down what the shop spends today and read the running total.",
  ownerAsk: "I want one screen where I add today's expenses and see what they add up to.",
  data: "local",
  source: ["src"],
  entities: [],
  features: [],
  screens: [{ path: "/", name: "Today" }],
  flows: [{ id: "see-today", steps: [{ goto: "/" }, { expectText: LABEL }] }],
};

let dexCache = null;

/** One small dex, compiled once and reused: an APK that declares an activity needs code to install. */
function minimalDex() {
  if (dexCache) return dexCache;
  const sdk = mobileSdk();
  const work = mkdtempSync(join(tmpdir(), "app-fixture-dex-"));
  const source = join(work, "Bootstrap.java");
  writeFileSync(source, `package ${PACKAGE};\n\npublic final class Bootstrap {\n  private Bootstrap() {}\n\n  public static final int READY = 1;\n}\n`);
  const classes = join(work, "classes");
  mkdirSync(classes, { recursive: true });
  run("javac", ["--release", "11", "-classpath", sdk.androidJar, "-d", classes, source]);
  const dex = join(work, "dex");
  mkdirSync(dex, { recursive: true });
  run(sdk.d8, ["--lib", sdk.androidJar, "--min-api", "26", "--output", dex, join(classes, ...PACKAGE.split("."), "Bootstrap.class")]);
  dexCache = readFileSync(join(dex, "classes.dex"));
  return dexCache;
}

/** Links the manifest into an APK, adds one tiny dex so the package installs, then aligns and signs it. */
function buildSignedApk(dir, options, apk) {
  const sdk = mobileSdk();
  const work = join(dir, ".fixture");
  mkdirSync(work, { recursive: true });
  const xml = join(work, "AndroidManifest.xml");
  writeFileSync(xml, manifestXml(options));
  const base = join(work, "base.apk");
  run(sdk.aapt2, ["link", "-o", base, "--manifest", xml, "-I", sdk.androidJar]);
  const packaged = join(work, "packaged.apk");
  addToZip(base, packaged, [{ name: "classes.dex", body: minimalDex() }]);
  const aligned = join(work, "aligned.apk");
  run(sdk.zipalign, ["-p", "-f", "4", packaged, aligned]);
  mkdirSync(dirname(apk), { recursive: true });
  run(sdk.apksigner, ["sign", "--ks", debugKeystore(), "--ks-pass", "pass:android", "--key-pass", "pass:android", "--ks-key-alias", "androiddebugkey", "--out", apk, aligned]);
  return apk;
}

// ---------------------------------------------------------------- cases

/** Codes a clean manifest must never raise: the whole static half of the --apk mode. */
const MANIFEST_CODES = ["W50", "W51", "W52", "W53", "W54", "W60"];

/**
 * The launcher-icon pair every mobile case needs. Capacitor's own artwork sits in the fake
 * dependency, and the project's mipmap tree gets either a re-encode of that artwork - different
 * bytes, the same pixels, exactly what feeding Capacitor's PNG to add-mobile.mjs produces - or
 * artwork of its own. Only the first pair may be reported as stock, and the comparison is by pixels.
 */
const ICON_NAMES = ["ic_launcher.png", "ic_launcher_round.png", "ic_launcher_foreground.png"];
const MIPMAP_DENSITIES = ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"];
const STOCK_RGBA = [47, 75, 124, 255];
const OWN_RGBA = [156, 61, 31, 255];
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngChunk(type, body) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length, 0);
  head.write(type, 4, "latin1");
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
  return Buffer.concat([head, body, tail]);
}

/** A solid-colour RGBA PNG. Level 0 and level 9 carry the same pixels in different bytes. */
function solidPng(size, rgba, level) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const at = y * (stride + 1) + 1 + x * 4;
      raw[at] = rgba[0];
      raw[at + 1] = rgba[1];
      raw[at + 2] = rgba[2];
      raw[at + 3] = rgba[3];
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([PNG_SIGNATURE, pngChunk("IHDR", header), pngChunk("IDAT", deflateSync(raw, { level })), pngChunk("IEND", Buffer.alloc(0))]);
}

function writeIconFile(file, body) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, body);
}

/** stockIcon: every name is a re-encode of Capacitor's art. stockNames: only those names are. */
function writeLauncherIcons(dir, kase) {
  const projectRes = join(dir, "android", "app", "src", "main", "res");
  const depRes = join(dir, "node_modules", "@capacitor", "android", "capacitor", "src", "main", "res");
  const stockPng = solidPng(48, STOCK_RGBA, 9);
  const stockNames = kase.stockIcon ? ICON_NAMES : kase.stockNames || [];
  for (const density of MIPMAP_DENSITIES) {
    for (const name of ICON_NAMES) {
      const stock = stockNames.includes(name);
      writeIconFile(join(projectRes, `mipmap-${density}`, name), solidPng(48, stock ? STOCK_RGBA : OWN_RGBA, stock ? 0 : 9));
      writeIconFile(join(depRes, `mipmap-${density}`, name), stockPng);
    }
  }
}

/**
 * Each case: one manifest defect (or none), the exit code the gate must give, and the codes it must
 * raise or must not raise. A clean case accepts W56 because the fixture package has no activity to open.
 */
export const MOBILE_CASES = [
  { name: "apk-missing", exit: 1, include: ["W50"], missing: true },
  { name: "apk-not-a-zip", exit: 1, include: ["W50"], notZip: true },
  { name: "allow-backup", exit: 1, include: ["W51"], manifest: { allowBackup: true } },
  { name: "allow-backup-absent", exit: 1, include: ["W51"], manifest: { allowBackup: null } },
  { name: "cleartext", exit: 1, include: ["W52"], manifest: { cleartext: true } },
  { name: "release-debuggable", exit: 1, include: ["W53"], manifest: { debuggable: true } },
  { name: "dangerous-permission", exit: 1, include: ["W54"], manifest: { permissions: ["android.permission.CAMERA"] } },
  { name: "capacitor-default-icon", exit: 1, include: ["W60"], stockIcon: true },
  { name: "round-stock-icon", exit: 1, include: ["W60"], stockNames: ["ic_launcher_round.png"] },
  { name: "clean-manifest", exitAnyOf: [1], exclude: MANIFEST_CODES, device: true },
  { name: "fixed-manifest", exitAnyOf: [1], exclude: MANIFEST_CODES, device: true, variant: "debug", manifest: { debuggable: true } },
  // The only case that can reach exit 0 is a real app that really opens, so it is opt-in: point
  // MOBILE_PASS_APK at a built APK (android/app/build/outputs/apk/debug/app-debug.apk) and it must
  // PASS on a device; with nothing attached it prints SKIP like the two clean cases.
  ...(process.env.MOBILE_PASS_APK ? [{ name: "real-apk-pass", exit: 0, real: true, device: true, root: projectRootOf(process.env.MOBILE_PASS_APK) }] : []),
];

/** The project an APK belongs to: the nearest folder above it that holds app-spec.json. */
function projectRootOf(apk) {
  let d = dirname(apk);
  for (let i = 0; i < 9; i++) {
    if (existsSync(join(d, "app-spec.json"))) return d;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return undefined;
}

/** Writes the project and its APK; returns the path to pass as --apk. */
export function buildMobileCase(dir, kase) {
  if (kase.real) return process.env.MOBILE_PASS_APK;
  const variant = kase.variant || "release";
  const apk = join(dir, "android", "app", "build", "outputs", "apk", variant, `app-${variant}.apk`);
  writeFileSync(join(dir, "app-spec.json"), JSON.stringify(SPEC, null, 2));
  writeLauncherIcons(dir, kase);
  if (kase.missing) return apk;
  if (kase.notZip) {
    mkdirSync(dirname(apk), { recursive: true });
    writeFileSync(apk, `this is the build log, not an APK: ${PACKAGE} was assembled for ${variant}\n`);
    return apk;
  }
  const options = { allowBackup: false, cleartext: false, debuggable: false, permissions: [], ...(kase.manifest || {}) };
  return buildSignedApk(dir, options, apk);
}
