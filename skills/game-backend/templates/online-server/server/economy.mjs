/** Owns server-issued intents and transactional shop, craft, reward, offline-income and mail commits. */

import {
  CRAFT_RECIPES,
  DAILY_REWARD,
  RuleError,
  calculateOfflineIncome,
  getDailyClaimKey,
  getRecipe,
  getShopOffer,
  isPlainObject,
} from "../core/rules.mjs";
import { getBattleStage, getChest, getQuest } from "../core/quests.mjs";
import { withImmediateTransaction } from "./database.mjs";
import { creditCurrency, creditInventory, debitCurrency, debitInventory } from "./ledger.mjs";
import { INTENT_KIND_TO_OPERATION } from "./operation-policy.mjs";
import { commitBattleStage, commitLevelUp, commitOpenChest, commitQuestClaim } from "./quests.mjs";
import { findRateLimit } from "./rate-policy.mjs";
import { consumeRateLimit } from "./rate-limits.mjs";
import { canonicalJson, isoAt, newId, sha256Hex } from "./security.mjs";

const HTTP_BAD_REQUEST = 400;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_OK = 200;
const MAX_MAIL_ID_LENGTH = 128;
const FORBIDDEN_CLIENT_FIELD = /(price|amount|qty|quantity|delta|balance|reward|grant|value|total|now|time|clock|progress|target|period|currency|outcome|enemy|level|claimed|complete)/i;
const ALLOWED_PARAMS = Object.freeze({
  shop_purchase: Object.freeze(["sku"]),
  craft: Object.freeze(["recipeId"]),
  mail_claim: Object.freeze(["mailId"]),
  claim_quest: Object.freeze([]),
  claim_offline: Object.freeze([]),
  quest_claim: Object.freeze(["questId"]),
  open_chest: Object.freeze(["chestId"]),
  level_up: Object.freeze([]),
  battle_stage: Object.freeze(["stageId"]),
});

