#!/usr/bin/env node
/**
 * game-netcode artifact gate - Class B.
 *
 * Validates the three artifacts the game-netcode skill requires of a networked game:
 *   net/authority.csv   the per-system authority matrix (load-bearing)
 *   net/netconfig.json  tick, snapshot, interpolation, rewind, transport, correction, drill
 *   net/failures.csv    failure behaviour with the code path that implements it
 *
 * Refuses, by rule id:
 *   A3  a system with no owner
 *   A8  a predicted system with no rollback reconciliation
 *   A5  a reward-bearing system (damage, loot, currency, ...) owned by the client
 *   A7  a client-owned system whose name is a reward path, whatever the row declares
 *   A13 evidence that does not resolve to a real path:line in this repository
 *   N5  interpolation delay shorter than one snapshot interval (renders in the future)
 *   N11 a snap threshold that does not exceed the drill's observed desync (snaps forever)
 *   F2  a failure behaviour row missing for one of the seven required failures
 *   ... and the rest of A/N/F below.
 *
 * Usage: node check-netcode.mjs [--root <game-project>]
 * Exit:  0 pass, 1 violation(s), 2 usage error.
 */

import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";

const EXIT_PASS = 0;
const EXIT_VIOLATIONS = 1;
const EXIT_USAGE = 2;

let checks = 0;
const violations = [];

function check(ok, rule, message) {
  checks += 1;
  if (!ok) violations.push({ rule, message });
}

// ---------------------------------------------------------------- arguments

const argv = process.argv.slice(2);
let rootArg = process.cwd();

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === "--root") {
    rootArg = argv[i + 1];
    i += 1;
    if (!rootArg) {
      console.error("check-netcode: --root needs a directory");
      process.exit(EXIT_USAGE);
    }
  } else if (arg === "-h" || arg === "--help") {
    console.log("usage: node check-netcode.mjs [--root <game-project>]");
    process.exit(EXIT_PASS);
  } else {
    console.error(`check-netcode: unknown argument "${arg}"`);
    process.exit(EXIT_USAGE);
  }
}

const root = resolve(rootArg);
if (!existsSync(root) || !statSync(root).isDirectory()) {
  console.error(`check-netcode: not a directory: ${root}`);
  process.exit(EXIT_USAGE);
}

// ---------------------------------------------------------------- helpers

const PLACEHOLDER = /^(?:|todo|to-do|tbd|tba|unknown|unset|none-set|\?+|-+|\.{3}|n\/?a)$/i;
const clean = (value) => String(value ?? "").trim();
const isPlaceholder = (value) => PLACEHOLDER.test(clean(value));

function readText(relPath, rule) {
  const abs = join(root, relPath);
  if (!existsSync(abs)) {
    check(false, rule, `${relPath}: required artifact is missing - the design has not been recorded`);
    return null;
  }
  if (!statSync(abs).isFile()) {
    check(false, rule, `${relPath}: expected a file`);
    return null;
  }
  return readFileSync(abs, "utf8").replace(/^\uFEFF/, "");
}

// RFC4180-lite: double-quoted cells may contain commas, quotes and newlines.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") {
      cell += ch;
    }
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => clean(value) !== ""));
}

function readTable(relPath) {
  const text = readText(relPath, "A0");
  if (text === null) return null;
  const rows = parseCsv(text);
  if (rows.length < 2) {
    check(false, "A1", `${relPath}: needs a header row and at least one data row`);
    return null;
  }
  const header = rows[0].map((cell) => clean(cell).toLowerCase());
  const data = rows.slice(1).map((cells, index) => {
    const record = { __line: index + 2 };
    header.forEach((name, column) => {
      record[name] = clean(cells[column]);
    });
    return record;
  });
  return { header, data };
}

