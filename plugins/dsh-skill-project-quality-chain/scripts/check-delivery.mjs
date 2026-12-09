#!/usr/bin/env node
/**
 * check-delivery.mjs — the completion gate owned by the `project-quality-chain` skill.
 *
 * It reads a delivery check artifact (the evidence block, as a file or on stdin) and decides whether
 * it is a completion claim the pack will accept. It does not know how to run anything: it checks the
 * account, not the work. That is the split — the skill runs the commands, this gate refuses a claim
 * that is missing them.
 *
 *   node check-delivery.mjs <artifact.md|-> [--json] [--help]
 *
 * Exit 0  the artifact is a valid completion claim
 * Exit 1  refused, one stable code per rule, every finding printed
 * Exit 2  the checker could not evaluate (unreadable file, bad flag)
 *
 * What it refuses, by code group:
 *   E_HEADER_*        no `## Delivery check` block
 *   E_FIELD_*         a required metadata line missing, duplicated, or malformed
 *   E_CLAIM_*         the claim is generic, or has no substance
 *   E_CHANGED_*       the changed-paths line is neither paths nor `none - <reason>`
 *   E_PLACEHOLDER_*   TODO / TBD / <...> / ellipsis in a field that must be real
 *   E_TABLE_*         the five-column evidence table is missing or has the wrong shape
 *   E_STEP_*          a required step is missing, duplicated, or unknown
 *   E_STATUS_*        status not PASS / N/A / UNAVAILABLE, or N/A on a step that always applies
 *   E_CMD_*           no command, a prose command, or a placeholder command
 *   E_OBS_*           no observation, a prose observation, or a row that does not carry its step's proof
 *   E_EXIT_*          exit code missing, non-integer, or contradicting the status
 *   E_AUDIT_*         the audit row has no verdict, no independence marker, no `checked:` list
 *   E_VERDICT_*       the verdict contradicts the rows
 *   E_NOT_A_COMPLETION a NOT DONE artifact is not a completion claim
 *
 * Deliberate limits, stated so nobody over-trusts it:
 *   - it cannot know whether a command was really run; it refuses the artifact that makes a run
 *     indistinguishable from an invention (no command, no observation, no exit code);
 *   - it does not check that `Changed` paths exist: deleted files and monorepo-relative paths are legal,
 *     and the working directory belongs to the caller;
 *   - the preview row is checked for shape (a command, exit 0, an ISO approval timestamp). The content
 *     of that approval is owned and validated by `live-preview-gate --stage ship`.
 */

import { readFileSync } from "node:fs";

const EXIT_OK = 0;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;

const REQUIRED_STEPS = ["preview", "convention", "defaults-grep", "gate", "audit", "release"];
const REQUIRED_FIELDS = ["claim", "changed", "scale", "author", "not verified", "verdict"];
const SCALES = new Set(["SMALL", "LARGE", "HEAVY"]);
const VERDICTS = new Set(["DONE", "DONE WITH CAVEATS", "NOT DONE"]);
const STATUSES = new Set(["PASS", "N/A", "UNAVAILABLE"]);
const NO_EXIT_CODE_STEPS = new Set(["audit", "release"]);

/**
 * Values that are a feeling, not evidence. Matched against the WHOLE normalized field, never a
 * substring: "12 passed, 0 failed" contains "passed" and is a fine observation.
 */
const PROSE_ONLY = new Set([
  "pass", "passes", "passed", "ok", "okay", "good", "fine", "green", "works", "worked", "working",
  "success", "successful", "done", "complete", "completed", "all good", "no errors", "no error",
  "looks good", "tests pass", "all pass", "all tests pass", "clean", "clear", "verified", "yes",
  "none", "n/a", "na", "-", "--", "?", "??", "unknown",
]);

/** A placeholder is an instruction to invent a value. It is refused wherever it appears. */
const PLACEHOLDER = /\b(TODO|TBD|FIXME|XXX)\b|<[A-Za-z][^<>\n]{0,60}>|\u2026/;
/**
 * A command legitimately greps for TODO, so the word ban does not apply inside backticks; an
 * angle-bracket placeholder or an ellipsis still does.
 */
const PLACEHOLDER_COMMAND = /<[A-Za-z][^<>\n]{0,60}>|\u2026/;

