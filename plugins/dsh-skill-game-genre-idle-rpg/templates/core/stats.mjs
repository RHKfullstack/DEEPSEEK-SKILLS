// Owns every stat number: hero stats from level, gear and pets; enemy stats from level; one power
// metric for the HUD and for the balance simulation.

export const SCALED = ["hp", "atk", "def"];
export const FLAT = ["spd", "crit", "critDmg"];

function scaled(base, growth, level) {
  const out = {};
  for (const k of SCALED) out[k] = base[k] * Math.pow(growth?.[k] ?? 1, level - 1);
  for (const k of FLAT) out[k] = base[k];
  return out;
}

/**
 * gearItems: [{ item, rarity }] already equipped. Item stats on hp/atk/def are fractions (+0.1 = +10%);
 * spd, crit and critDmg are added as they are. A rarity multiplies the item's stats.
 * petBonus: { hp, atk, def } fractions shared by the whole team.
 */
export function heroStats(idx, heroId, level, gearItems = [], petBonus = {}) {
  const hero = idx.heroes.get(heroId);
  const s = scaled(hero.base, hero.growth, level);
  const pct = { hp: petBonus.hp ?? 0, atk: petBonus.atk ?? 0, def: petBonus.def ?? 0 };
  for (const g of gearItems) {
    const item = idx.items.get(g.item);
    const mult = idx.rarities.get(g.rarity)?.mult ?? 1;
    for (const [k, v] of Object.entries(item.stats)) {
      if (SCALED.includes(k)) pct[k] += v * mult;
      else s[k] += v * mult;
    }
  }
  for (const k of SCALED) s[k] = Math.round(s[k] * (1 + pct[k]));
  s.crit = Math.min(s.crit, 1);
  return s;
}

export function enemyStats(idx, enemyId, level) {
  const enemy = idx.enemies.get(enemyId);
  const growth = idx.data.enemyGrowth ?? {};
  const s = scaled(enemy.base, growth, level);
  for (const k of SCALED) s[k] = Math.round(s[k]);
  return s;
}

/** Expected damage per second times effective health, square-rooted to stay readable. */
export function unitPower(s) {
  const dps = s.atk * s.spd * (1 + s.crit * (s.critDmg - 1));
  const ehp = s.hp * (1 + s.def / 100);
  return Math.round(Math.sqrt(dps * ehp));
}

export function teamPower(statsList) {
  return statsList.reduce((n, s) => n + unitPower(s), 0);
}