function checkColumns(relPath, header, required, optional = [], rule = "A1") {
  for (const name of required) {
    check(
      header.includes(name),
      rule,
      `${relPath}: missing required column "${name}" (header has: ${header.join(", ")})`,
    );
  }
  for (const name of header) {
    check(
      required.includes(name) || optional.includes(name),
      rule,
      `${relPath}: unknown column "${name}" - the schema is fixed; keep commentary in the optional notes column`,
    );
  }
}

// "src/net/combat.ts:22" -> the file must exist and line 22 must be inside it.
function checkLocator(relPath, row, field, rule) {
  const raw = row[field];
  const where = `${relPath} row ${row.__line}: ${field}`;

  if (isPlaceholder(raw)) {
    check(false, rule, `${where} is empty or a placeholder ("${raw}") - a row without evidence is an assumption`);
    return;
  }

  const match = raw.match(/^(.*):(\d+)$/);
  if (!match) {
    check(false, rule, `${where} must be "<repo-relative path>:<line>", got "${raw}"`);
    return;
  }

  const target = match[1].replace(/^[.][\\/]/, "");
  const line = Number(match[2]);
  const abs = resolve(root, target);
  const inside = relative(root, abs);

  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    check(false, rule, `${where} "${target}" resolves outside the project root`);
    return;
  }
  if (!existsSync(abs)) {
    check(false, rule, `${where} "${target}" does not exist - the row must point at code that implements it`);
    return;
  }
  if (!statSync(abs).isFile()) {
    check(false, rule, `${where} "${target}" is not a file`);
    return;
  }

  const total = readFileSync(abs, "utf8").split(/\r?\n/).length;
  check(
    line >= 1 && line <= total,
    rule,
    `${where} "${target}:${line}" is outside the file (${total} lines)`,
  );
}

const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : null);
const fieldOf = (object, key) =>
  object !== null && typeof object === "object" && !Array.isArray(object) ? object[key] : undefined;

// ---------------------------------------------------------------- authority.csv

const OWNERS = ["server", "client", "predicted", "relayed"];
const RECONCILE = ["none", "interpolate", "rollback", "snap"];
const REJECT = ["reject", "clamp", "rollback", "ignore"];
const REWARD_PATH =
  /(damage|hit|dmg|health|kill|loot|drop|reward|currency|gold|coin|credit|wallet|inventory|item|xp|experience|level|rank|score|purchase|buy|trade|craft|cooldown|ability|cast|loot|quest)/i;

const authority = readTable("net/authority.csv");

