import test from "node:test";
import assert from "node:assert/strict";
import { PredictionController } from "../../realtime/prediction.mjs";
import { SnapshotInterpolator } from "../../realtime/interpolation.mjs";
import { distance2D, stepPlayerMovement } from "../../realtime/movement.mjs";
import {
  CORRECTION_BLEND_UNITS,
  CORRECTION_SNAP_THRESHOLD_UNITS,
  INTERPOLATION_DELAY_MS,
  MAX_SPEED_UNITS_PER_SEC,
  MOVEMENT_TOLERANCE_MS,
  SNAPSHOT_INTERVAL_MS,
  TICK_MS,
} from "../../realtime/protocol.mjs";

const DT = TICK_MS / 1000;

function advance(pos, inputs) {
  let current = { ...pos };
  for (const input of inputs) current = stepPlayerMovement(current, input.moveX, input.moveY, DT);
  return current;
}

function makeSnapshot(seq, ack, you) {
  return {
    type: "snapshot",
    seq,
    tick: seq * 3,
    t: seq * 50,
    ack,
    you: { x: you.x, y: you.y, hp: 100, gold: 0, score: 0 },
    players: [],
    enemies: [{ id: "enemy-1", x: 60, y: 50, hp: 100, alive: true }],
  };
}

test("prediction uses the shared movement step and matches an authoritative snapshot with ack of all inputs", () => {
  const controller = new PredictionController({ startX: 35, startY: 50 });
  const moves = [
    { moveX: 1, moveY: 0 },
    { moveX: 0.6, moveY: 0.8 },
    { moveX: -1, moveY: 0.2 },
    { moveX: 0, moveY: -1 },
    { moveX: 2, moveY: 2 },
  ];
  const inputs = moves.map((move) => controller.applyLocalInput(move.moveX, move.moveY));
  assert.deepEqual(inputs.map((input) => input.seq), [1, 2, 3, 4, 5]);
  assert.equal(controller.pendingInputs.length, 5);
  const expected = advance({ x: 35, y: 50 }, moves);
  assert.deepEqual(controller.predicted, expected);

  const result = controller.reconcile(makeSnapshot(1, 5, expected));
  assert.equal(result.stale, false);
  assert.ok(result.error < 1e-9);
  assert.equal(result.snapped, false);
  assert.equal(result.blended, false);
  assert.equal(controller.pendingInputs.length, 0);
  assert.equal(controller.metrics.reconcileEvents, 0);
  assert.equal(controller.metrics.blendedCorrections, 0);
  assert.equal(controller.metrics.snapEvents, 0);
  assert.deepEqual(controller.predicted, expected);
  assert.deepEqual(controller.serverPos, expected);
  assert.deepEqual(controller.visualOffset, { x: 0, y: 0 });
});

test("partial acknowledgement rewinds to the server state and replays every unacknowledged input", () => {
  const controller = new PredictionController({ startX: 35, startY: 50 });
  const initial = controller.reconcile(makeSnapshot(1, 0, { x: 35, y: 50 }));
  assert.equal(initial.stale, false);
  assert.equal(initial.error, 0);
  const moves = [
    { moveX: 0.8, moveY: 0.2 },
    { moveX: 0.8, moveY: 0.2 },
    { moveX: 1, moveY: 0 },
    { moveX: 1, moveY: 0 },
    { moveX: 0, moveY: 1 },
  ];
  for (const move of moves) controller.applyLocalInput(move.moveX, move.moveY);
  const authoritative2 = advance({ x: 35, y: 50 }, moves.slice(0, 2));
  const result = controller.reconcile(makeSnapshot(2, 2, authoritative2));
  assert.equal(result.stale, false);
  assert.ok(result.error < 1e-9);
  assert.equal(controller.pendingInputs.length, 3);
  assert.deepEqual(controller.pendingInputs.map((input) => input.seq), [3, 4, 5]);
  const expected = advance(authoritative2, moves.slice(2));
  assert.deepEqual(controller.predicted, expected);
  assert.equal(controller.metrics.reconcileEvents, 0);

  // The next snapshot acknowledges all five inputs.
  const done = controller.reconcile(makeSnapshot(3, 5, expected));
  assert.ok(done.error < 1e-9);
  assert.equal(controller.pendingInputs.length, 0);
});

