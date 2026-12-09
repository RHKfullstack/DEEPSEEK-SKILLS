#!/usr/bin/env node
// review-gate.mjs - the mechanical layer of the senior-code-review skill.
//
// Two jobs, both narrow and both stated as narrow:
//   1. RECORD  - the review record is structured data: closed vocabularies, a locator
//                that resolves, and one invariant that matters more than the rest
//                (a blocking finding forces `request-changes`).
//   2. RESIDUE - a unified diff is text-mechanical for eight named patterns.
//
// This script does NOT decide whether code is correct. A clean run means "nothing in
// the checked residue", never "this change is safe". Every run prints SCOPE and
// NOT-CHECKED so the reader cannot mistake one for the other.
//
// Exit codes: 0 = pass, 1 = at least one FAIL, 2 = usage or I/O error.

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";

const SEVERITY = ["must fix", "should fix", "consider", "nit", "question"];
const CATEGORY = [
  "correctness",
  "failure",
  "concurrency",
  "security",
  "data",
  "tests",
  "compatibility",
  "design",
  "performance",
  "docs",
];
const RISK = ["feature", "bugfix", "refactor", "dependency", "schema", "config", "performance", "docs"];
const VERDICT = ["approve", "approve-with-nits", "request-changes"];
const PLACEHOLDER = /\b(todo|tbd|fixme|xxx|n\/a)\b|<[a-z][a-z _-]{1,30}>/i;

const MAX_FILES = 40;
const MAX_ADDED = 1500;

const results = []; // { id, level: PASS|FAIL|WARN|SKIP, title, detail }

function record(id, level, title, detail = "") {
  results.push({ id, level, title, detail });
}
function pass(id, title, detail) { record(id, "PASS", title, detail); }
function fail(id, title, detail) { record(id, "FAIL", title, detail); }
function warn(id, title, detail) { record(id, "WARN", title, detail); }
function skip(id, title, detail) { record(id, "SKIP", title, detail); }

function die(message) {
  process.stderr.write(`review-gate: ${message}\n`);
  process.exit(2);
}

// A dismissal is the only way a residue check may pass while its pattern matched,
// so its form is parsed once, in main(), before any check runs. A malformed value
// must never reach a check: an empty id list once made R15 report PASS while
// verifying nothing, which is the defect class this script exists to remove.
const DISMISSABLE = new Set(["D1", "D2", "D3", "D4", "D5", "D6", "D7", "D8"]);
const DISMISS_FORM =
  '--dismiss <checkId>=<reason of 20+ chars>   e.g. --dismiss D3=the route group applies auth:sanctum in bootstrap/app.php';

function parseDismissal(raw) {
  if (typeof raw !== "string" || raw.trim() === "") {
    die(`--dismiss needs a value. Expected ${DISMISS_FORM}`);
  }
  const eq = raw.indexOf("=");
  if (eq === -1) {
    die(`--dismiss needs "<checkId>=<reason>", including the '='. Got "${raw}". Expected ${DISMISS_FORM}`);
  }
  const id = raw.slice(0, eq).trim();
  const reason = raw.slice(eq + 1).trim();
  if (!DISMISSABLE.has(id)) {
    die(`--dismiss "${id}" is not a dismissable check. Dismissable: ${[...DISMISSABLE].join(", ")} (S3 is a stop condition, not a dismissal). Expected ${DISMISS_FORM}`);
  }
  if (reason.length < 20) {
    die(`--dismiss ${id} needs a reason of 20+ characters, got ${reason.length}. Quote the whole value if it contains spaces. Expected ${DISMISS_FORM}`);
  }
  return { id, reason, raw };
}

function readText(file, what) {
  try {
    if (!existsSync(file)) die(`${what} not found: ${file}`);
    if (!statSync(file).isFile()) die(`${what} is not a file: ${file}`);
    return readFileSync(file, "utf8");
  } catch (err) {
    die(`cannot read ${what} (${file}): ${err.message}`);
  }
}

function lineCount(text) {
  const parts = text.split(/\r?\n/);
  if (parts.length && parts[parts.length - 1] === "") parts.pop();
  return parts.length;
}

const USAGE = [
  "usage:",
  "  review-gate.mjs record  <record.md> [--repo DIR] [--diff FILE] [--dismiss <id>=<reason>]...",
  "  review-gate.mjs residue <diff.patch> [--repo DIR] [--dismiss <id>=<reason>]...",
  "  review-gate.mjs all     <record.md> --diff <diff.patch> [--repo DIR] [--dismiss <id>=<reason>]...",
  `  a dismissal is always "${DISMISS_FORM}"`,
  "  exit 0 = pass, 1 = FAIL, 2 = usage or I/O error",
].join("\n");

