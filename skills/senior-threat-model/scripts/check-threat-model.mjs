#!/usr/bin/env node
/**
 * check-threat-model.mjs — Class B artifact gate for the senior-threat-model skill.
 *
 * Validates one committed THREAT-MODEL.md against the schema the skill defines:
 * required sections and columns, required fields, repository-sourced evidence,
 * cross-references between assets / boundaries / entry points / threats / controls /
 * residual risk, owner roster membership, declared standard editions, and a
 * value+rationale form for every score.
 *
 * It refuses placeholders (TODO, TBD, unknown, <...>) and the four shapes the skill
 * names: an asset with no value, a boundary no entry point crosses, a threat with no
 * boundary, a control with no owner.
 *
 * What it cannot do: prove a threat is real, prove a control works, or render a
 * diagram. It is a floor, not a truth oracle. Peer review is the truth step.
 *
 * Usage:
 *   node check-threat-model.mjs --model <path/to/THREAT-MODEL.md> [--root <repo-root>]
 *
 * Exit codes:
 *   0  the model passes the gate
 *   1  the model is refused; every failure is listed
 *   2  usage or I/O error
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const REQUIRED_SECTIONS = [
  "model control",
  "ownership",
  "scope",
  "assumptions",
  "diagram",
  "assets",
  "trust boundaries",
  "entry points",
  "threats",
  "controls",
  "residual risk",
  "re-model triggers",
];

const ZONES = ["internet", "browser", "partner", "application", "data-store", "admin-plane", "ci-cd", "third-party"];
const CHANNELS = ["internet", "browser", "partner", "internal-service", "operator", "build-deploy", "queue", "scheduled"];
const PROPERTIES = ["confidentiality", "integrity", "non-repudiation", "accountability", "authenticity"];
const AVAILABILITY = ["none", "degraded", "outage"];
const LEVELS = ["critical", "high", "medium", "low"];
const DECISIONS = ["mitigate", "transfer", "accept", "eliminate"];
const STATUSES = ["implemented", "planned"];
const RESIDUAL_NONE = /^none\s*[—–:-]\s*(.{20,})$/i;
const TICKET = /^(#\d+|[A-Z][A-Z0-9]+-\d+|https?:\/\/\S+)$/;

const failures = [];
const warnings = [];

const clip = (s, n = 70) => {
  const t = String(s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const fail = (msg) => failures.push(msg);
const warn = (msg) => warnings.push(msg);
const norm = (s) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const normHeader = (s) => norm(s).replace(/[.:]$/, "");
const normSection = (s) => norm(s).replace(/^\d+[.)]?\s*/, "").replace(/[.:]$/, "");

function isPlaceholder(value) {
  const t = String(value ?? "").trim();
  if (t === "" || /^[—–-]+$/.test(t) || /^\?+$/.test(t)) return true;
  if (/^(todo|tbd|fixme|unknown|n\/a|na|none|\.\.\.)$/i.test(t)) return true;
  if (/\b(todo|tbd|fixme|unknown)\b/i.test(t)) return true;
  // A cell that is exactly one <...> token is a template placeholder. Embedded angle
  // brackets stay legal: an XSS scenario may legitimately discuss `<script>` or `<img …>`.
  if (/^<[^>\n]*>$/.test(t)) return true;
  return false;
}

function requiredText(where, column, value, min) {
  const raw = String(value ?? "").trim();
  if (raw === "") {
    fail(`${where}: ${column} is empty`);
    return "";
  }
  if (isPlaceholder(raw)) {
    fail(`${where}: ${column} is a placeholder (${clip(raw)}); fill it in or remove the row`);
    return "";
  }
  if (raw.length < min) {
    fail(`${where}: ${column} is ${raw.length} chars, minimum ${min} (${clip(raw)})`);
    return "";
  }
  return raw;
}

const EXT =
  /\.(php|phtml|js|mjs|cjs|ts|tsx|jsx|py|rb|go|java|kt|cs|sql|json|ya?ml|xml|env|ini|conf|sh|ps1|md|blade\.php|tf|toml|lock)$/i;

