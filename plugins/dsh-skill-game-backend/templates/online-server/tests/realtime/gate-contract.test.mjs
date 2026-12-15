import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as protocol from "../../realtime/protocol.mjs";
import { REALTIME_AUTHORITY_POLICY, REALTIME_FAILURE_POLICY } from "../../realtime/net-policy.mjs";
import { locateMarker } from "../../scripts/source-locator.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const ch = text[index];
    if (quoted) {
      if (ch === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch !== "\r") cell += ch;
  }
  if (cell !== "" || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((cells) => cells.some((value) => value.trim() !== ""));
}

function table(relativePath) {
  const text = readFileSync(join(ROOT, relativePath), "utf8").replace(/^\uFEFF/, "");
  const rows = parseCsv(text);
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const data = rows.slice(1).map((cells, index) => {
    const record = { __line: index + 2 };
    header.forEach((name, column) => {
      record[name] = String(cells[column] ?? "").trim();
    });
    return record;
  });
  return { header, data };
}

function assertLocatorResolves(locator, label) {
  const match = locator.match(/^(.*):(\d+)$/);
  assert.ok(match, `${label}: locator must be path:line, got "${locator}"`);
  const target = resolve(ROOT, match[1]);
  const inside = relative(ROOT, target);
  assert.ok(!inside.startsWith("..") && !isAbsolute(inside), `${label}: ${locator} escapes root`);
  assert.ok(existsSync(target) && statSync(target).isFile(), `${label}: file missing for ${locator}`);
  const lines = readFileSync(target, "utf8").split(/\r?\n/).length;
  const line = Number(match[2]);
  assert.ok(line >= 1 && line <= lines, `${label}: line ${line} outside ${locator} (${lines} lines)`);
}

