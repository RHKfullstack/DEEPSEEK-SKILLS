import test from "node:test";
import assert from "node:assert/strict";
import {
  AuthoritativeSimulation,
  distance2D,
  stepPlayerMovement,
} from "../../realtime/simulation.mjs";
import {
  ENEMY_MAX_HP,
  ENEMY_RESPAWN_TICKS,
  FIRE_COOLDOWN_TICKS,
  HISTORY_CAPACITY,
  HIT_RADIUS_UNITS,
  KILL_BOUNTY_GOLD,
  KILL_SCORE,
  MAX_INPUT_QUEUE,
  MAX_SPEED_UNITS_PER_SEC,
  REWIND_BOUND_MS,
  TICK_MS,
  WEAPON_DAMAGE,
} from "../../realtime/protocol.mjs";

const close = (actual, expected, tolerance = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
};

function fireAtCurrentEnemy(sim, player, extra = {}) {
  return sim.applyFire(player, {
    type: "event",
    seq: 1,
    kind: "fire",
    aimX: sim.enemy.x,
    aimY: sim.enemy.y,
    viewTimeMs: sim.timeMs,
    ...extra,
  });
}

test("movement inputs are clamped to max speed, reject forged fields and ignore stale sequences", () => {
  const sim = new AuthoritativeSimulation();
  const player = sim.spawnPlayer("mover");
  assert.deepEqual({ x: player.x, y: player.y }, { x: 35, y: 50 });

  const forged = sim.receiveInput(player, {
    type: "input",
    seq: 1,
    moveX: 1,
    moveY: 0,
    hp: 9999,
    x: 99,
    y: 0,
    gold: 9999,
    speed: 100,
    dt: 10,
  });
  assert.equal(forged.accepted, false);
  assert.equal(forged.rejected, true);
  assert.equal(forged.code, "input_unknown_field");
  assert.deepEqual({ x: player.x, y: player.y, hp: player.hp, gold: player.gold }, { x: 35, y: 50, hp: 100, gold: 0 });

  assert.equal(sim.receiveInput(player, { type: "input", seq: 1, moveX: Number.NaN, moveY: 0 }).code, "input_bad_move");
  assert.equal(sim.receiveInput(player, { type: "input", seq: 0, moveX: 1, moveY: 0 }).code, "input_bad_seq");
  assert.equal(sim.receiveInput(player, { type: "input", seq: 1.5, moveX: 1, moveY: 0 }).code, "input_bad_seq");
  assert.equal(sim.receiveInput(player, { type: "input", seq: 1, moveX: "1", moveY: 0 }).code, "input_bad_move");
  assert.equal(sim.receiveInput(player, { type: "event", seq: 1, moveX: 1, moveY: 0 }).code, "input_bad_type");

  // One input is one 60 Hz movement step; 60 sequential inputs move exactly 6 world units.
  for (let tick = 0; tick < 60; tick += 1) {
    const stepInput = sim.receiveInput(player, { type: "input", seq: 2 + tick, moveX: 100, moveY: 0 });
    assert.equal(stepInput.accepted, true);
    sim.step();
  }
  close(player.x, 35 + MAX_SPEED_UNITS_PER_SEC, 1e-9);
  close(player.y, 50, 1e-9);
  assert.equal(player.lastAppliedInputSeq, 61);
  assert.equal(sim.stats.inputsApplied, 60);

  // Flooding the queue cannot move faster: one input is applied per tick, only 8 may queue.
  let acceptedFlood = 0;
  let rejectedOverflow = 0;
  for (let index = 0; index < MAX_INPUT_QUEUE + 2; index += 1) {
    const result = sim.receiveInput(player, { type: "input", seq: 100 + index, moveX: 100, moveY: 100 });
    if (result.accepted) acceptedFlood += 1;
    if (result.rejected && result.code === "input_queue_overflow") rejectedOverflow += 1;
  }
  assert.equal(acceptedFlood, MAX_INPUT_QUEUE);
  assert.equal(rejectedOverflow, 2);
  const before = { x: player.x, y: player.y };
  sim.step();
  const oneTickMove = distance2D(before, player);
  close(oneTickMove, (MAX_SPEED_UNITS_PER_SEC * TICK_MS) / 1000, 1e-9);
  assert.equal(player.inputQueue.length, MAX_INPUT_QUEUE - 1);

  for (let tick = 0; tick < MAX_INPUT_QUEUE - 1; tick += 1) sim.step();
  const totalMove = distance2D({ x: 41, y: 50 }, player);
  assert.ok(totalMove <= (MAX_SPEED_UNITS_PER_SEC * MAX_INPUT_QUEUE * TICK_MS) / 1000 + 1e-9);
  const stoppedAt = { x: player.x, y: player.y };
  sim.step();
  assert.deepEqual({ x: player.x, y: player.y }, stoppedAt);

  const stale = sim.receiveInput(player, { type: "input", seq: 105, moveX: 1, moveY: 0 });
  assert.equal(stale.accepted, false);
  assert.equal(stale.rejected, false);
  assert.equal(stale.code, "stale_input");

  // Arena boundary clamp.
  const edge = stepPlayerMovement({ x: 99.95, y: 0.02 }, 1, -1, 1);
  assert.ok(edge.x <= 100 && edge.y >= 0);
});

