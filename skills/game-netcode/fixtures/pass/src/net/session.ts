// Session tokens, reconnect and desync logging.
import type { Session, World } from "./types.js";

export function resume(world: World, token: string): Session | null {
  const session = world.sessions.get(token);
  if (!session || session.expiresAt < world.now) return null;
  world.clients.join(session.playerId, world.tick);
  return session;
}

export function logDesync(world: World, playerId: string, client: Snapshot, server: Snapshot) {
  world.desyncLog.write({
    playerId,
    tick: world.tick,
    client,
    server,
    deltaUnits: distance(client.position, server.position),
  });
  world.clients.correct(playerId, server);
}