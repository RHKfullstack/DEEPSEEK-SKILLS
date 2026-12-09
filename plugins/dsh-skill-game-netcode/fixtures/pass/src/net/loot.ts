// The server rolls every drop. The client is told what it received.
import { rollTable } from "./tables.js";

export function rollDrop(world: World, killerId: string, tableId: string) {
  const table = world.tables.get(tableId);
  const drop = rollTable(table, world.random);
  world.inventory.add(killerId, drop);
  return drop;
}