if (authority !== null) {
  checkColumns("net/authority.csv", authority.header, [
    "system",
    "owner",
    "reward",
    "reconcile",
    "tolerance_ms",
    "reject_rule",
    "evidence",
  ], ["notes"]);

  check(
    authority.data.length >= 4,
    "A1",
    `net/authority.csv: ${authority.data.length} system(s) - name at least movement, combat/reward, cosmetics and client-local UI separately; a network design with fewer has not looked at the systems one by one`,
  );

  const seen = new Map();

  for (const row of authority.data) {
    const label = row.system || `row ${row.__line}`;

    check(
      /^[a-z][a-z0-9_]*$/.test(row.system),
      "A1",
      `net/authority.csv row ${row.__line}: system "${row.system}" must be a lowercase snake_case id, stable across revisions`,
    );

    if (seen.has(row.system)) {
      check(
        false,
        "A4",
        `net/authority.csv: duplicate system "${row.system}" (rows ${seen.get(row.system)} and ${row.__line}) - one system, one owner`,
      );
    } else {
      seen.set(row.system, row.__line);
    }

    for (const column of ["owner", "reward", "reconcile", "tolerance_ms", "reject_rule"]) {
      check(
        !isPlaceholder(row[column]),
        "A2",
        `net/authority.csv row ${row.__line} "${label}": ${column} is empty or a placeholder ("${row[column]}")`,
      );
    }

    check(
      OWNERS.includes(row.owner),
      "A3",
      `net/authority.csv row ${row.__line} "${label}": owner "${row.owner}" - every system needs exactly one of server / client / predicted / relayed. There is no default owner`,
    );

    check(
      row.reward === "yes" || row.reward === "no",
      "A2",
      `net/authority.csv row ${row.__line} "${label}": reward must be "yes" or "no" (got "${row.reward}")`,
    );

    check(
      RECONCILE.includes(row.reconcile),
      "A2",
      `net/authority.csv row ${row.__line} "${label}": reconcile "${row.reconcile}" - use none | interpolate | rollback | snap`,
    );

    check(
      REJECT.includes(row.reject_rule),
      "A6",
      `net/authority.csv row ${row.__line} "${label}": reject_rule "${row.reject_rule}" - say what the server does with a rejected client action: reject | clamp | rollback | ignore`,
    );

    // The reward rule: anything a player can gain by lying is server-owned.
    check(
      row.reward !== "yes" || row.owner === "server",
      "A5",
      `net/authority.csv row ${row.__line} "${label}": reward=yes with owner="${row.owner}" - anything a player can gain by lying must be server-owned. A client-trusted damage, loot or currency path is the first cheat found in week one`,
    );

    check(
      row.reward !== "yes" || ["reject", "clamp", "rollback"].includes(row.reject_rule),
      "A6",
      `net/authority.csv row ${row.__line} "${label}": reward=yes with reject_rule="ignore" - a rejected reward claim cannot be ignored; it must be rejected, clamped or rolled back`,
    );

    // Independent of what the row declares: a client-owned reward path is refused by name.
    check(
      !(row.owner === "client" && REWARD_PATH.test(row.system)),
      "A7",
      `net/authority.csv row ${row.__line} "${label}": owner="client" on a reward-bearing path (matched by name) - client-owned ${row.system} is a cheat surface even when reward="no"; move it to the server or rename it if it is genuinely cosmetic`,
    );

    check(
      row.owner !== "client" || row.reward === "no",
      "A7",
      `net/authority.csv row ${row.__line} "${label}": owner="client" with reward="${row.reward}" - client ownership is allowed only for state that cannot be gained by lying`,
    );

    // A prediction with no reconciliation is a divergence generator.
    check(
      row.owner !== "predicted" || row.reconcile === "rollback",
      "A8",
      `net/authority.csv row ${row.__line} "${label}": owner=predicted with reconcile="${row.reconcile}" - a prediction must reconcile by rollback (rewind to the acknowledged state and replay unacknowledged input). Prediction without reconciliation diverges permanently`,
    );

    check(
      row.owner !== "predicted" || (num(Number(row.tolerance_ms)) ?? -1) > 0,
      "A9",
      `net/authority.csv row ${row.__line} "${label}": owner=predicted needs a tolerance_ms above 0 - the prediction needs a stated correction tolerance or the designer cannot say when a correction is visible`,
    );

    check(
      /^\d+$/.test(row.tolerance_ms),
      "A10",
      `net/authority.csv row ${row.__line} "${label}": tolerance_ms "${row.tolerance_ms}" must be a whole number of milliseconds (0 = no drift accepted)`,
    );

    check(
      row.owner === "predicted" || row.owner === "client" || ["none", "interpolate", "snap"].includes(row.reconcile),
      "A11",
      `net/authority.csv row ${row.__line} "${label}": owner=${row.owner} with reconcile="${row.reconcile}" - server-owned state is rendered by interpolate or snap; rollback belongs to predicted state`,
    );

    check(
      row.owner !== "relayed" || ["none", "snap"].includes(row.reconcile),
      "A12",
      `net/authority.csv row ${row.__line} "${label}": owner=relayed with reconcile="${row.reconcile}" - a relayed system has no authoritative state to interpolate or roll back`,
    );

    checkLocator("net/authority.csv", row, "evidence", "A13");
  }
}

// ---------------------------------------------------------------- netconfig.json

