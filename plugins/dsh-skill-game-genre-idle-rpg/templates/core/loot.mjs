// Owns drops: weighted tables, a rarity roll for items, and a pity counter per table that
// guarantees the table's chase item after a fixed number of misses.

function rollRarity(idx, rng, entry) {
  if (entry.rarity) return entry.rarity;
  return rng.weighted([...idx.rarities.values()]).id;
}

export function rollTable(idx, tableId, rng, save) {
  const table = idx.loot.get(tableId);
  const drops = [];
  for (let i = 0; i < (table.rolls ?? 1); i++) {
    let entry = rng.weighted(table.entries);
    const pity = table.pity;
    if (pity) {
      const misses = (save.pity[tableId] ?? 0) + 1;
      if (entry.item === pity.guarantee) save.pity[tableId] = 0;
      else if (misses >= pity.afterRolls) {
        entry = table.entries.find((e) => e.item === pity.guarantee);
        save.pity[tableId] = 0;
      } else save.pity[tableId] = misses;
    }
    if (entry.none) continue;
    drops.push(entry.item ? { item: entry.item, rarity: rollRarity(idx, rng, entry) } : { currency: entry.currency, amount: entry.amount });
  }
  return drops;
}
