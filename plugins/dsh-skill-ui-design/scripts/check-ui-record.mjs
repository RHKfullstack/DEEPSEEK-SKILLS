#!/usr/bin/env node
/**
 * check-ui-record.mjs - the ui-design gate.
 *
 * Usage:
 *   node scripts/check-ui-record.mjs <ui-record.json> [--json] [--quiet]
 *   node scripts/check-ui-record.mjs --rubric
 *   node scripts/check-ui-record.mjs --help
 *
 * Exit codes: 0 pass - 1 fail - 2 blocked by a stop condition - 3 usage or IO error.
 *
 * What it does with its authority:
 *   - validates the record's schema, vocabulary and internal consistency;
 *   - reads the record's real tokens file and proves the declared colours live there;
 *   - computes WCAG contrast from the declared pairs (no browser involved);
 *   - walks sourceScan.roots and scans the real stylesheets/markup for raw colours,
 *     off-scale px, outline:none, confirm/alert/prompt, a native <select>, a
 *     date/time/color/range/file input with no styled field, emoji-as-icon, lorem,
 *     outline-card repetition and border+shadow containers;
 *   - opens the screenshot files and parses the PNG bytes (IHDR dimensions, IDAT
 *     pixels via zlib) to prove each shot is the declared size and is not blank;
 *   - finds each declared state probe and each tap-target measurement in the source.
 *
 * What it cannot do: render the page, judge hierarchy, alignment or taste. See the
 * "What it cannot prove" section of SKILL.md. A pass is not a verdict on taste.
 */

import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, dirname, resolve, extname } from "node:path";
import { inflateSync } from "node:zlib";

const EXIT = { PASS: 0, FAIL: 1, BLOCKED: 2, USAGE: 3 };

/* ------------------------------------------------------------------ */
/* vocabularies                                                        */
/* ------------------------------------------------------------------ */

const SURFACE_DIRECTIONS = ["tinted", "elevation", "hairline", "borderless", "editorial"];

// The eight rows a reference must be read with (SKILL.md "Reading any reference").
const BORROW_ROWS = ["measure", "surfaces", "weight", "first-visual", "type", "bands", "signature", "restraint"];

const SIGNATURE_KINDS = ["type-pairing", "accent-role", "grid-break", "icon-family", "owned-surface"];

// Words that describe a feeling instead of an observation. A borrow, a signature
// statement, a decision or a critique item built on one of these is not evidence.
const VIBE_WORDS = [
  "premium", "modern", "clean", "sleek", "beautiful", "professional", "polished",
  "elegant", "aesthetic", "stunning", "gorgeous", "fresh", "vibrant", "nice",
  "good-looking", "looks good", "looks great", "looks clean", "feels", "vibe",
  "airy", "minimal-ish", "apple-like", "stripe-like", "high-end", "world-class",
  "best practice", "user-friendly", "delightful",
];

const PLACEHOLDER_RE = /\b(todo|tbd|fixme)\b|\blorem ipsum\b|\bjohn doe\b/i;

// The class a native picker carries when the field around it is designed. `field-control`
// is the name the controls contract freezes for the styled field in the webapp-build
// starter (ChoiceField renders class="field-control choice-trigger"). A project that names
// its own class passes too, but only when a scanned stylesheet's rule for that class draws
// the field itself - a rule that sets colour or type alone restyles the text, not the field.
const STYLED_FIELD_CLASSES = new Set(["field-control", "choice-trigger"]);

// Native input types the platform owns: a calendar, a clock, a colour picker, a slider and
// the file dialog. The product owns the field around them, not the picker itself.
const PLATFORM_PICKER_TYPES = new Set(["date", "time", "color", "range", "file"]);

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".next", ".nuxt", "coverage",
  ".work", "vendor", ".cache", ".turbo", ".svelte-kit", "out", "tmp",
]);

const SOURCE_EXT = new Set([
  ".css", ".scss", ".sass", ".less", ".js", ".jsx", ".mjs", ".cjs", ".ts",
  ".tsx", ".vue", ".svelte", ".astro", ".html", ".htm", ".php",
]);

const STYLE_EXT = new Set([".css", ".scss", ".sass", ".less"]);

// State matrix by component kind. A control is a link/segment/toggle, an action is a
// button, a field is an input, a surface is a table/list/dashboard region.
const STATE_MATRIX = {
  action: ["default", "hover", "active", "focus-visible", "disabled", "loading"],
  control: ["default", "hover", "active", "focus-visible", "disabled"],
  field: ["default", "hover", "focus-visible", "disabled", "error"],
  surface: ["default", "loading", "empty", "error"],
};

// The judgement rubric. `source: "gate"` items are computed and cross-checked against
// the record's verdict; `source: "you"` items are assertions the gate can only audit
// for the shape of their evidence.
const RUBRIC = [
  { id: "tokens-only", source: "gate", required: true, question: "Every colour, size and space resolves to a token; no raw hex or off-scale px in the source." },
  { id: "one-surface-language", source: "you", required: true, question: "One of the five directions is visible on every container - no outline-card repetition." },
  { id: "signature-decision", source: "you", required: true, question: "Cover the logo: is there one thing a competitor would not accidentally copy?" },
  { id: "cover-test", source: "you", required: true, question: "Could this screen be any product? If yes, it has no direction." },
  { id: "type-hierarchy", source: "gate", required: true, question: "At most four sizes, hierarchy ratio >= 1.5, readable at a squint." },
  { id: "contrast", source: "gate", required: true, question: "Computed ratios: 4.5 body, 3.0 large text and any control boundary that identifies the control." },
  { id: "state-coverage", source: "gate", required: true, question: "Every component ships every state its kind owes, and the page has empty/loading/error." },
  { id: "keyboard-order", source: "you", required: true, question: "Tab order follows reading order; every focusable element shows a focus ring." },
  { id: "rhythm", source: "you", required: true, question: "Section breathing room >= 24px and one spacing scale, not gap:4px everywhere." },
  { id: "mobile-390", source: "you", required: true, question: "At 390px: no horizontal scroll, tap targets >= 44px, nothing clipped." },
  { id: "one-primary-action", source: "you", required: true, question: "Exactly one primary action per view; secondary actions are quiet." },
  { id: "real-content", source: "gate", required: true, question: "No lorem ipsum, no John Doe, no fake $1,234.56 in a demo meant to look finished." },
  { id: "platform-controls", source: "gate", required: true, question: "No confirm()/alert()/prompt(), no native <select>, and no date/time/color/range/file input outside a styled field." },
  { id: "dark-mode", source: "you", required: false, question: "Dark mode is re-derived from tokens, never inverted." },
];

const RUBRIC_BY_ID = new Map(RUBRIC.map((r) => [r.id, r]));
// Cross-checked against the gate's own computation.
const COMPUTED_ITEMS = RUBRIC.filter((r) => r.source === "gate").map((r) => r.id);
// These cannot be waved through as "accepted fail": they are the reason this skill exists.
const CORE_ITEMS = ["one-surface-language", "signature-decision", "cover-test"];

/* ------------------------------------------------------------------ */
/* result collection                                                   */
/* ------------------------------------------------------------------ */

const checks = [];
const computed = {};

function add(id, status, title, detail = "", fix = "", hits = []) {
  // A string here is a caller mistake, not a finding: coerce so a report can never
  // crash because one fail() passed its fix text in the hits slot.
  const list = Array.isArray(hits) ? hits : [];
  checks.push({ id, status, title, detail, fix, hits: list });
  return status !== "fail";
}
const pass = (id, title, detail = "") => add(id, "pass", title, detail);
const fail = (id, title, detail, fix = "", hits = []) => add(id, "fail", title, detail, fix, hits);
const warn = (id, title, detail, fix = "", hits = []) => add(id, "warn", title, detail, fix, hits);

const failed = () => checks.filter((c) => c.status === "fail");
const warned = () => checks.filter((c) => c.status === "warn");

/* ------------------------------------------------------------------ */
/* small utilities                                                     */
/* ------------------------------------------------------------------ */

function isStr(v) {
  return typeof v === "string" && v.trim().length > 0;
}
function nonEmptyArray(v) {
  return Array.isArray(v) && v.length > 0;
}
function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function hasVibe(s) {
  if (!isStr(s)) return null;
  const low = s.toLowerCase();
  return VIBE_WORDS.find((w) => low.includes(w)) || null;
}
function near(a, b, tol = 0.011) {
  return Math.abs(Number(a) - Number(b)) <= tol;
}
function memberOf(value, scale) {
  const n = num(value);
  if (n === null) return false;
  return scale.some((s) => near(n, s));
}
function lineAt(text, index) {
  let line = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text[i] === "\n") line++;
  return line;
}
function hit(file, line, text) {
  return { file, line, text: String(text).trim().slice(0, 160) };
}

// Every class token a class/className attribute carries in a chunk of markup, including the
// JSX forms {className="a b"} and {`a ${b}`}. Template placeholders are dropped: a class the
// source cannot name is a class the gate cannot prove.
const CLASS_ATTR_RE = /\bclass(?:Name)?\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*["'`]([^"'`]*)["'`]\s*\}|\{\s*`([^`]*)`\s*\})/g;
function classTokens(text) {
  const out = new Set();
  CLASS_ATTR_RE.lastIndex = 0;
  let m;
  while ((m = CLASS_ATTR_RE.exec(String(text)))) {
    const value = m[1] || m[2] || m[3] || m[4] || "";
    for (const token of value.split(/\s+/)) if (/^[A-Za-z][\w-]*$/.test(token)) out.add(token);
  }
  return [...out];
}

const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

// The opening tag that actually encloses `index`, found by walking the tags before it with a
// stack: the nearest preceding tag is a sibling, not a parent, so it cannot be the wrapper.
function enclosingTag(markup, index) {
  const re = /<(\/?)([A-Za-z][\w.:-]*)((?:[^<>]|=>)*?)(\/?)>/g;
  const stack = [];
  let m;
  while ((m = re.exec(markup))) {
    if (m.index >= index) break;
    const name = m[2].toLowerCase();
    if (m[1] === "/") {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].name === name) {
          stack.length = i;
          break;
        }
      }
    } else if (m[4] !== "/" && !VOID_TAGS.has(name)) {
      stack.push({ name, tag: m[0] });
    }
  }
  return stack.length ? stack[stack.length - 1].tag : null;
}

// A CSS rule draws the field when it sets the control's own boundary: a border, a fill, a size,
// the platform appearance. Colour and type alone restyle the text, not the control, so a utility or
// typography class - `.hint-text { color: ...; font-size: ... }` - never proves a picker is designed.
const FIELD_BOUNDARY_PROPS = /^(?:border(?:-(?:top|right|bottom|left|block|inline)(?:-(?:width|style|color))?)?|background(?:-color|-image)?|padding(?:-[a-z]+)?|height|min-height|width|min-width|appearance|box-shadow)$/;
const NO_FIELD_DRAWING = /^(?:0|none|transparent|inherit|initial|unset|revert)$/i;

