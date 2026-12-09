#!/usr/bin/env node
/**
 * organizer-gate.mjs - read-only validator for the organizer artifact set.
 *
 * Validates the four structured artifacts this skill already requires:
 *   MANIFEST.md, out/plan-YYYY-MM-DD-<slug>.md, logs/journal-YYYY-MM-DD.jsonl, backups/BACKUPS.md
 *
 * It never decides a class, never confirms a person, never removes anything, and never writes.
 * With no .work/ artifact set it prints "no artifact set" and exits 0, so it can never be a
 * precondition for an ordinary conversation.
 *
 * Exit codes: 0 = pass (warnings allowed), 1 = violations, 2 = usage or I/O error.
 */

import { readFileSync, readdirSync, statSync, existsSync } from "node:fs";
import { dirname, resolve, sep, isAbsolute, normalize, basename } from "node:path";
import { spawnSync } from "node:child_process";

const VERSION = "1.1.0";
const IS_WIN = process.platform === "win32";

// Every check this gate can emit. Kept in one place so the count in the report is honest.
const CHECK_IDS = [
  "S-NAME", "S-MANIFEST", "S-GITIGNORE", "S-ROOT-UNTRACKED",
  "M-HEADER", "M-ARITY", "M-CLASS", "M-SAFETY", "M-DISPOSITION", "M-EVIDENCE",
  "M-DUPLICATE", "M-SCOPE", "M-UNMANIFESTED",
  "P-MISSING", "P-SECTIONS", "P-HEADER", "P-ARITY", "P-CLASS", "P-SAFETY",
  "P-ACTION", "P-UNDO", "P-CONFIRM", "P-EVIDENCE", "P-ABSOLUTE", "P-LITERAL",
  "P-SINK-PROTECTED", "P-SINK-SCRATCH", "P-SETTLE-FRAMEWORK", "P-MANIFEST-MISSING",
  "P-MANIFEST-CLASS", "P-DUPLICATE", "P-BYTES",
  "J-MISSING", "J-NAME", "J-JSON", "J-FIELDS", "J-TS", "J-ACTION", "J-CLASS",
  "J-FROM", "J-TO", "J-QUARANTINE", "J-SETTLE-PROTECTED", "J-UNPLANNED", "J-UNDO",
  "J-CONFIRM", "J-QUARANTINE-UNJOURNALLED",
  "B-MISSING", "B-HEADER", "B-ARITY", "B-DISPOSITION", "B-NAME", "B-CREATED",
  "B-BYTES", "B-SHA", "B-VERIFIED", "B-ROLE", "B-SCOPE-KEEP", "B-FLOOR",
  "B-SUPERSEDED-BY", "B-REMOVE-REASON", "B-BUDGET", "B-BUDGET-EXCEEDED",
];

const MANIFEST_COLUMNS = ["path", "class", "safety-class", "disposition", "evidence"];
const PLAN_COLUMNS = ["path", "bytes", "class", "safety-class", "action", "undo", "evidence"];
const PLAN_CONFIRM_COLUMNS = ["confirmed-by", "confirmed-at"];
const BACKUP_COLUMNS = [
  "name", "scope", "created", "bytes", "sha256", "disposition", "retention-role",
  "superseded-by", "verified", "restore-evidence", "next-review",
];
const CLASSES = ["disposable", "keep", "unsure"];
const SAFETY = ["S0", "S1", "S2", "S3"];
const DISPOSITIONS = ["keep", "quarantine", "purge", "settle", "report", "promote"];
const ACTIONS = ["move", "purge", "settle"];
const JOURNAL_ACTIONS = ["move", "copy", "rename", "settle", "purge"];
const BACKUP_DISPOSITIONS = ["keep", "supersede", "archive", "remove"];
const FRAMEWORK_DIRS = [
  "storage/framework/cache", "storage/framework/sessions", "storage/framework/views",
  "storage/app/public", "bootstrap/cache",
];
const ROOT_ALLOW = new Set([
  "package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "composer.json",
  "composer.lock", "readme.md", "license", "license.md", "changelog.md", ".gitignore",
  ".gitattributes", ".gitmodules", "index.php", "artisan", "dockerfile", ".env.example",
]);

function usage() {
  return [
    `organizer-gate ${VERSION} - validate the organizer artifact set (read-only)`,
    "",
    "Usage:",
    "  node scripts/organizer-gate.mjs [--root <project-root>] [--sink <run-sink>] [--json] [--strict]",
    "",
    "  --root   project root that owns .work/ and backups/ (default: current directory)",
    "  --sink   validate one run sink instead of the newest one under <root>/.work/",
    "  --json   machine-readable result on stdout",
    "  --strict warnings become violations (the conservative reading of the disputed sink rule)",
    "",
    "Exit codes: 0 pass (or no artifact set), 1 violations, 2 usage or I/O error.",
    "",
    "Checks (all structural; none judges style):",
    ...CHECK_IDS.map((id) => "  " + id),
    "",
    "What it refuses to fake: it does not decide a class (only that one was decided with evidence),",
    "does not verify that a human confirmed an S3 item (only that the confirmation field exists and",
    "is dated), does not prove an undo command works (stage 5 does), cannot see append-only history,",
    "and never removes or writes anything.",
  ].join("\n");
}

