/** Owns deterministic economy, offline-income and versioned-save rules shared by server and display clients. */

export class RuleError extends Error {
  constructor(code, status, message, details = {}) {
    super(message);
    this.name = "RuleError";
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

const HTTP_BAD_REQUEST = 400;
const HTTP_CONFLICT = 409;
const MILLIS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 60 * SECONDS_PER_MINUTE;
const OFFLINE_CAP_SECONDS = 8 * SECONDS_PER_HOUR;
const ORE_PACK_QTY = 5;
const ORE_PACK_PRICE_MINOR = 120;
const POTION_PRICE_MINOR = 80;
const CRAFT_FEE_MINOR = 50;
const CRAFT_INPUT_QTY = 3;
const DAILY_REWARD_MINOR = 50;
const WELCOME_MAIL_ORE_QTY = 3;
const OFFLINE_GOLD_PER_MINUTE_MINOR = 10;
const SWORD_SCORE_WEIGHT = 5000;
const POTION_SCORE_WEIGHT = 100;
const ORE_SCORE_WEIGHT = 20;

export const SAVE_MIN_SUPPORTED_VERSION = 1;
export const SAVE_CURRENT_VERSION = 2;
export const SAVE_MAX_BYTES = 4096;
export const SAVE_FIELDS = Object.freeze(["heroName", "tutorialSeen", "questState", "ui"]);
export const SAVE_THEMES = Object.freeze(["classic", "dark", "light"]);
export const MAX_TUTORIAL_STEP = 2;
export const MAX_HERO_NAME_LENGTH = 24;

export const CURRENCIES = Object.freeze([
  { code: "gold", kind: "soft", exponent: 0, notes: "Earned from daily, welcome-mail and offline rewards; spent in the shop and on crafting." },
  { code: "gem", kind: "hard", exponent: 0, notes: "Reserved for future verified store receipts; no client packet grants gems." },
]);
export const CURRENCY_CODES = Object.freeze(CURRENCIES.map((currency) => currency.code));

export const SHOP_OFFERS = Object.freeze({
  ore_pack: Object.freeze({ sku: "ore_pack", itemId: "ore", qty: ORE_PACK_QTY, currency: "gold", priceMinor: ORE_PACK_PRICE_MINOR }),
  potion: Object.freeze({ sku: "potion", itemId: "potion", qty: 1, currency: "gold", priceMinor: POTION_PRICE_MINOR }),
});

export const CRAFT_RECIPES = Object.freeze({
  sword: Object.freeze({
    recipeId: "sword",
    itemId: "sword",
    outputQty: 1,
    currency: "gold",
    feeMinor: CRAFT_FEE_MINOR,
    inputItemId: "ore",
    inputQty: CRAFT_INPUT_QTY,
  }),
});

export const DAILY_REWARD = Object.freeze({ claimKeyPrefix: "daily", currency: "gold", amountMinor: DAILY_REWARD_MINOR });
export const WELCOME_MAIL = Object.freeze({
  mailId: "welcome-v1",
  items: Object.freeze([
    Object.freeze({ itemId: "ore", qty: WELCOME_MAIL_ORE_QTY }),
    Object.freeze({ itemId: "potion", qty: 1 }),
  ]),
});
export const STARTER_KIT = Object.freeze([
  Object.freeze({ itemId: "ore", qty: 2 }),
  Object.freeze({ itemId: "potion", qty: 1 }),
]);

export const OFFLINE_INCOME = Object.freeze({
  currency: "gold",
  perMinuteMinor: OFFLINE_GOLD_PER_MINUTE_MINOR,
  capSeconds: OFFLINE_CAP_SECONDS,
  minSeconds: SECONDS_PER_MINUTE,
});

export const LEADERBOARD_WEIGHTS = Object.freeze({ sword: SWORD_SCORE_WEIGHT, potion: POTION_SCORE_WEIGHT, ore: ORE_SCORE_WEIGHT });
const LEADERBOARD_ITEMS = Object.freeze(Object.keys(LEADERBOARD_WEIGHTS));

export const CHAT_MAX_LENGTH = 140;

export function getShopOffer(sku) {
  if (typeof sku !== "string" || !Object.hasOwn(SHOP_OFFERS, sku)) {
    throw new RuleError("unknown_sku", HTTP_BAD_REQUEST, "That shop offer is not sold by this server.");
  }
  return SHOP_OFFERS[sku];
}

export function getRecipe(recipeId) {
  if (typeof recipeId !== "string" || !Object.hasOwn(CRAFT_RECIPES, recipeId)) {
    throw new RuleError("unknown_recipe", HTTP_BAD_REQUEST, "That crafting recipe is not defined by this server.");
  }
  return CRAFT_RECIPES[recipeId];
}

export function getDailyClaimKey(nowMs) {
  if (!Number.isFinite(nowMs)) throw new RuleError("invalid_server_clock", HTTP_BAD_REQUEST, "Server clock is not finite.");
  return `${DAILY_REWARD.claimKeyPrefix}-${new Date(nowMs).toISOString().slice(0, 10)}`;
}

export function calculateOfflineIncome({ lastSeenAtMs, nowMs }) {
  if (!Number.isFinite(lastSeenAtMs) || !Number.isFinite(nowMs)) {
    throw new RuleError("invalid_server_clock", HTTP_BAD_REQUEST, "Offline income needs finite server timestamps.");
  }
  const elapsedSeconds = Math.max(0, Math.floor((nowMs - lastSeenAtMs) / MILLIS_PER_SECOND));
  const creditedSeconds = Math.min(elapsedSeconds, OFFLINE_INCOME.capSeconds);
  const minutes = Math.floor(creditedSeconds / SECONDS_PER_MINUTE);
  return {
    eligible: creditedSeconds >= OFFLINE_INCOME.minSeconds,
    elapsedSeconds,
    creditedSeconds,
    minutes,
    amountMinor: minutes * OFFLINE_INCOME.perMinuteMinor,
    currency: OFFLINE_INCOME.currency,
    capped: creditedSeconds < elapsedSeconds,
    capSeconds: OFFLINE_INCOME.capSeconds,
    minSeconds: OFFLINE_INCOME.minSeconds,
  };
}

export function leaderboardScore(inventoryRows) {
  const totals = Object.fromEntries(LEADERBOARD_ITEMS.map((itemId) => [itemId, 0]));
  for (const row of inventoryRows) {
    if (Object.hasOwn(totals, row.item_id) && Number.isInteger(row.qty) && row.qty > 0) totals[row.item_id] = row.qty;
  }
  return LEADERBOARD_ITEMS.reduce((score, itemId) => score + totals[itemId] * LEADERBOARD_WEIGHTS[itemId], 0);
}

export function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function validateCloudSaveData(data) {
  if (!isPlainObject(data)) {
    throw new RuleError("save_invalid", HTTP_BAD_REQUEST, "Save data must be a JSON object.");
  }
  if (Buffer.byteLength(JSON.stringify(data), "utf8") > SAVE_MAX_BYTES) {
    throw new RuleError("save_too_large", HTTP_BAD_REQUEST, "Save data is larger than the cloud-save limit.");
  }
  for (const key of Object.keys(data)) {
    if (!SAVE_FIELDS.includes(key)) {
      throw new RuleError("save_field_not_allowed", HTTP_BAD_REQUEST, `Save field '${key}' is not client-owned; value fields belong to the account ledger.`);
    }
  }
  if (Object.hasOwn(data, "heroName")) {
    const heroNamePattern = new RegExp(`^[A-Za-z0-9 _-]{1,${MAX_HERO_NAME_LENGTH}}$`);
    if (typeof data.heroName !== "string" || !heroNamePattern.test(data.heroName)) {
      throw new RuleError("save_invalid_hero_name", HTTP_BAD_REQUEST, "heroName must be 1-24 letters, digits, spaces, underscores or dashes.");
    }
  }
  if (Object.hasOwn(data, "tutorialSeen") && typeof data.tutorialSeen !== "boolean") {
    throw new RuleError("save_invalid_tutorial", HTTP_BAD_REQUEST, "tutorialSeen must be a boolean.");
  }
  if (Object.hasOwn(data, "questState")) validateQuestState(data.questState);
  if (Object.hasOwn(data, "ui")) validateUiState(data.ui);
  return data;
}

function validateQuestState(questState) {
  if (!isPlainObject(questState) || Object.keys(questState).some((key) => !["tutorialStep", "dailyClaimKey"].includes(key))) {
    throw new RuleError("save_invalid_quest_state", HTTP_BAD_REQUEST, "questState accepts only tutorialStep and dailyClaimKey.");
  }
  if (Object.hasOwn(questState, "tutorialStep") && (!Number.isInteger(questState.tutorialStep) || questState.tutorialStep < 0 || questState.tutorialStep > MAX_TUTORIAL_STEP)) {
    throw new RuleError("save_invalid_quest_state", HTTP_BAD_REQUEST, "tutorialStep must be an integer from 0 to 2.");
  }
  if (Object.hasOwn(questState, "dailyClaimKey") && questState.dailyClaimKey !== null && typeof questState.dailyClaimKey !== "string") {
    throw new RuleError("save_invalid_quest_state", HTTP_BAD_REQUEST, "dailyClaimKey must be null or a string.");
  }
}

function validateUiState(ui) {
  if (!isPlainObject(ui) || Object.keys(ui).some((key) => key !== "theme")) {
    throw new RuleError("save_invalid_ui", HTTP_BAD_REQUEST, "ui accepts only the theme preference.");
  }
  if (Object.hasOwn(ui, "theme") && !SAVE_THEMES.includes(ui.theme)) {
    throw new RuleError("save_invalid_ui", HTTP_BAD_REQUEST, "ui.theme must be classic, dark or light.");
  }
}

export function migrateSave(save) {
  if (!isPlainObject(save) || !Number.isInteger(save.save_version)) {
    throw new RuleError("save_invalid", HTTP_BAD_REQUEST, "A cloud save needs an integer save_version.");
  }
  if (save.save_version > SAVE_CURRENT_VERSION) {
    throw new RuleError("future_save_rejected", HTTP_CONFLICT, "This save was written by a newer build and is refused, not guessed at.", {
      save_version: save.save_version,
      current_version: SAVE_CURRENT_VERSION,
    });
  }
  if (save.save_version < SAVE_MIN_SUPPORTED_VERSION) {
    throw new RuleError("unsupported_save_version", HTTP_CONFLICT, "This save is older than the minimum supported version.", {
      save_version: save.save_version,
      min_supported_version: SAVE_MIN_SUPPORTED_VERSION,
    });
  }
  const base = { heroName: "Wanderer", tutorialSeen: false };
  const incoming = validateCloudSaveData(Object.fromEntries(Object.entries(save).filter(([key]) => key !== "save_version")));
  if (save.save_version === SAVE_CURRENT_VERSION) {
    return {
      save: {
        save_version: SAVE_CURRENT_VERSION,
        ...base,
        ...incoming,
        questState: { tutorialStep: 0, dailyClaimKey: null, ...(incoming.questState ?? {}) },
        ui: { theme: "classic", ...(incoming.ui ?? {}) },
      },
      upgradedFrom: null,
    };
  }
  return {
    save: {
      save_version: SAVE_CURRENT_VERSION,
      heroName: incoming.heroName ?? base.heroName,
      tutorialSeen: incoming.tutorialSeen ?? base.tutorialSeen,
      questState: { tutorialStep: 0, dailyClaimKey: null },
      ui: { theme: "classic" },
    },
    upgradedFrom: save.save_version,
  };
}

export function catalogView() {
  return {
    server_rule: "server_authoritative_v1",
    currencies: CURRENCIES,
    shop: Object.values(SHOP_OFFERS),
    recipes: Object.values(CRAFT_RECIPES),
    dailyReward: DAILY_REWARD,
    welcomeMail: WELCOME_MAIL,
    offlineIncome: OFFLINE_INCOME,
    save: { min_supported_version: SAVE_MIN_SUPPORTED_VERSION, current_version: SAVE_CURRENT_VERSION },
  };
}
