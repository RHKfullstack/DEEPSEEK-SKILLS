// Server-side hit validation. The client only ever sends a fire request.
import type { FireRequest, ServerPlayer, World } from "./types.js";

const MAX_REWIND_MS = 200;

export function validateFire(world: World, player: ServerPlayer, request: FireRequest) {
  const rewindMs = Math.min(world.serverTime - request.clientTime, MAX_REWIND_MS);
  const history = world.history.at(world.serverTime - rewindMs);
  const target = history.entity(request.targetId);
  if (!target || !lineOfFireHits(player, request.aim, target)) return { accepted: false };
  return { accepted: true, damage: weaponDamage(request.weapon) };
}

export function applyDamage(world: World, targetId: string, damage: number): void {
  const target = world.entity(targetId);
  target.health = Math.max(0, target.health - damage);
  world.events.push({ kind: "damage", targetId, damage });
}