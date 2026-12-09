#!/usr/bin/env node
// check-perf-record.mjs - Class B artifact gate for the senior-performance-audit skill.
//
// Validates a performance record (templates/PERF-RECORD.json) for completeness, internal
// consistency and physical possibility. It does NOT verify that the numbers are true; it
// verifies that the record is auditable and cannot say two things at once.
//
//   node check-perf-record.mjs <record.json> [--stage=baseline|claim] [--root=<dir>]
//
// exit 0 = the record is usable at the requested stage
// exit 1 = the record is invalid; every error below names the field and the reason
// exit 2 = usage or I/O problem (the checker itself could not run)
//
// Deliberate non-goals: no measurement is run here, no threshold is inferred, and a
// passing record is evidence of a complete record, never evidence of a true one.

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, isAbsolute, resolve } from "node:path";

const EXIT_PASS = 0;
const EXIT_INVALID = 1;
const EXIT_USAGE = 2;

const STAGE_RANK = { baseline: 1, claim: 2 };
const STATUS = ["RUN", "NOT_APPLICABLE", "UNAVAILABLE"];
const COVERAGE_KEYS = [
  "queries_per_request",
  "cache_invalidation",
  "allocation",
  "overload",
  "soak",
  "spike",
  "field_vitals",
];
const CHANGE_KINDS = [
  "none",
  "code",
  "query",
  "index",
  "schema",
  "cache",
  "config",
  "capacity",
];
const CACHE_STATES = ["cold", "warm", "steady"];
const IMAGE_EXT = [".png", ".jpg", ".jpeg", ".webp", ".gif", ".pdf", ".svg", ".heic"];
const TAIL_PERCENTILE = /^(p(9[0-9](\.[0-9]+)?|99\.[0-9]+)|max)$/i;
const ANY_PERCENTILE = /^(p[0-9]{1,3}(\.[0-9]+)?|mean|avg|max)$/i;
const PLACEHOLDER_WORD = new Set([
  "unknown",
  "n/a",
  "na",
  "tbd",
  "todo",
  "fixme",
  "-",
  "?",
  "...",
  "none given",
  "tbc",
]);

// ---- output ---------------------------------------------------------------------------

const errors = [];
const notes = [];

function err(code, where, message) {
  errors.push({ code, where, message });
}

function note(message) {
  notes.push(message);
}

function fail(message) {
  console.error(`GATE USAGE ERROR: ${message}`);
  process.exit(EXIT_USAGE);
}

// ---- primitives -----------------------------------------------------------------------

function isObj(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function has(node, key) {
  return isObj(node) && Object.prototype.hasOwnProperty.call(node, key);
}

function num(node, path, code, { min, max, integer } = {}) {
  const v = isObj(node) ? node[path.split(".").pop()] : undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) {
    err(code, path, `must be a finite number, got ${JSON.stringify(v) ?? "nothing"}`);
    return null;
  }
  if (integer && !Number.isInteger(v)) {
    err(code, path, `must be an integer, got ${v}`);
    return null;
  }
  if (min !== undefined && v < min) {
    err(code, path, `must be >= ${min}, got ${v}`);
    return null;
  }
  if (max !== undefined && v > max) {
    err(code, path, `must be <= ${max}, got ${v}`);
    return null;
  }
  return v;
}

function placeholder(value) {
  if (typeof value !== "string") return false;
  const t = value.trim().toLowerCase();
  if (t === "") return true;
  if (PLACEHOLDER_WORD.has(t)) return true;
  return /(^|[^a-z])(todo|tbd|fixme|xxx+)([^a-z]|$)/i.test(value);
}

// A required, non-empty, non-placeholder string. `minLen` forces a real clause rather
// than a shrug where the field exists to carry a decision.
function text(node, key, where, code, minLen = 1) {
  if (!has(node, key)) {
    err(code, `${where}.${key}`, "is required and missing");
    return null;
  }
  const v = node[key];
  if (typeof v !== "string") {
    err(code, `${where}.${key}`, `must be a string, got ${Array.isArray(v) ? "array" : typeof v}`);
    return null;
  }
  if (placeholder(v)) {
    err(
      code,
      `${where}.${key}`,
      `is empty or a placeholder (${JSON.stringify(v)}); the gate refuses to treat a TODO as a value`,
    );
    return null;
  }
  if (v.trim().length < minLen) {
    err(
      code,
      `${where}.${key}`,
      `is ${v.trim().length} characters; this field carries a decision and needs at least ${minLen}`,
    );
    return null;
  }
  return v.trim();
}

function oneOf(node, key, where, code, allowed) {
  const v = text(node, key, where, code);
  if (v === null) return null;
  if (!allowed.includes(v)) {
    err(code, `${where}.${key}`, `must be one of ${allowed.join(" | ")}, got ${JSON.stringify(v)}`);
    return null;
  }
  return v;
}