const EXIT_CODE = /^\d{1,3}$/;
const ISO_DATETIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const FILE_TOKEN = /[A-Za-z0-9_.@-]+\.[A-Za-z0-9]{1,8}\b|[A-Za-z0-9_.@-]+[\\/][A-Za-z0-9_.@+-]+/;
const STEP_NAME = /^[a-z0-9][a-z0-9-]{1,30}$/;
const CLAIM_GENERIC = new Set([
  "done", "finished", "complete", "completed", "ready", "ok", "okay", "human na", "all done",
  "it works", "works", "fixed", "changes made", "task done", "shipped",
]);

const findings = [];
const context = { line: 0 };

function refuse(code, message, line = context.line) {
  findings.push({ code, line, message });
}

/** Exit before the table exists: only the findings are printable, the parser state is not. */
function finishEarly() {
  const ordered = [...findings].sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));
  if (flags.has("--json")) {
    console.log(JSON.stringify({ ok: false, code: "REFUSED", findings: ordered, summary: null }, null, 2));
  } else {
    console.error(`REFUSED  ${ordered.length} finding(s)`);
    for (const finding of ordered) {
      console.error(`  ${finding.code.padEnd(24)} line ${String(finding.line).padStart(3)}  ${finding.message}`);
    }
  }
  process.exit(EXIT_REFUSED);
}