function fail2(msg) {
  process.stderr.write(`organizer-gate: ${msg}\n\n${usage()}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const out = { root: process.cwd(), sink: null, json: false, strict: false, rootGiven: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") { process.stdout.write(usage() + "\n"); process.exit(0); }
    else if (a === "--json") out.json = true;
    else if (a === "--strict") out.strict = true;
    else if (a === "--root") { out.root = argv[++i]; out.rootGiven = true; if (!out.root) fail2("--root needs a path"); }
    else if (a === "--sink") { out.sink = argv[++i]; if (!out.sink) fail2("--sink needs a path"); }
    else if (a.startsWith("--root=")) { out.root = a.slice(7); out.rootGiven = true; }
    else if (a.startsWith("--sink=")) out.sink = a.slice(7);
    else fail2(`unknown argument: ${a}`);
  }
  out.root = resolve(out.root);
  if (!existsSync(out.root) || !statSync(out.root).isDirectory()) fail2(`--root is not a directory: ${out.root}`);
  if (out.sink) {
    out.sink = resolve(out.root, out.sink);
    if (!existsSync(out.sink) || !statSync(out.sink).isDirectory()) fail2(`--sink is not a directory: ${out.sink}`);
    // A sink given by path owns the root two levels up; the caller does not have to say so.
    if (!out.rootGiven && basename(dirname(out.sink)) === ".work") {
      out.root = dirname(dirname(out.sink));
    }
  }
  return out;
}

const findings = [];
function make(sev, code, file, line, message) {
  if (!CHECK_IDS.includes(code)) throw new Error(`internal: unknown check id ${code}`);
  findings.push({ severity: sev, code, file: file || null, line: line || null, message });
}
const error = (code, file, line, msg) => make("error", code, file, line, msg);
const warn = (code, file, line, msg) => make("warning", code, file, line, msg);

const normKey = (s) => String(s).replace(/`/g, "").trim().toLowerCase().replace(/[\s_]+/g, "-");
const clean = (s) => String(s).replace(/`/g, "").trim();
const lower = (p) => (IS_WIN ? String(p).toLowerCase() : String(p));

function inside(child, parent) {
  const c = normalize(resolve(child));
  const p = normalize(resolve(parent));
  if (lower(c) === lower(p)) return true;
  return lower(c).startsWith(lower(p.endsWith(sep) ? p : p + sep));
}

function display(abs) {
  if (!abs) return "(none)";
  return inside(abs, opts.root) ? normalize(abs).slice(opts.root.length).replace(/^[\\/]/, "") : abs;
}

function readText(file) {
  try { return readFileSync(file, "utf8"); }
  catch (e) { error("S-MANIFEST", file, null, `cannot read file: ${e.message}`); return null; }
}

// ---------------------------------------------------------------- markdown tables

function splitRow(line) {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|")) s = s.slice(0, -1);
  const cells = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\" && s[i + 1] === "|") { cur += "|"; i++; }
    else if (ch === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function parseTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith("|")) continue;
    const next = (lines[i + 1] || "").trim();
    if (!/^\|[\s:|-]+\|?$/.test(next) || !next.includes("-")) continue;
    const header = splitRow(line).map(normKey);
    const rows = [];
    let j = i + 2;
    for (; j < lines.length; j++) {
      const row = lines[j].trim();
      if (!row.startsWith("|")) break;
      rows.push({ cells: splitRow(row), line: j + 1 });
    }
    tables.push({ header, rows, line: i + 1 });
    i = j - 1;
  }
  return tables;
}

function tableWith(tables, required) {
  for (const t of tables) {
    if (required.every((c) => t.header.includes(c))) return t;
  }
  return null;
}

function cell(row, header, name) {
  const idx = header.indexOf(name);
  return idx >= 0 && idx < row.cells.length ? row.cells[idx] : "";
}

// ---------------------------------------------------------------- shared predicates

const HASH_RE = /\b[a-f0-9]{8,64}\b/i;
const COMMAND_RE = /\b(git|Get-|Test-Path|Resolve-Path|sha256|sha256sum|Get-FileHash|rg|grep|find|du|node|npm|pnpm|yarn|python|pytest|php|composer|phpunit|mvn|gradle|cargo|go|rustc|make|dotnet|unzip|tar|Invoke-|New-Item|Remove-Item|Move-Item|Copy-Item)\b/i;
const OBSERVATION_RE = /\b(tracked|untracked|referenced|unreferenced|captured|capture|created|generated|generator|confirmed|imports?|mtime|size|bytes|hash|restore|drill|matched|returned|exit|config|manifest|journal|plan)\b/i;
const PLACEHOLDER_RE = /^(-|n\/a|na|none|todo|tbd|unknown|\?|pending|guess|obvious)$/i;
const GUESS_RE = /^(looks?|looked|seems?|probably|clearly|obviously|likely|appears?)\b/i;

function evidenceIsReal(raw) {
  const s = clean(raw);
  if (s.length < 12) return false;
  if (PLACEHOLDER_RE.test(s)) return false;
  if (raw.includes("`")) return true;
  if (/[\\/]/.test(s)) return true;
  if (HASH_RE.test(s)) return true;
  if (COMMAND_RE.test(s)) return true;
  if (OBSERVATION_RE.test(s)) return true;
  if (GUESS_RE.test(s)) return false;
  return false;
}

function isoDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function isoStamp(s) {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(s);
}

function literalPathProblem(p) {
  if (!p) return "empty";
  if (/[*?]/.test(p)) return "contains a wildcard";
  if (/\$/.test(p)) return "contains a variable";
  if (p.includes("`")) return "contains a command substitution";
  if (p.length > 255) return "longer than 255 characters";
  return null;
}

function absPathProblem(p) {
  if (!isAbsolute(p) && !/^[A-Za-z]:[\\/]/.test(p)) return "not an absolute path";
  return null;
}

function underSinkScratch(abs, sink) {
  return inside(abs, resolve(sink, "tmp")) || inside(abs, resolve(sink, "out"));
}

function frameworkDirFor(abs, root) {
  for (const f of FRAMEWORK_DIRS) {
    if (lower(normalize(abs)) === lower(normalize(resolve(root, f)))) return f;
  }
  return null;
}

// ---------------------------------------------------------------- sink selection

function sinksUnder(root) {
  const work = resolve(root, ".work");
  if (!existsSync(work) || !statSync(work).isDirectory()) return [];
  return readdirSync(work, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => resolve(work, e.name))
    .sort((a, b) => lower(basename(b)).localeCompare(lower(basename(a))));
}

function countFiles(dir, max = 5000) {
  const stack = [dir];
  let n = 0;
  while (stack.length && n < max) {
    const d = stack.pop();
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      if (e.isDirectory()) stack.push(resolve(d, e.name));
      else n++;
    }
  }
  return n;
}

