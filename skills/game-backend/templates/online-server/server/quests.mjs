/** Owns persistent quest status, forward-only clock watermarks, progress recording and server-decided quest hooks. */

import {
  HERO_START_LEVEL, MAX_HERO_LEVEL, QUEST_CATALOG, QUEST_METRICS,
  calculateHeroPower, getBattleStage, getChest, getPeriodKeys, getQuest, levelUpCostMinor, periodKeyForQuest,
} from "../core/quests.mjs";
import { RuleError } from "../core/rules.mjs";
import { withImmediateTransaction } from "./database.mjs";
import { creditCurrency, creditInventory, debitCurrency } from "./ledger.mjs";
import { isoAt } from "./security.mjs";

const HTTP_CONFLICT = 409;

function storedClock(db, characterId) {
  return db.prepare("SELECT * FROM quest_clock WHERE character_id = ?").get(characterId) ?? null;
}

function effectiveKeys(stored, computed) {
  if (!stored) return computed;
  return {
    daily: stored.last_daily_date > computed.daily ? stored.last_daily_date : computed.daily,
    weekly: stored.last_weekly_monday > computed.weekly ? stored.last_weekly_monday : computed.weekly,
  };
}

function ensureQuestClock(db, characterId, nowMs) {
  const computed = getPeriodKeys(nowMs);
  const stored = storedClock(db, characterId);
  if (!stored) {
    db.prepare("INSERT INTO quest_clock (character_id, last_daily_date, last_weekly_monday, updated_at) VALUES (?, ?, ?, ?)").run(characterId, computed.daily, computed.weekly, isoAt(nowMs));
    return computed;
  }
  const keys = effectiveKeys(stored, computed);
  if (keys.daily !== stored.last_daily_date || keys.weekly !== stored.last_weekly_monday) {
    db.prepare("UPDATE quest_clock SET last_daily_date = ?, last_weekly_monday = ?, updated_at = ? WHERE character_id = ?").run(keys.daily, keys.weekly, isoAt(nowMs), characterId);
  }
  return keys;
}

function readHeroLevel(db, characterId) {
  const row = db.prepare("SELECT level FROM heroes WHERE character_id = ?").get(characterId);
  return row ? Number(row.level) : HERO_START_LEVEL;
}

function ensureHeroRow(db, characterId, at) {
  db.prepare("INSERT INTO heroes (character_id, level, updated_at) VALUES (?, ?, ?) ON CONFLICT(character_id) DO NOTHING").run(characterId, HERO_START_LEVEL, at);
  return readHeroLevel(db, characterId);
}

export function loadQuestStatus(db, config, session) {
  const nowMs = config.now();
  return withImmediateTransaction(db, () => {
    const keys = ensureQuestClock(db, session.characterId, nowMs);
    const rows = db.prepare("SELECT quest_id, period_key, progress, claimed_at FROM quest_state WHERE character_id = ?").all(session.characterId);
    const states = new Map(rows.map((row) => [`${row.quest_id}|${row.period_key}`, row]));
    const quests = QUEST_CATALOG.map((entry) => {
      const periodKey = periodKeyForQuest(entry, keys);
      const state = states.get(`${entry.quest_id}|${periodKey}`);
      const progress = state ? Number(state.progress) : 0;
      const claimedAt = state ? state.claimed_at : null;
      const complete = progress >= entry.target;
      return {
        quest_id: entry.quest_id,
        title: entry.title,
        category: entry.category,
        metric: entry.metric,
        mode: entry.mode,
        target: entry.target,
        progress,
        complete,
        claimed: claimedAt !== null,
        claimable: complete && claimedAt === null,
        claimed_at: claimedAt,
        period_key: periodKey,
        reward: entry.reward,
      };
    });
    return {
      server_time: isoAt(nowMs),
      periods: { daily: keys.daily, weekly: keys.weekly },
      hero_level: readHeroLevel(db, session.characterId),
      quests,
    };
  });
}

