// Owns the player's progress: a new save, the team as battle units, fighting a stage, rewards and
// first-clear unlocks, hero level-ups, gear equipping and the shop chest.

import { createRng } from "./rng.mjs";
import { heroStats, enemyStats, unitPower } from "./stats.mjs";
import { createBattle } from "./combat.mjs";
import { nextStageId } from "./data.mjs";
import { earn, spend, upgradeCost } from "./economy.mjs";
import { rollTable } from "./loot.mjs";
import { SAVE_VERSION } from "./save.mjs";
import { newQuestState, recordQuestEvent } from "./quests.mjs";

export function newSave(idx, now) {
  const start = [...idx.heroes.values()].filter((h) => h.unlock === "start").map((h) => h.id);
  if (start.length === 0) throw new Error('rpg-data: no hero has unlock "start"');
  const wallet = {};
  for (const c of idx.currencies) wallet[c] = 0;
  const save = {
    version: SAVE_VERSION,
    createdAt: now,
    lastSeen: now,
    wallet,
    heroes: Object.fromEntries(start.map((id) => [id, { level: 1 }])),
    team: start.slice(0, idx.maxTeam),
    bag: [],
    equipped: {},
    pets: [],
    stage: idx.stages[0].id,
    cleared: [],
    pity: {},
    nextUid: 1,
    totals: { battles: 0, playSeconds: 0, earned: {}, spent: {} },
    quests: newQuestState(now),
  };
  for (const [c, n] of Object.entries(idx.data.startWallet ?? {})) earn(save, c, n);
  return save;
}

export function canFight(save, stageId) {
  return save.stage === stageId || save.cleared.includes(stageId);
}

function petBonus(idx, save) {
  const bonus = { hp: 0, atk: 0, def: 0 };
  for (const id of save.pets) for (const [k, v] of Object.entries(idx.pets.get(id).bonus)) bonus[k] += v;
  return bonus;
}

function gearOf(save, heroId) {
  return Object.values(save.equipped[heroId] ?? {})
    .map((uid) => save.bag.find((b) => b.uid === uid))
    .filter(Boolean);
}

export function heroUnitStats(idx, save, heroId) {
  return heroStats(idx, heroId, save.heroes[heroId].level, gearOf(save, heroId), petBonus(idx, save));
}

export function teamUnits(idx, save) {
  return save.team.map((id) => {
    const hero = idx.heroes.get(id);
    return { id, art: hero.art, stats: heroUnitStats(idx, save, id), skills: hero.skills ?? [] };
  });
}

export function stageWaves(idx, stageId) {
  const stage = idx.stageById.get(stageId);
  return stage.waves.map((wave) =>
    wave.map((enemyId) => {
      const enemy = idx.enemies.get(enemyId);
      return { id: enemyId, art: enemy.art, stats: enemyStats(idx, enemyId, stage.enemyLevel), skills: enemy.skills ?? [] };
    }),
  );
}

/** The live battle a scene animates. */
export function startStageBattle(idx, save, stageId, seed) {
  if (!canFight(save, stageId)) throw new Error(`stage ${stageId} is locked`);
  const stage = idx.stageById.get(stageId);
  return createBattle({ idx, allies: teamUnits(idx, save), waves: stageWaves(idx, stageId), seed, timeLimit: stage.timeLimit ?? idx.data.timeLimit });
}

/** Headless: the same battle run to the end. */
export function fightStage(idx, save, stageId, seed) {
  const battle = startStageBattle(idx, save, stageId, seed);
  battle.run();
  return { stageId, won: battle.won, seconds: battle.seconds };
}

export function grantDrops(save, drops) {
  for (const d of drops) {
    if (d.item) save.bag.push({ uid: save.nextUid++, item: d.item, rarity: d.rarity });
    else earn(save, d.currency, d.amount);
  }
}