function nonEmptyArray(node, key, where, code) {
  if (!has(node, key)) {
    err(code, `${where}.${key}`, "is required and missing");
    return null;
  }
  if (!Array.isArray(node[key]) || node[key].length === 0) {
    err(code, `${where}.${key}`, "must be a non-empty array");
    return null;
  }
  return node[key];
}

// A misspelled field must be an error, not a silently ignored key: the record is evidence,
// and evidence with a typo is a record that says less than its author thinks it does.
// Keys beginning with "_" are free-form notes and are never read by the gate.
function strictKeys(node, where, allowed) {
  if (!isObj(node)) return;
  const ok = new Set(allowed);
  for (const k of Object.keys(node)) {
    if (k.startsWith("_")) continue;
    if (!ok.has(k)) {
      err(
        "KEY",
        `${where}.${k}`,
        `unknown field; allowed here: ${[...ok].sort().join(", ")} (a key starting with _ is a free-form note)`,
      );
    }
  }
}

// ---- evidence -------------------------------------------------------------------------

function evidence(node, key, where, code, root) {
  const list = nonEmptyArray(node, key, where, code);
  if (list === null) return null;
  const out = [];
  for (let i = 0; i < list.length; i += 1) {
    const p = list[i];
    if (typeof p !== "string" || placeholder(p)) {
      err(code, `${where}.${key}[${i}]`, "must be a non-empty relative path to a saved artifact");
      continue;
    }
    const abs = isAbsolute(p) ? p : resolve(root, p);
    if (!existsSync(abs)) {
      err(code, `${where}.${key}[${i}]`, `artifact does not exist: ${p} (resolved ${abs})`);
      continue;
    }
    let st;
    try {
      st = statSync(abs);
    } catch (e) {
      err(code, `${where}.${key}[${i}]`, `artifact is unreadable: ${p} (${e.code})`);
      continue;
    }
    if (!st.isFile()) {
      err(code, `${where}.${key}[${i}]`, `artifact is not a file: ${p}`);
      continue;
    }
    if (st.size === 0) {
      err(code, `${where}.${key}[${i}]`, `artifact is empty (0 bytes): ${p}`);
      continue;
    }
    out.push({ path: p, ext: extname(p).toLowerCase() });
  }
  return out;
}

// A screenshot is a claim about a chart, not the raw output of a run. A record may keep
// charts as supporting evidence, but one artifact per run must be machine-readable.
function requireRawOutput(list, where, code) {
  if (!list || list.length === 0) return;
  if (list.every((a) => IMAGE_EXT.includes(a.ext))) {
    err(
      code,
      where,
      "every artifact is an image/PDF; the run output itself (json/csv/txt/folded/binary) must be saved - a screenshot is not the raw output",
    );
  }
}

// ---- sections -------------------------------------------------------------------------

function checkSubject(rec) {
  if (!isObj(rec.subject)) {
    err("SUBJ", "subject", "is required and must be an object");
    return null;
  }
  const s = rec.subject;
  strictKeys(s, "subject", ["name", "kind", "change_kind", "change"]);
  text(s, "name", "subject", "SUBJ");
  oneOf(s, "kind", "subject", "SUBJ", ["endpoint", "query", "function", "job", "page", "service"]);
  const kind = oneOf(s, "change_kind", "subject", "SUBJ", CHANGE_KINDS);
  text(s, "change", "subject", "SUBJ", 20);
  return { changeKind: kind };
}

function checkLoadShape(rec) {
  const m = rec.measurement;
  if (!isObj(m)) {
    err("MEAS", "measurement", "is required and must be an object");
    return null;
  }
  strictKeys(m, "measurement", ["operation", "tool", "load_shape", "metrics", "guardrails"]);
  if (!isObj(m.load_shape)) {
    err("SHAPE", "measurement.load_shape", "is required and must be an object");
    return null;
  }
  const ls = m.load_shape;
  strictKeys(ls, "measurement.load_shape", [
    "concurrency",
    "duration_s",
    "warmup_excluded_s",
    "dataset_rows",
    "read_write_mix",
    "distribution",
    "cache_state",
  ]);
  const concurrency = num(ls, "measurement.load_shape.concurrency", "SHAPE", { min: 1 });
  const duration = num(ls, "measurement.load_shape.duration_s", "SHAPE", { min: 60 });
  const warmup = num(ls, "measurement.load_shape.warmup_excluded_s", "SHAPE", { min: 0 });
  num(ls, "measurement.load_shape.dataset_rows", "SHAPE", { min: 1, integer: true });
  text(ls, "read_write_mix", "measurement.load_shape", "SHAPE");
  text(ls, "distribution", "measurement.load_shape", "SHAPE", 12);
  const cacheState = oneOf(ls, "cache_state", "measurement.load_shape", "SHAPE", CACHE_STATES);
  if (duration !== null && warmup !== null && warmup >= duration) {
    err(
      "SHAPE",
      "measurement.load_shape.warmup_excluded_s",
      `warm-up (${warmup}s) must be shorter than the run (${duration}s); a warm-up window that covers the whole run leaves no measurement`,
    );
  }
  return { duration, cacheState, concurrency };
}