// ---------------------------------------------------------------- MANIFEST

function checkManifest(sink) {
  const file = resolve(sink, "MANIFEST.md");
  if (!existsSync(file)) {
    if (countFiles(sink) > 0) {
      error("S-MANIFEST", "MANIFEST.md", null, "the run sink holds files but has no MANIFEST.md; the artifact set is incomplete");
    }
    return [];
  }
  const text = readText(file);
  if (text === null) return [];

  const tables = parseTables(text);
  const t = tableWith(tables, MANIFEST_COLUMNS);
  if (!t) {
    error("M-HEADER", "MANIFEST.md", null,
      `no table with the five required columns: ${MANIFEST_COLUMNS.join(" | ")}`);
    return [];
  }

  const rows = [];
  const seen = new Map();
  for (const row of t.rows) {
    const ln = row.line;
    if (row.cells.length !== t.header.length) {
      error("M-ARITY", "MANIFEST.md", ln, `${row.cells.length} cells for ${t.header.length} columns`);
      continue;
    }
    const get = (n) => cell(row, t.header, n);
    const p = clean(get("path"));
    const cls = clean(get("class"));
    const safety = clean(get("safety-class"));
    const disp = clean(get("disposition"));
    const ev = get("evidence");

    if (!p) { error("M-ARITY", "MANIFEST.md", ln, "empty path cell"); continue; }
    if (!CLASSES.includes(cls)) {
      error("M-CLASS", "MANIFEST.md", ln,
        `class "${cls}" is not one of ${CLASSES.join(", ")}; untracked-work is a reason, not a class`);
    }
    if (cls === "disposable") {
      if (!["S1", "S2", "S3"].includes(safety)) {
        error("M-SAFETY", "MANIFEST.md", ln,
          `a disposable item carries S1, S2 or S3 (got "${safety}"); evidence raises a class, nothing lowers it`);
      }
    } else if (safety !== "-" && safety !== "" && !SAFETY.includes(safety)) {
      error("M-SAFETY", "MANIFEST.md", ln, `safety class "${safety}" is not one of S0..S3 or "-"`);
    } else if (cls === "keep" && safety !== "-" && safety !== "") {
      error("M-SAFETY", "MANIFEST.md", ln, `a keep item carries no safety class (got "${safety}")`);
    }
    if (!DISPOSITIONS.includes(disp)) {
      error("M-DISPOSITION", "MANIFEST.md", ln,
        `disposition "${disp}" is not one of ${DISPOSITIONS.join(", ")}; a blank or invented disposition is not a decision`);
    } else {
      const allowedFor = {
        keep: ["keep", "promote"],
        unsure: ["report"],
        disposable: ["quarantine", "purge", "settle", "report"],
      }[cls] || [];
      if (CLASSES.includes(cls) && !allowedFor.includes(disp)) {
        error("M-DISPOSITION", "MANIFEST.md", ln, `a ${cls} item may not have disposition "${disp}" (allowed: ${allowedFor.join(", ")})`);
      }
      if (cls === "disposable" && safety === "S1" && disp === "purge") {
        error("M-SAFETY", "MANIFEST.md", ln, "an S1 item is reversible and moves; purge is S2 or S3");
      }
      if (cls === "disposable" && safety === "S2" && disp === "quarantine") {
        warn("M-SAFETY", "MANIFEST.md", ln, "a quarantine move is S1; an S2 item is regenerated, not moved");
      }
      if (cls === "disposable" && safety === "S3" && disp === "quarantine") {
        error("M-SAFETY", "MANIFEST.md", ln, "an S3 item is irreversible; it cannot be quarantined");
      }
    }
    if (!evidenceIsReal(ev)) {
      error("M-EVIDENCE", "MANIFEST.md", ln,
        `evidence "${clean(ev)}" does not name a command, path, hash or observation that decided the class`);
    }

    const abs = isAbsolute(p) ? normalize(p) : resolve(sink, p);
    if (!inside(abs, opts.root) && !inside(abs, sink)) {
      error("M-SCOPE", "MANIFEST.md", ln, `path resolves outside the project root: ${abs}`);
    }
    const lit = literalPathProblem(p);
    if (lit) error("M-SCOPE", "MANIFEST.md", ln, `path ${lit}: ${p}`);
    const key = lower(abs);
    if (seen.has(key)) {
      error("M-DUPLICATE", "MANIFEST.md", ln, `duplicate row for ${p} (first at line ${seen.get(key)})`);
    } else seen.set(key, ln);

    rows.push({ line: ln, rawPath: p, abs, class: cls, safety, disposition: disp });
  }
  return rows;
}

