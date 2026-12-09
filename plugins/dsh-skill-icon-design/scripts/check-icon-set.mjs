#!/usr/bin/env node
// check-icon-set.mjs - the icon-design gate.
//
// Proves the mechanically provable part of an icon family and refuses to claim
// the rest. Exit 0 = every checked rule holds. Exit 1 = at least one rule failed.
// Exit 2 = the set or the command line could not be read.
//
//   node scripts/check-icon-set.mjs <set-dir> [options]
//     --mode drawn|library   what the set is built from (default: drawn)
//     --shots <dir>          directory of rendered PNGs (default: <set-dir>/renders)
//     --no-shots             skip render checks while iterating (NOT a done gate)
//     --sheet <file>         also verify the contact sheet covers the set
//     --json                 machine-readable report
//
// No dependencies. Node >= 18.

import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, resolve, relative } from "node:path";
import { inflateSync } from "node:zlib";

export const TREATMENTS = ["outline", "solid", "duotone", "mono"];
const MOTION_KINDS = ["swing", "thump", "pop", "rise", "shake", "draw"];
const TRIGGERS = ["hover", "press", "mount", "none"];
const SHEET_SIZES = [16, 24, 48];
const THEMES = ["light", "dark"];
const PLACEHOLDER = /^(todo|tbd|tktk|unknown|fill me|fixme|xxx|\?+|<[^>]*>)$/i;
const KEBAB = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

// Sanity bounds only: they exist so a declaration cannot make a check vacuous.
// They are not external standards and are labelled as bounds in the output.
const BOUNDS = {
  gridMin: 16,
  gridMax: 64,
  insetMin: 0.5,
  toleranceMax: 0.5,
  snapAllowed: [0.25, 0.5, 1],
  coverageRatioMin: 1.1,
  coverageRatioMax: 2.5,
  inkMin: 0.02,
  inkMax: 0.6,
  durationMin: 240,
  durationMax: 420,
  staggerMin: 30,
  staggerMax: 60,
};

class Report {
  constructor() {
    this.findings = [];
    this.checked = [];
  }
  add(level, rule, file, line, message) {
    this.findings.push({ level, rule, file: file ?? null, line: line ?? null, message });
  }
  fail(rule, file, line, message) {
    this.add("fail", rule, file, line, message);
  }
  warn(rule, file, line, message) {
    this.add("warn", rule, file, line, message);
  }
  ok(rule) {
    this.checked.push(rule);
  }
  get fails() {
    return this.findings.filter((f) => f.level === "fail");
  }
  get warns() {
    return this.findings.filter((f) => f.level === "warn");
  }
}

// ---------------------------------------------------------------------------
// XML: a tolerant tag parser. Enough for hand-authored SVG, no dependencies.
// ---------------------------------------------------------------------------

const TAG_RE =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const ATTR_RE = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

export function parseXml(src, report, file) {
  const root = { tag: "#root", attrs: {}, children: [], parent: null, line: 1 };
  const stack = [root];
  TAG_RE.lastIndex = 0;
  let m;
  let newlines = 0;
  let scanned = 0;
  while ((m = TAG_RE.exec(src)) !== null) {
    for (let i = scanned; i < m.index; i++) if (src.charCodeAt(i) === 10) newlines++;
    scanned = m.index;
    if (m[2] === undefined) continue; // comment / decl / cdata
    const line = newlines + 1;
    const close = m[1] === "/";
    const tag = m[2];
    const attrText = m[3] ?? "";
    const selfClose = m[4] === "/";
    if (close) {
      if (stack.length > 1) stack.pop();
      continue;
    }
    const attrs = {};
    ATTR_RE.lastIndex = 0;
    let a;
    while ((a = ATTR_RE.exec(attrText)) !== null) attrs[a[1]] = a[2] ?? a[3] ?? "";
    const node = { tag, attrs, children: [], parent: stack[stack.length - 1], line };
    node.parent.children.push(node);
    if (!selfClose) stack.push(node);
  }
  if (stack.length > 1) {
    report.warn("S01", file, stack[stack.length - 1].line, `<${stack[stack.length - 1].tag}> is not closed`);
  }
  return root;
}

export function walk(node, fn) {
  for (const child of node.children) {
    fn(child);
    walk(child, fn);
  }
}