function stripLineSuffix(tok) {
  return tok.replace(/:\d+(?:-\d+)?$/, "").replace(/#L\d+$/, "");
}

function pathTokens(value) {
  return [...String(value ?? "").matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
}

function looksLikePath(tok) {
  if (/^https?:\/\//i.test(tok)) return false;
  if (/\s/.test(tok)) return false;
  if (tok.includes("*")) return false;
  const t = stripLineSuffix(tok);
  if (t.startsWith("./") || t.startsWith("../")) return true;
  return EXT.test(t);
}

function checkPathTokens(where, value, root) {
  for (const tok of pathTokens(value)) {
    if (!looksLikePath(tok)) continue;
    const relTok = stripLineSuffix(tok);
    if (path.isAbsolute(relTok)) {
      fail(`${where}: '${clip(tok)}' is an absolute path; use a repository-relative path`);
      continue;
    }
    const abs = path.resolve(root, relTok);
    const rel = path.relative(root, abs);
    if (rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
      fail(`${where}: '${clip(tok)}' escapes --root ${root}`);
      continue;
    }
    try {
      if (!existsSync(abs) || !statSync(abs).isFile()) {
        fail(`${where}: '${clip(tok)}' does not exist under --root ${root}`);
      }
    } catch {
      fail(`${where}: '${clip(tok)}' cannot be read under --root ${root}`);
    }
  }
}

function isIsoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function levelReason(where, column, value, minReason) {
  const raw = String(value ?? "").trim();
  const m = raw.match(/^(critical|high|medium|low)\s*[—–:-]\s*(.+)$/i);
  if (!m) {
    fail(`${where}: ${column} must be '<critical|high|medium|low> — <reason>' (got ${clip(raw)})`);
    return null;
  }
  const reason = m[2].trim();
  if (isPlaceholder(reason) || reason.length < minReason) {
    fail(`${where}: ${column} reason must be at least ${minReason} chars and not a placeholder (got ${clip(reason)})`);
    return m[1].toLowerCase();
  }
  return m[1].toLowerCase();
}

function strideValue(value) {
  const k = norm(value).replace(/[^a-z]+/g, " ").trim();
  const map = {
    s: "spoofing",
    t: "tampering",
    r: "repudiation",
    i: "information disclosure",
    d: "denial of service",
    e: "elevation of privilege",
    spoofing: "spoofing",
    tampering: "tampering",
    repudiation: "repudiation",
    "information disclosure": "information disclosure",
    "info disclosure": "information disclosure",
    "denial of service": "denial of service",
    dos: "denial of service",
    "elevation of privilege": "elevation of privilege",
    "privilege escalation": "elevation of privilege",
  };
  return map[k] ?? null;
}

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  const cells = [];
  let buf = "";
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") {
      buf += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

// ---------- read input ----------

const argv = process.argv.slice(2);
let modelArg = null;
let rootArg = null;
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === "--help" || a === "-h") {
    console.log(
      "Usage: node check-threat-model.mjs --model <THREAT-MODEL.md> [--root <repo-root>]\n" +
        "Exit 0 = passed, 1 = refused, 2 = usage/I-O error.",
    );
    process.exit(0);
  } else if (a === "--model") {
    modelArg = argv[++i] ?? null;
  } else if (a === "--root") {
    rootArg = argv[++i] ?? null;
  } else if (a.startsWith("--")) {
    console.error(`check-threat-model: unknown option ${a}`);
    process.exit(2);
  } else if (modelArg === null) {
    modelArg = a;
  } else {
    console.error(`check-threat-model: unexpected argument ${a}`);
    process.exit(2);
  }
}
if (!modelArg) {
  console.error("check-threat-model: --model <path> is required");
  process.exit(2);
}

const modelPath = path.resolve(modelArg);
const root = path.resolve(rootArg ?? process.cwd());
if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`check-threat-model: --root ${root} is not a directory`);
  process.exit(2);
}
let raw;
try {
  raw = readFileSync(modelPath, "utf8");
} catch (err) {
  console.error(`check-threat-model: cannot read ${modelPath}: ${err.message}`);
  process.exit(2);
}
if (!statSync(modelPath).isFile()) {
  console.error(`check-threat-model: ${modelPath} is not a file`);
  process.exit(2);
}

// ---------- structure ----------

let text = raw.replace(/^\uFEFF/, "");
text = text.replace(/\r\n?/g, "\n");
// Blank out HTML comments while preserving line numbers.
text = text.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ""));

