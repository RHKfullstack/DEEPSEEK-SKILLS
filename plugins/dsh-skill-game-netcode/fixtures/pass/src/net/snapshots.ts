// Snapshot ring buffer plus interpolation for every remote entity.
import type { EntitySnapshot, EntityState, SnapshotBuffer } from "./types.js";

export function pushSnapshot(buffer: SnapshotBuffer, snapshot: EntitySnapshot): void {
  buffer.entries.push(snapshot);
  if (buffer.entries.length > buffer.capacity) buffer.entries.shift();
  buffer.latestTick = snapshot.tick;
}

export function interpolate(buffer: SnapshotBuffer, renderTick: number): EntityState[] {
  const [older, newer] = pairAround(buffer, renderTick);
  const alpha = (renderTick - older.tick) / (newer.tick - older.tick);
  return older.entities.map((entity) => lerpEntity(entity, newer, alpha));
}