const BANDS = {
  mmo: { low: 20, high: 30 },
  coop: { low: 20, high: 30 },
  competitive_pvp: { low: 60, high: 128 },
};
const TRANSPORT_STATE = ["unreliable", "unreliable_sequenced"];

let config = null;
const configText = readText("net/netconfig.json", "A0");
if (configText !== null) {
  try {
    config = JSON.parse(configText);
  } catch (error) {
    check(false, "N0", `net/netconfig.json: not valid JSON (${error.message})`);
  }
}

if (config !== null) {
  check(
    config !== null && typeof config === "object" && !Array.isArray(config),
    "N0",
    "net/netconfig.json: must be a JSON object",
  );

  const ALLOWED_KEYS = [
    "genre",
    "tick_rate_hz",
    "snapshot_hz",
    "interpolation_delay_ms",
    "rewind_bound_ms",
    "bandwidth_budget_kbps",
    "tick_rate_justification",
    "transport",
    "correction",
    "drill",
    "prediction",
  ];
  for (const key of Object.keys(config)) {
    check(
      ALLOWED_KEYS.includes(key),
      "N13",
      `net/netconfig.json: unknown key "${key}" - the schema is fixed and nothing reads an extra key; a number nobody checks is not a record`,
    );
  }

  // No placeholder anywhere in a string value. The two justification fields are the only
  // strings allowed to be empty, and only while the value they justify is inside its band.
  const stringValues = [];
  const collectStrings = (node, trail) => {
    if (typeof node === "string") {
      stringValues.push({ trail, value: node });
      return;
    }
    if (node !== null && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        collectStrings(value, trail === "" ? key : `${trail}.${key}`);
      }
    }
  };
  collectStrings(config, "");
  for (const entry of stringValues) {
    if (entry.trail === "tick_rate_justification" || entry.trail === "prediction.exempt_reason") continue;
    check(
      !isPlaceholder(entry.value),
      "N2",
      `net/netconfig.json: ${entry.trail} is "${entry.value}" - a placeholder is not a value; fill it from this game's measurements or stop`,
    );
  }

  const genre = clean(fieldOf(config, "genre"));
  check(
    ["mmo", "coop", "competitive_pvp"].includes(genre),
    "N3",
    `net/netconfig.json: genre "${genre}" must be mmo | coop | competitive_pvp - the genre is what the tick rate is justified against`,
  );

  const tick = num(fieldOf(config, "tick_rate_hz"));
  const snapshot = num(fieldOf(config, "snapshot_hz"));
  const delay = num(fieldOf(config, "interpolation_delay_ms"));
  const rewind = num(fieldOf(config, "rewind_bound_ms"));
  const bandwidth = num(fieldOf(config, "bandwidth_budget_kbps"));

  check(tick !== null && tick > 0, "N1", "net/netconfig.json: tick_rate_hz must be a positive number of simulation ticks per second");
  check(snapshot !== null && snapshot > 0, "N1", "net/netconfig.json: snapshot_hz must be a positive number of snapshots per second");
  check(delay !== null && delay >= 0, "N1", "net/netconfig.json: interpolation_delay_ms must be a number >= 0");
  check(rewind !== null && rewind > 0, "N1", "net/netconfig.json: rewind_bound_ms must be a positive number");
  check(bandwidth !== null && bandwidth > 0, "N8", "net/netconfig.json: bandwidth_budget_kbps must be a positive number per player - the delta payload is sized against it");

  if (tick !== null && genre in BANDS) {
    const band = BANDS[genre];
    if (tick < band.low || tick > band.high) {
      const justification = clean(fieldOf(config, "tick_rate_justification"));
      check(
        justification.length >= 40,
        "N4",
        `net/netconfig.json: tick_rate_hz ${tick} is outside this skill's ${genre} convention band ${band.low}-${band.high} Hz - the band is a convention, not a law, so an out-of-band rate is allowed only with tick_rate_justification (>= 40 chars) naming what in this game requires it`,
      );
    }
  }

  if (tick !== null && snapshot !== null) {
    check(
      snapshot <= tick,
      "N6",
      `net/netconfig.json: snapshot_hz ${snapshot} exceeds tick_rate_hz ${tick} - the server cannot send more snapshots than the simulation produces`,
    );
  }

  if (snapshot !== null) {
    const interval = 1000 / snapshot;
    if (delay !== null) {
      check(
        delay + 1e-9 >= interval,
        "N5",
        `net/netconfig.json: interpolation_delay_ms ${delay} is shorter than one snapshot interval (${interval.toFixed(1)} ms at ${snapshot} Hz) - the client would not have a complete second snapshot and would have to render in the future, which is a stall waiting for the packet it has not received`,
      );
    }
  }

  if (rewind !== null) {
    check(
      rewind <= 1000,
      "N7",
      `net/netconfig.json: rewind_bound_ms ${rewind} exceeds 1000 ms - a bound that large lets a player with a one-second connection hit targets that have long left the spot`,
    );
    if (delay !== null) {
      check(
        rewind >= delay,
        "N7",
        `net/netconfig.json: rewind_bound_ms ${rewind} is shorter than interpolation_delay_ms ${delay} - the shooter is already shown ${delay} ms in the past, so a smaller rewind bound cannot cover its own view delay and every shot is validated against a stale position the shooter never saw`,
      );
    }
  }

  const state = clean(fieldOf(fieldOf(config, "transport"), "state"));
  const events = clean(fieldOf(fieldOf(config, "transport"), "events"));

  check(
    TRANSPORT_STATE.includes(state),
    "N9",
    `net/netconfig.json: transport.state "${state}" - state updates must be unreliable or unreliable_sequenced. Reliable-ordered state stalls every entity behind one lost packet`,
  );
  check(
    events === "reliable_ordered",
    "N9",
    `net/netconfig.json: transport.events "${events}" - events must be reliable_ordered; a lost loot grant or ability cast is a permanent desync`,
  );

  const blend = num(fieldOf(fieldOf(config, "correction"), "blend_units"));
  const snapThreshold = num(fieldOf(fieldOf(config, "correction"), "snap_threshold_units"));

  check(blend !== null && blend > 0, "N10", "net/netconfig.json: correction.blend_units must be above 0 - corrections inside this distance are smoothed, not snapped");
  check(snapThreshold !== null && snapThreshold > 0, "N10", "net/netconfig.json: correction.snap_threshold_units must be above 0");
  if (blend !== null && snapThreshold !== null) {
    check(
      blend < snapThreshold,
      "N10",
      `net/netconfig.json: correction.blend_units ${blend} must be below snap_threshold_units ${snapThreshold} - otherwise every correction snaps and the smoothing band is empty, which is the rubber-banding players report`,
    );
  }

  const latency = num(fieldOf(fieldOf(config, "drill"), "latency_ms"));
  const loss = num(fieldOf(fieldOf(config, "drill"), "loss_pct"));
  const desync = num(fieldOf(fieldOf(config, "drill"), "max_desync_units"));
  const drillLog = clean(fieldOf(fieldOf(config, "drill"), "log"));

  check(
    latency !== null && latency >= 150,
    "N12",
    `net/netconfig.json: drill.latency_ms ${latency ?? "missing"} - this skill's drill bar is 150 ms RTT and 2% loss. Localhost is not a drill, and a run at 0 ms proves nothing about the reconciliation loop`,
  );
  check(
    loss !== null && loss >= 2,
    "N12",
    `net/netconfig.json: drill.loss_pct ${loss ?? "missing"} must be at least 2 - a reliable localhost run never exercises interpolation, prediction replay or the resend path`,
  );
  check(
    desync !== null && desync >= 0,
    "N12",
    `net/netconfig.json: drill.max_desync_units ${desync ?? "missing"} must be the divergence actually observed in the drill (units, >= 0)`,
  );

  if (snapThreshold !== null && desync !== null) {
    check(
      snapThreshold > desync,
      "N11",
      `net/netconfig.json: correction.snap_threshold_units ${snapThreshold} does not exceed the drill's observed desync ${desync} units - every correction would snap. Raise the threshold or fix the reconciliation`,
    );
  }

  if (isPlaceholder(drillLog)) {
    check(false, "N12", `net/netconfig.json: drill.log is empty - the drill must write a log the reviewer can read`);
  } else {
    const logPath = join(root, drillLog);
    const inside = relative(root, resolve(root, drillLog));
    check(
      !inside.startsWith("..") && !isAbsolute(inside),
      "N12",
      `net/netconfig.json: drill.log "${drillLog}" resolves outside the project root`,
    );
    check(
      existsSync(logPath) && statSync(logPath).isFile(),
      "N12",
      `net/netconfig.json: drill.log "${drillLog}" does not exist - record the run, do not describe it`,
    );
    if (existsSync(logPath) && statSync(logPath).isFile()) {
      check(
        statSync(logPath).size >= 200,
        "N12",
        `net/netconfig.json: drill.log "${drillLog}" is ${statSync(logPath).size} bytes - a real 150 ms / 2% loss run produces at least a session summary; this is not evidence`,
      );
    }
  }

  if (authority !== null && config !== null) {
    const predicted = authority.data.filter((row) => row.owner === "predicted");
    if (predicted.length === 0) {
      const reason = clean(fieldOf(fieldOf(config, "prediction"), "exempt_reason"));
      check(
        reason.length >= 80,
        "A14",
        "net/authority.csv has no owner=predicted row and net/netconfig.json prediction.exempt_reason is missing or under 80 characters - a design with no client prediction must say in writing what in this game makes prediction unnecessary, not omit it",
      );
    }
  }
}