test("net/netconfig.json matches the realtime protocol constants and the measured drill", () => {
  const config = JSON.parse(readFileSync(join(ROOT, "net", "netconfig.json"), "utf8"));
  const log = readFileSync(join(ROOT, "net", "drill.log"), "utf8");
  assert.equal(config.genre, "coop");
  assert.equal(config.tick_rate_hz, protocol.TICK_RATE_HZ);
  assert.equal(config.snapshot_hz, protocol.SNAPSHOT_HZ);
  assert.equal(config.interpolation_delay_ms, protocol.INTERPOLATION_DELAY_MS);
  assert.equal(config.rewind_bound_ms, protocol.REWIND_BOUND_MS);
  assert.equal(config.bandwidth_budget_kbps, protocol.BANDWIDTH_BUDGET_KBPS);
  assert.equal(config.transport.state, "unreliable_sequenced");
  assert.equal(config.transport.events, "reliable_ordered");
  assert.equal(config.correction.blend_units, protocol.CORRECTION_BLEND_UNITS);
  assert.equal(config.correction.snap_threshold_units, protocol.CORRECTION_SNAP_THRESHOLD_UNITS);
  assert.equal(config.drill.latency_ms, 150);
  assert.equal(config.drill.loss_pct, 2);
  assert.equal(config.drill.log, "net/drill.log");
  assert.ok(config.tick_rate_justification.length >= 40, "out-of-band coop tick rate needs a concrete justification");
  assert.equal(typeof config.drill.max_desync_units, "number");

  assert.ok(statSync(join(ROOT, "net", "drill.log")).size >= 200, "drill log must be real evidence, not a stub");
  assert.match(log, /transport: loopback WebSocket \+ local impairment relay \(application-frame delay\/drop, not kernel netem\)/);
  assert.match(log, /^configured_latency_rtt_ms 150\s+configured_loss_pct 2\s/m);
  assert.match(log, /^tick_rate_hz 60\s+snapshot_hz 20\s+interpolation_delay_ms 100\s+rewind_bound_ms 200/m);
  const rtt = Number(log.match(/^measured_rtt_ms mean=([0-9.]+)/m)?.[1]);
  assert.ok(Number.isFinite(rtt) && rtt >= 150, `measured mean RTT ${rtt} must include the 150 ms relay delay`);
  const observedLoss = Number(log.match(/^observed_loss_pct ([0-9.]+)/m)?.[1]);
  assert.ok(Number.isFinite(observedLoss) && observedLoss > 0 && observedLoss < 6, `observed loss ${observedLoss}`);
  const c2sDropped = Number(log.match(/^impairment c2s total=\d+ forwarded=\d+ dropped=(\d+)/m)?.[1]);
  const s2cDropped = Number(log.match(/^impairment s2c total=\d+ forwarded=\d+ dropped=(\d+)/m)?.[1]);
  assert.ok(c2sDropped > 0 && s2cDropped > 0, "the impairment relay must really have dropped frames both ways");
  const inputsLost = Number(log.match(/inputs_lost_in_relay (\d+)/)?.[1]);
  const snapshotsLost = Number(log.match(/snapshots_lost_in_relay (\d+)/)?.[1]);
  assert.ok(inputsLost > 0 && snapshotsLost > 0);
  const maxDesync = Number(log.match(/^max_positional_desync_units ([0-9.]+)/m)?.[1]);
  assert.equal(maxDesync, config.drill.max_desync_units, "netconfig drill.max_desync_units must be the observed value");
  assert.ok(config.correction.snap_threshold_units > config.drill.max_desync_units);
  assert.match(log, /^reconcile_events [1-9]\d*\s+blended_corrections [1-9]\d*\s+.*\bsnap_events 0/m);
  assert.match(log, /^final_divergence_units 0\s+permanent_divergence 0\s+drained yes/m);
  assert.match(log, /^result PASS - /m);
  const ticks = Number(log.match(/^ticks_simulated (\d+)/m)?.[1]);
  assert.ok(ticks >= 30 * protocol.TICK_RATE_HZ * 0.8, `expected ~30 s of ticks, saw ${ticks}`);
  const bandwidth = Number(log.match(/^bandwidth observed_mean_kbps_per_player=([0-9.]+)\s+observed_peak_rolling_kbps=([0-9.]+)\s+budget_kbps=(\d+)/m)?.[1]);
  assert.ok(Number.isFinite(bandwidth) && bandwidth <= config.bandwidth_budget_kbps);
  assert.doesNotMatch(log, /TODO|TBD|placeholder|fake/i);
});

test("net/authority.csv records realtime prediction and server-owned reward paths with resolving code locators", () => {
  const { header, data } = table("net/authority.csv");
  assert.deepEqual(header, ["system", "owner", "reward", "reconcile", "tolerance_ms", "reject_rule", "evidence", "notes"]);
  const bySystem = new Map(data.map((row) => [row.system, row]));
  for (const system of [
    "realtime_movement",
    "remote_player_position",
    "enemy_position",
    "damage_hit",
    "health_state",
    "reward_grant",
    "fire_rate_cooldown",
    "realtime_chat_emote",
  ]) {
    assert.ok(bySystem.has(system), `missing realtime authority row ${system}`);
  }
  const movement = bySystem.get("realtime_movement");
  assert.equal(movement.owner, "predicted");
  assert.equal(movement.reward, "no");
  assert.equal(movement.reconcile, "rollback");
  assert.equal(movement.reject_rule, "clamp");
  assert.equal(movement.tolerance_ms, String(protocol.MOVEMENT_TOLERANCE_MS));
  assert.match(movement.evidence, /^realtime\/prediction\.mjs:\d+$/);
  for (const system of ["damage_hit", "health_state", "reward_grant", "fire_rate_cooldown"]) {
    const row = bySystem.get(system);
    assert.equal(row.owner, "server", `${system} must be server-owned`);
    assert.equal(row.reward, "yes", `${system} must be marked as a reward-bearing path`);
    assert.ok(["reject", "clamp", "rollback"].includes(row.reject_rule));
    assert.match(row.evidence, /^realtime\/(simulation|server)\.mjs:\d+$/);
  }
  for (const system of ["remote_player_position", "enemy_position"]) {
    const row = bySystem.get(system);
    assert.equal(row.owner, "server");
    assert.equal(row.reconcile, "interpolate");
    assert.match(row.evidence, /^realtime\/interpolation\.mjs:\d+$/);
  }
  assert.equal(bySystem.get("realtime_chat_emote").owner, "relayed");
  assert.equal(bySystem.get("realtime_chat_emote").reward, "no");

  for (const row of data) {
    assert.match(row.system, /^[a-z][a-z0-9_]*$/);
    assert.ok(["server", "client", "predicted", "relayed"].includes(row.owner), row.system);
    assert.ok(["none", "interpolate", "rollback", "snap"].includes(row.reconcile), row.system);
    assert.ok(["reject", "clamp", "rollback", "ignore"].includes(row.reject_rule), row.system);
    assert.ok(/^\d+$/.test(row.tolerance_ms), row.system);
    assertLocatorResolves(row.evidence, `authority ${row.system}`);
    if (row.reward === "yes") {
      assert.equal(row.owner, "server", `reward path ${row.system} cannot be client-owned`);
      assert.notEqual(row.reject_rule, "ignore", `reward path ${row.system} cannot ignore rejects`);
    }
    if (row.owner === "predicted") {
      assert.equal(row.reconcile, "rollback");
      assert.ok(Number(row.tolerance_ms) > 0);
    }
    if (row.owner === "relayed") assert.ok(["none", "snap"].includes(row.reconcile));
  }
});

