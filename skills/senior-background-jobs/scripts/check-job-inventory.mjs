#!/usr/bin/env node
/**
 * check-job-inventory.mjs - Class B artifact gate for the senior-background-jobs skill.
 *
 * Validates JOB-INVENTORY.json: schema, required fields, sourcing, internal
 * consistency, and evidence status. No dependencies. Node >= 18.
 *
 * Exit codes:
 *   0  inventory accepted (draft mode: UNAVAILABLE checks allowed, reported as WARN)
 *   1  inventory refused (one or more findings, printed with an error code each)
 *   2  usage or IO error (bad arguments, unreadable file, invalid JSON)
 *
 * Usage:
 *   node check-job-inventory.mjs JOB-INVENTORY.json
 *   node check-job-inventory.mjs JOB-INVENTORY.json --repo . --signoff
 *   node check-job-inventory.mjs --self-test
 *
 * Flags:
 *   --repo <root>   resolve jobs[].file against this Laravel project root and
 *                   verify the file exists, the line is in range, and the class
 *                   name appears in the file. Without it, sourcing is unverified.
 *   --signoff       refuse any required check that is not PASSED. This is the
 *                   only mode that may be reported as sign-off.
 *   --self-test     run every fixture and assert its expected exit code.
 *   --json          machine-readable findings on stdout.
 */