test("corrections inside blend_units and tolerance are smoothly blended, never snapped", () => {
  const controller = new PredictionController({ startX: 35, startY: 50 });
  controller.reconcile(makeSnapshot(1, 0, { x: 35, y: 50 }));
  assert.equal(controller.toleranceUnits, (MAX_SPEED_UNITS_PER_SEC * MOVEMENT_TOLERANCE_MS) / 1000);
  assert.ok(controller.toleranceUnits > CORRECTION_BLEND_UNITS);

  controller.applyLocalInput(1, 0);
  const oldPredicted = { ...controller.predicted };
  const smallError = 0.1;
  assert.ok(smallError <= CORRECTION_BLEND_UNITS);
  const serverPos = { x: oldPredicted.x - smallError, y: oldPredicted.y };
  const result = controller.reconcile(makeSnapshot(2, 1, serverPos));
  assert.equal(result.blended, true);
  assert.equal(result.snapped, false);
  assert.ok(Math.abs(result.error - smallError) < 1e-9);
  assert.equal(controller.metrics.blendedCorrections, 1);
  assert.equal(controller.metrics.fullySmoothedCorrections, 1);
  assert.equal(controller.metrics.snapEvents, 0);
  assert.ok(Math.abs(controller.metrics.maxDesyncUnits - smallError) < 1e-9);
  assert.deepEqual(controller.predicted, serverPos);

  // The logical position was corrected, but the visual offset preserves continuity and decays.
  const rendered = controller.renderPosition();
  assert.ok(Math.abs(rendered.x - oldPredicted.x) < 1e-9);
  const offsetBefore = Math.abs(controller.visualOffset.x);
  controller.tickVisual(DT);
  assert.ok(Math.abs(controller.visualOffset.x) < offsetBefore);
  for (let tick = 0; tick < 30; tick += 1) controller.tickVisual(DT);
  assert.ok(Math.abs(controller.visualOffset.x) < 1e-4);
  assert.equal(controller.visualOffset.x, 0);
});

test("corrections between blend/tolerance and snap threshold use partial blending; large desync snaps", () => {
  const toleranceOnly = new PredictionController({ startX: 35, startY: 50 });
  toleranceOnly.reconcile(makeSnapshot(1, 0, { x: 35, y: 50 }));
  toleranceOnly.applyLocalInput(1, 0);
  const old1 = { ...toleranceOnly.predicted };
  const mediumError = 0.5; // > blend_units 0.25, <= toleranceUnits 0.6
  const result1 = toleranceOnly.reconcile(makeSnapshot(2, 1, { x: old1.x - mediumError, y: old1.y }));
  assert.equal(result1.blended, true);
  assert.equal(result1.snapped, false);
  assert.equal(toleranceOnly.metrics.toleranceSmoothedCorrections, 1);
  assert.ok(Math.abs(toleranceOnly.visualOffset.x - mediumError) < 1e-9);

  const partial = new PredictionController({ startX: 35, startY: 50 });
  partial.reconcile(makeSnapshot(1, 0, { x: 35, y: 50 }));
  partial.applyLocalInput(1, 0);
  const old2 = { ...partial.predicted };
  const partialError = 0.8; // > toleranceUnits 0.6, <= snap threshold 1.0
  assert.ok(partialError > partial.toleranceUnits && partialError <= CORRECTION_SNAP_THRESHOLD_UNITS);
  const result2 = partial.reconcile(makeSnapshot(2, 1, { x: old2.x - partialError, y: old2.y }));
  assert.equal(result2.blended, true);
  assert.equal(result2.snapped, false);
  assert.equal(partial.metrics.partialBlends, 1);
  assert.ok(Math.abs(partial.visualOffset.x - partialError * 0.5) < 1e-9);

  const snapping = new PredictionController({ startX: 35, startY: 50 });
  snapping.reconcile(makeSnapshot(1, 0, { x: 35, y: 50 }));
  snapping.applyLocalInput(1, 0);
  const old3 = { ...snapping.predicted };
  const largeError = CORRECTION_SNAP_THRESHOLD_UNITS + 0.5;
  const serverAt = { x: old3.x - largeError, y: old3.y };
  const result3 = snapping.reconcile(makeSnapshot(2, 1, serverAt));
  assert.equal(result3.snapped, true);
  assert.equal(result3.blended, false);
  assert.equal(snapping.metrics.snapEvents, 1);
  assert.deepEqual(snapping.visualOffset, { x: 0, y: 0 });
  assert.deepEqual(snapping.predicted, serverAt);
  assert.deepEqual(snapping.renderPosition(), serverAt);
  assert.ok(Math.abs(snapping.metrics.maxDesyncUnits - largeError) < 1e-9);
  assert.ok(snapping.metrics.maxDesyncUnits > CORRECTION_SNAP_THRESHOLD_UNITS);
});