function drawsField(block) {
  return declsOf(block).some((d) => FIELD_BOUNDARY_PROPS.test(d.prop) && !NO_FIELD_DRAWING.test(d.value));
}

const SELECTOR_CLASS_RE = /\.(-?[A-Za-z_][\w-]*)/g;
function selectorClasses(selector) {
  const out = [];
  SELECTOR_CLASS_RE.lastIndex = 0;
  let m;
  while ((m = SELECTOR_CLASS_RE.exec(selector))) out.push(m[1]);
  return out;
}

// An element selector, not a class that merely ends in `-input`: the boundary must name <input>.
const INPUT_SELECTOR_RE = /(?:^|[\s,>+~(])input(?![\w-])/i;

// What the scanned stylesheets prove about a field: every class token they define, the classes whose
// own rule draws the field, whether a bare `input` rule draws it, and the wrapper classes whose rule
// styles an input inside them (".field input { ... }").
function styledClassSet(files) {
  const out = { field: new Set(), tag: false, wrapsField: new Set() };
  for (const f of files) {
    if (!STYLE_EXT.has(extname(f.abs).toLowerCase())) continue;
    const css = f.text.replace(/\/\*[\s\S]*?\*\//g, "");
    const blockRe = /([^{}]+)\{([^{}]*)\}/g;
    let m;
    while ((m = blockRe.exec(css))) {
      const selector = m[1].trim();
      if (!drawsField(m[2])) continue;
      const classes = selectorClasses(selector);
      for (const c of classes) out.field.add(c);
      if (!INPUT_SELECTOR_RE.test(selector)) continue;
      if (/^\s*(?:\*|input)\b[^,]*$/i.test(selector)) out.tag = true;
      for (const c of classes) out.wrapsField.add(c);
    }
  }
  return out;
}
function fmtHits(hits, limit = 8) {
  const arr = Array.isArray(hits) ? hits : [];
  const shown = arr.slice(0, limit).map((h) => `${h.file}:${h.line}  ${h.text}`);
  if (arr.length > limit) shown.push(`... and ${arr.length - limit} more`);
  return shown;
}

/* ------------------------------------------------------------------ */
/* PNG: parse real bytes, no image library                             */
/* ------------------------------------------------------------------ */

function parsePng(buf) {
  const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 33) throw new Error("file is too small to contain a PNG");
  for (let i = 0; i < 8; i++) if (buf[i] !== SIG[i]) throw new Error("not a PNG (bad signature)");

  let off = 8;
  let width = 0;
  let height = 0;
  let depth = 0;
  let ctype = -1;
  let interlace = 0;
  let plte = null;
  const idat = [];
  let sawIhdr = false;

  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString("ascii", off + 4, off + 8);
    if (off + 12 + len > buf.length) throw new Error(`truncated ${type} chunk`);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") {
      if (len < 13) throw new Error("IHDR is too short");
      sawIhdr = true;
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8];
      ctype = data[9];
      if (data[10] !== 0) throw new Error("unknown PNG compression method");
      if (data[12] !== 0) throw new Error("interlaced PNG is not supported - export a non-interlaced screenshot");
      interlace = data[12];
    } else if (type === "PLTE") {
      plte = data;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      break;
    }
    off += 12 + len;
  }

  if (!sawIhdr) throw new Error("no IHDR chunk");
  if (!width || !height) throw new Error("zero-sized image");
  if (depth !== 8 && depth !== 16) throw new Error(`unsupported bit depth ${depth}`);
  if (!idat.length) throw new Error("no IDAT data");

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[ctype];
  if (!channels) throw new Error(`unsupported colour type ${ctype}`);
  if (ctype === 3 && !plte) throw new Error("indexed PNG without a palette");

  const bytesPerSample = depth === 16 ? 2 : 1;
  const bpp = channels * bytesPerSample;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const expected = (stride + 1) * height;
  if (raw.length < expected) throw new Error(`image data is short (${raw.length} of ${expected} bytes)`);

  const out = Buffer.alloc(stride * height);
  let prev = Buffer.alloc(stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const line = raw.subarray(rowStart + 1, rowStart + 1 + stride);
    const cur = Buffer.alloc(stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev[x];
      const c = x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      if (filter === 1) v = (v + a) & 255;
      else if (filter === 2) v = (v + b) & 255;
      else if (filter === 3) v = (v + ((a + b) >> 1)) & 255;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
        v = (v + pred) & 255;
      } else if (filter !== 0) {
        throw new Error(`bad filter type ${filter} on row ${y}`);
      }
      cur[x] = v;
    }
    cur.copy(out, y * stride);
    prev = cur;
  }

  // Sample a bounded number of pixels and count distinct colours.
  const total = width * height;
  const target = 160000;
  const step = Math.max(1, Math.floor(Math.sqrt(total / target)));
  const colours = new Map();
  let samples = 0;
  const cap = 4096;

  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const o = y * stride + x * bpp;
      let r;
      let g;
      let b;
      if (ctype === 0 || ctype === 4) {
        r = g = b = out[o];
      } else if (ctype === 3) {
        const idx = out[o] * 3;
        r = plte[idx];
        g = plte[idx + 1];
        b = plte[idx + 2];
      } else {
        r = out[o];
        g = out[o + 1];
        b = out[o + 2];
      }
      const key = (r << 16) | (g << 8) | b;
      if (colours.size < cap || colours.has(key)) colours.set(key, (colours.get(key) || 0) + 1);
      samples++;
    }
  }

  let top = 0;
  for (const n of colours.values()) if (n > top) top = n;

  return {
    width,
    height,
    bitDepth: depth,
    colourType: ctype,
    interlace,
    samples,
    distinct: colours.size >= cap ? `${cap}+` : colours.size,
    distinctIsCapped: colours.size >= cap,
    topShare: samples ? top / samples : 1,
    bytes: buf.length,
  };
}

/* ------------------------------------------------------------------ */
/* source walking and scanning                                         */
/* ------------------------------------------------------------------ */

function globToRe(glob) {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".");
  return new RegExp(`^${esc}$`);
}

function walk(rootAbs, skip) {
  const files = [];
  const stack = [rootAbs];
  const seen = new Set();
  while (stack.length) {
    const dir = stack.pop();
    const real = resolve(dir);
    if (seen.has(real)) continue;
    seen.add(real);
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!skip.has(e.name.toLowerCase())) stack.push(p);
      } else if (e.isFile() && SOURCE_EXT.has(extname(e.name).toLowerCase())) {
        files.push(p);
      }
    }
  }
  return files.sort();
}

function declsOf(block) {
  return block
    .split(";")
    .map((d) => d.trim())
    .filter(Boolean)
    .map((d) => {
      const i = d.indexOf(":");
      if (i < 0) return null;
      return { prop: d.slice(0, i).trim().toLowerCase(), value: d.slice(i + 1).trim() };
    })
    .filter(Boolean);
}

function pxNumbers(value) {
  const out = [];
  const re = /(-?\d*\.?\d+)\s*px/g;
  let m;
  while ((m = re.exec(value))) out.push(Number(m[1]));
  return out;
}