// ---------------------------------------------------------------- PLAN

function planFiles(sink) {
  const out = resolve(sink, "out");
  if (!existsSync(out)) return [];
  return readdirSync(out)
    .filter((n) => /^plan-\d{4}-\d{2}-\d{2}-[a-z0-9-]+\.md$/.test(n))
    .sort()
    .reverse()
    .map((n) => resolve(out, n));
}

function checkPlan(sink, manifestRows) {
  const plans = planFiles(sink);
  const needsPlan = manifestRows.some((r) => ["quarantine", "purge", "settle"].includes(r.disposition));
  if (!plans.length) {
    if (needsPlan) {
      error("P-MISSING", "out/", null,
        "a disposition of quarantine/purge/settle exists but there is no out/plan-YYYY-MM-DD-<slug>.md");
    }
    return [];
  }
  const file = plans[0];
  const text = readText(file);
  if (text === null) return [];
  const name = display(file);

  if (!/protected[,\s-]*not\s+planned/i.test(text)) {
    error("P-SECTIONS", name, null, 'missing the "protected, not planned" section');
  }
  if (!/unsure[,\s-]*deferred/i.test(text)) {
    error("P-SECTIONS", name, null, 'missing the "unsure, deferred" section');
  }

  const tables = parseTables(text);
  const t = tableWith(tables, PLAN_COLUMNS);
  if (!t) {
    error("P-HEADER", name, null, `no plan table with the seven required columns: ${PLAN_COLUMNS.join(" | ")}`);
    return [];
  }
  const hasConfirmCols = PLAN_CONFIRM_COLUMNS.every((c) => t.header.includes(c));

  const rows = [];
  const seen = new Map();
  let sawS3 = false;

  for (const row of t.rows) {
    const ln = row.line;
    if (row.cells.length !== t.header.length) {
      error("P-ARITY", name, ln, `${row.cells.length} cells for ${t.header.length} columns`);
      continue;
    }
    const get = (n) => cell(row, t.header, n);
    const p = clean(get("path"));
    const bytes = clean(get("bytes"));
    const cls = clean(get("class"));
    const safety = clean(get("safety-class"));
    const action = clean(get("action"));
    const undo = clean(get("undo"));
    const ev = get("evidence");
    const cby = clean(get("confirmed-by"));
    const cat = clean(get("confirmed-at"));

    if (!cls) { error("P-CLASS", name, ln, "empty class cell"); continue; }
    if (cls !== "disposable") {
      error("P-CLASS", name, ln, `a plan row is a removal candidate and must be class disposable (got "${cls}")`);
    }
    if (!["S1", "S2", "S3"].includes(safety)) {
      error("P-SAFETY", name, ln, `plan rows are S1, S2 or S3 (got "${safety}"); S0 never enters a plan`);
    }
    if (!ACTIONS.includes(action)) {
      error("P-ACTION", name, ln, `action "${action}" is not one of ${ACTIONS.join(", ")}`);
    }
    if (bytes !== "-" && bytes !== "" && !/^\d+$/.test(bytes)) {
      error("P-BYTES", name, ln, `bytes "${bytes}" is not a measured integer or "-" (no "892 MiB" in a numeric column)`);
    }
    const lit = literalPathProblem(p);
    if (lit) error("P-LITERAL", name, ln, `path ${lit}: ${p}`);
    const a = absPathProblem(p);
    if (a) error("P-ABSOLUTE", name, ln, `plan path is ${a}; the apply contract prints and compares a resolved absolute path`);
    if (!evidenceIsReal(ev)) {
      error("P-EVIDENCE", name, ln, `evidence "${clean(ev)}" does not name the command or observation that decided the class`);
    }

    const abs = p && isAbsolute(p) ? normalize(p) : p && /^[A-Za-z]:[\\/]/.test(p) ? normalize(p) : null;

    // class-correct action and undo
    if (safety === "S1" && action === "purge") error("P-ACTION", name, ln, "S1 is reversible: move or settle, never purge");
    if (safety === "S2" && action === "move") error("P-ACTION", name, ln, "S2 is regenerated; a move is S1");
    if (safety === "S3" && action === "move") error("P-ACTION", name, ln, "S3 is irreversible; it cannot be moved into quarantine");
    if (action === "purge") {
      if (safety === "S3") {
        if (undo !== "none") error("P-UNDO", name, ln, 'an S3 purge records undo "none"; there is nothing to undo');
        if (!cby || cby === "-") error("P-CONFIRM", name, ln, "an S3 purge has no confirmed-by: no confirmation naming the item");
        if (!cat || cat === "-") error("P-CONFIRM", name, ln, "an S3 purge has no confirmed-at date");
        else if (!isoDate(cat)) error("P-CONFIRM", name, ln, `confirmed-at "${cat}" is not an ISO-8601 date`);
      } else if (safety === "S2") {
        if (!undo || undo === "none") {
          error("P-UNDO", name, ln, "an S2 purge carries the regenerating command; with no generator it is S3");
        } else if (!COMMAND_RE.test(undo) && !rawHasBacktick(get("undo"))) {
          error("P-UNDO", name, ln, `the regeneration command "${undo}" does not look like a command`);
        }
      }
    } else if (action === "move" || action === "settle") {
      if (!undo || undo === "none") {
        error("P-UNDO", name, ln, `an ${action} has no undo command; an S1 action without an undo is not reversible`);
      } else if (abs && !lower(undo).includes(lower(abs)) && !lower(undo).includes(lower(basename(abs)))) {
        error("P-UNDO", name, ln, "the undo command does not name the target path, so it cannot be run verbatim for this item");
      }
    }

    if (abs) {
      if (inside(abs, resolve(sink, "quarantine")) || inside(abs, resolve(sink, "raw")) ||
          inside(abs, resolve(sink, "logs")) || lower(abs) === lower(resolve(sink, "MANIFEST.md"))) {
        error("P-SINK-PROTECTED", name, ln, `a plan row names the run sink's record: ${display(abs)}`);
      } else if (inside(abs, sink)) {
        if (underSinkScratch(abs, sink)) {
          warn("P-SINK-SCRATCH", name, ln,
            `tmp/ or out/ of the run is disputed by SKILL.md:339 and paths.md:44-49: ${display(abs)} (fails under --strict)`);
        } else {
          error("P-SINK-PROTECTED", name, ln, `a plan row names a sink directory or file: ${display(abs)}`);
        }
      }
      if (action === "settle") {
        const fw = frameworkDirFor(abs, opts.root);
        if (fw) error("P-SETTLE-FRAMEWORK", name, ln, `${fw} is framework-required and is never settled`);
        const key = lower(abs);
        if (seen.has(key)) error("P-DUPLICATE", name, ln, `duplicate plan row (first at line ${seen.get(key)})`);
        else seen.set(key, ln);
      }
    }

    if (safety === "S3") sawS3 = true;
    if (!manifestRows.length) {
      warn("P-MANIFEST-MISSING", name, ln, "no MANIFEST.md rows to cross-reference");
    } else {
      const m = manifestRows.find((r) => lower(r.abs) === lower(abs || ""));
      if (!m) {
        error("P-MANIFEST-MISSING", name, ln, `plan row ${p} has no MANIFEST.md row; it was never classified before the plan`);
      } else {
        if (m.class !== "disposable") {
          error("P-MANIFEST-CLASS", name, ln, `manifest class for this path is "${m.class}", so it may not be planned`);
        }
        if (m.disposition !== (action === "move" ? "quarantine" : action === "settle" ? "settle" : "purge")) {
          error("P-MANIFEST-CLASS", name, ln,
            `manifest disposition "${m.disposition}" disagrees with plan action "${action}"`);
        }
        if (m.safety !== safety) {
          error("P-MANIFEST-CLASS", name, ln, `manifest safety "${m.safety}" disagrees with plan safety "${safety}"`);
        }
      }
    }
    rows.push({ line: ln, abs, action, safety });
  }

  if (sawS3 && !hasConfirmCols) {
    error("P-CONFIRM", name, null,
      "an S3 row exists but the plan table has no confirmed-by | confirmed-at columns");
  }
  return rows;
}