import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { resolve, dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Enumerations - every legal value lives here, nowhere else.
// ---------------------------------------------------------------------------

const JOB_KIND = ["job", "listener", "notification", "broadcast", "command", "scheduled-task", "batch-member"];
const SIDE_EFFECT = ["money", "email", "webhook", "file", "external_api", "state_write", "none"];
const IDEMPOTENCY = ["unique_index", "first_or_create", "update_or_create", "lock", "cache_lock", "none"];
const UNIQUENESS = ["should_be_unique", "without_overlapping", "rate_limited", "none"];
const FAILURE_ACTION = ["retry", "fail_fast", "dead_letter", "alert", "drop"];
const STATUS = ["PASSED", "PLANNED", "UNAVAILABLE", "FAILED"];
const COVERAGE_MODE = ["repo", "subsystem", "feature"];

/** Mechanisms a money side effect may retry under. A cache lock is not one of them:
 *  it expires, and an expired lock on a charge is a duplicate charge. */
const MONEY_SAFE = ["unique_index", "first_or_create", "update_or_create", "lock"];

/** Mechanisms that stop a scheduled task overlapping itself. */
const CRON_SAFE = ["without_overlapping", "should_be_unique"];

/** Checks the whole inventory must carry, at the root. */
const ROOT_CHECKS = [
  "C-DISPATCH", "C-CONN", "C-AFTER-COMMIT", "C-RETRY-SHAPE", "C-PERMANENT",
  "C-FAILED-DRAIN", "C-SCHEDULE", "C-RESTART", "C-PAYLOAD", "C-QUEUE-HEALTH", "C-REDIS-LOSS",
];

/** Checks every job row must carry, before the conditional ones. */
const JOB_CHECKS = ["C-WORKER"];

const TODO_TOKENS = new Set(["todo", "tbd", "tba", "unknown", "fixme", "xxx", "???", "n/a", "na", "none-known", "-"]);

// ---------------------------------------------------------------------------
// Primitive predicates
// ---------------------------------------------------------------------------

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isPosInt = (v) => typeof v === "number" && Number.isInteger(v) && v >= 1;
const isInt = (v) => typeof v === "number" && Number.isInteger(v);
const isText = (v) => typeof v === "string" && v.trim().length > 0;
const isTodo = (v) => typeof v === "string" && TODO_TOKENS.has(v.trim().toLowerCase());

/** A string that must carry a real value: present, non-blank, not a TODO sentinel. */
function lacksText(v) {
  if (!isText(v)) return true;
  return isTodo(v);
}

function onlyKeys(obj, allowed, where, out) {
  for (const key of Object.keys(obj)) {
    if (!allowed.includes(key)) {
      out.push({ code: "E-SCHEMA", where: `${where}.${key}`, message: `unknown field "${key}" - legal fields here: ${allowed.join(", ")}` });
    }
  }
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

function validate(doc, opts) {
  const errors = [];
  const warnings = [];
  const push = (code, where, message) => errors.push({ code, where, message });

  if (!isObj(doc)) {
    push("E-SCHEMA", "$", "the inventory must be a JSON object");
    return { errors, warnings };
  }

  onlyKeys(doc, ["audit", "jobs"], "$", errors);

  // -- root -----------------------------------------------------------------
  if (!isObj(doc.audit)) push("E-SCHEMA", "audit", "audit is required and must be an object");
  if (!Array.isArray(doc.jobs) || doc.jobs.length === 0) {
    push("E-SCHEMA", "jobs", "jobs is required and must be a non-empty array - an inventory with no jobs proves nothing");
  }
  if (errors.length) return { errors, warnings };

  const audit = doc.audit;
  onlyKeys(audit, ["repo", "date", "stack", "coverage", "connections", "failed_jobs_policy", "schedule", "redeploy", "checks"], "audit", errors);

  for (const key of ["repo", "date", "stack"]) {
    if (lacksText(audit[key])) push("E-TODO", `audit.${key}`, `"${key}" is missing, blank, or a TODO sentinel`);
  }
  if (isText(audit.date) && !/^\d{4}-\d{2}-\d{2}$/.test(audit.date.trim())) {
    push("E-SCHEMA", "audit.date", `"${audit.date}" is not an ISO-8601 calendar date (YYYY-MM-DD)`);
  }

  const connections = validateConnections(audit, push, errors);
  validateCoverage(audit, doc, push, errors);
  validateFailedJobsPolicy(audit, push, errors);
  validateSchedule(audit, push, errors);
  validateRedeploy(audit, push, errors);
  validateChecks(audit.checks, "audit.checks", ROOT_CHECKS, null, opts, push, errors);

  // -- jobs -----------------------------------------------------------------
  const seenClass = new Map();
  const classes = [];

  doc.jobs.forEach((job, i) => {
    const where = `jobs[${i}]`;
    if (!isObj(job)) {
      push("E-SCHEMA", where, "each job must be an object");
      return;
    }
    onlyKeys(
      job,
      ["class", "file", "line", "kind", "queue", "timeout", "tries", "backoff", "side_effect",
       "idempotency", "uniqueness", "failure_action", "failure_handler", "owner", "evidence"],
      where, errors,
    );

    const cls = isText(job.class) ? job.class.trim() : null;
    if (!cls) {
      push("E-TODO", `${where}.class`, "class is required");
    } else {
      if (seenClass.has(cls)) push("E-DUPLICATE", `${where}.class`, `"${cls}" already appears at jobs[${seenClass.get(cls)}]`);
      else seenClass.set(cls, i);
      classes.push(cls);
    }
    validateSource(job, where, opts, push);

    if (!JOB_KIND.includes(job.kind)) {
      push("E-SCHEMA", `${where}.kind`, `kind must be one of: ${JOB_KIND.join(", ")}`);
    }

    validateQueue(job, where, connections, push);

    // timeout
    if (!isPosInt(job.timeout)) {
      push("E-NO-TIMEOUT", `${where}.timeout`, "a job with no positive integer timeout is refused: an unbounded job outlives its worker and is re-run by retry_after");
    }

    // tries / backoff
    if (!isPosInt(job.tries)) {
      push("E-SCHEMA", `${where}.tries`, "tries must be a positive integer (1 = no retry)");
    } else if (job.tries === 1) {
      if (job.backoff !== null) {
        push("E-SCHEMA", `${where}.backoff`, "backoff must be null when tries is 1 - there is no gap to wait");
      }
    } else if (isPosInt(job.backoff)) {
      // single backoff applies to every attempt
    } else if (Array.isArray(job.backoff) && job.backoff.length > 0 && job.backoff.every(isPosInt)) {
      // per-attempt array
    } else {
      push("E-BACKOFF", `${where}.backoff`, `tries is ${job.tries} but backoff is ${JSON.stringify(job.backoff)} - a retrying job must declare a positive integer or a non-empty array of positive integers`);
    }

    // retry_after vs timeout, per connection
    const conn = connectionOf(job.queue);
    const retryAfter = connections.get(conn);
    if (isPosInt(job.timeout) && isPosInt(retryAfter) && job.timeout >= retryAfter) {
      push("E-RETRY-AFTER", `${where}.timeout`, `timeout ${job.timeout} >= connection "${conn}" retry_after ${retryAfter} - the job is re-reserved and started a second time while the first copy still runs; that is a duplicate, not a retry`);
    }

    // side effect + idempotency
    if (!SIDE_EFFECT.includes(job.side_effect)) {
      push("E-SCHEMA", `${where}.side_effect`, `side_effect must be one of: ${SIDE_EFFECT.join(", ")}`);
    }
    validateIdempotency(job, where, push, errors);
    validateUniqueness(job, where, push, errors);
    validateFailurePath(job, where, push);

    if (!isText(job.owner)) {
      push("E-NO-OWNER", `${where}.owner`, "every async unit needs a named owner - nobody draining failed_jobs is how work rots");
    } else if (isTodo(job.owner)) {
      push("E-TODO", `${where}.owner`, `owner is still the placeholder "${job.owner}" - name the person or team that drains it`);
    }

    validateChecks(job.evidence, `${where}.evidence`, JOB_CHECKS, job, opts, push, errors);
  });

  return { errors, warnings: [...warnings, ...coverageWarnings(doc, classes, opts)] };
}

function connectionOf(queue) {
  if (!isText(queue)) return null;
  const idx = queue.indexOf(":");
  return idx === -1 ? queue.trim() : queue.slice(0, idx).trim();
}

function validateConnections(audit, push, errors) {
  const map = new Map();
  if (!Array.isArray(audit.connections) || audit.connections.length === 0) {
    push("E-SCHEMA", "audit.connections", "connections is required - retry_after lives here, so a job cannot be judged without it");
    return map;
  }
  audit.connections.forEach((c, i) => {
    const where = `audit.connections[${i}]`;
    if (!isObj(c)) return push("E-SCHEMA", where, "each connection must be an object");
    onlyKeys(c, ["name", "retry_after", "after_commit", "redis_queue_loss_risk", "evidence"], where, errors);
    if (lacksText(c.name)) return push("E-TODO", `${where}.name`, "connection name is required");
    const name = c.name.trim();
    if (map.has(name)) push("E-DUPLICATE", `${where}.name`, `connection "${name}" is declared twice`);
    if (!isPosInt(c.retry_after)) push("E-SCHEMA", `${where}.retry_after`, "retry_after must be a positive integer in seconds");
    else map.set(name, c.retry_after);
    if (typeof c.after_commit !== "boolean") push("E-SCHEMA", `${where}.after_commit`, "after_commit must be true or false - an unknown value is not a pass");
    if (typeof c.redis_queue_loss_risk !== "boolean") push("E-SCHEMA", `${where}.redis_queue_loss_risk`, "redis_queue_loss_risk must be true or false");
    if (lacksText(c.evidence)) push("E-TODO", `${where}.evidence`, "evidence is required: the config path and line you read");
  });
  return map;
}

function validateCoverage(audit, doc, push, errors) {
  const cov = audit.coverage;
  if (!isObj(cov)) {
    push("E-SCHEMA", "audit.coverage", "coverage is required - an inventory with no stated boundary can cover 3 jobs out of 60");
    return;
  }
  onlyKeys(cov, ["mode", "out_of_scope", "dispatch_sites"], "audit.coverage", errors);
  if (!COVERAGE_MODE.includes(cov.mode)) {
    push("E-SCHEMA", "audit.coverage.mode", `mode must be one of: ${COVERAGE_MODE.join(", ")}`);
    return;
  }

  if (!Array.isArray(cov.dispatch_sites) || cov.dispatch_sites.length === 0) {
    push("E-COVERAGE", "audit.coverage.dispatch_sites", "dispatch_sites is required and non-empty: the inventory must start from the dispatch sites, not from the jobs you happened to notice");
    return;
  }
  cov.dispatch_sites.forEach((site, i) => {
    const where = `audit.coverage.dispatch_sites[${i}]`;
    if (!isObj(site)) return push("E-SCHEMA", where, "each dispatch site must be an object");
    onlyKeys(site, ["file", "line", "dispatches"], where, errors);
    for (const key of ["file", "dispatches"]) {
      if (lacksText(site[key])) push("E-TODO", `${where}.${key}`, `${key} is required`);
    }
    if (!isPosInt(site.line)) push("E-SCHEMA", `${where}.line`, "line must be a positive integer");
  });

  if (cov.mode === "repo") {
    if (isText(cov.out_of_scope) && !isTodo(cov.out_of_scope)) {
      push("E-SCHEMA", "audit.coverage.out_of_scope", "out_of_scope must be null when mode is \"repo\"");
    }
    const known = new Set(doc.jobs.filter(isObj).map((j) => shortClass(j.class)));
    for (const [i, site] of cov.dispatch_sites.entries()) {
      if (!isObj(site) || !isText(site.dispatches)) continue;
      if (!known.has(shortClass(site.dispatches))) {
        push("E-COVERAGE-GAP", `audit.coverage.dispatch_sites[${i}].dispatches`, `"${site.dispatches}" is dispatched but has no row in jobs[] - mode "repo" claims every site is covered`);
      }
    }
  } else {
    if (lacksText(cov.out_of_scope)) {
      push("E-COVERAGE", "audit.coverage.out_of_scope", `mode "${cov.mode}" narrows the boundary, so out_of_scope must name the files or classes left out`);
    } else if (!/[\\/]|\.php|::|\\/.test(cov.out_of_scope)) {
      push("E-COVERAGE", "audit.coverage.out_of_scope", "out_of_scope must name a path or a class - a sentence with no referent is not a boundary");
    }
  }
}

function coverageWarnings(_doc, _classes, _opts) {
  return [];
}

function validateFailedJobsPolicy(audit, push, errors) {
  const p = audit.failed_jobs_policy;
  if (!isObj(p)) {
    push("E-SCHEMA", "audit.failed_jobs_policy", "failed_jobs_policy is required - the drain path is the difference between a retry and a lost job");
    return;
  }
  onlyKeys(p, ["drain", "prune_hours", "alert", "drops_work", "evidence"], "audit.failed_jobs_policy", errors);
  if (lacksText(p.drain)) {
    push("E-DRAIN", "audit.failed_jobs_policy.drain", "drain is required and must name the commands (queue:retry / queue:forget). queue:flush destroys the evidence and is not a drain");
  } else if (/queue:flush/.test(p.drain) && !/not used|never|forbidden|avoid/i.test(p.drain)) {
    push("E-DRAIN", "audit.failed_jobs_policy.drain", "\"queue:flush\" appears in the drain path - it deletes the failed jobs instead of running them, so the work is dropped");
  }
  if (!isPosInt(p.prune_hours)) {
    push("E-SCHEMA", "audit.failed_jobs_policy.prune_hours", "prune_hours must be a positive integer: a spike you cannot see is not retention, and forever is not a policy");
  }
  if (lacksText(p.alert)) push("E-TODO", "audit.failed_jobs_policy.alert", "alert is required: the signal and who receives it");
  if (typeof p.drops_work !== "boolean") {
    push("E-SCHEMA", "audit.failed_jobs_policy.drops_work", "drops_work must be true or false");
  } else if (p.drops_work === true) {
    push("E-DROPS-WORK", "audit.failed_jobs_policy.drops_work", "the policy drops work: a failed job is discarded instead of retried, alerted or dead-lettered. That is the one outcome a queue review exists to prevent");
  }
  if (lacksText(p.evidence)) push("E-TODO", "audit.failed_jobs_policy.evidence", "evidence is required: where the drain, prune and alert are defined");
}

function validateSchedule(audit, push, errors) {
  const s = audit.schedule;
  if (!isObj(s)) {
    push("E-SCHEMA", "audit.schedule", "schedule is required - a scheduler with no cron never runs");
    return;
  }
  onlyKeys(s, ["cron_installed", "shared_cache", "cache_driver", "evidence"], "audit.schedule", errors);
  if (typeof s.cron_installed !== "boolean") push("E-SCHEMA", "audit.schedule.cron_installed", "cron_installed must be true or false - check the host entry, do not assume it");
  if (typeof s.shared_cache !== "boolean") push("E-SCHEMA", "audit.schedule.shared_cache", "shared_cache must be true or false");
  if (lacksText(s.cache_driver)) push("E-TODO", "audit.schedule.cache_driver", "cache_driver is required: onOneServer and withoutOverlapping are only safe on a shared cache");
  if (lacksText(s.evidence)) push("E-TODO", "audit.schedule.evidence", "evidence is required: schedule:list output and the crontab line");
}

function validateRedeploy(audit, push, errors) {
  const r = audit.redeploy;
  if (!isObj(r)) {
    push("E-SCHEMA", "audit.redeploy", "redeploy is required - code that changes a job class can orphan every queued payload");
    return;
  }
  onlyKeys(r, ["restart_after_deploy", "payload_compat_proven", "evidence"], "audit.redeploy", errors);
  if (typeof r.restart_after_deploy !== "boolean") push("E-SCHEMA", "audit.redeploy.restart_after_deploy", "restart_after_deploy must be true or false");
  if (typeof r.payload_compat_proven !== "boolean") push("E-SCHEMA", "audit.redeploy.payload_compat_proven", "payload_compat_proven must be true or false");
  if (lacksText(r.evidence)) push("E-TODO", "audit.redeploy.evidence", "evidence is required: the deploy hook and the restart timestamp you read");
}

function validateSource(job, where, opts, push) {
  if (!isText(job.file)) return push("E-TODO", `${where}.file`, "file is required: the path of the job class, so the row is sourced");
  if (!isPosInt(job.line)) return push("E-SCHEMA", `${where}.line`, "line must be a positive integer");

  if (!opts.repo) return; // sourcing unverified; reported as a warning by the caller

  const rel = job.file.replace(/^[\\/]+/, "");
  const abs = resolve(opts.repo, rel);
  const root = resolve(opts.repo);
  if (!abs.startsWith(root + sep) && abs !== root) {
    return push("E-SOURCE", `${where}.file`, `"${job.file}" resolves outside the project root`);
  }
  if (!existsSync(abs) || !statSync(abs).isFile()) {
    return push("E-SOURCE", `${where}.file`, `"${job.file}" does not exist under ${root}`);
  }
  let source;
  try {
    source = readFileSync(abs, "utf8");
  } catch (err) {
    return push("E-SOURCE", `${where}.file`, `"${job.file}" cannot be read: ${err.message}`);
  }
  const lineCount = source.split(/\r?\n/).length;
  if (job.line > lineCount) {
    return push("E-SOURCE", `${where}.line`, `line ${job.line} is past the end of "${job.file}" (${lineCount} lines)`);
  }
  const short = shortClass(job.class);
  if (short && !source.includes(short)) {
    push("E-SOURCE", `${where}.class`, `"${short}" does not appear in "${job.file}" - the row points at a file that does not contain that class`);
  }
}

function validateQueue(job, where, connections, push) {
  if (lacksText(job.queue)) {
    push("E-TODO", `${where}.queue`, "queue is required as connection:queue - a job with no named queue cannot be monitored");
    return;
  }
  if (!job.queue.includes(":")) {
    push("E-SCHEMA", `${where}.queue`, `"${job.queue}" must be written as connection:queue, for example redis:payments`);
    return;
  }
  const conn = connectionOf(job.queue);
  if (connections.size > 0 && !connections.has(conn)) {
    push("E-SCHEMA", `${where}.queue`, `connection "${conn}" is not declared in audit.connections - an undeclared connection has no recorded retry_after`);
  }
}

function validateIdempotency(job, where, push, errors) {
  const idem = job.idempotency;
  if (!isObj(idem)) {
    push("E-NO-IDEMPOTENCY", `${where}.idempotency`, "idempotency is required: an object with mechanism and evidence");
    return;
  }
  onlyKeys(idem, ["mechanism", "evidence"], `${where}.idempotency`, errors);
  if (!IDEMPOTENCY.includes(idem.mechanism)) {
    push("E-SCHEMA", `${where}.idempotency.mechanism`, `mechanism must be one of: ${IDEMPOTENCY.join(", ")}`);
  }
  const hasSideEffect = SIDE_EFFECT.includes(job.side_effect) && job.side_effect !== "none";
  if (hasSideEffect) {
    if (idem.mechanism === "none") {
      push("E-NO-IDEMPOTENCY", `${where}.idempotency.mechanism`, `side_effect "${job.side_effect}" with no idempotency guard: at-least-once delivery will run this side effect twice`);
    }
    if (lacksText(idem.evidence)) {
      push("E-NO-IDEMPOTENCY", `${where}.idempotency.evidence`, "the guard must be cited: the unique index DDL or the file:line of firstOrCreate / updateOrCreate / the lock");
    }
  }

  if (job.side_effect === "money" && isPosInt(job.tries) && job.tries > 1) {
    if (!MONEY_SAFE.includes(idem.mechanism)) {
      push("E-MONEY-RETRY", `${where}.idempotency.mechanism`, `a money side effect with tries ${job.tries} needs a guard that survives a retry: ${MONEY_SAFE.join(", ")}. "${idem.mechanism}" can run the charge twice`);
    }
  }
}

function validateUniqueness(job, where, push, errors) {
  const u = job.uniqueness;
  if (!isObj(u)) {
    push("E-SCHEMA", `${where}.uniqueness`, "uniqueness is required - use { mechanism: \"none\", lock_seconds: null } when the unit is safely concurrent");
    return;
  }
  onlyKeys(u, ["mechanism", "lock_seconds"], `${where}.uniqueness`, errors);
  if (!UNIQUENESS.includes(u.mechanism)) {
    push("E-SCHEMA", `${where}.uniqueness.mechanism`, `mechanism must be one of: ${UNIQUENESS.join(", ")}`);
    return;
  }
  if (u.mechanism === "none") {
    if (u.lock_seconds !== null) push("E-SCHEMA", `${where}.uniqueness.lock_seconds`, "lock_seconds must be null when mechanism is \"none\"");
  } else if (!isPosInt(u.lock_seconds)) {
    push("E-SCHEMA", `${where}.uniqueness.lock_seconds`, `mechanism "${u.mechanism}" needs a positive integer lock_seconds - an unbounded lock is a queue that stops`);
  }

  if (job.kind === "scheduled-task") {
    if (!CRON_SAFE.includes(u.mechanism)) {
      push("E-CRON-OVERLAP", `${where}.uniqueness.mechanism`, `a scheduled task needs an overlap guard (${CRON_SAFE.join(" / ")}): two runs overlapping on the same data is the failure a cron review exists to catch`);
    }
    if (isPosInt(u.lock_seconds) && isPosInt(job.timeout) && u.lock_seconds <= job.timeout) {
      push("E-CRON-OVERLAP", `${where}.uniqueness.lock_seconds`, `lock ${u.lock_seconds}s does not outlive the job timeout ${job.timeout}s - the guard expires while the first run is still working`);
    }
  }
}

function validateFailurePath(job, where, push) {
  if (!FAILURE_ACTION.includes(job.failure_action)) {
    push("E-SCHEMA", `${where}.failure_action`, `failure_action must be one of: ${FAILURE_ACTION.join(", ")}`);
  } else if (job.failure_action === "drop") {
    push("E-DROPS-WORK", `${where}.failure_action`, "failure_action \"drop\" discards the unit: no retry, no dead letter, no alert");
  }
  if (typeof job.failure_handler !== "boolean") {
    push("E-SCHEMA", `${where}.failure_handler`, "failure_handler must be true or false - false means the failed() hook does nothing");
  }
  const hasSideEffect = SIDE_EFFECT.includes(job.side_effect) && job.side_effect !== "none";
  if (hasSideEffect && job.tries === 1 && job.failure_handler !== true) {
    push("E-NO-FAILURE-PATH", `${where}.failure_handler`, "one attempt and no failure handler: the first failure loses the side effect with nothing recorded");
  }
}

function validateChecks(checks, where, required, job, opts, push, errors) {
  if (!Array.isArray(checks) || checks.length === 0) {
    push("E-SCHEMA", where, "evidence is required and must be a non-empty array of check records");
    return;
  }
  const byId = new Map();
  checks.forEach((c, i) => {
    const w = `${where}[${i}]`;
    if (!isObj(c)) return push("E-SCHEMA", w, "each check must be an object");
    onlyKeys(c, ["id", "status", "command", "observed", "reason"], w, errors);
    if (!isText(c.id)) return push("E-TODO", `${w}.id`, "id is required");
    const id = c.id.trim();
    if (byId.has(id)) push("E-DUPLICATE", `${w}.id`, `check "${id}" appears twice`);
    byId.set(id, c);

    if (!STATUS.includes(c.status)) {
      push("E-SCHEMA", `${w}.status`, `status must be one of: ${STATUS.join(", ")}`);
    }
    if (c.status === "PASSED") {
      if (lacksText(c.command)) push("E-UNVERIFIED-PASS", `${w}.command`, `check "${id}" is PASSED with no command - a result with no command is an assertion`);
      if (lacksText(c.observed)) push("E-UNVERIFIED-PASS", `${w}.observed`, `check "${id}" is PASSED with no observed output - paste what the command printed`);
    }
    if (c.status === "FAILED") {
      push("E-FAILED-CHECK", `${w}.status`, `check "${id}" is FAILED: a failing check is a finding to fix, not a line in a report`);
    }
    if ((c.status === "UNAVAILABLE" || c.status === "PLANNED") && lacksText(c.command)) {
      push("E-UNVERIFIED-PASS", `${w}.command`, `check "${id}" is ${c.status} with no command - name the exact command that is missing so it can be run later`);
    }
    if (c.status === "UNAVAILABLE" && lacksText(c.reason)) {
      push("E-SCHEMA", `${w}.reason`, `check "${id}" is UNAVAILABLE with no reason`);
    }
    if (opts.signoff && c.status !== "PASSED") {
      push("E-SIGNOFF", `${w}.status`, `--signoff requires every required check to be PASSED; "${id}" is ${c.status}`);
    }
  });

  const conditional = job
    ? [
        ...(SIDE_EFFECT.includes(job.side_effect) && job.side_effect !== "none" ? ["C-IDEMPOTENCY"] : []),
        ...(isObj(job.uniqueness) && job.uniqueness.mechanism !== "none" ? ["C-UNIQUE"] : []),
      ]
    : [];
  for (const id of [...required, ...conditional]) {
    if (!byId.has(id)) {
      push("E-MISSING-CHECK", where, `required check "${id}" is absent - the field it proves is unproven`);
    }
  }
}

function shortClass(cls) {
  if (!isText(cls)) return null;
  const parts = cls.replace(/\\\\/g, "\\").split("\\").filter(Boolean);
  return parts.length ? parts[parts.length - 1] : null;
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function runFile(file, opts) {
  let raw;
  try {
    raw = readFileSync(resolve(file), "utf8");
  } catch (err) {
    return { code: 2, file, errors: [{ code: "E-IO", where: file, message: err.message }], warnings: [] };
  }
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch (err) {
    return { code: 2, file, errors: [{ code: "E-JSON", where: file, message: `invalid JSON: ${err.message}` }], warnings: [] };
  }
  const { errors, warnings } = validate(doc, opts);
  if (!opts.repo) {
    warnings.push({ code: "W-SOURCE", where: "jobs[].file", message: "sourcing not verified: no --repo root given, so file, line and class name were not checked against the tree" });
  }
  if (!opts.signoff) {
    warnings.push({ code: "W-SIGNOFF", where: "audit.checks", message: "draft mode: UNAVAILABLE checks are allowed. Sign-off requires --signoff, which refuses every check that is not PASSED" });
  }
  return { code: errors.length ? 1 : 0, file, errors, warnings };
}

/**
 * Each fixture differs from pass.json in exactly one field, so the code it is
 * expected to raise is the whole diagnosis. A fixture that fails for a second
 * reason is a broken fixture, and the self-test says so.
 */
const SELF_TEST = [
  { file: "pass.json", exit: 0, code: null },
  { file: "fail-no-timeout.json", exit: 1, code: "E-NO-TIMEOUT" },
  { file: "fail-no-idempotency.json", exit: 1, code: "E-NO-IDEMPOTENCY" },
  { file: "fail-money-retry.json", exit: 1, code: "E-MONEY-RETRY" },
  { file: "fail-cron-no-overlap.json", exit: 1, code: "E-CRON-OVERLAP" },
  { file: "fail-drops-work.json", exit: 1, code: "E-DROPS-WORK" },
  { file: "fail-flush-drain.json", exit: 1, code: "E-DRAIN" },
  { file: "fail-todo.json", exit: 1, code: "E-TODO" },
  { file: "fail-source.json", exit: 1, code: "E-SOURCE" },
  { file: "fail-coverage-gap.json", exit: 1, code: "E-COVERAGE-GAP" },
  // The same file, two modes: an honest UNAVAILABLE is a valid draft and is
  // refused at sign-off. That difference is the failure path, so it is proven.
  { file: "draft-unavailable.json", exit: 0, code: null, signoff: false },
  { file: "draft-unavailable.json", exit: 1, code: "E-SIGNOFF", signoff: true },
];

function selfTest() {
  const repo = join(HERE, "fixtures", "sample-repo");
  const rows = [];
  let failures = 0;

  for (const expected of SELF_TEST) {
    const signoff = expected.signoff !== false;
    const result = runFile(join(HERE, "fixtures", expected.file), { repo, signoff });
    const codes = [...new Set(result.errors.map((e) => e.code))];
    const exitOk = result.code === expected.exit;
    const codeOk = expected.code === null ? codes.length === 0 : codes.length === 1 && codes[0] === expected.code;
    const ok = exitOk && codeOk;
    if (!ok) failures++;
    const name = signoff ? expected.file : `${expected.file} (draft)`;
    rows.push({ name, expected, actual: result.code, codes, ok, exitOk, codeOk });
  }

  // The scaffold template must be refused: it is what a copy-paste starts as.
  const tpl = resolve(HERE, "..", "templates", "job-inventory.json");
  if (existsSync(tpl)) {
    const result = runFile(tpl, { repo, signoff: true });
    const codes = [...new Set(result.errors.map((e) => e.code))];
    const ok = result.code === 1 && codes.includes("E-TODO");
    if (!ok) failures++;
    rows.push({ name: "templates/job-inventory.json", expected: { exit: 1, code: "E-TODO (scaffold)" }, actual: result.code, codes, ok, exitOk: result.code === 1, codeOk: codes.includes("E-TODO") });
  }

  const width = Math.max(...rows.map((r) => r.name.length));
  for (const r of rows) {
    const want = r.expected.code === null ? "exit 0" : `exit ${r.expected.exit} ${r.expected.code}`;
    console.log(`${r.ok ? "ok  " : "FAIL"} ${r.name.padEnd(width)}  want ${want.padEnd(26)} got exit ${r.actual} [${r.codes.join(",") || "-"}]`);
  }
  console.log(`\n${rows.length - failures}/${rows.length} fixtures behaved as declared`);
  return failures === 0 ? 0 : 1;
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--self-test")) return selfTest();

  const positional = args.filter((a) => !a.startsWith("--"));
  const file = positional[0];
  const repoIdx = args.indexOf("--repo");
  const repo = repoIdx !== -1 ? args[repoIdx + 1] : null;
  const opts = { repo, signoff: args.includes("--signoff") };
  const asJson = args.includes("--json");

  if (!file) {
    console.error("usage: node check-job-inventory.mjs <JOB-INVENTORY.json> [--repo <root>] [--signoff] [--json]");
    console.error("       node check-job-inventory.mjs --self-test");
    return 2;
  }

  const result = runFile(file, opts);

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    for (const w of result.warnings) console.log(`WARN  ${w.code.padEnd(16)} ${w.where}\n      ${w.message}`);
    for (const e of result.errors) console.log(`FAIL  ${e.code.padEnd(16)} ${e.where}\n      ${e.message}`);
    const verdict = result.code === 0 ? "ACCEPTED" : result.code === 1 ? "REFUSED" : "ERROR";
    console.log(`\n${verdict}  ${file}  -  ${result.errors.length} finding(s), ${result.warnings.length} warning(s), exit ${result.code}`);
    if (result.code === 0 && !opts.signoff) console.log("Draft only. Re-run with --signoff before reporting this work complete.");
  }
  return result.code;
}

process.exit(main(process.argv));
