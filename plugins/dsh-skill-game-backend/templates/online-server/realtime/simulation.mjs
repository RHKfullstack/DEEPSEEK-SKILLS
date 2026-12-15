/**
 * Owns the deterministic server-side arena simulation: movement clamps, tick-based fire cooldown,
 * bounded lag-compensation rewind, server-computed damage/hp and exactly-once kill rewards.
 *
 * All gameplay decisions use the simulation tick clock (timeMs = tick * TICK_MS), never a client
 * wall clock or client-supplied damage, hp, position or reward value.
 */

import { randomBytes } from "node:crypto";
import {
  ENEMY_MAX_HP,
  ENEMY_RESPAWN_TICKS,
  FIRE_COOLDOWN_TICKS,
  HISTORY_CAPACITY,
  HIT_RADIUS_UNITS,
  KILL_BOUNTY_GOLD,
  KILL_SCORE,
  MAX_INPUT_QUEUE,
  REWIND_BOUND_MS,
  TICK_MS,
  WEAPON_DAMAGE,
  WEAPON_RANGE_UNITS,
  roundTo,
  validateClientEventMessage,
  validateInputMessage,
} from "./protocol.mjs";
import {
  distance2D,
  enemyPositionAtTick,
  normalizeMoveVector,
  stepPlayerMovement,
} from "./movement.mjs";

export { distance2D, enemyPositionAtTick, normalizeMoveVector, stepPlayerMovement };

const SPAWN_POINTS = Object.freeze([
  { x: 35, y: 50 },
  { x: 42, y: 60 },
  { x: 30, y: 65 },
  { x: 65, y: 25 },
  { x: 25, y: 25 },
  { x: 70, y: 75 },
]);

export class AuthoritativeSimulation {
  constructor({ nowMs = 0 } = {}) {
    this.tick = 0;
    this.timeMs = nowMs;
    this.players = new Map();
    this.nextPlayerNumber = 1;
    this.grantedRewardIds = new Set();
    const start = enemyPositionAtTick(0);
    this.enemy = {
      id: "enemy-1",
      x: start.x,
      y: start.y,
      hp: ENEMY_MAX_HP,
      maxHp: ENEMY_MAX_HP,
      alive: true,
      respawnAtTick: 0,
    };
    this.enemyHistory = [{ tick: 0, timeMs: 0, x: start.x, y: start.y, hp: ENEMY_MAX_HP, alive: true }];
    this.stats = {
      inputsAccepted: 0,
      inputsApplied: 0,
      inputsRejected: 0,
      inputsStale: 0,
      shotsAccepted: 0,
      shotsRejectedCooldown: 0,
      shotsRejectedValidation: 0,
      shotsRejectedState: 0,
      hits: 0,
      misses: 0,
      kills: 0,
      totalDamage: 0,
      rewardsGranted: 0,
      rewindMsSum: 0,
      rewindMsMax: 0,
      rewindMsMin: null,
    };
  }

  spawnPlayer(name = "player") {
    const index = this.nextPlayerNumber - 1;
    const spawn = SPAWN_POINTS[index % SPAWN_POINTS.length];
    const id = `p${this.nextPlayerNumber}`;
    this.nextPlayerNumber += 1;
    const player = {
      id,
      name,
      resumeToken: randomBytes(16).toString("hex"),
      x: spawn.x,
      y: spawn.y,
      hp: 100,
      maxHp: 100,
      gold: 0,
      score: 0,
      alive: true,
      lastQueuedInputSeq: 0,
      lastAppliedInputSeq: 0,
      inputQueue: [],
      cooldownUntilTick: 0,
      lastProcessedClientEventSeq: 0,
      nextServerEventSeq: 1,
      lastAckedServerEventSeq: 0,
      pendingEvents: [],
      disconnectedAtTick: null,
      connected: false,
    };
    this.players.set(id, player);
    return player;
  }