function rawHasBacktick(raw) {
  return String(raw || "").includes("`");
}

// ---------------------------------------------------------------- JOURNAL

function journalFiles(sink) {
  const logs = resolve(sink, "logs");
  if (!existsSync(logs)) return [];
  return readdirSync(logs).map((n) => resolve(logs, n));
}

function checkJournal(sink, planRows, planName) {
  const all = journalFiles(sink);
  const journals = all.filter((f) => /^journal-\d{4}-\d{2}-\d{2}\.jsonl$/.test(basename(f))).sort().reverse();
  for (const f of all) {
    if (basename(f).endsWith(".jsonl") && !journals.includes(f)) {
      warn("J-NAME", `logs/${basename(f)}`, null, "journal file name is not journal-YYYY-MM-DD.jsonl");
    }
  }

  const entries = [];
  const quarantine = resolve(sink, "quarantine");
  const quarantined = existsSync(quarantine) ? listFiles(quarantine) : [];
  if (!journals.length) {
    if (quarantined.length) {
      error("J-MISSING", "logs/", null, `${quarantined.length} file(s) sit in quarantine/ with no journal to undo them`);
    }
    return entries;
  }

  const journalLineOrigins = new Set();
  for (const file of journals) {
    const name = display(file);
    const text = readText(file);
    if (text === null) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i].trim();
      if (!raw) continue;
      const ln = i + 1;
      let e;
      try { e = JSON.parse(raw); }
      catch { error("J-JSON", name, ln, "not a JSON object"); continue; }
      if (!e || typeof e !== "object" || Array.isArray(e)) { error("J-JSON", name, ln, "not a JSON object"); continue; }

      for (const k of ["ts", "action", "from", "class", "reason", "undo"]) {
        if (typeof e[k] !== "string" || !e[k].trim()) error("J-FIELDS", name, ln, `missing required field "${k}"`);
      }
      if (typeof e.ts === "string" && e.ts && !isoStamp(e.ts)) {
        error("J-TS", name, ln, `ts "${e.ts}" is not ISO-8601 with an offset`);
      }
      if (!JOURNAL_ACTIONS.includes(e.action)) {
        error("J-ACTION", name, ln, `action "${e.action}" is not one of ${JOURNAL_ACTIONS.join(", ")}`);
      }
      if (["move", "copy", "rename", "settle"].includes(e.action) && e.class !== "S1") {
        error("J-CLASS", name, ln, `a ${e.action} is reversible and journalled as S1 (got "${e.class}")`);
      }
      if (e.action === "purge" && !["S2", "S3"].includes(e.class)) {
        error("J-CLASS", name, ln, `a purge is S2 or S3 (got "${e.class}")`);
      }

      const fp = String(e.from || "");
      const lit = literalPathProblem(fp);
      if (lit) error("J-FROM", name, ln, `from ${lit}: ${fp}`);
      const ap = absPathProblem(fp);
      if (ap) error("J-FROM", name, ln, `from is ${ap}`);

      if (e.action === "move" || e.action === "copy") {
        const to = String(e.to || "");
        if (!to) error("J-TO", name, ln, `a ${e.action} needs a "to" path`);
        else {
          if (absPathProblem(to)) error("J-TO", name, ln, `to is ${absPathProblem(to)}`);
          if (e.action === "move" && !inside(resolve(to), quarantine)) {
            error("J-QUARANTINE", name, ln, `a move's to path must be inside ${display(quarantine)}/: ${to}`);
          }
        }
      }

      if (e.class === "S3") {
        if (e.undo !== "none") error("J-UNDO", name, ln, 'an S3 removal records undo "none"');
        if (!e["confirmed-by"] || !e["confirmed-at"]) {
          error("J-CONFIRM", name, ln, "an S3 removal must record the confirmation that named it (confirmed-by, confirmed-at)");
        }
      } else {
        if (!e.undo || e.undo === "none") error("J-UNDO", name, ln, `a ${e.class} action needs an executable undo command`);
        else if (["move", "copy", "rename", "settle"].includes(e.action) && fp && !lower(e.undo).includes(lower(resolve(fp)))) {
          error("J-UNDO", name, ln, "the undo command does not contain the resolved from path, so it cannot be run verbatim");
        }
      }

      if (e.action === "settle") {
        const fw = fp ? frameworkDirFor(resolve(fp), opts.root) : null;
        if (fw) error("J-SETTLE-PROTECTED", name, ln, `${fw} is framework-required and is never settled`);
        if (fp && inside(resolve(fp), resolve(sink))) {
          error("J-SETTLE-PROTECTED", name, ln, "a sink directory is never settled");
        }
      }

      if (fp) {
        const fromAbs = resolve(fp);
        const planned = planRows.some((r) => r.abs && lower(r.abs) === lower(fromAbs));
        if (!planned) {
          error("J-UNPLANNED", name, ln, `journal action on ${fp} has no plan row; it was never shown to the user`);
        }
        if (e.to) journalLineOrigins.add(lower(resolve(String(e.to))));
      }
      entries.push({ line: ln, entry: e });
    }
  }

  for (const q of quarantined) {
    if (!journalLineOrigins.has(lower(q))) {
      error("J-QUARANTINE-UNJOURNALLED", display(q), null,
        "file sits in quarantine/ with no journal line naming it as a destination");
    }
  }
  return entries;
}

function listFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    let entries;
    try { entries = readdirSync(d, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const p = resolve(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else out.push(p);
    }
  }
  return out;
}

// ---------------------------------------------------------------- BACKUPS

function checkBackups(root) {
  const dir = resolve(root, "backups");
  if (!existsSync(dir)) return;
  const file = resolve(dir, "BACKUPS.md");
  if (!existsSync(file)) {
    const files = listFiles(dir);
    if (files.length) {
      error("B-MISSING", "backups/", null,
        `${files.length} backup file(s) with no BACKUPS.md; a backup with no row is an incomplete backup`);
    }
    return;
  }
  const text = readText(file);
  if (text === null) return;

  const tables = parseTables(text);
  const t = tableWith(tables, BACKUP_COLUMNS);
  if (!t) {
    error("B-HEADER", "backups/BACKUPS.md", null,
      `no backup table with the eleven columns: ${BACKUP_COLUMNS.join(" | ")}`);
    return;
  }

  const rows = [];
  for (const row of t.rows) {
    const ln = row.line;
    if (row.cells.length !== t.header.length) {
      // restore-evidence may itself contain an unescaped pipe in old notes; report and skip
      error("B-ARITY", "backups/BACKUPS.md", ln, `${row.cells.length} cells for ${t.header.length} columns`);
      continue;
    }
    const get = (n) => clean(cell(row, t.header, n));
    const r = {
      line: ln,
      name: get("name"),
      scope: get("scope"),
      created: get("created"),
      bytes: get("bytes"),
      sha256: get("sha256"),
      disposition: get("disposition"),
      role: get("retention-role"),
      supersededBy: get("superseded-by"),
      verified: get("verified"),
      evidence: get("restore-evidence"),
      nextReview: get("next-review"),
    };
    if (!BACKUP_DISPOSITIONS.includes(r.disposition)) {
      error("B-DISPOSITION", "backups/BACKUPS.md", ln,
        `disposition "${r.disposition}" is not one of ${BACKUP_DISPOSITIONS.join(", ")}; no blank dispositions`);
    }
    if (!/\d{4}-\d{2}-\d{2}/.test(r.name)) {
      error("B-NAME", "backups/BACKUPS.md", ln, `backup name "${r.name}" carries no ISO-8601 date`);
    }
    if (!isoDate(r.created)) error("B-CREATED", "backups/BACKUPS.md", ln, `created "${r.created}" is not an ISO-8601 date`);
    if (!/^\d+$/.test(r.bytes)) error("B-BYTES", "backups/BACKUPS.md", ln, `bytes "${r.bytes}" is not a measured integer`);
    if (!/^[a-f0-9]{8,64}$/i.test(r.sha256)) {
      error("B-SHA", "backups/BACKUPS.md", ln, `sha256 "${r.sha256}" is not 8 to 64 hex characters`);
    }
    if (r.verified !== "never" && !isoDate(r.verified)) {
      error("B-VERIFIED", "backups/BACKUPS.md", ln, `verified "${r.verified}" is not an ISO date or "never"`);
    }
    if (!["keep", "previous", "-"].includes(r.role)) {
      error("B-ROLE", "backups/BACKUPS.md", ln, `retention-role "${r.role}" is not keep | previous | -`);
    }
    rows.push(r);
  }

  const scopes = new Map();
  for (const r of rows) {
    const k = r.scope.toLowerCase();
    if (!scopes.has(k)) scopes.set(k, []);
    scopes.get(k).push(r);
  }
  for (const [scope, list] of scopes) {
    const copies = list.filter((r) => BACKUP_DISPOSITIONS.includes(r.disposition) && r.disposition !== "archive");
    const keeps = copies.filter((r) => r.disposition === "keep");
    if (!keeps.length) {
      error("B-SCOPE-KEEP", "backups/BACKUPS.md", list[0].line,
        `scope "${scope}" has no keep row; there is no restore point`);
    }
    const prev = copies.filter((r) => r.role === "previous");
    if (prev.length > 1) {
      error("B-ROLE", "backups/BACKUPS.md", prev[1].line,
        `scope "${scope}" has ${prev.length} previous rows; at most one fallback copy is held`);
    }
    const verified = copies.filter((r) => r.verified !== "never" && isoDate(r.verified));
    const newestVerified = verified
      .filter((r) => isoDate(r.created))
      .sort((a, b) => a.created.localeCompare(b.created))
      .pop();

    for (const r of copies) {
      if (r.disposition === "supersede" || r.disposition === "remove") {
        if (copies.length === 1) {
          error("B-FLOOR", "backups/BACKUPS.md", r.line,
            `scope "${scope}" has a single copy marked ${r.disposition}; the only copy is keep, whatever its age`);
          continue;
        }
        if (!newestVerified) {
          error("B-FLOOR", "backups/BACKUPS.md", r.line,
            `scope "${scope}" has no verified copy; nothing in an unverified family is proposed for removal`);
        } else if (!(r.created < newestVerified.created)) {
          error("B-FLOOR", "backups/BACKUPS.md", r.line,
            `scope "${scope}": ${r.name} is not older than the newest verified copy ${newestVerified.name}; it is not superseded`);
        }
        if (r.disposition === "supersede" && (!r.supersededBy || r.supersededBy === "-")) {
          error("B-SUPERSEDED-BY", "backups/BACKUPS.md", r.line,
            `supersede row must name the newer verified copy in superseded-by`);
        }
        if (r.disposition === "remove" && (!r.evidence || r.evidence === "-")) {
          warn("B-REMOVE-REASON", "backups/BACKUPS.md", r.line,
            "a remove row must quote the reason it is unusable or retired");
        }
      }
    }
  }

  const budgetLine = text.split(/\r?\n/).find((l) => /budget/i.test(l) && /\d/.test(l));
  if (!budgetLine) {
    warn("B-BUDGET", "backups/BACKUPS.md", null,
      "no retention budget stated at the top; without a number, over-budget is an opinion");
  } else {
    const m = budgetLine.match(/(\d[\d.,]*)\s*(b|bytes|kb|mb|gb|kib|mib|gib)\b/i);
    if (m) {
      const mult = { b: 1, bytes: 1, kb: 1e3, mb: 1e6, gb: 1e9, kib: 1024, mib: 1048576, gib: 1073741824 }[m[2].toLowerCase()] || 1;
      const budget = Number(m[1].replace(/,/g, "")) * mult;
      for (const [scope, list] of scopes) {
        const total = list.reduce((n, r) => n + (Number(r.bytes) || 0), 0);
        if (total > budget) {
          const planned = sink ? planFiles(sink).length > 0 : false;
          const msg = `scope "${scope}" is ${total} bytes against a ${budget}-byte budget`;
          if (planned) warn("B-BUDGET-EXCEEDED", "backups/BACKUPS.md", null, msg);
          else error("B-BUDGET-EXCEEDED", "backups/BACKUPS.md", null, msg + "; a sweep over budget must produce a plan in the same turn");
        }
      }
    }
  }
}