export function recordQuestProgress({ db, characterId, metric, value, nowMs }) {
  if (!QUEST_METRICS.includes(metric) || !Number.isInteger(value) || value <= 0) throw new Error("Quest progress events need a known metric and positive integer value.");
  const keys = ensureQuestClock(db, characterId, nowMs);
  const at = isoAt(nowMs);
  for (const entry of QUEST_CATALOG) {
    if (entry.metric !== metric) continue;
    const periodKey = periodKeyForQuest(entry, keys);
    const row = db.prepare("SELECT progress FROM quest_state WHERE character_id = ? AND quest_id = ? AND period_key = ?").get(characterId, entry.quest_id, periodKey);
    const oldProgress = row ? Number(row.progress) : 0;
    const candidate = entry.mode === "max" ? Math.max(oldProgress, value) : oldProgress + value;
    const nextProgress = Math.min(entry.target, candidate);
    if (nextProgress <= oldProgress) continue;
    db.prepare(`
      INSERT INTO quest_state (character_id, quest_id, period_key, progress, claimed_at, updated_at)
      VALUES (?, ?, ?, ?, NULL, ?)
      ON CONFLICT(character_id, quest_id, period_key)
      DO UPDATE SET progress = excluded.progress, updated_at = excluded.updated_at
    `).run(characterId, entry.quest_id, periodKey, nextProgress, at);
  }
}

export function commitQuestClaim({ db, session, params, nowMs, at, requestId, transactionId }) {
  const entry = getQuest(params.questId);
  const keys = ensureQuestClock(db, session.characterId, nowMs);
  const periodKey = periodKeyForQuest(entry, keys);
  const state = db.prepare("SELECT progress, claimed_at FROM quest_state WHERE character_id = ? AND quest_id = ? AND period_key = ?").get(session.characterId, entry.quest_id, periodKey);
  const progress = state ? Number(state.progress) : 0;
  if (!state || progress < entry.target) {
    throw new RuleError("quest_incomplete", HTTP_CONFLICT, "This quest is not complete for the current period.", { quest_id: entry.quest_id, progress, target: entry.target, period_key: periodKey });
  }
  if (state.claimed_at !== null) {
    throw new RuleError("already_claimed", HTTP_CONFLICT, "This quest reward was already claimed for this period.", { quest_id: entry.quest_id, period_key: periodKey });
  }
  const marked = db.prepare(`
    UPDATE quest_state SET claimed_at = ?, updated_at = ?
    WHERE character_id = ? AND quest_id = ? AND period_key = ? AND claimed_at IS NULL AND progress >= ?
  `).run(at, at, session.characterId, entry.quest_id, periodKey, entry.target);
  if (Number(marked.changes) !== 1) {
    throw new RuleError("already_claimed", HTTP_CONFLICT, "This quest reward was already claimed for this period.", { quest_id: entry.quest_id, period_key: periodKey });
  }
  const credit = creditCurrency(db, {
    accountId: session.accountId, currency: entry.reward.currency, amountMinor: entry.reward.amount_minor,
    operationId: "op-claim-quest-reward", actionKind: "grant_currency",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId,
    codeMarker: "server/ledger.mjs#creditCurrency",
    auditDetails: {
      quest_id: entry.quest_id, period_key: periodKey,
      reward_currency: entry.reward.currency, reward_amount_minor: entry.reward.amount_minor,
    },
  });
  return {
    quest_id: entry.quest_id, period_key: periodKey, progress, target: entry.target,
    reward: { currency: entry.reward.currency, amount_minor: entry.reward.amount_minor },
    balance_after_minor: credit.balanceAfterMinor,
  };
}

export function commitOpenChest({ db, session, params, nowMs, at, requestId, transactionId }) {
  const chest = getChest(params.chestId);
  const debit = debitCurrency(db, {
    accountId: session.accountId, currency: chest.currency, amountMinor: chest.price_minor,
    operationId: "op-open-chest", actionKind: "shop_purchase",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId,
    codeMarker: "server/ledger.mjs#debitCurrency",
    auditDetails: { chest_id: chest.chest_id, chest_opened: true },
  });
  const loot = [];
  for (const drop of chest.loot) {
    const credit = creditInventory(db, {
      characterId: session.characterId, itemId: drop.item_id, delta: drop.qty,
      operationId: "op-open-chest", actionKind: "shop_purchase",
      transactionId, idempotencyKey: requestId, at, actorId: session.accountId,
      codeMarker: "server/ledger.mjs#creditInventory",
      auditDetails: { chest_id: chest.chest_id },
    });
    loot.push({ item_id: drop.item_id, qty: drop.qty, qty_after: credit.qtyAfter });
  }
  recordQuestProgress({ db, characterId: session.characterId, metric: "chest", value: 1, nowMs });
  return {
    chest_id: chest.chest_id, spent: { currency: chest.currency, amount_minor: chest.price_minor },
    balance_after_minor: debit.balanceAfterMinor, loot,
  };
}

