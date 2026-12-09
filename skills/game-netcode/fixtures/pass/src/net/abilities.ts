// Ability cooldowns are enforced on the server tick, not the client clock.
export function castAbility(world: World, playerId: string, abilityId: string) {
  const ability = world.abilities.get(abilityId);
  const readyAt = world.cooldowns.readyAt(playerId, abilityId);
  if (world.tick < readyAt) return { ok: false, reason: "on_cooldown" };
  world.cooldowns.set(playerId, abilityId, world.tick + ability.cooldownTicks);
  return { ok: true };
}