function checkMetrics(rec) {
  const m = rec.measurement;
  const list = nonEmptyArray(m, "metrics", "measurement", "METRIC");
  if (list === null) return null;
  const byName = new Map();
  list.forEach((mt, i) => {
    const where = `measurement.metrics[${i}]`;
    if (!isObj(mt)) {
      err("METRIC", where, "must be an object");
      return;
    }
    strictKeys(mt, where, ["name", "unit", "percentile", "better", "target"]);
    const name = text(mt, "name", where, "METRIC");
    text(mt, "unit", where, "METRIC");
    oneOf(mt, "better", where, "METRIC", ["lower", "higher"]);
    num(mt, `${where}.target`, "METRIC");
    const pct = text(mt, "percentile", where, "METRIC");
    if (pct !== null && !ANY_PERCENTILE.test(pct)) {
      err("METRIC", `${where}.percentile`, `must look like p50, p95, p99.9, mean or max, got ${JSON.stringify(pct)}`);
    }
    if (name) {
      if (byName.has(name)) err("METRIC", `${where}.name`, `duplicate metric name ${JSON.stringify(name)}`);
      byName.set(name, { ...mt, _where: where });
    }
  });

  const guardNames = nonEmptyArray(m, "guardrails", "measurement", "GUARD");
  if (guardNames !== null) {
    guardNames.forEach((g, i) => {
      const where = `measurement.guardrails[${i}]`;
      if (typeof g !== "string" || placeholder(g)) {
        err("GUARD", where, "must be a metric name");
      } else if (!byName.has(g)) {
        err(
          "GUARD",
          where,
          `${JSON.stringify(g)} is declared as a guardrail but not declared in measurement.metrics, so it has no unit, percentile, direction or limit`,
        );
      }
    });
    if (guardNames.length < 2) {
      err(
        "GUARD",
        "measurement.guardrails",
        `a record needs at least 2 guardrails (one may be a mean, e.g. error rate); got ${guardNames.length}`,
      );
    }
    const claimed = rec.claim && typeof rec.claim.metric === "string" ? rec.claim.metric : null;
    if (claimed && guardNames.length > 0 && guardNames.every((g) => g === claimed)) {
      err(
        "GUARD",
        "measurement.guardrails",
        "every guardrail is the claimed metric itself; a guardrail must cover something the change could damage elsewhere",
      );
    }
  }
  return { byName, guardNames: guardNames || [] };
}

function checkUseTable(run, where) {
  const list = nonEmptyArray(run, "use", where, "USE");
  if (list === null) return null;
  const seen = new Set();
  let peak = 0;
  list.forEach((u, i) => {
    const w = `${where}.use[${i}]`;
    if (!isObj(u)) {
      err("USE", w, "must be an object");
      return;
    }
    strictKeys(u, w, ["resource", "utilisation_pct", "saturation", "errors"]);
    const resource = text(u, "resource", w, "USE");
    const util = num(u, `${w}.utilisation_pct`, "USE", { min: 0 });
    if (util !== null && util > peak) peak = util;
    text(u, "saturation", w, "USE");
    num(u, `${w}.errors`, "USE", { min: 0 });
    if (resource) {
      if (seen.has(resource)) err("USE", `${w}.resource`, `duplicate resource ${JSON.stringify(resource)}`);
      seen.add(resource);
    }
  });
  if (seen.size < 3) {
    err("USE", `${where}.use`, `needs at least 3 distinct resources (cpu, memory, io/network, pool); got ${seen.size}`);
  }
  if (![...seen].some((r) => /cpu/i.test(r))) {
    err("USE", `${where}.use`, "must include a CPU resource - a USE table without CPU is not a USE table");
  }
  return { peak, resources: seen };
}