export function byTag(root, tags) {
  const out = [];
  walk(root, (n) => {
    if (tags.includes(n.tag)) out.push(n);
  });
  return out;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

const NUM = "-?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?";
const NUM_RE = new RegExp(NUM, "g");
const ARITY = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

function num(v) {
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function round(n) {
  return Math.round(n * 1e6) / 1e6;
}

function fmt(n) {
  return String(round(n));
}

function normNumbers(text) {
  return (text.match(NUM_RE) ?? []).map((t) => fmt(Number(t))).join(" ");
}

// Returns { endpoints, all, closed, subpaths } in absolute coordinates.
function parsePath(d) {
  const toks = d.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const endpoints = [];
  const all = [];
  let i = 0;
  let cmd = null;
  let cur = { x: 0, y: 0 };
  let start = { x: 0, y: 0 };
  let subpaths = 0;
  let closed = false;
  const pushPt = (p) => {
    endpoints.push(p);
    all.push(p);
  };
  while (i < toks.length) {
    if (/^[a-zA-Z]$/.test(toks[i])) {
      cmd = toks[i];
      i++;
      if (cmd.toUpperCase() === "Z") {
        closed = true;
        cur = { x: start.x, y: start.y };
        continue;
      }
    }
    if (!cmd) throw new Error("path data starts without a command");
    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;
    const arity = ARITY[upper];
    if (arity === undefined) throw new Error(`unknown path command "${cmd}"`);
    if (i + arity > toks.length) throw new Error(`path command "${cmd}" is missing arguments`);
    const a = toks.slice(i, i + arity).map(Number);
    i += arity;
    const abs = (x, y) => (rel ? { x: cur.x + x, y: cur.y + y } : { x, y });
    switch (upper) {
      case "M": {
        const p = abs(a[0], a[1]);
        subpaths++;
        start = p;
        cur = p;
        pushPt(p);
        cmd = rel ? "l" : "L"; // extra pairs after a moveto are linetos
        break;
      }
      case "L": {
        const p = abs(a[0], a[1]);
        cur = p;
        pushPt(p);
        break;
      }
      case "H": {
        const p = { x: rel ? cur.x + a[0] : a[0], y: cur.y };
        cur = p;
        pushPt(p);
        break;
      }
      case "V": {
        const p = { x: cur.x, y: rel ? cur.y + a[0] : a[0] };
        cur = p;
        pushPt(p);
        break;
      }
      case "C": {
        const c1 = abs(a[0], a[1]);
        const c2 = abs(a[2], a[3]);
        const p = abs(a[4], a[5]);
        all.push(c1, c2, p);
        endpoints.push(p);
        cur = p;
        break;
      }
      case "S": {
        const c2 = abs(a[0], a[1]);
        const p = abs(a[2], a[3]);
        all.push(c2, p);
        endpoints.push(p);
        cur = p;
        break;
      }
      case "Q": {
        const c1 = abs(a[0], a[1]);
        const p = abs(a[2], a[3]);
        all.push(c1, p);
        endpoints.push(p);
        cur = p;
        break;
      }
      case "T": {
        const p = abs(a[0], a[1]);
        all.push(p);
        endpoints.push(p);
        cur = p;
        break;
      }
      case "A": {
        const p = abs(a[5], a[6]);
        all.push(p);
        endpoints.push(p);
        cur = p;
        break;
      }
      default:
        throw new Error(`unhandled path command "${upper}"`);
    }
  }
  return { endpoints, all, closed, subpaths };
}

function attrNum(el, name, fallback = 0) {
  const v = num(el.attrs[name]);
  return v === null ? fallback : v;
}

function pointsAttr(el) {
  const raw = el.attrs.points ?? "";
  const nums = (raw.match(NUM_RE) ?? []).map(Number);
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
  return pts;
}

// geometry entries of one element: canonical signature string + extent + closures
export function describe(el) {
  const t = el.tag;
  const sig = (() => {
    switch (t) {
      case "path":
        return `path:${normNumbers(el.attrs.d ?? "")}`;
      case "rect": {
        const rx = el.attrs.rx === undefined ? el.attrs.ry ?? 0 : el.attrs.rx;
        const ry = el.attrs.ry === undefined ? rx : el.attrs.ry;
        return `rect:${fmt(attrNum(el, "x"))} ${fmt(attrNum(el, "y"))} ${fmt(attrNum(el, "width"))} ${fmt(
          attrNum(el, "height"),
        )} rx=${fmt(num(rx) ?? 0)} ry=${fmt(num(ry) ?? 0)}`;
      }
      case "circle":
        return `circle:${fmt(attrNum(el, "cx"))} ${fmt(attrNum(el, "cy"))} ${fmt(attrNum(el, "r"))}`;
      case "ellipse":
        return `ellipse:${fmt(attrNum(el, "cx"))} ${fmt(attrNum(el, "cy"))} ${fmt(attrNum(el, "rx"))} ${fmt(
          attrNum(el, "ry"),
        )}`;
      case "line":
        return `line:${fmt(attrNum(el, "x1"))} ${fmt(attrNum(el, "y1"))} ${fmt(attrNum(el, "x2"))} ${fmt(
          attrNum(el, "y2"),
        )}`;
      case "polyline":
      case "polygon":
        return `${t}:${normNumbers(el.attrs.points ?? "")}`;
      default:
        return `${t}:`;
    }
  })();

  const coords = []; // every coordinate the drawing uses
  let closed = false;
  switch (t) {
    case "path": {
      const p = parsePath(el.attrs.d ?? "");
      coords.push(...p.all);
      closed = p.closed;
      return { sig, coords, closed, subpaths: p.subpaths, isGeometry: true };
    }
    case "rect": {
      const x = attrNum(el, "x");
      const y = attrNum(el, "y");
      const w = attrNum(el, "width");
      const h = attrNum(el, "height");
      coords.push({ x, y }, { x: x + w, y: y + h });
      return { sig, coords, closed: true, subpaths: 1, isGeometry: true };
    }
    case "circle": {
      const cx = attrNum(el, "cx");
      const cy = attrNum(el, "cy");
      const r = attrNum(el, "r");
      coords.push({ x: cx, y: cy }, { x: cx - r, y: cy - r }, { x: cx + r, y: cy + r });
      return { sig, coords, closed: true, subpaths: 1, isGeometry: true };
    }
    case "ellipse": {
      const cx = attrNum(el, "cx");
      const cy = attrNum(el, "cy");
      const rx = attrNum(el, "rx");
      const ry = attrNum(el, "ry");
      coords.push({ x: cx, y: cy }, { x: cx - rx, y: cy - ry }, { x: cx + rx, y: cy + ry });
      return { sig, coords, closed: true, subpaths: 1, isGeometry: true };
    }
    case "line": {
      coords.push({ x: attrNum(el, "x1"), y: attrNum(el, "y1") }, { x: attrNum(el, "x2"), y: attrNum(el, "y2") });
      return { sig, coords, closed: false, subpaths: 1, isGeometry: true };
    }
    case "polyline":
    case "polygon": {
      coords.push(...pointsAttr(el));
      return { sig, coords, closed: t === "polygon", subpaths: 1, isGeometry: true };
    }
    default:
      return { sig, coords, closed: false, subpaths: 0, isGeometry: false };
  }
}

export const GEOMETRY_TAGS = ["path", "rect", "circle", "ellipse", "line", "polyline", "polygon"];

// ---------------------------------------------------------------------------
// Paint resolution
// ---------------------------------------------------------------------------

function inherit(el, name) {
  let node = el;
  while (node && node.tag !== "#root") {
    if (node.attrs[name] !== undefined) return { value: node.attrs[name], node };
    node = node.parent;
  }
  return { value: undefined, node: null };
}

function paintTokenOk(value) {
  if (value === undefined) return false;
  const v = value.trim();
  if (v === "none" || v === "currentColor") return true;
  if (/^var\(--[A-Za-z0-9_-]+\)$/.test(v)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// PNG
// ---------------------------------------------------------------------------

export function decodePng(buf) {
  if (buf.length < 33 || buf.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") {
    return { ok: false, reason: "not a PNG (bad signature)" };
  }
  let off = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  const idat = [];
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") break;
    off += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels) return { ok: false, width, height, reason: `unsupported PNG colour type ${colorType}` };
  if (depth !== 8) return { ok: false, width, height, reason: `unsupported PNG bit depth ${depth}` };
  if (interlace !== 0) return { ok: false, width, height, reason: "interlaced PNG not supported" };
  let raw;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch (err) {
    return { ok: false, width, height, reason: `IDAT inflate failed: ${err.message}` };
  }
  const bpp = channels;
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) {
    return { ok: false, width, height, reason: "truncated PNG pixel data" };
  }
  const out = Buffer.alloc(height * stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++];
    const row = raw.subarray(p, p + stride);
    p += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = x >= bpp && prev ? prev[x - bpp] : 0;
      let v = row[x];
      switch (filter) {
        case 0:
          break;
        case 1:
          v = (v + a) & 255;
          break;
        case 2:
          v = (v + b) & 255;
          break;
        case 3:
          v = (v + ((a + b) >> 1)) & 255;
          break;
        case 4: {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          v = (v + pr) & 255;
          break;
        }
        default:
          return { ok: false, width, height, reason: `bad PNG row filter ${filter}` };
      }
      cur[x] = v;
    }
  }
  let ink = 0;
  const hasAlpha = channels === 4 || channels === 2;
  if (hasAlpha) {
    for (let i = 0; i < width * height; i++) {
      const alpha = channels === 4 ? out[i * bpp + 3] : out[i * bpp + 1];
      if (alpha > 8) ink++;
    }
  } else {
    const bg = [out[0], out[1], out[2]];
    for (let i = 0; i < width * height; i++) {
      const d =
        Math.abs(out[i * bpp] - bg[0]) + Math.abs(out[i * bpp + 1] - bg[1]) + Math.abs(out[i * bpp + 2] - bg[2]);
      if (d > 24) ink++;
    }
  }
  return { ok: true, width, height, ink, coverage: ink / (width * height), hasAlpha };
}