// ---------------------------------------------------------------- SINK + GIT

function checkSinkName(sink) {
  const name = basename(sink);
  const m = name.match(/^(\d{4}-\d{2}-\d{2})-([a-z0-9-]{3,40})$/);
  if (!m) {
    error("S-NAME", display(sink), null,
      `sink directory "${name}" is not YYYY-MM-DD-<slug> with a lowercase [a-z0-9-] slug of 3-40 characters`);
    return;
  }
  if (/\d{4}-\d{2}-\d{2}/.test(m[2])) {
    error("S-NAME", display(sink), null, "the slug carries a second date");
  }
  if (!isoDate(m[1])) error("S-NAME", display(sink), null, `date "${m[1]}" is not a real calendar date`);
}

function git(root, args) {
  const r = spawnSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 15000 });
  if (r.error && r.error.code === "ENOENT") return { missing: true };
  return { code: r.status, out: (r.stdout || "").trim(), err: (r.stderr || "").trim() };
}

function checkGit(root) {
  if (!existsSync(resolve(root, ".git"))) return;
  const ignore = git(root, ["check-ignore", "-q", ".work"]);
  if (ignore.missing) { warn("S-GITIGNORE", ".gitignore", null, "git is not installed; the ignore check could not run"); return; }
  if (ignore.code !== 0) {
    error("S-GITIGNORE", ".gitignore", null, ".work/ is not ignored; the sink would appear in git status and can be committed");
  }
  const status = git(root, ["status", "--porcelain"]);
  if (status.missing || status.code !== 0) return;
  for (const line of status.out.split(/\r?\n/)) {
    if (!line.startsWith("?? ")) continue;
    const p = line.slice(3).trim().replace(/^"|"$/g, "");
    const isRootFile = !p.includes("/") && !p.includes("\\");
    if (!isRootFile) continue;
    if (p === ".work/" || ROOT_ALLOW.has(p.toLowerCase())) continue;
    warn("S-ROOT-UNTRACKED", p, null,
      "untracked file at the project root; if this run created it, it belongs in the sink or in MANIFEST.md as a deliverable");
  }
}

