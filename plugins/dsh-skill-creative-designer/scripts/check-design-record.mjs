#!/usr/bin/env node
/**
 * check-design-record.mjs - the creative-designer gate (class B: artifact gate).
 *
 * Validates a design-record.json against the method's decisions. It checks the slice that is
 * genuinely computable:
 *   required fields, no placeholders, no value contradicting another value;
 *   every type size and spacing value resolves to the declared scale;
 *   one accent, tinted neutrals, a surface distinct from the background;
 *   WCAG contrast computed from the declared hex pairs;
 *   exported raster dimensions equal the declared canvas;
 *   effective print dpi computed from pixels against millimetres;
 *   social presets, slide aspect, desktop/mobile test evidence;
 *   every judgement item answered with a file or a countable observation.
 *
 * It does NOT judge taste. A PASS means the measurable decisions are made and consistent; the
 * eleven judgement items are answered by the designer, and a pass is not a verdict on the design.
 *
 * Usage:
 *   node scripts/check-design-record.mjs <record.json> [--json] [--quiet]
 *   node scripts/check-design-record.mjs --rubric
 *
 * Exit: 0 pass, 1 fail, 2 blocked (stop condition), 3 usage/IO error.
 */
import { readFileSync, existsSync, statSync } from "node:fs";
import { dirname, resolve, extname } from "node:path";

const EXIT = { pass: 0, fail: 1, blocked: 2, usage: 3 };
const VERSION = "1.0";

const MEDIA = ["print", "pdf", "slides", "social", "desktop", "mobile", "other"];
const BORROW = [
  "grid", "rhythm", "hierarchy", "scale", "type-pairing",
  "composition", "density", "colour-role", "imagery-treatment", "restraint",
];
const SURFACE_CHOICES = ["tint-step", "elevation", "hairline-on-tint", "no-container", "editorial-split", "custom"];
const SIGNATURE_KINDS = ["type-pairing", "accent-role", "grid-break", "icon-family", "primary-surface", "other"];
const CORE_COLOURS = ["bg", "surface", "border", "text", "textMuted", "accent", "accentContrast"];
const STATUS_COLOURS = ["success", "warning", "danger"];
const CONTRAST_MIN = { body: 4.5, large: 3.0, ui: 3.0 };
const SOCIAL_PRESETS = new Set(["1080x1080", "1080x1920", "1080x1350", "1200x630", "1920x1080"]);
const PLACEHOLDER = /\b(todo|tbd|fixme|placeholder|lorem|ipsum|changeme|xxx)\b/i;
const UNIT_EVIDENCE = /\d+(?:[.,]\d+)?\s*(?:px|pt|mm|cm|in(?:ch)?|dpi|dp|%|:1|ms)\b/i;
const COUNT_EVIDENCE = /\b\d+\s+(?:text blocks|elements|containers|screens|slides|frames|items|words|characters|lines|sizes|colours|colors|pairs)\b/i;
const FILE_EVIDENCE = /[\w./-]+\.(?:png|jpe?g|pdf|svg|pptx|key|indd|mp4|webp|gif|ai|psd)\b/i;

/**
 * The judgement rubric. The gate requires every applicable item to be answered; it does not
 * score the answer. `required: "all"` means every output medium; an array names the media that
 * require it. `na` lists media where "not applicable" is legitimate.
 */
const JUDGE_ITEMS = [
  { id: "focal-point", title: "One focal point; hierarchy reads at a squint", required: "all", na: [] },
  { id: "thumbnail-legibility", title: "Legible at 30% scale (across the room for print and slides)", required: "all", na: [] },
  { id: "surface-language-applied", title: "The named surface language is visible on every container; no outline-card default", required: "all", na: [] },
  { id: "signature-decision-visible", title: "Cover the logo and the artifact is still identifiable", required: "all", na: [] },
  { id: "optical-alignment", title: "Optical alignment; no box-edge misalignment, no stranded space", required: "all", na: [] },
  { id: "density", title: "No under-three-information card, no nested containers", required: "all", na: ["social"] },
  { id: "edge-content", title: "Empty, long, zero and error content designed", required: ["desktop", "mobile"], na: ["print", "pdf", "slides", "social", "other"] },
  { id: "real-content", title: "Real content - no lorem ipsum, no placeholder names", required: "all", na: [] },
  { id: "medium-affordances", title: "OS window controls, native dialogs, touch targets, safe areas", required: ["desktop", "mobile"], na: ["print", "pdf", "slides", "social", "other"] },
  { id: "platform-vs-product-controls", title: "Platform owns the surface where it owns it; never a browser alert/confirm/prompt", required: ["desktop", "mobile"], na: ["print", "pdf", "slides", "social", "other"] },
  { id: "export-fidelity", title: "The export is the artifact: fonts embedded, colour space, bleed, page box", required: ["print", "pdf", "slides"], na: ["social", "desktop", "mobile", "other"] },
];