export function commitLevelUp({ db, session, params, nowMs, at, requestId, transactionId }) {
  const heroLevelBefore = ensureHeroRow(db, session.characterId, at);
  if (heroLevelBefore >= MAX_HERO_LEVEL) {
    throw new RuleError("hero_max_level", HTTP_CONFLICT, "Hero is already at the maximum level.", { hero_level: heroLevelBefore, max_level: MAX_HERO_LEVEL });
  }
  const costMinor = levelUpCostMinor(heroLevelBefore);
  const heroLevel = heroLevelBefore + 1;
  const debit = debitCurrency(db, {
    accountId: session.accountId, currency: "gold", amountMinor: costMinor,
    operationId: "op-level-up", actionKind: "deduct",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId,
    codeMarker: "server/ledger.mjs#debitCurrency",
    auditDetails: { hero_level_before: heroLevelBefore, hero_level_after: heroLevel },
  });
  const changed = db.prepare("UPDATE heroes SET level = ?, updated_at = ? WHERE character_id = ? AND level = ?").run(heroLevel, at, session.characterId, heroLevelBefore);
  if (Number(changed.changes) !== 1) throw new RuleError("hero_state_conflict", HTTP_CONFLICT, "Hero level changed concurrently; retry with a fresh intent.");
  recordQuestProgress({ db, characterId: session.characterId, metric: "level", value: heroLevel, nowMs });
  return {
    hero_level_before: heroLevelBefore, hero_level: heroLevel,
    cost: { currency: "gold", amount_minor: costMinor },
    balance_after_minor: debit.balanceAfterMinor,
  };
}

export function commitBattleStage({ db, session, params, nowMs, at, requestId, transactionId }) {
  const stage = getBattleStage(params.stageId);
  const level = readHeroLevel(db, session.characterId);
  const inventory = db.prepare("SELECT item_id, qty FROM inventory WHERE character_id = ?").all(session.characterId);
  const heroPower = calculateHeroPower({ level, inventory });
  if (heroPower < stage.enemy_power) {
    return {
      stage_id: stage.stage_id, boss: stage.boss, won: false,
      hero_power: heroPower, enemy_power: stage.enemy_power, reward: null, progress_recorded: false,
    };
  }
  let goldBalanceAfterMinor = null;
  let gemBalanceAfterMinor = null;
  const details = { stage_id: stage.stage_id, boss: stage.boss, won: true };
  if (stage.reward_gold_minor > 0) {
    const credited = creditCurrency(db, {
      accountId: session.accountId, currency: "gold", amountMinor: stage.reward_gold_minor,
      operationId: "op-battle-stage", actionKind: "grant_currency",
      transactionId, idempotencyKey: requestId, at, actorId: session.accountId,
      codeMarker: "server/ledger.mjs#creditCurrency", auditDetails: details,
    });
    goldBalanceAfterMinor = credited.balanceAfterMinor;
  }
  if (stage.reward_gem_minor > 0) {
    const credited = creditCurrency(db, {
      accountId: session.accountId, currency: "gem", amountMinor: stage.reward_gem_minor,
      operationId: "op-battle-stage", actionKind: "grant_currency",
      transactionId, idempotencyKey: requestId, at, actorId: session.accountId,
      codeMarker: "server/ledger.mjs#creditCurrency", auditDetails: details,
    });
    gemBalanceAfterMinor = credited.balanceAfterMinor;
  }
  recordQuestProgress({ db, characterId: session.characterId, metric: "wins", value: 1, nowMs });
  recordQuestProgress({ db, characterId: session.characterId, metric: "stage", value: stage.stage_id, nowMs });
  if (stage.boss) recordQuestProgress({ db, characterId: session.characterId, metric: "boss", value: 1, nowMs });
  return {
    stage_id: stage.stage_id, boss: stage.boss, won: true,
    hero_power: heroPower, enemy_power: stage.enemy_power,
    reward: { gold_minor: stage.reward_gold_minor, gem_minor: stage.reward_gem_minor },
    gold_balance_after_minor: goldBalanceAfterMinor, gem_balance_after_minor: gemBalanceAfterMinor,
    progress_recorded: true,
  };
}