test("fire cooldown is enforced on simulation ticks and spamming cannot deal extra damage", () => {
  const sim = new AuthoritativeSimulation();
  const player = sim.spawnPlayer("shooter");
  assert.equal(sim.tick, 0);

  const first = fireAtCurrentEnemy(sim, player);
  assert.equal(first.accepted, true);
  assert.equal(first.hit, true);
  assert.equal(first.damage, WEAPON_DAMAGE);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);
  assert.equal(player.cooldownUntilTick, FIRE_COOLDOWN_TICKS);

  for (let attempt = 0; attempt < 50; attempt += 1) {
    const spam = fireAtCurrentEnemy(sim, player, { seq: 2 + attempt });
    assert.equal(spam.accepted, false);
    assert.equal(spam.code, "cooldown");
  }
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);
  assert.equal(sim.stats.shotsAccepted, 1);
  assert.equal(sim.stats.shotsRejectedCooldown, 50);

  for (let tick = 0; tick < FIRE_COOLDOWN_TICKS - 1; tick += 1) {
    sim.step();
    const early = fireAtCurrentEnemy(sim, player, { seq: 100 + tick });
    assert.equal(early.code, "cooldown");
  }
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);

  sim.step();
  assert.equal(sim.tick, FIRE_COOLDOWN_TICKS);
  const second = fireAtCurrentEnemy(sim, player, { seq: 200 });
  assert.equal(second.accepted, true);
  assert.equal(second.hit, true);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - 2 * WEAPON_DAMAGE);
  assert.equal(sim.stats.shotsAccepted, 2);
  assert.equal(player.hp, 100);
});

test("forged damage, hp, kill and reward fields are rejected without touching state", () => {
  const sim = new AuthoritativeSimulation();
  const player = sim.spawnPlayer("cheater");
  const base = { type: "event", seq: 1, kind: "fire", aimX: sim.enemy.x, aimY: sim.enemy.y, viewTimeMs: sim.timeMs };
  const forgedVariants = [
    { damage: 9999 },
    { hp: 0 },
    { gold: 9999 },
    { score: 9999 },
    { rewardId: "kill:enemy-1:1" },
    { kill: true },
    { targetHp: 0 },
    { clientTimeMs: 999999 },
  ];
  for (const extra of forgedVariants) {
    const result = sim.applyFire(player, { ...base, ...extra });
    assert.equal(result.accepted, false);
    assert.equal(result.rejected, true);
    assert.equal(result.code, "event_unknown_field");
  }
  const badKind = sim.applyFire(player, { ...base, kind: "grant_reward" });
  assert.equal(badKind.code, "event_unknown_kind");
  assert.equal(sim.applyFire(player, { ...base, aimX: Number.NaN }).code, "event_bad_aim");
  assert.equal(sim.applyFire(player, { ...base, aimX: Number.POSITIVE_INFINITY }).code, "event_bad_aim");
  assert.equal(sim.applyFire(player, { ...base, aimY: 101 }).code, "event_aim_out_of_bounds");
  assert.equal(sim.applyFire(player, { ...base, viewTimeMs: "0" }).code, "event_bad_view_time");
  assert.equal(sim.applyFire(player, { ...base, seq: 0 }).code, "event_bad_seq");
  assert.equal(sim.applyFire(player, [base]).code, "event_not_object");

  assert.equal(sim.enemy.hp, ENEMY_MAX_HP);
  assert.equal(sim.enemy.alive, true);
  assert.equal(player.gold, 0);
  assert.equal(player.score, 0);
  assert.equal(player.hp, 100);
  assert.equal(sim.stats.shotsAccepted, 0);
  assert.equal(sim.stats.shotsRejectedValidation, forgedVariants.length + 7);
});