/* ------------------------------------------------------------------ helpers */

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const str = (v) => (typeof v === "string" ? v.trim() : "");
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const norm = (p) => String(p ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
const short = (v, n = 60) => {
  const s = String(v ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? s.slice(0, n - 1) + "\u2026" : s;
};

function fileInfo(p) {
  try {
    if (!existsSync(p)) return null;
    const st = statSync(p);
    return st.isFile() ? { size: st.size } : null;
  } catch {
    return null;
  }
}

function hexToRgb(hex) {
  const s = String(hex ?? "").trim();
  const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (m3) return { r: parseInt(m3[1] + m3[1], 16), g: parseInt(m3[2] + m3[2], 16), b: parseInt(m3[3] + m3[3], 16) };
  const m6 = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(s);
  if (m6) return { r: parseInt(m6[1], 16), g: parseInt(m6[2], 16), b: parseInt(m6[3], 16) };
  return null;
}

function channel(c) {
  const x = c / 255;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

function luminance(hex) {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  if (la === null || lb === null) return null;
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const SOF_MARKERS = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);

function pngSize(buf) {
  if (buf.length < 24) return null;
  for (let i = 0; i < 8; i++) if (buf[i] !== PNG_SIG[i]) return null;
  if (buf.toString("ascii", 12, 16) !== "IHDR") return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i += 1; continue; }
    const marker = buf[i + 1];
    if (marker === 0xff) { i += 1; continue; }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const len = buf.readUInt16BE(i + 2);
    if (len < 2) return null;
    if (SOF_MARKERS.has(marker)) {
      if (i + 9 > buf.length) return null;
      return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    }
    i += 2 + len;
  }
  return null;
}

function imageSize(file) {
  let buf;
  try {
    buf = readFileSync(file);
  } catch {
    return null;
  }
  return pngSize(buf) || jpegSize(buf);
}

function evidenceKind(entry, baseDir) {
  const s = str(entry);
  if (!s) return "empty";
  const pathMatch = FILE_EVIDENCE.exec(s);
  if (pathMatch) {
    const p = resolve(baseDir, pathMatch[0]);
    return fileInfo(p) ? "file" : "missing-file";
  }
  if (UNIT_EVIDENCE.test(s) || COUNT_EVIDENCE.test(s)) return "measurement";
  return "vague";
}

function judgeNeed(item, mediaSet) {
  return [...mediaSet].some((m) =>
    item.required === "all" ? !item.na.includes(m) : item.required.includes(m),
  );
}

/* ------------------------------------------------------------------ checker */

class Checker {
  constructor(recordPath) {
    this.recordPath = recordPath;
    this.baseDir = dirname(recordPath);
    this.fails = [];
    this.warns = [];
    this.notes = [];
    this.passed = 0;
    this.blocked = false;
    this.blockedReason = "";
    this.rubric = [];
  }

  check(cond, code, message) {
    if (cond) {
      this.passed += 1;
      return true;
    }
    this.fail(code, message);
    return false;
  }

  fail(code, message) {
    this.fails.push({ code, message });
    return false;
  }

  warn(code, message) {
    this.warns.push({ code, message });
  }

  note(message) {
    this.notes.push(message);
  }
}

/* ----------------------------------------------------------------- validate */

function validate(rec, recordPath) {
  const c = new Checker(recordPath);

  if (!isObj(rec)) {
    c.fail("ROOT", "record is not a JSON object");
    return c;
  }

  /* ---- status -------------------------------------------------------- */
  const status = str(rec.status);
  if (!["complete", "blocked"].includes(status)) {
    c.fail("STATUS", 'status must be "complete" or "blocked"');
  }
  if (status === "blocked") {
    const reason = str(rec.blockedReason);
    c.blocked = true;
    c.blockedReason = reason;
    if (reason.length < 10) c.fail("STATUS.blockedReason", "blocked record needs blockedReason (>=10 chars)");
    const hits = arr(rec.stopConditionsHit);
    if (hits.length === 0) c.fail("STATUS.stopConditionsHit", "blocked record must name the stop condition(s) hit");
    c.rubric = JUDGE_ITEMS.map((it) => ({ id: it.id, verdict: "not reached (blocked)", evidence: "" }));
    return c;
  }
  if (arr(rec.stopConditionsHit).length > 0) {
    c.fail("STATUS", 'stopConditionsHit is not empty - status must be "blocked", not "complete"');
  }
  if (str(rec.recordVersion) && str(rec.recordVersion) !== VERSION) {
    c.warn("ROOT.recordVersion", `recordVersion ${short(rec.recordVersion, 12)} - gate expects ${VERSION}`);
  }

  /* ---- placeholders -------------------------------------------------- */
  const scanRoots = [
    ["brief", rec.brief],
    ["concept.statement", rec.concept?.statement],
    ["concept.signatureDecision", rec.concept?.signatureDecision],
    ["references", rec.references],
    ["outputs[].frame", arr(rec.outputs).map((o) => o?.frame)],
    ["handoff", rec.handoff],
  ];
  const found = [];
  const walk = (v, path) => {
    if (typeof v === "string") {
      if (PLACEHOLDER.test(v)) found.push(path);
      return;
    }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, `${path}[${i}]`)); return; }
    if (isObj(v)) for (const [k, val] of Object.entries(v)) if (!k.startsWith("_")) walk(val, `${path}.${k}`);
  };
  for (const [p, v] of scanRoots) walk(v, p);
  c.check(found.length === 0, "PLACEHOLDER", `placeholder text in the record: ${found.slice(0, 6).join(", ")}`);

  /* ---- artifact ------------------------------------------------------ */
  const artifact = isObj(rec.artifact) ? rec.artifact : {};
  const primaryMedium = MEDIA.includes(str(artifact.medium)) ? str(artifact.medium) : null;
  c.check(str(artifact.title).length >= 3, "ARTIFACT.title", "title missing (>=3 chars)");
  c.check(primaryMedium !== null, "ARTIFACT.medium", `medium must be one of: ${MEDIA.join(", ")}`);
  c.check(str(artifact.surfaceForm).length >= 3, "ARTIFACT.surfaceForm", "surfaceForm missing - what object is this (A5 card, 16:9 deck, 1080 post)?");
  c.check(str(artifact.owner).length >= 2, "ARTIFACT.owner", "owner missing");
  c.check(/^\d{4}-\d{2}-\d{2}$/.test(str(artifact.date)), "ARTIFACT.date", "date must be YYYY-MM-DD");

  /* ---- brief --------------------------------------------------------- */
  const brief = isObj(rec.brief) ? rec.brief : {};
  c.check(str(brief.audience).length >= 3, "BRIEF.audience", "audience missing");
  c.check(str(brief.primaryJob).length >= 20 && str(brief.primaryJob).length <= 240,
    "BRIEF.primaryJob", "primaryJob must be one concrete sentence (20-240 chars)");
  c.check(str(brief.viewerMustNotice).length >= 8 && str(brief.viewerMustNotice).length <= 120,
    "BRIEF.viewerMustNotice", "viewerMustNotice must name what lands in three seconds (8-120 chars)");
  c.check(str(brief.primaryAction).length >= 3, "BRIEF.primaryAction", "primaryAction missing (write \"none - ambient piece\" if there is none)");
  c.check(str(brief.successSignal).length >= 8, "BRIEF.successSignal", "successSignal missing - how would anyone know this worked");
  if (brief.singlePrimaryJob !== true) {
    c.fail("BRIEF.singlePrimaryJob", "brief has more than one primary job - split it into two records and let the owner pick which ships first (stop condition S1)");
  } else {
    c.passed += 1;
  }

  /* ---- references ---------------------------------------------------- */
  const refs = arr(rec.references);
  c.check(refs.length >= 1 && refs.length <= 3, "REFERENCES.count", "1 to 3 references (found " + refs.length + ")");
  refs.forEach((r, i) => {
    const source = str(r?.source);
    const isUrl = /^https?:\/\/\S+$/i.test(source);
    const isFile = !isUrl && fileInfo(resolve(c.baseDir, source)) !== null;
    c.check(isUrl || isFile, `REFERENCES[${i}].source`, "source must be a URL or an existing file");
    c.check(BORROW.includes(str(r?.borrow)), `REFERENCES[${i}].borrow`,
      `borrow must be one of: ${BORROW.join(", ")}`);
    c.check(str(r?.notBorrowing).length >= 3, `REFERENCES[${i}].notBorrowing`,
      "notBorrowing missing - name what you are not copying (brand, palette, imagery)");
  });

  /* ---- system -------------------------------------------------------- */
  const system = isObj(rec.system) ? rec.system : {};
  const typeScale = arr(system.typeScale);
  c.check(typeScale.length >= 4 && typeScale.length <= 9 && typeScale.every(isNum) &&
    typeScale.every((v, i) => i === 0 || v > typeScale[i - 1]),
    "SYSTEM.typeScale", "typeScale must be 4-9 strictly increasing numbers");

  const spacingScale = arr(system.spacingScale);
  c.check(spacingScale.length >= 4 && spacingScale.length <= 12 && spacingScale.every(isNum) &&
    spacingScale.every((v, i) => i === 0 || v > spacingScale[i - 1]),
    "SYSTEM.spacingScale", "spacingScale must be 4-12 strictly increasing numbers");

  const colour = isObj(system.colour) ? system.colour : {};
  const accentKeys = Object.keys(colour).filter((k) => /^accent/i.test(k));
  c.check(accentKeys.length === 2 && accentKeys.includes("accent") && accentKeys.includes("accentContrast"),
    "SYSTEM.colour.accent", "exactly one accent: the tokens must be accent + accentContrast, nothing else");

  for (const role of CORE_COLOURS) {
    const v = colour[role];
    if (v === null || v === undefined) c.fail(`SYSTEM.colour.${role}`, `colour role "${role}" is missing`);
    else if (!hexToRgb(v)) c.fail(`SYSTEM.colour.${role}`, `colour role "${role}" is not #rgb or #rrggbb`);
    else c.passed += 1;
  }

  const needsStatusColours = arr(rec.outputs).some((o) => ["desktop", "mobile"].includes(str(o?.medium)));
  for (const role of STATUS_COLOURS) {
    const v = colour[role];
    if (v === null || v === undefined) {
      if (needsStatusColours) c.fail(`SYSTEM.colour.${role}`, `status colour "${role}" is required for a desktop/mobile surface`);
    } else if (!hexToRgb(v)) {
      c.fail(`SYSTEM.colour.${role}`, `colour role "${role}" is not #rgb or #rrggbb`);
    } else {
      c.passed += 1;
    }
  }

  const textHex = hexToRgb(colour.text);
  const bgHex = hexToRgb(colour.bg);
  if (textHex) c.check(!/^#0{3,6}$/i.test(str(colour.text)), "SYSTEM.colour.text", "text is pure #000 - tint it");
  if (bgHex) {
    const pureWhite = /^#f{3,6}$/i.test(str(colour.bg));
    const paper = system.bgIsPaper === true && ["print", "pdf"].includes(primaryMedium);
    c.check(!pureWhite || paper, "SYSTEM.colour.bg",
      "bg is pure #fff - tint it, or set bgIsPaper true for print stock");
  }

  const surfaceLanguage = isObj(rec.concept?.surfaceLanguage) ? rec.concept.surfaceLanguage : {};
  const surfaceChoice = str(surfaceLanguage.choice);
  if (surfaceChoice && surfaceChoice !== "no-container") {
    const sameSurface = norm(colour.surface) === norm(colour.bg);
    c.check(!sameSurface, "SYSTEM.colour.surface",
      `surface equals bg - the "${surfaceChoice}" language needs a visible surface step`);
  }

  const pairs = arr(system.contrastPairs);
  c.check(pairs.length >= 2, "SYSTEM.contrastPairs", "at least two contrast pairs (one body text, one secondary)");
  let bodyPairs = 0;
  pairs.forEach((p, i) => {
    const fg = str(p?.fg);
    const bg = str(p?.bg);
    const cls = str(p?.sizeClass);
    if (!fg || !bg || !colour[fg] || !colour[bg]) {
      c.fail(`SYSTEM.contrastPairs[${i}]`, "fg/bg must name declared colour roles");
      return;
    }
    if (!(cls in CONTRAST_MIN)) {
      c.fail(`SYSTEM.contrastPairs[${i}].sizeClass`, 'sizeClass must be "body", "large" or "ui"');
      return;
    }
    if (cls === "body") bodyPairs += 1;
    const ratio = contrastRatio(colour[fg], colour[bg]);
    const min = CONTRAST_MIN[cls];
    if (ratio === null) {
      c.fail(`SYSTEM.contrastPairs[${i}]`, "could not compute contrast - check the hex values");
      return;
    }
    c.note(`contrast ${fg}/${bg} (${cls}) = ${ratio.toFixed(2)}:1 (min ${min}:1)`);
    c.check(ratio >= min, `SYSTEM.contrastPairs[${i}]`,
      `${fg}/${bg} is ${ratio.toFixed(2)}:1, below ${min}:1 for ${cls} text`);
  });
  c.check(bodyPairs >= 1, "SYSTEM.contrastPairs", "no body-text pair - at least one pair must be sizeClass \"body\"");

  const radiusFamily = arr(system.radiusFamily);
  c.check(radiusFamily.length <= 3 && radiusFamily.every((v) => isNum(v) && v >= 0),
    "SYSTEM.radiusFamily", "radiusFamily must be at most three numbers, one family");
  c.check(Number.isInteger(system.elevationLevels) && system.elevationLevels >= 0 && system.elevationLevels <= 3,
    "SYSTEM.elevationLevels", "elevationLevels must be an integer 0-3");

  const fonts = arr(system.fonts);
  c.check(fonts.length >= 1 && fonts.length <= 3, "SYSTEM.fonts", "1-3 font families (display + text, optional mono)");
  const families = new Set();
  let nonMono = 0;
  fonts.forEach((f, i) => {
    const family = str(f?.family);
    const role = str(f?.role);
    c.check(family.length >= 2, `SYSTEM.fonts[${i}].family`, "font family missing");
    if (family) families.add(family.toLowerCase());
    if (role !== "mono") nonMono += 1;
    c.check(["display", "text", "mono"].includes(role), `SYSTEM.fonts[${i}].role`, 'role must be "display", "text" or "mono"');
    const weights = arr(f?.weights);
    c.check(weights.length >= 1 && weights.length <= 4 && weights.every((w) => Number.isInteger(w) && w >= 100 && w <= 900),
      `SYSTEM.fonts[${i}].weights`, "weights must be 1-4 integers 100-900");
    c.check(f?.licensed === true, `SYSTEM.fonts[${i}].licensed`,
      "font is not licensed - stop (condition S3) and get the licence before using it");
  });
  c.check(nonMono <= 2, "SYSTEM.fonts", `three or more non-mono families (${nonMono}) - the ceiling is two`);

  const motion = system.motionMs;
  if (isObj(motion)) {
    const micro = motion.micro;
    const standard = motion.standard;
    const enter = motion.enter;
    const okOrder = isNum(micro) && isNum(standard) && isNum(enter) && micro < standard && standard < enter;
    c.check(okOrder, "SYSTEM.motionMs", "motion must satisfy micro < standard < enter");
    const scene = isNum(motion.sceneChange);
    c.check((isNum(enter) && enter <= 400) || scene, "SYSTEM.motionMs.enter",
      "enter is over 400ms without a declared sceneChange duration");
  }

  /* ---- concept ------------------------------------------------------- */
  const concept = isObj(rec.concept) ? rec.concept : {};
  c.check(str(concept.statement).length >= 40, "CONCEPT.statement", "concept statement too short to be a decision (>=40 chars)");
  c.check(SURFACE_CHOICES.includes(surfaceChoice), "CONCEPT.surfaceLanguage.choice",
    `surface language must be one of: ${SURFACE_CHOICES.join(", ")}`);
  const minApplied = surfaceChoice === "custom" ? 60 : 30;
  c.check(str(surfaceLanguage.howApplied).length >= minApplied,
    "CONCEPT.surfaceLanguage.howApplied", `howApplied must say where the language shows (>=${minApplied} chars)`);

  if (concept.outlineCardDefault === true) {
    c.fail("CONCEPT.outlineCardDefault",
      "outline-card default (white card + 1px neutral border + one radius on every object) - this is the absence of a surface language");
  } else {
    c.passed += 1;
  }

  const signature = isObj(concept.signatureDecision) ? concept.signatureDecision : {};
  c.check(SIGNATURE_KINDS.includes(str(signature.kind)), "CONCEPT.signatureDecision.kind",
    `kind must be one of: ${SIGNATURE_KINDS.join(", ")}`);
  c.check(str(signature.statement).length >= 30, "CONCEPT.signatureDecision.statement",
    "signature decision must be a specific statement (>=30 chars)");
  c.check(str(signature.whereItShows).length >= 10, "CONCEPT.signatureDecision.whereItShows",
    "whereItShows missing - name the element that carries it");

  const rejected = arr(concept.rejectedAlternatives);
  c.check(rejected.length >= 1, "CONCEPT.rejectedAlternatives", "at least one rejected alternative with a reason");
  rejected.forEach((r, i) => {
    c.check(str(r?.option).length >= 3, `CONCEPT.rejectedAlternatives[${i}].option`, "option missing");
    c.check(str(r?.whyRejected).length >= 15, `CONCEPT.rejectedAlternatives[${i}].whyRejected`, "whyRejected too short to be a reason");
  });

  /* ---- constraints --------------------------------------------------- */
  const constraints = isObj(rec.constraints) ? rec.constraints : {};
  const basis = str(constraints.basis);
  c.check(["medium-router", "four-questions"].includes(basis), "CONSTRAINTS.basis",
    'basis must be "medium-router" or "four-questions"');
  if (primaryMedium === "other") {
    c.check(basis === "four-questions", "CONSTRAINTS.basis", "an unlisted medium must derive its constraints from the four questions");
  } else if (primaryMedium) {
    c.check(basis === "medium-router", "CONSTRAINTS.basis", `medium "${primaryMedium}" has a router section - basis must be "medium-router"`);
  }
  if (basis === "four-questions") {
    for (const [key, label] of [
      ["physicalSize", "physical size"], ["viewingDistance", "viewing distance"],
      ["inputMethod", "input method"], ["outputFidelity", "output fidelity"],
    ]) {
      c.check(str(constraints[key]).length >= 3, `CONSTRAINTS.${key}`, `${label} missing - this is one of the four questions`);
    }
  } else if (basis === "medium-router") {
    const applied = arr(constraints.applied).map(str).filter(Boolean);
    c.check(applied.length >= 2, "CONSTRAINTS.applied", "name at least two router rules you applied");
  }

  const outputs = arr(rec.outputs);
  const mediaSet = new Set(outputs.map((o) => str(o?.medium)).filter(Boolean));
  const testedAt = arr(constraints.testedAt);
  if ([...mediaSet].includes("desktop")) {
    const conds = testedAt.map((t) => str(t?.condition));
    c.check(conds.some((s) => /\d{3,4}\s*[x\u00d7]\s*\d{3,4}/i.test(s)), "CONSTRAINTS.testedAt",
      "desktop needs a window-size test (e.g. 800x600) with screenshot evidence");
    c.check(conds.some((s) => /(scale|zoom|dpi|%|125|150)/i.test(s)), "CONSTRAINTS.testedAt",
      "desktop needs a scaling test (e.g. 125%) with screenshot evidence");
  }
  if ([...mediaSet].includes("mobile")) {
    const conds = testedAt.map((t) => str(t?.condition));
    c.check(conds.some((s) => /(small|se\b|mini|320|360|375|390|412)/i.test(s)), "CONSTRAINTS.testedAt",
      "mobile needs a small-screen test (e.g. iPhone SE 375x667) with screenshot evidence");
    c.check(conds.some((s) => /(keyboard|offline|network|retry|rotate|orientation)/i.test(s)), "CONSTRAINTS.testedAt",
      "mobile needs a keyboard or network-state test with screenshot evidence");
  }
  testedAt.forEach((t, i) => {
    const condition = str(t?.condition);
    c.check(condition.length >= 4, `CONSTRAINTS.testedAt[${i}].condition`, "condition missing");
    const ev = str(t?.evidence);
    const p = resolve(c.baseDir, ev);
    c.check(ev.length > 0 && fileInfo(p) !== null, `CONSTRAINTS.testedAt[${i}].evidence`,
      `evidence file not found: ${short(ev)}`);
  });

  /* ---- outputs ------------------------------------------------------- */
  c.check(outputs.length >= 1, "OUTPUTS", "at least one exported output");
  c.check(outputs.length <= 12, "OUTPUTS", "over twelve outputs - a family this large needs splitting");

  const seenIds = new Set();
  const outputFiles = [];
  outputs.forEach((out, i) => {
    const tag = `OUTPUTS[${i}]`;
    const id = str(out?.id);
    const medium = str(out?.medium);
    const file = str(out?.file);
    const format = str(out?.format).toLowerCase();
    const canvas = isObj(out?.canvas) ? out.canvas : {};
    const width = canvas.width;
    const height = canvas.height;

    c.check(id.length >= 1, `${tag}.id`, "id missing");
    if (id) {
      if (seenIds.has(id)) c.fail(`${tag}.id`, `duplicate output id "${id}"`);
      else seenIds.add(id);
    }
    c.check(MEDIA.includes(medium), `${tag}.medium`, `medium must be one of: ${MEDIA.join(", ")}`);
    c.check(["png", "jpg", "jpeg", "pdf"].includes(format), `${tag}.format`, "format must be png, jpg or pdf");

    const abs = resolve(c.baseDir, file);
    const exists = file.length > 0 && fileInfo(abs) !== null;
    c.check(exists, `${tag}.file`, `export not found: ${short(file)}`);
    if (exists) outputFiles.push(norm(file));

    if (exists) {
      const ext = extname(abs).toLowerCase();
      const extOk =
        (format === "png" && ext === ".png") ||
        ((format === "jpg" || format === "jpeg") && [".jpg", ".jpeg"].includes(ext)) ||
        (format === "pdf" && ext === ".pdf");
      c.check(extOk, `${tag}.format`, `format "${format}" does not match file extension "${ext}"`);

      if (format === "png" || format === "jpg" || format === "jpeg") {
        const actual = imageSize(abs);
        if (!actual) {
          c.fail(`${tag}.file`, "file is not a readable PNG or JPEG");
        } else {
          c.check(actual.width === width && actual.height === height, `${tag}.canvas`,
            `canvas declares ${width}x${height} but ${short(file, 40)} is ${actual.width}x${actual.height}`);
        }
      } else if (format === "pdf") {
        let magic = "";
        try {
          magic = readFileSync(abs).subarray(0, 5).toString("ascii");
        } catch {
          magic = "";
        }
        c.check(magic === "%PDF-", `${tag}.file`, "file does not start with %PDF-");
        c.warn(`${tag}.file`, "PDF page box is not parsed by this gate - record the page box / proof in the export-fidelity item");
      }
    }

    c.check(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 &&
      width <= 30000 && height <= 30000, `${tag}.canvas`, "canvas width/height must be integers 1-30000");

    const used = arr(out?.typeSizesUsed);
    const uniqueUsed = [...new Set(used)];
    c.check(used.length >= 1 && used.every(isNum), `${tag}.typeSizesUsed`, "typeSizesUsed must list the sizes actually used");
    c.check(used.every((v) => typeScale.includes(v)), `${tag}.typeSizesUsed`,
      `size(s) outside the declared scale: ${used.filter((v) => !typeScale.includes(v)).join(", ")}`);
    const typeLimit = medium === "print" || (medium === "pdf" && out?.printIntent === true) ? 5 : 4;
    c.check(uniqueUsed.length <= typeLimit, `${tag}.typeSizesUsed`,
      `${uniqueUsed.length} type sizes - the ceiling for ${medium} is ${typeLimit}`);

    const spacingUsed = arr(out?.spacingUsed);
    c.check(spacingUsed.length >= 1 && spacingUsed.length <= 9 && spacingUsed.every(isNum),
      `${tag}.spacingUsed`, "spacingUsed must list 1-9 values actually used");
    c.check(spacingUsed.every((v) => spacingScale.includes(v)), `${tag}.spacingUsed`,
      `spacing value(s) outside the declared scale: ${spacingUsed.filter((v) => !spacingScale.includes(v)).join(", ")}`);

    const radiiUsed = arr(out?.radiiUsed);
    c.check(radiiUsed.every((v) => radiusFamily.includes(v)), `${tag}.radiiUsed`,
      `radius value(s) outside the declared family: ${radiiUsed.filter((v) => !radiusFamily.includes(v)).join(", ")}`);

    const frame = isObj(out?.frame) ? out.frame : {};
    c.check(str(frame.primaryFocalPoint).length >= 3, `${tag}.frame.primaryFocalPoint`, "primary focal point missing");
    c.check(Number.isInteger(frame.elements) && frame.elements >= 1 && frame.elements <= 12,
      `${tag}.frame.elements`, "elements must be an integer 1-12");
    if (medium === "social") {
      c.check(Number.isInteger(frame.elements) && frame.elements <= 3, `${tag}.frame.elements`,
        "a social frame carries at most three elements");
    }

    c.check(str(out?.colourSpace).length >= 3, `${tag}.colourSpace`, "colourSpace missing (CMYK / sRGB / FOGRA39 ...)");

    const printIntent = out?.printIntent === true;
    if (medium === "print") {
      c.check(printIntent, `${tag}.printIntent`, "a print output must declare printIntent true");
    }
    if (medium === "pdf") {
      c.check(typeof out?.printIntent === "boolean", `${tag}.printIntent`,
        "a PDF output must declare printIntent true or false - a missing value hides the print claim");
    }

    if (medium === "print" || (medium === "pdf" && printIntent)) {
      const physical = isObj(out?.physical) ? out.physical : {};
      const wMm = physical.widthMm;
      const hMm = physical.heightMm;
      const physOk = isNum(wMm) && isNum(hMm) && wMm > 0 && hMm > 0;
      c.check(physOk, `${tag}.physical`, "print output needs physical widthMm/heightMm");
      if (physOk && Number.isInteger(width) && Number.isInteger(height)) {
        const dpiA = Math.min(width / (wMm / 25.4), height / (hMm / 25.4));
        const dpiB = Math.min(width / (hMm / 25.4), height / (wMm / 25.4));
        const effective = Math.max(dpiA, dpiB);
        if (dpiB > dpiA * 1.05) {
          c.warn(`${tag}.physical`, "physical orientation looks transposed against the canvas; check widthMm/heightMm");
        }
        const spec = isNum(out?.printerSpecDpi) ? out.printerSpecDpi : null;
        if (out?.printerSpecDpi !== null && out?.printerSpecDpi !== undefined && (spec === null || spec < 72 || spec > 1200)) {
          c.fail(`${tag}.printerSpecDpi`, "printerSpecDpi must be a number 72-1200 when supplied");
        }
        const required = spec ?? 300;
        c.note(`${tag} effective dpi = ${effective.toFixed(1)} (required ${required}${spec ? ", printer spec" : ""})`);
        c.check(effective >= required - 0.6, `${tag}.dpi`,
          `effective ${effective.toFixed(1)}dpi against ${required}dpi required - export at the physical size or lower the claim`);
        if (isNum(out?.dpi) && Math.abs(out.dpi - effective) > 3) {
          c.fail(`${tag}.dpi`, `declared ${out.dpi}dpi but the pixels compute to ${effective.toFixed(1)}dpi`);
        }
      }
    }

    if (medium === "pdf" && !printIntent) {
      c.note(`${tag} is a screen-only PDF - no dpi or bleed claim`);
    }

    if (medium === "slides" && Number.isInteger(width) && Number.isInteger(height)) {
      const ratio = width / height;
      const is169 = Math.abs(ratio - 16 / 9) < 0.015;
      const is43 = Math.abs(ratio - 4 / 3) < 0.015;
      c.check(is169 || is43, `${tag}.canvas`, `slide canvas ratio ${ratio.toFixed(3)} is neither 16:9 nor 4:3`);
    }

    if (medium === "social") {
      const key = `${width}x${height}`;
      c.check(SOCIAL_PRESETS.has(key) || str(out?.platformSpec).length >= 3, `${tag}.canvas`,
        `canvas ${key} is not a current preset - name the platform spec sheet in platformSpec`);
    }
  });

  c.check(new Set(outputFiles).size === outputFiles.length, "OUTPUTS",
    "the same export file is declared by more than one output");

  /* ---- critique ------------------------------------------------------ */
  const critique = isObj(rec.critique) ? rec.critique : {};
  const ranAgainst = norm(critique.ranAgainst);
  c.check(outputFiles.includes(ranAgainst), "CRITIQUE.ranAgainst",
    "ranAgainst must be one of the exported outputs, not the source and not memory");

  const items = arr(critique.items);
  const byId = new Map();
  items.forEach((it, i) => {
    const id = str(it?.id);
    if (byId.has(id)) c.fail(`CRITIQUE.items[${i}]`, `duplicate rubric item "${id}"`);
    else byId.set(id, it);
    if (!JUDGE_ITEMS.some((j) => j.id === id)) {
      c.fail(`CRITIQUE.items[${i}]`, `unknown rubric item "${id}" - run --rubric for the canonical list`);
    }
  });

  let acceptedFails = 0;
  for (const judge of JUDGE_ITEMS) {
    const need = judgeNeed(judge, mediaSet);
    const item = byId.get(judge.id);
    if (!need && !item) continue;
    if (need && !item) {
      c.fail(`CRITIQUE.${judge.id}`, `missing judgement item "${judge.id}" (${judge.title})`);
      continue;
    }
    const verdict = str(item?.verdict);
    if (verdict === "n/a") {
      if (need) {
        c.fail(`CRITIQUE.${judge.id}`, `"not applicable" is not allowed for this medium`);
      } else {
        if (str(item?.reason).length < 10) c.fail(`CRITIQUE.${judge.id}.reason`, "n/a needs a reason");
        else c.passed += 1;
      }
      continue;
    }
    if (verdict === "fail") {
      c.fail(`CRITIQUE.${judge.id}`, `judgement item failed - fix it, or record it as accepted-fail with a reason`);
      continue;
    }
    if (!["pass", "accepted-fail"].includes(verdict)) {
      c.fail(`CRITIQUE.${judge.id}.verdict`, 'verdict must be "pass", "accepted-fail", "fail" or "n/a"');
      continue;
    }
    if (verdict === "accepted-fail") {
      acceptedFails += 1;
      if (str(item?.reason).length < 20) {
        c.fail(`CRITIQUE.${judge.id}.reason`, "accepted-fail needs a reason of at least 20 chars");
      }
    }
    const evidence = arr(item?.evidence).map(str).filter(Boolean);
    if (evidence.length === 0) {
      c.fail(`CRITIQUE.${judge.id}.evidence`, "no evidence - attach a file or a countable observation");
      continue;
    }
    let valid = 0;
    for (const entry of evidence) {
      const kind = evidenceKind(entry, c.baseDir);
      if (kind === "file" || kind === "measurement") valid += 1;
      else if (kind === "missing-file") {
        c.fail(`CRITIQUE.${judge.id}.evidence`, `evidence references a missing file: ${short(entry)}`);
      }
    }
    if (valid === 0) {
      c.fail(`CRITIQUE.${judge.id}.evidence`,
        `no evidence resolves to an existing file or a measurement (px/pt/mm/dpi/%/:1/ms or a count): ${short(evidence[0])}`);
    } else {
      c.passed += 1;
    }
    c.rubric.push({ id: judge.id, verdict, evidence: evidence[0] || "" });
  }
  if (acceptedFails > 0) c.note(`accepted-fail items: ${acceptedFails} - each needs a reason and none is a pass`);

  /* ---- handoff ------------------------------------------------------- */
  const handoff = isObj(rec.handoff) ? rec.handoff : {};
  c.check(str(handoff.exportSettings).length >= 10, "HANDOFF.exportSettings",
    "exportSettings missing - format, resolution, colour handling, bleed");
  c.check(str(handoff.colourProfile).length >= 3, "HANDOFF.colourProfile", "colourProfile missing");

  const anyPrint = outputs.some((o) => str(o?.medium) === "print" || (str(o?.medium) === "pdf" && o?.printIntent === true));
  const anyPdf = outputs.some((o) => ["print", "pdf"].includes(str(o?.medium)));
  if (anyPrint) {
    c.check(isNum(handoff.bleedMm) && handoff.bleedMm >= 3, "HANDOFF.bleedMm",
      "print needs bleedMm >= 3 (0 only if the trim is unprinted and the printer confirms)");
    c.check(/cmyk|icc|fogra|gracol|swop|iso\s*12647/i.test(str(handoff.colourProfile)), "HANDOFF.colourProfile",
      "print needs a CMYK/ICC profile name - RGB is a screen preview, not a print claim");
  }
  if (anyPdf) {
    c.check(handoff.fontsEmbedded === true, "HANDOFF.fontsEmbedded",
      "fonts must be embedded for a PDF or print export");
  } else {
    c.passed += 1;
  }

  const handoffFiles = arr(handoff.files).map(norm).filter(Boolean);
  const declared = new Set(outputFiles);
  const delivered = new Set(handoffFiles);
  const missing = [...declared].filter((f) => !delivered.has(f));
  const extra = [...delivered].filter((f) => !declared.has(f));
  c.check(missing.length === 0 && extra.length === 0, "HANDOFF.files",
    `handoff.files must list exactly the outputs (missing: ${missing.join(", ") || "-"}; extra: ${extra.join(", ") || "-"})`);

  /* ---- decisions ----------------------------------------------------- */
  const decisions = arr(rec.decisions);
  c.check(decisions.length >= 3, "DECISIONS", "at least three recorded decisions (what was chosen, what was rejected, why)");
  decisions.forEach((d, i) => {
    const options = arr(d?.options).map(str).filter(Boolean);
    const chosen = str(d?.chosen);
    c.check(str(d?.decision).length >= 5, `DECISIONS[${i}].decision`, "decision missing");
    c.check(options.length >= 2, `DECISIONS[${i}].options`, "at least two options considered");
    c.check(options.includes(chosen), `DECISIONS[${i}].chosen`, "chosen must be one of the listed options");
    c.check(str(d?.why).length >= 20, `DECISIONS[${i}].why`, "why too short to be a reason");
    c.check(typeof d?.reversible === "boolean", `DECISIONS[${i}].reversible`, "reversible must be true or false");
  });

  return c;
}