function checkRun(rec, run, key, where, evidenceRoot) {
  if (!isObj(run)) {
    err("RUN", where, "is required and must be an object");
    return null;
  }
  strictKeys(run, where, ["captured_at", "revision", "tool", "command", "environment", "load_generator", "use", "values", "raw"]);
  const revision = text(run, "revision", where, "RUN");
  const command = text(run, "command", where, "RUN", 12);
  text(run, "captured_at", where, "RUN");
  const tool = text(run, "tool", where, "RUN");
  if (command && tool && !command.toLowerCase().includes(tool.toLowerCase())) {
    err(
      "RUN",
      `${where}.command`,
      `the recorded command does not invoke the recorded tool (${JSON.stringify(tool)}): ${JSON.stringify(command)}`,
    );
  }
  if (tool && rec.measurement && typeof rec.measurement.tool === "string" && rec.measurement.tool !== tool) {
    err(
      "RUN",
      `${where}.tool`,
      `run tool ${JSON.stringify(tool)} differs from measurement.tool ${JSON.stringify(rec.measurement.tool)}; the before and after runs must use one tool`,
    );
  }
  if (!isObj(run.environment)) {
    err("ENV", `${where}.environment`, "is required and must be an object");
  } else {
    const e = run.environment;
    strictKeys(e, `${where}.environment`, ["host_class", "cpu_limit", "memory_limit", "db_version", "data_state"]);
    text(e, "host_class", `${where}.environment`, "ENV");
    text(e, "cpu_limit", `${where}.environment`, "ENV");
    text(e, "memory_limit", `${where}.environment`, "ENV");
    text(e, "db_version", `${where}.environment`, "ENV");
    oneOf(e, "data_state", `${where}.environment`, "ENV", CACHE_STATES);
  }
  let gen = null;
  if (!isObj(run.load_generator)) {
    err("GEN", `${where}.load_generator`, "is required - the generator's own usage must be recorded");
  } else {
    strictKeys(run.load_generator, `${where}.load_generator`, ["tool", "utilisation_pct"]);
    text(run.load_generator, "tool", `${where}.load_generator`, "GEN");
    gen = num(run.load_generator, `${where}.load_generator.utilisation_pct`, "GEN", { min: 0, max: 400 });
  }
  const use = checkUseTable(run, where);
  if (gen !== null && use !== null && gen >= use.peak) {
    err(
      "GEN",
      `${where}.load_generator.utilisation_pct`,
      `the generator is at ${gen}% while the busiest measured resource is at ${use.peak}% - the generator saturates first, so the run measures the load client, not the target`,
    );
  }
  if (!isObj(run.values)) {
    err("VAL", `${where}.values`, "is required and must map metric -> percentile -> number");
  }
  const raw = evidence(run, "raw", where, "EVID", evidenceRoot);
  requireRawOutput(raw, `${where}.raw`, "EVID");
  return { revision, command, tool, environment: run.environment, values: run.values || {}, use };
}

function checkRuns(rec) {
  if (!isObj(rec.runs)) {
    err("RUN", "runs", "is required and must be an object");
    return null;
  }
  strictKeys(rec.runs, "runs", ["baseline", "after"]);
  return rec.runs;
}