function normalize(value) {
  return value
    .replace(/`/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function withoutPunctuation(value) {
  return normalize(value).toLowerCase().replace(/[.!;,]+$/g, "").trim();
}

function stripTicks(value) {
  const trimmed = value.trim();
  const match = trimmed.match(/^`([\s\S]*)`$/);
  return match ? match[1].trim() : null;
}

function splitRow(line) {
  const cells = [];
  let current = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\\" && line[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);
  if (cells.length && cells[0].trim() === "") cells.shift();
  if (cells.length && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.map((cell) => cell.trim());
}

// ---------------------------------------------------------------------------------------------
// Read input
// ---------------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const flags = new Set(argv.filter((arg) => arg.startsWith("--")));
const positional = argv.filter((arg) => !arg.startsWith("--"));

if (flags.has("--help") || flags.has("-h")) {
  console.log("usage: node check-delivery.mjs <artifact.md|-> [--json]");
  process.exit(EXIT_OK);
}
const unknownFlags = [...flags].filter((flag) => !["--json", "--help", "-h"].includes(flag));
if (unknownFlags.length > 0 || positional.length !== 1) {
  console.error(`usage: node check-delivery.mjs <artifact.md|-> [--json]  (unknown: ${unknownFlags.join(", ") || "no input file"})`);
  process.exit(EXIT_USAGE);
}

let source;
try {
  source = positional[0] === "-" ? readFileSync(0, "utf8") : readFileSync(positional[0], "utf8");
} catch (error) {
  console.error(`cannot read artifact: ${error.message}`);
  process.exit(EXIT_USAGE);
}
const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);

// ---------------------------------------------------------------------------------------------
// Locate the block
// ---------------------------------------------------------------------------------------------

const headerIndex = lines.findIndex((line) => /^#{2,3}\s+delivery check\s*$/i.test(line.trim()));
if (headerIndex === -1) {
  refuse("E_HEADER_MISSING", "no `## Delivery check` heading; the artifact is the block, not a summary of it", 0);
  finishEarly();
}

const tableStart = lines.findIndex((line, index) => index > headerIndex && line.trim().startsWith("|"));
if (tableStart === -1) {
  refuse("E_TABLE_MISSING", "the five-column evidence table is missing", headerIndex + 1);
  finishEarly();
}

// A table row ends the metadata region; a non-pipe line ends the table.
let tableEnd = tableStart;
while (tableEnd < lines.length && lines[tableEnd].trim().startsWith("|")) tableEnd += 1;

// ---------------------------------------------------------------------------------------------
// Metadata fields
// ---------------------------------------------------------------------------------------------

const fields = new Map();
for (let index = headerIndex + 1; index < tableStart; index += 1) {
  context.line = index + 1;
  const line = lines[index];
  if (line.trim() === "") continue;
  const match = line.match(/^[-*]\s+([A-Za-z][A-Za-z ]*?)\s*:\s*(.*)$/);
  if (!match) {
    refuse("E_FIELD_SHAPE", `not a \`- Field: value\` line: ${normalize(line).slice(0, 60)}`, index + 1);
    continue;
  }
  const key = match[1].toLowerCase().replace(/\s+/g, " ").trim();
  const value = match[2].trim();
  if (!REQUIRED_FIELDS.includes(key)) {
    refuse("E_FIELD_UNKNOWN", `unknown field "${match[1]}"; allowed: ${REQUIRED_FIELDS.join(", ")}`, index + 1);
    continue;
  }
  if (fields.has(key)) {
    refuse("E_FIELD_DUPLICATE", `field "${match[1]}" appears twice`, index + 1);
    continue;
  }
  fields.set(key, { value, line: index + 1 });
}

for (const name of REQUIRED_FIELDS) {
  if (!fields.has(name)) {
    refuse("E_FIELD_MISSING", `required field "${name}" is missing`, headerIndex + 1);
  }
}

function field(name) {
  return fields.get(name) ?? { value: "", line: headerIndex + 1 };
}

function checkPlaceholder(name, value) {
  if (PLACEHOLDER.test(value)) {
    refuse("E_PLACEHOLDER", `placeholder text in "${name}": ${normalize(value).slice(0, 70)}`, field(name).line);
  }
}

// Claim ---------------------------------------------------------------------------------------

const claim = field("claim");
context.line = claim.line;
if (claim.value !== "") {
  const normalized = normalize(claim.value);
  checkPlaceholder("claim", normalized);
  if (CLAIM_GENERIC.has(withoutPunctuation(normalized))) {
    refuse("E_CLAIM_GENERIC", `claim is a verdict word, not a claim about a change: "${normalized}"`);
  } else if (normalized.length < 15) {
    refuse("E_CLAIM_SUBSTANCE", `claim is ${normalized.length} chars; name the change, not the mood`);
  } else if (!/[A-Za-z]/.test(normalized) || normalized.split(" ").filter(Boolean).length < 3) {
    refuse("E_CLAIM_SUBSTANCE", `claim does not name an object and what happened to it: "${normalized.slice(0, 60)}"`);
  }
}

// Changed -------------------------------------------------------------------------------------

const changed = field("changed");
context.line = changed.line;
let changedPaths = [];
if (changed.value !== "") {
  checkPlaceholder("changed", changed.value);
  const noneMatch = changed.value.match(/^none\s*[-\u2013\u2014]\s*(.+)$/i);
  if (/^none$/i.test(changed.value.trim())) {
    refuse("E_CHANGED_SHAPE", "`none` needs a reason: `none - <why nothing changed>`");
  } else if (noneMatch) {
    const reason = normalize(noneMatch[1]);
    if (reason.length < 10 || PROSE_ONLY.has(withoutPunctuation(reason))) {
      refuse("E_CHANGED_SHAPE", `"none" needs a real reason (>= 10 chars), got: "${reason}"`);
    }
  } else {
    changedPaths = changed.value.split(",").map((item) => normalize(item).replace(/\s*\((new|deleted|renamed|binary)\)$/i, "").trim()).filter(Boolean);
    if (changedPaths.length === 0) {
      refuse("E_CHANGED_SHAPE", "changed-paths line is empty");
    }
    for (const path of changedPaths) {
      if (PLACEHOLDER.test(path)) {
        refuse("E_PLACEHOLDER", `placeholder path in "Changed": ${path}`);
      } else if (!FILE_TOKEN.test(path) && !/^\.[A-Za-z0-9_.-]{2,}/.test(path)) {
        refuse("E_CHANGED_SHAPE", `"${path}" is not a path (expect \`dir/file.ext\` or \`none - <reason>\`)`);
      }
    }
  }
}

// Scale / Author / Verdict ---------------------------------------------------------------------

const scale = field("scale");
context.line = scale.line;
const scaleValue = normalize(scale.value).toUpperCase();
let scaleIsLarge = false;
if (scale.value !== "") {
  if (!SCALES.has(scaleValue)) {
    refuse("E_FIELD_SCALE", `Scale must be SMALL, LARGE or HEAVY, got "${normalize(scale.value)}"`);
  } else {
    scaleIsLarge = scaleValue === "LARGE" || scaleValue === "HEAVY";
  }
}

const author = field("author");
context.line = author.line;
const authorValue = normalize(author.value);
if (author.value !== "") {
  checkPlaceholder("author", authorValue);
  if (authorValue.length < 2) refuse("E_FIELD_AUTHOR", "Author must name the agent that wrote the change");
}

const verdict = field("verdict");
context.line = verdict.line;
const verdictValue = normalize(verdict.value).toUpperCase();
if (verdict.value !== "") {
  checkPlaceholder("verdict", verdictValue);
  if (!VERDICTS.has(verdictValue)) {
    refuse("E_VERDICT_INVALID", `Verdict must be DONE, DONE WITH CAVEATS or NOT DONE, got "${normalize(verdict.value)}"`);
  }
}

// Not verified --------------------------------------------------------------------------------

const notVerified = field("not verified");
context.line = notVerified.line;
const notVerifiedItems = [];
let notVerifiedNone = true;
if (notVerified.value !== "") {
  checkPlaceholder("not verified", notVerified.value);
  const value = notVerified.value.replace(/[\u2013\u2014]/g, "-").trim();
  const noneMatch = value.match(/^none\s*-\s*(.+)$/i);
  if (noneMatch) {
    const reason = normalize(noneMatch[1]);
    if (reason.length < 15) {
      refuse("E_FIELD_NOT_VERIFIED", `"none" needs a substantive reason (>= 15 chars): what makes completeness credible?`);
    } else if (PROSE_ONLY.has(withoutPunctuation(reason))) {
      refuse("E_FIELD_NOT_VERIFIED", `"none - ${reason}" is a claim with no check behind it`);
    }
  } else {
    notVerifiedNone = false;
    const entries = value.split(";").map((entry) => entry.trim()).filter(Boolean);
    if (entries.length === 0) {
      refuse("E_FIELD_NOT_VERIFIED", "the not-verified list is empty; say what was not checked or `none - <reason>`");
    }
    for (const entry of entries) {
      const match = entry.match(/^(.+?)\s*-\s*(.+)$/);
      if (!match) {
        refuse("E_FIELD_NOT_VERIFIED", `"${entry}" needs a reason: \`<what> - <why it was not verified>\``);
        continue;
      }
      const item = normalize(match[1]);
      const why = normalize(match[2]);
      notVerifiedItems.push(item.toLowerCase());
      if (item.length < 2 || why.length < 8 || PROSE_ONLY.has(withoutPunctuation(why))) {
        refuse("E_FIELD_NOT_VERIFIED", `"${entry}" does not name what was not verified and why`);
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// The evidence table
// ---------------------------------------------------------------------------------------------

const EXPECTED_COLUMNS = ["step", "status", "command", "observed", "exit"];
context.line = tableStart + 1;
const headerCells = splitRow(lines[tableStart]);
if (headerCells.length !== EXPECTED_COLUMNS.length) {
  refuse("E_TABLE_SHAPE", `header has ${headerCells.length} columns; expected 5: | Step | Status | Command | Observed | Exit |`);
} else {
  const actual = headerCells.map((cell) => normalize(cell).toLowerCase());
  for (let index = 0; index < EXPECTED_COLUMNS.length; index += 1) {
    if (actual[index] !== EXPECTED_COLUMNS[index]) {
      refuse("E_TABLE_SHAPE", `column ${index + 1} is "${headerCells[index]}"; expected "${EXPECTED_COLUMNS[index]}"`);
    }
  }
}
const separatorIndex = tableStart + 1;
if (separatorIndex >= tableEnd || !/^\|?\s*:?-{3,}/.test(lines[separatorIndex])) {
  refuse("E_TABLE_SEPARATOR", "the markdown separator row (`|---|...`) is missing", separatorIndex + 1);
}

const rows = [];
for (let index = tableStart + 2; index < tableEnd; index += 1) {
  context.line = index + 1;
  const cells = splitRow(lines[index]);
  if (cells.length !== EXPECTED_COLUMNS.length) {
    refuse("E_ROW_SHAPE", `row has ${cells.length} cells; expected 5`, index + 1);
    continue;
  }
  const [step, status, command, observed, exit] = cells;
  const stepName = normalize(step).toLowerCase();
  if (!STEP_NAME.test(stepName)) {
    refuse("E_STEP_NAME", `step name "${step}" is not lowercase kebab-case`, index + 1);
    continue;
  }
  rows.push({ step: stepName, status: normalize(status).toUpperCase(), command, observed, exit, line: index + 1 });
}

for (const step of REQUIRED_STEPS) {
  const matches = rows.filter((row) => row.step === step);
  if (matches.length === 0) {
    refuse("E_STEP_MISSING", `required step "${step}" has no row; a step is never silently skipped`, headerIndex + 1);
  } else if (matches.length > 1 && step !== "gate") {
    // `gate` may repeat: one row per command, so a failing command is the one the row names.
    refuse("E_STEP_DUPLICATE", `step "${step}" appears ${matches.length} times; only \`gate\` may repeat`, matches[1].line);
  }
}
for (const row of rows) {
  context.line = row.line;
  if (!STATUSES.has(row.status)) {
    refuse("E_STATUS_INVALID", `status "${row.status}" is not PASS, N/A or UNAVAILABLE`, row.line);
    continue;
  }
  if (row.status === "N/A" && row.step !== "release") {
    refuse("E_STATUS_NOT_ALLOWED", `"${row.step}" cannot be N/A: every change has a convention, a defaults grep, a gate, an audit and a preview`, row.line);
  }
  checkRow(row);
}

function checkRow(row) {
  const { step, status, command, observed, exit, line } = row;

  // Command ---------------------------------------------------------------------------------
  const normalizedCommand = normalize(command);
  if (status === "N/A") {
    if (normalizedCommand !== "-") {
      refuse("E_CMD_SHAPE", `N/A rows take \`-\` as the command, got "${normalizedCommand.slice(0, 40)}"`, line);
    }
  } else {
    const inner = stripTicks(command);
    if (inner === null) {
      refuse("E_CMD_MISSING", `no command: wrap the real command in backticks (got "${normalizedCommand.slice(0, 50)}")`, line);
    } else if (inner.length < 2) {
      refuse("E_CMD_MISSING", "the command is empty", line);
    } else if (PLACEHOLDER_COMMAND.test(inner)) {
      refuse("E_PLACEHOLDER", `placeholder in the command: ${inner.slice(0, 60)}`, line);
    } else if (PROSE_ONLY.has(withoutPunctuation(inner))) {
      refuse("E_CMD_PROSE", `"${inner}" is prose, not a command`, line);
    } else if (/^(tests?|all tests|everything|it) (pass|passes|passed|work|works|worked)$/i.test(inner.trim())) {
      refuse("E_CMD_PROSE", `"${inner}" is a result, not a command`, line);
    }
  }

  // Observed ---------------------------------------------------------------------------------
  const observedText = normalize(observed);
  if (observedText === "") {
    refuse("E_OBS_MISSING", "no observation: record what the command printed", line);
  } else if (status === "N/A") {
    if (observedText.length < 10) {
      refuse("E_OBS_MISSING", `N/A needs a reason (>= 10 chars), got "${observedText}"`, line);
    }
  } else {
    if (PLACEHOLDER.test(observedText)) {
      refuse("E_PLACEHOLDER", `placeholder in the observation: ${observedText.slice(0, 60)}`, line);
    }
    if (PROSE_ONLY.has(withoutPunctuation(observedText))) {
      refuse("E_OBS_PROSE", `"${observedText}" is a feeling; record the output (counts, codes, names)`, line);
    }
  }

  // Exit ------------------------------------------------------------------------------------
  const exitValue = normalize(exit);
  if (status === "PASS") {
    if (NO_EXIT_CODE_STEPS.has(step)) {
      if (exitValue !== "-") {
        refuse("E_EXIT_INCONSISTENT", `"${step}" is not a process; its Exit cell is \`-\`, got "${exitValue}"`, line);
      }
    } else if (!EXIT_CODE.test(exitValue)) {
      refuse("E_EXIT_MISSING", `PASS needs the integer exit code, got "${exitValue}"`, line);
    } else if (exitValue !== "0") {
      refuse("E_EXIT_INCONSISTENT", `PASS with exit ${exitValue}: a non-zero exit is a failing step, so the verdict is not a completion`, line);
    }
  } else if (exitValue !== "-") {
    refuse("E_EXIT_INCONSISTENT", `${status} rows take \`-\` as the exit code, got "${exitValue}"`, line);
  }

  if (status !== "PASS") return;

  // Per-step proof -------------------------------------------------------------------------
  if (step === "convention") {
    if (!FILE_TOKEN.test(normalize(`${command} ${observed}`))) {
      refuse("E_OBS_STEP_RULE", "the convention row must name the file(s) read; no path is present in the command or the observation", line);
    }
    return;
  }

  if (step === "defaults-grep") {
    const match = observedText.match(/^(\d+)\s+hits?\b/i);
    if (!match) {
      refuse("E_OBS_STEP_RULE", "start the defaults-grep row with `<n> hits` so the count is checkable", line);
      return;
    }
    const total = Number(match[1]);
    const rest = observedText.slice(match[0].length);
    if (/\blater\b|\bdeferred\b|\bunfixed\b|\bopen\b|\bnot fixed\b/i.test(rest)) {
      refuse("E_DISPOSITION", `"will fix later" is not a disposition; every hit is fixed, justified or pre-existing`, line);
    }
    const dispositions = [...rest.matchAll(/(\d+)\s+(fixed|justified|pre-existing|preexisting)\b/gi)];
    const sum = dispositions.reduce((acc, item) => acc + Number(item[1]), 0);
    if (total > 0 && dispositions.length === 0) {
      refuse("E_DISPOSITION", `${total} hit(s) with no disposition counts (fixed / justified / pre-existing)`, line);
    } else if (total > 0 && sum !== total) {
      refuse("E_DISPOSITION", `dispositions sum to ${sum} but the row claims ${total} hit(s)`, line);
    }
    return;
  }

  if (step === "gate") {
    const withoutExit = observedText.replace(/exit(ed)?\s*(code)?\s*[:=]?\s*\d+/gi, "");
    if (!/\d/.test(withoutExit)) {
      refuse("E_OBS_NO_EVIDENCE", "the gate row must carry a number (tests passed, errors, warnings) besides the exit code", line);
    }
    return;
  }

  if (step === "preview") {
    if (!ISO_DATETIME.test(observedText)) {
      refuse("E_OBS_STEP_RULE", "preview row must cite the approval timestamp as ISO-8601 (`YYYY-MM-DDTHH:MM`)", line);
    }
    if (!/approv/i.test(observedText)) {
      refuse("E_OBS_STEP_RULE", "preview row must name the approval; the record itself is owned by live-preview-gate", line);
    }
    return;
  }

  if (step === "audit") {
    const match = observedText.match(/^(VERIFIED WITH CAVEATS|VERIFIED|UNVERIFIED|REGRESSION FOUND)\s*\(\s*(self|independent)\s*(?:,\s*auditor\s+([^)]+?))?\s*\)\s*(?:[-:]\s*(.*))?$/i);
    if (!match) {
      refuse("E_AUDIT_SHAPE", `audit row must read \`VERDICT (self|independent[, auditor <name>]) - checked: <items>\``, line);
      return;
    }
    const [, auditVerdict, mode, auditor, rest] = match;
    row.auditVerdict = auditVerdict.toUpperCase();
    row.auditMode = mode.toLowerCase();
    row.auditor = auditor ? normalize(auditor).toLowerCase() : "";
    if (!/checked\s*:/i.test(rest ?? "")) {
      refuse("E_AUDIT_SHAPE", "audit row must list what it checked (`checked: <a>; <b>`); an audit that found nothing still reports its scope", line);
    } else {
      const items = (rest ?? "").replace(/^.*?checked\s*:/i, "").split(";").map((item) => item.trim()).filter(Boolean);
      if (items.length === 0 || items.every((item) => item.length < 3)) {
        refuse("E_AUDIT_SHAPE", "the `checked:` list is empty", line);
      }
    }
    if (row.auditMode === "independent" && row.auditor === "") {
      refuse("E_AUDIT_SHAPE", "an independent audit names its auditor", line);
    }
  }

  if (step === "release") {
    if (!/\bGO\b/.test(observedText) || /NO[- ]?GO/i.test(observedText)) {
      refuse("E_OBS_STEP_RULE", "a PASS release row records the go/no-go decision as `GO`", line);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Cross-field consistency
// ---------------------------------------------------------------------------------------------

const auditRow = rows.find((row) => row.step === "audit" && row.status === "PASS");
const unavailableRows = rows.filter((row) => row.status === "UNAVAILABLE");

context.line = verdict.line;
if (verdictValue === "NOT DONE") {
  refuse("E_NOT_A_COMPLETION", "a NOT DONE artifact is not a completion claim; report what failed instead of certifying it");
} else if (verdictValue === "DONE" || verdictValue === "DONE WITH CAVEATS") {
  if (verdictValue === "DONE") {
    if (unavailableRows.length > 0) {
      refuse("E_VERDICT_CONTRADICTION", `DONE with ${unavailableRows.length} UNAVAILABLE row(s): ${unavailableRows.map((row) => row.step).join(", ")}`);
    }
    if (!notVerifiedNone) {
      refuse("E_VERDICT_CONTRADICTION", "DONE with a non-empty not-verified list: that is DONE WITH CAVEATS");
    }
    if (auditRow && auditRow.auditVerdict === "VERIFIED WITH CAVEATS") {
      refuse("E_VERDICT_CONTRADICTION", "DONE with audit VERIFIED WITH CAVEATS: that is DONE WITH CAVEATS");
    }
  } else {
    const caveat = unavailableRows.length > 0
      || !notVerifiedNone
      || (auditRow && auditRow.auditVerdict === "VERIFIED WITH CAVEATS");
    if (!caveat) {
      refuse("E_VERDICT_CONTRADICTION", "DONE WITH CAVEATS records no caveat (no UNAVAILABLE row, no not-verified item, no audit caveat)");
    }
  }

  if (auditRow && auditRow.auditVerdict) {
    if (auditRow.auditVerdict === "REGRESSION FOUND" || auditRow.auditVerdict === "UNVERIFIED") {
      refuse("E_VERDICT_CONTRADICTION", `the change is not complete: audit says ${auditRow.auditVerdict}`, auditRow.line);
    }
    if (scaleIsLarge && auditRow.auditMode === "self") {
      refuse("E_AUDIT_INDEPENDENCE", `${scaleValue} work requires an audit by someone who did not write it; this row is a self-audit`, auditRow.line);
    }
    if (auditRow.auditMode === "independent" && auditRow.auditor !== "" && auditRow.auditor === authorValue.toLowerCase()) {
      refuse("E_AUDIT_INDEPENDENCE", `auditor "${auditRow.auditor}" is the author; that is a self-audit labelled independent`, auditRow.line);
    }
  }
}

for (const row of unavailableRows) {
  const mentioned = notVerifiedItems.some((item) => item.includes(row.step) || row.step.includes(item));
  if (!mentioned) {
    refuse("E_NOT_VERIFIED_MIRROR", `"${row.step}" is UNAVAILABLE but does not appear in the not-verified list`, notVerified.line);
  }
}

// ---------------------------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------------------------

function summaryOf() {
  return {
    claim: normalize(claim.value),
    verdict: verdictValue,
    scale: scaleValue,
    steps: rows.map((row) => ({
      step: row.step,
      status: row.status,
      exit: row.exit,
      auditVerdict: row.auditVerdict ?? null,
      auditMode: row.auditMode ?? null,
    })),
    notVerified: notVerifiedNone ? [] : notVerifiedItems,
  };
}

function finish() {
  const ok = findings.length === 0;
  if (flags.has("--json")) {
    console.log(JSON.stringify({ ok, code: ok ? "PASS" : "REFUSED", findings, summary: summaryOf() }, null, 2));
  } else if (ok) {
    const audit = rows.find((row) => row.step === "audit");
    const mode = audit?.auditMode ? ` (${audit.auditMode})` : "";
    console.log(`PASS  delivery check valid: ${rows.length} steps${audit?.auditVerdict ? `, audit ${audit.auditVerdict}${mode}` : ""}, verdict ${verdictValue}`);
  } else {
    const ordered = [...findings].sort((a, b) => a.line - b.line || a.code.localeCompare(b.code));
    console.error(`REFUSED  ${ordered.length} finding(s)`);
    for (const finding of ordered) {
      console.error(`  ${finding.code.padEnd(24)} line ${String(finding.line).padStart(3)}  ${finding.message}`);
    }
  }
  process.exit(ok ? EXIT_OK : EXIT_REFUSED);
}

finish();
