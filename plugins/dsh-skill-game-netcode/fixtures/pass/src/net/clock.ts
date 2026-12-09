// Server time is the only truth for gameplay; the client estimate is display only.
export function serverTime(world: World): number {
  return world.serverTime;
}