export function createIntent(db, config, session, input) {
  const { kind, params } = validateIntentEnvelope(input);
  const operationId = INTENT_KIND_TO_OPERATION[kind];
  const payload = { kind, params };
  const payloadHash = sha256Hex(canonicalJson(payload));
  const nowMs = config.now();
  return withImmediateTransaction(db, () => {
    const rateSubject = findRateLimit(operationId)?.dimension === "character" ? session.characterId : session.accountId;
    consumeRateLimit(db, { action: operationId, subject: rateSubject, nowMs });
    const requestId = newId("req");
    const expiresAtMs = nowMs + config.intentTtlMs;
    db.prepare(`
      INSERT INTO intents (request_id, account_id, character_id, operation_id, kind, params_json, payload_hash, status, created_at, expires_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(requestId, session.accountId, session.characterId, operationId, kind, JSON.stringify(params), payloadHash, isoAt(nowMs), expiresAtMs);
    return { request_id: requestId, operation_id: operationId, kind, status: "pending", expires_at: isoAt(expiresAtMs) };
  });
}

function validateIntentEnvelope(input) {
  if (!isPlainObject(input)) throw new RuleError("invalid_intent", HTTP_BAD_REQUEST, "An intent must be a JSON object with kind and params.");
  for (const key of Object.keys(input)) {
    if (key !== "kind" && key !== "params") throw new RuleError("forbidden_client_field", HTTP_BAD_REQUEST, `Client field '${key}' is not accepted; the server decides prices, quantities and rewards.`);
  }
  const kind = String(input.kind ?? "");
  if (!Object.hasOwn(INTENT_KIND_TO_OPERATION, kind)) throw new RuleError("unknown_intent_kind", HTTP_BAD_REQUEST, "That intent kind is not handled by this server.");
  const params = input.params ?? {};
  if (!isPlainObject(params)) throw new RuleError("invalid_intent_params", HTTP_BAD_REQUEST, "Intent params must be a JSON object.");
  const allowed = ALLOWED_PARAMS[kind];
  for (const key of Object.keys(params)) {
    if (!allowed.includes(key)) {
      const code = FORBIDDEN_CLIENT_FIELD.test(key) ? "forbidden_client_field" : "unknown_client_field";
      throw new RuleError(code, HTTP_BAD_REQUEST, `Client field '${key}' is not accepted for '${kind}'.`);
    }
  }
  if (kind === "shop_purchase") return { kind, params: { sku: getShopOffer(params.sku).sku } };
  if (kind === "craft") return { kind, params: { recipeId: getRecipe(params.recipeId).recipeId } };
  if (kind === "quest_claim") return { kind, params: { questId: getQuest(params.questId).quest_id } };
  if (kind === "open_chest") return { kind, params: { chestId: getChest(params.chestId).chest_id } };
  if (kind === "battle_stage") return { kind, params: { stageId: getBattleStage(params.stageId).stage_id } };
  if (kind === "mail_claim") {
    if (typeof params.mailId !== "string" || params.mailId.length === 0 || params.mailId.length > MAX_MAIL_ID_LENGTH) {
      throw new RuleError("invalid_mail_id", HTTP_BAD_REQUEST, "mailId must be a non-empty string.");
    }
    return { kind, params: { mailId: params.mailId } };
  }
  return { kind, params: {} };
}

export function commitIntent(db, config, session, requestId, submittedPayload) {
  const nowMs = config.now();
  return withImmediateTransaction(db, () => {
    const intent = db.prepare("SELECT * FROM intents WHERE request_id = ?").get(requestId);
    if (!intent || intent.account_id !== session.accountId) throw new RuleError("intent_not_found", HTTP_NOT_FOUND, "No such intent belongs to this account.");
    if (hasSubmittedPayload(submittedPayload)) assertPayloadMatches(intent, submittedPayload);
    if (intent.status === "completed") {
      return { httpStatus: Number(intent.response_status), body: JSON.parse(intent.response_json), replayed: true };
    }
    if (nowMs > intent.expires_at_ms) throw new RuleError("intent_expired", HTTP_CONFLICT, "This intent has expired; create a fresh intent.");
    const params = JSON.parse(intent.params_json);
    const context = {
      db, config, session, intent, params, nowMs, at: isoAt(nowMs),
      requestId, transactionId: `tx-${requestId}`,
    };
    const result = dispatchCommit(intent.operation_id, context);
    const body = { ok: true, request_id: requestId, operation_id: intent.operation_id, kind: intent.kind, result };
    db.prepare(`
      UPDATE intents SET status = 'completed', response_status = ?, response_json = ?, completed_at = ?
      WHERE request_id = ? AND status = 'pending'
    `).run(HTTP_OK, JSON.stringify(body), context.at, requestId);
    return { httpStatus: HTTP_OK, body, replayed: false };
  });
}

function hasSubmittedPayload(submitted) {
  return isPlainObject(submitted) && Object.keys(submitted).length > 0;
}

function assertPayloadMatches(intent, submitted) {
  const candidate = { kind: submitted.kind ?? "", params: isPlainObject(submitted.params) ? submitted.params : {} };
  if (sha256Hex(canonicalJson(candidate)) !== intent.payload_hash) {
    throw new RuleError("payload_mismatch", HTTP_CONFLICT, "This request id was issued for a different payload; the original response is unchanged.");
  }
}

function dispatchCommit(operationId, context) {
  if (operationId === "op-shop-purchase") return commitShopPurchase(context);
  if (operationId === "op-craft") return commitCraft(context);
  if (operationId === "op-mail-claim") return commitMailClaim(context);
  if (operationId === "op-claim-quest") return commitClaimQuest(context);
  if (operationId === "op-claim-offline") return commitClaimOffline(context);
  if (operationId === "op-claim-quest-reward") return commitQuestClaim(context);
  if (operationId === "op-open-chest") return commitOpenChest(context);
  if (operationId === "op-level-up") return commitLevelUp(context);
  if (operationId === "op-battle-stage") return commitBattleStage(context);
  throw new RuleError("unsupported_operation", HTTP_CONFLICT, "This operation has no commit handler.");
}

function commitShopPurchase({ db, session, params, at, requestId, transactionId }) {
  const offer = getShopOffer(params.sku);
  const debit = debitCurrency(db, {
    accountId: session.accountId, currency: offer.currency, amountMinor: offer.priceMinor,
    operationId: "op-shop-purchase", actionKind: "shop_purchase",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#debitCurrency",
  });
  const credit = creditInventory(db, {
    characterId: session.characterId, itemId: offer.itemId, delta: offer.qty,
    operationId: "op-shop-purchase", actionKind: "shop_purchase",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#creditInventory",
  });
  return {
    sku: offer.sku, item_id: offer.itemId, qty: offer.qty,
    currency: offer.currency, spent_minor: offer.priceMinor,
    balance_after_minor: debit.balanceAfterMinor, inventory_qty_after: credit.qtyAfter,
  };
}

function commitCraft({ db, session, params, at, requestId, transactionId }) {
  const recipe = getRecipe(params.recipeId);
  const ore = debitInventory(db, {
    characterId: session.characterId, itemId: recipe.inputItemId, amount: recipe.inputQty,
    operationId: "op-craft", actionKind: "craft_or_consume",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#debitInventory",
  });
  const fee = debitCurrency(db, {
    accountId: session.accountId, currency: recipe.currency, amountMinor: recipe.feeMinor,
    operationId: "op-craft", actionKind: "craft_or_consume",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#debitCurrency",
  });
  const crafted = creditInventory(db, {
    characterId: session.characterId, itemId: recipe.itemId, delta: recipe.outputQty,
    operationId: "op-craft", actionKind: "craft_or_consume",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#creditInventory",
  });
  return {
    recipe_id: recipe.recipeId, consumed: [{ item_id: recipe.inputItemId, qty: recipe.inputQty, qty_after: ore.qtyAfter }],
    fee: { currency: recipe.currency, amount_minor: recipe.feeMinor, balance_after_minor: fee.balanceAfterMinor },
    produced: { item_id: recipe.itemId, qty: recipe.outputQty, qty_after: crafted.qtyAfter },
  };
}

function commitMailClaim({ db, session, params, at, requestId, transactionId }) {
  const mail = db.prepare("SELECT mail_id, items_json, claimed_at FROM mail WHERE mail_id = ? AND account_id = ?").get(params.mailId, session.accountId);
  if (!mail) throw new RuleError("mail_not_found", HTTP_NOT_FOUND, "No such mail belongs to this account.");
  const updated = db.prepare(`
    UPDATE mail SET claimed_at = ?, claimed_by_character_id = ?
    WHERE mail_id = ? AND account_id = ? AND claimed_at IS NULL
  `).run(at, session.characterId, params.mailId, session.accountId);
  if (Number(updated.changes) !== 1) throw new RuleError("mail_already_claimed", HTTP_CONFLICT, "That mail has already been claimed.");
  const items = JSON.parse(mail.items_json);
  const granted = items.map((item) => {
    const credited = creditInventory(db, {
      characterId: session.characterId, itemId: item.itemId, delta: item.qty,
      operationId: "op-mail-claim", actionKind: "mail_claim",
      transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#creditInventory",
    });
    return { item_id: item.itemId, qty: item.qty, qty_after: credited.qtyAfter };
  });
  return { mail_id: mail.mail_id, items: granted };
}

function commitClaimQuest({ db, session, nowMs, at, requestId, transactionId }) {
  const claimKey = getDailyClaimKey(nowMs);
  const claimed = db.prepare(`
    INSERT INTO reward_claims (account_id, claim_key, request_id, claimed_at)
    VALUES (?, ?, ?, ?) ON CONFLICT(account_id, claim_key) DO NOTHING
  `).run(session.accountId, claimKey, requestId, at);
  if (Number(claimed.changes) !== 1) throw new RuleError("already_claimed", HTTP_CONFLICT, "That reward was already claimed for this period.", { claim_key: claimKey });
  const credit = creditCurrency(db, {
    accountId: session.accountId, currency: DAILY_REWARD.currency, amountMinor: DAILY_REWARD.amountMinor,
    operationId: "op-claim-quest", actionKind: "grant_currency",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#creditCurrency",
  });
  return { claim_key: claimKey, currency: DAILY_REWARD.currency, granted_minor: DAILY_REWARD.amountMinor, balance_after_minor: credit.balanceAfterMinor };
}

function commitClaimOffline({ db, session, nowMs, at, requestId, transactionId }) {
  const account = db.prepare("SELECT last_seen_at_ms FROM accounts WHERE account_id = ?").get(session.accountId);
  if (!account) throw new RuleError("account_missing", HTTP_NOT_FOUND, "Account no longer exists.");
  const lastSeenAtMs = Number(account.last_seen_at_ms);
  const income = calculateOfflineIncome({ lastSeenAtMs, nowMs });
  if (!income.eligible) {
    throw new RuleError("no_offline_income", HTTP_CONFLICT, "Not enough server-clock time away to claim offline income.", {
      elapsed_seconds: income.elapsedSeconds, min_seconds: income.minSeconds,
    });
  }
  const claimWindow = db.prepare(`
    UPDATE accounts SET last_seen_at_ms = ? WHERE account_id = ? AND last_seen_at_ms = ?
  `).run(nowMs, session.accountId, lastSeenAtMs);
  if (Number(claimWindow.changes) !== 1) throw new RuleError("offline_claim_conflict", HTTP_CONFLICT, "The offline window changed; retry with a fresh intent.");
  const credit = creditCurrency(db, {
    accountId: session.accountId, currency: income.currency, amountMinor: income.amountMinor,
    operationId: "op-claim-offline", actionKind: "grant_currency",
    transactionId, idempotencyKey: requestId, at, actorId: session.accountId, codeMarker: "server/ledger.mjs#creditCurrency",
  });
  return {
    currency: income.currency, granted_minor: income.amountMinor, minutes: income.minutes,
    elapsed_seconds: income.elapsedSeconds, credited_seconds: income.creditedSeconds,
    capped: income.creditedSeconds < income.elapsedSeconds, cap_seconds: income.capSeconds,
    balance_after_minor: credit.balanceAfterMinor,
  };
}

export const economyRecipeIds = Object.freeze(Object.keys(CRAFT_RECIPES));
