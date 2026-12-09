#!/usr/bin/env node
/**
 * check-release-record.mjs - Class B gate for senior-release-gate.
 *
 * Validates a go/no-go release record (templates/RELEASE-RECORD.md) before the
 * record is treated as a release decision. It is a record checker, not a
 * release oracle: it proves the record is complete, sourced, internally
 * consistent and resolveable on disk. It cannot prove a command was executed.
 *
 * Exit codes:
 *   0  the record is valid for its declared RECORD_STATE
 *   1  the record is invalid; findings printed one per line
 *   2  usage or I/O error (no verdict was reached)
 *
 * Usage:
 *   node check-release-record.mjs --root <repo-root> <record.md>
 *   node check-release-record.mjs --root . --stage closed deploy/RELEASE-1.2.0.md
 */

import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, isAbsolute, sep } from "node:path";

const EXIT_PASS = 0;
const EXIT_FAIL = 1;
const EXIT_USAGE = 2;

const SECTIONS = [
  "Header",
  "Candidate",
  "Verification",
  "Migration",
  "Configuration",
  "Rollback",
  "Observability",
  "Deployment",
  "Gate",
  "Decision",
  "Close",
];

// Gate item ids. R1..R17; NO_WAIVER ids can never be WAIVED.
const GATE_ITEMS = {
  R1: "artifact-identity",
  R2: "verification-ci-sha",
  R3: "branch-protection",
  R4: "security-scans",
  R5: "signature-provenance",
  R6: "migration-ordering",
  R7: "migration-reversible",
  R8: "restore-drill",
  R9: "config-diff",
  R10: "secrets-present",
  R11: "flags-default-off",
  R12: "rollback-rehearsed",
  R13: "rollback-artefact",
  R14: "observability",
  R15: "capacity",
  R16: "deploy-mechanics",
  R17: "decision-record",
};
const NO_WAIVER = ["R1", "R2", "R6", "R12", "R13", "R17"];

const DECISIONS = ["GO", "GO WITH CONDITIONS", "NO-GO", "HOLD"];
const STRATEGIES = ["all-at-once", "rolling", "blue-green", "canary"];
const TEST_KINDS = ["unit", "integration", "contract", "migration", "e2e"];
const VERDICTS = ["PASS", "FAIL", "WAIVED"];
const RESULTS = ["pass", "fail", "pending"];

// Placeholder vocabulary. `none` is deliberately NOT a placeholder: it is an
// explicit, checked sentinel meaning "this key does not apply, and the record
// says so". `TODO`/`TBD`/`unknown` are what the gate refuses.
const PLACEHOLDER_EXACT = new Set([
  "",
  "todo",
  "tbd",
  "tbc",
  "unknown",
  "n/a",
  "na",
  "not set",
  "unset",
  "unfilled",
  "placeholder",
  "xxx",
  "?",
  "-",
  "--",
  "---",
  "...",
  "\u2026",
]);

const ROLE_ONLY = new Set([
  "team",
  "the team",
  "owner",
  "tbd",
  "todo",
  "someone",
  "somebody",
  "on-call",
  "oncall",
  "lead",
  "the lead",
  "n/a",
  "na",
  "unassigned",
  "unknown",
  "sre",
  "ops",
  "devops",
  "platform",
  "backend",
  "frontend",
  "engineering",
  "everyone",
  "service owner",
]);

const RE = {
  commit: /^[0-9a-f]{7,40}$/,
  sha256: /^sha256:[0-9a-f]{64}$/,
  sha256Any: /sha256:[0-9a-f]{16,}/,
  version: /^[0-9A-Za-z][0-9A-Za-z._+-]{2,31}$/,
  project: /^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$/,
  range: /^[0-9a-f]{7,40}\.\.[0-9a-f]{7,40}$/,
  freeze: /^(clean|cherry-picks:[0-9a-f]{7,40}(,[0-9a-f]{7,40})*)$/,
  url: /^https:\/\/\S+$/,
  date: /^\d{4}-\d{2}-\d{2}$/,
  iso: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/,
  metric: /^[a-z][a-z0-9_.:-]{2,63}$/,
  person: /^[A-Za-z][A-Za-z.'\u2019-]*( [A-Za-z][A-Za-z.'\u2019-]*){0,3}$/,
  int: /^\d{1,4}$/,
  pct: /^\d{1,3}(\.\d{1,4})?$/,
};

// ---------------------------------------------------------------------------
// findings

const findings = [];
let assertions = 0;

function fail(code, where, message) {
  findings.push({ code, where, message });
}

function expect(code, where, condition, message) {
  assertions += 1;
  if (!condition) fail(code, where, message);
  return condition;
}

function isPlaceholder(value) {
  const v = String(value ?? "").trim();
  const lower = v.toLowerCase();
  if (PLACEHOLDER_EXACT.has(lower)) return true;
  if (/^(todo|tbd|tbc)\b/.test(lower)) return true;
  if (/^unknown\b/.test(lower)) return true;
  if (/^placeholder\b/.test(lower)) return true;
  // Unfilled template residue: <name>, <path>, <reason>.
  if (/<[a-z][a-z0-9 _.-]{0,40}>/i.test(v)) return true;
  // Truncated fragment.
  if (/^[\s.\u2026]+$/.test(v)) return true;
  return false;
}

function isPersonName(value) {
  const v = String(value ?? "").trim();
  if (!v || isPlaceholder(v)) return false;
  if (ROLE_ONLY.has(v.toLowerCase())) return false;
  if (!RE.person.test(v)) return false;
  return v.replace(/[^A-Za-z]/g, "").length >= 3;
}