test("lag compensation rewinds targets only inside the rewind bound", () => {
  const sim = new AuthoritativeSimulation();
  const player = sim.spawnPlayer("shooter");
  for (let tick = 0; tick < 180; tick += 1) sim.step();
  assert.equal(sim.tick, 180);
  close(sim.timeMs, 3000, 1e-6);

  const targetTime = sim.timeMs - 150;
  const rewound = sim.enemyHistory.find((entry) => Math.abs(entry.timeMs - targetTime) < 1e-6);
  assert.ok(rewound, "history must contain the target 150 ms back");
  const hit = sim.applyFire(player, {
    type: "event",
    seq: 1,
    kind: "fire",
    aimX: rewound.x,
    aimY: rewound.y,
    viewTimeMs: targetTime,
  });
  assert.equal(hit.accepted, true);
  assert.equal(hit.hit, true);
  assert.ok(Math.abs(hit.rewindMs - 150) < 1e-6);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);

  for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
  const tooOld = sim.applyFire(player, {
    type: "event",
    seq: 2,
    kind: "fire",
    aimX: 75,
    aimY: 50,
    viewTimeMs: sim.timeMs - 5000,
  });
  assert.equal(tooOld.accepted, true);
  assert.equal(tooOld.hit, false);
  assert.equal(tooOld.rewindMs, REWIND_BOUND_MS);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);

  for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
  const future = sim.applyFire(player, {
    type: "event",
    seq: 3,
    kind: "fire",
    aimX: sim.enemy.x,
    aimY: sim.enemy.y,
    viewTimeMs: sim.timeMs + 5000,
  });
  assert.equal(future.accepted, true);
  assert.equal(future.hit, true);
  assert.equal(future.rewindMs, 0);
  assert.ok(sim.stats.rewindMsMax <= REWIND_BOUND_MS + 1e-9);
  assert.ok(sim.stats.rewindMsMax >= REWIND_BOUND_MS - 1e-9);

  for (let tick = 0; tick < 200; tick += 1) sim.step();
  assert.equal(sim.enemyHistory.length, HISTORY_CAPACITY);
  assert.equal(sim.enemyHistory.at(-1).tick, sim.tick);
  assert.ok(sim.enemyHistory[0].timeMs >= sim.timeMs - HISTORY_CAPACITY * TICK_MS - 1e-6);
});

test("hit validation requires live target, aim inside hit radius and weapon range", () => {
  const sim = new AuthoritativeSimulation();
  const player = sim.spawnPlayer("shooter");
  sim.step();

  const offAim = sim.applyFire(player, {
    type: "event",
    seq: 1,
    kind: "fire",
    aimX: sim.enemy.x + HIT_RADIUS_UNITS + 0.5,
    aimY: sim.enemy.y,
    viewTimeMs: sim.timeMs,
  });
  assert.equal(offAim.accepted, true);
  assert.equal(offAim.hit, false);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP);

  for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
  const insideRadius = sim.applyFire(player, {
    type: "event",
    seq: 2,
    kind: "fire",
    aimX: sim.enemy.x + HIT_RADIUS_UNITS - 0.1,
    aimY: sim.enemy.y,
    viewTimeMs: sim.timeMs,
  });
  assert.equal(insideRadius.hit, true);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);

  player.x = 0;
  player.y = 0;
  for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
  assert.ok(distance2D(player, sim.enemy) > 60);
  const outOfRange = fireAtCurrentEnemy(sim, player, { seq: 3 });
  assert.equal(outOfRange.accepted, true);
  assert.equal(outOfRange.hit, false);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);

  player.x = 35;
  player.y = 50;
  sim.enemy.alive = false;
  sim.enemy.respawnAtTick = sim.tick + 10000;
  for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
  const deadTarget = sim.applyFire(player, {
    type: "event",
    seq: 4,
    kind: "fire",
    aimX: sim.enemyHistory.at(-1).x,
    aimY: sim.enemyHistory.at(-1).y,
    viewTimeMs: sim.timeMs,
  });
  assert.equal(deadTarget.accepted, true);
  assert.equal(deadTarget.hit, false);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP - WEAPON_DAMAGE);
});

