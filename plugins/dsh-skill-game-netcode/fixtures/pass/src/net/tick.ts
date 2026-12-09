// Fixed-step simulation tick with a per-tick budget and cosmetic shedding.
export function runTick(world: World): void {
  const startedAt = nowMs();
  world.stepGameplay();
  if (nowMs() - startedAt > world.tickBudgetMs) world.cosmeticsDropped = true;
  else world.flushCosmetics();
}