function hasLocator(value) {
  const v = String(value ?? "");
  if (RE.url.test(v.split(/\s+/)[0] ?? "")) return true;
  if (/https?:\/\//.test(v)) return true;
  if (RE.sha256Any.test(v)) return true;
  if (/(^|[\s(`'"])[A-Za-z0-9_.-]+\/[A-Za-z0-9_.~\/-]+/.test(v)) return true;
  if (/(^|\s)[A-Za-z0-9_.-]+=[^\s,|]+/.test(v)) return true;
  if (/(^|\s)[0-9a-f]{7,40}(\s|$)/.test(v)) return true;
  return false;
}

function parseIso(value) {
  const v = String(value ?? "").trim();
  if (!RE.iso.test(v)) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
}

function parseDateOnly(value) {
  const v = String(value ?? "").trim();
  if (!RE.date.test(v)) return null;
  const d = new Date(`${v}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

// "a=1 b=2" -> { a: "1", b: "2" }; null when a token has no "="
function parseFields(value) {
  const out = {};
  const tokens = String(value ?? "").trim().split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    const eq = token.indexOf("=");
    if (eq <= 0) return null;
    const key = token.slice(0, eq);
    const val = token.slice(eq + 1);
    if (!val) return null;
    out[key] = val;
  }
  return out;
}

function parseCsv(value) {
  return String(value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// argument handling

function parseArgs(argv) {
  const opts = { root: null, stage: null, record: null, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--root") {
      opts.root = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--root=")) {
      opts.root = arg.slice(7);
    } else if (arg === "--stage") {
      opts.stage = argv[i + 1] ?? null;
      i += 1;
    } else if (arg.startsWith("--stage=")) {
      opts.stage = arg.slice(8);
    } else if (arg.startsWith("--")) {
      return { error: `unknown option ${arg}` };
    } else if (!opts.record) {
      opts.record = arg;
    } else {
      return { error: `unexpected argument ${arg}` };
    }
  }
  if (opts.help) return opts;
  if (!opts.record) return { error: "no record path given" };
  if (!opts.root) return { error: "--root <repo-root> is required: the gate resolves every path claim on disk" };
  if (opts.stage && !["pre-deploy", "closed"].includes(opts.stage)) {
    return { error: `--stage must be pre-deploy or closed, got ${opts.stage}` };
  }
  return opts;
}

// ---------------------------------------------------------------------------
// parse the record

function parseRecord(text) {
  const keys = new Map(); // key -> [{ value, line }]
  const gate = new Map(); // id -> [{ value, line }]
  const conditions = [];
  const sectionOrder = [];
  const seenSections = new Set();
  let current = null;

  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const lineNo = i + 1;
    const trimmed = raw.trim();

    if (!trimmed) continue;
    if (trimmed.startsWith("<!--")) continue;

    const heading = /^##\s+(.+?)\s*$/.exec(trimmed);
    if (heading) {
      const name = heading[1];
      if (!SECTIONS.includes(name)) {
        fail("X01", `L${lineNo}`, `unknown section "## ${name}"; allowed: ${SECTIONS.join(", ")}`);
        current = null;
        continue;
      }
      if (seenSections.has(name)) {
        fail("X01", `L${lineNo}`, `duplicate section "## ${name}"`);
        current = name;
        continue;
      }
      seenSections.add(name);
      sectionOrder.push(name);
      current = name;
      continue;
    }

    if (trimmed.startsWith("#")) continue; // H1 title

    const gateLine = /^GATE\s+(R\d{1,2}):\s*(.+)$/.exec(trimmed);
    if (gateLine) {
      if (current !== "Gate") {
        fail("X01", `L${lineNo}`, "GATE line outside the ## Gate section");
        continue;
      }
      const id = gateLine[1];
      const body = gateLine[2].trim();
      if (!gate.has(id)) gate.set(id, []);
      gate.get(id).push({ value: body, line: lineNo });
      continue;
    }

    const kv = /^([A-Z][A-Z0-9_]{1,30}):\s*(.*)$/.exec(trimmed);
    if (kv) {
      const key = kv[1];
      const value = kv[2].trim();
      if (!current) {
        fail("X01", `L${lineNo}`, `key ${key} outside any recognised section`);
        continue;
      }
      if (key === "CONDITION") {
        conditions.push({ value, line: lineNo, section: current });
        continue;
      }
      if (!keys.has(key)) keys.set(key, []);
      keys.get(key).push({ value, line: lineNo, section: current });
      continue;
    }

    // Anything else is prose. Prose is legal between keys; it never satisfies one.
  }

  return { keys, gate, conditions, sectionOrder, seenSections };
}

// ---------------------------------------------------------------------------
// key access helpers

function getOne(keys, key, section, record) {
  const entries = keys.get(key);
  if (!entries || entries.length === 0) {
    if (section) {
      fail("X02", `## ${section}`, `required key ${key} is missing`);
      assertions += 1;
    }
    return { value: null, line: null };
  }
  if (entries.length > 1) {
    fail("X01", `L${entries.map((e) => e.line).join(",L")}`, `${key} appears ${entries.length} times`);
  }
  const entry = entries[0];
  if (section && entry.section !== section) {
    fail("X01", `L${entry.line}`, `${key} belongs in ## ${section}, found in ## ${entry.section}`);
  }
  assertions += 1;
  return entry;
}

function requireValue(entry, key) {
  const where = entry.line ? `L${entry.line}` : key;
  if (entry.value === null) return null;
  if (isPlaceholder(entry.value)) {
    fail("X04", where, `${key} is empty or a placeholder ("${entry.value}")`);
    assertions += 1;
    return null;
  }
  assertions += 1;
  return entry.value;
}

// ---------------------------------------------------------------------------
// root-relative path resolution

function checkPath(value, where, key) {
  const raw = String(value ?? "").trim();
  assertions += 1;
  if (RE.url.test(raw)) return true; // a URL is a locator, handled by the caller
  if (isAbsolute(raw)) {
    fail("X07", where, `${key} must be repo-relative, got an absolute path "${raw}"`);
    return false;
  }
  const abs = resolve(rootDir, raw);
  if (abs !== rootDir && !abs.startsWith(rootDir + sep)) {
    fail("X07", where, `${key} escapes --root: "${raw}" resolves outside ${rootDir}`);
    return false;
  }
  if (!existsSync(abs)) {
    fail("X07", where, `${key} points at "${raw}" which does not exist under ${rootDir}`);
    return false;
  }
  return true;
}

function checkPathOrUrl(value, where, key) {
  const raw = String(value ?? "").trim();
  if (RE.url.test(raw)) {
    assertions += 1;
    return true;
  }
  return checkPath(raw, where, key);
}

// ---------------------------------------------------------------------------
// validation

let rootDir = ".";

function validate(record, opts) {
  const { keys, gate, conditions, sectionOrder, seenSections } = record;

  // --- section completeness and order -------------------------------------
  for (const name of SECTIONS) {
    if (!seenSections.has(name)) {
      fail("X01", `## ${name}`, "required section is missing");
      assertions += 1;
    }
  }
  let lastIndex = -1;
  for (const name of sectionOrder) {
    const index = SECTIONS.indexOf(name);
    if (index < lastIndex) {
      fail("X01", `## ${name}`, `section is out of order; expected order: ${SECTIONS.join(" > ")}`);
    }
    lastIndex = Math.max(lastIndex, index);
  }

  // --- Header -------------------------------------------------------------
  const state = requireValue(getOne(keys, "RECORD_STATE", "Header"), "RECORD_STATE");
  if (state && !["pre-deploy", "closed"].includes(state)) {
    fail("X05", "RECORD_STATE", `must be pre-deploy or closed, got "${state}"`);
  }
  if (opts.stage && state && opts.stage !== state) {
    fail("X05", "RECORD_STATE", `--stage ${opts.stage} contradicts RECORD_STATE ${state}`);
  }
  const project = requireValue(getOne(keys, "PROJECT", "Header"), "PROJECT");
  if (project && !RE.project.test(project)) {
    fail("X06", "PROJECT", `not a project token: "${project}"`);
  }
  const version = requireValue(getOne(keys, "VERSION", "Header"), "VERSION");
  if (version && !RE.version.test(version)) {
    fail("X06", "VERSION", `not a version token: "${version}"`);
  }

  // --- Candidate ----------------------------------------------------------
  const commitEntry = getOne(keys, "COMMIT", "Candidate");
  const commit = requireValue(commitEntry, "COMMIT");
  if (commit && !RE.commit.test(commit)) {
    fail("X06", `L${commitEntry.line}`, `COMMIT must be 7-40 hex characters, got "${commit}"`);
  }

  const digestEntry = getOne(keys, "ARTIFACT_DIGEST", "Candidate");
  const digest = requireValue(digestEntry, "ARTIFACT_DIGEST");
  if (digest && !RE.sha256.test(digest)) {
    fail("X06", `L${digestEntry.line}`, `ARTIFACT_DIGEST must be sha256:<64 hex>, got "${digest}"`);
  }

  requireValue(getOne(keys, "BUILD_ID", "Candidate"), "BUILD_ID");

  const builtOnce = requireValue(getOne(keys, "BUILT_ONCE", "Candidate"), "BUILT_ONCE");
  if (builtOnce && !["yes", "no"].includes(builtOnce)) {
    fail("X05", "BUILT_ONCE", `must be yes or no, got "${builtOnce}"`);
  }
  const promoted = requireValue(getOne(keys, "PROMOTED_SAME_ARTIFACT", "Candidate"), "PROMOTED_SAME_ARTIFACT");
  if (promoted && !["yes", "no"].includes(promoted)) {
    fail("X05", "PROMOTED_SAME_ARTIFACT", `must be yes or no, got "${promoted}"`);
  }

  const changelogEntry = getOne(keys, "CHANGELOG", "Candidate");
  const changelog = requireValue(changelogEntry, "CHANGELOG");
  if (changelog) checkPath(changelog, `L${changelogEntry.line}`, "CHANGELOG");

  const changelogRangeEntry = getOne(keys, "CHANGELOG_RANGE", "Candidate");
  const changelogRange = requireValue(changelogRangeEntry, "CHANGELOG_RANGE");
  if (changelogRange && !RE.range.test(changelogRange)) {
    fail("X06", `L${changelogRangeEntry.line}`, `CHANGELOG_RANGE must be <sha>..<sha>, got "${changelogRange}"`);
  }

  const freezeEntry = getOne(keys, "FREEZE", "Candidate");
  const freeze = requireValue(freezeEntry, "FREEZE");
  if (freeze && !RE.freeze.test(freeze)) {
    fail("X06", `L${freezeEntry.line}`, `FREEZE must be "clean" or "cherry-picks:<sha>,<sha>", got "${freeze}"`);
  }

  // --- Verification -------------------------------------------------------
  const ciUrlEntry = getOne(keys, "CI_RUN_URL", "Verification");
  const ciUrl = requireValue(ciUrlEntry, "CI_RUN_URL");
  if (ciUrl && !RE.url.test(ciUrl)) {
    fail("X06", `L${ciUrlEntry.line}`, `CI_RUN_URL must be an https URL, got "${ciUrl}"`);
  }

  const ciCommitEntry = getOne(keys, "CI_COMMIT", "Verification");
  const ciCommit = requireValue(ciCommitEntry, "CI_COMMIT");
  if (ciCommit && !RE.commit.test(ciCommit)) {
    fail("X06", `L${ciCommitEntry.line}`, `CI_COMMIT must be 7-40 hex characters, got "${ciCommit}"`);
  }
  // X08 - the whole point: green CI must be green on the shipped commit.
  if (commit && ciCommit && RE.commit.test(commit) && RE.commit.test(ciCommit)) {
    assertions += 1;
    if (!commit.startsWith(ciCommit) && !ciCommit.startsWith(commit)) {
      fail(
        "X08",
        `L${ciCommitEntry.line}`,
        `CI_COMMIT ${ciCommit} is not the shipped COMMIT ${commit}; a green run on another commit proves nothing about this artifact`,
      );
    }
  }

  const protectionEntry = getOne(keys, "BRANCH_PROTECTION", "Verification");
  const protection = requireValue(protectionEntry, "BRANCH_PROTECTION");
  if (protection && !["required", "advisory"].includes(protection)) {
    fail("X05", `L${protectionEntry.line}`, `BRANCH_PROTECTION must be required or advisory, got "${protection}"`);
  }

  const categoriesEntry = getOne(keys, "TEST_CATEGORIES", "Verification");
  const categories = requireValue(categoriesEntry, "TEST_CATEGORIES");
  let categoriesOk = false;
  if (categories) {
    const list = parseCsv(categories);
    const unknown = list.filter((c) => !TEST_KINDS.includes(c));
    if (unknown.length) {
      fail("X25", `L${categoriesEntry.line}`, `unknown test categories: ${unknown.join(", ")}`);
    } else {
      if (list.length < 3) {
        fail("X25", `L${categoriesEntry.line}`, `only ${list.length} categories; at least 3 required`);
      } else if (!list.includes("e2e")) {
        fail("X25", `L${categoriesEntry.line}`, "e2e is required: a suite with no end-to-end case does not prove a release");
      } else {
        categoriesOk = true;
      }
    }
  }

  const scansEntry = getOne(keys, "SECURITY_SCANS", "Verification");
  const scans = requireValue(scansEntry, "SECURITY_SCANS");
  if (scans) {
    const list = parseCsv(scans);
    const bad = list.filter((s) => !/^[a-z0-9][a-z0-9_.-]*@[0-9][^\s,]*$/i.test(s));
    if (bad.length) {
      fail("X06", `L${scansEntry.line}`, `scan entries must be tool@version, offenders: ${bad.join(", ")}`);
    }
  }

  const signatureEntry = getOne(keys, "SIGNATURE_VERIFY", "Verification");
  const signature = requireValue(signatureEntry, "SIGNATURE_VERIFY");
  let signatureVerified = false;
  if (signature) {
    if (/^cosign\s+\S+/.test(signature) || /^slsa-verifier\s+\S+/.test(signature)) {
      signatureVerified = true;
    } else if (signature !== "none") {
      fail("X06", `L${signatureEntry.line}`, `SIGNATURE_VERIFY must be "cosign ...", "slsa-verifier ..." or "none", got "${signature}"`);
    }
  }

  const hotEntry = getOne(keys, "HOT_PATH_CHANGED", "Verification");
  const hot = requireValue(hotEntry, "HOT_PATH_CHANGED");
  const hotChanged = hot === "yes";
  if (hot && !["yes", "no"].includes(hot)) {
    fail("X05", `L${hotEntry.line}`, `HOT_PATH_CHANGED must be yes or no, got "${hot}"`);
  }

  const perfEntry = getOne(keys, "PERF_EVIDENCE", "Verification");
  const perf = requireValue(perfEntry, "PERF_EVIDENCE");
  let perfOk = false;
  if (perf) {
    if (perf === "none") {
      if (hotChanged) {
        fail("X26", `L${perfEntry.line}`, "HOT_PATH_CHANGED is yes but PERF_EVIDENCE is none");
      } else {
        perfOk = true;
      }
    } else {
      const f = parseFields(perf);
      if (!f) {
        fail("X26", `L${perfEntry.line}`, "PERF_EVIDENCE must be key=value fields or none");
      } else {
        const missing = ["metric", "p95_before", "p95_after", "n"].filter((k) => !(k in f));
        if (missing.length) {
          fail("X26", `L${perfEntry.line}`, `PERF_EVIDENCE missing ${missing.join(", ")}`);
        } else if (!RE.pct.test(f.p95_before) || !RE.pct.test(f.p95_after) || !RE.int.test(f.n)) {
          fail("X26", `L${perfEntry.line}`, "PERF_EVIDENCE p95_before/p95_after must be numbers and n an integer");
        } else {
          perfOk = true;
        }
      }
    }
  }

  // --- Migration ----------------------------------------------------------
  const migrationCountEntry = getOne(keys, "MIGRATION_COUNT", "Migration");
  const migrationCountRaw = requireValue(migrationCountEntry, "MIGRATION_COUNT");
  let migrationCount = 0;
  let migrationCountOk = false;
  if (migrationCountRaw !== null) {
    if (!RE.int.test(migrationCountRaw)) {
      fail("X06", `L${migrationCountEntry.line}`, `MIGRATION_COUNT must be an integer, got "${migrationCountRaw}"`);
    } else {
      migrationCount = Number(migrationCountRaw);
      migrationCountOk = true;
    }
  }
  const hasMigrations = migrationCountOk && migrationCount > 0;

  const orderEntry = getOne(keys, "MIGRATION_ORDER", "Migration");
  const order = requireValue(orderEntry, "MIGRATION_ORDER");
  if (order) {
    if (hasMigrations) {
      assertions += 1;
      if (order !== "expand,backfill,deploy,contract") {
        fail(
          "X21",
          `L${orderEntry.line}`,
          `MIGRATION_ORDER must be exactly "expand,backfill,deploy,contract" when migrations exist, got "${order}"`,
        );
      }
    } else if (migrationCountOk && order !== "none") {
      fail("X21", `L${orderEntry.line}`, `MIGRATION_COUNT is 0 but MIGRATION_ORDER is "${order}"; use none`);
    }
  }

  const reversibleEntry = getOne(keys, "MIGRATION_REVERSIBLE", "Migration");
  const reversible = requireValue(reversibleEntry, "MIGRATION_REVERSIBLE");
  if (reversible) {
    if (!/^yes$/.test(reversible) && !/^forward-only: .{10,}$/.test(reversible)) {
      fail(
        "X06",
        `L${reversibleEntry.line}`,
        `MIGRATION_REVERSIBLE must be "yes" or "forward-only: <reason of 10+ chars>", got "${reversible}"`,
      );
    }
  }

  const drillEntry = getOne(keys, "RESTORE_DRILL", "Migration");
  const drill = requireValue(drillEntry, "RESTORE_DRILL");
  let drillHashMatch = false;
  if (drill) {
    if (!hasMigrations) {
      if (drill !== "none") {
        fail("X22", `L${drillEntry.line}`, `MIGRATION_COUNT is 0 but RESTORE_DRILL is "${drill}"; use none`);
      }
    } else {
      const f = parseFields(drill);
      if (!f) {
        fail("X22", `L${drillEntry.line}`, "RESTORE_DRILL must be key=value fields");
      } else {
        const missing = ["date", "env", "file", "hash"].filter((k) => !(k in f));
        if (missing.length) {
          fail("X22", `L${drillEntry.line}`, `RESTORE_DRILL missing ${missing.join(", ")}`);
        } else {
          if (!parseDateOnly(f.date)) {
            fail("X22", `L${drillEntry.line}`, `RESTORE_DRILL date is not YYYY-MM-DD: "${f.date}"`);
          }
          if (!["match", "mismatch"].includes(f.hash)) {
            fail("X22", `L${drillEntry.line}`, `RESTORE_DRILL hash must be match or mismatch, got "${f.hash}"`);
          } else {
            drillHashMatch = f.hash === "match";
          }
          checkPath(f.file, `L${drillEntry.line}`, "RESTORE_DRILL file");
        }
      }
    }
  }

  const backfillEntry = getOne(keys, "BACKFILL", "Migration");
  const backfill = requireValue(backfillEntry, "BACKFILL");
  if (backfill && !["chunked", "none"].includes(backfill)) {
    fail("X05", `L${backfillEntry.line}`, `BACKFILL must be chunked or none, got "${backfill}"`);
  }

  // --- Configuration ------------------------------------------------------
  const configEntry = getOne(keys, "CONFIG_DIFF", "Configuration");
  const configDiff = requireValue(configEntry, "CONFIG_DIFF");
  if (configDiff) checkPath(configDiff, `L${configEntry.line}`, "CONFIG_DIFF");

  const secretsAddedEntry = getOne(keys, "SECRETS_ADDED", "Configuration");
  const secretsAddedRaw = requireValue(secretsAddedEntry, "SECRETS_ADDED");
  let secretsAdded = 0;
  let secretsAddedOk = false;
  if (secretsAddedRaw !== null) {
    if (!RE.int.test(secretsAddedRaw)) {
      fail("X06", `L${secretsAddedEntry.line}`, `SECRETS_ADDED must be an integer count, got "${secretsAddedRaw}"`);
    } else {
      secretsAdded = Number(secretsAddedRaw);
      secretsAddedOk = true;
    }
  }

  const secretsPresentEntry = getOne(keys, "SECRETS_PRESENT_IN_TARGET", "Configuration");
  const secretsPresent = requireValue(secretsPresentEntry, "SECRETS_PRESENT_IN_TARGET");
  let secretsOk = false;
  if (secretsPresent) {
    if (!["yes", "no", "none-added"].includes(secretsPresent)) {
      fail("X05", `L${secretsPresentEntry.line}`, `SECRETS_PRESENT_IN_TARGET must be yes, no or none-added, got "${secretsPresent}"`);
    } else if (secretsAddedOk && secretsAdded > 0 && secretsPresent !== "yes") {
      fail(
        "X23",
        `L${secretsPresentEntry.line}`,
        `${secretsAdded} secret(s) added but SECRETS_PRESENT_IN_TARGET is "${secretsPresent}"; a secret added at boot is an outage`,
      );
    } else if (secretsAddedOk && secretsAdded === 0 && secretsPresent === "yes") {
      fail("X23", `L${secretsPresentEntry.line}`, "SECRETS_ADDED is 0 but SECRETS_PRESENT_IN_TARGET is yes; use none-added");
    } else {
      secretsOk = true;
    }
  }

  const flagsEntry = getOne(keys, "FLAGS", "Configuration");
  const flags = requireValue(flagsEntry, "FLAGS");
  let flagsOff = false;
  if (flags) {
    if (flags === "none") {
      flagsOff = true;
    } else {
      const list = parseCsv(flags);
      const bad = list.filter((f) => !/^[A-Za-z][A-Za-z0-9_.-]*=(off|on)$/.test(f));
      const on = list.filter((f) => f.endsWith("=on"));
      if (bad.length) {
        fail("X24", `L${flagsEntry.line}`, `FLAGS entries must be name=off or name=on, offenders: ${bad.join(", ")}`);
      } else if (on.length) {
        fail("X24", `L${flagsEntry.line}`, `shipping flags enabled: ${on.join(", ")}; a risky flag ships off`);
      } else {
        flagsOff = true;
      }
    }
  }

  const killSwitchEntry = getOne(keys, "FLAG_KILL_SWITCH", "Configuration");
  const killSwitch = requireValue(killSwitchEntry, "FLAG_KILL_SWITCH");
  if (killSwitch && !["deploy-free", "deploy-required", "none"].includes(killSwitch)) {
    fail("X05", `L${killSwitchEntry.line}`, `FLAG_KILL_SWITCH must be deploy-free, deploy-required or none, got "${killSwitch}"`);
  }

  // --- Rollback -----------------------------------------------------------
  const rollbackCmdEntry = getOne(keys, "ROLLBACK_COMMAND", "Rollback");
  const rollbackCmd = requireValue(rollbackCmdEntry, "ROLLBACK_COMMAND");
  if (rollbackCmd && rollbackCmd.length < 8) {
    fail("X06", `L${rollbackCmdEntry.line}`, "ROLLBACK_COMMAND is too short to be a command");
  }

  const rollbackArtefactEntry = getOne(keys, "ROLLBACK_ARTEFACT", "Rollback");
  const rollbackArtefact = requireValue(rollbackArtefactEntry, "ROLLBACK_ARTEFACT");
  let rollbackArtefactExists = false;
  if (rollbackArtefact) {
    rollbackArtefactExists = checkPath(rollbackArtefact, `L${rollbackArtefactEntry.line}`, "ROLLBACK_ARTEFACT");
  }

  const rehearsalEntry = getOne(keys, "ROLLBACK_REHEARSAL", "Rollback");
  const rehearsal = requireValue(rehearsalEntry, "ROLLBACK_REHEARSAL");
  let rehearsalPass = false;
  if (rehearsal) {
    const f = parseFields(rehearsal);
    if (!f) {
      fail("X06", `L${rehearsalEntry.line}`, "ROLLBACK_REHEARSAL must be key=value fields");
    } else {
      const missing = ["env", "date", "result"].filter((k) => !(k in f));
      if (missing.length) {
        fail("X06", `L${rehearsalEntry.line}`, `ROLLBACK_REHEARSAL missing ${missing.join(", ")}`);
      } else {
        if (!parseIso(f.date) && !parseDateOnly(f.date)) {
          fail("X06", `L${rehearsalEntry.line}`, `ROLLBACK_REHEARSAL date is not ISO-8601: "${f.date}"`);
        }
        if (!["pass", "fail"].includes(f.result)) {
          fail("X06", `L${rehearsalEntry.line}`, `ROLLBACK_REHEARSAL result must be pass or fail, got "${f.result}"`);
        } else {
          rehearsalPass = f.result === "pass";
        }
      }
    }
  }

  const rollbackMinutesEntry = getOne(keys, "ROLLBACK_TARGET_MINUTES", "Rollback");
  const rollbackMinutesRaw = requireValue(rollbackMinutesEntry, "ROLLBACK_TARGET_MINUTES");
  let rollbackMinutes = null;
  if (rollbackMinutesRaw !== null) {
    if (!/^\d{1,3}$/.test(rollbackMinutesRaw)) {
      fail("X06", `L${rollbackMinutesEntry.line}`, `ROLLBACK_TARGET_MINUTES must be an integer, got "${rollbackMinutesRaw}"`);
    } else {
      rollbackMinutes = Number(rollbackMinutesRaw);
    }
  }

  const toleranceMinutesEntry = getOne(keys, "OUTAGE_TOLERANCE_MINUTES", "Rollback");
  const toleranceMinutesRaw = requireValue(toleranceMinutesEntry, "OUTAGE_TOLERANCE_MINUTES");
  let toleranceMinutes = null;
  if (toleranceMinutesRaw !== null) {
    if (!RE.int.test(toleranceMinutesRaw)) {
      fail("X06", `L${toleranceMinutesEntry.line}`, `OUTAGE_TOLERANCE_MINUTES must be an integer, got "${toleranceMinutesRaw}"`);
    } else {
      toleranceMinutes = Number(toleranceMinutesRaw);
    }
  }
  // X10 - the rollback-time test that used to be unfalsifiable prose.
  if (rollbackMinutes !== null && toleranceMinutes !== null) {
    assertions += 1;
    if (rollbackMinutes >= toleranceMinutes) {
      fail(
        "X10",
        `L${rollbackMinutesEntry.line}`,
        `ROLLBACK_TARGET_MINUTES ${rollbackMinutes} is not shorter than OUTAGE_TOLERANCE_MINUTES ${toleranceMinutes}`,
      );
    }
  }

  const triggerEntry = getOne(keys, "ROLLBACK_TRIGGER", "Rollback");
  const trigger = requireValue(triggerEntry, "ROLLBACK_TRIGGER");
  if (trigger) {
    const f = parseFields(trigger);
    if (!f || !f.metric || !f.threshold) {
      fail("X06", `L${triggerEntry.line}`, 'ROLLBACK_TRIGGER must be "metric=<name> threshold=<op><number>"');
    } else if (!RE.metric.test(f.metric)) {
      fail("X06", `L${triggerEntry.line}`, `ROLLBACK_TRIGGER metric name is not a metric token: "${f.metric}"`);
    } else if (!/^[<>]=?\d+(\.\d+)?$/.test(f.threshold)) {
      fail("X06", `L${triggerEntry.line}`, `ROLLBACK_TRIGGER threshold must be <op><number>, got "${f.threshold}"`);
    }
  }

  const previousEntry = getOne(keys, "PREVIOUS_DIGEST", "Rollback");
  const previousDigest = requireValue(previousEntry, "PREVIOUS_DIGEST");
  if (previousDigest && !RE.sha256.test(previousDigest)) {
    fail("X06", `L${previousEntry.line}`, `PREVIOUS_DIGEST must be sha256:<64 hex>, got "${previousDigest}"`);
  }
  // X09 - rolling back to the artifact you just shipped is not a rollback.
  if (previousDigest && digest && RE.sha256.test(previousDigest) && RE.sha256.test(digest)) {
    assertions += 1;
    if (previousDigest === digest) {
      fail("X09", `L${previousEntry.line}`, "PREVIOUS_DIGEST equals ARTIFACT_DIGEST; there is no previous artifact to roll back to");
    }
  }

  // --- Observability ------------------------------------------------------
  const dashboardEntry = getOne(keys, "DASHBOARD", "Observability");
  const dashboard = requireValue(dashboardEntry, "DASHBOARD");
  if (dashboard) checkPathOrUrl(dashboard, `L${dashboardEntry.line}`, "DASHBOARD");

  const alertsEntry = getOne(keys, "ALERTS", "Observability");
  const alerts = requireValue(alertsEntry, "ALERTS");
  let alertsRunbook = null;
  if (alerts) {
    const f = parseFields(alerts);
    if (!f || !f.count || !f.runbook) {
      fail("X06", `L${alertsEntry.line}`, 'ALERTS must be "count=<n> runbook=<path>"');
    } else {
      if (!/^\d{1,3}$/.test(f.count) || Number(f.count) < 1) {
        fail("X06", `L${alertsEntry.line}`, `ALERTS count must be an integer >= 1, got "${f.count}"`);
      }
      alertsRunbook = f.runbook;
      checkPath(f.runbook, `L${alertsEntry.line}`, "ALERTS runbook");
    }
  }

  const runbookEntry = getOne(keys, "RUNBOOK", "Observability");
  const runbook = requireValue(runbookEntry, "RUNBOOK");
  if (runbook) checkPath(runbook, `L${runbookEntry.line}`, "RUNBOOK");
  // X19 - the alert's runbook and the release runbook must be the same file.
  if (runbook && alertsRunbook) {
    assertions += 1;
    if (runbook !== alertsRunbook) {
      fail("X19", `L${runbookEntry.line}`, `RUNBOOK is "${runbook}" but ALERTS points at "${alertsRunbook}"`);
    }
  }

  const businessEntry = getOne(keys, "BUSINESS_INDICATOR", "Observability");
  const business = requireValue(businessEntry, "BUSINESS_INDICATOR");
  if (business && !RE.metric.test(business)) {
    fail("X06", `L${businessEntry.line}`, `BUSINESS_INDICATOR is not a metric token: "${business}"`);
  }

  const logEntry = getOne(keys, "LOG_CORRELATION_FIELD", "Observability");
  const logField = requireValue(logEntry, "LOG_CORRELATION_FIELD");
  if (logField && !RE.metric.test(logField)) {
    fail("X06", `L${logEntry.line}`, `LOG_CORRELATION_FIELD is not a field token: "${logField}"`);
  }

  const oncallEntry = getOne(keys, "ONCALL_ROSTER", "Observability");
  const oncall = requireValue(oncallEntry, "ONCALL_ROSTER");
  if (oncall) checkPath(oncall, `L${oncallEntry.line}`, "ONCALL_ROSTER");

  const authorEntry = getOne(keys, "RELEASE_AUTHOR", "Observability");
  const author = requireValue(authorEntry, "RELEASE_AUTHOR");
  if (author && !isPersonName(author)) {
    fail("X06", `L${authorEntry.line}`, `RELEASE_AUTHOR must be a person's name, got "${author}"`);
  }

  // --- Deployment ---------------------------------------------------------
  const strategyEntry = getOne(keys, "STRATEGY", "Deployment");
  const strategy = requireValue(strategyEntry, "STRATEGY");
  if (strategy && !STRATEGIES.includes(strategy)) {
    fail("X05", `L${strategyEntry.line}`, `STRATEGY must be one of ${STRATEGIES.join(", ")}, got "${strategy}"`);
  }

  const healthEntry = getOne(keys, "HEALTH_CHECKS", "Deployment");
  const health = requireValue(healthEntry, "HEALTH_CHECKS");
  let healthOk = false;
  if (health) {
    const f = parseFields(health);
    if (!f || !f.count || !f.dependencies) {
      fail("X27", `L${healthEntry.line}`, 'HEALTH_CHECKS must be "count=<n> dependencies=<yes|no>"');
    } else if (!/^\d{1,3}$/.test(f.count) || Number(f.count) < 2) {
      fail("X27", `L${healthEntry.line}`, `HEALTH_CHECKS count must be >= 2 (liveness alone is not a gate), got "${f.count}"`);
    } else if (!["yes", "no"].includes(f.dependencies)) {
      fail("X27", `L${healthEntry.line}`, `HEALTH_CHECKS dependencies must be yes or no, got "${f.dependencies}"`);
    } else if (f.dependencies !== "yes") {
      fail("X27", `L${healthEntry.line}`, "HEALTH_CHECKS declares no dependency check; a probe that only proves the process is up passes into a failing state");
    } else {
      healthOk = true;
    }
  }

  const windowEntry = getOne(keys, "DEPLOY_WINDOW", "Deployment");
  const deployWindowRaw = requireValue(windowEntry, "DEPLOY_WINDOW");
  let windowOk = false;
  if (deployWindowRaw) {
    const f = parseFields(deployWindowRaw);
    if (!f || !f.start || !f.end) {
      fail("X20", `L${windowEntry.line}`, 'DEPLOY_WINDOW must be "start=<ISO> end=<ISO>"');
    } else {
      const start = parseIso(f.start);
      const end = parseIso(f.end);
      if (!start) fail("X20", `L${windowEntry.line}`, `DEPLOY_WINDOW start is not ISO-8601 with offset: "${f.start}"`);
      if (!end) fail("X20", `L${windowEntry.line}`, `DEPLOY_WINDOW end is not ISO-8601 with offset: "${f.end}"`);
      if (start && end && end.getTime() <= start.getTime()) {
        fail("X20", `L${windowEntry.line}`, "DEPLOY_WINDOW end is not after start");
      }
      windowOk = Boolean(start && end && end.getTime() > start.getTime());
    }
  }

  const policyEntry = getOne(keys, "PRE_DEPLOY_POLICY", "Deployment");
  const policy = requireValue(policyEntry, "PRE_DEPLOY_POLICY");
  if (policy) checkPathOrUrl(policy, `L${policyEntry.line}`, "PRE_DEPLOY_POLICY");

  const withinEntry = getOne(keys, "WITHIN_POLICY", "Deployment");
  const withinPolicy = requireValue(withinEntry, "WITHIN_POLICY");
  if (withinPolicy && !["yes", "no"].includes(withinPolicy)) {
    fail("X05", `L${withinEntry.line}`, `WITHIN_POLICY must be yes or no, got "${withinPolicy}"`);
  }

  const deployCmdEntry = getOne(keys, "DEPLOY_COMMAND", "Deployment");
  const deployCmd = requireValue(deployCmdEntry, "DEPLOY_COMMAND");
  if (deployCmd && deployCmd.length < 8) {
    fail("X06", `L${deployCmdEntry.line}`, "DEPLOY_COMMAND is too short to be a command");
  }

  const reproducibleEntry = getOne(keys, "REPRODUCIBLE", "Deployment");
  const reproducible = requireValue(reproducibleEntry, "REPRODUCIBLE");
  if (reproducible && !["iac-only", "manual-steps"].includes(reproducible)) {
    fail("X05", `L${reproducibleEntry.line}`, `REPRODUCIBLE must be iac-only or manual-steps, got "${reproducible}"`);
  }

  // --- Gate ---------------------------------------------------------------
  const expectedIds = new Set(Object.keys(GATE_ITEMS));
  for (const id of expectedIds) {
    assertions += 1;
    if (!gate.has(id)) fail("X11", "## Gate", `gate item ${id} (${GATE_ITEMS[id]}) is missing`);
  }
  for (const id of gate.keys()) {
    assertions += 1;
    if (!expectedIds.has(id)) fail("X11", "## Gate", `unknown gate item ${id}; the item set is fixed at ${Object.keys(GATE_ITEMS).join(", ")}`);
  }

  const verdicts = new Map();
  for (const id of expectedIds) {
    const entries = gate.get(id);
    if (!entries || entries.length === 0) continue;
    if (entries.length > 1) {
      fail("X11", `L${entries.map((e) => e.line).join(",L")}`, `gate item ${id} appears ${entries.length} times`);
    }
    const entry = entries[0];
    const where = `L${entry.line}`;
    const verdictMatch = /^(PASS|FAIL|WAIVED)\b\s*(.*)$/.exec(entry.value);
    if (!verdictMatch) {
      fail("X05", where, `${id} verdict must start with PASS, FAIL or WAIVED, got "${entry.value.slice(0, 40)}"`);
      continue;
    }
    const verdict = verdictMatch[1];
    const rest = verdictMatch[2];
    verdicts.set(id, verdict);

    const fields = rest
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean)
      .reduce((acc, part) => {
        const eq = part.indexOf("=");
        if (eq > 0) acc[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
        return acc;
      }, {});

    const evidence = fields.evidence ?? "";
    assertions += 1;
    if (!evidence) {
      fail("X02", where, `${id} has no evidence= field; an unproven verdict is not a verdict`);
    } else if (isPlaceholder(evidence)) {
      fail("X04", where, `${id} evidence is a placeholder ("${evidence}")`);
    } else if (evidence.length < 12) {
      fail("X02", where, `${id} evidence="${evidence}" is too short to locate anything`);
    } else if (!hasLocator(evidence)) {
      fail(
        "X02",
        where,
        `${id} evidence "${evidence}" carries no locator; it must contain a URL, a repo path, a digest or key=value`,
      );
    }

    if (verdict === "WAIVED") {
      assertions += 1;
      if (NO_WAIVER.includes(id)) {
        fail("X12", where, `${id} (${GATE_ITEMS[id]}) has no waiver path; it may only be PASS or FAIL`);
      }
      const missing = ["owner", "control", "expires"].filter((k) => !fields[k]);
      if (missing.length) {
        fail("X13", where, `${id} is WAIVED without ${missing.join(", ")}`);
      }
      if (fields.owner && !isPersonName(fields.owner)) {
        fail("X13", where, `${id} waiver owner "${fields.owner}" is not a named person`);
      }
      if (fields.control && fields.control.length < 8) {
        fail("X13", where, `${id} waiver control is too short to be a compensating control`);
      }
      if (fields.expires && !parseDateOnly(fields.expires)) {
        fail("X13", where, `${id} waiver expires must be YYYY-MM-DD, got "${fields.expires}"`);
      }
    }
  }

  // --- Decision -----------------------------------------------------------
  const decisionEntry = getOne(keys, "DECISION", "Decision");
  const decision = requireValue(decisionEntry, "DECISION");
  if (decision && !DECISIONS.includes(decision)) {
    fail("X05", `L${decisionEntry.line}`, `DECISION must be one of ${DECISIONS.join(" / ")}, got "${decision}"`);
  }

  const deciderEntry = getOne(keys, "DECIDER", "Decision");
  const decider = requireValue(deciderEntry, "DECIDER");
  if (decider && !isPersonName(decider)) {
    fail(
      "X17",
      `L${deciderEntry.line}`,
      `DECIDER "${decider}" is not a named person; a role, a team or a blank is not a decider`,
    );
  }

  const decidedAtEntry = getOne(keys, "DECIDED_AT", "Decision");
  const decidedAtRaw = requireValue(decidedAtEntry, "DECIDED_AT");
  if (decidedAtRaw && !parseIso(decidedAtRaw)) {
    fail("X06", `L${decidedAtEntry.line}`, `DECIDED_AT must be ISO-8601 with an offset, got "${decidedAtRaw}"`);
  }

  const observationEntry = getOne(keys, "OBSERVATION_WINDOW", "Decision");
  const observationRaw = requireValue(observationEntry, "OBSERVATION_WINDOW");
  let observationEnd = null;
  if (observationRaw) {
    const f = parseFields(observationRaw);
    if (!f || !f.start || !f.end) {
      fail("X20", `L${observationEntry.line}`, 'OBSERVATION_WINDOW must be "start=<ISO> end=<ISO>"');
    } else {
      const start = parseIso(f.start);
      const end = parseIso(f.end);
      if (!start) fail("X20", `L${observationEntry.line}`, `OBSERVATION_WINDOW start is not ISO-8601 with offset: "${f.start}"`);
      if (!end) fail("X20", `L${observationEntry.line}`, `OBSERVATION_WINDOW end is not ISO-8601 with offset: "${f.end}"`);
      if (start && end && end.getTime() <= start.getTime()) {
        fail("X20", `L${observationEntry.line}`, "OBSERVATION_WINDOW end is not after start");
      }
      if (end) observationEnd = end;
    }
  }

  // X16 - conditions must be bound to an owner, an expiry and a monitor.
  if (decision === "GO WITH CONDITIONS") {
    assertions += 1;
    if (conditions.length === 0) {
      fail("X16", "## Decision", "GO WITH CONDITIONS has no CONDITION line; a conditional GO without a condition is a GO");
    }
    conditions.forEach((condition, index) => {
      const parts = condition.value.split("|").map((s) => s.trim()).filter(Boolean);
      const text = parts[0] ?? "";
      const fields = {};
      for (const part of parts.slice(1)) {
        const eq = part.indexOf("=");
        if (eq > 0) fields[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
      }
      const where = `L${condition.line}`;
      if (text.length < 12) {
        fail("X16", where, `CONDITION ${index + 1} text is too short to be a condition`);
      }
      const missing = ["owner", "expires", "monitoring"].filter((k) => !fields[k]);
      if (missing.length) {
        fail("X16", where, `CONDITION ${index + 1} is missing ${missing.join(", ")}`);
      }
      if (fields.owner && !isPersonName(fields.owner)) {
        fail("X16", where, `CONDITION ${index + 1} owner "${fields.owner}" is not a named person`);
      }
      if (fields.expires && !parseDateOnly(fields.expires)) {
        fail("X16", where, `CONDITION ${index + 1} expires must be YYYY-MM-DD, got "${fields.expires}"`);
      }
      if (fields.monitoring && !hasLocator(fields.monitoring) && !RE.metric.test(fields.monitoring)) {
        fail("X16", where, `CONDITION ${index + 1} monitoring "${fields.monitoring}" does not name a monitor`);
      }
    });
  } else if (conditions.length > 0) {
    fail("X16", "## Decision", `CONDITION lines present but DECISION is "${decision}"`);
  }

  // --- Close --------------------------------------------------------------
  const smokeEntry = getOne(keys, "SMOKE_RESULT", "Close");
  const smoke = requireValue(smokeEntry, "SMOKE_RESULT");
  const healthResultEntry = getOne(keys, "HEALTH_ENDPOINT_RESULT", "Close");
  const healthResult = requireValue(healthResultEntry, "HEALTH_ENDPOINT_RESULT");
  const txnEntry = getOne(keys, "BUSINESS_TXN_RESULT", "Close");
  const txn = requireValue(txnEntry, "BUSINESS_TXN_RESULT");
  for (const [key, value, entry] of [
    ["SMOKE_RESULT", smoke, smokeEntry],
    ["HEALTH_ENDPOINT_RESULT", healthResult, healthResultEntry],
    ["BUSINESS_TXN_RESULT", txn, txnEntry],
  ]) {
    if (value && !RESULTS.includes(value)) {
      fail("X05", `L${entry.line}`, `${key} must be pass, fail or pending, got "${value}"`);
    }
  }

  const errorRateEntry = getOne(keys, "ERROR_RATE_VS_BASELINE", "Close");
  const errorRateRaw = requireValue(errorRateEntry, "ERROR_RATE_VS_BASELINE");
  if (errorRateRaw) {
    const f = parseFields(errorRateRaw);
    if (!f || !f.before || !f.after) {
      fail("X06", `L${errorRateEntry.line}`, 'ERROR_RATE_VS_BASELINE must be "before=<pct> after=<pct>"');
    } else if (!RE.pct.test(f.before) || !RE.pct.test(f.after)) {
      fail("X06", `L${errorRateEntry.line}`, "ERROR_RATE_VS_BASELINE before/after must be percentages");
    }
  }

  const closedAtEntry = getOne(keys, "WINDOW_CLOSED_AT", "Close");
  const closedAtRaw = requireValue(closedAtEntry, "WINDOW_CLOSED_AT");
  let closedAt = null;
  if (closedAtRaw) {
    if (closedAtRaw !== "pending") {
      closedAt = parseIso(closedAtRaw);
      if (!closedAt) {
        fail("X06", `L${closedAtEntry.line}`, `WINDOW_CLOSED_AT must be ISO-8601 with an offset or pending, got "${closedAtRaw}"`);
      } else if (observationEnd && closedAt.getTime() < observationEnd.getTime()) {
        fail("X18", `L${closedAtEntry.line}`, "WINDOW_CLOSED_AT is before the observation window closes; success declared too early");
      }
    }
  }

  const followupsEntry = getOne(keys, "FOLLOWUPS", "Close");
  const followups = requireValue(followupsEntry, "FOLLOWUPS");
  if (followups && followups !== "none" && !/^count=\d{1,3}$/.test(followups)) {
    fail("X06", `L${followupsEntry.line}`, `FOLLOWUPS must be none or count=<n>, got "${followups}"`);
  }

  // --- state and decision consistency -------------------------------------
  const failingItems = [...verdicts.entries()].filter(([, v]) => v === "FAIL").map(([id]) => id);
  const waivedItems = [...verdicts.entries()].filter(([, v]) => v === "WAIVED").map(([id]) => id);

  if (decision === "GO") {
    assertions += 1;
    if (failingItems.length) {
      fail("X14", "## Decision", `DECISION is GO but gate items ${failingItems.join(", ")} are FAIL`);
    }
    assertions += 1;
    if (waivedItems.length) {
      fail("X14", "## Decision", `DECISION is GO but gate items ${waivedItems.join(", ")} are WAIVED; use GO WITH CONDITIONS`);
    }
    const blockers = [];
    if (builtOnce === "no") blockers.push("BUILT_ONCE is no");
    if (promoted === "no") blockers.push("PROMOTED_SAME_ARTIFACT is no");
    if (protection === "advisory") blockers.push("BRANCH_PROTECTION is advisory");
    if (withinPolicy === "no") blockers.push("WITHIN_POLICY is no");
    if (reproducible === "manual-steps") blockers.push("REPRODUCIBLE is manual-steps");
    if (!rollbackArtefactExists) blockers.push("ROLLBACK_ARTEFACT does not resolve on disk");
    if (!rehearsalPass) blockers.push("ROLLBACK_REHEARSAL did not pass");
    if (!healthOk) blockers.push("HEALTH_CHECKS is not a real gate");
    if (!flagsOff) blockers.push("FLAGS are not all off");
    if (hasMigrations && !drillHashMatch) blockers.push("RESTORE_DRILL hash did not match");
    if (!secretsOk) blockers.push("SECRETS_PRESENT_IN_TARGET is not satisfied");
    if (!signatureVerified) blockers.push("SIGNATURE_VERIFY is none");
    if (hotChanged && !perfOk) blockers.push("hot path changed with no performance evidence");
    if (!windowOk) blockers.push("DEPLOY_WINDOW is invalid");
    if (categoriesOk === false) blockers.push("TEST_CATEGORIES is insufficient");
    assertions += 1;
    if (blockers.length) {
      fail("X15", "## Decision", `DECISION is GO but the record does not support it: ${blockers.join("; ")}`);
    }
  }

  if (decision === "NO-GO" && failingItems.length === 0 && waivedItems.length === 0) {
    fail("X14", "## Decision", "DECISION is NO-GO but no gate item is FAIL or WAIVED; the record does not explain the refusal");
  }

  if (state === "closed") {
    assertions += 1;
    const bad = [
      ["SMOKE_RESULT", smoke],
      ["HEALTH_ENDPOINT_RESULT", healthResult],
      ["BUSINESS_TXN_RESULT", txn],
    ].filter(([, v]) => v !== "pass").map(([k]) => k);
    if (bad.length) {
      fail("X18", "## Close", `RECORD_STATE is closed but ${bad.join(", ")} is not pass`);
    }
    assertions += 1;
    if (!closedAt) {
      fail("X18", "## Close", "RECORD_STATE is closed but WINDOW_CLOSED_AT is not a timestamp");
    }
    assertions += 1;
    if (!["GO", "GO WITH CONDITIONS"].includes(decision)) {
      fail("X18", "## Close", `RECORD_STATE is closed but DECISION is "${decision}"`);
    }
  }

  if (state === "pre-deploy") {
    assertions += 1;
    if (["pass", "fail"].includes(smoke) || ["pass", "fail"].includes(healthResult) || ["pass", "fail"].includes(txn)) {
      fail("X18", "## Close", "RECORD_STATE is pre-deploy but close results are already recorded; set RECORD_STATE: closed");
    }
  }

  return { state, decision, failingItems, waivedItems };
}

// ---------------------------------------------------------------------------
// main

function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (opts.help) {
    process.stdout.write(
      [
        "check-release-record.mjs - validate a senior-release-gate release record",
        "",
        "  node check-release-record.mjs --root <repo-root> [--stage pre-deploy|closed] <record.md>",
        "",
        "  --root    required; every path claim in the record is resolved against it and must exist",
        "  --stage   optional; asserts RECORD_STATE matches",
        "",
        "  exit 0 valid · exit 1 invalid · exit 2 usage",
        "",
      ].join("\n"),
    );
    process.exitCode = EXIT_PASS;
    return;
  }

  if (opts.error) {
    process.stderr.write(`check-release-record: ${opts.error}\n`);
    process.stdout.write(`RESULT: USAGE ERROR\n`);
    process.exitCode = EXIT_USAGE;
    return;
  }

  const recordPath = resolve(opts.record);
  if (!existsSync(recordPath) || !statSync(recordPath).isFile()) {
    process.stderr.write(`check-release-record: record not found: ${recordPath}\n`);
    process.stdout.write("RESULT: USAGE ERROR\n");
    process.exitCode = EXIT_USAGE;
    return;
  }

  rootDir = resolve(opts.root);
  if (!existsSync(rootDir) || !statSync(rootDir).isDirectory()) {
    process.stderr.write(`check-release-record: --root is not a directory: ${rootDir}\n`);
    process.stdout.write("RESULT: USAGE ERROR\n");
    process.exitCode = EXIT_USAGE;
    return;
  }

  let text;
  try {
    text = readFileSync(recordPath, "utf8");
  } catch (error) {
    process.stderr.write(`check-release-record: cannot read ${recordPath}: ${error.message}\n`);
    process.stdout.write("RESULT: USAGE ERROR\n");
    process.exitCode = EXIT_USAGE;
    return;
  }

  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const record = parseRecord(text);
  const context = validate(record, opts);

  const unique = [];
  const seen = new Set();
  for (const finding of findings) {
    const signature = `${finding.code}|${finding.where}|${finding.message}`;
    if (seen.has(signature)) continue;
    seen.add(signature);
    unique.push(finding);
  }

  for (const finding of unique) {
    process.stdout.write(`FAIL ${finding.code} ${finding.where}: ${finding.message}\n`);
  }

  process.stdout.write(
    `RECORD ${opts.record} state=${context.state ?? "unknown"} decision=${context.decision ?? "unknown"} ` +
      `gateFail=${context.failingItems.length} gateWaived=${context.waivedItems.length}\n`,
  );
  process.stdout.write(`ASSERTIONS ${assertions} | FINDINGS ${unique.length}\n`);

  if (unique.length === 0) {
    process.stdout.write("RESULT: PASS\n");
    process.exitCode = EXIT_PASS;
  } else {
    process.stdout.write("RESULT: FAIL\n");
    process.exitCode = EXIT_FAIL;
  }
}

main();