function assignValue(args, flag, value) {
  if (typeof value !== "string" || value.trim() === "" || value.startsWith("--")) {
    die(`${flag} needs a value, got ${value === undefined ? "nothing" : `"${value}"`}.\n${USAGE}`);
  }
  if (flag === "--repo") args.repo = value;
  else if (flag === "--diff") args.diff = value;
  else args.dismissals.push(value);
}

function parseArgs(argv) {
  // --help is the first argument and also a mode: without this, `review-gate.mjs --help`
  // is read as an unknown mode and the usage text never prints.
  const mode = argv[0] === "--help" || argv[0] === "-h" ? "help" : argv[0];
  const args = { mode, positional: [], repo: process.cwd(), diff: null, dismissals: [] };
  for (let i = 1; i < argv.length; i += 1) {
    const a = argv[i];
    const flag = a.startsWith("--") ? a.slice(0, a.indexOf("=") === -1 ? a.length : a.indexOf("=")) : "";
    if (a === "--repo" || a === "--diff" || a === "--dismiss") {
      assignValue(args, a, argv[i + 1]);
      i += 1;
    } else if (["--repo", "--diff", "--dismiss"].includes(flag)) {
      assignValue(args, flag, a.slice(a.indexOf("=") + 1));
    } else if (a === "--help" || a === "-h") args.mode = "help";
    else if (a.startsWith("--")) die(`unknown option: ${a}\n${USAGE}`);
    else args.positional.push(a);
  }
  return args;
}

// ---------------------------------------------------------------------------
// Unified diff parsing. Tolerates git diffs, plain `diff -u`, and CRLF.
// ---------------------------------------------------------------------------
function parseDiff(text) {
  const files = [];
  let current = null;
  let newLine = 0;
  const lines = text.split(/\r?\n/);

  for (const line of lines) {
    const git = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (git) {
      current = { path: git[2], oldPath: git[1], status: "modified", added: [], removed: 0, context: [] };
      files.push(current);
      continue;
    }
    const plus = line.match(/^\+\+\+ b\/(.+)$/);
    if (plus) {
      if (!current || current.path !== plus[1]) {
        current = { path: plus[1], oldPath: null, status: "modified", added: [], removed: 0, context: [] };
        files.push(current);
      }
      continue;
    }
    if (/^\+\+\+ \/dev\/null$/.test(line)) {
      if (current) current.status = "deleted";
      continue;
    }
    if (/^--- \/dev\/null$/.test(line)) {
      if (current) current.status = "added";
      continue;
    }
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@(.*)$/);
    if (hunk) {
      newLine = Number(hunk[1]);
      continue;
    }
    if (!current) continue;
    if (line.startsWith("+") && !line.startsWith("+++")) {
      current.added.push({ line: newLine, text: line.slice(1) });
      newLine += 1;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      current.removed += 1;
    } else if (line.startsWith(" ")) {
      current.context.push(line.slice(1));
      newLine += 1;
    }
  }

  // A new file that the diff marks only by hunk content still needs a status.
  const addedTotal = files.reduce((sum, f) => sum + f.added.length, 0);
  return { files, addedTotal };
}

const TEST_PATH = /(^|\/)(tests?|__tests__|spec|specs|e2e)\//i;
const TEST_NAME = /\.(test|spec)\.[cm]?[jt]sx?$|_test\.(py|go)$|Test\.(php|java|kt|cs)$|_spec\.rb$/i;
const SOURCE_EXT = /\.(m?[jt]sx?|cjs|php|py|rb|go|rs|java|kt|cs|vue|svelte|sql|ex|exs)$/i;
const DOC_EXT = /\.(md|txt|rst)$/i;