// ---------------------------------------------------------------------------
// Manifest
// ---------------------------------------------------------------------------

function scanPlaceholders(value, path, report, file, line = null) {
  if (typeof value === "string") {
    if (value.trim() === "" || PLACEHOLDER.test(value.trim())) {
      report.fail("M02", file, line, `${path} is "${value}" - a placeholder cannot pass the gate`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) report.fail("M02", file, line, `${path} is empty`);
    value.forEach((v, i) => scanPlaceholders(v, `${path}[${i}]`, report, file, line));
    return;
  }
  if (value && typeof value === "object") {
    const keys = Object.keys(value);
    for (const k of keys) {
      if (k.startsWith("_")) continue; // annotation keys are allowed
      scanPlaceholders(value[k], `${path}.${k}`, report, file, line);
    }
  }
}

function loadManifest(setDir, report) {
  const file = join(setDir, "icon-set.json");
  if (!existsSync(file)) {
    report.fail("M01", file, null, "icon-set.json is missing; a set without a manifest is not a set");
    return null;
  }
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch (err) {
    report.fail("M01", file, null, `cannot read icon-set.json: ${err.message}`);
    return null;
  }
  let m;
  try {
    m = JSON.parse(raw);
  } catch (err) {
    report.fail("M01", file, null, `icon-set.json is not valid JSON: ${err.message}`);
    return null;
  }
  report.ok("M01");
  scanPlaceholders(m, "icon-set", report, file);
  if (!m || typeof m !== "object") {
    report.fail("M01", file, null, "icon-set.json must be a JSON object");
    return null;
  }
  if (m.schema !== "icon-set/1") report.fail("M01", file, null, `schema must be "icon-set/1", found ${JSON.stringify(m.schema)}`);
  if (m.kind === "reference-fixture") {
    report.warn("M01", file, null, "this set is marked as calibration fixture art; do not ship it as a product library");
  }
  return m;
}

function validateManifest(m, report, file) {
  const grid = m.grid ?? {};
  const size = num(grid.size);
  if (size === null) {
    report.fail("M03", file, null, "grid.size is missing");
  } else {
    if (!Number.isInteger(size) || size < BOUNDS.gridMin || size > BOUNDS.gridMax) {
      report.fail("M03", file, null, `grid.size ${size} outside the sanity bound ${BOUNDS.gridMin}..${BOUNDS.gridMax}`);
    }
    const inset = num(grid.liveInset);
    if (inset === null) report.fail("M03", file, null, "grid.liveInset is missing");
    else if (!(inset >= BOUNDS.insetMin && inset < size / 4)) {
      report.fail("M03", file, null, `grid.liveInset ${inset} outside 0.5..${size / 4} for a ${size} grid`);
    }
    const snap = num(grid.snap);
    if (snap === null) report.fail("M03", file, null, "grid.snap is missing");
    else if (!BOUNDS.snapAllowed.includes(snap)) {
      report.fail("M03", file, null, `grid.snap ${snap} is not one of ${BOUNDS.snapAllowed.join(", ")}`);
    }
  }

  const stroke = m.stroke ?? {};
  const width = num(stroke.width);
  const monoWidth = num(stroke.monoWidth);
  const tolerance = num(stroke.tolerance);
  if (width === null || width <= 0) report.fail("M07", file, null, "stroke.width must be a positive number");
  else report.ok("M07");
  if (monoWidth !== null && width !== null && monoWidth < width) {
    report.fail("M07", file, null, `stroke.monoWidth ${monoWidth} is lighter than stroke.width ${width}`);
  }
  if (tolerance === null) report.fail("M07", file, null, "stroke.tolerance is missing");
  else if (tolerance < 0 || tolerance > BOUNDS.toleranceMax) {
    report.fail("M07", file, null, `stroke.tolerance ${tolerance} outside 0..${BOUNDS.toleranceMax}`);
  }
  if (stroke.linecap !== "round") report.fail("M07", file, null, `stroke.linecap must be "round", found ${JSON.stringify(stroke.linecap)}`);
  if (stroke.linejoin !== "round") report.fail("M07", file, null, `stroke.linejoin must be "round", found ${JSON.stringify(stroke.linejoin)}`);

  const radii = m.radius?.values;
  if (!Array.isArray(radii) || radii.length === 0) {
    report.fail("M08", file, null, "radius.values must be a non-empty array of allowed corner radii");
  } else {
    radii.forEach((r, i) => {
      if (num(r) === null || num(r) < 0) report.fail("M08", file, null, `radius.values[${i}] is not a radius`);
    });
    report.ok("M08");
  }

  const treatments = m.treatments;
  if (!Array.isArray(treatments)) {
    report.fail("M06", file, null, "treatments must be an array");
  } else {
    const missing = TREATMENTS.filter((t) => !treatments.includes(t));
    const extra = treatments.filter((t) => !TREATMENTS.includes(t));
    if (missing.length) report.fail("M06", file, null, `treatments is missing ${missing.join(", ")}; this system has exactly four`);
    if (extra.length) report.fail("M06", file, null, `treatments declares ${extra.join(", ")} - a fifth treatment is a second drawing system`);
    if (!missing.length && !extra.length) report.ok("M06");
  }

  const sizes = m.sizes;
  if (!Array.isArray(sizes) || sizes.length === 0) {
    report.fail("M06", file, null, "sizes must list the shipping sizes");
  } else if (!sizes.includes(16)) {
    report.fail("M06", file, null, "sizes must include 16 - an icon set that never renders at 16px was never tested");
  }

  const ratio = num(m.render?.coverageRatio);
  if (ratio === null) {
    report.fail("M06", file, null, "render.coverageRatio is missing; the set must declare how much ink difference it tolerates");
  } else if (ratio < BOUNDS.coverageRatioMin || ratio > BOUNDS.coverageRatioMax) {
    report.fail(
      "M06",
      file,
      null,
      `render.coverageRatio ${ratio} outside the sanity bound ${BOUNDS.coverageRatioMin}..${BOUNDS.coverageRatioMax}`,
    );
  }

  const icons = m.icons;
  if (!Array.isArray(icons) || icons.length === 0) {
    report.fail("M04", file, null, "icons must be a non-empty array");
  } else {
    const seen = new Set();
    icons.forEach((icon, i) => {
      const label = `icons[${i}]`;
      if (!icon || typeof icon !== "object") {
        report.fail("M04", file, null, `${label} is not an object`);
        return;
      }
      if (typeof icon.name !== "string" || !KEBAB.test(icon.name)) {
        report.fail("M04", file, null, `${label}.name ${JSON.stringify(icon.name)} is not kebab-case`);
      } else if (seen.has(icon.name)) {
        report.fail("M04", file, null, `${label}.name "${icon.name}" is declared twice`);
      } else {
        seen.add(icon.name);
      }
      if (!Array.isArray(icon.parts) || icon.parts.length === 0) {
        report.fail("M04", file, null, `${label}.parts must name the drawing parts`);
      }
      if (typeof icon.animates !== "boolean") {
        report.fail("M04", file, null, `${label}.animates must be true or false`);
      }
      const p = icon.provenance;
      if (!p || typeof p !== "object") {
        report.fail("M05", file, null, `${label}.provenance is missing`);
        return;
      }
      const kinds = ["drawn-here", "library", "brand"];
      if (!kinds.includes(p.kind)) {
        report.fail("M05", file, null, `${label}.provenance.kind ${JSON.stringify(p.kind)} is not one of ${kinds.join(", ")}`);
        return;
      }
      if (p.kind === "library" || p.kind === "brand") {
        for (const key of p.kind === "library" ? ["name", "version", "licence", "url"] : ["owner", "licence"]) {
          if (typeof p[key] !== "string" || p[key].trim() === "") {
            report.fail("M05", file, null, `${label}.provenance.${key} is required for kind "${p.kind}"`);
          }
        }
      }
    });
    if (icons.length) report.ok("M04");
  }
}

// ---------------------------------------------------------------------------
// SVG rules
// ---------------------------------------------------------------------------

const FORBIDDEN = ["image", "text", "tspan", "textPath", "foreignObject", "script", "style", "mask", "filter"];

function readSvg(file, report) {
  let src;
  try {
    src = readFileSync(file, "utf8");
  } catch (err) {
    report.fail("S01", file, null, `cannot read: ${err.message}`);
    return null;
  }
  if (src.charCodeAt(0) === 0xfeff) report.fail("S01", file, 1, "file starts with a UTF-8 BOM");
  const root = parseXml(src, report, file);
  const svg = root.children.find((n) => n.tag === "svg");
  if (!svg) {
    report.fail("S01", file, 1, "no <svg> root element");
    return null;
  }
  return { root, svg, file, src };
}

function svgRoot(el, name) {
  let node = el;
  while (node && node.tag !== "svg") node = node.parent;
  return node;
}

function checkSvgShape(doc, m, report, expectedWidth) {
  const { svg, file } = doc;
  const size = num(m.grid.size);
  const inset = num(m.grid.liveInset);
  const snap = num(m.grid.snap);
  const tol = num(m.stroke.tolerance);
  const width = expectedWidth ?? num(m.stroke.width);

  const vb = (svg.attrs.viewBox ?? "").trim().split(/[\s,]+/).map(Number);
  if (vb.length !== 4 || vb[0] !== 0 || vb[1] !== 0 || vb[2] !== size || vb[3] !== size) {
    report.fail("M03", file, svg.line, `viewBox "${svg.attrs.viewBox}" must be "0 0 ${size} ${size}"`);
  } else report.ok("M03");

  for (const key of ["width", "height"]) {
    if (svg.attrs[key] !== undefined && num(svg.attrs[key]) !== size) {
      report.fail("S01", file, svg.line, `${key}="${svg.attrs[key]}" contradicts the ${size} grid; omit it and let the viewBox scale`);
    }
  }

  for (const key of ["fill", "stroke"]) {
    if (svg.attrs[key] !== undefined && !paintTokenOk(svg.attrs[key])) {
      report.fail("S03", file, svg.line, `root ${key}="${svg.attrs[key]}" is a hard-coded paint; use currentColor, none or var(--token)`);
    }
  }

  walk(svg, (n) => {
    if (FORBIDDEN.includes(n.tag)) {
      report.fail("S02", file, n.line, `<${n.tag}> is not icon geometry; emoji, raster and CSS belong outside the set`);
    }
    if (n.tag === "use") {
      const href = n.attrs.href ?? n.attrs["xlink:href"] ?? "";
      if (!href.startsWith("#")) report.fail("S02", file, n.line, `<use href="${href}"> references external content`);
    }
    for (const key of Object.keys(n.attrs)) {
      if (/^on/i.test(key)) report.fail("S02", file, n.line, `event handler attribute ${key} in an icon file`);
      if (key === "style") {
        const v = n.attrs.style;
        if (/#[0-9a-f]{3,8}\b/i.test(v) || /rgb\(|hsl\(/i.test(v)) {
          report.fail("S03", file, n.line, `style="${v}" hard-codes a colour; paint must come from currentColor or a token`);
        }
      }
      if ((key === "fill" || key === "stroke") && !paintTokenOk(n.attrs[key])) {
        report.fail("S03", file, n.line, `${key}="${n.attrs[key]}" is a hard-coded paint; use currentColor, none or var(--token)`);
      }
    }
  });

  // paint defaults: an icon with no fill anywhere inherits black
  const rootFill = inherit(svg, "fill");
  if (rootFill.value === undefined) {
    report.fail("S03", file, svg.line, "no fill is set on the root; SVG defaults to black, so this icon ignores currentColor");
  }

  const geom = byTag(svg, GEOMETRY_TAGS);
  for (const el of geom) {
    const d = describe(el);
    const effStroke = inherit(el, "stroke-width");
    const sw = effStroke.value === undefined ? 1 : num(effStroke.value);
    if (sw === null) {
      report.fail("S04", file, el.line, `stroke-width="${effStroke.value}" is not a number`);
    } else if (width !== null && Math.abs(sw - width) > tol) {
      report.fail(
        "S04",
        file,
        el.line,
        `effective stroke-width ${sw} differs from the declared ${width} by more than ${tol}`,
      );
    }
    const hasStroke = inherit(el, "stroke").value !== "none" && inherit(el, "stroke").value !== undefined;
    if (hasStroke) {
      for (const key of ["stroke-linecap", "stroke-linejoin"]) {
        const eff = inherit(el, key);
        const want = key === "stroke-linecap" ? m.stroke.linecap : m.stroke.linejoin;
        if (eff.value !== want) {
          report.fail("S05", file, el.line, `${key} is ${JSON.stringify(eff.value ?? "(default)")}, the set declares "${want}"`);
        }
      }
    }
    if (el.tag === "path") {
      const shape = el.attrs["data-shape"];
      const allowed = ["arc", "polyline", "closed", "freehand"];
      if (!shape) {
        report.fail("S11", file, el.line, "path without data-shape; classify it as arc|polyline|closed|freehand");
      } else if (!allowed.includes(shape)) {
        report.fail("S11", file, el.line, `data-shape="${shape}" is not one of ${allowed.join(", ")}`);
      } else if (shape === "freehand" && (el.attrs["data-why"] ?? "").trim().length < 20) {
        report.fail("S11", file, el.line, "a freehand path needs data-why (at least 20 characters) saying why no primitive fits");
      }
    }
    if (snap !== null) {
      const check = el.tag === "path" ? parsePath(el.attrs.d ?? "").endpoints : d.coords;
      for (const pt of check) {
        for (const [axis, value] of [["x", pt.x], ["y", pt.y]]) {
          if (Math.abs(value / snap - Math.round(value / snap)) > 1e-6) {
            report.fail("S06", file, el.line, `${axis}=${value} is off the ${snap} snap grid (${el.tag})`);
            break;
          }
        }
      }
    }
    if (inset !== null && size !== null) {
      for (const pt of d.coords) {
        if (pt.x < inset - 1e-6 || pt.y < inset - 1e-6 || pt.x > size - inset + 1e-6 || pt.y > size - inset + 1e-6) {
          report.fail(
            "S07",
            file,
            el.line,
            `coordinate (${fmt(pt.x)}, ${fmt(pt.y)}) is outside the live area ${inset}..${size - inset}`,
          );
          break;
        }
      }
    }
    if ((el.tag === "rect") && (el.attrs.rx !== undefined || el.attrs.ry !== undefined)) {
      const radii = (m.radius?.values ?? []).map(Number);
      const rx = num(el.attrs.rx ?? el.attrs.ry);
      const ry = num(el.attrs.ry);
      for (const r of [rx, ry]) {
        if (r !== null && !radii.includes(r)) {
          report.fail("S08", file, el.line, `corner radius ${r} is not in the declared family [${radii.join(", ")}]`);
        }
      }
    }
  }
  return geom;
}

// parts: top-level <g id> children of <svg>
function readParts(doc, report) {
  const { svg, file } = doc;
  const parts = new Map();
  for (const child of svg.children) {
    if (["title", "desc", "metadata", "defs"].includes(child.tag)) continue;
    if (child.tag !== "g") {
      report.fail("S09", file, child.line, `<${child.tag}> sits outside a named part; every drawing element belongs to a <g id="...">`);
      continue;
    }
    const id = child.attrs.id;
    if (!id) {
      report.fail("S09", file, child.line, "a <g> without an id cannot be animated, cited or diffed");
      continue;
    }
    if (parts.has(id)) {
      report.fail("S10", file, child.line, `duplicate part id "${id}"`);
      continue;
    }
    parts.set(id, child);
  }
  return parts;
}

function partSignature(group) {
  const entries = [];
  walk(group, (n) => {
    if (GEOMETRY_TAGS.includes(n.tag)) entries.push(describe(n));
  });
  return entries;
}

// ---------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------

function validateMotion(m, setDir, report, sourceParts) {
  const file = join(setDir, "motion.json");
  const animating = (m.icons ?? []).filter((i) => i.animates === true);
  if (animating.length === 0) {
    if (existsSync(file)) report.warn("MO1", file, null, "motion.json exists but no icon is marked as animating");
    return;
  }
  if (!existsSync(file)) {
    report.fail("MO1", file, null, `${animating.length} icon(s) animate but motion.json is missing`);
    return;
  }
  let motion;
  try {
    motion = JSON.parse(readFileSync(file, "utf8"));
  } catch (err) {
    report.fail("MO1", file, null, `motion.json is not valid JSON: ${err.message}`);
    return;
  }
  report.ok("MO1");
  scanPlaceholders(motion, "motion", report, file);
  const entries = motion.icons ?? motion;
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) {
    report.fail("MO1", file, null, "motion.json must map icon name -> motion entry");
    return;
  }
  const signatures = new Map();
  const becauses = new Map();
  for (const icon of animating) {
    const e = entries[icon.name];
    if (!e) {
      report.fail("MO1", file, null, `${icon.name} animates but has no entry in motion.json`);
      continue;
    }
    const duration = num(e.durationMs);
    if (duration === null || duration < BOUNDS.durationMin || duration > BOUNDS.durationMax) {
      report.fail("MO2", file, null, `${icon.name}: durationMs ${e.durationMs} outside ${BOUNDS.durationMin}-${BOUNDS.durationMax}ms`);
    }
    const partCount = Array.isArray(e.parts) ? e.parts.length : 0;
    const stagger = num(e.staggerMs) ?? 0;
    if (partCount >= 2 && (stagger < BOUNDS.staggerMin || stagger > BOUNDS.staggerMax)) {
      report.fail("MO2", file, null, `${icon.name}: staggerMs ${stagger} outside ${BOUNDS.staggerMin}-${BOUNDS.staggerMax}ms with ${partCount} parts`);
    }
    if (partCount < 2 && stagger !== 0) {
      report.fail("MO2", file, null, `${icon.name}: staggerMs must be 0 with fewer than two animated parts`);
    }
    if (!MOTION_KINDS.includes(e.motion)) {
      report.fail("MO3", file, null, `${icon.name}: motion ${JSON.stringify(e.motion)} is not one of ${MOTION_KINDS.join(", ")}`);
    }
    if (!TRIGGERS.includes(e.trigger)) {
      report.fail("MO3", file, null, `${icon.name}: trigger ${JSON.stringify(e.trigger)} is not one of ${TRIGGERS.join(", ")}`);
    }
    if (e.reducedMotion !== "final-pose") {
      report.fail("MO3", file, null, `${icon.name}: reducedMotion must be "final-pose", found ${JSON.stringify(e.reducedMotion)}`);
    }
    const parts = Array.isArray(e.parts) ? e.parts : [];
    if (parts.length === 0) report.fail("MO4", file, null, `${icon.name}: parts must name what moves`);
    const declared = new Set(icon.parts ?? []);
    for (const p of parts) {
      if (!declared.has(p)) report.fail("MO4", file, null, `${icon.name}: animated part "${p}" is not a declared part`);
      else if (sourceParts && sourceParts[icon.name] && !sourceParts[icon.name].has(p)) {
        report.fail("MO4", file, null, `${icon.name}: animated part "${p}" does not exist in source.svg`);
      }
    }
    if (typeof e.because !== "string" || e.because.trim().length < 20) {
      report.fail("MO5", file, null, `${icon.name}: "because" must state what the thing does, in at least 20 characters`);
    } else if (becauses.has(e.because.trim())) {
      report.fail("MO5", file, null, `${icon.name}: "because" is identical to ${becauses.get(e.because.trim())} - the motion was copied, not authored`);
    } else {
      becauses.set(e.because.trim(), icon.name);
    }
    if (["swing", "pop"].includes(e.motion)) {
      const pivot = typeof e.pivot === "string" ? e.pivot.split(",").map(Number) : null;
      const size = num(m.grid.size);
      if (!pivot || pivot.length !== 2 || pivot.some((v) => Number.isNaN(v))) {
        report.fail("MO7", file, null, `${icon.name}: motion "${e.motion}" needs pivot "x,y"`);
      } else {
        const inset = num(m.grid.liveInset);
        for (const v of pivot) {
          if (v < inset || v > size - inset) report.fail("MO7", file, null, `${icon.name}: pivot ${v} outside the live area`);
        }
        const snap = num(m.grid.snap);
        if (snap && pivot.some((v) => Math.abs(v / snap - Math.round(v / snap)) > 1e-6)) {
          report.fail("MO7", file, null, `${icon.name}: pivot ${e.pivot} is off the ${snap} snap grid`);
        }
      }
    }
    const sig = `${e.motion}|${[...parts].sort().join(",")}`;
    if (signatures.has(sig)) {
      report.fail("MO6", file, null, `${icon.name} and ${signatures.get(sig)} share choreography "${sig}" - the same wiggle applied twice`);
    } else {
      signatures.set(sig, icon.name);
    }
  }
  if (signatures.size > 0) report.ok("MO6");
}

