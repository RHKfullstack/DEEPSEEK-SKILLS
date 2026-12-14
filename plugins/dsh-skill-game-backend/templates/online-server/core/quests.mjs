/** Owns the server quest catalogue, UTC period keys, chest/stage rules and hero level/power formulas. */

import { CURRENCY_CODES, RuleError } from "./rules.mjs";

const HTTP_BAD_REQUEST = 400;
const QUEST_CATEGORIES = Object.freeze(["main", "daily", "weekly", "achievement"]);
export const QUEST_METRICS = Object.freeze(["wins", "chest", "level", "stage", "boss"]);
const MAX_METRICS = Object.freeze(["level", "stage"]);
const DAYS_PER_WEEK = 7;
const SUNDAY_TO_MONDAY_OFFSET = 6;
const ISO_DATE_LENGTH = 10;
const GOLD_30 = 30;
const GOLD_40 = 40;
const GOLD_60 = 60;
const GOLD_80 = 80;
const GOLD_100 = 100;
const GOLD_300 = 300;
const GEM_5 = 5;
const GEM_8 = 8;
const GEM_10 = 10;
const GEM_12 = 12;
const GEM_15 = 15;
const TARGET_LEVEL_2 = 2;
const TARGET_LEVEL_3 = 3;
const TARGET_CHEST_2 = 2;
const TARGET_WIN_2 = 2;
const TARGET_WIN_3 = 3;
const TARGET_BOSS_2 = 2;
const TARGET_STAGE_3 = 3;

const WOODEN_CHEST_PRICE_MINOR = 100;
const WOODEN_CHEST_POTION_QTY = 2;
const WOODEN_CHEST_ORE_QTY = 3;
const STAGE_ONE = 1;
const STAGE_TWO = 2;
const STAGE_THREE = 3;
const STAGE_ONE_POWER = 10;
const STAGE_ONE_GOLD = 25;
const STAGE_TWO_POWER = 30;
const STAGE_TWO_GOLD = 40;
const STAGE_THREE_POWER = 50;
const STAGE_THREE_GOLD = 75;
const STAGE_THREE_GEM = 1;

export const HERO_START_LEVEL = 1;
export const MAX_HERO_LEVEL = 10;
export const LEVEL_UP_BASE_COST_MINOR = 100;
const HERO_POWER_PER_LEVEL = 20;
const SWORD_POWER = 25;
const POTION_POWER = 2;
const ORE_POWER = 1;

function reward(currency, amountMinor) {
  return Object.freeze({ currency, amount_minor: amountMinor });
}

function quest({ questId, title, category, metric, target, rewardSpec }) {
  return Object.freeze({
    quest_id: questId,
    title,
    category,
    metric,
    mode: MAX_METRICS.includes(metric) ? "max" : "sum",
    target,
    reward: rewardSpec,
  });
}

