#!/usr/bin/env node
/**
 * check-diagrams.mjs — Class B artifact gate for the `diagram-and-wireframe` skill.
 *
 * Validates one diagram set (`diagram-set.json`) and every text source it registers:
 * schema, required fields, sourcing, placeholders, internal consistency, and a structural
 * lint of each source (Mermaid / D2 / DOT / PlantUML / ASCII).
 *
 *   node scripts/check-diagrams.mjs <diagram-set.json>
 *
 *   exit 0  every check passed
 *   exit 1  one or more findings (they are printed, rule id first)
 *   exit 2  usage error, unreadable set, or unreadable source
 *
 * LIMITS, stated so nobody over-trusts the gate:
 *  - This is a structural lint of a documented subset, not a full parser. It proves the required
 *    structure is present. Only running the renderer proves the renderer accepts the file, and a
 *    render is a recorded value (`presented`) here, not a claim this script can make.
 *  - Node counts are derived from declared ids on edge endpoints and node declarations. The count
 *    is printed so a human can argue with it; the budget is the skill's own house convention.
 *  - C12 (edge labels) is skipped by design for `kind: class` (the arrowhead is the verb) and for
 *    `format: ascii` (no edges). Every other supported pair is audited.
 *  - A (kind, format) pair outside KIND_FORMATS is refused by C06 rather than silently unlinted:
 *    the gate only accepts pairs it can actually audit.
 *
 * Zero dependencies. Node >= 18.
 */
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { resolve, dirname, join, extname, relative, sep } from "node:path";

// ── vocabulary ────────────────────────────────────────────────────────────────────────────────

const FORMAT_EXT = {
  mermaid: [".mmd", ".mermaid"],
  d2: [".d2"],
  dot: [".dot", ".gv"],
  plantuml: [".puml", ".plantuml", ".pu"],
  ascii: [".txt"],
};

// Only pairs this script can audit. Anything else is refused by C06.
const KIND_FORMATS = {
  wireframe: ["ascii"],
  flowchart: ["mermaid", "dot", "d2"],
  sequence: ["mermaid", "plantuml"],
  erd: ["mermaid", "dot"],
  state: ["mermaid", "plantuml"],
  "c4-context": ["mermaid", "d2"],
  "c4-container": ["mermaid", "d2"],
  "c4-deployment": ["mermaid", "d2"],
  class: ["mermaid", "plantuml"],
};

const RENDERERS = {
  mermaid: ["mermaid-cli", "mmdc"],
  d2: ["d2 "],
  dot: ["dot -", "dot.exe"],
  plantuml: ["plantuml"],
  ascii: null, // must be the literal "none": the file is its own artifact
};

const PRESENTED = ["rendered-svg", "rendered-png", "source-inline", "ascii-block"];
const STATUSES = ["draft", "agreed", "superseded"];
const REQUIRED = [
  "id", "kind", "format", "question", "settles", "source",
  "render", "presented", "legend", "owner", "updated", "status",
];
const REQUIRED_WIREFRAME = ["states", "primary_action"];
const NODE_BUDGET = 9;
const STYLED_KINDS = ["wireframe", "c4-context", "c4-container", "c4-deployment"];
const WIREFRAME_STATES = ["empty", "loading", "error"];
const SKIP_DIRS = new Set(["node_modules", ".git", "out", "dist", "build", ".work", "target"]);
const ALL_EXTS = new Set(Object.values(FORMAT_EXT).flat());

