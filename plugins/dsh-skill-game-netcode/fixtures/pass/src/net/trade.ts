// A trade is a single backend transaction; the netcode only closes the session.
export function abandonTrade(world: World, tradeId: string): void {
  world.trades.markAbandoned(tradeId);
  world.sessions.invalidate(tradeId);
}