export const QUEST_CATALOG = Object.freeze([
  quest({ questId: "main-hero-level-2", title: "Raise your hero to level 2", category: "main", metric: "level", target: TARGET_LEVEL_2, rewardSpec: reward("gold", GOLD_100) }),
  quest({ questId: "main-first-chest", title: "Open your first chest", category: "main", metric: "chest", target: 1, rewardSpec: reward("gold", GOLD_60) }),
  quest({ questId: "main-first-win", title: "Win your first battle", category: "main", metric: "wins", target: 1, rewardSpec: reward("gold", GOLD_80) }),
  quest({ questId: "daily-win-1", title: "Win 1 battle", category: "daily", metric: "wins", target: 1, rewardSpec: reward("gold", GOLD_40) }),
  quest({ questId: "daily-win-2", title: "Win 2 battles", category: "daily", metric: "wins", target: TARGET_WIN_2, rewardSpec: reward("gold", GOLD_80) }),
  quest({ questId: "daily-open-chest", title: "Open 1 chest", category: "daily", metric: "chest", target: 1, rewardSpec: reward("gold", GOLD_30) }),
  quest({ questId: "weekly-win-3", title: "Win 3 battles this week", category: "weekly", metric: "wins", target: TARGET_WIN_3, rewardSpec: reward("gem", GEM_5) }),
  quest({ questId: "weekly-boss-1", title: "Defeat a boss stage this week", category: "weekly", metric: "boss", target: 1, rewardSpec: reward("gem", GEM_10) }),
  quest({ questId: "achievement-hero-level-3", title: "Reach hero level 3", category: "achievement", metric: "level", target: TARGET_LEVEL_3, rewardSpec: reward("gem", GEM_15) }),
  quest({ questId: "achievement-stage-3", title: "Clear stage 3", category: "achievement", metric: "stage", target: TARGET_STAGE_3, rewardSpec: reward("gold", GOLD_300) }),
  quest({ questId: "achievement-chest-2", title: "Open 2 chests", category: "achievement", metric: "chest", target: TARGET_CHEST_2, rewardSpec: reward("gem", GEM_8) }),
  quest({ questId: "achievement-boss-2", title: "Defeat 2 boss stages", category: "achievement", metric: "boss", target: TARGET_BOSS_2, rewardSpec: reward("gem", GEM_12) }),
]);

export const QUESTS_BY_ID = Object.freeze(Object.fromEntries(QUEST_CATALOG.map((entry) => [entry.quest_id, entry])));

export const CHESTS = Object.freeze({
  wooden_chest: Object.freeze({
    chest_id: "wooden_chest",
    currency: "gold",
    price_minor: WOODEN_CHEST_PRICE_MINOR,
    loot: Object.freeze([
      Object.freeze({ item_id: "potion", qty: WOODEN_CHEST_POTION_QTY }),
      Object.freeze({ item_id: "ore", qty: WOODEN_CHEST_ORE_QTY }),
    ]),
  }),
});

export const BATTLE_STAGES = Object.freeze({
  [STAGE_ONE]: Object.freeze({ stage_id: STAGE_ONE, boss: false, enemy_power: STAGE_ONE_POWER, reward_gold_minor: STAGE_ONE_GOLD, reward_gem_minor: 0 }),
  [STAGE_TWO]: Object.freeze({ stage_id: STAGE_TWO, boss: false, enemy_power: STAGE_TWO_POWER, reward_gold_minor: STAGE_TWO_GOLD, reward_gem_minor: 0 }),
  [STAGE_THREE]: Object.freeze({ stage_id: STAGE_THREE, boss: true, enemy_power: STAGE_THREE_POWER, reward_gold_minor: STAGE_THREE_GOLD, reward_gem_minor: STAGE_THREE_GEM }),
});

export function getQuest(questId) {
  if (typeof questId !== "string" || !Object.hasOwn(QUESTS_BY_ID, questId)) {
    throw new RuleError("unknown_quest", HTTP_BAD_REQUEST, "That quest id is not in the server catalogue.");
  }
  return QUESTS_BY_ID[questId];
}

export function getChest(chestId) {
  if (typeof chestId !== "string" || !Object.hasOwn(CHESTS, chestId)) {
    throw new RuleError("unknown_chest", HTTP_BAD_REQUEST, "That chest id is not sold by the server.");
  }
  return CHESTS[chestId];
}

export function getBattleStage(stageId) {
  if (!Number.isInteger(stageId) || !Object.hasOwn(BATTLE_STAGES, String(stageId))) {
    throw new RuleError("unknown_stage", HTTP_BAD_REQUEST, "That battle stage is not defined by the server.");
  }
  return BATTLE_STAGES[String(stageId)];
}

function isoDate(date) {
  return date.toISOString().slice(0, ISO_DATE_LENGTH);
}