const lines = text.split("\n");
const h1Line = lines.find((l) => /^#\s+\S/.test(l));
if (!h1Line || !/^#\s+threat model\b/i.test(h1Line)) {
  fail("the file needs an H1 '# Threat model — <system>' as its title");
}

// Extract fenced blocks (mermaid diagrams), blank them for table parsing.
const fences = [];
{
  let open = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const fence = line.match(/^\s*```+\s*([A-Za-z0-9_-]*)\s*$/);
    if (fence) {
      if (open) {
        fences.push({ lang: open.lang, body: open.body, line: open.line, end: i });
        open = null;
      } else {
        open = { lang: (fence[1] || "").toLowerCase(), line: i, body: [] };
      }
      lines[i] = "";
    } else if (open) {
      open.body.push(line);
      lines[i] = "";
    }
  }
  if (open) {
    fail(`unterminated code fence opened at line ${open.line + 1}`);
    fences.push({ lang: open.lang, body: open.body, line: open.line, end: lines.length });
  }
}

// Split into H2 sections.
const sections = [];
let current = { title: "(preamble)", line: 0, lines: [] };
sections.push(current);
for (let i = 0; i < lines.length; i += 1) {
  const m = lines[i].match(/^##\s+(.+?)\s*$/);
  if (m) {
    current = { title: m[1], line: i + 1, lines: [] };
    sections.push(current);
  } else {
    current.lines.push({ text: lines[i], line: i + 1 });
  }
}
const byTitle = new Map();
for (const sec of sections) {
  const key = normSection(sec.title);
  if (byTitle.has(key)) fail(`duplicate section '${sec.title}' (line ${sec.line})`);
  else byTitle.set(key, sec);
}
for (const wanted of REQUIRED_SECTIONS) {
  if (!byTitle.has(wanted)) fail(`missing required section '## … ${wanted}'`);
}

const section = (name) => byTitle.get(name) ?? null;

// ---------- table parsing ----------

function parseTable(sec, name, { allowEmpty = false } = {}) {
  if (!sec) return null;
  const groups = [];
  let group = null;
  for (const row of sec.lines) {
    if (/^\s*\|/.test(row.text)) {
      if (!group) {
        group = { line: row.line, rows: [] };
        groups.push(group);
      }
      group.rows.push(row);
    } else {
      group = null;
    }
  }
  if (groups.length === 0) {
    fail(`section '${name}': needs a markdown table`);
    return null;
  }
  if (groups.length > 1) {
    fail(`section '${name}': found ${groups.length} tables; keep exactly one`);
  }
  const g = groups[0];
  if (g.rows.length < 2) {
    fail(`section '${name}': table needs a header and a separator row (line ${g.line})`);
    return null;
  }
  const header = splitRow(g.rows[0].text).map(normHeader);
  if (header.some((h) => h === "")) fail(`section '${name}': empty header cell (line ${g.line})`);
  const sep = g.rows[1].text;
  if (!/^\s*\|?[\s:|-]+\|?\s*$/.test(sep) || !sep.includes("-")) {
    fail(`section '${name}': line ${g.rows[1].line} is not a table separator`);
  }
  if (g.rows.length < 3) {
    if (!allowEmpty) fail(`section '${name}': table has no data rows (line ${g.line})`);
    return { name, header, rows: [] };
  }
  const rows = [];
  for (const r of g.rows.slice(2)) {
    const cells = splitRow(r.text);
    if (cells.length !== header.length) {
      fail(
        `section '${name}': line ${r.line} has ${cells.length} cells, header has ${header.length}; escape a literal pipe as \\|`,
      );
      continue;
    }
    const obj = { __line: r.line };
    header.forEach((h, idx) => {
      if (Object.prototype.hasOwnProperty.call(obj, h)) {
        fail(`section '${name}': duplicate column '${h}' in header`);
      }
      obj[h] = cells[idx];
    });
    rows.push(obj);
  }
  return { name, header, rows };
}

function needColumns(table, name, cols) {
  if (!table) return;
  for (const col of cols) {
    if (!table.header.includes(col)) {
      fail(`section '${name}': missing column '${col}' (found: ${table.header.join(", ")})`);
    }
  }
}

// ---------- model control ----------

const controlTable = parseTable(section("model control"), "model control");
needColumns(controlTable, "model control", ["field", "value"]);
const control = new Map();
if (controlTable) {
  for (const row of controlTable.rows) {
    const field = normHeader(row.field ?? "");
    if (!field) continue;
    if (control.has(field)) fail(`model control: field '${row.field}' appears twice (line ${row.__line})`);
    control.set(field, String(row.value ?? "").trim());
  }
}
const fieldNames = [
  "system",
  "design version",
  "model date",
  "risk tolerance",
  "model owner",
  "peer review",
  "standards editions",
  "build and ops path",
  "cross-check",
];
for (const f of fieldNames) {
  if (!control.has(f)) fail(`model control: missing required field '${f}'`);
}
const field = (f) => control.get(f) ?? "";

requiredText("model control: System", "value", field("system"), 3);
requiredText("model control: Design version", "value", field("design version"), 4);
requiredText("model control: Risk tolerance", "value", field("risk tolerance"), 25);

const modelDate = field("model date").trim();
if (!isIsoDate(modelDate)) fail(`model control: Model date '${clip(modelDate)}' must be YYYY-MM-DD`);
const modelOwner = field("model owner").trim();
if (!/^OWNER-[A-Z0-9]+$/.test(modelOwner)) {
  fail(`model control: Model owner '${clip(modelOwner)}' must be an owner ID from the Ownership table (OWNER-…)`);
}

const standards = field("standards editions").trim();
if (!requiredText("model control: Standards editions", "value", standards, 10)) {
  // already failed
} else if (!/\b(19|20)\d{2}\b/.test(standards) && !/\bv?\d+\.\d+/.test(standards)) {
  fail("model control: Standards editions must name the edition/version you applied (e.g. 'ASVS v5.0.0', 'CWE Top 25:2025')");
}

const buildOps = field("build and ops path").trim();
let buildInScope = false;
if (/^in scope$/i.test(buildOps)) {
  buildInScope = true;
} else {
  const m = buildOps.match(/^out of scope\s*[—–:-]\s*(.+)$/i);
  if (!m) {
    fail("model control: Build and ops path must be 'in scope' or 'out of scope — <reason>'");
  } else if (isPlaceholder(m[1]) || m[1].trim().length < 25) {
    fail("model control: Build and ops path out-of-scope reason must be at least 25 chars");
  }
}

const crossCheck = field("cross-check").trim();
if (/^none\b/i.test(crossCheck)) {
  if (!RESIDUAL_NONE.test(crossCheck)) {
    fail("model control: Cross-check 'none' needs a reason: 'none — <why>' (at least 20 chars)");
  }
} else {
  requiredText("model control: Cross-check", "value", crossCheck, 25);
}

// ---------- ownership ----------

const ownerTable = parseTable(section("ownership"), "ownership");
needColumns(ownerTable, "ownership", ["id", "name", "remit"]);
const owners = new Map();
if (ownerTable) {
  for (const row of ownerTable.rows) {
    const where = `ownership ${row.id ?? "?"}`;
    const id = String(row.id ?? "").trim();
    if (!/^OWNER-[A-Z0-9]+$/.test(id)) {
      fail(`${where}: owner ID '${clip(id)}' must match OWNER-<alnum>`);
      continue;
    }
    if (owners.has(id)) fail(`${where}: duplicate owner ID ${id}`);
    const ownerName = requiredText(where, "Name", row.name, 2);
    const remit = requiredText(where, "Remit", row.remit, 5);
    owners.set(id, { name: ownerName, remit });
  }
  if (ownerTable.rows.length === 0) fail("ownership: needs at least one owner row");
}
if (owners.size === 0) fail("ownership: no usable owner rows");

if (modelOwner && !owners.has(modelOwner)) {
  fail(`model control: Model owner '${modelOwner}' is not in the Ownership table`);
}

// ---------- peer review ----------

const peerRaw = field("peer review").trim();
const peer = peerRaw.match(/^(.+?)\s+(\d{4}-\d{2}-\d{2})$/);
if (!peer) {
  fail("model control: Peer review must be '<reviewer name> <YYYY-MM-DD>' — a threat model nobody else walked is not done");
} else {
  const [, reviewer, reviewDate] = peer;
  if (reviewer.trim().length < 3) fail("model control: Peer review name is too short");
  if (!isIsoDate(reviewDate)) fail(`model control: Peer review date '${reviewDate}' must be a real YYYY-MM-DD`);
  if (isIsoDate(modelDate) && isIsoDate(reviewDate) && reviewDate < modelDate) {
    fail("model control: Peer review date is before the model date");
  }
  const ownerRecord = owners.get(modelOwner);
  if (ownerRecord && norm(reviewer) === norm(ownerRecord.name)) {
    fail("model control: Peer review must be by someone other than the model owner");
  }
}

// ---------- scope ----------

const scopeSec = section("scope");
if (scopeSec) {
  const body = scopeSec.lines
    .map((l) => l.text.trim())
    .filter((l) => l && !l.startsWith("|"))
    .join(" ")
    .trim();
  if (body.length < 120) {
    fail(`scope: needs a paragraph of at least 120 chars (got ${body.length})`);
  } else if (isPlaceholder(body)) {
    fail("scope: contains a placeholder");
  }
  if (pathTokens(body).length === 0) {
    fail("scope: must name at least one repository path in backticks, proving the scope was derived from the repository");
  }
  checkPathTokens("scope", body, root);
}

// ---------- assumptions ----------

const assumptionTable = parseTable(section("assumptions"), "assumptions");
needColumns(assumptionTable, "assumptions", ["id", "assumption", "status", "evidence or consequence"]);
const assumptions = new Map();
if (assumptionTable) {
  for (const row of assumptionTable.rows) {
    const where = `assumption ${row.id ?? "?"}`;
    const id = String(row.id ?? "").trim();
    if (!/^ASM-\d+$/.test(id)) {
      fail(`${where}: ID must match ASM-<number>`);
      continue;
    }
    if (assumptions.has(id)) fail(`${where}: duplicate ID`);
    requiredText(where, "Assumption", row.assumption, 20);
    const status = norm(row.status);
    if (status !== "verified" && status !== "unverified") {
      fail(`${where}: Status must be 'verified' or 'unverified' (got '${clip(row.status)}')`);
    }
    const proof = String(row["evidence or consequence"] ?? "").trim();
    if (status === "verified") {
      if (pathTokens(proof).length === 0) {
        fail(`${where}: verified assumption needs a backticked repository path in 'Evidence or consequence'`);
      }
      checkPathTokens(`${where} evidence`, proof, root);
    } else {
      requiredText(where, "Evidence or consequence", proof, 30);
    }
    assumptions.set(id, { status });
  }
  if (assumptionTable.rows.length === 0) fail("assumptions: at least one assumption row is required");
}

// ---------- assets ----------

const assetTable = parseTable(section("assets"), "assets");
needColumns(assetTable, "assets", ["id", "asset", "value", "properties", "availability impact", "evidence"]);
const assets = new Map();
if (assetTable) {
  for (const row of assetTable.rows) {
    const where = `asset ${row.id ?? "?"}`;
    const id = String(row.id ?? "").trim();
    if (!/^A-\d+$/.test(id)) {
      fail(`${where}: ID must match A-<number>`);
      continue;
    }
    if (assets.has(id)) fail(`${where}: duplicate ID`);
    const assetName = requiredText(where, "Asset", row.asset, 3);
    const value = levelReason(where, "Value", row.value, 15);
    if (!value) {
      fail(`${where}: every asset needs a stated value, not a bare row`);
    }
    const props = String(row.properties ?? "")
      .split(",")
      .map((s) => norm(s))
      .filter(Boolean);
    if (props.length === 0) {
      fail(`${where}: Properties must name at least one of ${PROPERTIES.join(", ")}`);
    }
    for (const p of props) {
      if (p === "availability") {
        fail(`${where}: availability is a reliability property here — use the 'Availability impact' column, not 'Properties'`);
      } else if (!PROPERTIES.includes(p)) {
        fail(`${where}: unknown property '${clip(p)}'; allowed: ${PROPERTIES.join(", ")}`);
      }
    }
    const avail = norm(row["availability impact"]);
    if (!AVAILABILITY.includes(avail)) {
      fail(`${where}: Availability impact must be one of ${AVAILABILITY.join(", ")}`);
    }
    const evidence = requiredText(where, "Evidence", row.evidence, 10);
    checkPathTokens(`${where} evidence`, evidence, root);
    assets.set(id, { value, props });
  }
  if (assetTable.rows.length === 0) fail("assets: needs at least one asset row");
}

// ---------- boundaries ----------

const boundaryTable = parseTable(section("trust boundaries"), "trust boundaries");
needColumns(boundaryTable, "trust boundaries", ["id", "boundary", "from", "to", "data crossing"]);
const boundaries = new Map();
if (boundaryTable) {
  for (const row of boundaryTable.rows) {
    const where = `boundary ${row.id ?? "?"}`;
    const id = String(row.id ?? "").trim();
    if (!/^B-\d+$/.test(id)) {
      fail(`${where}: ID must match B-<number>`);
      continue;
    }
    if (boundaries.has(id)) fail(`${where}: duplicate ID`);
    requiredText(where, "Boundary", row.boundary, 5);
    const from = norm(row.from);
    const to = norm(row.to);
    if (!ZONES.includes(from)) fail(`${where}: From '${clip(row.from)}' must be one of ${ZONES.join(", ")}`);
    if (!ZONES.includes(to)) fail(`${where}: To '${clip(row.to)}' must be one of ${ZONES.join(", ")}`);
    if (from && from === to) fail(`${where}: From and To are the same zone '${from}' — a boundary where trust does not change`);
    requiredText(where, "Data crossing", row["data crossing"], 10);
    boundaries.set(id, { from, to });
  }
  if (boundaryTable.rows.length === 0) fail("trust boundaries: needs at least one boundary row");
}

// ---------- entry points ----------

const entryTable = parseTable(section("entry points"), "entry points");
needColumns(entryTable, "entry points", ["id", "entry point", "channel", "auth", "validation", "boundary"]);
const entries = new Map();
if (entryTable) {
  for (const row of entryTable.rows) {
    const where = `entry point ${row.id ?? "?"}`;
    const id = String(row.id ?? "").trim();
    if (!/^EP-\d+$/.test(id)) {
      fail(`${where}: ID must match EP-<number>`);
      continue;
    }
    if (entries.has(id)) fail(`${where}: duplicate ID`);
    requiredText(where, "Entry point", row["entry point"], 5);
    const channel = norm(row.channel);
    if (!CHANNELS.includes(channel)) {
      fail(`${where}: Channel '${clip(row.channel)}' must be one of ${CHANNELS.join(", ")}`);
    }
    const auth = String(row.auth ?? "").trim();
    if (!/^none$/i.test(auth)) requiredText(where, "Auth", auth, 3);
    const validation = String(row.validation ?? "").trim();
    if (!/^none$/i.test(validation)) requiredText(where, "Validation", validation, 3);
    const refs = String(row.boundary ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (refs.length === 0) fail(`${where}: Boundary must list at least one boundary ID (comma-separated)`);
    for (const ref of refs) {
      if (!boundaries.has(ref)) fail(`${where}: Boundary '${ref}' is not in the trust boundary table`);
    }
    entries.set(id, { channel, boundaries: refs });
  }
  if (entryTable.rows.length === 0) fail("entry points: needs at least one entry point row");
}

if (buildInScope) {
  const buildEntry = [...entries.values()].some((e) => e.channel === "build-deploy" || e.channel === "operator");
  if (!buildEntry) {
    fail("model control: 'Build and ops path: in scope' requires at least one entry point with channel build-deploy or operator");
  }
}

for (const [id] of boundaries) {
  const crossed = [...entries.values()].some((e) => e.boundaries.includes(id));
  if (!crossed) fail(`boundary ${id}: no entry point crosses it; add the flow that crosses this boundary or drop the boundary`);
}

// ---------- threats ----------

const threatTable = parseTable(section("threats"), "threats");
needColumns(threatTable, "threats", [
  "id",
  "stride",
  "boundary",
  "entry point",
  "asset",
  "scenario",
  "weakness",
  "likelihood",
  "impact",
  "decision",
]);
const threats = new Map();
if (threatTable) {
  for (const row of threatTable.rows) {
    const where = `threat ${row.id ?? "?"}`;
    const id = String(row.id ?? "").trim();
    if (!/^T-\d+$/.test(id)) {
      fail(`${where}: ID must match T-<number>`);
      continue;
    }
    if (threats.has(id)) fail(`${where}: duplicate ID`);
    const stride = strideValue(row.stride);
    if (!stride) fail(`${where}: STRIDE '${clip(row.stride)}' must be one of ${["spoofing", "tampering", "repudiation", "information disclosure", "denial of service", "elevation of privilege"].join(", ")}`);
    const boundaryRef = String(row.boundary ?? "").trim();
    if (!boundaries.has(boundaryRef)) {
      fail(`${where}: Boundary '${clip(boundaryRef)}' is not in the trust boundary table — a threat with no boundary is not modelled`);
    }
    const entryRef = String(row["entry point"] ?? "").trim();
    const entry = entries.get(entryRef);
    if (!entry) {
      fail(`${where}: Entry point '${clip(entryRef)}' is not in the entry-point table`);
    } else if (boundaryRef && !entry.boundaries.includes(boundaryRef)) {
      fail(`${where}: entry point ${entryRef} does not cross boundary ${boundaryRef} (it lists ${entry.boundaries.join(", ")})`);
    }
    const assetRef = String(row.asset ?? "").trim();
    if (!assets.has(assetRef)) fail(`${where}: Asset '${clip(assetRef)}' is not in the asset table`);
    const scenario = requiredText(where, "Scenario", row.scenario, 40);
    if (scenario) {
      const weakness = String(row.weakness ?? "").trim();
      if (norm(scenario) === norm(weakness) || norm(scenario) === norm(stride)) {
        fail(`${where}: Scenario names a category, not a scenario; write the concrete path`);
      }
    }
    const weakness = String(row.weakness ?? "").trim();
    if (!/^(CWE-\d+|LLM\d{2}|API\d{1,2}(:\d{4})?|A\d{2}(:\d{4})?)$/i.test(weakness)) {
      fail(`${where}: Weakness '${clip(weakness)}' must be CWE-<n>, LLM<nn>, API<n>, or A<nn> (optionally with :year)`);
    }
    levelReason(where, "Likelihood", row.likelihood, 10);
    levelReason(where, "Impact", row.impact, 10);
    const decision = norm(row.decision);
    if (!DECISIONS.includes(decision)) {
      fail(`${where}: Decision '${clip(row.decision)}' must be one of ${DECISIONS.join(", ")}`);
    }
    threats.set(id, { stride, boundary: boundaryRef, entry: entryRef, asset: assetRef, decision });
  }
  if (threatTable.rows.length === 0) fail("threats: needs at least one threat row");
}

for (const [id] of boundaries) {
  const covered = [...threats.values()].some((t) => t.boundary === id);
  if (!covered) fail(`boundary ${id}: no threat names it — the model ranked the box, not the boundary`);
}

// ---------- controls ----------

const controlRows = parseTable(section("controls"), "controls", { allowEmpty: true });
needColumns(controlRows, "controls", [
  "id",
  "threat",
  "owner",
  "control",
  "standard",
  "verification",
  "detection",
  "status",
  "ticket",
]);
const controls = new Map();
const STANDARD_ASVS = /^ASVS v?\d+\.\d+\.\d+-\d+\.\d+\.\d+$/i;
const STANDARD_NIST = /^NIST [A-Z]{2}-\d+(\(\d+\))?$/;
const STANDARD_CIS = /^CIS \d+\.\d+$/;
if (controlRows) {
  for (const row of controlRows.rows) {
    const where = `control ${row.id ?? "?"}`;
    const id = String(row.id ?? "").trim();
    if (!/^C-\d+$/.test(id)) {
      fail(`${where}: ID must match C-<number>`);
      continue;
    }
    if (controls.has(id)) fail(`${where}: duplicate ID`);
    const threatRef = String(row.threat ?? "").trim();
    const threat = threats.get(threatRef);
    if (!threat) {
      fail(`${where}: Threat '${clip(threatRef)}' is not in the threat table`);
    } else if (threat.decision === "accept") {
      fail(`${where}: threat ${threatRef} is accepted — record it in Residual risk, not Controls`);
    }
    const ownerRef = String(row.owner ?? "").trim();
    if (!owners.has(ownerRef)) {
      fail(`${where}: Owner '${clip(ownerRef)}' is not in the Ownership table — a control with no owner is not a control`);
    }
    requiredText(where, "Control", row.control, 25);
    const standard = String(row.standard ?? "").trim();
    if (!(STANDARD_ASVS.test(standard) || STANDARD_NIST.test(standard) || STANDARD_CIS.test(standard))) {
      fail(`${where}: Standard '${clip(standard)}' must be 'ASVS v5.0.0-1.2.5', 'NIST AC-2' or 'CIS 16.12'`);
    } else {
      const family = /^ASVS/i.test(standard) ? "ASVS" : /^NIST/i.test(standard) ? "NIST" : "CIS";
      if (!new RegExp(`\\b${family}\\b`, "i").test(standards)) {
        fail(`${where}: cites ${family} but 'Standards editions' does not declare ${family}`);
      }
    }
    const verification = requiredText(where, "Verification", row.verification, 15);
    if (verification && pathTokens(verification).length === 0) {
      fail(`${where}: Verification must name a runnable command, rule or path in backticks (e.g. \`phpunit --filter X\`)`);
    }
    checkPathTokens(`${where} verification`, verification, root);
    const detection = String(row.detection ?? "").trim();
    if (RESIDUAL_NONE.test(detection)) {
      // explicit none with a reason
    } else if (detection.length < 10 || isPlaceholder(detection)) {
      fail(`${where}: Detection must name a log/metric/alert in backticks, or 'none — <reason>' (at least 20 chars)`);
    } else if (pathTokens(detection).length === 0) {
      fail(`${where}: Detection must name the signal in backticks, or say 'none — <reason>'`);
    }
    checkPathTokens(`${where} detection`, detection, root);
    const status = norm(row.status);
    if (!STATUSES.includes(status)) {
      fail(`${where}: Status '${clip(row.status)}' must be 'implemented' or 'planned'`);
    }
    const ticket = String(row.ticket ?? "").trim();
    if (status === "planned") {
      if (!TICKET.test(ticket)) {
        fail(`${where}: planned control needs a ticket reference (#123, TEAM-45 or a URL), got '${clip(ticket)}'`);
      }
    } else if (status === "implemented") {
      if (!/^[—–-]$/.test(ticket) && !TICKET.test(ticket)) {
        fail(`${where}: implemented control Ticket must be '—' or a ticket reference, got '${clip(ticket)}'`);
      }
    }
    controls.set(id, { threat: threatRef, owner: ownerRef, status });
  }

}

