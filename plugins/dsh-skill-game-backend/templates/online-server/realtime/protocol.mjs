/**
 * Owns the realtime wire contract, simulation constants and strict message validation.
 *
 * This is the opt-in realtime gateway contract, separate from the HTTPS idle API in server/.
 * All gameplay clocks are simulation ticks. Client wall-clock fields are never trusted.
 */

export const PROTOCOL_VERSION = 1;

export const TICK_RATE_HZ = 60;
export const SNAPSHOT_HZ = 20;
export const TICK_MS = 1000 / TICK_RATE_HZ;
export const SNAPSHOT_INTERVAL_MS = 1000 / SNAPSHOT_HZ;
export const SNAPSHOT_EVERY_TICKS = TICK_RATE_HZ / SNAPSHOT_HZ;

export const INTERPOLATION_DELAY_MS = 100;
export const REWIND_BOUND_MS = 200;
export const BANDWIDTH_BUDGET_KBPS = 64;

export const CORRECTION_BLEND_UNITS = 0.25;
export const CORRECTION_SNAP_THRESHOLD_UNITS = 1.0;
export const MOVEMENT_TOLERANCE_MS = 100;

export const MAX_SPEED_UNITS_PER_SEC = 6;
export const ARENA_WIDTH = 100;
export const ARENA_HEIGHT = 100;

export const WEAPON_DAMAGE = 25;
export const WEAPON_RANGE_UNITS = 60;
export const HIT_RADIUS_UNITS = 2.5;
export const FIRE_COOLDOWN_TICKS = 12;

export const ENEMY_MAX_HP = 100;
export const ENEMY_RESPAWN_TICKS = 30;
export const KILL_BOUNTY_GOLD = 10;
export const KILL_SCORE = 100;
export const HISTORY_CAPACITY = 128;

export const MAX_INPUT_QUEUE = 8;
export const MAX_MESSAGE_BYTES = 8192;
export const EVENT_RETRY_MS = 250;
export const PING_INTERVAL_MS = 250;

export const SERVER_DEFAULTS = Object.freeze({
  tickRateHz: TICK_RATE_HZ,
  snapshotHz: SNAPSHOT_HZ,
  interpolationDelayMs: INTERPOLATION_DELAY_MS,
  rewindBoundMs: REWIND_BOUND_MS,
  bandwidthBudgetKbps: BANDWIDTH_BUDGET_KBPS,
  correctionBlendUnits: CORRECTION_BLEND_UNITS,
  correctionSnapThresholdUnits: CORRECTION_SNAP_THRESHOLD_UNITS,
  movementToleranceMs: MOVEMENT_TOLERANCE_MS,
  maxSpeedUnitsPerSec: MAX_SPEED_UNITS_PER_SEC,
  weaponDamage: WEAPON_DAMAGE,
  weaponRangeUnits: WEAPON_RANGE_UNITS,
  hitRadiusUnits: HIT_RADIUS_UNITS,
  fireCooldownTicks: FIRE_COOLDOWN_TICKS,
});

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function hasOnlyKeys(object, allowedKeys) {
  return Object.keys(object).every((key) => allowedKeys.includes(key));
}

export function isFiniteNumber(value) {
  return typeof value === "number" && Number.isFinite(value);
}

export function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

export function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

export function isShortString(value, maxLength) {
  return typeof value === "string" && value.length <= maxLength;
}

const INPUT_KEYS = Object.freeze(["type", "seq", "moveX", "moveY"]);
const FIRE_EVENT_KEYS = Object.freeze(["type", "seq", "kind", "aimX", "aimY", "viewTimeMs"]);

/**
 * Validates one unreliable movement input. Unknown fields such as hp, x, y, speed, dt or gold
 * are refused instead of silently ignored, so forged state never reaches the simulation.
 */
export function validateInputMessage(message) {
  if (!isPlainObject(message)) return { ok: false, code: "input_not_object" };
  if (!hasOnlyKeys(message, INPUT_KEYS)) return { ok: false, code: "input_unknown_field" };
  if (message.type !== "input") return { ok: false, code: "input_bad_type" };
  if (!isPositiveInteger(message.seq)) return { ok: false, code: "input_bad_seq" };
  if (!isFiniteNumber(message.moveX) || !isFiniteNumber(message.moveY)) {
    return { ok: false, code: "input_bad_move" };
  }
  return { ok: true };
}

/**
 * Validates one reliable client event. Only a fire intent with an aim point and the client's
 * view time is accepted; damage, hp, kill, reward and loot fields are never part of the schema.
 */
export function validateClientEventMessage(message) {
  if (!isPlainObject(message)) return { ok: false, code: "event_not_object" };
  if (message.type !== "event") return { ok: false, code: "event_bad_type" };
  if (!isPositiveInteger(message.seq)) return { ok: false, code: "event_bad_seq" };
  if (message.kind !== "fire") return { ok: false, code: "event_unknown_kind" };
  if (!hasOnlyKeys(message, FIRE_EVENT_KEYS)) return { ok: false, code: "event_unknown_field" };
  if (!isFiniteNumber(message.aimX) || !isFiniteNumber(message.aimY)) {
    return { ok: false, code: "event_bad_aim" };
  }
  if (message.aimX < 0 || message.aimX > ARENA_WIDTH || message.aimY < 0 || message.aimY > ARENA_HEIGHT) {
    return { ok: false, code: "event_aim_out_of_bounds" };
  }
  if (!isFiniteNumber(message.viewTimeMs)) return { ok: false, code: "event_bad_view_time" };
  return { ok: true };
}

export function validateHelloMessage(message) {
  if (!isPlainObject(message)) return { ok: false, code: "hello_not_object" };
  if (!hasOnlyKeys(message, ["type", "name", "resumeToken"])) return { ok: false, code: "hello_unknown_field" };
  if (message.type !== "hello") return { ok: false, code: "hello_bad_type" };
  if (message.name !== undefined && !isShortString(message.name, 32)) return { ok: false, code: "hello_bad_name" };
  if (message.resumeToken !== undefined && !isShortString(message.resumeToken, 128)) {
    return { ok: false, code: "hello_bad_resume_token" };
  }
  return { ok: true };
}

export function validatePingMessage(message) {
  if (!isPlainObject(message)) return false;
  if (!hasOnlyKeys(message, ["type", "id", "t0"])) return false;
  if (message.type !== "ping") return false;
  return isPositiveInteger(message.id) && isFiniteNumber(message.t0);
}

export function validateEventAckMessage(message) {
  if (!isPlainObject(message)) return false;
  if (!hasOnlyKeys(message, ["type", "seq"])) return false;
  return message.type === "eventAck" && isNonNegativeInteger(message.seq);
}

export function validateCosmeticMessage(message) {
  if (!isPlainObject(message)) return { ok: false, code: "cosmetic_not_object" };
  if (!hasOnlyKeys(message, ["type", "text"])) return { ok: false, code: "cosmetic_unknown_field" };
  if (message.type !== "cosmetic") return { ok: false, code: "cosmetic_bad_type" };
  if (!isShortString(message.text, 120)) return { ok: false, code: "cosmetic_bad_text" };
  return { ok: true };
}

export function roundTo(value, digits = 3) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