export function getPeriodKeys(nowMs) {
  if (!Number.isFinite(nowMs)) throw new RuleError("invalid_server_clock", HTTP_BAD_REQUEST, "Server clock is not finite.");
  const now = new Date(nowMs);
  const daysSinceMonday = (now.getUTCDay() + SUNDAY_TO_MONDAY_OFFSET) % DAYS_PER_WEEK;
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysSinceMonday));
  return { daily: isoDate(now), weekly: isoDate(monday) };
}

export function periodKeyForQuest(entry, keys) {
  if (entry.category === "daily") return `daily:${keys.daily}`;
  if (entry.category === "weekly") return `weekly:${keys.weekly}`;
  return "permanent";
}

export function levelUpCostMinor(level) {
  if (!Number.isInteger(level) || level < HERO_START_LEVEL) {
    throw new RuleError("invalid_hero_level", HTTP_BAD_REQUEST, "Hero level must be a positive integer.");
  }
  return LEVEL_UP_BASE_COST_MINOR * level;
}

export function calculateHeroPower({ level, inventory }) {
  if (!Number.isInteger(level) || level < HERO_START_LEVEL) {
    throw new RuleError("invalid_hero_level", HTTP_BAD_REQUEST, "Hero level must be a positive integer.");
  }
  const quantities = { sword: 0, potion: 0, ore: 0 };
  for (const row of inventory) {
    if (Object.hasOwn(quantities, row.item_id) && Number.isInteger(row.qty) && row.qty > 0) quantities[row.item_id] = row.qty;
  }
  return level * HERO_POWER_PER_LEVEL + quantities.sword * SWORD_POWER + quantities.potion * POTION_POWER + quantities.ore * ORE_POWER;
}

export function validateQuestCatalog(catalog = QUEST_CATALOG) {
  const ids = new Set();
  const categoriesSeen = new Set();
  const metricsSeen = new Set();
  for (const entry of catalog) {
    if (typeof entry.quest_id !== "string" || entry.quest_id.length === 0 || ids.has(entry.quest_id)) throw new Error("Quest ids must be unique non-empty strings.");
    ids.add(entry.quest_id);
    if (!QUEST_CATEGORIES.includes(entry.category)) throw new Error(`Quest ${entry.quest_id} has an invalid category.`);
    if (!QUEST_METRICS.includes(entry.metric)) throw new Error(`Quest ${entry.quest_id} has an invalid metric.`);
    if (!Number.isInteger(entry.target) || entry.target <= 0) throw new Error(`Quest ${entry.quest_id} target must be a positive integer.`);
    if (!entry.reward || !CURRENCY_CODES.includes(entry.reward.currency) || !Number.isInteger(entry.reward.amount_minor) || entry.reward.amount_minor <= 0) {
      throw new Error(`Quest ${entry.quest_id} reward must be a positive server-currency amount.`);
    }
    if (entry.mode !== (MAX_METRICS.includes(entry.metric) ? "max" : "sum")) throw new Error(`Quest ${entry.quest_id} mode does not match its metric.`);
    categoriesSeen.add(entry.category);
    metricsSeen.add(entry.metric);
  }
  for (const category of QUEST_CATEGORIES) if (!categoriesSeen.has(category)) throw new Error(`Quest catalogue has no ${category} quest.`);
  for (const metric of QUEST_METRICS) if (!metricsSeen.has(metric)) throw new Error(`Quest catalogue has no ${metric} trigger.`);
  return { ok: true, count: catalog.length, categories: [...categoriesSeen], metrics: [...metricsSeen] };
}

export function questCatalogView() {
  return {
    quests: QUEST_CATALOG,
    chests: Object.values(CHESTS),
    battle_stages: Object.values(BATTLE_STAGES),
    level_up: { base_cost_minor: LEVEL_UP_BASE_COST_MINOR, max_level: MAX_HERO_LEVEL },
    hero_power: { per_level: HERO_POWER_PER_LEVEL, sword: SWORD_POWER, potion: POTION_POWER, ore: ORE_POWER },
  };
}
