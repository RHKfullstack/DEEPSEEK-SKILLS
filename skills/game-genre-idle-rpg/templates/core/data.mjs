// Owns the lookup tables built from content/rpg-data.json. Every other module reads data through
// the index, so a dangling id fails here, at load, instead of mid-battle.

import { QUEST_SCOPES, isKnownQuestEvent, isKnownQuestTarget } from "./quests.mjs";

const MAX_TEAM = 4;

function byId(list, what) {
  const map = new Map();
  for (const entry of list ?? []) {
    if (map.has(entry.id)) throw new Error(`rpg-data: duplicate ${what} id "${entry.id}"`);
    map.set(entry.id, entry);
  }
  return map;
}

export function indexData(data) {
  const idx = {
    data,
    maxTeam: data.teamSize ?? MAX_TEAM,
    currencies: new Set((data.currencies ?? []).map((c) => c.id)),
    heroes: byId(data.heroes, "hero"),
    enemies: byId(data.enemies, "enemy"),
    skills: byId(data.skills, "skill"),
    items: byId(data.gear?.items, "item"),
    rarities: byId(data.gear?.rarities, "rarity"),
    pets: byId(data.pets, "pet"),
    loot: byId(data.loot, "loot table"),
    stages: [],
    stageById: new Map(),
    questDefs: [],
    questById: new Map(),
  };
  for (const chapter of data.chapters ?? []) {
    for (const stage of chapter.stages ?? []) {
      const entry = { ...stage, chapter: chapter.id, order: idx.stages.length };
      if (idx.stageById.has(stage.id)) throw new Error(`rpg-data: duplicate stage id "${stage.id}"`);
      idx.stages.push(entry);
      idx.stageById.set(stage.id, entry);
    }
  }
  const need = (map, id, what, where) => {
    if (!map.has(id)) throw new Error(`rpg-data: ${where} names unknown ${what} "${id}"`);
  };
  for (const scope of QUEST_SCOPES) {
    const list = data.quests?.[scope] ?? [];
    if (!Array.isArray(list)) throw new Error(`rpg-data: quests.${scope} must be an array`);
    for (const quest of list) {
      if (!quest || typeof quest.id !== "string" || !quest.id) throw new Error(`rpg-data: quest in ${scope} has no string id`);
      if (idx.questById.has(quest.id)) throw new Error(`rpg-data: duplicate quest id "${quest.id}"`);
      if (!isKnownQuestEvent(quest.event)) throw new Error(`rpg-data: quest ${quest.id} names unknown event "${quest.event}"`);
      if (!isKnownQuestTarget(idx, quest.event, quest.target)) {
        throw new Error(`rpg-data: quest ${quest.id} names unknown ${quest.event} target "${quest.target}"`);
      }
      if (!Number.isInteger(quest.count) || quest.count < 1) throw new Error(`rpg-data: quest ${quest.id} must have a whole count >= 1`);
      if (!quest.reward || typeof quest.reward !== "object" || Array.isArray(quest.reward) || !Object.keys(quest.reward).length) {
        throw new Error(`rpg-data: quest ${quest.id} has no reward`);
      }
      for (const [currency, amount] of Object.entries(quest.reward)) {
        if (!idx.currencies.has(currency)) throw new Error(`rpg-data: quest ${quest.id} reward names unknown currency "${currency}"`);
        if (!Number.isInteger(amount) || amount < 1) throw new Error(`rpg-data: quest ${quest.id} reward ${currency} must be a whole number >= 1`);
      }
      const entry = { ...quest, scope };
      idx.questDefs.push(entry);
      idx.questById.set(quest.id, entry);
    }
  }
  for (const h of idx.heroes.values()) for (const s of h.skills ?? []) need(idx.skills, s, "skill", `hero ${h.id}`);
  for (const e of idx.enemies.values()) for (const s of e.skills ?? []) need(idx.skills, s, "skill", `enemy ${e.id}`);
  for (const st of idx.stages) {
    for (const wave of st.waves ?? []) for (const id of wave) need(idx.enemies, id, "enemy", `stage ${st.id}`);
    if (st.loot) need(idx.loot, st.loot, "loot table", `stage ${st.id}`);
    const fc = st.firstClear ?? {};
    if (fc.hero) need(idx.heroes, fc.hero, "hero", `stage ${st.id} firstClear`);
    if (fc.pet) need(idx.pets, fc.pet, "pet", `stage ${st.id} firstClear`);
  }
  for (const t of idx.loot.values()) {
    for (const e of t.entries ?? []) {
      if (e.none) continue;
      if (e.item) need(idx.items, e.item, "item", `loot ${t.id}`);
      else if (!idx.currencies.has(e.currency)) throw new Error(`rpg-data: loot ${t.id} names unknown currency "${e.currency}"`);
    }
  }
  return idx;
}

export function nextStageId(idx, stageId) {
  const st = idx.stageById.get(stageId);
  return st && idx.stages[st.order + 1] ? idx.stages[st.order + 1].id : null;
}