test("kill grants one server-owned reward, is idempotent and enemy respawns with full hp", () => {
  const sim = new AuthoritativeSimulation();
  const player = sim.spawnPlayer("killer");
  const other = sim.spawnPlayer("bystander");
  sim.step();
  const results = [];
  for (let shot = 0; shot < 4; shot += 1) {
    if (shot > 0) for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
    results.push(fireAtCurrentEnemy(sim, player, { seq: shot + 1 }));
  }
  assert.deepEqual(results.slice(0, 3).map((result) => result.hit), [true, true, true]);
  assert.deepEqual(results.slice(0, 3).map((result) => result.reward), [null, null, null]);
  assert.equal(results[3].hit, true);
  assert.equal(results[3].damage, WEAPON_DAMAGE);
  assert.equal(results[3].events[0].kind, "shot_hit");
  assert.equal(results[3].events[1].kind, "enemy_killed");
  assert.deepEqual(results[3].reward, {
    rewardId: "kill:enemy-1:1",
    source: "enemy_kill",
    targetId: "enemy-1",
    gold: KILL_BOUNTY_GOLD,
    score: KILL_SCORE,
  });
  assert.equal(player.gold, KILL_BOUNTY_GOLD);
  assert.equal(player.score, KILL_SCORE);
  assert.equal(other.gold, 0);
  assert.equal(other.score, 0);
  assert.equal(sim.enemy.alive, false);
  assert.equal(sim.enemy.hp, 0);
  assert.equal(sim.stats.kills, 1);
  assert.equal(sim.stats.rewardsGranted, 1);

  assert.equal(sim.grantKillReward(player, sim.enemy), null);
  assert.equal(player.gold, KILL_BOUNTY_GOLD);
  assert.equal(sim.stats.rewardsGranted, 1);

  for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
  const shotWhileDead = fireAtCurrentEnemy(sim, player, { seq: 10 });
  assert.equal(shotWhileDead.accepted, true);
  assert.equal(shotWhileDead.hit, false);
  assert.equal(player.gold, KILL_BOUNTY_GOLD);

  for (let tick = 0; tick < ENEMY_RESPAWN_TICKS; tick += 1) sim.step();
  assert.equal(sim.enemy.alive, true);
  assert.equal(sim.enemy.hp, ENEMY_MAX_HP);
  for (let shot = 0; shot < 4; shot += 1) {
    if (shot > 0) for (let tick = 0; tick < FIRE_COOLDOWN_TICKS; tick += 1) sim.step();
    const result = fireAtCurrentEnemy(sim, player, { seq: 20 + shot });
    if (shot === 3) assert.equal(result.reward.rewardId, "kill:enemy-1:2");
  }
  assert.equal(player.gold, 2 * KILL_BOUNTY_GOLD);
  assert.equal(player.score, 2 * KILL_SCORE);
  assert.equal(sim.stats.kills, 2);
  assert.equal(sim.stats.rewardsGranted, 2);

  const first = sim.queueServerEvent(player, { kind: "shot_hit", damage: 25 });
  const second = sim.queueServerEvent(player, { kind: "reward_granted", gold: 10 });
  assert.deepEqual([first.seq, second.seq], [1, 2]);
  sim.ackServerEvents(player, 1);
  assert.deepEqual(player.pendingEvents.map((event) => event.seq), [2]);
  sim.ackServerEvents(player, 0);
  assert.deepEqual(player.pendingEvents.map((event) => event.seq), [2]);
  sim.ackServerEvents(player, 2);
  assert.deepEqual(player.pendingEvents, []);
  assert.equal(player.lastAckedServerEventSeq, 2);
});

test("snapshot carries the recipient ack, own authoritative values and other players only", () => {
  const sim = new AuthoritativeSimulation();
  const first = sim.spawnPlayer("first");
  const second = sim.spawnPlayer("second");
  sim.receiveInput(first, { type: "input", seq: 1, moveX: 1, moveY: 0 });
  sim.step();
  const snapshot = sim.snapshotFor(first, 9);
  assert.equal(snapshot.type, "snapshot");
  assert.equal(snapshot.seq, 9);
  assert.equal(snapshot.ack, 1);
  assert.equal(snapshot.you.hp, 100);
  assert.equal(snapshot.you.gold, 0);
  assert.deepEqual(snapshot.players.map((player) => player.id), [second.id]);
  assert.deepEqual(Object.keys(snapshot.enemies[0]).sort(), ["alive", "hp", "id", "x", "y"]);
  assert.ok(!("hp" in snapshot.players[0]), "remote player snapshots do not expose mutable hp authority");
});