for (const [id, threat] of threats) {
  if (threat.decision !== "accept" && ![...controls.values()].some((c) => c.threat === id)) {
    fail(`threat ${id}: decision '${threat.decision}' needs at least one control row with an owner and a verification`);
  }
}

// ---------- residual risk ----------

const residualTable = parseTable(section("residual risk"), "residual risk", { allowEmpty: true });
needColumns(residualTable, "residual risk", ["threat", "residual risk", "detection", "review date", "accepted by"]);
const residual = new Map();
if (residualTable) {
  for (const row of residualTable.rows) {
    const threatRef = String(row.threat ?? "").trim();
    const where = `residual risk ${threatRef || "?"}`;
    const threat = threats.get(threatRef);
    if (!threat) {
      fail(`${where}: Threat '${clip(threatRef)}' is not in the threat table`);
      continue;
    }
    if (threat.decision !== "accept") {
      fail(`${where}: threat ${threatRef} is '${threat.decision}', not 'accept' — residual risk is recorded for accepted risk`);
    }
    if (residual.has(threatRef)) fail(`${where}: duplicate residual row for ${threatRef}`);
    requiredText(where, "Residual risk", row["residual risk"], 30);
    const detection = String(row.detection ?? "").trim();
    if (!RESIDUAL_NONE.test(detection)) {
      if (detection.length < 10 || isPlaceholder(detection)) {
        fail(`${where}: Detection must name the signal in backticks, or 'none — <reason>'`);
      } else if (pathTokens(detection).length === 0) {
        fail(`${where}: Detection must name the log/metric/alert in backticks, or say 'none — <reason>'`);
      }
    }
    checkPathTokens(`${where} detection`, detection, root);
    const reviewDate = String(row["review date"] ?? "").trim();
    if (!isIsoDate(reviewDate)) {
      fail(`${where}: Review date '${clip(reviewDate)}' must be YYYY-MM-DD`);
    } else if (isIsoDate(modelDate) && reviewDate <= modelDate) {
      fail(`${where}: Review date must be after the model date (${modelDate})`);
    }
    const acceptedBy = String(row["accepted by"] ?? "").trim();
    if (!owners.has(acceptedBy)) {
      fail(`${where}: Accepted by '${clip(acceptedBy)}' is not in the Ownership table`);
    }
    residual.set(threatRef, true);
  }

}