const STYLE_TOKEN =
  /(\bclassDef\b|\blinkStyle\b|\bstyle\s+[A-Za-z0-9_]+\s+(fill|stroke)|\bfill\s*[:=]|\bstroke\s*[:=]|\bfillcolor\b|\bcolor\s*[:=]\s*#|\bfont-family\b|\bborder-radius\b|\bbox-shadow\b|:::|\bskinparam\b|\bgradient\b|\brgba?\s*\(|\bhsla?\s*\()/i;

const PLACEHOLDER = /\b(todo|tbd|fixme|unknown|n\/a|tba)\b/i;

// ── small helpers ─────────────────────────────────────────────────────────────────────────────

const findings = [];
const notes = [];

function fail(rule, where, message) {
  findings.push({ rule, where, message });
}
function note(message) {
  notes.push(message);
}
const squash = (s) => String(s).replace(/\s+/g, " ").trim();
const lower = (s) => squash(s).toLowerCase();
const key = (s) => lower(s).replace(/[^a-z0-9]+/g, "");
const isStr = (v) => typeof v === "string";

function placeholder(v) {
  if (!isStr(v)) return false;
  const t = v.trim();
  if (t === "") return true;
  if (/^[?.]+$/.test(t)) return true;
  if (/^<.*>$/.test(t)) return true;
  return PLACEHOLDER.test(t);
}

function readLines(abs) {
  return readFileSync(abs, "utf8").split(/\r?\n/);
}

// ── source linting ────────────────────────────────────────────────────────────────────────────

const EDGE_ALL = /(-\.-+>|-{2,3}>|={2,}>|<-{2,3}>?|-{3,}|={3,})/g;
const EDGE_ONE = /(-\.-+>|-{2,3}>|={2,}>|<-{2,3}>?|-{3,}|={3,})/;
const MERMAID_ARROW = /(-{1,2}>>?|-{1,3}x|-{1,2}\)|\.\.>|\.\.\|>)/;

function edgeLabelBeforeAfter(line, index, length) {
  const after = line.slice(index + length);
  const pipe = after.match(/^\s*\|([^|]+)\|/);
  if (pipe && squash(pipe[1])) return squash(pipe[1]);
  const before = line.slice(0, index);
  const verb = before.match(/(?:--|==|-\.)\s+([^-\s|][^|]*?)\s*$/);
  if (verb && squash(verb[1])) return squash(verb[1]);
  const tail = after.match(/^\s+([A-Za-z0-9][^|]*?)\s+(?:-->|==>|\.->|---|--|==)/);
  if (tail && squash(tail[1])) return squash(tail[1]);
  return "";
}

function scanMermaidEdges(line, sink) {
  for (const m of line.matchAll(EDGE_ALL)) {
    const label = edgeLabelBeforeAfter(line, m.index, m[0].length);
    sink.total += 1;
    if (!label) sink.unlabeled.push(squash(line));
  }
}

function leadingId(chunk) {
  const stripped = chunk.replace(/^\s*\|[^|]*\|\s*/, "");
  const m = stripped.match(/^\s*&?\s*([A-Za-z_][\w.-]*)/);
  return m ? m[1] : "";
}