// ---------------------------------------------------------------------------
// Contact sheet
// ---------------------------------------------------------------------------

function checkSheet(path, m, report) {
  if (!existsSync(path)) {
    report.fail("H01", path, null, "contact sheet is missing; the row at 16/24/48 is the only way to see the set");
    return;
  }
  const html = readFileSync(path, "utf8");
  const samples = [];
  const re = /<span\b[^>]*\bdata-sample\b[^>]*>/g;
  let mm;
  while ((mm = re.exec(html)) !== null) {
    const tag = mm[0];
    const get = (name) => (tag.match(new RegExp(`data-${name}="([^"]*)"`)) ?? [])[1];
    samples.push({ icon: get("icon"), treatment: get("treatment"), size: get("size"), theme: get("theme") });
  }
  const seen = new Set(samples.map((s) => `${s.icon}|${s.treatment}|${s.size}|${s.theme}`));
  let missing = 0;
  for (const icon of m.icons ?? []) {
    for (const treatment of TREATMENTS) {
      for (const size of SHEET_SIZES) {
        for (const theme of THEMES) {
          const key = `${icon.name}|${treatment}|${size}|${theme}`;
          if (!seen.has(key)) {
            missing++;
            if (missing <= 8) report.fail("H01", path, null, `contact sheet does not show ${key}`);
          }
        }
      }
    }
  }
  if (missing > 8) report.fail("H01", path, null, `contact sheet is missing ${missing} of ${(m.icons ?? []).length * TREATMENTS.length * SHEET_SIZES.length * THEMES.length} samples`);
  if (missing === 0) report.ok("H01");
}

