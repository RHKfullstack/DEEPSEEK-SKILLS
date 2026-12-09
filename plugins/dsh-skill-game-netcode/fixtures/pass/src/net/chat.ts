// Chat is relayed. Moderation and persistence belong to game-backend.
export function onChat(world: World, playerId: string, text: string): void {
  world.relay("chat", { playerId, text: text.slice(0, 240) });
}