function lintMermaid(kind, text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/%%.*$/, ""));
  const out = { nodes: 0, edges: { total: 0, unlabeled: [] }, idSet: new Set(), labelled: null };

  if (kind === "sequence") {
    for (const line of lines) {
      const p = line.match(/^\s*(?:participant|actor)\s+"?([^"\s]+)"?/);
      if (p) out.idSet.add(p[1]);
    }
    for (const line of lines) {
      if (/^\s*(?:participant|actor|note|title|autonumber|activate|deactivate|loop|alt|else|end|opt|par)\b/.test(line)) continue;
      if (!MERMAID_ARROW.test(line)) continue;
      out.edges.total += 1;
      const label = (line.split(":").slice(1).join(":") || "").trim();
      if (!label) out.edges.unlabeled.push(squash(line));
    }
    out.nodes = out.idSet.size;
    return out;
  }

  if (kind === "erd") {
    for (const line of lines) {
      const e = line.match(/^\s*([A-Za-z_][\w-]*)\s*\{/);
      if (e) out.idSet.add(e[1]);
      if (/\|\||\}o|o\{|\}\||\|\{/.test(line) && !/^\s*[A-Za-z_][\w-]*\s*\{/.test(line)) {
        out.edges.total += 1;
        const label = (line.split(":").slice(1).join(":") || "").trim();
        if (!label) out.edges.unlabeled.push(squash(line));
      }
    }
    out.nodes = out.idSet.size;
    return out;
  }

  if (kind === "state") {
    for (const line of lines) {
      const decl = line.match(/^\s*state\s+(?:"[^"]*"\s+as\s+)?([A-Za-z_][\w-]*)/);
      if (decl) out.idSet.add(decl[1]);
      const em = line.match(EDGE_ONE);
      if (em) {
        const parts = line.split(EDGE_ONE);
        for (const p of parts) {
          const id = leadingId(p);
          if (id && !["state", "note"].includes(id)) out.idSet.add(id);
        }
        out.edges.total += 1;
        if (!edgeLabelBeforeAfter(line, em.index, em[0].length)) out.edges.unlabeled.push(squash(line));
      }
    }
    out.nodes = out.idSet.size;
    return out;
  }

  if (kind === "class") {
    for (const line of lines) {
      const c = line.match(/^\s*class\s+([A-Za-z_][\w-]*)/);
      if (c) out.idSet.add(c[1]);
      if (/<\|--|\*--|o--|-->|\.\.>|\.\.\|>/.test(line)) {
        out.edges.total += 1; // class relations: the arrowhead is the verb; not audited
      }
    }
    out.nodes = out.idSet.size;
    out.labelled = "skipped";
    return out;
  }

  if (kind.startsWith("c4-")) {
    for (const line of lines) {
      const n = line.match(/\b(?:Person|Person_Ext|System|System_Ext|SystemDb|SystemDb_Ext|Container|ContainerDb|Container_Ext|ContainerDb_Ext|Container_Boundary|Component|ComponentDb|ComponentQueue|Component_Ext|Boundary|Enterprise_Boundary|System_Boundary)\s*\(\s*([A-Za-z_][\w-]*)/);
      if (n) out.idSet.add(n[1]);
      const rel = line.match(/\b(?:Rel|BiRel|Rel_Back|Rel_Neighbor|Rel_U|Rel_D|Rel_L|Rel_R)\s*\(([^)]*)\)/);
      if (rel) {
        out.edges.total += 1;
        const args = rel[1].split(",").map((a) => a.trim());
        const label = args[2] ? args[2].replace(/^["']|["']$/g, "").trim() : "";
        if (!label) out.edges.unlabeled.push(squash(line));
      }
    }
    out.nodes = out.idSet.size;
    return out;
  }

  // flowchart / graph
  for (const line of lines) {
    const em = line.match(EDGE_ONE);
    if (!em) {
      const decl = line.match(/^\s*([A-Za-z_][\w.-]*)\s*(?:[\[({>]|$)/);
      if (decl && !/^(flowchart|graph|subgraph|classDef|class|style|click|direction|end|linkStyle)\b/.test(line)) {
        out.idSet.add(decl[1]);
      }
      continue;
    }
    const chunks = line.split(EDGE_ONE);
    for (const chunk of chunks) {
      if (!chunk || /^[-=.]/.test(chunk)) continue;
      const id = leadingId(chunk);
      if (id && !["subgraph", "end", "style", "classDef", "linkStyle"].includes(id)) out.idSet.add(id);
    }
    scanMermaidEdges(line, out.edges);
  }
  out.nodes = out.idSet.size;
  return out;
}

function lintDot(kind, text) {
  const body = text.replace(/\/\*[\s\S]*?\*\//g, "").split(/\r?\n/).map((l) => l.replace(/\/\/.*$/, "")).join("\n");
  const chunks = body.includes(";") ? body.split(";") : body.split(/\r?\n/);
  const out = { nodes: 0, edges: { total: 0, unlabeled: [] }, idSet: new Set() };
  const clean = (frag) =>
    frag
      .replace(/\[[\s\S]*$/, "")
      .replace(/^[\s{]*|[\s}]*$/g, "")
      .replace(/^"|"$/g, "")
      .replace(/:\w+/g, "")
      .trim();

  for (const raw of chunks) {
    const t = raw.trim();
    if (!t) continue;
    if (/^(digraph|graph|subgraph|node|edge|rankdir|label|splines|pad|nodesep|ranksep|bgcolor|fontname)\b/.test(t)) continue;
    if (kind === "erd" && !/->|--/.test(t)) {
      if (/^[A-Za-z_][\w-]*\s*(?:\[|$)/.test(t)) out.idSet.add(clean(t));
      continue;
    }
    if (!/->|--/.test(t)) {
      if (/^[A-Za-z_][\w-]*\s*(?:\[|$)/.test(t)) out.idSet.add(clean(t));
      continue;
    }
    const ends = t.split(/->|--/).map(clean).filter(Boolean);
    for (const e of ends) out.idSet.add(e);
    out.edges.total += 1;
    if (!/[\[\s]label\s*=/.test(t)) out.edges.unlabeled.push(squash(t));
  }
  out.nodes = out.idSet.size;
  return out;
}

const D2_ID = `(?:"[^"]+"|[A-Za-z0-9_.\\- ]+?)`;

function lintD2(kind, text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/(^|\s)#.*$/, ""));
  const out = { nodes: 0, edges: { total: 0, unlabeled: [] }, idSet: new Set() };
  const edge = new RegExp(`^\\s*(${D2_ID})\\s*(->|<-|<->)\\s*(${D2_ID})\\s*(?::\\s*(.*))?$`);
  const decl = new RegExp(`^\\s*(${D2_ID})\\s*(?::\\s*(.*))?$`);
  for (const line of lines) {
    if (!line.trim()) continue;
    const e = line.match(edge);
    if (e) {
      out.idSet.add(e[1].trim());
      out.idSet.add(e[3].trim());
      out.edges.total += 1;
      if (!e[4] || !squash(e[4])) out.edges.unlabeled.push(squash(line));
      continue;
    }
    if (/^\s*(direction|style|classes|vars|label|shape|near|grid)\b/.test(line)) continue;
    if (/^\s*(direction|style|classes|vars)\s*:/.test(line)) continue;
    const d = line.match(decl);
    if (d && !/^\s*[{}]\s*$/.test(line)) out.idSet.add(d[1].trim());
  }
  out.nodes = out.idSet.size;
  return out;
}

function lintPlantuml(kind, text) {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*'.*$/, "")).filter((l) => !/^\s*@(start|end)uml/.test(l));
  const out = { nodes: 0, edges: { total: 0, unlabeled: [] }, idSet: new Set() };

  if (kind === "sequence") {
    for (const line of lines) {
      const p = line.match(/^\s*(?:participant|actor|boundary|control|entity|database|collections|queue)\s+(?:"([^"]+)"\s+as\s+)?([A-Za-z_][\w]*)/);
      if (p) out.idSet.add(p[2]);
    }
    for (const line of lines) {
      const arrow = line.match(/^\s*[^:]*?(-{1,2}>{1,2}|<-{1,2}|<{1,2}-{1,2})\s*/);
      if (!arrow) continue;
      if (/^\s*(?:participant|actor|note|title|autonumber|activate|deactivate|alt|else|end|opt|loop|group|box|ref over)\b/.test(line)) continue;
      out.edges.total += 1;
      const label = (line.split(":").slice(1).join(":") || "").trim();
      if (!label) out.edges.unlabeled.push(squash(line));
    }
    out.nodes = out.idSet.size;
    return out;
  }

  if (kind === "class") {
    for (const line of lines) {
      const c = line.match(/^\s*(?:abstract\s+|entity\s+)?class\s+([A-Za-z_][\w]*)/);
      if (c) out.idSet.add(c[1]);
      if (/-{1,2}[|>*o]|<\|-{1,2}|\*--|o--|\.\./.test(line)) out.edges.total += 1;
    }
    out.nodes = out.idSet.size;
    out.labelled = "skipped";
    return out;
  }

  // state
  for (const line of lines) {
    const s = line.match(/^\s*state\s+(?:"[^"]*"\s+as\s+)?([A-Za-z_][\w]*)/);
    if (s) out.idSet.add(s[1]);
    if (/\[?\*\]?\s*-->/.test(line) || /-{1,2}>/.test(line)) {
      const ends = line.split(/-{1,2}>/);
      if (ends.length >= 2) {
        out.edges.total += 1;
        const label = (line.split(":").slice(1).join(":") || "").trim();
        if (!label) out.edges.unlabeled.push(squash(line));
        for (const e of ends) {
          const id = (e || "").replace(/[\[\]*"]/g, "").trim();
          if (id && /^[A-Za-z_][\w]*$/.test(id)) out.idSet.add(id);
        }
      }
    }
  }
  out.nodes = out.idSet.size;
  return out;
}

function lintAscii(text) {
  return { nodes: 0, edges: { total: 0, unlabeled: [] }, idSet: new Set() };
}

function lintSource(kind, format, text) {
  if (format === "mermaid") return lintMermaid(kind, text);
  if (format === "dot") return lintDot(kind, text);
  if (format === "d2") return lintD2(kind, text);
  if (format === "plantuml") return lintPlantuml(kind, text);
  return lintAscii(text);
}

// ── directory walk ────────────────────────────────────────────────────────────────────────────

function walk(dir, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".") && entry.name !== ".") continue;
    if (SKIP_DIRS.has(entry.name)) continue;
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) walk(abs, acc);
    else if (ALL_EXTS.has(extname(entry.name).toLowerCase())) acc.push(abs);
  }
  return acc;
}

// ── main ──────────────────────────────────────────────────────────────────────────────────────

function main() {
  const arg = process.argv[2];
  if (!arg || arg === "-h" || arg === "--help") {
    process.stdout.write(
      "usage: node scripts/check-diagrams.mjs <diagram-set.json>\n" +
        "exit 0 pass · 1 findings · 2 usage/unreadable\n",
    );
    return 2;
  }

  const setPath = resolve(arg);
  if (!existsSync(setPath)) {
    process.stderr.write(`cannot read diagram set: ${setPath}\n`);
    return 2;
  }

  let set;
  try {
    set = JSON.parse(readFileSync(setPath, "utf8"));
  } catch (err) {
    process.stderr.write(`diagram set is not valid JSON: ${err.message}\n`);
    return 2;
  }

  const root = dirname(setPath);
  const rel = (abs) => relative(process.cwd(), abs).split(sep).join("/") || abs;

  // C01 — index schema
  if (set.version !== 1) fail("C01", rel(setPath), "`version` must be the number 1");
  if (!isStr(set.project) || placeholder(set.project)) fail("C01", rel(setPath), "`project` must be a non-placeholder name");
  if (!Array.isArray(set.diagrams) || set.diagrams.length === 0) {
    fail("C01", rel(setPath), "`diagrams` must be a non-empty array");
    report(set, [], rel);
    return findings.length ? 1 : 0;
  }

  const byId = new Map();
  const sourceClaims = new Map();
  const questionKeys = new Map();
  const summaries = [];
  let hardReadError = false;

  for (const [i, rec] of set.diagrams.entries()) {
    const label = isStr(rec && rec.id) && rec.id ? rec.id : `diagrams[${i}]`;
    const where = (extra) => `${rel(setPath)} #/diagrams/${i}${extra ? " " + extra : ""}`;

    // C02 — required fields
    for (const field of REQUIRED) {
      if (!(field in rec)) fail("C02", where(), `missing required field \`${field}\``);
      else if (isStr(rec[field]) && placeholder(rec[field])) {
        fail("C03", where(), `\`${field}\` is a placeholder (${JSON.stringify(rec[field])}) — fill it or drop the record`);
      }
    }
    if (rec.kind === "wireframe") {
      for (const field of REQUIRED_WIREFRAME) {
        if (!(field in rec)) fail("C02", where(), `\`kind: wireframe\` requires \`${field}\``);
      }
    }
    if (!isStr(rec.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(rec.id) || rec.id.length > 40) {
      fail("C02", where(), "`id` must be a lowercase slug (a-z, 0-9, single hyphens, <= 40 chars)");
    } else if (byId.has(rec.id)) {
      fail("C02", where(), `duplicate id \`${rec.id}\``);
    } else {
      byId.set(rec.id, rec);
    }
    // C06 — kind ↔ format
    if (!KIND_FORMATS[rec.kind]) {
      fail("C06", where(), `unknown \`kind\` ${JSON.stringify(rec.kind)}; allowed: ${Object.keys(KIND_FORMATS).join(", ")}`);
    } else if (!KIND_FORMATS[rec.kind].includes(rec.format)) {
      fail(
        "C06",
        where(),
        `\`${rec.kind}\` cannot be authored as \`${rec.format}\`; use ${KIND_FORMATS[rec.kind].join(" or ")}`,
      );
    }

    // C04 — one question
    if (isStr(rec.question)) {
      const q = rec.question.trim();
      const words = q.split(/\s+/).filter(Boolean);
      if (!q.endsWith("?")) fail("C04", where(), "`question` must end with a single `?` — it is a question, not a title");
      else if ((q.match(/\?/g) || []).length !== 1) {
        fail("C04", where(), "`question` contains more than one `?` — that is two or more diagrams");
      } else if (words.length < 5) {
        fail("C04", where(), `\`question\` is ${words.length} words — too short to be one answerable question (min 5)`);
      } else if (words.length > 24) {
        fail("C04", where(), `\`question\` is ${words.length} words — split it (max 24)`);
      } else if (key(q) === key(rec.id) || key(q) === key(rec.kind)) {
        fail("C04", where(), "`question` restates the id/kind — it must name what is undecided");
      }
    }

    // C17 — settles / status
    if (isStr(rec.settles)) {
      const words = rec.settles.trim().split(/\s+/).filter(Boolean);
      if (words.length < 3) fail("C17", where(), "`settles` must name the decision this diagram exists to settle (min 3 words)");
      if (isStr(rec.question) && key(rec.settles) === key(rec.question)) {
        fail("C17", where(), "`settles` restates `question` — say what changes once it is answered");
      }
    }
    if (!STATUSES.includes(rec.status)) {
      fail("C17", where(), `\`status\` must be one of ${STATUSES.join(" | ")}`);
    }
    if (rec.status === "superseded") {
      const target = rec.superseded_by;
      if (!isStr(target) || placeholder(target)) {
        fail("C17", where(), "`status: superseded` requires `superseded_by` naming the replacement record");
      }
    }

    // C08 — updated
    if (isStr(rec.updated)) {
      const m = rec.updated.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      if (!m) fail("C08", where(), "`updated` must be ISO-8601 `YYYY-MM-DD`");
      else {
        const d = new Date(`${rec.updated}T00:00:00Z`);
        const today = new Date();
        const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
        if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== rec.updated) {
          fail("C08", where(), `\`updated\` is not a real calendar date: ${rec.updated}`);
        } else if (d.getTime() > todayUtc.getTime()) {
          fail("C08", where(), `\`updated\` is in the future: ${rec.updated}`);
        }
      }
    }

    // C07 — source resolution
    let srcAbs = null;
    let srcText = null;
    if (isStr(rec.source) && !placeholder(rec.source)) {
      if (rec.source.split(/[\\/]/).includes("..")) {
        fail("C07", where(), `\`source\` must stay inside the set's directory: ${rec.source}`);
      } else {
        srcAbs = resolve(root, rec.source);
        if (!srcAbs.startsWith(root)) {
          fail("C07", where(), `\`source\` resolves outside the set's directory: ${rec.source}`);
        } else if (!existsSync(srcAbs) || !statSync(srcAbs).isFile()) {
          fail("C07", where(), `source does not exist: ${rec.source}`);
          srcAbs = null;
        } else {
          const ext = extname(srcAbs).toLowerCase();
          const allowed = FORMAT_EXT[rec.format] || [];
          if (!allowed.includes(ext)) {
            fail("C06", where(), `source extension ${ext} does not match \`format: ${rec.format}\` (${allowed.join(", ")})`);
          }
          if (sourceClaims.has(srcAbs)) {
            fail("C07", where(), `source already registered by \`${sourceClaims.get(srcAbs)}\`: ${rec.source}`);
          } else {
            sourceClaims.set(srcAbs, rec.id);
          }
          try {
            srcText = readFileSync(srcAbs, "utf8");
          } catch (err) {
            fail("C07", where(), `source is unreadable: ${err.message}`);
            hardReadError = true;
          }
        }
      }
    }

    // C05 — the source carries its own question
    if (srcText !== null && isStr(rec.question)) {
      const head = lower(srcText.split(/\r?\n/).slice(0, 12).join(" "));
      if (!head.includes(lower(rec.question))) {
        fail(
          "C05",
          rel(srcAbs),
          `first 12 lines do not carry the question; add a header line in this format's comment token: "${squash(rec.question)}"`,
        );
      }
    }

    // C09 / C19 — render honesty
    if (isStr(rec.render) && !placeholder(rec.render)) {
      if (rec.format === "ascii") {
        if (rec.render.trim() !== "none") {
          fail("C09", where(), '`format: ascii` renders as itself: `render` must be the literal string "none"');
        }
      } else {
        const tokens = RENDERERS[rec.format] || [];
        if (!tokens.some((t) => rec.render.includes(t))) {
          fail("C09", where(), `render command does not invoke the ${rec.format} renderer (${tokens.join(" / ")})`);
        }
        if (isStr(rec.source) && !rec.render.includes(rec.source)) {
          fail("C09", where(), "render command does not name the `source` path");
        }
        if (!/\.(svg|png)\b/i.test(rec.render)) {
          fail("C09", where(), "render command does not name an .svg or .png output");
        }
      }
    }
    if (!PRESENTED.includes(rec.presented)) {
      fail("C19", where(), `\`presented\` must be one of ${PRESENTED.join(" | ")}`);
    } else if (rec.presented === "rendered-svg" || rec.presented === "rendered-png") {
      if (!isStr(rec.rendered) || placeholder(rec.rendered)) {
        fail("C19", where(), `\`presented: ${rec.presented}\` requires \`rendered\` naming the output file`);
      }
    } else if (rec.presented === "source-inline") {
      if (!isStr(rec.render_note) || placeholder(rec.render_note)) {
        fail(
          "C19",
          where(),
          "`presented: source-inline` requires `render_note` saying exactly why it was not rendered (which tool is missing, or the renderer's error)",
        );
      }
    } else if (rec.presented === "ascii-block") {
      if (rec.format !== "ascii") fail("C19", where(), "`presented: ascii-block` only applies to `format: ascii`");
      if (isStr(rec.render) && rec.render.trim() !== "none") {
        fail("C19", where(), '`presented: ascii-block` requires `render: "none"`');
      }
    }
    if (isStr(rec.rendered) && rec.rendered.trim() && !placeholder(rec.rendered)) {
      const renderedAbs = resolve(root, rec.rendered);
      if (renderedAbs.split(/[\\/]/).includes("..") || !existsSync(renderedAbs)) {
        fail("C09", where(), `\`rendered\` is claimed but the file does not exist: ${rec.rendered}`);
      }
    }
    if (rec.status === "agreed" && (!isStr(rec.approved_by) || placeholder(rec.approved_by))) {
      fail("C19", where(), "`status: agreed` requires `approved_by` naming who accepted it");
    }

    // C15 — duplicate questions
    if (isStr(rec.question)) {
      const k = key(rec.question);
      if (questionKeys.has(k)) {
        fail("C15", where(), `same question as \`${questionKeys.get(k)}\` — one diagram per question`);
      } else {
        questionKeys.set(k, rec.id);
      }
    }

    // C14 — wireframe-only fields
    const hasStates = Array.isArray(rec.states) ? rec.states.length > 0 : rec.states !== undefined && rec.states !== null;
    if (rec.kind !== "wireframe") {
      if (hasStates) fail("C14", where(), "`states` belongs to `kind: wireframe` only");
      if (rec.primary_action !== undefined && rec.primary_action !== null) {
        fail("C14", where(), "`primary_action` belongs to `kind: wireframe` only");
      }
    }

    let lint = null;
    if (srcText !== null) lint = lintSource(rec.kind, rec.format, srcText);

    // C13 — the three states, in the field and in the file
    if (rec.kind === "wireframe" && srcText !== null) {
      const declared = (Array.isArray(rec.states) ? rec.states : []).map((s) => lower(s));
      for (const state of WIREFRAME_STATES) {
        if (!declared.includes(state)) {
          fail("C13", where(), `\`states\` must list \`${state}\``);
        }
        if (!new RegExp(`^\\s*[│|]?\\s*${state}\\s*:`, "im").test(srcText)) {
          fail(
            "C13",
            rel(srcAbs),
            `wireframe does not draw the \`${state}\` state — add a row labelled "${state}:"`,
          );
        }
      }
    }

    // C14 — primary action visible
    if (rec.kind === "wireframe" && srcText !== null && isStr(rec.primary_action) && !placeholder(rec.primary_action)) {
      const marker = `[${rec.primary_action.trim()}]`;
      // The marker must appear in the DRAWING, not in the header block above it.
      const body = srcText
        .split(/\r?\n/)
        .filter((line) => !/^\s*(question|settles|owner|updated|primary)\s*:/i.test(line))
        .join("\n");
      if (!squash(body).includes(squash(marker))) {
        fail(
          "C14",
          rel(srcAbs),
          `primary action must be marked in the wireframe itself as ${marker}; it is not in the drawn rows`,
        );
      }
    }

    // C10 — legend
    if (srcText !== null) {
      const styled = STYLE_TOKEN.test(srcText);
      const required = styled || STYLED_KINDS.includes(rec.kind);
      const legend = isStr(rec.legend) ? rec.legend.trim() : "";
      if (required) {
        if (!legend || ["none", "no", "n/a", "-"].includes(lower(legend))) {
          fail(
            "C10",
            where(),
            styled
              ? "source carries styling — `legend` must explain what each shape/colour/border means"
              : `\`${rec.kind}\` shapes carry meaning — \`legend\` must explain them`,
          );
        }
      } else if (!legend) {
        fail("C10", where(), '`legend` must be a string; write "none" when no shape carries meaning');
      }

      // C18 — wireframe styling ban (boundary to `ui-design`)
      if (rec.kind === "wireframe" && styled) {
        const hit = srcText.match(STYLE_TOKEN);
        fail(
          "C18",
          rel(srcAbs),
          `wireframes carry structure, not taste: styling token "${hit ? hit[0] : "style"}" belongs to the styled mock owned by ui-design`,
        );
      }

      // C11 — node budget
      if (lint && lint.nodes > 0) {
        if (lint.nodes > NODE_BUDGET) {
          fail(
            "C11",
            rel(srcAbs),
            `${lint.nodes} nodes on one diagram (budget ${NODE_BUDGET}) — split by layer, by actor, or by transaction boundary`,
          );
        }
      } else if (rec.kind !== "wireframe" && lint && lint.nodes === 0) {
        fail("C11", rel(srcAbs), "no nodes found — the source does not declare the diagram this record describes");
      }

      // C12 — every edge labelled
      if (lint && lint.labelled !== "skipped" && lint.edges.total > 0) {
        for (const line of lint.edges.unlabeled) {
          fail("C12", rel(srcAbs), `unlabeled edge: "${line}" — boxes are nouns, arrows are verbs`);
        }
      }
    }

    summaries.push({
      id: label,
      kind: rec.kind,
      format: rec.format,
      nodes: lint ? lint.nodes : 0,
      edges: lint ? lint.edges.total : 0,
      unlabeled: lint ? lint.edges.unlabeled.length : 0,
      presented: rec.presented,
    });
  }

  // C16 — orphan sources
  const onDisk = walk(root);
  for (const abs of onDisk) {
    if (!sourceClaims.has(abs)) {
      fail("C16", rel(abs), "diagram source is not registered in the set — register it (with its question) or delete it");
    }
  }

  return report(set, summaries, rel) || (findings.length ? 1 : hardReadError ? 2 : 0);
}

function report(set, summaries, rel) {
  const out = [];
  out.push("DIAGRAM GATE · diagram-and-wireframe");
  out.push(`count: ${set.diagrams.length} diagram(s) · ${new Set(set.diagrams.map((d) => d && d.source)).size} source(s)`);
  out.push("");

  if (summaries.length) {
    out.push("  ok  id                          kind            format    nodes  edges  presented");
    for (const s of summaries) {
      out.push(
        `  ·   ${String(s.id).padEnd(27)} ${String(s.kind).padEnd(15)} ${String(s.format).padEnd(9)} ${String(s.nodes).padStart(5)}  ${String(s.edges).padStart(5)}  ${s.presented || "-"}`,
      );
    }
    out.push("");
  }

  if (findings.length) {
    out.push(`FAIL · ${findings.length} finding(s)`);
    for (const f of findings) out.push(`  ${f.rule}  ${f.where}\n        ${f.message}`);
    process.stdout.write(out.join("\n") + "\nexit 1\n");
    return 1;
  }

  if (notes.length) for (const n of notes) out.push(`note  ${n}`);
  out.push(`PASS · 19 checks · ${set.diagrams.length} diagram(s) · every source registered, every edge labelled`);
  process.stdout.write(out.join("\n") + "\nexit 0\n");
  return 0;
}

process.exitCode = main();