function isTestFile(p) {
  return TEST_PATH.test(p) || TEST_NAME.test(p);
}
function isSourceFile(p) {
  if (isTestFile(p)) return false;
  if (DOC_EXT.test(p)) return false;
  if (/(^|\/)(migrations?|migrate)\//i.test(p)) return true;
  return SOURCE_EXT.test(p);
}

function fileText(repo, rel) {
  const abs = isAbsolute(rel) ? rel : resolve(repo, rel);
  if (!existsSync(abs)) return null;
  try {
    return readFileSync(abs, "utf8");
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Record validation
// ---------------------------------------------------------------------------
const HEADER_KEYS = ["record", "target", "risk-class", "verdict", "verified", "diff-files"];
const FINDING_KEYS = ["locator", "severity", "category", "claim", "observed", "falsifier", "change"];

function parseRecord(text) {
  const lines = text.split(/\r?\n/);
  const header = new Map();
  const findings = [];
  const coverage = [];
  const dismissals = [];
  const unverified = [];
  let cur = null;
  let openKey = null;

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, "");
    const kv = line.match(/^([a-z][a-z-]*):\s*(.*)$/);
    if (kv) {
      const key = kv[1];
      const value = kv[2];
      openKey = null;
      if (key === "finding") {
        cur = { id: value.trim(), fields: new Map() };
        findings.push(cur);
        continue;
      }
      if (key === "coverage") {
        coverage.push(value.trim());
        continue;
      }
      if (key === "dismissal") {
        dismissals.push(value.trim());
        continue;
      }
      if (key === "unverified") {
        unverified.push(value.trim());
        continue;
      }
      if (FINDING_KEYS.includes(key) || key === "id") {
        if (!cur) continue;
        cur.fields.set(key, value.trim());
        openKey = key;
        continue;
      }
      if (!cur) {
        header.set(key, value.trim());
        openKey = null;
      }
    } else if (/^\s+\S/.test(line) && cur && openKey) {
      // Continuation line for a multi-line field.
      cur.fields.set(openKey, `${cur.fields.get(openKey)} ${line.trim()}`.trim());
    } else if (line.trim() === "") {
      openKey = null;
    }
  }

  return { header, findings, coverage, dismissals, unverified };
}

function checkRecord(recordText, repo, diff, dismissals) {
  const rec = parseRecord(recordText);

  // R1 - header keys
  const missing = HEADER_KEYS.filter((k) => !rec.header.has(k) || rec.header.get(k) === "");
  if (missing.length) fail("R1", "record header keys", `missing: ${missing.join(", ")}`);
  else pass("R1", "record header keys", HEADER_KEYS.length + "/" + HEADER_KEYS.length);
  if (rec.header.has("record") && rec.header.get("record") !== "1") {
    fail("R1", "record format version", `"record: ${rec.header.get("record")}" - expected 1`);
  }

  // R14 - target is a commit-ish, not a moving ref
  const targetRef = (rec.header.get("target") || "").trim();
  const commitish = /\b[0-9a-f]{7,40}\b/i.test(targetRef) || /(pull|pulls|merge_requests)\/\d+/.test(targetRef) || /(^|\s)#\d+\b/.test(targetRef);
  if (!targetRef) skip("R14", "target is a commit-ish", "no target");
  else if (commitish) pass("R14", "target is a commit-ish", targetRef.slice(0, 60));
  else fail("R14", "target is a commit-ish", `"${targetRef}" names no commit id or PR/MR: a moving ref cannot be re-checked after a rebase (S4)`);

  // R2 - risk class
  const risk = (rec.header.get("risk-class") || "").toLowerCase();
  if (RISK.includes(risk)) pass("R2", "risk-class vocabulary", risk);
  else fail("R2", "risk-class vocabulary", `"${risk}" not in ${RISK.join(" | ")}`);

  // R3 - verdict
  const verdict = (rec.header.get("verdict") || "").toLowerCase();
  if (VERDICT.includes(verdict)) pass("R3", "verdict vocabulary", verdict);
  else fail("R3", "verdict vocabulary", `"${verdict}" not in ${VERDICT.join(" | ")}`);

  // R4 - verified triple
  const triple = (rec.header.get("verified") || "").match(/executed=(\d+)\s+read_only=(\d+)\s+unverifiable=(\d+)/);
  if (!triple) {
    fail("R4", "'verified:' triple", 'expected "executed=N read_only=N unverifiable=N"');
  } else {
    const [, ex, ro, un] = triple.map(Number);
    if (ex + ro === 0) fail("R4", "'verified:' triple", "executed=0 and read_only=0: nothing was checked");
    else pass("R4", "'verified:' triple", `executed=${ex} read_only=${ro} unverifiable=${un}`);
    // R13 - unverified count needs an 'unverified:' line
    if (un > 0 && rec.unverified.length === 0) {
      fail("R13", "unverifiable>0 needs an 'unverified:' line", `unverifiable=${un}, unverified lines=0`);
    } else if (un > 0) {
      pass("R13", "unverifiable>0 has 'unverified:' detail", `${un} -> ${rec.unverified.length} line(s)`);
    } else {
      skip("R13", "unverifiable=0", "no unverified detail required");
    }
  }

  // R17 - two risk classes carry a claim that reading cannot settle
  if (["schema", "performance"].includes(risk) && triple) {
    const executed = Number(triple[1]);
    if (executed === 0) {
      fail("R17", "execution required for this risk class", `risk-class "${risk}" with executed=0: "it runs" and "it is faster" are claims about execution, not about reading`);
    } else {
      pass("R17", "execution required for this risk class", `${risk}, executed=${executed}`);
    }
  } else {
    skip("R17", "execution required for this risk class", `"${risk}" does not need one`);
  }

  // R5 - at least one finding, or an explicit 'clean:' statement
  const cleanLine = (recordText.match(/^clean:\s*(\S.*)$/m) || [])[1] || "";
  if (rec.findings.length >= 1) pass("R5", "finding count", String(rec.findings.length));
  else if (cleanLine.trim().length >= 20) pass("R5", "finding count", `0 findings, declared clean: ${cleanLine.slice(0, 60)}`);
  else fail("R5", "finding count", "0 findings and no 'clean:' line: a review that found nothing still says what it checked");

  // R6/R7/R9 - per finding fields, vocabularies, placeholders
  const problems = [];
  const placeholders = [];
  const severities = [];
  for (const f of rec.findings) {
    const get = (k) => (f.fields.get(k) || "").trim();
    for (const key of ["locator", "severity", "category", "claim", "observed", "falsifier"]) {
      if (!get(key)) problems.push(`${f.id}: missing ${key}`);
    }
    const sev = get("severity").toLowerCase();
    severities.push(sev);
    if (sev && !SEVERITY.includes(sev)) problems.push(`${f.id}: severity "${sev}" not in vocabulary`);
    if (sev && ["must fix", "should fix"].includes(sev) && !get("change")) {
      problems.push(`${f.id}: "${sev}" requires a 'change:' (the fix or the counter-example)`);
    }
    const cat = get("category").toLowerCase();
    if (cat && !CATEGORY.includes(cat)) problems.push(`${f.id}: category "${cat}" not in vocabulary`);
    for (const key of ["claim", "observed", "falsifier", "change"]) {
      const v = get(key);
      if (v && PLACEHOLDER.test(v)) placeholders.push(`${f.id}: '${key}' still holds a placeholder (${v.slice(0, 40)})`);
    }
    const fals = get("falsifier");
    if (fals && fals.length < 12) placeholders.push(`${f.id}: falsifier is ${fals.length} chars - name what would change your mind`);
  }
  if (problems.length) fail("R6", "finding fields complete", problems.join(" | "));
  else if (!rec.findings.length) skip("R6", "finding fields complete", "no findings to check");
  else pass("R6", "finding fields complete", `${rec.findings.length} finding(s), all required fields present`);

  if (placeholders.length) fail("R9", "no placeholders in claim/observed/falsifier/change", placeholders.join(" | "));
  else if (!rec.findings.length) skip("R9", "no placeholders in claim/observed/falsifier/change", "no findings to check");
  else pass("R9", "no placeholders in claim/observed/falsifier/change", "0");

  const badSev = severities.filter((s) => s && !SEVERITY.includes(s));
  if (badSev.length) fail("R7", "severity vocabulary", badSev.join(", "));
  else if (!rec.findings.length) skip("R7", "severity vocabulary", "no findings to check");
  else pass("R7", "severity vocabulary", [...new Set(severities)].join(", "));

  // R8 - locator resolves
  const badLoc = [];
  for (const f of rec.findings) {
    const loc = (f.fields.get("locator") || "").trim();
    const m = loc.match(/^(.+):(\d+)(?:-(\d+))?(?:\s+\(removed\))?$/);
    if (!m) {
      badLoc.push(`${f.id}: "${loc}" is not path:line`);
      continue;
    }
    const rel = m[1].replace(/\\/g, "/");
    const start = Number(m[2]);
    const end = m[3] ? Number(m[3]) : start;
    if (start < 1) badLoc.push(`${f.id}: line ${m[2]} - lines start at 1`);
    else if (end < start) badLoc.push(`${f.id}: range ${m[2]}-${m[3]} is inverted`);
    if (/\(removed\)$/.test(loc)) continue;
    const abs = isAbsolute(rel) ? rel : resolve(repo, rel);
    if (!existsSync(abs)) {
      badLoc.push(`${f.id}: ${rel} does not exist under ${repo}`);
      continue;
    }
    const n = lineCount(readFileSync(abs, "utf8"));
    if (end > n) badLoc.push(`${f.id}: ${rel}:${end} but the file has ${n} lines`);
  }
  if (badLoc.length) fail("R8", "locators resolve", badLoc.join(" | "));
  else if (!rec.findings.length) skip("R8", "locators resolve", "no findings to check");
  else pass("R8", "locators resolve", `${rec.findings.length} locator(s)`);

  // R12 - unique finding ids
  const ids = rec.findings.map((f) => f.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) fail("R12", "finding ids unique", `duplicated: ${[...new Set(dupes)].join(", ")}`);
  else if (!ids.length) skip("R12", "finding ids unique", "no findings to check");
  else pass("R12", "finding ids unique", `${ids.length}`);

  // R10 - verdict/severity coupling (both directions)
  const mustFix = severities.filter((s) => s === "must fix").length;
  if (mustFix > 0 && verdict !== "request-changes") {
    fail("R10", "blocking findings force request-changes", `${mustFix} 'must fix' with verdict "${verdict}"`);
  } else if (verdict === "request-changes" && mustFix === 0) {
    fail("R10", "request-changes needs a blocking finding", "no 'must fix' finding to justify the verdict");
  } else if (!rec.findings.length) {
    skip("R10", "verdict matches blocking findings", "no findings to check");
  } else {
    pass("R10", "verdict matches blocking findings", `must_fix=${mustFix} verdict=${verdict}`);
  }

  // R15 - a dismissed residue check must be written into the record
  if (!dismissals.length) {
    skip("R15", "dismissals recorded", `no --dismiss supplied; a dismissal is ${DISMISS_FORM}`);
  } else {
    const ids = dismissals.map((d) => d.id);
    // Defence in depth: every dismissal is parsed in main(), so an empty id list here
    // would mean a malformed value slipped past the usage check. Never report PASS.
    if (ids.length === 0) {
      fail("R15", "dismissals recorded", `no dismissal id could be read from ${dismissals.length} value(s). Expected ${DISMISS_FORM}`);
    } else {
      const missingDismissal = ids.filter(
        (id) => !rec.dismissals.some((line) => new RegExp(`^${id}\\b`).test(line.trim())),
      );
      if (missingDismissal.length) {
        fail("R15", "dismissals recorded", `dismissed but not in the record: ${missingDismissal.join(", ")} (add a 'dismissal: <id> - <reason>' line)`);
      } else {
        pass("R15", "dismissals recorded", `${ids.join(", ")} present in the record`);
      }
    }
  }

  // R11 / R16 - diff-dependent checks
  if (!diff) {
    skip("R11", "diff coverage", "no --diff supplied: coverage of the changed files was NOT checked");
    skip("R16", "test movement", "no --diff supplied: the no-test rule was NOT checked");
    return rec;
  }

  const declared = Number(rec.header.get("diff-files"));
  if (!Number.isFinite(declared)) {
    fail("R11", "diff-files count", `"${rec.header.get("diff-files")}" is not a number`);
  } else if (declared !== diff.files.length) {
    fail("R11", "diff-files count", `record says ${declared}, diff has ${diff.files.length}`);
  } else {
    const covered = new Set(rec.coverage.map((c) => c.split(/\s+/)[0].replace(/\\/g, "/")));
    const uncovered = diff.files.map((f) => f.path).filter((p) => !covered.has(p));
    if (uncovered.length) {
      fail("R11", "every changed file is declared in coverage", `not declared: ${uncovered.join(", ")}`);
    } else {
      pass("R11", "every changed file is declared in coverage", `${covered.size} declared / ${diff.files.length} changed`);
    }
  }

  const sources = diff.files.filter((f) => isSourceFile(f.path));
  const tests = diff.files.filter((f) => isTestFile(f.path));
  const testFinding = rec.findings.some((f) => (f.fields.get("category") || "").toLowerCase() === "tests");
  const rationaleLine = /^no-test-rationale:/m.test(recordText);

  // R18 - a risk class that dodges the obligations of the diff it describes
  if (risk === "docs" && sources.length > 0) {
    fail("R18", "risk-class matches the diff", `risk-class "docs" with ${sources.length} source file(s) changed: name the real class (${sources.slice(0, 5).map((f) => f.path).join(", ")})`);
  } else {
    pass("R18", "risk-class matches the diff", `risk=${risk} sources=${sources.length}`);
  }
  if (["feature", "bugfix"].includes(risk) && sources.length > 0 && tests.length === 0) {
    if (testFinding || rationaleLine) {
      pass("R16", "no-test rule", "source changed without a test, and the record says why");
    } else {
      fail(
        "R16",
        "no-test rule",
        `risk-class "${risk}" changed ${sources.length} source file(s) and no test. Add a 'tests' finding or a 'no-test-rationale:' line`,
      );
    }
  } else {
    pass("R16", "no-test rule", `risk=${risk} sources=${sources.length} tests=${tests.length}`);
  }

  return rec;
}

// ---------------------------------------------------------------------------
// Residue checks. Each one names what it cannot know.
// ---------------------------------------------------------------------------
function egressLine(text) {
  return /\bfetch\s*\(|\baxios\.(get|post|put|patch|delete)\s*\(|\brequests\.(get|post|put|patch|delete)\s*\(|\bHttp::(get|post|put|patch|delete)\s*\(|\bgot\.(Get|Post)\s*\(|\bhttp\.(Get|Post|NewRequest)\s*\(|\bcurl_exec\s*\(|\bRestTemplate\b|\bWebClient\b|\burllib\.request|\bsocket\.connect\s*\(/.test(text);
}
function authRef(text) {
  return /\bauthoriz|\bauthoris|\bauthenticat|\bisAuthenticated|\bpermission|\bRequireRole|\brequireRole|\bisAdmin|\b->can\s*\(|\bpolicy\b|\bability\b|\bmiddleware\s*\(|\bguard\b|\b@PreAuthorize|\b@Secured|\blogin_required|\bpermission_required|\bget_current_user|\bcurrentUser\b|\baccess_token\b|\bjwt\b/i.test(text);
}
function routeLine(text) {
  return /Route::(get|post|put|patch|delete|apiResource|resource)\s*\(|\.(get|post|put|patch|delete)\s*\(\s*['"`]\/|@(Get|Post|Put|Patch|Delete|Request)Mapping\b|\[Http(Get|Post|Put|Patch|Delete)\]|@app\.(get|post|put|patch|delete)\s*\(|router\.(get|post|put|patch|delete)\s*\(/.test(text);
}

function checkResidue(diffText, repo, dismissals) {
  const diff = parseDiff(diffText);

  if (diff.files.length > MAX_FILES || diff.addedTotal > MAX_ADDED) {
    fail(
      "S3",
      "review budget",
      `${diff.files.length} files / ${diff.addedTotal} added lines exceeds ${MAX_FILES}/${MAX_ADDED}: split the change or review a bounded slice (S3)`,
    );
  } else {
    pass("S3", "review budget", `${diff.files.length} files / ${diff.addedTotal} added lines`);
  }

  const hits = { D1: [], D2: [], D3: [], D4: [], D5: [], D6: [], D7: [], D8: [] };
  const warnsByCheck = { D5: [], D8: [] };

  for (const f of diff.files) {
    const text = fileText(repo, f.path);
    const fileLines = text ? text.split(/\r?\n/) : [];
    const addedText = f.added.map((a) => a.text).join("\n");
    const scanText = `${addedText}\n${f.context.join("\n")}`;

    // D1 - secret literal
    for (const a of f.added) {
      const t = a.text;
      const secret =
        /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/.test(t) ||
        /\bAKIA[0-9A-Z]{16}\b/.test(t) ||
        /\bsk-[A-Za-z0-9]{20,}\b/.test(t) ||
        /\bghp_[A-Za-z0-9]{36}\b/.test(t) ||
        /\bgithub_pat_[A-Za-z0-9_]{22,}\b/.test(t) ||
        /\bxox[baprs]-[A-Za-z0-9-]{10,}/.test(t) ||
        /\bAIza[0-9A-Za-z_-]{35}\b/.test(t);
      if (secret && !/REDACTED|EXAMPLE|placeholder|xxxx|XXXX|<[A-Z_]+>|your[-_]?key/i.test(t)) {
        hits.D1.push(`${f.path}:${a.line}`);
      }
    }

    // D2 - migration without a rollback
    if (/(^|\/)(migrations?|migrate|database\/migrations)\//i.test(f.path) || /(^|\/)\d{4}_\d{2}_\d{2}_\d{6}_/.test(f.path) || /(^|\/)V\d+__/.test(f.path)) {
      const body = text || addedText;
      const reverse = /\bfunction\s+down\s*\(|\bdef\s+down\b|\bdef\s+change\b|\bexports\.down\b|\bdown:\s*(async\s*)?\(|\bdown\s*\(knex/.test(body);
      const destructive = /\bdropColumn\b|\bdropTable\b|\bDROP\s+(TABLE|COLUMN)\b|\brenameColumn\b|\bremove_column\b|\bdrop_column\b|\bdelete\s*\(\s*\)/i.test(body);
      const forward = /\bfunction\s+up\s*\(|\bdef\s+up\b|\bexports\.up\b|\bup:\s*(async\s*)?\(|\boperations\s*=/.test(body);
      const runPythonNoReverse = /\bRunPython\s*\(/.test(body) && !/reverse_code\s*=/.test(body);
      if (forward && !reverse) hits.D2.push(`${f.path} (forward step, no down/rollback)`);
      else if (destructive && !reverse) hits.D2.push(`${f.path} (destructive op, no down/rollback)`);
      else if (runPythonNoReverse) hits.D2.push(`${f.path} (RunPython without reverse_code)`);
      else if (!forward && !destructive && !runPythonNoReverse) {
        skipNote(`D2 ${f.path}`, "migration style not recognised - rollback was NOT checked");
      }
    }

    // D3 - new endpoint with no authorization reference
    for (const a of f.added) {
      if (!routeLine(a.text)) continue;
      const scope = `${scanText}\n${text || ""}`;
      if (!authRef(scope)) hits.D3.push(`${f.path}:${a.line}`);
    }

    // D4 - swallowed error
    for (let i = 0; i < f.added.length; i += 1) {
      const t = f.added[i].text;
      const oneLine =
        /catch\s*(\([^)]*\))?\s*\{\s*\}\s*;?\s*$/.test(t) ||
        /except[^:]*:\s*(pass|\.\.\.)\s*$/.test(t) ||
        /_\s*=\s*err\b/.test(t) ||
        /if\s+err\s*!=\s*nil\s*\{\s*\}/.test(t) ||
        /\.catch\s*\(\s*(\(\s*\))?\s*=>\s*\{\s*\}\s*\)/.test(t) ||
        /catch\s*\{\s*\/\/\s*(ignore|swallow|nothing)/i.test(t);
      const multi = /catch\s*(\([^)]*\))?\s*\{\s*$/.test(t) && /^\s*\}\s*;?\s*$/.test(f.added[i + 1] ? f.added[i + 1].text : "");
      if (oneLine || multi) hits.D4.push(`${f.path}:${f.added[i].line}`);
    }

    // D5 - egress with no timeout anywhere in the file
    for (const a of f.added) {
      if (!egressLine(a.text)) continue;
      if (/\btimeout\b|\bTimeout\b|AbortController|abortSignal|WithTimeout|connect_timeout|read_timeout|\bdeadline\b/i.test(a.text)) continue;
      const whole = text || scanText;
      if (!/\btimeout\b|\bTimeout\b|AbortController|abortSignal|WithTimeout|connect_timeout|read_timeout|\bdeadline\b/i.test(whole)) {
        hits.D5.push(`${f.path}:${a.line}`);
      } else {
        warnsByCheck.D5.push(`${f.path}:${a.line} timeout exists elsewhere in the file - confirm this call uses it`);
      }
    }

    // D6 - unbounded loop or retry
    for (const a of f.added) {
      if (/while\s*\(\s*(true|1)\s*\)/.test(a.text) && !/\bbreak\b/.test(addedText)) {
        hits.D6.push(`${f.path}:${a.line} while(true) with no break in the added lines`);
      }
      if (/\bretry\b/i.test(a.text) && !/\b(max|attempt|limit|retries|backoff)\b/i.test(text || scanText)) {
        hits.D6.push(`${f.path}:${a.line} retry with no bound in the file`);
      }
    }

    // D8 - SQL built from concatenation / interpolation
    for (const a of f.added) {
      const t = a.text;
      const sql = /\b(SELECT|INSERT\s+INTO|UPDATE|DELETE\s+FROM)\b/i.test(t);
      const dynamic = /(\+\s*[A-Za-z_$][\w.$]*)|(\$\{)|(%s["'`]\s*%)|(\bf["'`])|(\.format\s*\()/.test(t);
      if (sql && dynamic) hits.D8.push(`${f.path}:${a.line}`);
      if (/\beval\s*\(/.test(t) && isSourceFile(f.path)) warnsByCheck.D8.push(`eval in ${f.path}:${a.line}`);
      if (/\.innerHTML\s*=/.test(t)) warnsByCheck.D8.push(`innerHTML in ${f.path}:${a.line} - DOM XSS ground belongs to senior-app-security`);
    }
  }

  // D7 - source changed, no test touched
  const sources = diff.files.filter((f) => isSourceFile(f.path)).map((f) => f.path);
  const tests = diff.files.filter((f) => isTestFile(f.path)).map((f) => f.path);
  if (sources.length > 0 && tests.length === 0) {
    hits.D7.push(`${sources.length} source file(s) changed, 0 test file(s): ${sources.slice(0, 8).join(", ")}${sources.length > 8 ? ", ..." : ""}`);
  }

  // Dismissals arrive parsed and validated from main(); this only indexes them.
  const dismissed = new Map(dismissals.map((d) => [d.id, d]));

  const emit = (id, title, items) => {
    if (items.length) {
      if (dismissed.has(id)) {
        const { raw } = dismissed.get(id);
        return record(id, "WARN", `${title} - DISMISSED`, `${items.join(", ")} :: ${raw}`);
      }
      return fail(id, title, `${items.length} hit(s): ${items.join(", ")}`);
    }
    if (warnsByCheck[id] && warnsByCheck[id].length) {
      return warn(id, title, `not a failure here: ${warnsByCheck[id].join(", ")}`);
    }
    return pass(id, title, "0");
  };

  emit("D1", "secret literal in added lines", hits.D1);
  emit("D2", "migration without a rollback", hits.D2);
  emit("D3", "new route with no authorization reference in its file", hits.D3);
  emit("D4", "swallowed error", hits.D4);
  emit("D5", "egress with no timeout in the file", hits.D5);
  if (hits.D6.length) warn("D6", "unbounded loop or retry", `${hits.D6.length} hit(s): ${hits.D6.join(", ")}`);
  else pass("D6", "unbounded loop or retry", "0");
  if (hits.D7.length) warn("D7", "test not touched", hits.D7[0]);
  else pass("D7", "test not touched", `sources=${sources.length} tests=${tests.length}`);
  emit("D8", "SQL/HTML built from a dynamic string", hits.D8);

  return diff;
}

const notes = [];
function skipNote(what, why) {
  notes.push(`${what}: ${why}`);
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------
function report(scope) {
  const width = Math.max(...results.map((r) => r.id.length), 2);
  for (const r of results) {
    const head = `${r.level.padEnd(5)} ${r.id.padEnd(width)}  ${r.title}`;
    process.stdout.write(`${head}${r.detail ? `  -- ${r.detail}` : ""}\n`);
  }
  const fails = results.filter((r) => r.level === "FAIL").length;
  const warns = results.filter((r) => r.level === "WARN").length;
  const passes = results.filter((r) => r.level === "PASS").length;
  const skips = results.filter((r) => r.level === "SKIP").length;
  process.stdout.write(`\nRESULT: ${fails ? "FAIL" : "PASS"} (${passes} pass, ${fails} fail, ${warns} warn, ${skips} not checked)\n`);
  process.stdout.write(`SCOPE: ${scope}\n`);
  process.stdout.write(
    "NOT-CHECKED: whether the code is correct; whether the tests prove the behaviour (senior-test-adequacy); " +
      "whether the repository is sound (senior-work-audit); anything the diff does not show.\n",
  );
  for (const n of notes) process.stdout.write(`NOT-CHECKED: ${n}\n`);
  process.exit(fails ? 1 : 0);
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === "help" || !args.mode) {
    process.stdout.write(
      [
        "review-gate.mjs - mechanical layer of senior-code-review",
        "",
        "  node scripts/review-gate.mjs record  <record.md> [--repo DIR] [--diff FILE] [--dismiss <id>=<reason>]...",
        "  node scripts/review-gate.mjs residue <diff.patch> [--repo DIR] [--dismiss <id>=<reason>]...",
        "  node scripts/review-gate.mjs all     <record.md> --diff <diff.patch> [--repo DIR] [--dismiss <id>=<reason>]...",
        "",
        `dismissal form: ${DISMISS_FORM}`,
        `dismissable ids: ${[...DISMISSABLE].join(", ")} (S3 is a stop condition, not a dismissal)`,
        "",
        "exit 0 = pass, 1 = FAIL, 2 = usage or I/O error",
        "A dismissal must also be written into the record as a 'dismissal: <id> - <reason>' line.",
      ].join("\n") + "\n",
    );
    process.exit(0);
  }

  if (!["record", "residue", "all"].includes(args.mode)) die(`unknown mode: ${args.mode} (record | residue | all)`);
  if (!args.positional.length) die(`${args.mode} needs a file argument\n${USAGE}`);
  if (args.mode === "all" && !args.diff) die(`all needs --diff <diff.patch>\n${USAGE}`);
  if (!existsSync(args.repo)) die(`--repo does not exist: ${args.repo}`);

  // Parse and validate every dismissal before any check runs. A malformed value is a
  // usage error (exit 2), never a silent empty id list that lets R15 report PASS.
  const dismissals = args.dismissals.map(parseDismissal);

  const target = args.positional[0];
  const recordText = args.mode === "residue" ? null : readText(target, "record");
  const diffText = args.diff ? readText(args.diff, "diff") : null;

  let scope = "";
  if (recordText) {
    checkRecord(recordText, args.repo, diffText ? parseDiff(diffText) : null, dismissals);
    scope = `record schema + locator resolution + verdict coupling in ${target}${diffText ? ` against ${args.diff}` : ""}`;
  }
  if (args.mode !== "record") {
    const source = diffText || readText(target, "diff");
    checkResidue(source, args.repo, dismissals);
    scope = `${args.mode === "all" ? scope + "; " : ""}8 residue patterns over ${args.diff || target}`;
  }
  if (args.mode === "residue" && dismissals.length) {
    process.stdout.write(`DISMISSALS: ${dismissals.map((d) => d.raw).join(" | ")} (each one must appear as a 'dismissal:' line in the record)\n`);
  }

  report(scope);
}

main();
