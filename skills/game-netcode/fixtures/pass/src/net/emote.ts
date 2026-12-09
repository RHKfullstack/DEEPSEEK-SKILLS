// Cosmetics are relayed and never affect gameplay state.
export function onEmote(world: World, playerId: string, emoteId: string): void {
  world.relay("emote", { playerId, emoteId });
}