/* -------------------------------------------------------------------- main */

function parseArgs(argv) {
  const opts = { file: null, json: false, quiet: false, rubric: false };
  for (const raw of argv) {
    if (raw === "--json") opts.json = true;
    else if (raw === "--quiet") opts.quiet = true;
    else if (raw === "--rubric") opts.rubric = true;
    else if (raw === "--help" || raw === "-h") opts.help = true;
    else if (!raw.startsWith("-") && !opts.file) opts.file = raw;
  }
  return opts;
}

function rubricMarkdown() {
  const lines = [
    "| Item | What must be true | Required for | N/A allowed |",
    "|---|---|---|---|",
  ];
  for (const it of JUDGE_ITEMS) {
    const required = it.required === "all" ? "every medium" : it.required.join(", ");
    const na = it.na.length ? it.na.join(", ") : "-";
    lines.push(`| \`${it.id}\` | ${it.title} | ${required} | ${na} |`);
  }
  return lines.join("\n");
}

function printReport(c, opts) {
  const out = [];
  out.push(`creative-designer gate ${VERSION}`);
  out.push(`record: ${opts.file}`);
  out.push(`checks: ${c.passed} passed, ${c.fails.length} failed, ${c.warns.length} warnings`);
  if (c.fails.length) {
    out.push("");
    for (const f of c.fails) out.push(`FAIL  [${f.code}] ${f.message}`);
  }
  if (c.warns.length) {
    out.push("");
    for (const w of c.warns) out.push(`WARN  [${w.code}] ${w.message}`);
  }
  if (c.notes.length) {
    out.push("");
    for (const n of c.notes) out.push(`note  ${n}`);
  }
  out.push("");
  out.push("RUBRIC - judgement, answered by the designer, not by this gate");
  for (const r of c.rubric) {
    out.push(`  ${r.verdict.padEnd(14)} ${r.id.padEnd(28)} ${short(r.evidence, 72)}`);
  }
  out.push("");
  if (c.blocked) {
    out.push(`RESULT: BLOCKED (exit ${EXIT.blocked}) - ${c.blockedReason || "stop condition hit"}`);
  } else if (c.fails.length) {
    out.push(`RESULT: FAIL (exit ${EXIT.fail}) - fix the failing checks above`);
  } else {
    out.push(`RESULT: PASS (exit ${EXIT.pass}) - the measurable decisions are consistent; taste is still yours to defend`);
  }
  return out.join("\n");
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    console.log("node check-design-record.mjs <record.json> [--json] [--quiet]");
    console.log("node check-design-record.mjs --rubric");
    process.exit(EXIT.pass);
  }
  if (opts.rubric) {
    console.log(rubricMarkdown());
    process.exit(EXIT.pass);
  }
  if (!opts.file) {
    console.error("usage: node check-design-record.mjs <record.json> [--json] [--quiet] [--rubric]");
    process.exit(EXIT.usage);
  }

  const recordPath = resolve(process.cwd(), opts.file);
  let raw;
  try {
    raw = readFileSync(recordPath, "utf8");
  } catch (err) {
    console.error(`cannot read record: ${recordPath} (${err.code || err.message})`);
    process.exit(EXIT.usage);
  }
  let rec;
  try {
    rec = JSON.parse(raw);
  } catch (err) {
    console.error(`record is not valid JSON: ${err.message}`);
    process.exit(EXIT.usage);
  }

  const c = validate(rec, recordPath);
  const exit = c.blocked ? EXIT.blocked : c.fails.length ? EXIT.fail : EXIT.pass;

  if (opts.json) {
    console.log(JSON.stringify({
      ok: exit === EXIT.pass,
      blocked: c.blocked,
      exit,
      passed: c.passed,
      fails: c.fails,
      warns: c.warns,
      notes: c.notes,
      rubric: c.rubric,
    }, null, 2));
  } else if (!opts.quiet) {
    console.log(printReport(c, opts));
  }
  process.exit(exit);
}

try {
  main();
} catch (err) {
  console.error(`gate crashed: ${err && err.stack ? err.stack : err}`);
  process.exit(EXIT.usage);
}
