// Server-side spend validation. The client sends an intent, never a balance.
export function spend(world: World, playerId: string, itemId: string, price: number) {
  const wallet = world.wallets.get(playerId);
  if (wallet.balance < price) return { ok: false, reason: "insufficient_funds" };
  wallet.balance -= price;
  world.inventory.add(playerId, itemId);
  return { ok: true, balance: wallet.balance };
}