function checkIdentity(baseline, after) {
  const pairs = [
    ["command", baseline.command, after.command, "the before and after runs must use the identical command; a delta between two different commands is a delta between two harnesses"],
    ["tool", baseline.tool, after.tool, "the before and after runs must use the same load tool"],
  ];
  for (const [field, a, b, why] of pairs) {
    if (a && b && a !== b) {
      err("IDENT", "runs.after." + field, `${why}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
    }
  }
  if (isObj(baseline.environment) && isObj(after.environment)) {
    const keys = new Set([...Object.keys(baseline.environment), ...Object.keys(after.environment)]);
    for (const k of keys) {
      const a = baseline.environment[k];
      const b = after.environment[k];
      if (JSON.stringify(a) !== JSON.stringify(b)) {
        err(
          "IDENT",
          `runs.after.environment.${k}`,
          `environment drift between the runs: ${JSON.stringify(a)} -> ${JSON.stringify(b)}; a number produced in a different environment is a number produced by a different system`,
        );
      }
    }
  }
}

function checkBottleneck(rec, afterRun) {
  const b = rec.bottleneck;
  if (!isObj(b)) {
    err("BOTL", "bottleneck", "is required at claim stage - the saturated resource and the profile that names it");
    return null;
  }
  strictKeys(b, "bottleneck", ["saturated", "dependency_order", "profile"]);
  const saturated = nonEmptyArray(b, "saturated", "bottleneck", "BOTL");
  if (saturated !== null) {
    saturated.forEach((s, i) => {
      if (typeof s !== "string" || placeholder(s)) {
        err("BOTL", `bottleneck.saturated[${i}]`, "must be a resource name");
      } else if (afterRun && afterRun.use && !afterRun.use.resources.has(s)) {
        err(
          "BOTL",
          `bottleneck.saturated[${i}]`,
          `${JSON.stringify(s)} is not a resource in runs.after.use - a saturated resource that was not measured is a guess`,
        );
      }
    });
    if (saturated.length > 1) {
      text(b, "dependency_order", "bottleneck", "BOTL", 20);
    }
  }
  if (!isObj(b.profile)) {
    err("PROF", "bottleneck.profile", "is required - a bottleneck without a quantified profile is the imagined one");
    return null;
  }
  const p = b.profile;
  strictKeys(p, "bottleneck.profile", ["tool", "dominant_stack", "share_pct", "basis", "wall_clock_share_pct", "raw"]);
  text(p, "tool", "bottleneck.profile", "PROF");
  text(p, "dominant_stack", "bottleneck.profile", "PROF");
  const share = num(p, "bottleneck.profile.share_pct", "PROF", { min: 0.1, max: 100 });
  const basis = oneOf(p, "basis", "bottleneck.profile", "PROF", ["on-cpu", "wall-clock"]);
  let wallShare = null;
  if (has(p, "wall_clock_share_pct")) {
    wallShare = num(p, "bottleneck.profile.wall_clock_share_pct", "PROF", { min: 0.1, max: 100 });
  }
  const raw = evidence(p, "raw", "bottleneck.profile", "EVID", rec._root);
  requireRawOutput(raw, "bottleneck.profile.raw", "EVID");
  return { share, basis, wallShare };
}

// The bound this gate enforces is Amdahl's, applied to the record's own numbers: time that
// the profile never attributed to the changed stack cannot have been removed by changing it.
function checkClaimBound(rec, profile, gain) {
  if (gain === null || !profile) return;
  const { share, basis, wallShare } = profile;
  if (share === null || share === undefined) return;
  let bound;
  if (basis === "wall-clock") {
    bound = share + 10;
  } else if (wallShare !== null && wallShare !== undefined) {
    bound = wallShare + 10;
  } else {
    bound = share + 25;
  }
  if (gain <= bound) return;
  const beyond = Array.isArray(rec.claim.beyond_bottleneck) ? rec.claim.beyond_bottleneck : [];
  let explained = 0;
  beyond.forEach((e, i) => {
    const where = `claim.beyond_bottleneck[${i}]`;
    if (!isObj(e)) {
      err("BEYOND", where, "must be an object");
      return;
    }
    text(e, "what", where, "BEYOND", 12);
    const s = num(e, `${where}.share_pct`, "BEYOND", { min: 0.1, max: 100 });
    evidence(e, "raw", where, "BEYOND", rec._root);
    if (s !== null) explained += s;
  });
  if (explained < gain - bound) {
    err(
      "AMD",
      "claim.delta_pct",
      `a ${gain.toFixed(1)}% improvement is claimed, but the profile attributes only ${share}% of the measured time to the changed stack` +
        (basis === "on-cpu" && wallShare === null
          ? " and no wall-clock share was declared (record the thread-state/wait breakdown, or itemise the rest)"
          : "") +
        `; at most ${bound.toFixed(1)}% is explainable` +
        ` and beyond_bottleneck accounts for ${explained.toFixed(1)}%. Time the profile never attributed to this stack cannot have been removed by changing it.`,
    );
  }
}

function checkClaim(rec, metrics, runs, profile) {
  const c = rec.claim;
  if (!isObj(c)) {
    err("CLAIM", "claim", "is required at claim stage");
    return null;
  }
  strictKeys(c, "claim", [
    "verdict",
    "metric",
    "delta_pct",
    "noise_floor_pct",
    "noise_evidence",
    "beyond_bottleneck",
    "guardrail_waiver",
    "target_gap",
  ]);
  const metricName = text(c, "metric", "claim", "CLAIM");
  const verdict = oneOf(c, "verdict", "claim", "CLAIM", ["improved", "no_change", "regressed"]);
  let noise = 5;
  if (has(c, "noise_floor_pct")) {
    noise = num(c, "claim.noise_floor_pct", "CLAIM", { min: 0, max: 50 });
    if (noise !== null && noise > 5) {
      evidence(c, "noise_evidence", "claim", "NOISE", rec._root);
    }
  }
  const declared = metrics && metricName ? metrics.byName.get(metricName) : null;
  if (metricName && !declared) {
    err("CLAIM", "claim.metric", `${JSON.stringify(metricName)} is not declared in measurement.metrics`);
  }
  if (declared) {
    const pct = declared.percentile;
    if (typeof pct !== "string") return null;
    if (!TAIL_PERCENTILE.test(pct)) {
      err(
        "TAIL",
        "measurement.metrics." + metricName + ".percentile",
        `the claimed metric is stated at ${JSON.stringify(pct)}; a claim must be stated at a tail percentile (p90+ or max) - an average hides the tail that breaches the SLO`,
      );
    }
    const before = readValue(runs.baseline, metricName, pct, "baseline");
    const after = readValue(runs.after, metricName, pct, "after");
    if (before === null || after === null) return null;
    if (declared.better !== "lower" && declared.better !== "higher") return null;

    const change = before === 0 ? null : ((after - before) / before) * 100;
    if (change !== null) {
      const stated = num(c, "claim.delta_pct", "CLAIM");
      if (stated !== null && Math.abs(stated - change) > 0.2) {
        err(
          "MATH",
          "claim.delta_pct",
          `states ${stated}% but the recorded values give ${change.toFixed(2)}% (${before} -> ${after}); a claim that does not match its own numbers is not a measurement`,
        );
      }
      const gain = declared.better === "lower" ? -change : change;
      if (noise !== null) {
        const derived = gain > noise ? "improved" : gain < -noise ? "regressed" : "no_change";
        if (verdict !== null && verdict !== derived) {
          err(
            "VERDICT",
            "claim.verdict",
            `recorded ${JSON.stringify(verdict)} but the values give ${gain.toFixed(2)}% in the ${declared.better}-is-better direction, which is ${JSON.stringify(derived)} at a ${noise}% noise floor`,
          );
        }
      }
      checkClaimBound(rec, profile, gain);

      const target = typeof declared.target === "number" ? declared.target : null;
      if (target !== null) {
        const met = declared.better === "lower" ? after <= target : after >= target;
        if (!met) {
          text(c, "target_gap", "claim", "TARGET", 12);
          note(
            `${metricName} ${declared.percentile} = after ${after}${declared.unit} is still short of the declared target ${target}${declared.unit}; claim.target_gap is required and present`,
          );
        }
      }
    }
  }

  if (verdict === "improved" && rec.subject && rec.subject.change_kind === "none") {
    err(
      "NONE",
      "subject.change_kind",
      "an improvement is claimed while change_kind is \"none\"; a gain with nothing changed is a measurement artifact, not a result",
    );
  }
  if (
    verdict === "improved" &&
    rec.subject &&
    rec.subject.change_kind === "code" &&
    runs.baseline &&
    runs.after &&
    runs.baseline.revision &&
    runs.after.revision &&
    runs.baseline.revision === runs.after.revision
  ) {
    err(
      "REV",
      "runs.after.revision",
      `a code change is claimed but both runs are recorded at revision ${JSON.stringify(runs.baseline.revision)}; the after run must be the changed build`,
    );
  }
  return { verdict, metricName, noise };
}

function readValue(run, metricName, pct, label) {
  if (!run) return null;
  const v = run.values && typeof run.values === "object" ? run.values[metricName] : undefined;
  if (v === undefined) {
    err(
      "VAL",
      `runs.${label}.values.${metricName}`,
      `no recorded value for the metric the claim is about; a ${label} number is mandatory`,
    );
    return null;
  }
  const raw = v[pct];
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    err(
      "VAL",
      `runs.${label}.values.${metricName}.${pct}`,
      `must be a finite number at ${pct}, got ${JSON.stringify(raw) ?? "nothing"}; a claim with no ${label} number is not a claim`,
    );
    return null;
  }
  return raw;
}

function checkGuardrails(rec, metrics, runs, claim) {
  const declared = metrics ? metrics.guardNames : [];
  const breached = [];
  if (!metrics) return { breached };
  for (const name of declared) {
    const mt = metrics.byName.get(name);
    if (!mt) continue;
    const pct = typeof mt.percentile === "string" ? mt.percentile : "mean";
    const before = readValue(runs.baseline, name, pct, "baseline");
    const after = readValue(runs.after, name, pct, "after");
    if (before === null || after === null) continue;
    if (typeof mt.target === "number" && (mt.better === "lower" ? after > mt.target : after < mt.target)) {
      breached.push(name);
      note(`guardrail breached: ${name} ${pct} ${before}${mt.unit || ""} -> ${after}${mt.unit || ""} against a ${mt.target}${mt.unit || ""} limit`);
    }
  }
  const waiver = rec.claim && isObj(rec.claim.guardrail_waiver) ? rec.claim.guardrail_waiver : null;
  if (claim && claim.verdict === "improved" && breached.length > 0) {
    const covered = new Set();
    if (waiver) {
      if (typeof waiver.metric === "string") covered.add(waiver.metric);
      text(waiver, "accepted_by", "claim.guardrail_waiver", "WAIVE", 3);
      text(waiver, "why", "claim.guardrail_waiver", "WAIVE", 20);
    }
    for (const name of breached) {
      if (!covered.has(name)) {
        err(
          "GUARD-BREACH",
          "measurement.guardrails",
          `${name} is past its declared limit while an improvement is claimed; record claim.guardrail_waiver (metric, accepted_by, why) or do not claim the win`,
        );
      }
    }
  }
  return { breached };
}

function checkRegressions(rec, metrics, claim) {
  const list = rec.regressions;
  if (!Array.isArray(list)) {
    err("REG", "regressions", "is required and must be an array (empty is allowed only with measured guardrails)");
    return;
  }
  if (list.length === 0) {
    const g = metrics ? metrics.guardNames : [];
    if (g.length < 2) {
      err(
        "REG",
        "regressions",
        "names no regression and declares fewer than 2 guardrails; \"nothing regressed\" is only meaningful against measured guardrails",
      );
    }
    if (rec.claim && isObj(rec.claim.guardrail_waiver)) {
      err(
        "REG",
        "regressions",
        "names no regression while a guardrail waiver is recorded; the waived breach is a regression and must be listed here",
      );
    }
    return;
  }
  list.forEach((r, i) => {
    const where = `regressions[${i}]`;
    if (!isObj(r)) {
      err("REG", where, "must be an object");
      return;
    }
    strictKeys(r, where, ["what", "before", "after", "unit", "mitigation", "accepted_by"]);
    text(r, "what", where, "REG", 8);
    num(r, `${where}.before`, "REG");
    num(r, `${where}.after`, "REG");
    text(r, "unit", where, "REG");
    text(r, "mitigation", where, "REG", 12);
    text(r, "accepted_by", where, "REG", 3);
  });
}

function checkCapacity(rec) {
  const c = rec.capacity;
  if (!isObj(c)) {
    err(
      "CAP",
      "capacity",
      "is required at claim stage: a quieter system is not a capacity model - the measured ceiling, the headroom for one instance failing, and where the bottleneck moved",
    );
    return;
  }
  strictKeys(c, "capacity", ["per_instance_ceiling", "headroom", "next_bottleneck"]);
  text(c, "per_instance_ceiling", "capacity", "CAP", 12);
  text(c, "headroom", "capacity", "CAP", 12);
  text(c, "next_bottleneck", "capacity", "CAP", 12);
}

function checkCoverage(rec) {
  const c = rec.coverage;
  if (!isObj(c)) {
    err(
      "COV",
      "coverage",
      "is required at claim stage: every experiment the method names is either run (with its artifact) or explicitly not applicable, with the reason",
    );
    return;
  }
  strictKeys(c, "coverage", COVERAGE_KEYS);
  for (const key of COVERAGE_KEYS) {
    if (!has(c, key)) {
      err("COV", `coverage.${key}`, "is missing; a decision was never made about this check");
      continue;
    }
    const item = c[key];
    const where = `coverage.${key}`;
    if (!isObj(item)) {
      err("COV", where, "must be an object {status, why, raw?, command?}");
      continue;
    }
    strictKeys(item, where, ["status", "why", "raw", "command"]);
    const status = oneOf(item, "status", where, "COV", STATUS);
    if (status === "RUN") {
      text(item, "why", where, "COV", 12);
      const raw = evidence(item, "raw", where, "EVID", rec._root);
      requireRawOutput(raw, `${where}.raw`, "EVID");
    } else if (status === "UNAVAILABLE") {
      text(item, "why", where, "COV", 12);
      text(item, "command", where, "COV", 8);
    } else if (status === "NOT_APPLICABLE") {
      text(item, "why", where, "COV", 40);
    }
  }
}

// ---- main ----------------------------------------------------------------------------

function usage() {
  return [
    "check-perf-record.mjs - Class B gate for a performance record",
    "",
    "usage: node check-perf-record.mjs <record.json> [--stage=baseline|claim] [--root=<dir>]",
    "",
    "  --stage   the stage the record must satisfy (default: claim)",
    "            baseline = the pre-change gate; claim = the record that may be cited",
    "  --root    directory that relative evidence paths resolve against (default: the record's dir)",
    "",
    "exit 0 usable - exit 1 invalid (see the [CODE] lines) - exit 2 usage/IO error",
  ].join("\n");
}

function main(argv) {
  const args = argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    console.log(usage());
    return EXIT_PASS;
  }
  let recordPath = null;
  let stage = "claim";
  let root = null;
  for (const a of args) {
    if (a.startsWith("--stage=")) stage = a.slice(8);
    else if (a.startsWith("--root=")) root = a.slice(7);
    else if (a.startsWith("-")) fail(`unknown flag ${a}`);
    else if (recordPath === null) recordPath = a;
    else fail("exactly one record path is accepted");
  }
  if (!recordPath) fail("a record path is required (try --help)");
  if (!Object.prototype.hasOwnProperty.call(STAGE_RANK, stage)) {
    fail(`--stage must be baseline or claim, got ${JSON.stringify(stage)}`);
  }

  const absRecord = resolve(process.cwd(), recordPath);
  if (!existsSync(absRecord)) fail(`record not found: ${absRecord}`);
  const evidenceRoot = root ? resolve(process.cwd(), root) : dirname(absRecord);

  let rec;
  try {
    rec = JSON.parse(readFileSync(absRecord, "utf8"));
  } catch (e) {
    console.error(`FAIL ${recordPath}`);
    console.error(`  [JSON] the record is not valid JSON: ${e.message}`);
    return EXIT_INVALID;
  }
  if (!isObj(rec)) {
    console.error(`FAIL ${recordPath}`);
    console.error("  [JSON] the record must be a JSON object");
    return EXIT_INVALID;
  }
  rec._root = evidenceRoot;

  if (rec.schema !== "perf-record/1") {
    err("SCHEMA", "schema", `must be the string "perf-record/1", got ${JSON.stringify(rec.schema)}`);
  }
  strictKeys(rec, "record", [
    "schema",
    "stage",
    "subject",
    "measurement",
    "runs",
    "bottleneck",
    "claim",
    "regressions",
    "capacity",
    "coverage",
  ]);
  let declared = null;
  if (!has(rec, "stage")) {
    err("STAGE", "stage", "is required and must be \"baseline\" or \"claim\"");
  } else if (typeof rec.stage !== "string" || !Object.prototype.hasOwnProperty.call(STAGE_RANK, rec.stage)) {
    err("STAGE", "stage", `must be "baseline" or "claim", got ${JSON.stringify(rec.stage)}`);
  } else {
    declared = rec.stage;
  }
  if (declared && STAGE_RANK[declared] < STAGE_RANK[stage]) {
    err(
      "STAGE",
      "stage",
      `the record is at stage ${JSON.stringify(declared)} but ${JSON.stringify(stage)} was requested; ` +
        "a baseline record has no after run, no bottleneck and no claim - it cannot be cited as proof of improvement",
    );
  }

  const subject = checkSubject(rec);
  checkLoadShape(rec);
  if (!isObj(rec.measurement)) {
    report(recordPath, stage, rec, null);
    return EXIT_INVALID;
  }
  text(rec.measurement, "operation", "measurement", "MEAS", 12);
  text(rec.measurement, "tool", "measurement", "MEAS");
  const metrics = checkMetrics(rec);
  const runs = checkRuns(rec);
  if (runs && !rec.runs.baseline) {
    err("RUN", "runs.baseline", "is required at every stage");
  }
  const baseRun = runs && runs.baseline ? checkRun(rec, runs.baseline, "baseline", "runs.baseline", evidenceRoot) : null;

  let afterRun = null;
  let profile = null;
  let claim = null;
  if (stage === "claim" || declared === "claim") {
    if (!runs || !runs.after) {
      err("RUN", "runs.after", "is required at claim stage - there is no improvement without an after run");
    } else {
      afterRun = checkRun(rec, runs.after, "after", "runs.after", evidenceRoot);
    }
    if (baseRun && afterRun) checkIdentity(baseRun, afterRun);
    profile = checkBottleneck(rec, afterRun);
    claim = checkClaim(rec, metrics, { baseline: baseRun, after: afterRun }, profile);
    checkGuardrails(rec, metrics, { baseline: baseRun, after: afterRun }, claim);
    checkRegressions(rec, metrics, claim);
    checkCapacity(rec);
    checkCoverage(rec);
  }

  report(recordPath, stage, rec, { baseRun, afterRun, claim, metrics });
  return errors.length === 0 ? EXIT_PASS : EXIT_INVALID;
}

function report(recordPath, stage, rec, state) {
  const ok = errors.length === 0;
  const head = `${ok ? "PASS" : "FAIL"} ${recordPath}  [stage=${rec.stage ?? "missing"} requested=${stage}]`;
  console.log(head);
  if (state && state.claim && state.baseRun && state.afterRun) {
    const mt = state.metrics && state.claim.metricName ? state.metrics.byName.get(state.claim.metricName) : null;
    if (mt) {
      const b = state.baseRun.values?.[state.claim.metricName]?.[mt.percentile];
      const a = state.afterRun.values?.[state.claim.metricName]?.[mt.percentile];
      console.log(
        `  claimed: ${state.claim.verdict ?? "?"} on ${state.claim.metricName} ${mt.percentile} - ${b} -> ${a} ${mt.unit ?? ""}`,
      );
    }
  }
  for (const n of notes) console.log(`  note: ${n}`);
  for (const e of errors) console.log(`  [${e.code}] ${e.where}: ${e.message}`);
  if (!ok) console.log(`  ${errors.length} error(s)`);
}

process.exitCode = main(process.argv);