export function applyResult(idx, save, result, seed, now = save.lastSeen) {
  save.totals.battles++;
  save.totals.playSeconds += result.seconds;
  if (!result.won) return { drops: [], firstClear: null };
  const stage = idx.stageById.get(result.stageId);
  for (const [c, n] of Object.entries(stage.reward ?? {})) earn(save, c, n);
  const drops = stage.loot ? rollTable(idx, stage.loot, createRng(seed ^ 0x5bd1e995), save) : [];
  grantDrops(save, drops);
  let firstClear = null;
  if (!save.cleared.includes(stage.id)) {
    save.cleared.push(stage.id);
    firstClear = stage.firstClear ?? {};
    for (const [k, v] of Object.entries(firstClear)) if (idx.currencies.has(k)) earn(save, k, v);
    if (firstClear.hero && !save.heroes[firstClear.hero]) {
      save.heroes[firstClear.hero] = { level: 1 };
      if (save.team.length < idx.maxTeam) save.team.push(firstClear.hero);
    }
    if (firstClear.pet && !save.pets.includes(firstClear.pet)) save.pets.push(firstClear.pet);
  }
  if (save.stage === stage.id) save.stage = nextStageId(idx, stage.id) ?? stage.id;
  recordQuestEvent(idx, save, "wins", "any", 1, now);
  recordQuestEvent(idx, save, "stage", stage.id, 1, now);
  if (stage.boss) {
    const lastWave = stage.waves?.at(-1) ?? [];
    for (const enemyId of lastWave) {
      if (idx.enemies.get(enemyId)?.boss) recordQuestEvent(idx, save, "boss", enemyId, 1, now);
    }
  }
  return { drops, firstClear };
}

export function heroLevelCost(idx, save, heroId) {
  const curve = idx.data.upgrades.heroLevel;
  const level = save.heroes[heroId]?.level;
  if (level === undefined || level >= curve.maxLevel) return null;
  return { currency: curve.currency, amount: upgradeCost(curve, level) };
}

export function levelUpHero(idx, save, heroId, now = save.lastSeen) {
  const cost = heroLevelCost(idx, save, heroId);
  if (!cost || !spend(save, cost.currency, cost.amount)) return false;
  save.heroes[heroId].level++;
  recordQuestEvent(idx, save, "level", heroId, 1, now);
  return true;
}

export function equip(idx, save, heroId, uid) {
  const entry = save.bag.find((b) => b.uid === uid);
  if (!entry || !save.heroes[heroId]) return false;
  const slot = idx.items.get(entry.item).slot;
  for (const slots of Object.values(save.equipped)) for (const [s, u] of Object.entries(slots)) if (u === uid) delete slots[s];
  save.equipped[heroId] = { ...(save.equipped[heroId] ?? {}), [slot]: uid };
  return true;
}

/** Puts the strongest free item in each slot of each team hero, front of the team first. */
export function autoEquip(idx, save) {
  for (const heroId of save.team) {
    for (const slot of idx.data.gear.slots) {
      const taken = new Set(Object.entries(save.equipped).filter(([h]) => h !== heroId).flatMap(([, s]) => Object.values(s)));
      let best = save.equipped[heroId]?.[slot] ?? null;
      let bestPower = unitPower(heroUnitStats(idx, save, heroId));
      for (const entry of save.bag) {
        if (taken.has(entry.uid) || idx.items.get(entry.item).slot !== slot || entry.uid === best) continue;
        const before = save.equipped[heroId]?.[slot];
        save.equipped[heroId] = { ...(save.equipped[heroId] ?? {}), [slot]: entry.uid };
        const power = unitPower(heroUnitStats(idx, save, heroId));
        if (before === undefined) delete save.equipped[heroId][slot];
        else save.equipped[heroId][slot] = before;
        if (power > bestPower) {
          best = entry.uid;
          bestPower = power;
        }
      }
      if (best !== null) save.equipped[heroId] = { ...(save.equipped[heroId] ?? {}), [slot]: best };
    }
  }
}

export function buyChest(idx, save, seed, now = save.lastSeen) {
  const chest = idx.data.shop?.chest;
  if (!chest || !spend(save, chest.currency, chest.price)) return null;
  const drops = rollTable(idx, chest.table, createRng(seed), save);
  grantDrops(save, drops);
  recordQuestEvent(idx, save, "chest", "any", 1, now);
  return drops;
}