// ---------------------------------------------------------------------------
// Renders
// ---------------------------------------------------------------------------

function checkRenders(setDir, shotsDir, m, report) {
  const icons = m.icons ?? [];
  const sizes = (m.sizes ?? []).filter((s) => Number.isInteger(s));
  const coverage = new Map();
  for (const icon of icons) {
    for (const treatment of TREATMENTS) {
      for (const size of sizes) {
        const file = join(shotsDir, `${icon.name}.${treatment}@${size}.png`);
        const rel = relative(setDir, file) || file;
        if (!existsSync(file)) {
          report.fail("R01", rel, null, `missing render; the icon was never seen at ${size}px`);
          continue;
        }
        const buf = readFileSync(file);
        const png = decodePng(buf);
        if (!png.ok) {
          report.fail("R01", rel, null, `render is not a usable PNG: ${png.reason}`);
          continue;
        }
        if (png.width !== size || png.height !== size) {
          report.fail("R01", rel, null, `render is ${png.width}x${png.height}, expected ${size}x${size}`);
          continue;
        }
        if (png.coverage < BOUNDS.inkMin) {
          report.fail("R02", rel, null, `only ${(png.coverage * 100).toFixed(1)}% of the pixels carry ink - the icon has vanished at ${size}px`);
        } else if (png.coverage > BOUNDS.inkMax) {
          report.fail("R02", rel, null, `${(png.coverage * 100).toFixed(1)}% ink coverage at ${size}px - this reads as a blob, not an icon`);
        }
        if (size === 24 && treatment === "outline") coverage.set(icon.name, png.coverage);
      }
    }
  }
  if (coverage.size === icons.length && coverage.size > 1) {
    const values = [...coverage.values()];
    const lo = Math.min(...values);
    const hi = Math.max(...values);
    const ratio = lo > 0 ? hi / lo : Infinity;
    const allowed = num(m.render?.coverageRatio);
    if (allowed !== null) {
      if (ratio > allowed) {
        report.fail(
          "R03",
          null,
          null,
          `ink coverage varies ${ratio.toFixed(2)}x across the set (${lo.toFixed(3)}..${hi.toFixed(3)}), declared limit ${allowed} - one icon is visually heavier than its neighbours`,
        );
      } else report.ok("R03");
    }
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = { setDir: null, mode: "drawn", shotsDir: null, shots: true, sheet: null, json: false };
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode") opts.mode = argv[++i];
    else if (a === "--shots") opts.shotsDir = argv[++i];
    else if (a === "--no-shots") opts.shots = false;
    else if (a === "--sheet") opts.sheet = argv[++i];
    else if (a === "--json") opts.json = true;
    else if (a === "-h" || a === "--help") opts.help = true;
    else if (a.startsWith("--")) throw new Error(`unknown option ${a}`);
    else rest.push(a);
  }
  opts.setDir = rest[0] ? resolve(rest[0]) : null;
  if (opts.mode !== "drawn" && opts.mode !== "library") throw new Error(`--mode must be drawn or library`);
  return opts;
}