test("stale snapshot sequences are ignored after reconciliation", () => {
  const controller = new PredictionController({ startX: 35, startY: 50 });
  controller.reconcile(makeSnapshot(1, 0, { x: 35, y: 50 }));
  controller.applyLocalInput(1, 0);
  const first = controller.reconcile(makeSnapshot(5, 1, { x: 35.1, y: 50 }));
  assert.equal(first.stale, false);
  const before = { predicted: { ...controller.predicted }, metrics: { ...controller.metrics } };
  const stale = controller.reconcile(makeSnapshot(4, 0, { x: 99, y: 99 }));
  assert.equal(stale.stale, true);
  assert.deepEqual(controller.predicted, before.predicted);
  assert.equal(controller.metrics.staleSnapshotsIgnored, 1);
  assert.equal(controller.metrics.reconcileEvents, before.metrics.reconcileEvents);
  assert.equal(controller.lastSnapshotSeq, 5);

  // Divergence helper measures the remaining gap against an authoritative snapshot.
  controller.applyLocalInput(0, 0);
  const snapshot = makeSnapshot(6, 2, { x: controller.predicted.x, y: controller.predicted.y });
  assert.ok(controller.divergenceFrom(snapshot) < 1e-9);
});

test("snapshot interpolator discards stale, duplicate and invalid frames", () => {
  const interpolator = new SnapshotInterpolator();
  assert.deepEqual(interpolator.add(null), { accepted: false, reason: "invalid_snapshot" });
  assert.deepEqual(interpolator.add({ type: "snapshot", seq: 0, t: 100 }), { accepted: false, reason: "invalid_snapshot" });
  assert.deepEqual(interpolator.add({ type: "snapshot", seq: 1, t: Number.NaN }), { accepted: false, reason: "invalid_snapshot" });
  assert.equal(interpolator.add(makeSnapshot(1, 0, { x: 1, y: 2 }), 0).accepted, true);
  assert.equal(interpolator.add(makeSnapshot(2, 0, { x: 1, y: 2 }), 50).accepted, true);
  assert.deepEqual(interpolator.add(makeSnapshot(2, 0, { x: 1, y: 2 }), 60), { accepted: false, reason: "stale_sequence" });
  assert.deepEqual(interpolator.add(makeSnapshot(1, 0, { x: 1, y: 2 }), 70), { accepted: false, reason: "stale_sequence" });
  assert.equal(interpolator.metrics.accepted, 2);
  assert.equal(interpolator.metrics.staleIgnored, 2);
  assert.equal(interpolator.metrics.invalidIgnored, 3);
  assert.equal(interpolator.snapshots.length, 2);
});