function checkUnmanifested(sink, manifestRows) {
  const known = new Set(manifestRows.map((r) => lower(r.abs)));
  for (const sub of ["raw", "tmp"]) {
    const dir = resolve(sink, sub);
    if (!existsSync(dir)) continue;
    for (const f of listFiles(dir)) {
      if (!known.has(lower(f))) {
        warn("M-UNMANIFESTED", display(f), null, `file under ${sub}/ has no MANIFEST.md row`);
      }
    }
  }
}

// ---------------------------------------------------------------- main

const opts = parseArgs(process.argv.slice(2));

let sink = opts.sink || null;
let noSink = false;
if (!sink) {
  const sinks = sinksUnder(opts.root);
  if (!sinks.length) noSink = true;
  else sink = sinks[0];
}

if (noSink) {
  // No run sink: the manifest/plan/journal set does not exist. A backups record still can, and a
  // backup with a bad disposition is a real finding, so it is checked on its own.
  checkBackups(opts.root);
} else {
  if (!existsSync(sink) || !statSync(sink).isDirectory()) fail2(`sink is not a directory: ${sink}`);

  checkSinkName(sink);
  checkGit(opts.root);
  const manifestRows = checkManifest(sink);
  const planRows = checkPlan(sink, manifestRows);
  checkJournal(sink, planRows);
  checkBackups(opts.root);
  if (manifestRows.length) checkUnmanifested(sink, manifestRows);
}

const errors = findings.filter((f) => f.severity === "error");
const warnings = findings.filter((f) => f.severity === "warning");
const failed = errors.length > 0 || (opts.strict && warnings.length > 0);
const emptySet = noSink && findings.length === 0;
const verdict = emptySet ? "NO-ARTIFACT-SET" : failed ? "FAIL" : "PASS";

if (opts.json) {
  process.stdout.write(JSON.stringify({
    tool: "organizer-gate", version: VERSION,
    root: opts.root, sink,
    verdict, strict: opts.strict,
    checks: CHECK_IDS.length,
    errors: errors.length, warnings: warnings.length,
    findings: findings.map((f) => ({ ...f, file: f.file || null })),
  }, null, 2) + "\n");
} else {
  const out = [];
  out.push(`organizer-gate ${VERSION}`);
  out.push(`root: ${opts.root}`);
  out.push(`sink: ${sink ? display(sink) : "(none)"}`);
  if (emptySet) {
    out.push("no artifact set: .work/ is absent or empty - nothing to validate (exit 0)");
  } else {
    out.push(`${verdict} - ${errors.length} error(s), ${warnings.length} warning(s)${opts.strict ? " (strict)" : ""}`);
  }
  if (findings.length) {
    out.push("");
    const order = { error: 0, warning: 1 };
    findings.sort((a, b) => (order[a.severity] - order[b.severity]) || String(a.file).localeCompare(String(b.file)) || (a.line || 0) - (b.line || 0));
    for (const f of findings) {
      const where = f.file ? `${f.file}${f.line ? ":" + f.line : ""}` : "(set)";
      out.push(`[${f.severity === "error" ? "E" : "W"}] ${f.code.padEnd(24)} ${where}  ${f.message}`);
    }
  } else if (!emptySet) {
    out.push("no findings");
  }
  process.stdout.write(out.join("\n") + "\n");
}

process.exit(failed ? 1 : 0);