for (const [id, threat] of threats) {
  if (threat.decision === "accept" && !residual.has(id)) {
    fail(`threat ${id}: decision 'accept' needs a Residual risk row with a detection, an expiry date and an accepting owner`);
  }
}

// ---------- diagram (depends on boundary IDs) ----------

const diagramSec = section("diagram");
if (diagramSec) {
  const blocks = fences.filter((f) => f.line + 1 >= diagramSec.line && f.line + 1 <= (diagramSec.line + diagramSec.lines.length));
  const mermaid = blocks.filter((b) => b.lang === "mermaid");
  if (mermaid.length === 0) {
    fail("diagram: needs a fenced ```mermaid data-flow diagram");
  } else {
    const body = mermaid.map((b) => b.body.join("\n")).join("\n");
    if (!/(-->|---|==>|-\.->)/.test(body)) fail("diagram: mermaid block has no edges");
    for (const [id] of boundaries) {
      const re = new RegExp(`(^|[^A-Za-z0-9-])${id}([^A-Za-z0-9-]|$)`);
      if (!re.test(body)) fail(`diagram: boundary ${id} is not marked in the mermaid diagram — the diagram and the boundary table disagree`);
    }
  }
}

// ---------- re-model triggers ----------

const triggerSec = section("re-model triggers");
if (triggerSec) {
  const bullets = triggerSec.lines
    .map((l) => l.text.trim())
    .filter((l) => /^[-*]\s+/.test(l))
    .map((l) => l.replace(/^[-*]\s+/, "").trim());
  if (bullets.length < 2) fail(`re-model triggers: needs at least 2 triggers (got ${bullets.length})`);
  for (const b of bullets) {
    if (isPlaceholder(b) || b.length < 15) fail(`re-model triggers: '${clip(b)}' is too short or a placeholder`);
  }
  if (bullets.length > 0 && !bullets.some((b) => /\b(B-\d+|EP-\d+|A-\d+|T-\d+)\b/.test(b))) {
    fail("re-model triggers: at least one trigger must name the boundary, entry point, asset or threat that would force a re-model");
  }
}

