/** Owns server-side rate-limit rows shared by request admission and state-package export. */

const MINUTE_SECONDS = 60;
const FIVE_MINUTES_SECONDS = 300;
const TEN_SECONDS = 10;
const ONBOARD_GRANTS_PER_WINDOW = 1;
const ACCOUNT_INTENTS_PER_MINUTE = 10;
const CRAFT_INTENTS_PER_TEN_SECONDS = 5;
const LOGIN_ATTEMPTS_PER_FIVE_MINUTES = 10;
const CHAT_MESSAGES_PER_TEN_SECONDS = 5;
const CORRECTION_OPS_PER_MINUTE = 10;
const ACCOUNT_CREATES_PER_FIVE_MINUTES = 5;
const QUEST_CLAIMS_PER_MINUTE = 30;
const CHESTS_PER_MINUTE = 10;
const LEVEL_UPS_PER_MINUTE = 10;
const BATTLES_PER_TEN_SECONDS = 10;

export const RATE_LIMITS = Object.freeze([
  { action: "op-grant-item", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: ONBOARD_GRANTS_PER_WINDOW, onLimit: "reject_429" },
  { action: "op-claim-quest", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: ACCOUNT_INTENTS_PER_MINUTE, onLimit: "reject_429" },
  { action: "op-claim-offline", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: ACCOUNT_INTENTS_PER_MINUTE, onLimit: "reject_429" },
  { action: "op-shop-purchase", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: ACCOUNT_INTENTS_PER_MINUTE, onLimit: "reject_429" },
  { action: "op-craft", dimension: "character", windowSeconds: TEN_SECONDS, maxPerWindow: CRAFT_INTENTS_PER_TEN_SECONDS, onLimit: "reject_429" },
  { action: "op-mail-claim", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: ACCOUNT_INTENTS_PER_MINUTE, onLimit: "reject_429" },
  { action: "login_attempt", dimension: "ip", windowSeconds: FIVE_MINUTES_SECONDS, maxPerWindow: LOGIN_ATTEMPTS_PER_FIVE_MINUTES, onLimit: "reject_429" },
  { action: "chat", dimension: "character", windowSeconds: TEN_SECONDS, maxPerWindow: CHAT_MESSAGES_PER_TEN_SECONDS, onLimit: "drop_with_notice" },
  { action: "op-admin-correction-grant", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: CORRECTION_OPS_PER_MINUTE, onLimit: "reject_429" },
  { action: "op-admin-correction-deduct", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: CORRECTION_OPS_PER_MINUTE, onLimit: "reject_429" },
  { action: "account_create", dimension: "ip", windowSeconds: FIVE_MINUTES_SECONDS, maxPerWindow: ACCOUNT_CREATES_PER_FIVE_MINUTES, onLimit: "reject_429" },
  { action: "op-claim-quest-reward", dimension: "account", windowSeconds: MINUTE_SECONDS, maxPerWindow: QUEST_CLAIMS_PER_MINUTE, onLimit: "reject_429" },
  { action: "op-open-chest", dimension: "character", windowSeconds: MINUTE_SECONDS, maxPerWindow: CHESTS_PER_MINUTE, onLimit: "reject_429" },
  { action: "op-level-up", dimension: "character", windowSeconds: MINUTE_SECONDS, maxPerWindow: LEVEL_UPS_PER_MINUTE, onLimit: "reject_429" },
  { action: "op-battle-stage", dimension: "character", windowSeconds: TEN_SECONDS, maxPerWindow: BATTLES_PER_TEN_SECONDS, onLimit: "reject_429" },
]);

export function findRateLimit(action) {
  return RATE_LIMITS.find((row) => row.action === action) ?? null;
}