test("remote entities are rendered between bracketing snapshots at the interpolation delay", () => {
  const interpolator = new SnapshotInterpolator();
  const snapshot = (seq, t, x, y, hp = 100, alive = true) => ({
    type: "snapshot",
    seq,
    tick: seq * 3,
    t,
    ack: 0,
    you: { x: 0, y: 0, hp, gold: 0, score: 0 },
    players: [{ id: "p2", x: x + 1, y: y + 2 }],
    enemies: [{ id: "enemy-1", x, y, hp, alive }],
  });
  assert.equal(interpolator.add(snapshot(1, 1000, 0, 0, 100, true), 0).accepted, true);
  assert.equal(interpolator.add(snapshot(2, 1050, 10, 20, 75, true), 50).accepted, true);
  assert.equal(interpolator.add(snapshot(3, 1100, 20, 40, 50, false), 100).accepted, true);

  // At local time 125 the newest snapshot (t=1100, received at 100) renders at 1025.
  const renderTime = interpolator.renderServerTimeMs(125);
  assert.equal(renderTime, 1025);
  assert.ok(renderTime <= 1100 - INTERPOLATION_DELAY_MS + SNAPSHOT_INTERVAL_MS);
  const enemy = interpolator.sampleAt("enemies", "enemy-1", 125);
  assert.ok(Math.abs(enemy.x - 5) < 1e-9);
  assert.ok(Math.abs(enemy.y - 10) < 1e-9);
  assert.equal(enemy.interpolated, true);
  assert.ok(Math.abs(enemy.alpha - 0.5) < 1e-9);
  assert.equal(enemy.sourceSeqOlder, 1);
  assert.equal(enemy.sourceSeqNewer, 2);
  assert.equal(enemy.hp, 75);
  assert.equal(enemy.alive, true);

  const player = interpolator.sampleAt("players", "p2", 125);
  assert.ok(Math.abs(player.x - 6) < 1e-9);
  assert.ok(Math.abs(player.y - 12) < 1e-9);

  // Between snapshots t=1050 and t=1100 at exact midpoint 1075.
  const later = interpolator.sampleEntity("enemies", "enemy-1", 1075);
  assert.ok(Math.abs(later.x - 15) < 1e-9);
  assert.ok(Math.abs(later.y - 30) < 1e-9);
  assert.equal(later.hp, 50);
  assert.equal(later.alive, false);
  assert.equal(later.sourceSeqOlder, 2);
  assert.equal(later.sourceSeqNewer, 3);

  // At local time 175 the render clock advances locally to 1050.
  assert.equal(interpolator.renderServerTimeMs(175), 1050);
  const atSnapshot = interpolator.sampleAt("enemies", "enemy-1", 175);
  assert.ok(Math.abs(atSnapshot.x - 10) < 1e-9);
  assert.equal(atSnapshot.interpolated, false);

  // No extrapolation outside the buffered history.
  const before = interpolator.sampleEntity("enemies", "enemy-1", 0);
  assert.ok(Math.abs(before.x - 0) < 1e-9);
  assert.equal(before.interpolated, false);
  const after = interpolator.sampleEntity("enemies", "enemy-1", 99999);
  assert.ok(Math.abs(after.x - 20) < 1e-9);
  assert.equal(after.interpolated, false);
  assert.equal(interpolator.sampleEntity("players", "missing", 1025), null);
  assert.ok(interpolator.metrics.interpolatedSamples >= 2);

  // Buffer trims snapshots older than the two-second window but keeps at least two.
  for (let index = 0; index < 60; index += 1) {
    interpolator.add(snapshot(4 + index, 1150 + index * 50, index, 0), 200 + index * 50);
  }
  assert.ok(interpolator.snapshots.length >= 2);
  assert.ok(interpolator.snapshots.length < 60);
  assert.ok(interpolator.snapshots[0].t >= interpolator.lastAccepted.t - 2000);
});

test("distance helper and zero-delay interpolation boundary stay honest", () => {
  assert.ok(Math.abs(distance2D({ x: 0, y: 0 }, { x: 3, y: 4 }) - 5) < 1e-12);
  assert.ok(INTERPOLATION_DELAY_MS >= SNAPSHOT_INTERVAL_MS);
});