// ---------- warnings ----------

const threatenedAssets = new Set([...threats.values()].map((t) => t.asset));
for (const id of assets.keys()) {
  if (!threatenedAssets.has(id)) warn(`asset ${id} is not named by any threat — confirm it needs no threat or drop it`);
}
const threatenedEntries = new Set([...threats.values()].map((t) => t.entry));
for (const id of entries.keys()) {
  if (!threatenedEntries.has(id)) warn(`entry point ${id} is not named by any threat — confirm it needs no threat`);
}

// ---------- report ----------

const counts = {
  assets: assets.size,
  boundaries: boundaries.size,
  entryPoints: entries.size,
  threats: threats.size,
  controls: controls.size,
  accepted: residual.size,
};

if (failures.length > 0) {
  console.error(`THREAT-MODEL CHECK: FAIL — ${failures.length} problem${failures.length === 1 ? "" : "s"}`);
  console.error(`  model: ${modelPath}`);
  console.error(`  root:  ${root}`);
  for (const f of failures) console.error(`  FAIL ${f}`);
  if (warnings.length) {
    console.error(`  ${warnings.length} warning${warnings.length === 1 ? "" : "s"}:`);
    for (const w of warnings) console.error(`  WARN ${w}`);
  }
  console.error("  Refused. Fix the model; do not weaken the checker or delete rows to pass.");
  // exitCode, not process.exit: a long failure list must not be truncated on a pipe.
  process.exitCode = 1;
} else {
  console.log("THREAT-MODEL CHECK: PASS");
  console.log(`  model: ${modelPath}`);
  console.log(`  root:  ${root}`);
  console.log(
    `  assets: ${counts.assets}  boundaries: ${counts.boundaries}  entry points: ${counts.entryPoints}  threats: ${counts.threats}  controls: ${counts.controls}  accepted: ${counts.accepted}`,
  );
  if (warnings.length) {
    console.log(`  warnings: ${warnings.length}`);
    for (const w of warnings) console.log(`  WARN ${w}`);
  }
  process.exitCode = 0;
}
