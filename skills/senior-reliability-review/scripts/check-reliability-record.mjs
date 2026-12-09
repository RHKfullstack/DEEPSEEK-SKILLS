#!/usr/bin/env node
// check-reliability-record.mjs - validates RELIABILITY-RECORD.json, the one artifact
// a senior-reliability-review produces. Exit 0 accepted, 1 refused, 2 usage/JSON error.
// The record shape and the legal values per field are documented in templates/RELIABILITY-GUIDE.md.
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const EXIT_ACCEPTED = 0;
const EXIT_REFUSED = 1;
const EXIT_USAGE = 2;
const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const FIXTURE_DIR = join(SCRIPT_DIR, "fixtures");
const TEMPLATE_PATH = join(SCRIPT_DIR, "..", "templates", "reliability-record.json");

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DURATION = /^\d+[smhd]$/;
const TRACE_ID = /^[0-9a-f]{32}$/i;
const PLACEHOLDER = /^<[^>]+>$|\bTODO\b|\bTBD\b|\bFIXME\b|^unknown$/i;
const SENTINEL_OWNER = /^(unknown|tbd|todo|unassigned|team|the team|everyone|someone|n\/a|na|on-call)(\s.*)?$/i;
const BLAME = /human error|operator error|careless|mistake|forgot|failed to (follow|read)/i;
const BANNED_RUNBOOK = /\b(TODO|TBD|FIXME)\b|investigate the issue|ask the team|see wiki|contact (the )?team/i;
const BANNED_POLICY_100 = /^(none|no action|nothing|monitor|watch|keep shipping|continue|review)$/i;
const COMMAND_HINT = /^\s*(\$|>|sudo|kubectl|aws|gcloud|az|curl|psql|mysql|redis-cli|promtool|jq|docker|systemctl|journalctl|node|python|bash|sh|pwsh|helm|terraform|ssh|grep|rg|SELECT|EXPLAIN|\.\/)/m;

const SLI_TYPES = ["availability", "latency", "correctness", "freshness", "durability", "throughput"];
const MEASUREMENT_POINTS = ["client", "edge", "app", "synthetic", "pipeline"];
const VERDICTS = ["PASS", "CONDITIONAL", "FAIL"];
const SOURCE_KINDS = ["file", "url", "command"];
const SOURCE_STATUSES = ["PASSED", "PLANNED", "UNAVAILABLE"];
const ALERT_KINDS = ["symptom", "cause"];
const ALERT_SEVERITIES = ["page", "ticket", "info"];
const DETECTION_METHODS = ["burn-rate", "threshold"];
const CONTAINMENTS = ["breaker", "bulkhead", "queue", "rate-limit", "none"];
const RUNBOOK_TYPES = ["file", "url"];
const SAMPLING_MODES = ["head", "parent-based", "tail", "error-biased", "always-on"];
const SERIES_STATES = ["present", "missing", "unchecked"];
const ACTION_STATES = ["open", "closed"];
const DRILL_OUTCOMES = ["paged", "not-paged"];

class Report {
  constructor() {
    this.findings = [];
  }

  add(code, path, message) {
    this.findings.push({ code, path, message });
  }