function usage() {
  return [
    "usage: node scripts/check-icon-set.mjs <set-dir> [--mode drawn|library] [--shots <dir>] [--no-shots] [--sheet <file>] [--json]",
    "",
    "exit 0 = every checked rule holds; exit 1 = a rule failed; exit 2 = the set could not be read.",
  ].join("\n");
}

export function checkIconSet(setDir, opts = {}) {
  const report = new Report();
  const mode = opts.mode ?? "drawn";
  const m = loadManifest(setDir, report);
  if (!m) return { report, manifest: null };
  validateManifest(m, report, join(setDir, "icon-set.json"));

  const icons = Array.isArray(m.icons) ? m.icons : [];
  const libraryKinds = new Set();
  const sourceParts = {};

  for (const icon of icons) {
    if (typeof icon?.name !== "string" || !KEBAB.test(icon.name)) continue;
    const prov = icon.provenance ?? {};
    if (prov.kind === "library") libraryKinds.add(prov.name);
    if (mode !== "drawn") continue; // a library baseline: its geometry is not ours to police
    const dir = join(setDir, "icons", icon.name);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) {
      report.fail("M04", relative(setDir, dir), null, `icon directory for "${icon.name}" is missing`);
      continue;
    }
    if (prov.kind === "brand") {
      const brandFile = join(dir, "brand.svg");
      if (!existsSync(brandFile)) {
        report.fail("M05", relative(setDir, brandFile), null, `brand icon "${icon.name}" needs brand.svg - the owner's artwork, not a redraw`);
      }
      continue;
    }
    if (prov.kind !== "drawn-here") continue;
    const srcFile = join(dir, "source.svg");
    {
      if (!existsSync(srcFile)) {
        report.fail("M05", relative(setDir, srcFile), null, `"${icon.name}" is drawn-here but has no source.svg - the single drawing is the evidence`);
        continue;
      }
      const doc = readSvg(srcFile, report);
      if (!doc) continue;
      checkSvgShape(doc, m, report);
      const parts = readParts(doc, report);
      sourceParts[icon.name] = parts;
      const declared = new Set(icon.parts ?? []);
      for (const id of parts.keys()) {
        if (!declared.has(id)) report.fail("S09", relative(setDir, srcFile), parts.get(id).line, `part "${id}" is drawn but not declared in icon-set.json`);
      }
      for (const id of declared) {
        if (!parts.has(id)) report.fail("S09", relative(setDir, srcFile), null, `declared part "${id}" is not drawn in source.svg`);
      }
      const count = parts.size;
      if (icon.animates === true && (count < 2 || count > 8)) {
        report.fail("S09", relative(setDir, srcFile), null, `${count} named parts; an animated icon needs 2-8 so motion has anatomy`);
      }
      const sigs = new Map([...parts.entries()].map(([id, g]) => [id, partSignature(g).map((d) => d.sig)]));
      for (const treatment of TREATMENTS) {
        const tfile = join(dir, `${treatment}.svg`);
        const trel = relative(setDir, tfile);
        if (!existsSync(tfile)) {
          report.fail("T01", trel, null, `treatment "${treatment}" is missing`);
          continue;
        }
        const tdoc = readSvg(tfile, report);
        if (!tdoc) continue;
        const monoWidth = num(m.stroke.monoWidth) ?? num(m.stroke.width) + 0.5;
        checkSvgShape(tdoc, m, report, treatment === "mono" ? monoWidth : undefined);
        const tparts = readParts(tdoc, report);
        // paint policy per treatment
        const rootFill = inherit(tdoc.svg, "fill").value;
        const rootStroke = inherit(tdoc.svg, "stroke").value;
        if (treatment !== "solid") {
          if (rootFill !== "none") report.fail("T05", trel, tdoc.svg.line, `root fill must be "none" for ${treatment}, found ${JSON.stringify(rootFill ?? "(unset)")}`);
          if (rootStroke !== "currentColor") {
            report.fail("T05", trel, tdoc.svg.line, `root stroke must be "currentColor" for ${treatment}, found ${JSON.stringify(rootStroke ?? "(unset)")}`);
          }
        }
        for (const [id, group] of tparts) {
          if (id.endsWith("--tint")) continue; // tint passes are checked below
          const sig = partSignature(group).map((d) => d.sig);
          const want = sigs.get(id);
          if (!want) {
            report.fail("S09", trel, group.line, `part "${id}" does not exist in source.svg`);
            continue;
          }
          const tint = tparts.get(`${id}--tint`);
          if (treatment === "duotone") {
            const closedSigs = partSignature(sourceParts[icon.name].get(id))
              .filter((d) => d.closed)
              .map((d) => d.sig);
            if (closedSigs.length > 0) {
              if (!tint) {
                report.fail("T03", trel, group.line, `duotone part "${id}" has no tint pass ("${id}--tint")`);
              } else {
                const tintSig = partSignature(tint).map((d) => d.sig);
                if (JSON.stringify(tintSig) !== JSON.stringify(closedSigs)) {
                  report.fail("T03", trel, tint.line, `tint pass for "${id}" is not the closed footprint of the source drawing`);
                }
                const op = num(tint.attrs["fill-opacity"]);
                if (op === null || op < 0.1 || op > 0.4) {
                  report.fail("T03", trel, tint.line, `tint fill-opacity ${tint.attrs["fill-opacity"]} outside 0.1..0.4`);
                }
                if (tint.attrs.fill !== "currentColor") {
                  report.fail("T03", trel, tint.line, `tint fill must be currentColor, found ${JSON.stringify(tint.attrs.fill)}`);
                }
              }
            } else if (tint) {
              report.fail("T03", trel, tint.line, `part "${id}" has no closed geometry, so it cannot carry a tint`);
            }
          } else if (tint) {
            report.fail("T03", trel, tint.line, `tint pass present in ${treatment}; only duotone has a tint`);
          }
          if (JSON.stringify(sig) !== JSON.stringify(want)) {
            report.fail(
              "T02",
              trel,
              group.line,
              `part "${id}" geometry differs from source.svg - the treatment was redrawn, not derived`,
            );
            report.fail(
              "T02",
              trel,
              group.line,
              `source: ${want.join(" | ")} ; ${treatment}: ${sig.join(" | ")}`,
            );
          }
        }
        for (const id of tparts.keys()) {
          if (id.endsWith("--tint")) continue;
          if (!sigs.has(id)) report.fail("S09", trel, null, `part "${id}" is not in source.svg`);
        }
        if (treatment === "solid") {
          for (const el of byTag(tdoc.svg, GEOMETRY_TAGS)) {
            const d = describe(el);
            if (!d.closed) continue;
            const fill = inherit(el, "fill").value;
            if (fill === "none") {
              report.fail("T04", trel, el.line, `closed ${el.tag} is not filled in solid; the footprint carries the weight`);
            }
            if (el.tag === "path" && (parsePath(el.attrs.d ?? "").subpaths ?? 0) >= 2) {
              const rule = inherit(el, "fill-rule").value;
              if (rule !== "evenodd") {
                report.fail("T04", trel, el.line, `multi-subpath solid path without fill-rule="evenodd" - the punched hole fills as a block`);
              }
            }
          }
        }
      }
      // extra treatment files
      try {
        for (const entry of readdirSync(dir)) {
          const match = /^([a-z]+)\.svg$/.exec(entry);
          if (match && !TREATMENTS.includes(match[1]) && match[1] !== "source") {
            report.fail("T06", relative(setDir, join(dir, entry)), null, `undeclared treatment "${match[1]}" - four treatments, or the set has two drawing systems`);
          }
        }
      } catch {
        /* directory listing failure is already reported above */
      }
    }
  }

  if (mode === "library") {
    const drawn = icons.filter((i) => i.provenance?.kind === "drawn-here");
    if (drawn.length) {
      report.fail(
        "M05",
        null,
        null,
        `${drawn.map((i) => i.name).join(", ")} are drawn-here in a library-mode set; a library baseline is one family or it is not a family`,
      );
    }
    for (const icon of icons) {
      if (icon.provenance?.kind === "library" && icon.animates === undefined) {
        report.warn("M05", null, null, `${icon.name} does not declare whether it animates`);
      }
    }
  }

  if (mode === "drawn") {
    const mixed = icons.filter((i) => i.provenance?.kind === "library").length;
    const own = icons.filter((i) => i.provenance?.kind === "drawn-here").length;
    if (mixed && own) {
      report.fail("M05", null, null, `${own} icon(s) drawn here and ${mixed} from a library in one set - the mixed-family defect`);
    }
  }
  if (libraryKinds.size > 1) {
    report.fail("M05", null, null, `icons come from ${libraryKinds.size} different libraries (${[...libraryKinds].join(", ")}); one family only`);
  }

  validateMotion(m, setDir, report, sourceParts);

  if (opts.shots !== false && mode === "drawn") {
    const shotsDir = opts.shotsDir ? resolve(opts.shotsDir) : join(setDir, "renders");
    if (!existsSync(shotsDir)) {
      report.fail("R01", relative(setDir, shotsDir) || shotsDir, null, "renders directory is missing; run the render step before claiming done");
    } else {
      checkRenders(setDir, shotsDir, m, report);
    }
  }
  if (opts.shots !== false && mode === "library") {
    report.warn("R01", null, null, "library mode: render rules are not applied; the vendored art's geometry belongs to the library, not to this set");
  }
  if (opts.sheet) checkSheet(resolve(opts.sheet), m, report);

  return { report, manifest: m };
}