  /**
   * Validates one unreliable input frame and enqueues it. Extra fields (hp, x, y, speed, dt,
   * gold...) are rejected by validateInputMessage. At most one queued input is applied per tick,
   * so sending faster than 60 Hz cannot increase movement speed.
   */
  receiveInput(player, message) {
    const check = validateInputMessage(message);
    if (!check.ok) {
      this.stats.inputsRejected += 1;
      return { accepted: false, rejected: true, code: check.code };
    }
    if (message.seq <= player.lastQueuedInputSeq) {
      this.stats.inputsStale += 1;
      return { accepted: false, rejected: false, code: "stale_input" };
    }
    if (player.inputQueue.length >= MAX_INPUT_QUEUE) {
      this.stats.inputsRejected += 1;
      return { accepted: false, rejected: true, code: "input_queue_overflow" };
    }
    const move = normalizeMoveVector(message.moveX, message.moveY);
    player.inputQueue.push({ seq: message.seq, moveX: move.x, moveY: move.y });
    player.lastQueuedInputSeq = message.seq;
    this.stats.inputsAccepted += 1;
    return { accepted: true };
  }

  /** Advances the fixed-step simulation by exactly one tick. */
  step() {
    this.tick += 1;
    this.timeMs = this.tick * TICK_MS;
    if (!this.enemy.alive && this.tick >= this.enemy.respawnAtTick) {
      this.enemy.alive = true;
      this.enemy.hp = ENEMY_MAX_HP;
    }
    const enemyPos = enemyPositionAtTick(this.tick);
    this.enemy.x = enemyPos.x;
    this.enemy.y = enemyPos.y;

    for (const player of this.players.values()) {
      if (player.inputQueue.length === 0) continue;
      const input = player.inputQueue.shift();
      const next = stepPlayerMovement(player, input.moveX, input.moveY, TICK_MS / 1000);
      player.x = next.x;
      player.y = next.y;
      player.lastAppliedInputSeq = input.seq;
      this.stats.inputsApplied += 1;
    }

    this.enemyHistory.push({
      tick: this.tick,
      timeMs: this.timeMs,
      x: this.enemy.x,
      y: this.enemy.y,
      hp: this.enemy.hp,
      alive: this.enemy.alive,
    });
    if (this.enemyHistory.length > HISTORY_CAPACITY) this.enemyHistory.shift();
    return this.tick;
  }

  /** Returns the newest recorded enemy position at or before targetTimeMs. */
  sampleEnemyHistory(targetTimeMs) {
    let chosen = this.enemyHistory[0];
    for (const entry of this.enemyHistory) {
      if (entry.timeMs <= targetTimeMs + 1e-9) chosen = entry;
      else break;
    }
    return chosen;
  }

  recordRewind(rewindMs) {
    this.stats.rewindMsSum += rewindMs;
    this.stats.rewindMsMax = Math.max(this.stats.rewindMsMax, rewindMs);
    this.stats.rewindMsMin = this.stats.rewindMsMin === null ? rewindMs : Math.min(this.stats.rewindMsMin, rewindMs);
  }