// Comments are prose, not markup: blank block and line comments at the same length so a note about
// a tag is never a hit and every line number still points at the original file. A `//` inside a URL
// or quoted attribute is not a line comment, so the character before it may not be a colon, a
// quote or a backslash, and `^` catches one at the start of a line.
function blankComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (c) => " ".repeat(c.length))
    .replace(/(^|[^:\\/"'`])\/\/[^\n]*/gm, (m, before) => before + " ".repeat(m.length - before.length));
}

// The browser's own control chrome. A dropdown is a designed listbox, so a <select> - written as a
// tag or built with createElement("select") - is the defect itself; a date/time/color/range/file
// input is a platform affordance and only passes when the field around it is designed. The pickers
// are classified after the walk, because proving a class is styled needs every stylesheet read.
function scanPlatformControls(entry, result) {
  const { rel, text } = entry;
  if (/\b(tests?|spec|__tests__)\//.test(rel)) return;
  const markup = blankComments(text);
  const lineText = (at) => text.split("\n")[lineAt(text, at) - 1] || "";
  let m;

  const dlgRe = /\b(confirm|alert|prompt)\s*\(/g;
  while ((m = dlgRe.exec(text))) {
    const ch = text[m.index - 1] || "";
    const before = text.slice(Math.max(0, m.index - 14), m.index);
    if (/[\w$]/.test(ch)) continue; // part of a longer identifier, e.g. sweetalert(
    if (ch === "." && !/\b(window|globalThis|self|top|parent)\s*\.\s*$/.test(before)) continue;
    result.nativeDialog.push(hit(rel, lineAt(text, m.index), lineText(m.index)));
  }

  const selectRe = /<select\b/gi;
  while ((m = selectRe.exec(markup))) result.nativeSelect.push(hit(rel, lineAt(text, m.index), lineText(m.index)));

  const createdRe = /\bcreateElement\s*\(\s*(["'`])select\1/gi;
  while ((m = createdRe.exec(markup))) result.nativeSelect.push(hit(rel, lineAt(text, m.index), lineText(m.index)));

  const pickerRe = /<input\b[^>]*?\btype\s*=\s*(?:"([A-Za-z]+)"|'([A-Za-z]+)'|\{\s*["']([A-Za-z]+)["']\s*\})[^>]*>/gi;
  while ((m = pickerRe.exec(markup))) {
    const kind = String(m[1] || m[2] || m[3] || "").toLowerCase();
    if (!PLATFORM_PICKER_TYPES.has(kind)) continue;
    const line = lineAt(text, m.index);
    // the input's own classes decide; the enclosing tag is the wrapper the contract talks about
    const wrapper = enclosingTag(markup, m.index);
    result.nativeControlCandidates.push({
      ...hit(rel, line, text.split("\n")[line - 1] || m[0]),
      kind,
      classes: classTokens(m[0]),
      wrapperClasses: wrapper ? classTokens(wrapper) : [],
    });
  }
}

function scanSources(ctx) {
  const roots = Array.isArray(ctx.scanCfg.roots) ? ctx.scanCfg.roots : ["."];
  const allow = (Array.isArray(ctx.scanCfg.allow) ? ctx.scanCfg.allow : []).map(globToRe);
  const skip = new Set(SKIP_DIRS);
  for (const s of Array.isArray(ctx.scanCfg.skip) ? ctx.scanCfg.skip : []) skip.add(String(s).toLowerCase());
  const tokenFiles = new Set(
    (Array.isArray(ctx.scanCfg.tokenFiles) ? ctx.scanCfg.tokenFiles : [])
      .map((t) => resolve(ctx.dir, t)),
  );

  const result = {
    files: [],
    hex: [],
    colourFn: [],
    fontSizeOff: [],
    radiusOff: [],
    spacingOff: [],
    outlineNone: [],
    nativeDialog: [],
    nativeSelect: [],
    nativeControl: [],
    nativeControlCandidates: [],
    emoji: [],
    fakeContent: [],
    outlineCards: [],
    borderShadow: [],
    invert: [],
    fontFamilies: new Set(),
    rootsMissing: [],
    // source files the record's own skip/allow lists kept out of the token scan; the
    // platform-controls scan reads them anyway, because that scan may not be told not to look
    hiddenSource: [],
  };

  const rootsAbs = roots.map((r) => resolve(ctx.dir, r));
  for (const r of rootsAbs) if (!existsSync(r)) result.rootsMissing.push(r);

  const collected = [];
  const controlCollected = [];
  for (const r of rootsAbs) {
    if (!existsSync(r)) continue;
    if (statSync(r).isDirectory()) {
      collected.push(...walk(r, skip));
      controlCollected.push(...walk(r, SKIP_DIRS));
    } else if (SOURCE_EXT.has(extname(r).toLowerCase())) {
      collected.push(r);
      controlCollected.push(r);
    }
  }

  const typeScale = Array.isArray(ctx.record?.system?.typeScale) ? ctx.record.system.typeScale : [];
  const spacing = Array.isArray(ctx.record?.system?.spacingScale) ? ctx.record.system.spacingScale : [];
  const radii = Array.isArray(ctx.record?.system?.radii) ? ctx.record.system.radii : [];
  const SPACING_ALLOW = [0, 1, 2, 3]; // hairlines, focus rings and press translation

  for (const abs of collected) {
    let text;
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const rel = abs.startsWith(ctx.dir) ? abs.slice(ctx.dir.length + 1).replace(/\\/g, "/") : abs.replace(/\\/g, "/");
    if (allow.some((re) => re.test(rel) || re.test(rel.split("/").pop()))) continue;
    const isToken = tokenFiles.has(resolve(abs));
    result.files.push({ rel, abs, text });
    ctx.fileIndex.set(rel, text);
    ctx.fileIndex.set(rel.split("/").pop(), text);

    if (isToken) continue; // the token file is where raw values are allowed to live

    // raw colour literals
    const hexRe = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/g;
    let m;
    while ((m = hexRe.exec(text))) {
      const before = text.slice(Math.max(0, m.index - 12), m.index);
      if (/href\s*=\s*["']?$/i.test(before) || /url\(\s*$/i.test(before)) continue;
      result.hex.push(hit(rel, lineAt(text, m.index), text.split("\n")[lineAt(text, m.index) - 1] || m[0]));
    }
    const fnRe = /\b(rgba?|hsla?|oklch|oklab|lch|lab)\s*\(/gi;
    while ((m = fnRe.exec(text))) {
      result.colourFn.push(hit(rel, lineAt(text, m.index), text.split("\n")[lineAt(text, m.index) - 1] || m[0]));
    }

    // off-scale font-size / radius / spacing
    const fsRe = /\bfont-size\s*:\s*(-?\d*\.?\d+)px/g;
    while ((m = fsRe.exec(text))) {
      const v = Number(m[1]);
      if (!memberOf(v, typeScale)) result.fontSizeOff.push({ ...hit(rel, lineAt(text, m.index), m[0]), value: v });
    }
    const brRe = /\bborder-radius\s*:\s*([^;}]+)/g;
    while ((m = brRe.exec(text))) {
      for (const v of pxNumbers(m[1])) {
        if (!memberOf(v, radii)) result.radiusOff.push({ ...hit(rel, lineAt(text, m.index), m[0]), value: v });
      }
    }
    const spRe = /\b(padding|padding-top|padding-right|padding-bottom|padding-left|margin|margin-top|margin-right|margin-bottom|margin-left|gap|row-gap|column-gap|inset)\s*:\s*([^;}]+)/g;
    while ((m = spRe.exec(text))) {
      for (const v of pxNumbers(m[2])) {
        const ok = memberOf(Math.abs(v), spacing) || SPACING_ALLOW.includes(Math.abs(v));
        if (!ok) result.spacingOff.push({ ...hit(rel, lineAt(text, m.index), m[0]), value: v });
      }
    }

    // outline: none must be paired with a focus-visible replacement somewhere in the file
    const onRe = /\boutline\s*:\s*(none|0)\b/g;
    while ((m = onRe.exec(text))) {
      if (!/:focus(-visible)?\b/.test(text)) {
        result.outlineNone.push(hit(rel, lineAt(text, m.index), m[0]));
      }
    }

    // emoji standing in for an icon
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/gu;
    while ((m = emojiRe.exec(text))) {
      result.emoji.push(hit(rel, lineAt(text, m.index), text.split("\n")[lineAt(text, m.index) - 1] || m[0]));
    }

    // placeholder content
    const fakeRe = /\blorem ipsum\b|\bjohn doe\b|\bjane doe\b|\$1,234\.56/gi;
    while ((m = fakeRe.exec(text))) {
      result.fakeContent.push(hit(rel, lineAt(text, m.index), text.split("\n")[lineAt(text, m.index) - 1] || m[0]));
    }

    // dark mode must never be an inversion
    const invRe = /\bfilter\s*:\s*invert\s*\(/g;
    while ((m = invRe.exec(text))) result.invert.push(hit(rel, lineAt(text, m.index), m[0]));

    // font families
    const ffRe = /\bfont-family\s*:\s*([^;}]+)/g;
    while ((m = ffRe.exec(text))) {
      const v = m[1].trim();
      if (!/^(inherit|initial|unset|revert)$/i.test(v)) result.fontFamilies.add(v);
    }

    // CSS block analysis: the outline-card default and border+shadow containers.
    // Block comments are blanked to the same length so a selector never swallows one
    // and every line number still points at the original file.
    if (STYLE_EXT.has(extname(abs).toLowerCase())) {
      const view = text.replace(/\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length));
      const blockRe = /([^{}]+)\{([^{}]*)\}/g;
      while ((m = blockRe.exec(view))) {
        const selector = m[1].trim().replace(/\s+/g, " ").slice(-120);
        const decls = declsOf(m[2]);
        if (!decls.length) continue;
        let borderWidth = 0;
        let hasBorder = false;
        let hasRadius = false;
        let hasBackground = false;
        let hasShadow = false;
        for (const d of decls) {
          const isBorderProp = d.prop === "border" || (d.prop.startsWith("border-") && !d.prop.startsWith("border-radius"));
          if (isBorderProp) {
            hasBorder = true;
            if (/^(0|none|hidden)$/i.test(d.value)) borderWidth = Math.max(borderWidth, 0);
            else {
              const nums = pxNumbers(d.value);
              borderWidth = Math.max(borderWidth, nums.length ? nums[0] : 1);
            }
          }
          if (d.prop.startsWith("border-radius")) hasRadius = true;
          if (d.prop === "background" || d.prop === "background-color" || d.prop === "background-image") hasBackground = true;
          if (d.prop === "box-shadow" && !/^none$/i.test(d.value)) hasShadow = true;
        }
        const line = lineAt(text, m.index);
        const isFocus = /:focus/.test(selector) || /::/.test(selector);
        if (!isFocus && borderWidth > 0 && hasRadius && hasBackground) {
          result.outlineCards.push({ ...hit(rel, line, selector), selector });
        }
        if (!isFocus && borderWidth > 0 && hasShadow) {
          result.borderShadow.push({ ...hit(rel, line, selector), selector });
        }
      }
    }
  }

  // The platform-controls scan ignores the record's skip and allow lists: a folder the record hides
  // from the token scan is exactly where a native <select> or a confirm() would ship unseen.
  const readIds = new Set(result.files.map((f) => resolve(f.abs)));
  for (const abs of controlCollected) {
    if (readIds.has(resolve(abs))) continue;
    let text;
    try {
      text = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const rel = abs.startsWith(ctx.dir) ? abs.slice(ctx.dir.length + 1).replace(/\\/g, "/") : abs.replace(/\\/g, "/");
    result.hiddenSource.push({ rel, abs, text });
  }
  for (const entry of [...result.files, ...result.hiddenSource]) scanPlatformControls(entry, result);

  // A native picker passes only when the field itself is designed: the input carries the contract's
  // class, or a class whose own rule draws the field, or a rule targets the input's tag, or its
  // wrapper's rule draws the input inside it (".field input { ... }"). A bare utility or typography
  // class - one that only sets colour or type - does not count.
  const styled = styledClassSet([...result.files, ...result.hiddenSource]);
  for (const cand of result.nativeControlCandidates) {
    const named = cand.classes;
    const contract = named.find((c) => STYLED_FIELD_CLASSES.has(c));
    const own = named.find((c) => styled.field.has(c));
    const wrapper = cand.wrapperClasses.find((c) => styled.wrapsField.has(c));
    const proven = contract || own || wrapper || styled.tag;
    if (proven) continue;
    const why = named.length
      ? `type="${cand.kind}" carries no class that draws the field (${named.slice(0, 3).join(" ")})`
      : `type="${cand.kind}" has no class at all and no rule styles the input`;
    result.nativeControl.push({ file: cand.file, line: cand.line, text: `${cand.kind}: ${why}` });
  }

  return result;
}

/* ------------------------------------------------------------------ */
/* token file                                                          */
/* ------------------------------------------------------------------ */

function normHex(v) {
  if (typeof v !== "string") return null;
  let s = v.trim().toLowerCase();
  if (!s.startsWith("#")) return null;
  s = s.slice(1);
  if (s.length === 3) s = s.split("").map((c) => c + c).join("");
  else if (s.length === 4) s = s.slice(0, 3).split("").map((c) => c + c).join("");
  if (s.length !== 6 && s.length !== 8) return null;
  if (!/^[0-9a-f]+$/.test(s)) return null;
  return `#${s}`;
}
function hexToRgb(h) {
  const s = h.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
}
function luminance(rgb) {
  const f = (c) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}
function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}
function loadTokens(abs) {
  const text = readFileSync(abs, "utf8");
  const map = new Map();
  const values = []; // every declaration, including the dark block: a Map would drop
  const re = /--([a-z0-9-]+)\s*:\s*([^;]+);/gi; // the light value under the same key
  let m;
  while ((m = re.exec(text))) {
    const value = m[2].trim();
    map.set(m[1].toLowerCase(), value);
    values.push(value);
  }
  return { text, map, values };
}

/* ------------------------------------------------------------------ */
/* record helpers                                                      */
/* ------------------------------------------------------------------ */

function walkStrings(node, cb, path = "") {
  if (typeof node === "string") cb(node, path);
  else if (Array.isArray(node)) node.forEach((v, i) => walkStrings(v, cb, `${path}[${i}]`));
  else if (node && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {
      if (k.startsWith("_")) continue;
      walkStrings(v, cb, path ? `${path}.${k}` : k);
    }
  }
}

function resolveFromRecord(dir, p) {
  if (!isStr(p)) return null;
  return resolve(dir, p);
}

function fileExists(abs) {
  try {
    return Boolean(abs) && existsSync(abs) && statSync(abs).isFile();
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* checks                                                              */
/* ------------------------------------------------------------------ */

function runChecks(ctx) {
  const { record, dir } = ctx;
  const sys = record.system || {};
  const screens = Array.isArray(record.screens) ? record.screens : [];

  /* ---- record shell ---- */
  if (record.recordVersion !== "1.0") {
    fail("record/version", "recordVersion must be \"1.0\"", `found ${JSON.stringify(record.recordVersion ?? null)} - copy templates/ui-record.json`, "");
  } else pass("record/version", "record version 1.0");

  if (!["complete", "blocked"].includes(record.status)) {
    fail("record/status", "status must be \"complete\" or \"blocked\"", `found ${JSON.stringify(record.status ?? null)}`, "set status to complete, or blocked with a stop condition");
  } else pass("record/status", `status ${record.status}`);

  const placeholders = [];
  walkStrings(record, (s, p) => {
    // evidence and reasons are audited by critique/evidence and critique/vibe; a
    // metric literally named "placeholder-strings" is not itself a placeholder.
    const segments = p.split(".");
    if (segments.some((seg) => /^(evidence|reason|metric|observation)/.test(seg))) return;
    if (p.includes("stopConditionsHit") || p.endsWith("blockedReason")) return;
    if (PLACEHOLDER_RE.test(s) || s.trim().toLowerCase() === "unknown") {
      placeholders.push({ file: "record", line: "-", text: `${p}: "${s.slice(0, 80)}"` });
    }
  });
  if (placeholders.length) {
    fail("record/placeholder", `${placeholders.length} placeholder or TODO value(s) in the record`,
      "every null is an unmade decision - answer it or declare the work blocked", "replace each value with the real decision", placeholders);
  } else pass("record/placeholder", "no TODO/unknown/lorem placeholders in the record");

  if (!isStr(record.page?.name)) fail("page/identity", "page.name is required", "", "name the screen set (e.g. \"Invoice list\")");
  else pass("page/identity", `page ${record.page.name}`);
  if (isStr(record.page?.date) && /^\d{4}-\d{2}-\d{2}$/.test(record.page.date)) pass("page/date", `dated ${record.page.date}`);
  else fail("page/date", "page.date must be an ISO date (YYYY-MM-DD)", "", "write the date the record was filled");

  /* ---- brief ---- */
  const briefKeys = ["audience", "primaryJob", "viewerMustNotice", "primaryAction", "successSignal"];
  const missingBrief = briefKeys.filter((k) => !isStr(record.brief?.[k]));
  if (missingBrief.length) {
    fail("brief/fields", `brief is missing ${missingBrief.join(", ")}`, "", "each field is one sentence; a page without a primary job is a mood board", "");
  } else pass("brief/fields", "brief complete");
  const briefVibes = briefKeys.map((k) => [k, hasVibe(record.brief?.[k])]).filter(([, v]) => v);
  if (briefVibes.length) {
    fail("brief/vibe", "brief uses a feeling instead of a fact", briefVibes.map(([k, v]) => `${k}: "${v}"`).join("; "), "name the audience, the job, the notice, the action and the signal");
  } else pass("brief/vibe", "brief is specific, no feeling words");
  if (record.brief?.singlePrimaryJob === true) pass("brief/single-job", "one primary job");
  else fail("brief/single-job", "brief.singlePrimaryJob must be true", "", "two primary jobs is stop condition S1 - split the page or pick one");

  /* ---- references ---- */
  const refs = Array.isArray(record.references) ? record.references : [];
  if (!refs.length) {
    fail("references/present", "at least one reference is required", "", "a reference you can name is the difference between matching a rhythm and inventing one");
  } else {
    pass("references/present", `${refs.length} reference(s)`);
    const badSource = refs.filter((r) => !isStr(r.source));
    if (badSource.length) fail("references/source", `${badSource.length} reference(s) with no source`, "", "name the product, screenshot or URL");
    else pass("references/source", "every reference names its source");

    const badBorrow = [];
    const vibeBorrow = [];
    for (const r of refs) {
      const borrow = Array.isArray(r.borrow) ? r.borrow : [];
      if (!borrow.length) badBorrow.push({ file: "record", line: "-", text: `reference ${isStr(r.source) ? `"${r.source}"` : "(no source)"} borrows nothing` });
      for (const b of borrow) {
        if (!BORROW_ROWS.includes(String(b).toLowerCase())) badBorrow.push({ file: "record", line: "-", text: `borrow "${b}"` });
        const v = hasVibe(String(b));
        if (v) vibeBorrow.push({ file: "record", line: "-", text: `borrow "${b}" contains "${v}"` });
      }
      const nv = hasVibe(r.notBorrowing);
      if (nv) vibeBorrow.push({ file: "record", line: "-", text: `notBorrowing contains "${nv}"` });
    }
    if (badBorrow.length) {
      fail("references/borrow-row", `${badBorrow.length} borrow value(s) outside the eight reading rows`, `allowed: ${BORROW_ROWS.join(", ")}`, "say which row of the reference-reading table you took (measure, surfaces, weight, ...)", badBorrow);
    } else pass("references/borrow-row", "every borrow names a reading row");
    if (vibeBorrow.length) {
      fail("references/vibe", "a borrow is a feeling, not a decision", "", "\"premium\" is not borrowable - name the grid, the rhythm, the weight", vibeBorrow);
    } else pass("references/vibe", "no vibe adjectives in the references");
  }

  /* ---- system: tokens file and palette ---- */
  const tokensAbs = resolveFromRecord(dir, sys.tokensFile);
  let tokens = null;
  if (!isStr(sys.tokensFile)) {
    fail("system/tokens-file", "system.tokensFile is required", "", "point at the real token file (tokens.css, theme.css, tailwind config)");
  } else if (!fileExists(tokensAbs)) {
    fail("system/tokens-file-exists", `token file not found: ${sys.tokensFile}`, `resolved to ${tokensAbs}`, "create tokens.css first (SKILL 1.2) and point the record at it");
  } else {
    tokens = loadTokens(tokensAbs);
    pass("system/tokens-file-exists", `tokens: ${sys.tokensFile} (${tokens.map.size} custom properties)`);
  }

  const colourKeys = ["bg", "surface", "surface2", "border", "borderStrong", "text", "textMuted", "accent", "accentContrast"];
  const colour = sys.colour || {};
  const missingColour = colourKeys.filter((k) => !isStr(colour[k]));
  const badHex = colourKeys.filter((k) => isStr(colour[k]) && !normHex(colour[k]));
  if (missingColour.length) {
    fail("system/colour-roles", `colour roles missing: ${missingColour.join(", ")}`, "", "declare every role by hex; a role you never decided is a role someone else decided");
  } else pass("system/colour-roles", "all colour roles declared");
  if (badHex.length) fail("system/colour-format", `not hex: ${badHex.join(", ")}`, "", "write #rrggbb");
  else pass("system/colour-format", "colour roles are hex");

  if (tokens) {
    const tokenValues = tokens.values.map(normHex).filter(Boolean);
    const notInTokens = [];
    for (const k of colourKeys) {
      const h = normHex(colour[k]);
      if (h && !tokenValues.includes(h)) notInTokens.push({ file: sys.tokensFile, line: "-", text: `--${k}: ${h} is not declared in the token file` });
    }
    if (notInTokens.length) {
      fail("system/colour-in-tokens", `${notInTokens.length} colour(s) invented outside the token file`, "the record and the stylesheet disagree", "add the value to tokens.css and reference it with var(--role)", notInTokens);
    } else pass("system/colour-in-tokens", "every declared colour exists in the token file");

    const pale = [];
    for (const k of ["bg", "surface", "surface2", "border", "text", "textMuted"]) {
      const h = normHex(colour[k]);
      if (!h) continue;
      const [r, g, b] = hexToRgb(h);
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      const pure = h === "#000000" || h === "#ffffff";
      if (pure || spread === 0) pale.push({ file: sys.tokensFile, line: "-", text: `--${k}: ${h} ${pure ? "is pure black/white" : "is a pure grey"}` });
    }
    if (pale.length) {
      fail("system/tinted-neutrals", `${pale.length} neutral(s) are pure grey or pure black/white`, "pure greys are the cheapest neutral there is", "tint each neutral a few points toward the accent hue, then re-run", pale);
    } else pass("system/tinted-neutrals", "neutrals are tinted, not pure grey");
  }

  /* ---- contrast: computed, not asserted ---- */
  const pairs = Array.isArray(sys.contrastPairs) ? sys.contrastPairs : [];
  if (!pairs.length) {
    fail("system/contrast-pairs", "no contrastPairs declared", "", "declare at least text/bg as body and one large-text pair");
  } else {
    const required = { body: 4.5, large: 3.0, ui: 3.0 };
    const bad = [];
    const computedPairs = [];
    for (const p of pairs) {
      const fg = normHex(colour[p?.fg]);
      const bg = normHex(colour[p?.bg]);
      const cls = String(p?.sizeClass || "");
      if (!fg || !bg) {
        bad.push({ file: "record", line: "-", text: `${p?.fg} on ${p?.bg}: role is missing or not hex` });
        continue;
      }
      if (!(cls in required)) {
        bad.push({ file: "record", line: "-", text: `${p.fg}/${p.bg}: sizeClass "${cls}" is not body, large or ui` });
        continue;
      }
      if (fg.length !== 7 || bg.length !== 7) {
        bad.push({ file: "record", line: "-", text: `${p.fg}/${p.bg}: declare 6-digit colours so the ratio is computable` });
        continue;
      }
      const ratio = contrastRatio(hexToRgb(fg), hexToRgb(bg));
      computedPairs.push(`${p.fg} on ${p.bg} = ${ratio.toFixed(2)}:1 (${cls}, needs ${required[cls]})`);
      if (ratio + 1e-9 < required[cls]) {
        bad.push({ file: "record", line: "-", text: `${p.fg} ${fg} on ${p.bg} ${bg} = ${ratio.toFixed(2)}:1, needs ${required[cls]}:1` });
      }
    }
    ctx.contrastLines = computedPairs;
    if (bad.length) {
      fail("system/contrast", `${bad.length} contrast pair(s) below the WCAG floor`, "computed by the gate, not reported by the author", "darken the text or lighten the surface, then re-run", bad);
    } else pass("system/contrast", computedPairs.join("; "));
    computed.contrast = bad.length === 0;
  }

  /* ---- scales ---- */
  const typeScale = Array.isArray(sys.typeScale) ? sys.typeScale : [];
  const spacingScale = Array.isArray(sys.spacingScale) ? sys.spacingScale : [];
  const radii = Array.isArray(sys.radii) ? sys.radii : [];

  if (typeScale.length < 3) fail("system/type-scale", "typeScale needs at least three steps", "", "use templates/tokens.css as the starting scale");
  else if (!typeScale.every((v) => num(v) !== null && num(v) > 0)) fail("system/type-scale", "typeScale contains a non-number", "", "write numbers, not strings");
  else if (!typeScale.every((v, i) => i === 0 || num(v) > num(typeScale[i - 1]))) fail("system/type-scale", "typeScale is not ascending", JSON.stringify(typeScale), "sort it ascending");
  else pass("system/type-scale", `${typeScale.length} sizes: ${typeScale.join(", ")}`);

  if (spacingScale.length < 3) fail("system/spacing-scale", "spacingScale needs at least three steps", "", "start from 4 8 12 16 24 32 48 64 96");
  else if (!spacingScale.every((v) => num(v) !== null && num(v) % 4 === 0)) fail("system/spacing-scale", "spacingScale values must be multiples of 4", JSON.stringify(spacingScale), "a 5px step is not a scale, it is a guess");
  else pass("system/spacing-scale", `${spacingScale.length} steps, all multiples of 4`);

  if (!radii.length) fail("system/radii", "radii is empty", "", "declare the radius family you actually use (e.g. 6, 10, 16, 999)");
  else if (radii.filter((r) => num(r) < 100).length > 3) {
    // 999 is the pill, not a fourth step in the family: a control either has a radius or it is round.
    fail("system/radii", `${radii.filter((r) => num(r) < 100).length} corner radius values declared`, `max 3 below 100px: ${radii.join(", ")}`, "mixed radii read as unfinished - pick a family");
  } else pass("system/radii", `radius family: ${radii.join(", ")}`);

  /* ---- fonts ---- */
  const fonts = Array.isArray(sys.fonts) ? sys.fonts : [];
  if (!fonts.length) {
    fail("system/fonts", "system.fonts is empty", "", "declare each family and its role; the licence question gets asked once");
  } else if (fonts.length > 2) {
    fail("system/fonts-count", `${fonts.length} font families declared`, "three families is a rejection-list hit", "one text face and at most one display face");
  } else {
    const unlicensed = fonts.filter((f) => f?.licensed !== true);
    if (unlicensed.length) fail("system/fonts-licence", `${unlicensed.length} font(s) not marked licensed`, "", "a font you have not cleared is not shippable");
    else pass("system/fonts-licence", "families declared as licensed");
    if (tokens) {
      const missing = fonts.filter((f) => {
        const fam = String(f.family || "").split(",")[0].replace(/["']/g, "").trim();
        return fam && !tokens.text.includes(fam);
      });
      if (missing.length) {
        fail("system/fonts-in-tokens", `${missing.length} declared family not found in the token file`, missing.map((f) => String(f.family)).join(", "), "the record names a font the stylesheet does not load");
      } else pass("system/fonts-in-tokens", "every declared family appears in the token file");
    }
  }

  /* ---- surface language, signature, alternatives ---- */
  const sl = sys.surfaceLanguage || {};
  const choice = String(sl.choice || "").toLowerCase();
  if (!SURFACE_DIRECTIONS.includes(choice)) {
    fail("system/surface-language", `surface language "${sl.choice ?? "missing"}" is not one of the five directions`, `allowed: ${SURFACE_DIRECTIONS.join(", ")}`, "pick one direction and apply it to every container - a gradient is not a direction");
  } else pass("system/surface-language", `surface language: ${choice}`);
  if (!isStr(sl.howApplied)) fail("system/surface-language-applied", "surfaceLanguage.howApplied is empty", "", "say which token does the work (e.g. --surface-1/2/3, no border on content containers)");
  else if (hasVibe(sl.howApplied)) fail("system/surface-language-applied", `howApplied is a feeling ("${hasVibe(sl.howApplied)}")`, "", "name the token and the rule");
  else pass("system/surface-language-applied", sl.howApplied.slice(0, 90));

  if (sys.outlineCardDefault !== false) {
    fail("system/outline-card-claim", "outlineCardDefault must be false", `found ${JSON.stringify(sys.outlineCardDefault ?? null)}`, "the white card with a 1px neutral border and one radius is the default this skill exists to remove");
  } else pass("system/outline-card-claim", "record claims a non-default surface language");

  const sig = sys.signatureDecision || {};
  if (!SIGNATURE_KINDS.includes(String(sig.kind))) {
    fail("system/signature-kind", `signature kind "${sig.kind ?? "missing"}" is not one of ${SIGNATURE_KINDS.join(", ")}`, "", "a signature decision is a kind of decision, not an adjective");
  } else pass("system/signature-kind", `signature: ${sig.kind}`);
  const sigVibe = hasVibe(sig.statement);
  if (!isStr(sig.statement)) fail("system/signature-statement", "signatureDecision.statement is empty", "", "one sentence, specific to this product");
  else if (sigVibe) fail("system/signature-statement", "signature statement is a feeling", `"${sig.statement}" contains "${sigVibe}"`, "name what a competitor would not accidentally copy");
  else if (sig.statement.trim().length < 20) fail("system/signature-statement", "signature statement is too short to be a decision", sig.statement, "say what it is and where it shows");
  else pass("system/signature-statement", sig.statement.slice(0, 90));
  if (!isStr(sig.whereItShows)) fail("system/signature-where", "signatureDecision.whereItShows is empty", "", "name the screen and the element");
  else pass("system/signature-where", sig.whereItShows.slice(0, 90));

  const alts = Array.isArray(sys.rejectedAlternatives) ? sys.rejectedAlternatives : [];
  const badAlts = alts.filter((a) => !isStr(a?.option) || !isStr(a?.whyRejected) || hasVibe(a?.whyRejected));
  if (alts.length < 1) fail("system/rejected-alternatives", "at least one rejected alternative is required", "", "a decision with no rejected option was not a decision");
  else if (badAlts.length) fail("system/rejected-alternatives", `${badAlts.length} rejected alternative(s) incomplete or justified by a feeling`, "", "option + the concrete reason it lost");
  else pass("system/rejected-alternatives", `${alts.length} rejected alternative(s) with reasons`);

  if (["derived", "not-supported"].includes(String(sys.darkMode))) pass("system/dark-mode", `dark mode: ${sys.darkMode}`);
  else fail("system/dark-mode", "system.darkMode must be \"derived\" or \"not-supported\"", `found ${JSON.stringify(sys.darkMode ?? null)}`, "never invert - re-derive, or say the product does not support it");
  if (String(sys.darkMode) === "derived" && tokens && !/(prefers-color-scheme\s*:\s*dark|data-theme\s*=\s*["']?dark)/.test(tokens.text)) {
    fail("system/dark-mode-block", "darkMode is \"derived\" but the token file has no dark block", sys.tokensFile, "add @media (prefers-color-scheme: dark) with re-derived values");
  } else if (String(sys.darkMode) === "derived") pass("system/dark-mode-block", "dark block present in the token file");

  /* ---- screens ---- */
  if (!screens.length) {
    fail("screens/present", "no screens declared", "", "one screen object per surface you built");
  } else pass("screens/present", `${screens.length} screen(s)`);

  const shotFiles = new Set();
  const allStateIds = new Set();

  for (const [i, screen] of screens.entries()) {
    const label = isStr(screen?.id) ? screen.id : `screen[${i}]`;
    if (!isStr(screen?.id)) fail(`screen/${label}/id`, "screen.id is required", "", "give each screen a stable id");

    const srcFiles = Array.isArray(screen?.sourceFiles) ? screen.sourceFiles : [];
    const missingSrc = srcFiles.filter((f) => !fileExists(resolveFromRecord(dir, f)));
    if (!srcFiles.length) fail(`screen/${label}/source-files`, "sourceFiles is empty", "", "point at the stylesheet/markup this screen is built from");
    else if (missingSrc.length) fail(`screen/${label}/source-files`, `${missingSrc.length} source file(s) not found`, missingSrc.join(", "), "the record must point at real files");
    else pass(`screen/${label}/source-files`, `${srcFiles.length} source file(s)`);

    /* shots */
    const shots = Array.isArray(screen?.shots) ? screen.shots : [];
    const layouts = shots.map((s) => `${num(s?.viewport?.width)}x${num(s?.viewport?.height)}`);
    const needs = ["1440x900", "390x844"];
    const missingLayouts = needs.filter((n) => !layouts.includes(n));
    if (!shots.length) {
      fail(`screen/${label}/shots`, "no screenshots declared", "", "SKILL 6: 1440x900 and 390x844, saved under .work/<run>/raw/");
    } else if (missingLayouts.length) {
      fail(`screen/${label}/shots-missing`, `missing viewport(s): ${missingLayouts.join(", ")}`, `declared: ${layouts.join(", ")}`, "a desktop-only screenshot is half a review");
    } else pass(`screen/${label}/shots`, layouts.join(", "));

    for (const shot of shots) {
      const file = shot?.file;
      const vp = shot?.viewport || {};
      const dpr = num(shot?.dpr) ?? 1;
      const abs = resolveFromRecord(dir, file);
      const tag = `${label}/${String(file || "shot").split("/").pop()}`;
      if (!isStr(file)) {
        fail(`screen/${label}/shot-file`, "shot.file is empty", "", "screenshots live in the run sink raw/ directory");
        continue;
      }
      shotFiles.add(String(file));
      if (!fileExists(abs)) {
        fail(`shot/${tag}/exists`, `screenshot not found: ${file}`, `resolved to ${abs}`, "take the shot and pass an explicit output path under .work/<run>/raw/");
        continue;
      }
      let png;
      try {
        png = parsePng(readFileSync(abs));
      } catch (e) {
        fail(`shot/${tag}/png`, `not a readable PNG: ${e.message}`, file, "export a real PNG - a renamed JPEG is not a screenshot");
        continue;
      }
      if (!num(vp.width) || !num(vp.height)) {
        fail(`shot/${tag}/viewport`, "viewport width/height missing", "", "declare the CSS viewport the shot was taken at");
        continue;
      }
      const expectW = num(vp.width) * dpr;
      const expectH = num(vp.height) * dpr;
      if (png.width !== expectW || png.height !== expectH) {
        fail(`shot/${tag}/dimensions`, `PNG is ${png.width}x${png.height}, record claims ${vp.width}x${vp.height} at dpr ${dpr} (${expectW}x${expectH})`,
          file, "re-take at the declared viewport and dpr, or fix the record to say what was actually shot");
      } else pass(`shot/${tag}/dimensions`, `${png.width}x${png.height} PNG, ${(png.bytes / 1024).toFixed(0)}kB, ${png.distinct} colours`);

      if (png.distinctIsCapped ? false : Number(png.distinct) < 6 || png.topShare > 0.98) {
        fail(`shot/${tag}/not-blank`, `screenshot is effectively blank (${png.distinct} distinct colour(s), ${(png.topShare * 100).toFixed(1)}% one colour)`,
          file, "shoot the built page, not an empty document - a blank shot proves nothing");
      } else pass(`shot/${tag}/not-blank`, `${png.distinct} colours, largest area ${(png.topShare * 100).toFixed(1)}%`);
    }

    /* per-screen scales */
    const usedTypes = Array.isArray(screen?.typeSizesUsed) ? screen.typeSizesUsed.map(num).filter((v) => v !== null) : [];
    if (!usedTypes.length) {
      fail(`screen/${label}/type-sizes`, "typeSizesUsed is empty", "", "list every font size on the screen");
    } else {
      const off = usedTypes.filter((v) => !memberOf(v, typeScale));
      const distinct = [...new Set(usedTypes)].sort((a, b) => a - b);
      if (off.length) fail(`screen/${label}/type-sizes`, `${off.length} size(s) outside the declared scale`, off.join(", "), "either use the scale or declare the extra size in system.typeScale");
      else if (distinct.length > 4) fail(`screen/${label}/type-sizes`, `${distinct.length} distinct sizes on one screen`, distinct.join(", "), "at most 4 - collapse the hierarchy");
      else if (Math.min(...distinct) < 12) fail(`screen/${label}/type-sizes-min`, `smallest size is ${Math.min(...distinct)}px`, "", "captions below 12px are the rejection list");
      else if (Math.max(...distinct) / Math.min(...distinct) < 1.5) fail(`screen/${label}/type-hierarchy-ratio`, `hierarchy ratio ${(Math.max(...distinct) / Math.min(...distinct)).toFixed(2)} is flat`, distinct.join(", "), "if the biggest and smallest text are near each other there is no hierarchy");
      else pass(`screen/${label}/type-sizes`, `${distinct.length} sizes ${distinct.join("/")}, ratio ${(Math.max(...distinct) / Math.min(...distinct)).toFixed(2)}`);
      computed["type-hierarchy"] = (computed["type-hierarchy"] ?? true) && off.length === 0 && distinct.length <= 4 && Math.min(...distinct) >= 12 && Math.max(...distinct) / Math.min(...distinct) >= 1.5;
    }

    const usedSpacing = Array.isArray(screen?.spacingUsed) ? screen.spacingUsed.map(num).filter((v) => v !== null) : [];
    if (!usedSpacing.length) fail(`screen/${label}/spacing`, "spacingUsed is empty", "", "list the spacing values the screen uses");
    else {
      const off = usedSpacing.filter((v) => !memberOf(v, spacingScale));
      if (off.length) fail(`screen/${label}/spacing`, `${off.length} spacing value(s) outside the scale`, off.join(", "), "gaps and padding come from the scale only");
      else pass(`screen/${label}/spacing`, `${usedSpacing.length} values, all on the scale`);
    }
    const gapPx = num(screen?.sectionGapPx);
    if (gapPx === null) fail(`screen/${label}/section-gap`, "sectionGapPx is required", "", "measure the breathing room between sections");
    else if (gapPx < 24) fail(`screen/${label}/section-gap`, `section gap ${gapPx}px is cramped`, "", "24px+ between sections; gap:4px everywhere is the cheap tell");
    else pass(`screen/${label}/section-gap`, `section gap ${gapPx}px`);

    const usedRadii = Array.isArray(screen?.radiiUsed) ? screen.radiiUsed.map(num).filter((v) => v !== null) : [];
    if (!usedRadii.length) fail(`screen/${label}/radii`, "radiiUsed is empty", "", "list the radii the screen uses");
    else {
      const off = usedRadii.filter((v) => !memberOf(v, radii));
      const distinct = [...new Set(usedRadii)];
      if (off.length) fail(`screen/${label}/radii`, `${off.length} radius value(s) outside the family`, off.join(", "), "one family: controls at md, cards at lg");
      else if (distinct.filter((r) => r < 100).length > 3) fail(`screen/${label}/radii`, `${distinct.filter((r) => r < 100).length} corner radii on one screen`, distinct.join(", "), "mixed radii read as unfinished");
      else pass(`screen/${label}/radii`, `radii ${distinct.join("/")}`);
    }

    /* components and states */
    const comps = Array.isArray(screen?.components) ? screen.components : [];
    if (!comps.length) {
      fail(`screen/${label}/components`, "no components declared", "", "one entry per interactive element or data surface");
      continue;
    }
    const kinds = comps.map((c) => String(c?.kind));
    if (!kinds.includes("action")) fail(`screen/${label}/components-action`, "no component of kind \"action\"", "", "a page with no button has no primary action");
    if (screen?.dataSurface === true && !kinds.includes("surface")) {
      fail(`screen/${label}/components-surface`, "dataSurface is true but no component of kind \"surface\"", "", "declare the table/list/dashboard so its empty and error states are owed");
    }
    if (screen?.dataSurface === false && kinds.includes("surface")) {
      fail(`screen/${label}/components-surface`, "dataSurface is false but a surface component exists", "", "declare dataSurface true");
    }

    for (const c of comps) {
      const kind = String(c?.kind);
      const name = isStr(c?.name) ? c.name : `${kind}#${comps.indexOf(c)}`;
      if (!STATE_MATRIX[kind]) {
        fail(`screen/${label}/component/${name}/kind`, `unknown kind "${kind}"`, `allowed: ${Object.keys(STATE_MATRIX).join(", ")}`, "");
        continue;
      }
      if (!isStr(c?.probe)) fail(`screen/${label}/component/${name}/probe`, "component has no probe selector", "", "give the base selector so the gate can find it in the source");
      else if (!ctx.findProbe(c.probe)) {
        fail(`screen/${label}/component/${name}/probe-missing`, `selector not found in source: ${c.probe}`, "scanned from sourceScan.roots", "the record names a selector the stylesheet does not contain");
      } else pass(`screen/${label}/component/${name}/probe`, `${c.probe} found`);

      const declared = new Set((Array.isArray(c?.states) ? c.states : []).map((s) => String(s?.id)));
      const owed = STATE_MATRIX[kind];
      const missing = owed.filter((s) => !declared.has(s));
      const extra = [...declared].filter((s) => !owed.includes(s));
      const stateFix = {
        action: "a button with one state is 1/8 of a button",
        control: "a control with no focus state is unusable by keyboard",
        field: "a field with no error state hides the failure at the moment it matters",
        surface: "a data surface with no empty state looks broken the first time it is empty",
      }[kind];
      if (missing.length) {
        fail(`screen/${label}/component/${name}/states`, `${kind} "${name}" is missing ${missing.join(", ")}`, `owes: ${owed.join(", ")}`, stateFix);
      } else if (extra.length) {
        fail(`screen/${label}/component/${name}/states`, `${kind} "${name}" declares states its kind does not have: ${extra.join(", ")}`, "", "check the state matrix");
      } else pass(`screen/${label}/component/${name}/states`, `${owed.length} states`);

      for (const st of Array.isArray(c?.states) ? c.states : []) {
        allStateIds.add(String(st?.id));
        if (!isStr(st?.probe)) {
          fail(`screen/${label}/component/${name}/state/${st?.id}`, "state has no probe", "", "every state is proven by a selector or an attribute the source contains");
          continue;
        }
        const found = ctx.findProbe(st.probe);
        if (!found) {
          fail(`screen/${label}/component/${name}/state/${st?.id}/probe-missing`, `state probe not found: ${st.probe}`, "nothing in the source styles that state", "style the state, then quote its selector here");
        }
      }
    }

    /* tap targets: measured from the real stylesheet, not asserted */
    const minPx = Math.max(44, num(sys.tapTargetMinPx) ?? 44);
    const targets = Array.isArray(screen?.tapTargets) ? screen.tapTargets : [];
    if (!targets.length) {
      fail(`screen/${label}/tap-targets`, "no tap targets measured", "", "name each touch control and its selector; the gate reads min-width/min-height from the CSS");
    }
    for (const t of targets) {
      const el = isStr(t?.element) ? t.element : "target";
      const sel = isStr(t?.selector) ? t.selector : null;
      if (!sel) {
        fail(`screen/${label}/tap-target/${el}`, "no selector", "", "point at the control's CSS selector");
        continue;
      }
      const block = ctx.cssBlock(sel);
      if (!block) {
        fail(`screen/${label}/tap-target/${el}`, `selector not found in any stylesheet: ${sel}`, "", "the gate can only measure a rule it can read");
        continue;
      }
      const h = block.height;
      const w = block.width;
      if (h === null) {
        fail(`screen/${label}/tap-target/${el}`, `no height on ${sel}`, "", `give the control an explicit min-height: ${minPx}px so the target is measurable`);
      } else if (h < minPx) {
        fail(`screen/${label}/tap-target/${el}`, `${sel} is ${h}px tall`, `floor is ${minPx}px`, `raise min-height to ${minPx}px - thumbs are not pointers`);
      } else if (w !== null && w < minPx) {
        fail(`screen/${label}/tap-target/${el}`, `${sel} is ${w}px wide`, `floor is ${minPx}px`, `raise min-width to ${minPx}px`);
      } else {
        pass(`screen/${label}/tap-target/${el}`, `${sel} measured ${w ?? "auto"}x${h}px from the stylesheet`);
      }
    }
  }

  /* the page must render the unhappy paths somewhere */
  const needStates = ["loading", "empty", "error"];
  const missingGlobal = needStates.filter((s) => !allStateIds.has(s));
  const dataScreens = screens.filter((s) => s?.dataSurface === true);
  if (dataScreens.length && missingGlobal.length) {
    fail("states/unhappy-path", `page never declares ${missingGlobal.join(", ")}`, "the happy path with fake data is not a deliverable", "declare a surface component and give it loading/empty/error");
  } else if (screens.length) pass("states/unhappy-path", dataScreens.length ? "loading, empty and error are declared" : "no data surface declared (dataSurface: false)");
  const stateChecks = checks.filter((c) => c.id.includes("/component/") && (c.id.endsWith("/states") || c.id.includes("/state/")));
  computed["state-coverage"] = stateChecks.length > 0 && stateChecks.every((c) => c.status === "pass");

  /* ---- source scan findings ---- */
  const scan = ctx.scan;
  if (scan.rootsMissing.length) {
    fail("source/roots", `${scan.rootsMissing.length} scan root(s) do not exist`, scan.rootsMissing.join(", "), "point sourceScan.roots at the directory that holds the UI code");
  } else pass("source/roots", `${scan.files.length} source file(s) scanned`);

  if (!scan.files.length) {
    fail("source/empty", "no source files were scanned", "", "the gate cannot prove token usage against an empty scan");
  }

  const hexHits = [...scan.hex, ...scan.colourFn];
  if (hexHits.length) {
    fail("source/hardcoded-colour", `${hexHits.length} colour literal(s) outside the token file`, "the record claims tokens; the source disagrees", "move each value into tokens.css as a role and use var(--role)", hexHits);
  } else if (scan.files.length) pass("source/hardcoded-colour", "no raw hex or colour functions outside the token file");
  computed["tokens-only"] = hexHits.length === 0;

  const offScale = [
    ...scan.fontSizeOff.map((h) => ({ ...h, kind: "font-size" })),
    ...scan.radiusOff.map((h) => ({ ...h, kind: "border-radius" })),
    ...scan.spacingOff.map((h) => ({ ...h, kind: "spacing" })),
  ];
  if (offScale.length) {
    fail("source/off-scale", `${offScale.length} value(s) outside the declared scales`, "13px and 18px are guesses, not rhythm", "use the nearest scale step or add it to the scale and say why", offScale);
  } else if (scan.files.length) pass("source/off-scale", "every font size, radius and space is a scale member");

  if (scan.outlineNone.length) {
    fail("source/outline-none", `${scan.outlineNone.length} outline:none with no :focus-visible in the file`, "keyboard users lose the cursor", "replace with a visible focus ring", scan.outlineNone);
  } else if (scan.files.length) pass("source/outline-none", "no outline:none without a focus replacement");

  if (scan.nativeDialog.length) {
    fail("source/native-dialogs", `${scan.nativeDialog.length} browser dialog call(s)`, "confirm()/alert()/prompt() are Chromium's convention, not the product's", "use the project's modal, inline message or toast", scan.nativeDialog);
  } else if (scan.files.length) pass("source/native-dialogs", "no confirm/alert/prompt in the source");

  if (scan.nativeSelect.length) {
    fail("source/native-select",
      `${scan.nativeSelect.length} native <select> element(s)`,
      "a dropdown is a designed listbox, not the browser's OS panel - the platform owns the menu, so the product does not",
      "use the project's ChoiceField: a role=combobox button opening a role=listbox of role=option rows, styled from the tokens",
      scan.nativeSelect);
  } else if (scan.files.length) pass("source/native-select", "no native <select> in the source");

  if (scan.nativeControl.length) {
    fail("source/native-control",
      `${scan.nativeControl.length} native picker(s) with no styled field`,
      "date/time/color/range/file inputs are a platform affordance - the picker may stay, the field around it may not",
      "give the input (or its wrapper) the styled field class, .field-control in the starter, or style the class the input already carries; a file input is a styled trigger plus a drop zone",
      scan.nativeControl);
  } else if (scan.files.length) pass("source/native-control", "every native picker sits in a styled field");

  computed["platform-controls"] = scan.nativeDialog.length === 0 && scan.nativeSelect.length === 0 && scan.nativeControl.length === 0;

  if (scan.emoji.length) {
    fail("source/emoji-icons", `${scan.emoji.length} emoji in UI source`, "an emoji is a font, not an icon - it renders differently on every OS", "use the icon family (icon-design) or remove it", scan.emoji);
  } else if (scan.files.length) pass("source/emoji-icons", "no emoji standing in for icons");

  if (scan.fakeContent.length) {
    fail("source/fake-content", `${scan.fakeContent.length} placeholder content hit(s)`, "a demo meant to look finished cannot contain lorem ipsum or John Doe", "use plausible, category-correct content", scan.fakeContent);
  } else if (scan.files.length) pass("source/fake-content", "no lorem ipsum or fake names");
  computed["real-content"] = scan.fakeContent.length === 0;

  if (scan.invert.length) {
    fail("source/dark-invert", `${scan.invert.length} filter:invert() use(s)`, "inverting is not a dark mode - it inverts the images too", "re-derive the dark palette in the token file", scan.invert);
  } else if (scan.files.length) pass("source/dark-invert", "dark mode is not an inversion");

  if (scan.fontFamilies.size > 2) {
    fail("source/font-families", `${scan.fontFamilies.size} distinct font-family declarations`, [...scan.fontFamilies].join(" | "), "two families maximum; a third is a rejection-list hit");
  } else if (scan.files.length) pass("source/font-families", `${scan.fontFamilies.size} font family declaration group(s)`);

  const budget = Math.max(0, num(sys.outlineCardBudget) ?? (choice === "hairline" ? 12 : 4));
  if (scan.outlineCards.length > budget) {
    fail("source/outline-card-repetition",
      `${scan.outlineCards.length} bordered+rounded+background containers (budget ${budget})`,
      "this is the outline-card default: every object a white box with the same 1px border and the same radius",
      "pick one direction from the table and apply it - delete the borders and let surface tone or elevation do the work",
      scan.outlineCards);
  } else if (scan.files.length) pass("source/outline-card-repetition", `${scan.outlineCards.length} outlined container(s), budget ${budget}`);
  computed["one-surface-language"] = scan.outlineCards.length <= budget;

  if (scan.borderShadow.length) {
    fail("source/border-and-shadow", `${scan.borderShadow.length} container(s) with both a border and a shadow`, "that is two surface languages on one box", "keep the border or the shadow, never both", scan.borderShadow);
  } else if (scan.files.length) pass("source/border-and-shadow", "no container carries both a border and a shadow");

  /* ---- critique: the judgement half ---- */
  const critique = record.critique || {};
  const items = Array.isArray(critique.items) ? critique.items : [];
  const byId = new Map(items.map((it) => [String(it?.id), it]));
  const missingItems = RUBRIC.filter((r) => r.required && !byId.has(r.id)).map((r) => r.id);
  if (missingItems.length) {
    fail("critique/items", `rubric items missing: ${missingItems.join(", ")}`, "", "quote templates/gate-report.md and answer every item");
  } else pass("critique/items", `${items.length} rubric items answered`);

  const verdictOk = ["pass", "fail", "accepted-fail", "n/a"];
  const badVerdict = items.filter((it) => !verdictOk.includes(String(it?.verdict)));
  if (badVerdict.length) fail("critique/verdicts", `${badVerdict.length} item(s) with an unknown verdict`, "", `allowed: ${verdictOk.join(", ")}`);
  else if (items.length) pass("critique/verdicts", "verdicts are from the allowed set");

  const badEvidence = [];
  const vibeEvidence = [];
  for (const it of items) {
    if (!["pass", "fail", "accepted-fail"].includes(String(it?.verdict))) continue;
    const ev = Array.isArray(it?.evidence) ? it.evidence : [];
    for (const e of ev) {
      if (e?.kind === "file") {
        if (!fileExists(resolveFromRecord(dir, e.path))) badEvidence.push({ file: "record", line: "-", text: `${it.id}: file does not exist - ${e.path}` });
      } else if (e?.kind === "count") {
        if (!isStr(e?.metric) || num(e?.value) === null) badEvidence.push({ file: "record", line: "-", text: `${it.id}: count evidence needs a metric and a numeric value` });
        if (isStr(e?.observation) && hasVibe(e.observation)) vibeEvidence.push({ file: "record", line: "-", text: `${it.id}: "${e.observation}"` });
      } else {
        badEvidence.push({ file: "record", line: "-", text: `${it.id}: evidence must be {kind:"file"| "count"}` });
      }
    }
    if (!ev.length) badEvidence.push({ file: "record", line: "-", text: `${it.id}: no evidence` });
    if (isStr(it?.reason) && hasVibe(it.reason)) vibeEvidence.push({ file: "record", line: "-", text: `${it.id} reason: "${it.reason}"` });
  }
  if (badEvidence.length) {
    fail("critique/evidence", `${badEvidence.length} evidence problem(s)`, "an item is proven by a file that exists or a countable number", "attach the screenshot path or the count", badEvidence);
  } else if (items.length) pass("critique/evidence", "every answered item carries a file or a count");
  if (vibeEvidence.length) {
    fail("critique/vibe", "an evidence line or reason is a feeling", "the rubric exists so \"looks clean\" cannot be an answer", "replace it with the number or the path", vibeEvidence);
  } else if (items.length) pass("critique/vibe", "no feeling words in evidence or reasons");

  const failedItems = items.filter((it) => String(it?.verdict) === "fail");
  if (failedItems.length) {
    fail("critique/failed-items", `${failedItems.length} rubric item(s) recorded as failing`, failedItems.map((i) => i.id).join(", "), "fix the page or record it as an accepted fail with a reason - a fail is not done");
  } else if (items.length) pass("critique/failed-items", "no rubric item left failing");

  const accepted = items.filter((it) => String(it?.verdict) === "accepted-fail");
  const coreAccepted = accepted.filter((it) => CORE_ITEMS.includes(String(it.id)));
  if (coreAccepted.length) {
    fail("critique/core-accepted-fail", `core item(s) marked accepted-fail: ${coreAccepted.map((i) => i.id).join(", ")}`, "these three are the reason the skill exists - they cannot be waved through", "fix them");
  } else if (accepted.length > 2) {
    fail("critique/accepted-fail-budget", `${accepted.length} accepted fails`, "at most 2", "more than two accepted failures is a failed review, not an accepted risk");
  } else if (accepted.length) {
    const noReason = accepted.filter((it) => !isStr(it?.reason));
    if (noReason.length) fail("critique/accepted-fail-reason", `${noReason.length} accepted fail(s) with no reason`, "", "an accepted fail without a reason is a fail");
    else pass("critique/accepted-fail", `${accepted.length} accepted fail(s), each with a reason`);
  } else if (items.length) pass("critique/accepted-fail", "no accepted fails");

  /* computed items must agree with the gate */
  const disagree = [];
  for (const id of COMPUTED_ITEMS) {
    const it = byId.get(id);
    if (!it) continue;
    if (computed[id] === undefined) continue;
    if (computed[id] && String(it.verdict) !== "pass") disagree.push({ file: "record", line: "-", text: `${id}: record says "${it.verdict}", the gate computed a pass` });
    if (!computed[id] && String(it.verdict) === "pass") disagree.push({ file: "record", line: "-", text: `${id}: record says "pass", the gate computed a failure` });
  }
  if (disagree.length) {
    fail("critique/computed-agreement", "the record contradicts the gate's own computation", "at least one row was written without running the gate", "re-run and record what it said", disagree);
  } else if (items.length) pass("critique/computed-agreement", "computed verdicts agree with the gate");

  const ranAgainst = String(critique.ranAgainst || "");
  if (!isStr(ranAgainst)) {
    fail("critique/ran-against", "critique.ranAgainst is empty", "", "name the screenshot the review was against - not your memory of what you wrote");
  } else if (!shotFiles.has(ranAgainst)) {
    fail("critique/ran-against", `critique.ranAgainst "${ranAgainst}" is not one of this record's shots`, [...shotFiles].join(", "), "review against the file you actually shot");
  } else pass("critique/ran-against", `reviewed against ${ranAgainst}`);

  const darkItem = byId.get("dark-mode");
  if (darkItem) {
    if (String(sys.darkMode) === "not-supported" && String(darkItem.verdict) !== "n/a") {
      fail("critique/dark-mode-n/a", "darkMode is not-supported but the rubric item is not n/a", "", "n/a is the honest answer when there is no dark mode");
    } else if (String(sys.darkMode) === "derived" && String(darkItem.verdict) === "n/a") {
      fail("critique/dark-mode-n/a", "darkMode is derived but the rubric item is n/a", "", "answer it");
    }
  }

  /* ---- handoff and decisions ---- */
  const files = Array.isArray(record.handoff?.files) ? record.handoff.files : [];
  if (!files.length) fail("handoff/files", "handoff.files is empty", "", "list the files you are actually delivering");
  else {
    const missing = files.filter((f) => !fileExists(resolveFromRecord(dir, f)));
    if (missing.length) fail("handoff/files-exist", `${missing.length} delivered file(s) not found`, missing.join(", "), "list only files that exist");
    else pass("handoff/files", `${files.length} delivered file(s), all present`);
  }

  const decisions = Array.isArray(record.decisions) ? record.decisions : [];
  const badDecisions = decisions.filter((d) => !isStr(d?.decision) || !nonEmptyArray(d?.options) || !isStr(d?.chosen) || !isStr(d?.why) || hasVibe(d?.why));
  if (decisions.length < 3) {
    fail("decisions/count", `${decisions.length} decision(s) recorded`, "at least 3", "a record with no decisions is a description of what you made, not a decision that drove it");
  } else if (badDecisions.length) {
    fail("decisions/quality", `${badDecisions.length} decision(s) incomplete or justified by a feeling`, "each needs decision, >=2 options, chosen, and a concrete why", "");
  } else pass("decisions", `${decisions.length} decisions, each with rejected options`);
}

/* ------------------------------------------------------------------ */
/* rendering                                                           */
/* ------------------------------------------------------------------ */

function printJson(record, file, code) {
  const payload = {
    ok: code === EXIT.PASS,
    exit: code,
    record: file,
    status: record?.status ?? null,
    passed: checks.filter((c) => c.status === "pass").length,
    failed: failed().length,
    warnings: warned().length,
    checks,
    computed,
  };
  console.log(JSON.stringify(payload, null, 2));
}

function printReport(record, file, quiet) {
  const f = failed();
  const w = warned();
  const p = checks.filter((c) => c.status === "pass");
  const name = record?.page?.name || "(unnamed page)";
  const lines = [];
  lines.push(`UI GATE - ${name}`);
  lines.push(`record : ${file}`);
  lines.push(`status : ${record?.status ?? "unknown"}`);
  lines.push(`checks : ${p.length} passed - ${f.length} failed - ${w.length} warnings`);
  if (ctx.contrastLines?.length) lines.push(`contrast: ${ctx.contrastLines.join("; ")}`);
  lines.push("");

  for (const c of f) {
    lines.push(`FAIL ${c.id} - ${c.title}`);
    if (c.detail) lines.push(`     ${c.detail}`);
    for (const h of fmtHits(c.hits)) lines.push(`     ${h}`);
    if (c.fix) lines.push(`     fix: ${c.fix}`);
    lines.push("");
  }
  for (const c of w) {
    lines.push(`WARN ${c.id} - ${c.title}`);
    if (c.detail) lines.push(`     ${c.detail}`);
    for (const h of fmtHits(c.hits, 4)) lines.push(`     ${h}`);
    if (c.fix) lines.push(`     fix: ${c.fix}`);
    lines.push("");
  }
  if (!quiet) {
    for (const c of p) lines.push(`patch ${c.id} - ${c.title}${c.detail ? ` (${c.detail})` : ""}`);
    if (p.length) lines.push("");
  }
  lines.push(f.length ? `RESULT: FAIL - ${f.length} check(s) failed. Exit 1.` : `RESULT: PASS - exit 0. This is not a verdict on taste; see "What it cannot prove" in SKILL.md.`);
  console.log(lines.join("\n"));
}

function printUsage() {
  console.log(`check-ui-record.mjs - the ui-design gate

  node scripts/check-ui-record.mjs <ui-record.json> [--json] [--quiet]
  node scripts/check-ui-record.mjs --rubric
  node scripts/check-ui-record.mjs --help

Exit codes: 0 pass - 1 fail - 2 blocked - 3 usage or IO error.

The record schema is templates/ui-record.json. Copy it, answer every null, run the gate.
The gate reads the real token file, the real stylesheets and the real PNG bytes; it never
renders the page and never grades taste.`);
}

function printRubric() {
  console.log("UI-DESIGN JUDGEMENT RUBRIC");
  console.log("");
  console.log("gate = computed by check-ui-record.mjs and cross-checked against your verdict.");
  console.log("you  = you answer it with a file path or a countable observation.");
  console.log("");
  for (const r of RUBRIC) {
    console.log(`${r.id.padEnd(22)} ${r.source.padEnd(5)} ${r.required ? "required" : "n/a allowed"}`);
    console.log(`${"".padEnd(22)} ${r.question}`);
  }
  console.log("");
  console.log("Core items (one-surface-language, signature-decision, cover-test) can never be accepted-fail.");
  console.log("At most two accepted fails in total, each with a reason.");
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */

const ctx = {
  record: null,
  dir: process.cwd(),
  tokens: null,
  contrastLines: [],
  fileIndex: new Map(),
  scanCfg: {},
  scan: null,
  findProbe(probe) {
    if (!isStr(probe)) return null;
    for (const [rel, text] of ctx.fileIndex) {
      if (text.includes(probe)) return rel;
    }
    return null;
  },
  cssBlock(selector) {
    const sel = String(selector).trim();
    for (const [rel, text] of ctx.fileIndex) {
      if (!/\.(css|scss|sass|less)$/i.test(rel)) continue;
      const re = new RegExp(`(^|[\\n,}])\\s*${sel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^{}]*)\\}`, "m");
      const m = re.exec(text);
      if (!m) continue;
      const decls = declsOf(m[2]);
      let height = null;
      let width = null;
      for (const d of decls) {
        if (["min-height", "height", "min-block-size", "block-size"].includes(d.prop)) {
          const n = pxNumbers(d.value)[0];
          if (n !== undefined) height = height === null ? n : Math.max(height, n);
          if (/%|vh|dvh|rem|em/.test(d.value) && height === null) return { height: null, width: null, rel };
        }
        if (["min-width", "width", "min-inline-size", "inline-size"].includes(d.prop)) {
          const n = pxNumbers(d.value)[0];
          if (n !== undefined) width = width === null ? n : Math.max(width, n);
        }
      }
      // padding on both sides of a control is a real contribution to its box
      let pad = 0;
      for (const d of decls) {
        if (/^padding(-top|-bottom)?$/.test(d.prop)) {
          for (const n of pxNumbers(d.value)) pad = Math.max(pad, n);
        }
      }
      if (height === null && pad > 0) height = pad * 2;
      return { height, width, rel };
    }
    return null;
  },
};

function main() {
  const argv = process.argv.slice(2);
  let recordPath = null;
  let jsonOut = false;
  let quiet = false;

  for (const a of argv) {
    if (a === "--json") jsonOut = true;
    else if (a === "--quiet") quiet = true;
    else if (a === "--rubric") {
      printRubric();
      process.exit(EXIT.PASS);
    } else if (a === "--help" || a === "-h") {
      printUsage();
      process.exit(EXIT.PASS);
    } else if (a.startsWith("--")) {
      console.error(`unknown option: ${a}`);
      printUsage();
      process.exit(EXIT.USAGE);
    } else if (!recordPath) recordPath = a;
    else {
      console.error("exactly one record path is accepted");
      process.exit(EXIT.USAGE);
    }
  }

  if (!recordPath) {
    printUsage();
    process.exit(EXIT.USAGE);
  }

  const abs = resolve(recordPath);
  if (!existsSync(abs)) {
    console.error(`record not found: ${abs}`);
    process.exit(EXIT.USAGE);
  }

  let record;
  try {
    record = JSON.parse(readFileSync(abs, "utf8"));
  } catch (e) {
    console.error(`cannot parse record: ${e.message}`);
    process.exit(EXIT.USAGE);
  }

  ctx.record = record;
  ctx.dir = dirname(abs);

  if (record.status === "blocked") {
    if (!isStr(record.blockedReason)) {
      console.error("status is blocked but blockedReason is empty - a blocked record must say why");
      process.exit(EXIT.USAGE);
    }
    const hits = Array.isArray(record.stopConditionsHit) ? record.stopConditionsHit : [];
    if (jsonOut) {
      console.log(JSON.stringify({ ok: false, exit: EXIT.BLOCKED, blocked: true, record: abs, reason: record.blockedReason, stopConditionsHit: hits }, null, 2));
    } else {
      console.log(`UI GATE - ${record?.page?.name || "(unnamed page)"}`);
      console.log(`record : ${abs}`);
      console.log(`BLOCKED: ${record.blockedReason}`);
      console.log(`stop conditions: ${hits.length ? hits.join(", ") : "(none named - name one)"}`);
      console.log("");
      console.log("RESULT: BLOCKED - exit 2. Report the work as blocked, never as done.");
    }
    process.exit(EXIT.BLOCKED);
  }

  // token file + source scan, before the checks that need them
  ctx.scanCfg = record.sourceScan || {};
  try {
    if (isStr(record.system?.tokensFile)) {
      const t = resolve(ctx.dir, record.system.tokensFile);
      if (fileExists(t)) ctx.tokens = loadTokens(t);
    }
  } catch {
    /* the token check reports the failure; a missing file is not a crash */
  }
  try {
    ctx.scan = scanSources(ctx);
  } catch (e) {
    ctx.scan = {
      files: [], hex: [], colourFn: [], fontSizeOff: [], radiusOff: [], spacingOff: [],
      outlineNone: [], nativeDialog: [], emoji: [], fakeContent: [], outlineCards: [],
      borderShadow: [], invert: [], fontFamilies: new Set(), rootsMissing: [],
    };
    fail("source/scan", "the source scan threw", e.message, "report this as a gate defect if the record is valid");
  }

  try {
    runChecks(ctx);
  } catch (e) {
    fail("gate/internal", "a check group threw", `${e.message}`, "this is a gate defect if the record is valid - report the record and the message");
  }

  const code = failed().length ? EXIT.FAIL : EXIT.PASS;
  if (jsonOut) printJson(record, abs, code);
  else printReport(record, abs, quiet);
  process.exit(code);
}

main();