function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`check-icon-set: ${err.message}\n${usage()}`);
    process.exit(2);
  }
  if (opts.help || !opts.setDir) {
    console.log(usage());
    process.exit(opts.help ? 0 : 2);
  }
  if (!existsSync(opts.setDir) || !statSync(opts.setDir).isDirectory()) {
    console.error(`check-icon-set: ${opts.setDir} is not a directory`);
    process.exit(2);
  }
  const { report } = checkIconSet(opts.setDir, opts);
  const fails = report.fails;
  const warns = report.warns;
  if (opts.json) {
    console.log(JSON.stringify({ ok: fails.length === 0, failCount: fails.length, warnCount: warns.length, findings: report.findings, checkedRules: [...new Set(report.checked)] }, null, 2));
  } else {
    for (const f of report.findings) {
      const where = f.file ? `${f.file}${f.line ? `:${f.line}` : ""}` : "(set)";
      console.log(`${f.level === "fail" ? "FAIL" : "WARN"} ${f.rule.padEnd(4)} ${where}  ${f.message}`);
    }
    console.log("");
    console.log(`${fails.length} failed rule(s), ${warns.length} warning(s) across ${new Set(report.checked).size} passing rule group(s).`);
    console.log("NOT CHECKABLE HERE: optical centre, beauty at 16px, semantic fit. Those are seen on the contact sheet, not proved.");
  }
  process.exit(fails.length === 0 ? 0 : 1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