// ---------------------------------------------------------------- failures.csv

const REQUIRED_FAILURES = [
  "packet_loss",
  "high_latency",
  "desync",
  "disconnect_mid_trade",
  "reconnect",
  "tick_overrun",
  "clock_skew",
];

const failures = readTable("net/failures.csv");

if (failures !== null) {
  checkColumns("net/failures.csv", failures.header, ["failure", "response", "code_path"], ["notes"], "F1");

  const present = new Map();
  for (const row of failures.data) {
    present.set(clean(row.failure), row);

    check(
      !isPlaceholder(row.response),
      "F3",
      `net/failures.csv row ${row.__line} "${row.failure}": response is empty or a placeholder - say what the design does, in one sentence`,
    );
    check(
      clean(row.response).length >= 20,
      "F3",
      `net/failures.csv row ${row.__line} "${row.failure}": response "${row.response}" is under 20 characters - name the mechanism, not "handled"`,
    );

    checkLocator("net/failures.csv", row, "code_path", "F4");
  }

  for (const required of REQUIRED_FAILURES) {
    check(
      present.has(required),
      "F2",
      `net/failures.csv: missing the "${required}" row - every network failure the design claims to survive must name its code path`,
    );
  }
}

// ---------------------------------------------------------------- report

if (violations.length === 0) {
  console.log(`game-netcode gate: PASS (${checks} checks, 0 violations) - root ${root}`);
  process.exit(EXIT_PASS);
}

violations.sort((a, b) => (a.rule === b.rule ? a.message.localeCompare(b.message) : a.rule.localeCompare(b.rule)));

console.error(`game-netcode gate: FAIL - ${violations.length} violation(s) in ${checks} checks - root ${root}`);
for (const violation of violations) {
  console.error(`  ${violation.rule}  ${violation.message}`);
}
console.error("");
console.error("This design is not executable until every line above is fixed. Schemas: templates/ in the game-netcode skill.");
process.exit(EXIT_VIOLATIONS);