  has(code) {
    return this.findings.some((finding) => finding.code === code);
  }
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isText(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function isNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function isInteger(value) {
  return Number.isInteger(value);
}

function isIsoDate(value) {
  if (typeof value !== "string" || !ISO_DATE.test(value)) return false;
  const parsed = new Date(value + "T00:00:00Z");
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

// A repo-relative reference must resolve inside the repo. Absolute paths and `..`
// escapes are refused so a record cannot cite evidence outside the reviewed tree.
function resolveInsideRepo(repo, ref) {
  if (!isText(ref) || isAbsolute(ref)) return null;
  const full = resolve(repo, ref);
  const rel = relative(repo, full);
  if (rel.length === 0 || rel.startsWith("..") || isAbsolute(rel)) return null;
  return full;
}

function relativePath(report, path, message) {
  report.add("E-PATH-ESCAPE", path, message);
}

function requireField(record, key, path, report, type) {
  const value = record[key];
  if (value === undefined || value === null) {
    report.add("E-SCHEMA", path, `missing required field "${key}"`);
    return null;
  }
  if (type === "array" && !Array.isArray(value)) {
    report.add("E-SCHEMA", path, `"${key}" must be an array`);
    return null;
  }
  if (type === "object" && !isObject(value)) {
    report.add("E-SCHEMA", path, `"${key}" must be an object`);
    return null;
  }
  return value;
}

function checkString(value, path, report, options = {}) {
  const { min = 1, pattern = null, patternMessage = "" } = options;
  if (!isText(value)) {
    report.add("E-SCHEMA", path, "expected a non-empty string");
    return null;
  }
  if (value.trim().length < min) {
    report.add("E-SCHEMA", path, `expected at least ${min} characters`);
    return null;
  }
  if (pattern && !pattern.test(value)) {
    report.add("E-SCHEMA", path, patternMessage || "value does not match the expected format");
    return null;
  }
  return value.trim();
}

function checkEnum(value, path, report, allowed) {
  if (!allowed.includes(value)) {
    report.add("E-SCHEMA", path, `expected one of: ${allowed.join(", ")}`);
    return null;
  }
  return value;
}

function checkDate(value, path, report) {
  if (!isIsoDate(value)) {
    report.add("E-SCHEMA", path, "expected an ISO date (YYYY-MM-DD)");
    return null;
  }
  return value;
}

function checkNumber(value, path, report, options = {}) {
  const { min = -Infinity, max = Infinity, integer = false } = options;
  if (!isNumber(value) || (integer && !isInteger(value))) {
    report.add("E-SCHEMA", path, integer ? "expected an integer" : "expected a number");
    return null;
  }
  if (value < min || value > max) {
    report.add("E-SCHEMA", path, `expected a number between ${min} and ${max}`);
    return null;
  }
  return value;
}

function uniqueIds(items, path, report) {
  const seen = new Set();
  for (let index = 0; index < items.length; index += 1) {
    const id = items[index]?.id;
    if (!isText(id)) continue;
    if (seen.has(id)) {
      report.add("E-DUPLICATE-ID", `${path}[${index}].id`, `duplicate id "${id}"`);
    }
    seen.add(id);
  }
  return seen;
}

function validateCoverage(coverage, path, report) {
  const value = requireField(coverage, "mode", path + ".mode", report);
  const modes = ["repo", "subsystem", "feature"];
  checkEnum(value, path + ".mode", report, modes);
  const included = requireField(coverage, "included", path + ".included", report, "array");
  if (included) {
    if (included.length === 0) report.add("E-COVERAGE", path + ".included", "name at least one included path or feature");
    included.forEach((item, index) => checkString(item, `${path}.included[${index}]`, report));
  }
  const excluded = requireField(coverage, "excluded", path + ".excluded", report, "array");
  if (excluded) {
    excluded.forEach((item, index) => checkString(item, `${path}.excluded[${index}]`, report));
    if (coverage.mode === "repo" && excluded.length > 0) {
      report.add("E-COVERAGE", path + ".excluded", "mode \"repo\" claims completeness; excluded items belong in a narrow mode");
    }
    if (coverage.mode !== "repo" && excluded.length === 0) {
      report.add("E-COVERAGE", path + ".excluded", "a narrowed review must name what it left out");
    }
  }
  const asyncWork = requireField(coverage, "async_work", path + ".async_work", report);
  if (typeof asyncWork !== "boolean") {
    report.add("E-SCHEMA", path + ".async_work", "expected true or false");
  }
  return { asyncWork: asyncWork === true };
}

function validateSources(sources, path, report) {
  uniqueIds(sources, path, report);
  const byId = new Map();
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(source)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    const id = checkString(source.id, itemPath + ".id", report);
    checkEnum(source.kind, itemPath + ".kind", report, SOURCE_KINDS);
    checkString(source.ref, itemPath + ".ref", report, { min: 3 });
    checkDate(source.observed_at, itemPath + ".observed_at", report);
    checkEnum(source.status, itemPath + ".status", report, SOURCE_STATUSES);
    if (id) byId.set(id, source);
  }
  return { byId };
}

function checkSourceRef(sourceId, path, report, sourceById) {
  if (!isText(sourceId)) {
    report.add("E-SCHEMA", path, "missing source_id; every claim cites a source");
    return null;
  }
  if (!sourceById.has(sourceId)) {
    report.add("E-SOURCE-REF", path, `source_id "${sourceId}" does not resolve to sources[]`);
    return null;
  }
  return sourceById.get(sourceId);
}

function validateSourceFiles(sources, path, repo, report) {
  for (let index = 0; index < sources.length; index += 1) {
    const source = sources[index];
    if (!isObject(source) || source.kind !== "file") continue;
    if (!isText(source.ref)) continue;
    const full = resolveInsideRepo(repo, source.ref);
    if (!full) {
      relativePath(report, `${path}[${index}].ref`, `file source "${source.ref}" resolves outside the repo`);
      continue;
    }
    if (!existsSync(full) || !statSync(full).isFile()) {
      report.add("E-SOURCE-MISSING", `${path}[${index}].ref`, `file source "${source.ref}" does not exist under the repo`);
    }
  }
}

function validateSlis(slis, path, report, sourceById) {
  const ids = uniqueIds(slis, path, report);
  let asyncCount = 0;
  for (let index = 0; index < slis.length; index += 1) {
    const sli = slis[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(sli)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    checkString(sli.id, itemPath + ".id", report);
    checkString(sli.operation, itemPath + ".operation", report, { min: 3 });
    checkEnum(sli.type, itemPath + ".type", report, SLI_TYPES);
    checkString(sli.source, itemPath + ".source", report, { min: 8 });
    checkEnum(sli.measurement_point, itemPath + ".measurement_point", report, MEASUREMENT_POINTS);
    checkNumber(sli.window_days, itemPath + ".window_days", report, { min: 1 });
    checkString(sli.gap_detection, itemPath + ".gap_detection", report, { min: 8 });
    checkSourceRef(sli.source_id, itemPath + ".source_id", report, sourceById);
    if (typeof sli.async !== "boolean") {
      report.add("E-SCHEMA", itemPath + ".async", "expected true or false");
    } else if (sli.async) {
      asyncCount += 1;
    }
    if (sli.type === "freshness") {
      checkString(sli.lag_from, itemPath + ".lag_from", report);
      checkString(sli.threshold, itemPath + ".threshold", report, {
        pattern: DURATION,
        patternMessage: "a freshness threshold is a duration such as 60s or 5m",
      });
    }
  }
  return { ids, asyncCount };
}

function validateBudgetArithmetic(slo, itemPath, report) {
  if (!isNumber(slo.target) || !isNumber(slo.window_days)) return;
  if (slo.basis === "time") {
    const allowed = checkNumber(slo.allowed_bad_minutes, itemPath + ".allowed_bad_minutes", report, { min: 0 });
    const observed = checkNumber(slo.observed_bad_minutes, itemPath + ".observed_bad_minutes", report, { min: 0 });
    if (allowed === null || observed === null) return;
    const expected = (1 - slo.target) * slo.window_days * 1440;
    const tolerance = Math.max(0.01, expected * 0.001);
    if (Math.abs(allowed - expected) > tolerance) {
      report.add(
        "E-BUDGET-ARITH",
        itemPath + ".allowed_bad_minutes",
        `allowed ${allowed} min != (1 - ${slo.target}) x ${slo.window_days}d x 1440 = ${expected.toFixed(2)} min`,
      );
    }
    return;
  }
  const valid = checkNumber(slo.valid_events, itemPath + ".valid_events", report, { min: 1 });
  const allowed = checkNumber(slo.allowed_bad_events, itemPath + ".allowed_bad_events", report, { min: 0 });
  const observed = checkNumber(slo.observed_bad_events, itemPath + ".observed_bad_events", report, { min: 0 });
  if (valid === null || allowed === null || observed === null) return;
  const expected = (1 - slo.target) * valid;
  const tolerance = Math.max(1, expected * 0.001);
  if (Math.abs(allowed - expected) > tolerance) {
    report.add(
      "E-BUDGET-ARITH",
      itemPath + ".allowed_bad_events",
      `allowed ${allowed} events != (1 - ${slo.target}) x ${valid} valid events = ${expected.toFixed(1)}`,
    );
  }
  if (allowed > valid) {
    report.add("E-BUDGET-ARITH", itemPath + ".allowed_bad_events", "allowed bad events exceed valid events");
  }
}

function validatePolicy(policy, itemPath, report, sourceById, record, sloId) {
  if (!isObject(policy)) {
    report.add("E-SCHEMA", itemPath, "expected an object");
    return;
  }
  checkString(policy.owner, itemPath + ".owner", report, { min: 3 });
  checkSourceRef(policy.source_id, itemPath + ".source_id", report, sourceById);
  const thresholds = requireField(policy, "thresholds", itemPath + ".thresholds", report, "array");
  let previous = -1;
  let hasHundred = false;
  if (thresholds) {
    if (thresholds.length === 0) report.add("E-POLICY", itemPath + ".thresholds", "write at least one decision threshold");
    for (let index = 0; index < thresholds.length; index += 1) {
      const threshold = thresholds[index];
      const thresholdPath = `${itemPath}.thresholds[${index}]`;
      if (!isObject(threshold)) {
        report.add("E-SCHEMA", thresholdPath, "expected an object");
        continue;
      }
      const consumed = checkNumber(threshold.consumed_percent, thresholdPath + ".consumed_percent", report, { min: 0, max: 100 });
      const decision = checkString(threshold.decision, thresholdPath + ".decision", report, { min: 5 });
      if (consumed !== null) {
        if (consumed <= previous) report.add("E-POLICY", thresholdPath + ".consumed_percent", "thresholds must be strictly ascending");
        previous = consumed;
        if (consumed === 100) {
          hasHundred = true;
          if (decision && BANNED_POLICY_100.test(decision.trim())) {
            report.add("E-POLICY", thresholdPath + ".decision", "at 100% consumed the policy must change behaviour, not monitor it");
          }
        }
      }
    }
    if (!hasHundred) report.add("E-POLICY", itemPath + ".thresholds", "include the 100% consumed threshold and its consequence");
  }
  if (!("last_invoked" in policy)) {
    report.add("E-SCHEMA", itemPath + ".last_invoked", "record the invocation date, or null plus proven=false");
  }
  const lastInvoked = policy.last_invoked;
  if (lastInvoked !== null && lastInvoked !== undefined) {
    const invoked = checkDate(lastInvoked, itemPath + ".last_invoked", report);
    if (invoked && record.reviewed_at && invoked > record.reviewed_at) {
      report.add("E-POLICY", itemPath + ".last_invoked", "cannot be invoked after the review date");
    }
  }
  const proven = policy.proven;
  if (typeof proven !== "boolean") {
    report.add("E-SCHEMA", itemPath + ".proven", "expected true or false");
  } else if (proven && (lastInvoked === null || lastInvoked === undefined)) {
    report.add("E-POLICY", itemPath + ".proven", "proven=true needs a last_invoked date");
  } else if (!proven && lastInvoked !== null && lastInvoked !== undefined) {
    report.add("E-POLICY", itemPath + ".proven", "proven=false contradicts a recorded invocation");
  } else if (!proven) {
    requireRisk(record, `error-budget-policy-unproven:${sloId}`, itemPath, report, "an error-budget policy that has never been invoked is unproven");
  }
}

function validateSlos(slos, path, report, sourceById, sliIds, record) {
  const ids = uniqueIds(slos, path, report);
  for (let index = 0; index < slos.length; index += 1) {
    const slo = slos[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(slo)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    checkString(slo.id, itemPath + ".id", report);
    if (!isText(slo.sli_id) || !sliIds.has(slo.sli_id)) {
      report.add("E-SLO-NO-SLI", itemPath + ".sli_id", "an SLO must map to an SLI that exists in slis[]");
    }
    checkNumber(slo.target, itemPath + ".target", report, { min: 0.000001, max: 0.999999 });
    checkEnum(slo.basis, itemPath + ".basis", report, ["time", "events"]);
    checkNumber(slo.window_days, itemPath + ".window_days", report, { min: 1 });
    checkSourceRef(slo.source_id, itemPath + ".source_id", report, sourceById);
    if (isNumber(slo.target) && isObject(slo.baseline)) {
      const baseline = checkNumber(slo.baseline.availability, itemPath + ".baseline.availability", report, { min: 0, max: 1 });
      checkNumber(slo.baseline.window_days, itemPath + ".baseline.window_days", report, { min: 0 });
      checkSourceRef(slo.baseline.source_id, itemPath + ".baseline.source_id", report, sourceById);
      if (baseline !== null && slo.target > baseline) {
        report.add(
          "E-TARGET-ABOVE-BASELINE",
          itemPath + ".target",
          `target ${slo.target} is above the measured baseline ${baseline}; the SLO is unachievable by construction`,
        );
      }
    } else if (!isObject(slo.baseline)) {
      report.add("E-SCHEMA", itemPath + ".baseline", "record the measured baseline that justifies the target");
    }
    if (slo.basis === "time" || slo.basis === "events") validateBudgetArithmetic(slo, itemPath, report);
    validatePolicy(slo.policy, itemPath + ".policy", report, sourceById, record, slo.id);
    const consumed = budgetConsumed(slo);
    if (consumed !== null && consumed > 1) {
      if (!hasRisk(record, `budget-exhausted:${slo.id}`)) {
        report.add(
          "E-BUDGET-EXHAUSTED",
          itemPath,
          `observed burn is ${(consumed * 100).toFixed(1)}% of the allowed budget; record carried risk "budget-exhausted:${slo.id}" and do not claim PASS`,
        );
      }
    }
  }
  return ids;
}

function budgetConsumed(slo) {
  if (slo.basis === "time" && isNumber(slo.allowed_bad_minutes) && isNumber(slo.observed_bad_minutes) && slo.allowed_bad_minutes > 0) {
    return slo.observed_bad_minutes / slo.allowed_bad_minutes;
  }
  if (slo.basis === "events" && isNumber(slo.allowed_bad_events) && isNumber(slo.observed_bad_events) && slo.allowed_bad_events > 0) {
    return slo.observed_bad_events / slo.allowed_bad_events;
  }
  return null;
}

function hasRisk(record, code) {
  const risks = Array.isArray(record.carried_risks) ? record.carried_risks : [];
  return risks.some((risk) => isObject(risk) && typeof risk.code === "string" && risk.code === code);
}

function requireRisk(record, code, path, report, message) {
  if (!hasRisk(record, code)) {
    report.add("E-RISK-MISSING", path, `missing carried risk "${code}": ${message}`);
  }
}

function validateRunbookText(text, path, report) {
  if (!/^##\s+Steps\b/m.test(text)) report.add("E-RUNBOOK-STEPS", path, "a runbook needs a \"## Steps\" section");
  if (!/^##\s+Escalation\b/m.test(text)) report.add("E-RUNBOOK-ESCALATION", path, "a runbook needs a \"## Escalation\" section with a named route");
  const blocks = text.match(/```[^\n]*\n[\s\S]*?```/g) || [];
  const commandLines = blocks
    .flatMap((block) => block.split("\n").slice(1, -1))
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#") && !line.startsWith("//"));
  if (commandLines.length < 2) {
    report.add("E-RUNBOOK-COMMANDS", path, "include at least two literal commands in fenced blocks");
  } else if (!COMMAND_HINT.test(text)) {
    report.add("E-RUNBOOK-COMMANDS", path, "no literal command found (curl, kubectl, psql, ...)");
  }
  if (BANNED_RUNBOOK.test(text)) {
    report.add("E-RUNBOOK-PLACEHOLDER", path, "runbook contains a placeholder or a non-actionable instruction");
  }
}

function validateRunbook(runbook, path, report, repo, alertId, record) {
  if (!isObject(runbook)) {
    report.add("E-ALERT-RUNBOOK", path, "every alert needs a runbook");
    return;
  }
  const type = checkEnum(runbook.type, path + ".type", report, RUNBOOK_TYPES);
  if (type === "file") {
    const ref = checkString(runbook.path, path + ".path", report, { min: 3 });
    if (ref) {
      const full = resolveInsideRepo(repo, ref);
      if (!full) {
        report.add("E-RUNBOOK-MISSING", path + ".path", `runbook "${ref}" resolves outside the repo`);
      } else if (!existsSync(full) || !statSync(full).isFile()) {
        report.add("E-RUNBOOK-MISSING", path + ".path", `runbook "${ref}" does not exist under the repo`);
      } else {
        validateRunbookText(readFileSync(full, "utf8"), path, report);
      }
    }
  } else if (type === "url") {
    checkString(runbook.href, path + ".href", report, { pattern: /^https:\/\//i, patternMessage: "expected an https URL" });
    if (!isText(runbook.walked_through_by) || !isIsoDate(runbook.walked_through_at)) {
      report.add("E-RUNBOOK-UNWALKED", path, "a URL runbook cannot be inspected; record who walked it through and when");
    }
  }
  if (!isText(runbook.walked_through_by) || !isIsoDate(runbook.walked_through_at)) {
    requireRisk(record, `runbook-unwalked:${alertId}`, path, report, "a responder who did not write the runbook has walked it through");
  }
}

function validateDetection(detection, path, report, sloIds, sourceById) {
  if (!isObject(detection)) {
    report.add("E-DETECTION", path, "a page alert needs a detection method (burn-rate or threshold)");
    return;
  }
  const method = checkEnum(detection.method, path + ".method", report, DETECTION_METHODS);
  if (method === "burn-rate") {
    if (!isText(detection.slo_id) || !sloIds.has(detection.slo_id)) {
      report.add("E-DETECTION", path + ".slo_id", "a burn-rate alert must reference an SLO in slos[]");
    }
    checkNumber(detection.burn_rate, path + ".burn_rate", report, { min: 0 });
    const windows = requireField(detection, "windows", path + ".windows", report, "array");
    if (windows) {
      if (windows.length < 2) report.add("E-DETECTION", path + ".windows", "multi-window alerting needs at least two windows");
      const seen = new Set();
      windows.forEach((window, index) => {
        const checked = checkString(window, `${path}.windows[${index}]`, report, { pattern: DURATION, patternMessage: "expected a duration such as 5m or 1h" });
        if (checked && seen.has(checked)) report.add("E-DETECTION", path + ".windows", `duplicate window "${checked}"`);
        if (checked) seen.add(checked);
      });
    }
  } else if (method === "threshold") {
    checkString(detection.threshold, path + ".threshold", report, { min: 3 });
    checkString(detection.baseline, path + ".baseline", report, { min: 12 });
    checkSourceRef(detection.source_id, path + ".source_id", report, sourceById);
    checkString(detection.user_visible_symptom, path + ".user_visible_symptom", report, { min: 10 });
  }
}

function validateAlerts(alerting, path, report, repo, record, sloIds, sourceById) {
  const alerts = requireField(alerting, "alerts", path + ".alerts", report, "array");
  if (!alerts) return;
  const ids = uniqueIds(alerts, path + ".alerts", report);
  const slosAlerted = new Set();
  for (let index = 0; index < alerts.length; index += 1) {
    const alert = alerts[index];
    const itemPath = `${path}.alerts[${index}]`;
    if (!isObject(alert)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    checkString(alert.id, itemPath + ".id", report);
    checkString(alert.name, itemPath + ".name", report, { min: 5 });
    checkEnum(alert.kind, itemPath + ".kind", report, ALERT_KINDS);
    checkEnum(alert.severity, itemPath + ".severity", report, ALERT_SEVERITIES);
    checkString(alert.owner, itemPath + ".owner", report, { min: 3 });
    if (isText(alert.owner) && SENTINEL_OWNER.test(alert.owner.trim())) {
      report.add("E-ALERT-OWNER", itemPath + ".owner", "an alert needs a person or rotation, not a placeholder");
    }
    checkString(alert.expression, itemPath + ".expression", report, { min: 6 });
    checkString(alert.for, itemPath + ".for", report, { pattern: DURATION, patternMessage: "expected a duration such as 2m" });
    checkSourceRef(alert.source_id, itemPath + ".source_id", report, sourceById);
    if (alert.slo_id !== null && alert.slo_id !== undefined) {
      if (!sloIds.has(alert.slo_id)) {
        report.add("E-SLO-NO-SLI", itemPath + ".slo_id", `slo_id "${alert.slo_id}" does not resolve to slos[]`);
      } else {
        slosAlerted.add(alert.slo_id);
      }
    }
    if (alert.severity === "page" || isText(alert.slo_id)) {
      validateDetection(alert.detection, itemPath + ".detection", report, sloIds, sourceById);
    }
    if (alert.kind === "cause" && alert.severity === "page") {
      if (!isText(alert.cause_precedes_failure) || alert.cause_precedes_failure.trim().length < 20) {
        report.add("E-CAUSE-PAGE", itemPath + ".cause_precedes_failure", "a cause-based page needs evidence that it precedes a user-visible failure; otherwise it belongs on a dashboard");
      }
    }
    validateRunbook(alert.runbook, itemPath + ".runbook", report, repo, alert.id, record);
    const verified = requireField(alert, "verified", itemPath + ".verified", report, "object");
    let seriesState = null;
    if (verified) {
      checkDate(verified.at, itemPath + ".verified.at", report);
      seriesState = checkEnum(verified.series, itemPath + ".verified.series", report, SERIES_STATES);
      if (seriesState === "missing") {
        requireRisk(record, `unfireable-alert:${alert.id}`, itemPath + ".verified", report, "the referenced series does not exist, so the alert can never fire");
      } else if (seriesState === "unchecked") {
        requireRisk(record, `alert-unverified:${alert.id}`, itemPath + ".verified", report, "the referenced series was never queried");
      }
    }
    const fired = checkNumber(alert.fired_last_30d, itemPath + ".fired_last_30d", report, { min: 0, integer: true });
    if (fired === null || fired === undefined) {
      // checkNumber already reported the type error
    } else if (fired > 0 && !isIsoDate(alert.last_fired_at)) {
      report.add("E-ALERT-FIRED", itemPath + ".last_fired_at", "a count above zero needs the date of the last firing");
    } else if (fired === 0 && alert.last_fired_at !== null && alert.last_fired_at !== undefined) {
      report.add("E-ALERT-FIRED", itemPath + ".last_fired_at", "a zero count cannot carry a last_fired_at");
    }
  }
  return { ids, slosAlerted };
}

function validatePageLoad(pageLoad, path, report, sourceById, record) {
  if (!isObject(pageLoad)) {
    report.add("E-SCHEMA", path, "record the measured page load");
    return;
  }
  const measured = pageLoad.measured;
  if (typeof measured !== "boolean") {
    report.add("E-SCHEMA", path + ".measured", "expected true or false");
    return;
  }
  if (!measured) {
    requireRisk(record, "page-load-unmeasured", path, report, "the rotation's page load was not measured");
    return;
  }
  const pages = checkNumber(pageLoad.pages_per_week, path + ".pages_per_week", report, { min: 0 });
  const ceiling = checkNumber(pageLoad.ceiling_per_week, path + ".ceiling_per_week", report, { min: 0 });
  checkString(pageLoad.source, path + ".source", report, { min: 8 });
  checkSourceRef(pageLoad.source_id, path + ".source_id", report, sourceById);
  if (pages !== null && ceiling !== null && pages > ceiling) {
    requireRisk(record, "page-load-over-ceiling", path, report, `observed ${pages}/week exceeds the declared ceiling ${ceiling}/week`);
  }
}

function validateTelemetry(telemetry, path, report, sourceById, record) {
  const trace = requireField(telemetry, "trace", path + ".trace", report, "object");
  if (trace) {
    const status = checkEnum(trace.status, path + ".trace.status", report, SOURCE_STATUSES);
    if (status === "PASSED") {
      checkString(trace.trace_id, path + ".trace.trace_id", report, {
        pattern: TRACE_ID,
        patternMessage: "a W3C trace id is 32 hex characters",
      });
      const spans = requireField(trace, "async_hop_spans", path + ".trace.async_hop_spans", report, "array");
      if (spans && spans.length === 0) report.add("E-TRACE", path + ".trace.async_hop_spans", "PASSED needs at least one asynchronous span");
      if (spans) spans.forEach((span, index) => checkString(span, `${path}.trace.async_hop_spans[${index}]`, report));
      checkDate(trace.captured_at, path + ".trace.captured_at", report);
    }
    checkSourceRef(trace.source_id, path + ".trace.source_id", report, sourceById);
  }
  const sampling = requireField(telemetry, "sampling", path + ".sampling", report, "object");
  if (sampling) {
    checkEnum(sampling.mode, path + ".sampling.mode", report, SAMPLING_MODES);
    if (typeof sampling.error_samples_retained !== "boolean") {
      report.add("E-SCHEMA", path + ".sampling.error_samples_retained", "expected true or false");
    } else if (!sampling.error_samples_retained) {
      requireRisk(record, "sampling-discards-errors", path + ".sampling", report, "the sampling policy drops error traces");
    }
    checkString(sampling.config_ref, path + ".sampling.config_ref", report, { min: 5 });
    checkSourceRef(sampling.source_id, path + ".sampling.source_id", report, sourceById);
  }
  const log = requireField(telemetry, "log_correlation", path + ".log_correlation", report, "object");
  if (log) {
    const status = checkEnum(log.status, path + ".log_correlation.status", report, SOURCE_STATUSES);
    checkString(log.field, path + ".log_correlation.field", report, { min: 2 });
    const sample = checkString(log.sample, path + ".log_correlation.sample", report, { min: 8 });
    if (status === "PASSED" && sample && trace && isText(trace.trace_id) && !sample.includes(trace.trace_id)) {
      report.add("E-LOG-CORRELATION", path + ".log_correlation.sample", "the log sample does not contain the captured trace id");
    }
    checkSourceRef(log.source_id, path + ".log_correlation.source_id", report, sourceById);
  }
}

function validateDashboards(dashboards, path, report, sourceById) {
  if (!Array.isArray(dashboards) || dashboards.length === 0) {
    report.add("E-DASHBOARD", path, "record at least one dashboard that answers \"is it broken?\"");
    return;
  }
  uniqueIds(dashboards, path, report);
  const requiredSignals = ["latency", "traffic", "errors", "saturation"];  for (let index = 0; index < dashboards.length; index += 1) {
    const dashboard = dashboards[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(dashboard)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    checkString(dashboard.id, itemPath + ".id", report);
    checkString(dashboard.name, itemPath + ".name", report, { min: 4 });
    checkString(dashboard.url, itemPath + ".url", report, { pattern: /^https?:\/\//i, patternMessage: "expected a dashboard URL" });
    checkString(dashboard.business_signal, itemPath + ".business_signal", report, { min: 10 });
    checkSourceRef(dashboard.source_id, itemPath + ".source_id", report, sourceById);
    if (dashboard.answers_is_it_broken !== true) {
      report.add("E-DASHBOARD-BROKEN", itemPath + ".answers_is_it_broken", "the primary dashboard must answer \"is it broken?\"");
    }
    const signals = requireField(dashboard, "signals", itemPath + ".signals", report, "array");
    if (signals) {
      const signalSet = new Set(signals.filter(isText));
      for (const signal of requiredSignals) {
        if (!signalSet.has(signal)) report.add("E-DASHBOARD-SIGNAL", itemPath + ".signals", `missing golden signal "${signal}"`);
      }
    }
  }
}

function validateCardinality(cardinality, path, report, sourceById, record) {
  if (!isObject(cardinality)) {
    report.add("E-SCHEMA", path, "record the measured metric cardinality");
    return;
  }
  const measured = cardinality.measured;
  if (typeof measured !== "boolean") {
    report.add("E-SCHEMA", path + ".measured", "expected true or false");
    return;
  }
  const labels = requireField(cardinality, "unbounded_labels", path + ".unbounded_labels", report, "array");
  if (labels) {
    labels.forEach((label, index) => {
      const name = checkString(label, `${path}.unbounded_labels[${index}]`, report, { min: 2 });
      if (name) requireRisk(record, `unbounded-label:${name}`, `${path}.unbounded_labels[${index}]`, report, "an unbounded label must be named in the risk register");
    });
  }
  if (!measured) {
    requireRisk(record, "cardinality-unmeasured", path, report, "metric cardinality was not measured");
    return;
  }
  checkSourceRef(cardinality.source_id, path + ".source_id", report, sourceById);
  const top = requireField(cardinality, "top_series", path + ".top_series", report, "array");
  if (top) {
    if (top.length === 0) report.add("E-CARDINALITY", path + ".top_series", "measured cardinality needs at least one metric count");
    top.forEach((row, index) => {
      const rowPath = `${path}.top_series[${index}]`;
      if (!isObject(row)) {
        report.add("E-SCHEMA", rowPath, "expected an object");
        return;
      }
      checkString(row.metric, rowPath + ".metric", report, { min: 3 });
      checkNumber(row.series, rowPath + ".series", report, { min: 0, integer: true });
    });
  }
}

function validateRetention(retention, path, report, sourceById, slos) {
  if (!isObject(retention)) {
    report.add("E-SCHEMA", path, "record the monitoring retention window");
    return;
  }
  const windowDays = checkNumber(retention.window_days, path + ".window_days", report, { min: 1 });
  checkSourceRef(retention.source_id, path + ".source_id", report, sourceById);
  const windows = (Array.isArray(slos) ? slos : [])
    .filter(isObject)
    .map((slo) => (isNumber(slo.window_days) ? slo.window_days : 0));
  const longest = windows.length > 0 ? Math.max(...windows) : 0;
  if (windowDays !== null && longest > 0 && windowDays < longest) {
    report.add("E-RETENTION", path + ".window_days", `retention ${windowDays}d is shorter than the longest SLO window ${longest}d`);
  }
}

function validateDependencies(dependencies, path, report, sourceById, record) {
  uniqueIds(dependencies, path, report);
  for (let index = 0; index < dependencies.length; index += 1) {
    const dependency = dependencies[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(dependency)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    checkString(dependency.name, itemPath + ".name", report, { min: 2 });
    checkString(dependency.call_site, itemPath + ".call_site", report, { min: 5 });
    if (typeof dependency.user_facing !== "boolean") {
      report.add("E-SCHEMA", itemPath + ".user_facing", "expected true or false");
    }
    checkSourceRef(dependency.source_id, itemPath + ".source_id", report, sourceById);
    const timeout = checkNumber(dependency.timeout_ms, itemPath + ".timeout_ms", report, { min: 1 });
    const deadline = checkNumber(dependency.deadline_ms, itemPath + ".deadline_ms", report, { min: 1 });
    const retry = requireField(dependency, "retry", itemPath + ".retry", report, "object");
    let attempts = null;
    let backoff = [];
    if (retry) {
      attempts = checkNumber(retry.max_attempts, itemPath + ".retry.max_attempts", report, { min: 1, integer: true });
      const backoffList = requireField(retry, "backoff_ms", itemPath + ".retry.backoff_ms", report, "array");
      if (backoffList) {
        backoff = backoffList.map((value, backoffIndex) => {
          return checkNumber(value, `${itemPath}.retry.backoff_ms[${backoffIndex}]`, report, { min: 0 });
        }).filter((value) => value !== null);
        if (backoff.length !== backoffList.length || (attempts !== null && attempts > 1 && backoff.length < attempts - 1)) {
          report.add("E-BACKOFF", itemPath + ".retry.backoff_ms", `record a delay for each of the ${Math.max(0, (attempts ?? 1) - 1)} retries`);
        }
      }
    }
    if (typeof dependency.idempotent !== "boolean") {
      report.add("E-SCHEMA", itemPath + ".idempotent", "expected true or false");
    } else if (attempts !== null && attempts > 1 && !dependency.idempotent) {
      report.add("E-RETRY-NONIDEMPOTENT", itemPath + ".retry", "retrying a non-idempotent call duplicates the side effect");
    }
    checkEnum(dependency.containment, itemPath + ".containment", report, CONTAINMENTS);
    if (attempts !== null && attempts > 1 && dependency.containment === "none") {
      report.add("E-CONTAINMENT", itemPath + ".containment", "retries need a named containment (breaker, bulkhead, queue or rate limit)");
    }
    if (timeout !== null && deadline !== null && attempts !== null) {
      const worstCase = attempts * timeout + backoff.slice(0, Math.max(0, attempts - 1)).reduce((sum, value) => sum + value, 0);
      if (worstCase > deadline) {
        report.add("E-DEADLINE", itemPath + ".retry", `worst-case ${worstCase}ms (${attempts} x ${timeout}ms + backoff) exceeds the caller deadline ${deadline}ms`);
      }
    }
    if (dependency.degraded_mode === null || dependency.degraded_mode === undefined) {
      if (dependency.user_facing === true) {
        report.add("E-DEGRADED-MISSING", itemPath + ".degraded_mode", "a user-facing dependency needs a degraded mode");
      }
    } else {
      validateDegradedMode(dependency, itemPath + ".degraded_mode", report, record);
    }
  }
}

function validateDegradedMode(dependency, path, report, record) {
  if (!isObject(dependency.degraded_mode)) {
    report.add("E-SCHEMA", path, "expected an object");
    return;
  }
  const behaviour = checkString(dependency.degraded_mode.behaviour, path + ".behaviour", report, { min: 10 });
  if (behaviour && /^(return(s)? (an )?(error|500)|fail|unavailable|none)$/i.test(behaviour.trim())) {
    report.add("E-DEGRADED-MISSING", path + ".behaviour", "a degraded mode names what the user sees, not that the call fails");
  }
  const verifiedAt = dependency.degraded_mode.verified_at;
  if (verifiedAt !== null && verifiedAt !== undefined) {
    checkDate(verifiedAt, path + ".verified_at", report);
  } else if (isText(dependency.name)) {
    requireRisk(record, `degraded-mode-unverified:${dependency.name}`, path, report, "an unverified degraded mode must be named in the risk register");
  }
}

function validateIncidents(incidents, path, report, sourceById, record, repo) {
  uniqueIds(incidents, path, report);
  let closed = 0;
  let open = 0;
  let overdue = 0;
  for (let index = 0; index < incidents.length; index += 1) {
    const incident = incidents[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(incident)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    checkString(incident.id, itemPath + ".id", report);
    const opened = checkDate(incident.opened_at, itemPath + ".opened_at", report);
    const detected = checkDate(incident.detected_at, itemPath + ".detected_at", report);
    const resolved = checkDate(incident.resolved_at, itemPath + ".resolved_at", report);
    if (opened && detected && detected < opened) report.add("E-INCIDENT-DATE", itemPath + ".detected_at", "detected before the incident opened");
    if (opened && resolved && resolved < opened) report.add("E-INCIDENT-DATE", itemPath + ".resolved_at", "resolved before the incident opened");
    if (detected && resolved && resolved < detected) report.add("E-INCIDENT-DATE", itemPath + ".resolved_at", "resolved before it was detected");
    checkString(incident.trigger, itemPath + ".trigger", report, { min: 12 });
    const causes = requireField(incident, "contributing_causes", itemPath + ".contributing_causes", report, "array");
    if (causes) {
      if (causes.length === 0) report.add("E-BLAME", itemPath + ".contributing_causes", "name systemic contributing causes, not only a trigger");
      causes.forEach((cause, causeIndex) => checkString(cause, `${itemPath}.contributing_causes[${causeIndex}]`, report, { min: 8 }));
      if (causes.length > 0 && causes.every((cause) => isText(cause) && BLAME.test(cause))) {
        report.add("E-BLAME", itemPath + ".contributing_causes", "every cause blames a person; name the systemic factor");
      }
    }
    if (incident.postmortem_ref !== null && incident.postmortem_ref !== undefined) {
      if (isText(incident.postmortem_ref) && /^https?:\/\//i.test(incident.postmortem_ref)) {
        // A URL postmortem cannot be checked offline; the source status carries that label.
      } else {
        const full = resolveInsideRepo(repo, incident.postmortem_ref);
        if (!full) {
          report.add("E-POSTMORTEM", itemPath + ".postmortem_ref", "postmortem reference resolves outside the repo");
        } else if (!existsSync(full) || !statSync(full).isFile()) {
          report.add("E-POSTMORTEM", itemPath + ".postmortem_ref", `postmortem "${incident.postmortem_ref}" does not exist under the repo`);
        }
      }
    }
    checkSourceRef(incident.source_id, itemPath + ".source_id", report, sourceById);
    const actions = requireField(incident, "action_items", itemPath + ".action_items", report, "array");
    if (actions) {
      if (actions.length === 0) {
        report.add("E-INCIDENT-ACTION", itemPath + ".action_items", "an incident review with no action item is not a review");
      }
      const actionIds = new Set();
      for (let actionIndex = 0; actionIndex < actions.length; actionIndex += 1) {
        const action = actions[actionIndex];
        const actionPath = `${itemPath}.action_items[${actionIndex}]`;
        if (!isObject(action)) {
          report.add("E-SCHEMA", actionPath, "expected an object");
          continue;
        }
        const actionId = checkString(action.id, actionPath + ".id", report, { min: 1 });
        if (actionId && actionIds.has(actionId)) report.add("E-DUPLICATE-ID", actionPath + ".id", `duplicate action id "${actionId}"`);
        if (actionId) actionIds.add(actionId);
        checkString(action.action, actionPath + ".action", report, { min: 10 });
        const owner = checkString(action.owner, actionPath + ".owner", report, { min: 2 });
        if (owner && SENTINEL_OWNER.test(owner)) {
          report.add("E-ACTION-OWNER", actionPath + ".owner", "an action item needs a named owner, not a team placeholder");
        }
        checkDate(action.due_on, actionPath + ".due_on", report);
        checkString(action.tracking, actionPath + ".tracking", report, { min: 3 });
        const status = checkEnum(action.status, actionPath + ".status", report, ACTION_STATES);
        if (status === "closed") {
          closed += 1;
          const closedAt = checkDate(action.closed_at, actionPath + ".closed_at", report);
          checkString(action.verification, actionPath + ".verification", report, { min: 12 });
          if (closedAt && opened && closedAt < opened) report.add("E-INCIDENT-DATE", actionPath + ".closed_at", "closed before the incident opened");
        } else if (status === "open") {
          open += 1;
          if (isIsoDate(action.due_on) && isIsoDate(record.reviewed_at) && action.due_on < record.reviewed_at) overdue += 1;
        }
      }
    }
  }
  return { closed, open, overdue };
}

function validateItemMetrics(metrics, path, report, computed) {
  if (!isObject(metrics)) {
    report.add("E-SCHEMA", path, "compute the closure metrics");
    return;
  }
  checkNumber(metrics.window_days, path + ".window_days", report, { min: 1 });
  const closed = checkNumber(metrics.closed_actions, path + ".closed_actions", report, { min: 0, integer: true });
  const open = checkNumber(metrics.open_actions, path + ".open_actions", report, { min: 0, integer: true });
  const overdue = checkNumber(metrics.overdue_actions, path + ".overdue_actions", report, { min: 0, integer: true });
  if (closed !== null && closed !== computed.closed) report.add("E-METRICS", path + ".closed_actions", `declared ${closed} but incidents[] has ${computed.closed}`);
  if (open !== null && open !== computed.open) report.add("E-METRICS", path + ".open_actions", `declared ${open} but incidents[] has ${computed.open}`);
  if (overdue !== null && overdue !== computed.overdue) report.add("E-METRICS", path + ".overdue_actions", `declared ${overdue} but incidents[] has ${computed.overdue} past due`);
}

function validateDrills(drills, path, report, alertIds, sourceById) {
  if (!Array.isArray(drills)) {
    report.add("E-SCHEMA", path, "drills must be an array");
    return [];
  }
  const paged = [];
  for (let index = 0; index < drills.length; index += 1) {
    const drill = drills[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(drill)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    checkDate(drill.at, itemPath + ".at", report);
    if (!isText(drill.alert_id) || !alertIds.has(drill.alert_id)) {
      report.add("E-DRILL", itemPath + ".alert_id", "a drill names an alert that exists in alerting.alerts[]");
    }
    const outcome = checkEnum(drill.outcome, itemPath + ".outcome", report, DRILL_OUTCOMES);
    const seconds = checkNumber(drill.time_to_page_seconds, itemPath + ".time_to_page_seconds", report, { min: 0, integer: true });
    checkSourceRef(drill.source_id, itemPath + ".source_id", report, sourceById);
    if (outcome === "paged" && seconds !== null && seconds > 0) paged.push(drill);
  }
  return paged;
}

function validateRisks(risks, path, report) {
  if (!Array.isArray(risks)) {
    report.add("E-SCHEMA", path, "carried_risks must be an array");
    return;
  }
  const codes = new Set();
  for (let index = 0; index < risks.length; index += 1) {
    const risk = risks[index];
    const itemPath = `${path}[${index}]`;
    if (!isObject(risk)) {
      report.add("E-SCHEMA", itemPath, "expected an object");
      continue;
    }
    const code = checkString(risk.code, itemPath + ".code", report, { min: 3 });
    if (code && codes.has(code)) report.add("E-DUPLICATE-ID", itemPath + ".code", `duplicate risk code "${code}"`);
    if (code) codes.add(code);
    checkString(risk.detail, itemPath + ".detail", report, { min: 10 });
    const owner = checkString(risk.owner, itemPath + ".owner", report, { min: 2 });
    if (owner && SENTINEL_OWNER.test(owner)) report.add("E-ACTION-OWNER", itemPath + ".owner", "a risk needs a named owner");
    checkDate(risk.review_on, itemPath + ".review_on", report);
    if (typeof risk.blocking !== "boolean") report.add("E-SCHEMA", itemPath + ".blocking", "expected true or false");
  }
}

function scanPlaceholders(value, path, report) {
  if (typeof value === "string") {
    if (PLACEHOLDER.test(value.trim())) report.add("E-PLACEHOLDER", path, `unfilled value "${value}"`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => scanPlaceholders(item, `${path}[${index}]`, report));
    return;
  }
  if (isObject(value)) {
    for (const [key, child] of Object.entries(value)) {
      scanPlaceholders(child, path ? `${path}.${key}` : key, report);
    }
  }
}

function validateVerdict(record, report, state) {
  const verdict = record.verdict;
  if (!VERDICTS.includes(verdict)) {
    report.add("E-SCHEMA", "verdict", `expected one of: ${VERDICTS.join(", ")}`);
    return;
  }
  const risks = Array.isArray(record.carried_risks) ? record.carried_risks : [];
  const blocking = risks.some((risk) => isObject(risk) && risk.blocking === true);
  const unexecuted = state.sources.some((source) => isObject(source) && source.status !== "PASSED");
  const anyRisk = risks.length > 0;
  if (verdict === "PASS") {
    if (anyRisk) report.add("E-VERDICT-PASS", "verdict", "PASS cannot carry risks; use CONDITIONAL or FAIL");
    if (unexecuted) report.add("E-VERDICT-PASS", "verdict", "PASS cannot rest on a PLANNED or UNAVAILABLE source");
    if (state.traceStatus !== "PASSED") report.add("E-VERDICT-PASS", "telemetry.trace.status", "PASS requires an executed trace check");
    if (state.logStatus !== "PASSED") report.add("E-VERDICT-PASS", "telemetry.log_correlation.status", "PASS requires a correlated log line");
    if (state.pageLoadMeasured !== true) report.add("E-VERDICT-PASS", "alerting.page_load.measured", "PASS requires a measured page load");
    if (state.cardinalityMeasured !== true) report.add("E-VERDICT-PASS", "cardinality.measured", "PASS requires measured cardinality");
    if (state.pagedDrills === 0) report.add("E-VERDICT-PASS", "drills", "PASS requires at least one alert drill that paged");
    if (state.overdueActions > 0) report.add("E-VERDICT-PASS", "incident_metrics.overdue_actions", "PASS cannot carry overdue action items");
    if (state.slosExhausted > 0) report.add("E-VERDICT-PASS", "slos", "PASS cannot carry an exhausted error budget");
  } else if (verdict === "CONDITIONAL") {
    if (!anyRisk && !unexecuted) {
      report.add("E-VERDICT-CONDITIONAL", "verdict", "CONDITIONAL needs a risk or an unexecuted check; otherwise it is PASS or FAIL");
    }
    if (blocking) report.add("E-VERDICT-CONDITIONAL", "verdict", "a blocking risk is verdict FAIL, not CONDITIONAL");
  } else if (verdict === "FAIL" && !blocking) {
    report.add("E-VERDICT-FAIL", "verdict", "FAIL needs at least one carried risk with blocking=true");
  }
}

function validateRecord(record, options) {
  const report = new Report();
  const repo = options.repo || ".";

  if (!isObject(record)) {
    report.add("E-SCHEMA", "$", "the record must be a JSON object");
    return report.findings;
  }
  if (record.schema_version !== "1") report.add("E-SCHEMA", "schema_version", "expected the string \"1\"");
  checkString(record.service, "service", report, { min: 2 });
  checkDate(record.reviewed_at, "reviewed_at", report);

  const coverage = requireField(record, "coverage", "coverage", report, "object");
  const coverageState = coverage ? validateCoverage(coverage, "coverage", report) : { asyncWork: false };

  const risks = requireField(record, "carried_risks", "carried_risks", report, "array");
  if (risks) validateRisks(risks, "carried_risks", report);

  const sources = requireField(record, "sources", "sources", report, "array");
  const sourceState = sources ? validateSources(sources, "sources", report) : { byId: new Map() };
  if (sources) validateSourceFiles(sources, "sources", repo, report);

  const slis = requireField(record, "slis", "slis", report, "array");
  const sliState = slis ? validateSlis(slis, "slis", report, sourceState.byId) : { ids: new Set(), asyncCount: 0 };
  if (slis && slis.length === 0) report.add("E-SLI", "slis", "record at least one SLI");
  if (coverageState.asyncWork && sliState.asyncCount === 0) {
    report.add("E-ASYNC-COVERAGE", "slis", "coverage.async_work is true but no SLI has async=true");
  }

  const slos = requireField(record, "slos", "slos", report, "array");
  let sloState = new Set();
  let exhausted = 0;
  if (slos) {
    sloState = validateSlos(slos, "slos", report, sourceState.byId, sliState.ids, record);
    for (const slo of slos) {
      const consumed = isObject(slo) ? budgetConsumed(slo) : null;
      if (consumed !== null && consumed > 1) exhausted += 1;
    }
    for (const sli of slis || []) {
      if (isObject(sli) && isText(sli.id) && !(slos || []).some((slo) => isObject(slo) && slo.sli_id === sli.id)) {
        report.add("E-SLI-WITHOUT-SLO", "slis", `SLI "${sli.id}" has no SLO; an SLI with no target is instrumentation, not a review`);
      }
    }
  }

  const retention = requireField(record, "retention", "retention", report, "object");
  if (retention) validateRetention(retention, "retention", report, sourceState.byId, slos || []);

  const alerting = requireField(record, "alerting", "alerting", report, "object");
  let alertState = { ids: new Set(), slosAlerted: new Set() };
  if (alerting) {
    const pageLoad = requireField(alerting, "page_load", "alerting.page_load", report, "object");
    if (pageLoad) validatePageLoad(pageLoad, "alerting.page_load", report, sourceState.byId, record);
    alertState = validateAlerts(alerting, "alerting", report, repo, record, sloState, sourceState.byId);
    for (const slo of slos || []) {
      if (isObject(slo) && isText(slo.id) && !alertState.slosAlerted.has(slo.id)) {
        report.add("E-SLO-UNALERTED", "slos", `SLO "${slo.id}" has no alert; a target with no notification is a dashboard decoration`);
      }
    }
  }

  const telemetry = requireField(record, "telemetry", "telemetry", report, "object");
  if (telemetry) validateTelemetry(telemetry, "telemetry", report, sourceState.byId, record);
  const dashboards = requireField(record, "dashboards", "dashboards", report, "array");
  if (dashboards) validateDashboards(dashboards, "dashboards", report, sourceState.byId);

  const cardinality = requireField(record, "cardinality", "cardinality", report, "object");
  if (cardinality) validateCardinality(cardinality, "cardinality", report, sourceState.byId, record);

  const dependencies = requireField(record, "dependencies", "dependencies", report, "array");
  if (dependencies) {
    validateDependencies(dependencies, "dependencies", report, sourceState.byId, record);
    if (dependencies.length === 0) {
      requireRisk(record, "no-outbound-dependencies", "dependencies", report, "a service with no outbound dependency must say so rather than omit the section");
    }
  }

  const incidents = requireField(record, "incidents", "incidents", report, "array");
  const computed = incidents
    ? validateIncidents(incidents, "incidents", report, sourceState.byId, record, repo)
    : { closed: 0, open: 0, overdue: 0 };
  const metrics = requireField(record, "incident_metrics", "incident_metrics", report, "object");
  if (metrics) validateItemMetrics(metrics, "incident_metrics", report, computed);

  const drills = requireField(record, "drills", "drills", report, "array");
  const pagedDrills = drills ? validateDrills(drills, "drills", report, alertState.ids, sourceState.byId) : [];
  if (drills && alertsHavePage(record) && pagedDrills.length === 0) {
    requireRisk(record, "drill-missing", "drills", report, "at least one page alert has never been shown to fire");
  }

  const traceStatus = isObject(telemetry?.trace) ? telemetry.trace.status : null;
  const logStatus = isObject(telemetry?.log_correlation) ? telemetry.log_correlation.status : null;
  validateVerdict(record, report, {
    sources: sources || [],
    traceStatus,
    logStatus,
    pageLoadMeasured: alerting?.page_load?.measured,
    cardinalityMeasured: cardinality?.measured,
    pagedDrills: pagedDrills.length,
    overdueActions: computed.overdue,
    slosExhausted: exhausted,
  });

  if (options.signoff) {
    for (let index = 0; index < (sources || []).length; index += 1) {
      const source = sources[index];
      if (isObject(source) && source.status !== "PASSED") {
        report.add("E-SIGNOFF", `sources[${index}].status`, "sign-off refuses a source that is not PASSED");
      }
    }
  }

  scanPlaceholders(record, "$", report);
  return report.findings;
}

function alertsHavePage(record) {
  const alerts = record.alerting?.alerts;
  return Array.isArray(alerts) && alerts.some((alert) => isObject(alert) && alert.severity === "page");
}

// ---- CLI -------------------------------------------------------------------

function usage() {
  console.error("usage: node check-reliability-record.mjs <RELIABILITY-RECORD.json> [--repo <dir>] [--signoff] [--json]");
  console.error("       node check-reliability-record.mjs --self-test");
}

function parseArgs(argv) {
  const options = { recordPath: null, repo: process.cwd(), signoff: false, json: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--repo") {
      const value = argv[index + 1];
      if (!value) return null;
      options.repo = resolve(value);
      index += 1;
    } else if (arg === "--signoff") {
      options.signoff = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (arg.startsWith("--")) {
      return null;
    } else if (!options.recordPath) {
      options.recordPath = resolve(arg);
    } else {
      return null;
    }
  }
  return options;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, "utf8"));
}

function printFindings(findings, record, options) {
  if (options.json) {
    console.log(JSON.stringify({ accepted: findings.length === 0, findings }, null, 2));
    return;
  }
  for (const finding of findings) {
    console.log(`${finding.code}  ${finding.path}  ${finding.message}`);
  }
  if (findings.length === 0) {
    const counts = {
      slis: Array.isArray(record.slis) ? record.slis.length : 0,
      slos: Array.isArray(record.slos) ? record.slos.length : 0,
      alerts: Array.isArray(record.alerting?.alerts) ? record.alerting.alerts.length : 0,
      incidents: Array.isArray(record.incidents) ? record.incidents.length : 0,
    };
    const service = isObject(record) && isText(record.service) ? record.service : "<unknown>";
    console.log(
      `ACCEPTED: ${service} (${record.verdict}) - ${counts.slis} SLIs, ${counts.slos} SLOs, ${counts.alerts} alerts, ${counts.incidents} incidents, 0 findings`,
    );
  } else {
    console.log(`REFUSED: ${findings.length} finding(s)`);
  }
}

function runSelfTest() {
  const base = readJson(join(FIXTURE_DIR, "pass.json"));
  const repo = join(FIXTURE_DIR, "repo");
  const cases = [
    { name: "pass", fixture: "pass.json", expect: [] },
    { name: "pass-signoff", fixture: "pass.json", signoff: true, expect: [] },
    { name: "draft-unavailable", fixture: "pass-conditional.json", expect: [] },
    { name: "draft-signoff-refused", fixture: "pass-conditional.json", signoff: true, expect: ["E-SIGNOFF"] },
    { name: "fail-slo-no-sli", fixture: "fail-slo-no-sli.json", expect: ["E-SLO-NO-SLI"] },
    { name: "fail-alert-no-runbook", fixture: "fail-alert-no-runbook.json", expect: ["E-ALERT-RUNBOOK"] },
    { name: "fail-budget-arithmetic", fixture: "fail-budget-arithmetic.json", expect: ["E-BUDGET-ARITH"] },
    { name: "fail-incident-no-action", fixture: "fail-incident-no-action.json", expect: ["E-INCIDENT-ACTION"] },
    { name: "template-scaffold", template: true, expect: ["E-PLACEHOLDER"] },
    { name: "retry-non-idempotent", mutate: (record) => { mutateDependency(record, "payments-gateway", (dep) => { dep.idempotent = false; }); }, expect: ["E-RETRY-NONIDEMPOTENT"] },
    { name: "retry-outlives-deadline", mutate: (record) => { mutateDependency(record, "payments-gateway", (dep) => { dep.retry.max_attempts = 3; dep.retry.backoff_ms = [200, 400]; }); }, expect: ["E-DEADLINE"] },
    { name: "cause-page-without-proof", mutate: (record) => { mutateAlert(record, "checkout-cpu-saturation", (alert) => { alert.severity = "page"; }); }, expect: ["E-CAUSE-PAGE"] },
    { name: "budget-overrun", mutate: (record) => { record.slos[0].observed_bad_minutes = 55; }, expect: ["E-BUDGET-EXHAUSTED", "E-VERDICT-PASS"] },
    { name: "budget-overrun-risk-recorded", mutate: (record) => {
      record.slos[0].observed_bad_minutes = 55;
      record.verdict = "CONDITIONAL";
      record.carried_risks = [
        {
          code: "budget-exhausted:checkout-availability-28d",
          detail: "checkout availability burned 55 of 40.32 allowed minutes in the 28-day window",
          owner: "maria-chen",
          review_on: "2026-12-20",
          blocking: false,
        },
      ];
    }, expect: [] },
    { name: "degraded-mode-missing", mutate: (record) => { mutateDependency(record, "payments-gateway", (dep) => { dep.degraded_mode = null; }); }, expect: ["E-DEGRADED-MISSING"] },
    { name: "metrics-mismatch", mutate: (record) => { record.incident_metrics.closed_actions = 2; }, expect: ["E-METRICS"] },
    { name: "runbook-placeholder", mutate: (record) => { mutateAlert(record, "checkout-availability-fast-burn", (alert) => { alert.runbook.path = "runbooks/bad-placeholder.md"; }); }, expect: ["E-RUNBOOK-ESCALATION", "E-RUNBOOK-COMMANDS", "E-RUNBOOK-PLACEHOLDER"] },
    { name: "no-dependencies-omitted", mutate: (record) => { record.dependencies = []; }, expect: ["E-RISK-MISSING"] },
    { name: "action-owner-placeholder", mutate: (record) => { record.incidents[0].action_items[1].owner = "team"; }, expect: ["E-ACTION-OWNER"] },
    { name: "runbook-missing", mutate: (record) => { mutateAlert(record, "checkout-availability-fast-burn", (alert) => { alert.runbook.path = "runbooks/missing.md"; }); }, expect: ["E-RUNBOOK-MISSING"] },
    { name: "sampling-drops-errors", mutate: (record) => { record.telemetry.sampling.error_samples_retained = false; }, expect: ["E-RISK-MISSING"] },
    { name: "unfireable-alert", mutate: (record) => { mutateAlert(record, "checkout-availability-fast-burn", (alert) => { alert.verified.series = "missing"; }); }, expect: ["E-RISK-MISSING"] },
    { name: "retention-short", mutate: (record) => { record.retention.window_days = 7; }, expect: ["E-RETENTION"] },
    { name: "conditional-without-cause", mutate: (record) => { record.verdict = "CONDITIONAL"; }, expect: ["E-VERDICT-CONDITIONAL"] },
    { name: "placeholder-owner", mutate: (record) => { record.slos[0].policy.owner = "<owner>"; }, expect: ["E-PLACEHOLDER"] },
  ];
  let failures = 0;
  for (const testCase of cases) {
    let record;
    if (testCase.fixture) {
      record = readJson(join(FIXTURE_DIR, testCase.fixture));
    } else if (testCase.template) {
      record = readJson(TEMPLATE_PATH);
    } else {
      record = structuredClone(base);
      testCase.mutate(record);
    }
    const findings = validateRecord(record, { repo, signoff: testCase.signoff === true });
    const codes = findings.map((finding) => finding.code);
    const ok = testCase.expect.length === 0 ? findings.length === 0 : testCase.expect.every((code) => codes.includes(code));
    const shown = codes.length > 8 ? `${codes.slice(0, 8).join(",")},+${codes.length - 8}` : codes.join(",") || "-";
    console.log(`${ok ? "ok  " : "FAIL"}  ${testCase.name}  codes=${shown}`);
    if (!ok) failures += 1;
  }
  console.log(`${cases.length - failures}/${cases.length} cases behaved as declared`);
  return failures === 0 ? EXIT_ACCEPTED : EXIT_REFUSED;
}

function mutateDependency(record, name, mutate) {
  const dependency = record.dependencies.find((item) => item.name === name);
  if (!dependency) throw new Error(`missing dependency fixture: ${name}`);
  mutate(dependency);
}

function mutateAlert(record, id, mutate) {
  const alert = record.alerting.alerts.find((item) => item.id === id);
  if (!alert) throw new Error(`missing alert fixture: ${id}`);
  mutate(alert);
}

function main(argv) {
  if (argv.includes("--self-test")) {
    process.exitCode = runSelfTest();
    return;
  }
  const options = parseArgs(argv);
  if (!options || !options.recordPath) {
    usage();
    process.exitCode = EXIT_USAGE;
    return;
  }
  let record;
  try {
    record = readJson(options.recordPath);
  } catch (error) {
    console.error(`ERROR: cannot read JSON from ${options.recordPath}: ${error.message}`);
    process.exitCode = EXIT_USAGE;
    return;
  }
  const findings = validateRecord(record, options);
  printFindings(findings, record, options);
  process.exitCode = findings.length === 0 ? EXIT_ACCEPTED : EXIT_REFUSED;
}

main(process.argv.slice(2));