test("net/failures.csv covers all seven failures for both channels with resolving realtime code paths", () => {
  const { header, data } = table("net/failures.csv");
  assert.deepEqual(header, ["failure", "response", "code_path", "notes"]);
  const byFailure = new Map(data.map((row) => [row.failure, row]));
  for (const required of ["packet_loss", "high_latency", "desync", "disconnect_mid_trade", "reconnect", "tick_overrun", "clock_skew"]) {
    assert.ok(byFailure.has(required), `missing HTTP failure row ${required}`);
    const realtime = byFailure.get(`realtime_${required}`);
    assert.ok(realtime, `missing realtime failure row realtime_${required}`);
    assert.ok(realtime.response.length >= 20, `realtime_${required} response too short`);
    assert.match(realtime.code_path, /^realtime\/(client|prediction|interpolation|simulation|server)\.mjs:\d+$/);
  }
  for (const row of data) {
    assert.ok(row.response.length >= 20, `failure ${row.failure} response too short`);
    assertLocatorResolves(row.code_path, `failure ${row.failure}`);
  }
  assert.equal(byFailure.get("realtime_desync").code_path, "realtime/prediction.mjs:116");
  assert.ok(byFailure.get("realtime_packet_loss").response.toLowerCase().includes("resend"));
  assert.ok(byFailure.get("realtime_reconnect").response.includes("resume token"));
});

test("realtime/net-policy.mjs regenerates the appended CSV rows byte-for-byte for export-net integration", () => {
  const csvCell = (value) => {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  const generatedAuthority = REALTIME_AUTHORITY_POLICY.map((row) =>
    [row.system, row.owner, row.reward, row.reconcile, row.toleranceMs, row.rejectRule, locateMarker(row.file, row.marker), row.notes]
      .map(csvCell)
      .join(","),
  );
  const generatedFailures = REALTIME_FAILURE_POLICY.map((row) =>
    [row.failure, row.response, locateMarker(row.file, row.marker), row.notes].map(csvCell).join(","),
  );
  const authorityLines = readFileSync(join(ROOT, "net", "authority.csv"), "utf8").trimEnd().split("\n");
  const failureLines = readFileSync(join(ROOT, "net", "failures.csv"), "utf8").trimEnd().split("\n");
  assert.deepEqual(authorityLines.slice(-REALTIME_AUTHORITY_POLICY.length), generatedAuthority);
  assert.deepEqual(failureLines.slice(-REALTIME_FAILURE_POLICY.length), generatedFailures);
});
