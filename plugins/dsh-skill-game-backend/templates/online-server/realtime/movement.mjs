/** Owns pure shared movement math used by both server simulation and client prediction replay. */

import { ARENA_HEIGHT, ARENA_WIDTH, MAX_SPEED_UNITS_PER_SEC } from "./protocol.mjs";

/** Clamps each axis to [-1, 1] and normalizes diagonal movement to unit length. */
export function normalizeMoveVector(moveX, moveY) {
  let x = Math.max(-1, Math.min(1, moveX));
  let y = Math.max(-1, Math.min(1, moveY));
  const length = Math.hypot(x, y);
  if (length > 1) {
    x /= length;
    y /= length;
  }
  return { x, y };
}

export function distance2D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Shared by server simulation and client prediction replay so both integrate movement identically.
 * moveX / moveY are clamped and normalized, so a forged speed multiplier cannot exceed MAX_SPEED.
 */
export function stepPlayerMovement(position, moveX, moveY, dtSec) {
  const move = normalizeMoveVector(moveX, moveY);
  const maxStep = MAX_SPEED_UNITS_PER_SEC * dtSec;
  return {
    x: Math.max(0, Math.min(ARENA_WIDTH, position.x + move.x * maxStep)),
    y: Math.max(0, Math.min(ARENA_HEIGHT, position.y + move.y * maxStep)),
  };
}

/** Deterministic patrol path of the server-controlled training enemy, in arena units. */
export function enemyPositionAtTick(tick) {
  return {
    x: 60 + 15 * Math.cos(tick * 0.006),
    y: 50 + 12 * Math.sin(tick * 0.008),
  };
}