  /**
   * Processes one fire intent. Cooldown is measured in simulation ticks, targets are rewound to
   * the shooter's view time clamped to REWIND_BOUND_MS, and hit detection, damage, hp and rewards
   * are computed here from server constants. Returns the events the gateway should emit.
   */
  applyFire(player, message) {
    const check = validateClientEventMessage(message);
    if (!check.ok) {
      this.stats.shotsRejectedValidation += 1;
      return { accepted: false, rejected: true, code: check.code };
    }
    if (!player.alive) {
      this.stats.shotsRejectedState += 1;
      return { accepted: false, rejected: true, code: "player_dead" };
    }
    if (this.tick < player.cooldownUntilTick) {
      this.stats.shotsRejectedCooldown += 1;
      return { accepted: false, rejected: true, code: "cooldown" };
    }

    const nowMs = this.timeMs;
    const requestedRewindMs = nowMs - message.viewTimeMs;
    const clampedRewindMs = Math.min(REWIND_BOUND_MS, Math.max(0, requestedRewindMs));
    const rewound = this.sampleEnemyHistory(nowMs - clampedRewindMs);

    player.cooldownUntilTick = this.tick + FIRE_COOLDOWN_TICKS;
    this.stats.shotsAccepted += 1;
    this.recordRewind(clampedRewindMs);

    const aimDistance = distance2D({ x: message.aimX, y: message.aimY }, { x: rewound.x, y: rewound.y });
    const rangeDistance = distance2D(player, { x: rewound.x, y: rewound.y });
    const hit =
      this.enemy.alive &&
      rewound.alive &&
      rewound.hp > 0 &&
      aimDistance <= HIT_RADIUS_UNITS &&
      rangeDistance <= WEAPON_RANGE_UNITS;

    if (!hit) {
      this.stats.misses += 1;
      return { accepted: true, hit: false, rewindMs: clampedRewindMs, events: [] };
    }

    const previousHp = this.enemy.hp;
    const damage = WEAPON_DAMAGE;
    this.enemy.hp = Math.max(0, this.enemy.hp - damage);
    const appliedDamage = previousHp - this.enemy.hp;
    this.stats.hits += 1;
    this.stats.totalDamage += appliedDamage;

    const events = [
      {
        kind: "shot_hit",
        targetId: this.enemy.id,
        by: player.id,
        damage: appliedDamage,
        enemyHp: this.enemy.hp,
        rewindMs: roundTo(clampedRewindMs, 2),
      },
    ];
    let reward = null;
    if (this.enemy.hp === 0) {
      this.enemy.alive = false;
      this.enemy.respawnAtTick = this.tick + ENEMY_RESPAWN_TICKS;
      this.stats.kills += 1;
      reward = this.grantKillReward(player, this.enemy);
      events.push({
        kind: "enemy_killed",
        targetId: this.enemy.id,
        by: player.id,
        respawnAtTick: this.enemy.respawnAtTick,
      });
    }
    return { accepted: true, hit: true, damage: appliedDamage, rewindMs: clampedRewindMs, events, reward };
  }

  /** Grants the kill bounty once per kill id; repeated calls for the same reward id return null. */
  grantKillReward(player, enemy) {
    const rewardId = `kill:${enemy.id}:${this.stats.kills}`;
    if (this.grantedRewardIds.has(rewardId)) return null;
    this.grantedRewardIds.add(rewardId);
    player.gold += KILL_BOUNTY_GOLD;
    player.score += KILL_SCORE;
    this.stats.rewardsGranted += 1;
    return {
      rewardId,
      source: "enemy_kill",
      targetId: enemy.id,
      gold: KILL_BOUNTY_GOLD,
      score: KILL_SCORE,
    };
  }

  /** Queues a reliable ordered server event for one player. */
  queueServerEvent(player, event) {
    const queued = { seq: player.nextServerEventSeq, ...event, sentCount: 0 };
    player.nextServerEventSeq += 1;
    player.pendingEvents.push(queued);
    return queued;
  }

  /** Removes every server event up to and including seq once the client acknowledges it. */
  ackServerEvents(player, seq) {
    if (!Number.isInteger(seq) || seq <= player.lastAckedServerEventSeq) return;
    player.lastAckedServerEventSeq = seq;
    player.pendingEvents = player.pendingEvents.filter((event) => event.seq > player.lastAckedServerEventSeq);
  }

  /** Builds the per-player snapshot; the recipient gets an ack for its last applied input seq. */
  snapshotFor(player, seq) {
    const players = [];
    for (const other of this.players.values()) {
      if (other.id === player.id) continue;
      players.push({ id: other.id, x: roundTo(other.x, 5), y: roundTo(other.y, 5) });
    }
    return {
      type: "snapshot",
      v: 1,
      seq,
      tick: this.tick,
      t: roundTo(this.timeMs, 4),
      ack: player.lastAppliedInputSeq,
      you: {
        x: roundTo(player.x, 5),
        y: roundTo(player.y, 5),
        hp: player.hp,
        gold: player.gold,
        score: player.score,
      },
      players,
      enemies: [
        {
          id: this.enemy.id,
          x: roundTo(this.enemy.x, 5),
          y: roundTo(this.enemy.y, 5),
          hp: this.enemy.hp,
          alive: this.enemy.alive,
        },
      ],
    };
  }
}
