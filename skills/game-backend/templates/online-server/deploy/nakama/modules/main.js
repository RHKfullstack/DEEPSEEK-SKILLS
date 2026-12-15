/** Owns real Nakama 3.42 JavaScript RPCs for server-authoritative profile, saves, quests, economy, social, rate limits, admin corrections and fraud review. */

var SAVE_CURRENT_VERSION = 2;
var SAVE_MIN_VERSION = 1;
var STARTER_GOLD_MINOR = 600;
var MAX_HERO_LEVEL = 10;
var LEVEL_UP_BASE_COST_MINOR = 100;
var CHEST_PRICE_MINOR = 100;
var OFFLINE_GOLD_PER_MINUTE_MINOR = 10;
var OFFLINE_CAP_SECONDS = 8 * 60 * 60;
var OFFLINE_MIN_SECONDS = 60;
var DAILY_STIPEND_GOLD_MINOR = 50;
var CHAT_MAX_LENGTH = 140;
var LEADERBOARD_DEFAULT_LIMIT = 10;
var LEADERBOARD_MAX_LIMIT = 50;
var SHOP_OFFERS = {
  ore_pack: { sku: "ore_pack", item_id: "ore", qty: 5, currency: "gold", price_minor: 120 },
  potion: { sku: "potion", item_id: "potion", qty: 1, currency: "gold", price_minor: 80 }
};
var CRAFT_RECIPES = {
  sword: { recipeId: "sword", itemId: "sword", outputQty: 1, currency: "gold", feeMinor: 50, inputItemId: "ore", inputQty: 3 }
};
var WELCOME_MAIL_ID = "welcome-v1";
var RATE_LIMITS = {
  "op-claim-quest": { window_seconds: 60, max_per_window: 10 },
  "op-claim-offline": { window_seconds: 60, max_per_window: 10 },
  "op-shop-purchase": { window_seconds: 60, max_per_window: 10 },
  "op-craft": { window_seconds: 10, max_per_window: 5 },
  "op-mail-claim": { window_seconds: 60, max_per_window: 10 },
  "op-admin-correction-grant": { window_seconds: 60, max_per_window: 10 },
  "op-admin-correction-deduct": { window_seconds: 60, max_per_window: 10 },
  "op-claim-quest-reward": { window_seconds: 60, max_per_window: 30 },
  "op-open-chest": { window_seconds: 60, max_per_window: 10 },
  "op-level-up": { window_seconds: 60, max_per_window: 10 },
  "op-battle-stage": { window_seconds: 10, max_per_window: 10 },
  "chat": { window_seconds: 10, max_per_window: 5 }
};
var QUESTS = [
  { quest_id: "main-hero-level-2", title: "Raise your hero to level 2", category: "main", metric: "level", mode: "max", target: 2, reward: { currency: "gold", amount_minor: 100 } },
  { quest_id: "main-first-chest", title: "Open your first chest", category: "main", metric: "chest", mode: "sum", target: 1, reward: { currency: "gold", amount_minor: 60 } },
  { quest_id: "main-first-win", title: "Win your first battle", category: "main", metric: "wins", mode: "sum", target: 1, reward: { currency: "gold", amount_minor: 80 } },
  { quest_id: "daily-win-1", title: "Win 1 battle", category: "daily", metric: "wins", mode: "sum", target: 1, reward: { currency: "gold", amount_minor: 40 } },
  { quest_id: "daily-win-2", title: "Win 2 battles", category: "daily", metric: "wins", mode: "sum", target: 2, reward: { currency: "gold", amount_minor: 80 } },
  { quest_id: "daily-open-chest", title: "Open 1 chest", category: "daily", metric: "chest", mode: "sum", target: 1, reward: { currency: "gold", amount_minor: 30 } },
  { quest_id: "weekly-win-3", title: "Win 3 battles this week", category: "weekly", metric: "wins", mode: "sum", target: 3, reward: { currency: "gem", amount_minor: 5 } },
  { quest_id: "weekly-boss-1", title: "Defeat a boss stage this week", category: "weekly", metric: "boss", mode: "sum", target: 1, reward: { currency: "gem", amount_minor: 10 } },
  { quest_id: "achievement-hero-level-3", title: "Reach hero level 3", category: "achievement", metric: "level", mode: "max", target: 3, reward: { currency: "gem", amount_minor: 15 } },
  { quest_id: "achievement-stage-3", title: "Clear stage 3", category: "achievement", metric: "stage", mode: "max", target: 3, reward: { currency: "gold", amount_minor: 300 } },
  { quest_id: "achievement-chest-2", title: "Open 2 chests", category: "achievement", metric: "chest", mode: "sum", target: 2, reward: { currency: "gem", amount_minor: 8 } },
  { quest_id: "achievement-boss-2", title: "Defeat 2 boss stages", category: "achievement", metric: "boss", mode: "sum", target: 2, reward: { currency: "gem", amount_minor: 12 } }
];
var QUESTS_BY_ID = {};
for (var questIndex = 0; questIndex < QUESTS.length; questIndex += 1) QUESTS_BY_ID[QUESTS[questIndex].quest_id] = QUESTS[questIndex];
var CHESTS = { wooden_chest: { chest_id: "wooden_chest", currency: "gold", price_minor: CHEST_PRICE_MINOR } };
var STAGES = {
  "1": { stage_id: 1, boss: false, enemy_power: 10, reward_gold_minor: 25, reward_gem_minor: 0 },
  "2": { stage_id: 2, boss: false, enemy_power: 30, reward_gold_minor: 40, reward_gem_minor: 0 },
  "3": { stage_id: 3, boss: true, enemy_power: 50, reward_gold_minor: 75, reward_gem_minor: 1 }
};
var ALLOWED_PARAMS = {
  shop_purchase: ["sku"], craft: ["recipeId"], mail_claim: ["mailId"], claim_quest: [], claim_offline: [],
  open_chest: ["chestId"], level_up: [], battle_stage: ["stageId"], quest_claim: ["questId"]
};
var OPERATION_BY_KIND = {
  shop_purchase: "op-shop-purchase", craft: "op-craft", mail_claim: "op-mail-claim",
  claim_quest: "op-claim-quest", claim_offline: "op-claim-offline",
  open_chest: "op-open-chest", level_up: "op-level-up", battle_stage: "op-battle-stage", quest_claim: "op-claim-quest-reward"
};
var FORBIDDEN_FIELD = /(price|amount|qty|quantity|delta|balance|reward|grant|value|total|score|now|time|clock|progress|target|period|currency|outcome|enemy|level|claimed|complete|gold|gem)/i;
var SCHEMA_SQL = [
  "CREATE TABLE IF NOT EXISTS game_players (user_id text PRIMARY KEY, gold bigint NOT NULL DEFAULT 0, gem bigint NOT NULL DEFAULT 0, hero_level int NOT NULL DEFAULT 1, last_seen_at_ms bigint, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())",
  "ALTER TABLE game_players ADD COLUMN IF NOT EXISTS last_seen_at_ms bigint",
  "CREATE TABLE IF NOT EXISTS game_inventory (user_id text NOT NULL, item_id text NOT NULL, qty int NOT NULL DEFAULT 0, PRIMARY KEY (user_id, item_id))",
  "CREATE TABLE IF NOT EXISTS game_saves (user_id text PRIMARY KEY, version int NOT NULL DEFAULT 1, save_json jsonb NOT NULL DEFAULT '{}'::jsonb, upgraded_from int, updated_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_quest_clock (user_id text PRIMARY KEY, last_daily date NOT NULL, last_weekly date NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_quest_state (user_id text NOT NULL, quest_id text NOT NULL, period_key text NOT NULL, progress int NOT NULL DEFAULT 0 CHECK (progress >= 0), claimed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, quest_id, period_key))",
  "CREATE TABLE IF NOT EXISTS game_ledger (id bigserial PRIMARY KEY, user_id text NOT NULL, currency text NOT NULL, delta bigint NOT NULL, balance_before bigint NOT NULL, balance_after bigint NOT NULL, operation_id text NOT NULL, request_id text NOT NULL, audit_id bigint, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, currency, request_id), CHECK (balance_before >= 0), CHECK (balance_after >= 0), CHECK (balance_after = balance_before + delta))",
  "CREATE TABLE IF NOT EXISTS game_audit (id bigserial PRIMARY KEY, user_id text NOT NULL, actor text NOT NULL, action text NOT NULL, subject text NOT NULL, before_json jsonb, after_json jsonb, request_id text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_intents (request_id text PRIMARY KEY, user_id text NOT NULL, kind text NOT NULL, params_json jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', response_json jsonb, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz)",
  "CREATE TABLE IF NOT EXISTS game_reward_claims (user_id text NOT NULL, claim_key text NOT NULL, request_id text NOT NULL, claimed_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, claim_key))",
  "CREATE TABLE IF NOT EXISTS game_mail (user_id text NOT NULL, mail_id text NOT NULL, items_json jsonb NOT NULL, claimed_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, mail_id))",
  "CREATE TABLE IF NOT EXISTS game_rate_buckets (user_id text NOT NULL, action text NOT NULL, window_start bigint NOT NULL, count int NOT NULL, PRIMARY KEY (user_id, action, window_start))",
  "CREATE TABLE IF NOT EXISTS game_chat (id bigserial PRIMARY KEY, user_id text NOT NULL, username text, body text NOT NULL, created_at_ms bigint NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_corrections (request_id text PRIMARY KEY, ticket_id text NOT NULL, approver text NOT NULL, target_user_id text NOT NULL, currency text NOT NULL, delta_minor bigint NOT NULL, reason text NOT NULL, reverses_request_id text, balance_before_minor bigint, balance_after_minor bigint, ledger_id bigint, audit_id bigint, response_json jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_fraud_reviews (review_id text PRIMARY KEY, signal text NOT NULL, player_ids jsonb NOT NULL, evidence_refs jsonb NOT NULL, reviewed_at timestamptz NOT NULL, reviewer text NOT NULL, decision text NOT NULL, note text, created_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_test_clock (id int PRIMARY KEY CHECK (id = 1), now_ms bigint NOT NULL)",
  "CREATE INDEX IF NOT EXISTS game_ledger_user_idx ON game_ledger(user_id, id)",
  "CREATE INDEX IF NOT EXISTS game_intents_user_idx ON game_intents(user_id, status)",
  "CREATE INDEX IF NOT EXISTS game_chat_created_idx ON game_chat(id)",
  "CREATE INDEX IF NOT EXISTS game_quest_state_user_idx ON game_quest_state(user_id, quest_id)",
  "CREATE OR REPLACE FUNCTION game_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '%_mutation_forbidden', TG_TABLE_NAME; END $$",
  "DROP TRIGGER IF EXISTS game_ledger_append_only ON game_ledger",
  "CREATE TRIGGER game_ledger_append_only BEFORE UPDATE OR DELETE ON game_ledger FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()",
  "DROP TRIGGER IF EXISTS game_audit_append_only ON game_audit",
  "CREATE TRIGGER game_audit_append_only BEFORE UPDATE OR DELETE ON game_audit FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()",
  "DROP TRIGGER IF EXISTS game_quest_delete_forbidden ON game_quest_state",
  "CREATE TRIGGER game_quest_delete_forbidden BEFORE DELETE ON game_quest_state FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()",
  "DROP TRIGGER IF EXISTS game_fraud_reviews_append_only ON game_fraud_reviews",
  "CREATE TRIGGER game_fraud_reviews_append_only BEFORE UPDATE OR DELETE ON game_fraud_reviews FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()",
  "DROP TRIGGER IF EXISTS game_corrections_append_only ON game_corrections",
  "CREATE TRIGGER game_corrections_append_only BEFORE UPDATE OR DELETE ON game_corrections FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()"
];

function errorResponse(code, message, details) {
  return JSON.stringify({ ok: false, error: { code: code, message: message, details: details || {} } });
}

function parsePayload(payload) {
  if (!payload || payload === "") return {};
  var parsed;
  try { parsed = JSON.parse(payload); } catch (error) { return null; }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  return parsed;
}

function asObject(value) {
  if (typeof value === "string") {
    try { return JSON.parse(value); } catch (error) { return {}; }
  }
  return value || {};
}

function periodKeys(nowMs) {
  var d = new Date(nowMs);
  var daily = d.toISOString().slice(0, 10);
  var dow = d.getUTCDay();
  var daysSinceMonday = (dow + 6) % 7;
  var monday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - daysSinceMonday));
  return { daily: daily, weekly: monday.toISOString().slice(0, 10) };
}

function periodKeyFor(entry, keys) {
  if (entry.category === "daily") return "daily:" + keys.daily;
  if (entry.category === "weekly") return "weekly:" + keys.weekly;
  return "permanent";
}

function serverNow(nk) {
  var rows = nk.sqlQuery("SELECT now_ms FROM game_test_clock WHERE id = 1", []);
  if (rows && rows.length === 1 && rows[0].now_ms !== null) return Number(rows[0].now_ms);
  return Date.now();
}

function isAdminCaller(ctx) {
  return !ctx.userId;
}

function consumeRateLimit(nk, subject, action, nowMs) {
  var policy = RATE_LIMITS[action];
  if (!policy) return { ok: true };
  var windowMs = policy.window_seconds * 1000;
  var windowStart = Math.floor(nowMs / windowMs) * policy.window_seconds;
  var rows = nk.sqlQuery(
    "INSERT INTO game_rate_buckets(user_id, action, window_start, count) VALUES($1, $2, $3, 1) " +
    "ON CONFLICT(user_id, action, window_start) DO UPDATE SET count = game_rate_buckets.count + 1 RETURNING count",
    [subject, action, windowStart]
  );
  var count = Number(rows[0].count);
  if (count > policy.max_per_window) {
    var retryAfter = Math.max(1, Math.ceil((windowStart * 1000 + windowMs - nowMs) / 1000));
    return { ok: false, error: { code: "rate_limited", message: "Too many requests for this action; retry later.", details: { action: action, limit: policy.max_per_window, window_seconds: policy.window_seconds, retry_after_seconds: retryAfter } } };
  }
  return { ok: true, remaining: policy.max_per_window - count };
}

function ensurePlayer(nk, ctx, nowMs) {
  var userId = ctx.userId;
  var at = typeof nowMs === "number" ? nowMs : serverNow(nk);
  nk.sqlQuery(
    "WITH p AS (INSERT INTO game_players(user_id, gold, gem, hero_level, last_seen_at_ms) VALUES($1, 600, 0, 1, $2::bigint) ON CONFLICT(user_id) DO NOTHING RETURNING user_id, 0::bigint AS before, 600::bigint AS after), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'system', 'starter_credit', 'wallet:gold', jsonb_build_object('balance_minor', before), jsonb_build_object('balance_minor', after), 'starter:' || $1, '{\"reason\":\"new_player_starter_purse\"}'::jsonb FROM p RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', 600, before, after, 'op-starter-grant', 'starter:' || $1, a.id FROM p CROSS JOIN a RETURNING id) " +
    "SELECT (SELECT count(*) FROM p) AS created, (SELECT count(*) FROM l) AS ledger_rows",
    [userId, at]
  );
  nk.sqlExec("UPDATE game_players SET last_seen_at_ms = $2::bigint WHERE user_id = $1 AND last_seen_at_ms IS NULL", [userId, at]);
  nk.sqlExec("INSERT INTO game_inventory(user_id, item_id, qty) VALUES($1, 'potion', 1), ($1, 'ore', 2) ON CONFLICT(user_id, item_id) DO NOTHING", [userId]);
  nk.sqlExec("INSERT INTO game_saves(user_id, version, save_json) VALUES($1, 1, '{\"hero_name\":\"Wanderer\",\"tutorial_seen\":false,\"ui_theme\":\"classic\"}'::jsonb) ON CONFLICT(user_id) DO NOTHING", [userId]);
  nk.sqlExec("INSERT INTO game_mail(user_id, mail_id, items_json) VALUES($1, 'welcome-v1', '[{\"item_id\":\"ore\",\"qty\":3},{\"item_id\":\"potion\",\"qty\":1}]'::jsonb) ON CONFLICT(user_id, mail_id) DO NOTHING", [userId]);
}

function getPlayer(nk, userId) {
  var rows = nk.sqlQuery("SELECT gold, gem, hero_level FROM game_players WHERE user_id = $1", [userId]);
  if (!rows || rows.length === 0) return { gold: 0, gem: 0, hero_level: 1 };
  return { gold: Number(rows[0].gold), gem: Number(rows[0].gem), hero_level: Number(rows[0].hero_level) };
}

function ensureClock(nk, userId, nowMs) {
  var current = periodKeys(nowMs);
  nk.sqlExec(
    "INSERT INTO game_quest_clock(user_id, last_daily, last_weekly, updated_at) VALUES($1, $2::date, $3::date, now()) " +
    "ON CONFLICT(user_id) DO UPDATE SET last_daily = GREATEST(game_quest_clock.last_daily, EXCLUDED.last_daily), last_weekly = GREATEST(game_quest_clock.last_weekly, EXCLUDED.last_weekly), updated_at = now()",
    [userId, current.daily, current.weekly]
  );
  var rows = nk.sqlQuery("SELECT to_char(last_daily, 'YYYY-MM-DD') AS daily, to_char(last_weekly, 'YYYY-MM-DD') AS weekly FROM game_quest_clock WHERE user_id = $1", [userId]);
  return { daily: String(rows[0].daily), weekly: String(rows[0].weekly) };
}

function questBoard(nk, userId, nowMs) {
  var player = getPlayer(nk, userId);
  var keys = ensureClock(nk, userId, nowMs);
  var rows = nk.sqlQuery("SELECT quest_id, period_key, progress, claimed_at FROM game_quest_state WHERE user_id = $1", [userId]);
  var states = {};
  for (var i = 0; i < rows.length; i += 1) states[rows[i].quest_id + "|" + rows[i].period_key] = rows[i];
  var list = [];
  for (var j = 0; j < QUESTS.length; j += 1) {
    var entry = QUESTS[j];
    var periodKey = periodKeyFor(entry, keys);
    var state = states[entry.quest_id + "|" + periodKey];
    var progress = state ? Number(state.progress) : 0;
    var claimed = !!(state && state.claimed_at);
    var complete = progress >= entry.target;
    list.push({ quest_id: entry.quest_id, title: entry.title, category: entry.category, metric: entry.metric, mode: entry.mode, target: entry.target, progress: progress, complete: complete, claimed: claimed, claimable: complete && !claimed, period_key: periodKey, reward: entry.reward });
  }
  return { server_time: new Date(nowMs).toISOString(), periods: keys, hero_level: player.hero_level, quests: list };
}

function bumpQuests(nk, userId, metric, value, keys) {
  for (var i = 0; i < QUESTS.length; i += 1) {
    var entry = QUESTS[i];
    if (entry.metric !== metric) continue;
    var periodKey = periodKeyFor(entry, keys);
    if (entry.mode === "max") {
      nk.sqlExec(
        "INSERT INTO game_quest_state(user_id, quest_id, period_key, progress, updated_at) VALUES($1, $2, $3, LEAST($5::int, $4::int), now()) " +
        "ON CONFLICT(user_id, quest_id, period_key) DO UPDATE SET progress = GREATEST(game_quest_state.progress, EXCLUDED.progress), updated_at = now()",
        [userId, entry.quest_id, periodKey, value, entry.target]
      );
    } else {
      nk.sqlExec(
        "INSERT INTO game_quest_state(user_id, quest_id, period_key, progress, updated_at) VALUES($1, $2, $3, LEAST($5::int, $4::int), now()) " +
        "ON CONFLICT(user_id, quest_id, period_key) DO UPDATE SET progress = LEAST($5::int, game_quest_state.progress + EXCLUDED.progress), updated_at = now()",
        [userId, entry.quest_id, periodKey, value, entry.target]
      );
    }
  }
}

function rpcProfileGet(ctx, logger, nk, payload) {
  var nowMs = serverNow(nk);
  ensurePlayer(nk, ctx, nowMs);
  nk.sqlExec("UPDATE game_players SET last_seen_at_ms = $2::bigint WHERE user_id = $1", [ctx.userId, nowMs]);
  var keys = ensureClock(nk, ctx.userId, nowMs);
  var player = getPlayer(nk, ctx.userId);
  var save = nk.sqlQuery("SELECT version FROM game_saves WHERE user_id = $1", [ctx.userId])[0];
  var invRows = nk.sqlQuery("SELECT item_id, qty FROM game_inventory WHERE user_id = $1 ORDER BY item_id", [ctx.userId]);
  var inventory = {};
  for (var i = 0; i < invRows.length; i += 1) inventory[invRows[i].item_id] = Number(invRows[i].qty);
  var mailRows = nk.sqlQuery("SELECT mail_id, items_json::text AS items_text, claimed_at IS NOT NULL AS claimed FROM game_mail WHERE user_id = $1 ORDER BY mail_id", [ctx.userId]);
  var mail = [];
  for (var j = 0; j < mailRows.length; j += 1) mail.push({ mail_id: mailRows[j].mail_id, items: asObject(mailRows[j].items_text), claimed: !!mailRows[j].claimed });
  var score = (inventory.sword || 0) * 5000 + (inventory.potion || 0) * 100 + (inventory.ore || 0) * 20;
  return JSON.stringify({ ok: true, user_id: ctx.userId, username: ctx.username || "", balances: { gold: player.gold, gem: player.gem }, inventory: inventory, leaderboard_score: score, mail: mail, last_seen_at: new Date(nowMs).toISOString(), hero_level: player.hero_level, save_version: Number(save.version), periods: keys, server_time: new Date(nowMs).toISOString() });
}

function rpcQuestsGet(ctx, logger, nk, payload) {
  var nowMs = serverNow(nk);
  ensurePlayer(nk, ctx, nowMs);
  return JSON.stringify({ ok: true, result: questBoard(nk, ctx.userId, nowMs) });
}

function rpcSaveGet(ctx, logger, nk, payload) {
  ensurePlayer(nk, ctx);
  var row = nk.sqlQuery("SELECT version, upgraded_from, save_json::text AS save_text, updated_at::text AS updated_at FROM game_saves WHERE user_id = $1", [ctx.userId])[0];
  return JSON.stringify({ ok: true, save_version: Number(row.version), upgraded_from: row.upgraded_from === null ? null : Number(row.upgraded_from), save: asObject(row.save_text), updated_at: row.updated_at });
}

function validateSaveData(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, code: "save_invalid", message: "Save data must be a JSON object." };
  var allowed = ["hero_name", "tutorial_seen", "ui_theme"];
  var keys = Object.keys(data);
  for (var i = 0; i < keys.length; i += 1) {
    var key = keys[i];
    if (FORBIDDEN_FIELD.test(key)) return { ok: false, code: "save_field_not_allowed", message: "Save field is server-owned: " + key };
    if (allowed.indexOf(key) === -1) return { ok: false, code: "save_field_not_allowed", message: "Save field is not allowed: " + key };
  }
  if (Object.prototype.hasOwnProperty.call(data, "hero_name") && (typeof data.hero_name !== "string" || data.hero_name.length < 1 || data.hero_name.length > 24)) return { ok: false, code: "save_invalid", message: "hero_name must be 1-24 characters." };
  if (Object.prototype.hasOwnProperty.call(data, "tutorial_seen") && typeof data.tutorial_seen !== "boolean") return { ok: false, code: "save_invalid", message: "tutorial_seen must be boolean." };
  if (Object.prototype.hasOwnProperty.call(data, "ui_theme") && ["classic", "dark", "light"].indexOf(data.ui_theme) === -1) return { ok: false, code: "save_invalid", message: "ui_theme must be classic, dark or light." };
  return { ok: true };
}

function rpcSavePut(ctx, logger, nk, payload) {
  ensurePlayer(nk, ctx);
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var baseVersion = input.base_version;
  if (typeof baseVersion !== "number" || Math.floor(baseVersion) !== baseVersion) return errorResponse("invalid_save_version", "base_version must be an integer.");
  if (baseVersion > SAVE_CURRENT_VERSION) return errorResponse("future_save_rejected", "A future save version is rejected; this build will not guess at newer fields.");
  if (baseVersion < SAVE_MIN_VERSION) return errorResponse("unsupported_save_version", "Save version is below the supported minimum.");
  var validation = validateSaveData(input.data || {});
  if (!validation.ok) return errorResponse(validation.code, validation.message);
  var row = nk.sqlQuery("SELECT version, save_json::text AS save_text, upgraded_from FROM game_saves WHERE user_id = $1", [ctx.userId])[0];
  if (Number(row.version) !== baseVersion) return errorResponse("save_version_conflict", "Save changed since the client read it.");
  var merged = asObject(row.save_text);
  var incoming = input.data || {};
  var keys = Object.keys(incoming);
  for (var i = 0; i < keys.length; i += 1) merged[keys[i]] = incoming[keys[i]];
  if (!merged.ui_theme) merged.ui_theme = "classic";
  var upgradedFrom = row.upgraded_from === null ? (baseVersion === 1 ? 1 : null) : Number(row.upgraded_from);
  var result = nk.sqlExec(
    "UPDATE game_saves SET version = $3, save_json = $4::jsonb, upgraded_from = $5::int, updated_at = now() WHERE user_id = $1 AND version = $2",
    [ctx.userId, baseVersion, SAVE_CURRENT_VERSION, JSON.stringify(merged), upgradedFrom]
  );
  if (Number(result.rowsAffected) !== 1) return errorResponse("save_version_conflict", "Save changed concurrently.");
  return JSON.stringify({ ok: true, save_version: SAVE_CURRENT_VERSION, upgraded_from: upgradedFrom, save: merged });
}

function validateIntentPayload(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, code: "invalid_intent", message: "Intent must be a JSON object." };
  var allowedTop = ["kind", "params"];
  var topKeys = Object.keys(input);
  for (var i = 0; i < topKeys.length; i += 1) if (allowedTop.indexOf(topKeys[i]) === -1) return { ok: false, code: "forbidden_client_field", message: "Client field is not accepted: " + topKeys[i] };
  var kind = String(input.kind || "");
  if (!ALLOWED_PARAMS[kind]) return { ok: false, code: "unknown_intent_kind", message: "Unknown intent kind." };
  var params = input.params || {};
  if (typeof params !== "object" || Array.isArray(params)) return { ok: false, code: "invalid_intent_params", message: "Intent params must be an object." };
  var allowed = ALLOWED_PARAMS[kind];
  var paramKeys = Object.keys(params);
  for (var j = 0; j < paramKeys.length; j += 1) {
    if (allowed.indexOf(paramKeys[j]) === -1) return { ok: false, code: FORBIDDEN_FIELD.test(paramKeys[j]) ? "forbidden_client_field" : "unknown_client_field", message: "Client field is not accepted for " + kind + ": " + paramKeys[j] };
  }
  if (kind === "open_chest") {
    if (typeof params.chestId !== "string" || !CHESTS[params.chestId]) return { ok: false, code: "unknown_chest", message: "Unknown chest." };
    return { ok: true, kind: kind, params: { chestId: params.chestId } };
  }
  if (kind === "battle_stage") {
    if (typeof params.stageId !== "number" || Math.floor(params.stageId) !== params.stageId || !STAGES[String(params.stageId)]) return { ok: false, code: "unknown_stage", message: "Unknown stage." };
    return { ok: true, kind: kind, params: { stageId: params.stageId } };
  }
  if (kind === "quest_claim") {
    if (typeof params.questId !== "string" || !QUESTS_BY_ID[params.questId]) return { ok: false, code: "unknown_quest", message: "Unknown quest." };
    return { ok: true, kind: kind, params: { questId: params.questId } };
  }
  if (kind === "shop_purchase") {
    if (typeof params.sku !== "string" || !SHOP_OFFERS[params.sku]) return { ok: false, code: "unknown_sku", message: "Unknown shop offer." };
    return { ok: true, kind: kind, params: { sku: params.sku } };
  }
  if (kind === "craft") {
    if (typeof params.recipeId !== "string" || !CRAFT_RECIPES[params.recipeId]) return { ok: false, code: "unknown_recipe", message: "Unknown crafting recipe." };
    return { ok: true, kind: kind, params: { recipeId: params.recipeId } };
  }
  if (kind === "mail_claim") {
    if (typeof params.mailId !== "string" || params.mailId.length < 1 || params.mailId.length > 128) return { ok: false, code: "invalid_mail_id", message: "mailId must be 1-128 characters." };
    return { ok: true, kind: kind, params: { mailId: params.mailId } };
  }
  return { ok: true, kind: kind, params: {} };
}

function rpcIntentCreate(ctx, logger, nk, payload) {
  var nowMs = serverNow(nk);
  ensurePlayer(nk, ctx, nowMs);
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var validated = validateIntentPayload(input);
  if (!validated.ok) return errorResponse(validated.code, validated.message);
  var operationId = OPERATION_BY_KIND[validated.kind];
  var rate = consumeRateLimit(nk, ctx.userId, operationId, nowMs);
  if (!rate.ok) return JSON.stringify({ ok: false, error: rate.error });
  var requestId = "req-" + nk.uuidv4();
  nk.sqlExec("INSERT INTO game_intents(request_id, user_id, kind, params_json, status) VALUES($1, $2, $3, $4::jsonb, 'pending')", [requestId, ctx.userId, validated.kind, JSON.stringify(validated.params)]);
  return JSON.stringify({ ok: true, request_id: requestId, kind: validated.kind, operation_id: operationId, status: "pending" });
}

function executeOpenChest(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx);
  var rows = nk.sqlQuery(
    "WITH p AS (UPDATE game_players SET gold = gold - 100, updated_at = now() WHERE user_id = $1 AND gold >= 100 RETURNING gold + 100 AS before, gold AS after), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'open_chest', 'chest:wooden_chest', jsonb_build_object('gold', before), jsonb_build_object('gold', after, 'chest_id', 'wooden_chest'), $2, '{}'::jsonb FROM p RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', -100, before, after, 'op-open-chest', $2, a.id FROM p CROSS JOIN a RETURNING id), " +
    "inv AS (INSERT INTO game_inventory(user_id, item_id, qty) SELECT $1, v.item_id, v.qty FROM (VALUES ('potion', 2), ('ore', 3)) AS v(item_id, qty) WHERE EXISTS (SELECT 1 FROM p) ON CONFLICT(user_id, item_id) DO UPDATE SET qty = game_inventory.qty + EXCLUDED.qty RETURNING item_id) " +
    "SELECT after, (SELECT count(*) FROM l) AS ledger_rows, (SELECT count(*) FROM inv) AS inventory_rows FROM p",
    [ctx.userId, requestId]
  );
  if (!rows || rows.length === 0) return { ok: false, error: { code: "insufficient_funds", message: "Not enough gold to open chest." } };
  var keys = ensureClock(nk, ctx.userId, nowMs);
  bumpQuests(nk, ctx.userId, "chest", 1, keys);
  return { ok: true, result: { chest_id: "wooden_chest", spent: { currency: "gold", amount_minor: 100 }, balance_after_minor: Number(rows[0].after), loot: [{ item_id: "potion", qty: 2 }, { item_id: "ore", qty: 3 }], quest_periods: keys } };
}

function executeLevelUp(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx);
  var player = getPlayer(nk, ctx.userId);
  if (player.hero_level >= MAX_HERO_LEVEL) return { ok: false, error: { code: "hero_max_level", message: "Hero is at maximum level." } };
  var cost = LEVEL_UP_BASE_COST_MINOR * player.hero_level;
  var rows = nk.sqlQuery(
    "WITH p AS (UPDATE game_players SET gold = gold - $3, hero_level = hero_level + 1, updated_at = now() WHERE user_id = $1 AND gold >= $3 AND hero_level = $2 RETURNING gold + $3 AS before, gold AS after, hero_level), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'level_up', 'hero:level', jsonb_build_object('gold', before, 'hero_level', $2), jsonb_build_object('gold', after, 'hero_level', hero_level), $4, '{}'::jsonb FROM p RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', -$3, before, after, 'op-level-up', $4, a.id FROM p CROSS JOIN a RETURNING id) " +
    "SELECT after, hero_level FROM p",
    [ctx.userId, player.hero_level, cost, requestId]
  );
  if (!rows || rows.length === 0) return { ok: false, error: { code: "insufficient_funds", message: "Not enough gold to level up." } };
  var newLevel = Number(rows[0].hero_level);
  var keys = ensureClock(nk, ctx.userId, nowMs);
  bumpQuests(nk, ctx.userId, "level", newLevel, keys);
  return { ok: true, result: { hero_level_before: player.hero_level, hero_level: newLevel, cost: { currency: "gold", amount_minor: cost }, balance_after_minor: Number(rows[0].after), quest_periods: keys } };
}

function executeBattleStage(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx);
  var stage = STAGES[String(params.stageId)];
  var player = getPlayer(nk, ctx.userId);
  var invRows = nk.sqlQuery("SELECT item_id, qty FROM game_inventory WHERE user_id = $1", [ctx.userId]);
  var qty = { sword: 0, potion: 0, ore: 0 };
  for (var i = 0; i < invRows.length; i += 1) if (Object.prototype.hasOwnProperty.call(qty, invRows[i].item_id)) qty[invRows[i].item_id] = Number(invRows[i].qty);
  var heroPower = player.hero_level * 20 + qty.sword * 25 + qty.potion * 2 + qty.ore * 1;
  if (heroPower < stage.enemy_power) return { ok: true, result: { stage_id: stage.stage_id, boss: stage.boss, won: false, hero_power: heroPower, enemy_power: stage.enemy_power, reward: null, progress_recorded: false } };
  var rows = nk.sqlQuery(
    "WITH p AS (UPDATE game_players SET gold = gold + $2, gem = gem + $3, updated_at = now() WHERE user_id = $1 RETURNING gold AS gold_after, gem AS gem_after, gold - $2 AS gold_before, gem - $3 AS gem_before), " +
    "a1 AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'battle_stage', format('stage:%s', $4::int), '{}'::jsonb, jsonb_build_object('stage_id', $4::int, 'boss', $5::int, 'won', true), $6, '{}'::jsonb FROM p RETURNING id), " +
    "l1 AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', $2, gold_before, gold_after, 'op-battle-stage', $6, a1.id FROM p CROSS JOIN a1 RETURNING id), " +
    "a2 AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'battle_stage', format('stage:%s', $4::int), '{}'::jsonb, jsonb_build_object('stage_id', $4::int, 'boss', $5::int, 'won', true), $6, '{}'::jsonb FROM p WHERE $3::bigint > 0 RETURNING id), " +
    "l2 AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gem', $3, gem_before, gem_after, 'op-battle-stage', $6, a2.id FROM p CROSS JOIN a2 WHERE $3::bigint > 0 RETURNING id) " +
    "SELECT gold_after, gem_after FROM p",
    [ctx.userId, stage.reward_gold_minor, stage.reward_gem_minor, stage.stage_id, stage.boss ? 1 : 0, requestId]
  );
  var keys = ensureClock(nk, ctx.userId, nowMs);
  bumpQuests(nk, ctx.userId, "wins", 1, keys);
  bumpQuests(nk, ctx.userId, "stage", stage.stage_id, keys);
  if (stage.boss) bumpQuests(nk, ctx.userId, "boss", 1, keys);
  return { ok: true, result: { stage_id: stage.stage_id, boss: stage.boss, won: true, hero_power: heroPower, enemy_power: stage.enemy_power, reward: { gold_minor: stage.reward_gold_minor, gem_minor: stage.reward_gem_minor }, gold_balance_after_minor: Number(rows[0].gold_after), gem_balance_after_minor: Number(rows[0].gem_after), progress_recorded: true, quest_periods: keys } };
}

function executeQuestClaim(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx);
  var entry = QUESTS_BY_ID[params.questId];
  var keys = ensureClock(nk, ctx.userId, nowMs);
  var periodKey = periodKeyFor(entry, keys);
  var stateRows = nk.sqlQuery("SELECT progress, claimed_at FROM game_quest_state WHERE user_id = $1 AND quest_id = $2 AND period_key = $3", [ctx.userId, entry.quest_id, periodKey]);
  var state = stateRows.length > 0 ? stateRows[0] : null;
  var progress = state ? Number(state.progress) : 0;
  if (!state || progress < entry.target) return { ok: false, error: { code: "quest_incomplete", message: "Quest is not complete for the current period.", details: { quest_id: entry.quest_id, progress: progress, target: entry.target, period_key: periodKey } } };
  if (state.claimed_at) return { ok: false, error: { code: "already_claimed", message: "Quest reward already claimed for this period.", details: { quest_id: entry.quest_id, period_key: periodKey } } };
  var goldReward = entry.reward.currency === "gold" ? entry.reward.amount_minor : 0;
  var gemReward = entry.reward.currency === "gem" ? entry.reward.amount_minor : 0;
  var rows = nk.sqlQuery(
    "WITH c AS (UPDATE game_quest_state SET claimed_at = now(), updated_at = now() WHERE user_id = $1 AND quest_id = $2::text AND period_key = $3::text AND claimed_at IS NULL AND progress >= $4::int RETURNING quest_id), " +
    "p AS (UPDATE game_players SET gold = gold + $5::bigint, gem = gem + $6::bigint, updated_at = now() WHERE user_id = $1 AND EXISTS (SELECT 1 FROM c) RETURNING gold AS gold_after, gem AS gem_after, gold - $5::bigint AS gold_before, gem - $6::bigint AS gem_before), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'grant_currency', 'quest:' || $2::text, jsonb_build_object('gold', gold_before, 'gem', gem_before), jsonb_build_object('gold', gold_after, 'gem', gem_after, 'quest_id', $2::text, 'period_key', $3::text), $7::text, jsonb_build_object('quest_id', $2::text, 'period_key', $3::text, 'reward_currency', $8::text, 'reward_amount_minor', $9::bigint) FROM p RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, $8::text, $9::bigint, CASE WHEN $8::text = 'gold' THEN gold_before ELSE gem_before END, CASE WHEN $8::text = 'gold' THEN gold_after ELSE gem_after END, 'op-claim-quest-reward', $7::text, a.id FROM p CROSS JOIN a RETURNING id) " +
    "SELECT (SELECT count(*) FROM c) AS claimed_count, gold_after, gem_after, (SELECT count(*) FROM l) AS ledger_rows FROM p",
    [ctx.userId, entry.quest_id, periodKey, entry.target, goldReward, gemReward, requestId, entry.reward.currency, entry.reward.amount_minor]
  );
  if (!rows || rows.length === 0 || Number(rows[0].claimed_count) !== 1) {
    var reread = nk.sqlQuery("SELECT claimed_at FROM game_quest_state WHERE user_id = $1 AND quest_id = $2 AND period_key = $3", [ctx.userId, entry.quest_id, periodKey])[0];
    if (reread && reread.claimed_at) return { ok: false, error: { code: "already_claimed", message: "Quest reward already claimed for this period.", details: { quest_id: entry.quest_id, period_key: periodKey } } };
    return { ok: false, error: { code: "quest_incomplete", message: "Quest is not complete for the current period." } };
  }
  var balanceAfter = entry.reward.currency === "gold" ? Number(rows[0].gold_after) : Number(rows[0].gem_after);
  return { ok: true, result: { quest_id: entry.quest_id, period_key: periodKey, progress: progress, target: entry.target, reward: entry.reward, balance_after_minor: balanceAfter, gold_after_minor: Number(rows[0].gold_after), gem_after_minor: Number(rows[0].gem_after) } };
}

function executeShopPurchase(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx, nowMs);
  var offer = SHOP_OFFERS[params.sku];
  var rows = nk.sqlQuery(
    "WITH p AS (UPDATE game_players SET gold = gold - $3::bigint, updated_at = now() WHERE user_id = $1 AND gold >= $3::bigint RETURNING gold + $3::bigint AS before, gold AS after), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'shop_purchase', 'sku:' || $4::text, jsonb_build_object('gold', before), jsonb_build_object('gold', after, 'sku', $4::text, 'item_id', $5::text, 'qty', $6::int), $2, '{}'::jsonb FROM p RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', -$3::bigint, before, after, 'op-shop-purchase', $2, a.id FROM p CROSS JOIN a RETURNING id), " +
    "inv AS (INSERT INTO game_inventory(user_id, item_id, qty) SELECT $1, $5::text, $6::int WHERE EXISTS (SELECT 1 FROM p) ON CONFLICT(user_id, item_id) DO UPDATE SET qty = game_inventory.qty + EXCLUDED.qty RETURNING qty) " +
    "SELECT after, (SELECT qty FROM inv) AS inventory_qty_after, (SELECT count(*) FROM l) AS ledger_rows FROM p",
    [ctx.userId, requestId, offer.price_minor, offer.sku, offer.item_id, offer.qty]
  );
  if (!rows || rows.length === 0) return { ok: false, error: { code: "insufficient_funds", message: "Not enough gold for this shop offer." } };
  return { ok: true, result: { sku: offer.sku, item_id: offer.item_id, qty: offer.qty, currency: "gold", spent_minor: offer.price_minor, balance_after_minor: Number(rows[0].after), inventory_qty_after: Number(rows[0].inventory_qty_after) } };
}

function executeCraft(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx, nowMs);
  var recipe = CRAFT_RECIPES[params.recipeId];
  var player = getPlayer(nk, ctx.userId);
  var oreRows = nk.sqlQuery("SELECT qty FROM game_inventory WHERE user_id = $1 AND item_id = $2", [ctx.userId, recipe.inputItemId]);
  var oreQty = oreRows.length > 0 ? Number(oreRows[0].qty) : 0;
  if (oreQty < recipe.inputQty) return { ok: false, error: { code: "insufficient_inventory", message: "Not enough crafting input.", details: { item_id: recipe.inputItemId, qty: oreQty, required: recipe.inputQty } } };
  if (player.gold < recipe.feeMinor) return { ok: false, error: { code: "insufficient_funds", message: "Not enough gold for the crafting fee." } };
  var rows = nk.sqlQuery(
    "WITH invd AS (UPDATE game_inventory SET qty = qty - $3::int WHERE user_id = $1 AND item_id = 'ore' AND qty >= $3::int RETURNING qty), " +
    "w AS (UPDATE game_players SET gold = gold - $4::bigint, updated_at = now() WHERE user_id = $1 AND gold >= $4::bigint AND EXISTS (SELECT 1 FROM invd) RETURNING gold + $4::bigint AS before, gold AS after), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'craft', 'recipe:sword', jsonb_build_object('gold', before), jsonb_build_object('gold', after, 'recipe_id', 'sword', 'ore_after', (SELECT qty FROM invd)), $2, '{}'::jsonb FROM w RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', -$4::bigint, before, after, 'op-craft', $2, a.id FROM w CROSS JOIN a RETURNING id), " +
    "invo AS (INSERT INTO game_inventory(user_id, item_id, qty) SELECT $1, 'sword', $5::int WHERE EXISTS (SELECT 1 FROM w) ON CONFLICT(user_id, item_id) DO UPDATE SET qty = game_inventory.qty + EXCLUDED.qty RETURNING qty) " +
    "SELECT after, (SELECT qty FROM invd) AS ore_after, (SELECT qty FROM invo) AS sword_after, (SELECT count(*) FROM l) AS ledger_rows FROM w",
    [ctx.userId, requestId, recipe.inputQty, recipe.feeMinor, recipe.outputQty]
  );
  if (!rows || rows.length === 0) return { ok: false, error: { code: "insufficient_inventory", message: "Crafting inputs or fee changed before commit." } };
  return { ok: true, result: { recipe_id: recipe.recipeId, consumed: [{ item_id: recipe.inputItemId, qty: recipe.inputQty, qty_after: Number(rows[0].ore_after) }], fee: { currency: "gold", amount_minor: recipe.feeMinor, balance_after_minor: Number(rows[0].after) }, produced: { item_id: recipe.itemId, qty: recipe.outputQty, qty_after: Number(rows[0].sword_after) } } };
}

function executeMailClaim(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx, nowMs);
  var mailRows = nk.sqlQuery("SELECT mail_id, items_json::text AS items_text, claimed_at IS NOT NULL AS claimed FROM game_mail WHERE user_id = $1 AND mail_id = $2", [ctx.userId, params.mailId]);
  if (!mailRows || mailRows.length === 0) return { ok: false, error: { code: "mail_not_found", message: "No such mail belongs to this account." } };
  if (mailRows[0].claimed) return { ok: false, error: { code: "mail_already_claimed", message: "That mail has already been claimed." } };
  var rows = nk.sqlQuery(
    "WITH m AS (UPDATE game_mail SET claimed_at = now() WHERE user_id = $1 AND mail_id = $2::text AND claimed_at IS NULL RETURNING mail_id), " +
    "inv1 AS (INSERT INTO game_inventory(user_id, item_id, qty) SELECT $1, 'ore', 3 WHERE EXISTS (SELECT 1 FROM m) ON CONFLICT(user_id, item_id) DO UPDATE SET qty = game_inventory.qty + EXCLUDED.qty RETURNING qty), " +
    "inv2 AS (INSERT INTO game_inventory(user_id, item_id, qty) SELECT $1, 'potion', 1 WHERE EXISTS (SELECT 1 FROM m) ON CONFLICT(user_id, item_id) DO UPDATE SET qty = game_inventory.qty + EXCLUDED.qty RETURNING qty), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'mail_claim', 'mail:' || $2::text, '{}'::jsonb, jsonb_build_object('ore_after', (SELECT qty FROM inv1), 'potion_after', (SELECT qty FROM inv2)), $3::text, '{}'::jsonb WHERE EXISTS (SELECT 1 FROM m) RETURNING id) " +
    "SELECT (SELECT count(*) FROM m) AS claimed_count, (SELECT qty FROM inv1) AS ore_after, (SELECT qty FROM inv2) AS potion_after, (SELECT count(*) FROM a) AS audit_rows",
    [ctx.userId, params.mailId, requestId]
  );
  if (!rows || rows.length === 0 || Number(rows[0].claimed_count) !== 1) return { ok: false, error: { code: "mail_already_claimed", message: "That mail has already been claimed." } };
  return { ok: true, result: { mail_id: params.mailId, items: [{ item_id: "ore", qty: 3, qty_after: Number(rows[0].ore_after) }, { item_id: "potion", qty: 1, qty_after: Number(rows[0].potion_after) }] } };
}

function executeLegacyStipend(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx, nowMs);
  var claimKey = "daily-" + new Date(nowMs).toISOString().slice(0, 10);
  var rows = nk.sqlQuery(
    "WITH c AS (INSERT INTO game_reward_claims(user_id, claim_key, request_id, claimed_at) VALUES($1, $2::text, $3::text, now()) ON CONFLICT(user_id, claim_key) DO NOTHING RETURNING claim_key), " +
    "p AS (UPDATE game_players SET gold = gold + 50, updated_at = now() WHERE user_id = $1 AND EXISTS (SELECT 1 FROM c) RETURNING gold AS after, gold - 50 AS before), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'grant_currency', 'daily_stipend', jsonb_build_object('gold', before), jsonb_build_object('gold', after, 'claim_key', $2::text), $3::text, jsonb_build_object('claim_key', $2::text, 'currency', 'gold', 'amount_minor', 50) FROM p RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', 50, before, after, 'op-claim-quest', $3::text, a.id FROM p CROSS JOIN a RETURNING id) " +
    "SELECT (SELECT count(*) FROM c) AS claimed_count, after, (SELECT count(*) FROM l) AS ledger_rows FROM p",
    [ctx.userId, claimKey, requestId]
  );
  if (!rows || rows.length === 0 || Number(rows[0].claimed_count) !== 1) return { ok: false, error: { code: "already_claimed", message: "That reward was already claimed for this period.", details: { claim_key: claimKey } } };
  return { ok: true, result: { claim_key: claimKey, currency: "gold", granted_minor: 50, balance_after_minor: Number(rows[0].after) } };
}

function executeClaimOffline(nk, ctx, params, requestId, nowMs) {
  ensurePlayer(nk, ctx, nowMs);
  var seenRows = nk.sqlQuery("SELECT last_seen_at_ms FROM game_players WHERE user_id = $1", [ctx.userId]);
  var lastSeen = seenRows && seenRows.length > 0 && seenRows[0].last_seen_at_ms !== null ? Number(seenRows[0].last_seen_at_ms) : nowMs;
  var elapsedSeconds = Math.max(0, Math.floor((nowMs - lastSeen) / 1000));
  var creditedSeconds = Math.min(elapsedSeconds, OFFLINE_CAP_SECONDS);
  var minutes = Math.floor(creditedSeconds / 60);
  if (creditedSeconds < OFFLINE_MIN_SECONDS) return { ok: false, error: { code: "no_offline_income", message: "Not enough server-clock time away to claim offline income.", details: { elapsed_seconds: elapsedSeconds, min_seconds: OFFLINE_MIN_SECONDS } } };
  var amount = minutes * OFFLINE_GOLD_PER_MINUTE_MINOR;
  var rows = nk.sqlQuery(
    "WITH w AS (UPDATE game_players SET last_seen_at_ms = $2::bigint, gold = gold + $3::bigint, updated_at = now() WHERE user_id = $1 AND last_seen_at_ms = $4::bigint RETURNING gold - $3::bigint AS before, gold AS after), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'player', 'grant_currency', 'offline_income', jsonb_build_object('gold', before), jsonb_build_object('gold', after, 'minutes', $5::int, 'credited_seconds', $6::int), $7::text, jsonb_build_object('minutes', $5::int, 'credited_seconds', $6::int, 'capped', $8::int) FROM w RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', $3::bigint, before, after, 'op-claim-offline', $7::text, a.id FROM w CROSS JOIN a RETURNING id) " +
    "SELECT after, (SELECT count(*) FROM l) AS ledger_rows FROM w",
    [ctx.userId, nowMs, amount, lastSeen, minutes, creditedSeconds, requestId, creditedSeconds < elapsedSeconds ? 1 : 0]
  );
  if (!rows || rows.length === 0) return { ok: false, error: { code: "offline_claim_conflict", message: "The offline window changed; retry with a fresh intent." } };
  return { ok: true, result: { currency: "gold", granted_minor: amount, minutes: minutes, elapsed_seconds: elapsedSeconds, credited_seconds: creditedSeconds, capped: creditedSeconds < elapsedSeconds, cap_seconds: OFFLINE_CAP_SECONDS, balance_after_minor: Number(rows[0].after) } };
}

function rpcIntentCommit(ctx, logger, nk, payload) {
  var nowMs = serverNow(nk);
  ensurePlayer(nk, ctx, nowMs);
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var requestId = input.request_id;
  if (typeof requestId !== "string" || requestId.length < 5) return errorResponse("invalid_request_id", "request_id is required.");
  var found = nk.sqlQuery("SELECT kind, params_json::text AS params_text, status, response_json::text AS response_text FROM game_intents WHERE request_id = $1 AND user_id = $2", [requestId, ctx.userId]);
  if (!found || found.length === 0) return errorResponse("intent_not_found", "Intent does not belong to this user.");
  if (found[0].status === "completed") return found[0].response_text;
  if (found[0].status === "processing") return errorResponse("intent_in_progress", "Intent is already being committed.");
  var lock = nk.sqlExec("UPDATE game_intents SET status = 'processing' WHERE request_id = $1 AND user_id = $2 AND status = 'pending'", [requestId, ctx.userId]);
  if (Number(lock.rowsAffected) !== 1) {
    var reread = nk.sqlQuery("SELECT status, response_json::text AS response_text FROM game_intents WHERE request_id = $1 AND user_id = $2", [requestId, ctx.userId])[0];
    if (reread && reread.status === "completed") return reread.response_text;
    return errorResponse("intent_in_progress", "Intent is already being committed.");
  }
  var kind = found[0].kind;
  var params = asObject(found[0].params_text);
  var outcome;
  try {
    if (kind === "open_chest") outcome = executeOpenChest(nk, ctx, params, requestId, nowMs);
    else if (kind === "level_up") outcome = executeLevelUp(nk, ctx, params, requestId, nowMs);
    else if (kind === "battle_stage") outcome = executeBattleStage(nk, ctx, params, requestId, nowMs);
    else if (kind === "quest_claim") outcome = executeQuestClaim(nk, ctx, params, requestId, nowMs);
    else if (kind === "shop_purchase") outcome = executeShopPurchase(nk, ctx, params, requestId, nowMs);
    else if (kind === "craft") outcome = executeCraft(nk, ctx, params, requestId, nowMs);
    else if (kind === "mail_claim") outcome = executeMailClaim(nk, ctx, params, requestId, nowMs);
    else if (kind === "claim_quest") outcome = executeLegacyStipend(nk, ctx, params, requestId, nowMs);
    else if (kind === "claim_offline") outcome = executeClaimOffline(nk, ctx, params, requestId, nowMs);
    else outcome = { ok: false, error: { code: "unsupported_operation", message: "Unsupported intent kind." } };
  } catch (error) {
    outcome = { ok: false, error: { code: "runtime_error", message: String(error && error.message ? error.message : error) } };
  }
  if (!outcome.ok) {
    nk.sqlExec("UPDATE game_intents SET status = 'pending' WHERE request_id = $1 AND user_id = $2 AND status = 'processing'", [requestId, ctx.userId]);
    return JSON.stringify({ ok: false, error: outcome.error });
  }
  var response = JSON.stringify({ ok: true, request_id: requestId, operation_id: OPERATION_BY_KIND[kind], kind: kind, result: outcome.result });
  nk.sqlExec("UPDATE game_intents SET status = 'completed', response_json = $3::jsonb, completed_at = now() WHERE request_id = $1 AND user_id = $2 AND status = 'processing'", [requestId, ctx.userId, response]);
  return response;
}

function rpcLeaderboardGet(ctx, logger, nk, payload) {
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var keys = Object.keys(input);
  for (var i = 0; i < keys.length; i += 1) if (keys[i] !== "limit") return errorResponse(FORBIDDEN_FIELD.test(keys[i]) ? "forbidden_client_field" : "unknown_client_field", "Leaderboard accepts only limit.");
  var limit = input.limit === undefined || input.limit === null ? LEADERBOARD_DEFAULT_LIMIT : input.limit;
  if (typeof limit !== "number" || Math.floor(limit) !== limit || limit < 1 || limit > LEADERBOARD_MAX_LIMIT) return errorResponse("invalid_leaderboard_limit", "limit must be an integer from 1 to " + LEADERBOARD_MAX_LIMIT + ".");
  var rows = nk.sqlQuery(
    "SELECT p.user_id, COALESCE(NULLIF(u.display_name, ''), u.username, 'unknown') AS display_name, " +
    "COALESCE(SUM(CASE WHEN i.item_id = 'sword' THEN i.qty ELSE 0 END), 0) * 5000 + " +
    "COALESCE(SUM(CASE WHEN i.item_id = 'potion' THEN i.qty ELSE 0 END), 0) * 100 + " +
    "COALESCE(SUM(CASE WHEN i.item_id = 'ore' THEN i.qty ELSE 0 END), 0) * 20 AS score " +
    "FROM game_players p LEFT JOIN game_inventory i ON i.user_id = p.user_id LEFT JOIN users u ON u.id::text = p.user_id " +
    "GROUP BY p.user_id, u.display_name, u.username, p.created_at ORDER BY score DESC, p.created_at ASC, p.user_id ASC LIMIT $1::int",
    [limit]
  );
  var entries = [];
  for (var j = 0; j < rows.length; j += 1) entries.push({ rank: j + 1, user_id: rows[j].user_id, display_name: rows[j].display_name, score: Number(rows[j].score) });
  return JSON.stringify({ ok: true, result: { scoring: "server-derived from authoritative inventory; client-supplied scores are never accepted", entries: entries } });
}

function rpcChatPost(ctx, logger, nk, payload) {
  if (!ctx.userId) return errorResponse("unauthorized", "A player session is required for chat.");
  var nowMs = serverNow(nk);
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var rate = consumeRateLimit(nk, ctx.userId, "chat", nowMs);
  if (!rate.ok) return JSON.stringify({ ok: false, error: rate.error });
  var keys = Object.keys(input);
  for (var i = 0; i < keys.length; i += 1) if (keys[i] !== "message") return errorResponse(FORBIDDEN_FIELD.test(keys[i]) ? "forbidden_client_field" : "unknown_client_field", "Chat accepts only message.");
  var body = typeof input.message === "string" ? input.message.trim() : "";
  if (body.length === 0 || body.length > CHAT_MAX_LENGTH) return errorResponse("invalid_chat_message", "Message must be 1-" + CHAT_MAX_LENGTH + " characters.");
  ensurePlayer(nk, ctx, nowMs);
  var rows = nk.sqlQuery("INSERT INTO game_chat(user_id, username, body, created_at_ms) VALUES($1, $2, $3, $4::bigint) RETURNING id", [ctx.userId, ctx.username || "", body, nowMs]);
  return JSON.stringify({ ok: true, result: { chat_id: Number(rows[0].id), body: body, created_at: new Date(nowMs).toISOString(), persisted: true } });
}

function rpcChatList(ctx, logger, nk, payload) {
  if (!ctx.userId) return errorResponse("unauthorized", "A player session is required for chat.");
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var keys = Object.keys(input);
  for (var i = 0; i < keys.length; i += 1) if (keys[i] !== "limit") return errorResponse(FORBIDDEN_FIELD.test(keys[i]) ? "forbidden_client_field" : "unknown_client_field", "Chat list accepts only limit.");
  var limit = input.limit === undefined || input.limit === null ? 20 : input.limit;
  if (typeof limit !== "number" || Math.floor(limit) !== limit || limit < 1 || limit > 50) return errorResponse("invalid_chat_limit", "limit must be an integer from 1 to 50.");
  var rows = nk.sqlQuery("SELECT id, user_id, username, body, created_at_ms FROM game_chat ORDER BY id DESC LIMIT $1::int", [limit]);
  var messages = [];
  for (var j = rows.length - 1; j >= 0; j -= 1) messages.push({ chat_id: Number(rows[j].id), user_id: rows[j].user_id, username: rows[j].username || "", body: rows[j].body, created_at: new Date(Number(rows[j].created_at_ms)).toISOString() });
  return JSON.stringify({ ok: true, result: { messages: messages } });
}

function adminRequired(ctx) {
  return !isAdminCaller(ctx);
}

function rpcAdminClockSet(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var nowMs = input.now_ms;
  if (typeof nowMs !== "number" || !isFinite(nowMs) || Math.floor(nowMs) !== nowMs || nowMs <= 0) return errorResponse("invalid_test_clock", "now_ms must be a positive integer epoch millisecond value.");
  nk.sqlExec("INSERT INTO game_test_clock(id, now_ms) VALUES(1, $1::bigint) ON CONFLICT(id) DO UPDATE SET now_ms = EXCLUDED.now_ms", [nowMs]);
  return JSON.stringify({ ok: true, now_ms: nowMs, iso: new Date(nowMs).toISOString() });
}

function rpcAdminClockClear(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  nk.sqlExec("DELETE FROM game_test_clock WHERE id = 1", []);
  return JSON.stringify({ ok: true, cleared: true });
}

function rpcAdminClockGet(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  var rows = nk.sqlQuery("SELECT now_ms FROM game_test_clock WHERE id = 1", []);
  if (!rows || rows.length === 0) return JSON.stringify({ ok: true, override: null, effective_now_ms: Date.now(), iso: new Date(Date.now()).toISOString() });
  return JSON.stringify({ ok: true, override: Number(rows[0].now_ms), effective_now_ms: Number(rows[0].now_ms), iso: new Date(Number(rows[0].now_ms)).toISOString() });
}

function correctionMatches(row, fields) {
  return String(row.ticket_id) === fields.ticket_id && String(row.approver) === fields.approver && String(row.target_user_id) === fields.target_user_id &&
    String(row.currency) === fields.currency && Number(row.delta_minor) === fields.delta_minor && String(row.reason) === fields.reason &&
    ((row.reverses_request_id === null && fields.reverses_request_id === null) || String(row.reverses_request_id) === fields.reverses_request_id);
}

function rpcAdminCorrectionApply(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var allowed = ["request_id", "ticket_id", "approver", "target_user_id", "currency", "delta_minor", "reason", "reverses_request_id"];
  var keys = Object.keys(input);
  for (var i = 0; i < keys.length; i += 1) if (allowed.indexOf(keys[i]) === -1) return errorResponse("correction_field_not_allowed", "Correction field is not accepted: " + keys[i]);
  if (typeof input.request_id !== "string" || !/^[A-Za-z0-9._:-]{4,100}$/.test(input.request_id)) return errorResponse("invalid_request_id", "request_id is malformed.");
  if (typeof input.ticket_id !== "string" || input.ticket_id.trim().length < 1 || input.ticket_id.trim().length > 80) return errorResponse("invalid_ticket_id", "ticket_id must be 1-80 characters.");
  if (typeof input.approver !== "string" || input.approver.trim().length < 2 || input.approver.trim().length > 80) return errorResponse("invalid_approver", "approver must be 2-80 characters.");
  if (typeof input.target_user_id !== "string" || input.target_user_id.length < 1 || input.target_user_id.length > 100) return errorResponse("invalid_target_user_id", "target_user_id is required.");
  if (input.currency !== "gold" && input.currency !== "gem") return errorResponse("invalid_currency", "currency must be gold or gem.");
  if (typeof input.delta_minor !== "number" || Math.floor(input.delta_minor) !== input.delta_minor || input.delta_minor === 0 || Math.abs(input.delta_minor) > 1000000000) return errorResponse("invalid_delta", "delta_minor must be a non-zero integer within bounds.");
  if (typeof input.reason !== "string" || input.reason.trim().length < 5 || input.reason.trim().length > 240) return errorResponse("invalid_reason", "reason must be 5-240 characters.");
  var reverses = input.reverses_request_id === undefined || input.reverses_request_id === null || input.reverses_request_id === "" ? null : input.reverses_request_id;
  if (reverses !== null && (typeof reverses !== "string" || !/^[A-Za-z0-9._:-]{4,100}$/.test(reverses))) return errorResponse("invalid_reverses_request_id", "reverses_request_id is malformed.");
  var fields = { request_id: input.request_id, ticket_id: input.ticket_id.trim(), approver: input.approver.trim(), target_user_id: input.target_user_id, currency: input.currency, delta_minor: input.delta_minor, reason: input.reason.trim(), reverses_request_id: reverses };
  var existing = nk.sqlQuery("SELECT request_id, ticket_id, approver, target_user_id, currency, delta_minor, reason, reverses_request_id, response_json::text AS response_text FROM game_corrections WHERE request_id = $1", [fields.request_id]);
  if (existing && existing.length > 0) {
    if (!correctionMatches(existing[0], fields)) return errorResponse("request_id_conflict", "This correction request id was already applied with a different payload.");
    var replayed = asObject(existing[0].response_text);
    replayed.duplicate = true;
    return JSON.stringify(replayed);
  }
  var targetRows = nk.sqlQuery("SELECT user_id FROM game_players WHERE user_id = $1", [fields.target_user_id]);
  if (!targetRows || targetRows.length === 0) return errorResponse("target_not_found", "No game player belongs to that user id.");
  if (fields.reverses_request_id !== null) {
    var originalRows = nk.sqlQuery("SELECT request_id, target_user_id, currency, delta_minor FROM game_corrections WHERE request_id = $1", [fields.reverses_request_id]);
    if (!originalRows || originalRows.length === 0) return errorResponse("reversal_target_not_found", "The reversal target correction does not exist.");
    var original = originalRows[0];
    if (String(original.target_user_id) !== fields.target_user_id || String(original.currency) !== fields.currency || Number(original.delta_minor) !== -fields.delta_minor) return errorResponse("reversal_mismatch", "Reversal must target the same user and currency with the opposite delta.");
    var alreadyReversed = nk.sqlQuery("SELECT request_id FROM game_corrections WHERE reverses_request_id = $1 LIMIT 1", [fields.reverses_request_id]);
    if (alreadyReversed && alreadyReversed.length > 0) return errorResponse("already_reversed", "That correction was already reversed.");
  }
  var nowMs = serverNow(nk);
  var operationId = fields.delta_minor > 0 ? "op-admin-correction-grant" : "op-admin-correction-deduct";
  var rate = consumeRateLimit(nk, fields.target_user_id, operationId, nowMs);
  if (!rate.ok) return JSON.stringify({ ok: false, error: rate.error });
  var actionKind = fields.delta_minor > 0 ? "grant_currency" : "deduct";
  var rows = nk.sqlQuery(
    "WITH w AS (UPDATE game_players SET gold = CASE WHEN $4::text = 'gold' THEN gold + $5::bigint ELSE gold END, gem = CASE WHEN $4::text = 'gem' THEN gem + $5::bigint ELSE gem END, updated_at = now() " +
    "WHERE user_id = $1 AND (CASE WHEN $4::text = 'gold' THEN gold ELSE gem END) + $5::bigint >= 0 " +
    "RETURNING CASE WHEN $4::text = 'gold' THEN gold - $5::bigint ELSE gem - $5::bigint END AS before_balance, CASE WHEN $4::text = 'gold' THEN gold ELSE gem END AS after_balance), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'admin', $10::text, 'wallet:' || $4::text, jsonb_build_object('balance_minor', before_balance), jsonb_build_object('balance_minor', after_balance, 'ticket_id', $3::text, 'approver', $7::text), $2, jsonb_build_object('ticket_id', $3::text, 'approver', $7::text, 'reason', $8::text, 'delta_minor', $5::bigint, 'currency', $4::text, 'reverses_request_id', $9::text) FROM w RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, $4::text, $5::bigint, before_balance, after_balance, $6::text, $2, a.id FROM w CROSS JOIN a RETURNING id) " +
    "SELECT w.before_balance, w.after_balance, l.id AS ledger_id, a.id AS audit_id FROM w CROSS JOIN a CROSS JOIN l",
    [fields.target_user_id, fields.request_id, fields.ticket_id, fields.currency, fields.delta_minor, operationId, fields.approver, fields.reason, fields.reverses_request_id, actionKind]
  );
  if (!rows || rows.length === 0) return errorResponse("insufficient_balance", "Correction would make the wallet negative.");
  var response = { ok: true, request_id: fields.request_id, ticket_id: fields.ticket_id, approver: fields.approver, approver_assertion: "operator_asserted_label_not_authenticated", target_user_id: fields.target_user_id, currency: fields.currency, delta_minor: fields.delta_minor, reason: fields.reason, reverses_request_id: fields.reverses_request_id, balance_before_minor: Number(rows[0].before_balance), balance_after_minor: Number(rows[0].after_balance), operation_id: operationId, duplicate: false };
  nk.sqlExec(
    "INSERT INTO game_corrections(request_id, ticket_id, approver, target_user_id, currency, delta_minor, reason, reverses_request_id, balance_before_minor, balance_after_minor, ledger_id, audit_id, response_json) VALUES($1,$2,$3,$4,$5,$6::bigint,$7,$8,$9::bigint,$10::bigint,$11::bigint,$12::bigint,$13::jsonb)",
    [fields.request_id, fields.ticket_id, fields.approver, fields.target_user_id, fields.currency, fields.delta_minor, fields.reason, fields.reverses_request_id, Number(rows[0].before_balance), Number(rows[0].after_balance), Number(rows[0].ledger_id), Number(rows[0].audit_id), JSON.stringify(response)]
  );
  return JSON.stringify(response);
}

function rpcAdminFraudScan(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  var nowMs = serverNow(nk);
  var spikeQuery = "SELECT l.user_id, COALESCE(u.username, 'unknown') AS username, l.operation_id, l.currency, l.delta, l.balance_after, l.created_at::text AS created_at FROM game_ledger l LEFT JOIN users u ON u.id::text = l.user_id WHERE abs(l.delta) >= 1000 ORDER BY l.id DESC LIMIT 50";
  var refusedQuery = "SELECT i.user_id, COALESCE(u.username, 'unknown') AS username, count(*)::int AS refused_count FROM game_intents i LEFT JOIN users u ON u.id::text = i.user_id WHERE i.status = 'pending' GROUP BY i.user_id, u.username HAVING count(*) >= 2 ORDER BY refused_count DESC LIMIT 50";
  var spikes = nk.sqlQuery(spikeQuery, []);
  var refused = nk.sqlQuery(refusedQuery, []);
  return JSON.stringify({ ok: true, generated_at: new Date(nowMs).toISOString(), auto_ban: false, signals: [
    { signal: "value_spike", threshold: "abs(delta_minor) >= 1000", query: spikeQuery, review_action: "record immutable fraud review; never auto-ban", matches: spikes },
    { signal: "repeated_refused_intents", threshold: "pending intents per user >= 2", query: refusedQuery, review_action: "record immutable fraud review; never auto-ban", matches: refused }
  ] });
}

function rpcAdminFraudReviewRecord(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var allowed = ["review_id", "signal", "player_ids", "evidence_refs", "reviewed_at", "reviewer", "decision", "note"];
  var keys = Object.keys(input);
  for (var i = 0; i < keys.length; i += 1) if (allowed.indexOf(keys[i]) === -1) return errorResponse("review_field_not_allowed", "Fraud review field is not accepted: " + keys[i]);
  if (typeof input.review_id !== "string" || !/^[A-Za-z0-9._:-]{3,80}$/.test(input.review_id)) return errorResponse("invalid_review_id", "review_id must match [A-Za-z0-9._:-]{3,80}.");
  if (typeof input.signal !== "string" || !/^[a-z0-9._-]{2,64}$/.test(input.signal)) return errorResponse("invalid_signal", "signal must be 2-64 lowercase letters, digits, dots, underscores or dashes.");
  if (!Array.isArray(input.player_ids) || input.player_ids.length < 1 || input.player_ids.length > 50) return errorResponse("invalid_player_ids", "player_ids must be a non-empty array of at most 50 ids.");
  if (!Array.isArray(input.evidence_refs) || input.evidence_refs.length < 1 || input.evidence_refs.length > 50) return errorResponse("invalid_evidence_refs", "evidence_refs must be a non-empty array of at most 50 ids.");
  var reviewer = typeof input.reviewer === "string" ? input.reviewer.trim() : "";
  if (reviewer.length < 2 || reviewer.length > 80) return errorResponse("invalid_reviewer", "reviewer must be 2-80 characters.");
  var decisions = ["cleared", "confirmed", "suspected", "no_action", "escalated"];
  if (decisions.indexOf(input.decision) === -1) return errorResponse("invalid_decision", "decision is not recognised.");
  var note = input.note === undefined || input.note === null ? "" : String(input.note);
  if (note.length > 500) return errorResponse("invalid_note", "note must be at most 500 characters.");
  var nowMs = serverNow(nk);
  var reviewedAtMs = nowMs;
  if (input.reviewed_at !== undefined && input.reviewed_at !== null && input.reviewed_at !== "") {
    reviewedAtMs = typeof input.reviewed_at === "string" ? Date.parse(input.reviewed_at) : NaN;
    if (!isFinite(reviewedAtMs)) return errorResponse("invalid_reviewed_at", "reviewed_at must be a valid ISO-8601 timestamp.");
  }
  var existing = nk.sqlQuery("SELECT review_id FROM game_fraud_reviews WHERE review_id = $1", [input.review_id]);
  if (existing && existing.length > 0) return errorResponse("review_already_exists", "Fraud reviews are immutable and this review_id already exists.");
  var review = { review_id: input.review_id, signal: input.signal, player_ids: input.player_ids, evidence_refs: input.evidence_refs, reviewed_at: new Date(reviewedAtMs).toISOString(), reviewer: reviewer, decision: input.decision, note: note };
  nk.sqlExec("INSERT INTO game_fraud_reviews(review_id, signal, player_ids, evidence_refs, reviewed_at, reviewer, decision, note) VALUES($1, $2::text, $3::jsonb, $4::jsonb, $5::timestamptz, $6::text, $7::text, $8::text)", [review.review_id, review.signal, JSON.stringify(review.player_ids), JSON.stringify(review.evidence_refs), review.reviewed_at, review.reviewer, review.decision, review.note]);
  return JSON.stringify({ ok: true, review: review });
}

function rpcAdminFraudReviewList(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var allowed = ["signal", "decision", "player_id"];
  var keys = Object.keys(input);
  for (var i = 0; i < keys.length; i += 1) if (allowed.indexOf(keys[i]) === -1) return errorResponse("review_field_not_allowed", "Fraud review filter is not accepted: " + keys[i]);
  var rows = nk.sqlQuery("SELECT review_id, signal, player_ids::text AS player_ids_text, evidence_refs::text AS evidence_refs_text, reviewed_at::text AS reviewed_at, reviewer, decision, note FROM game_fraud_reviews ORDER BY reviewed_at ASC, review_id ASC", []);
  var reviews = [];
  for (var j = 0; j < rows.length; j += 1) {
    var review = { review_id: rows[j].review_id, signal: rows[j].signal, player_ids: asObject(rows[j].player_ids_text), evidence_refs: asObject(rows[j].evidence_refs_text), reviewed_at: rows[j].reviewed_at, reviewer: rows[j].reviewer, decision: rows[j].decision, note: rows[j].note || "" };
    if (input.signal && review.signal !== input.signal) continue;
    if (input.decision && review.decision !== input.decision) continue;
    if (input.player_id && (!Array.isArray(review.player_ids) || review.player_ids.indexOf(input.player_id) === -1)) continue;
    reviews.push(review);
  }
  return JSON.stringify({ ok: true, reviews: reviews });
}

function rpcAdminExportSnapshot(ctx, logger, nk, payload) {
  if (adminRequired(ctx)) return errorResponse("admin_required", "Server-to-server runtime HTTP key is required.");
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var allowed = ["user_id"];
  var keys = Object.keys(input);
  for (var i = 0; i < keys.length; i += 1) if (allowed.indexOf(keys[i]) === -1) return errorResponse("export_field_not_allowed", "Export accepts only optional user_id.");
  var userId = input.user_id === undefined || input.user_id === null ? null : input.user_id;
  if (userId !== null && (typeof userId !== "string" || userId.length < 1 || userId.length > 100)) return errorResponse("invalid_user_id", "user_id must be a player id string.");
  var p = [userId];
  var tables = {
    players: nk.sqlQuery("SELECT * FROM game_players WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id", p),
    inventory: nk.sqlQuery("SELECT * FROM game_inventory WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id, item_id", p),
    saves: nk.sqlQuery("SELECT user_id, version, save_json::text AS save_json, upgraded_from, updated_at::text AS updated_at FROM game_saves WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id", p),
    quest_clock: nk.sqlQuery("SELECT user_id, to_char(last_daily, 'YYYY-MM-DD') AS last_daily, to_char(last_weekly, 'YYYY-MM-DD') AS last_weekly, updated_at::text AS updated_at FROM game_quest_clock WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id", p),
    quest_state: nk.sqlQuery("SELECT user_id, quest_id, period_key, progress, claimed_at::text AS claimed_at, updated_at::text AS updated_at FROM game_quest_state WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id, quest_id, period_key", p),
    ledger: nk.sqlQuery("SELECT id, user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id, created_at::text AS created_at FROM game_ledger WHERE ($1::text IS NULL OR user_id = $1) ORDER BY id", p),
    audit: nk.sqlQuery("SELECT id, user_id, actor, action, subject, before_json::text AS before_json, after_json::text AS after_json, request_id, metadata::text AS metadata, created_at::text AS created_at FROM game_audit WHERE ($1::text IS NULL OR user_id = $1) ORDER BY id", p),
    intents: nk.sqlQuery("SELECT request_id, user_id, kind, params_json::text AS params_json, status, response_json::text AS response_json, created_at::text AS created_at, completed_at::text AS completed_at FROM game_intents WHERE ($1::text IS NULL OR user_id = $1) ORDER BY created_at, request_id", p),
    reward_claims: nk.sqlQuery("SELECT * FROM game_reward_claims WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id, claim_key", p),
    mail: nk.sqlQuery("SELECT user_id, mail_id, items_json::text AS items_json, claimed_at::text AS claimed_at FROM game_mail WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id, mail_id", p),
    rate_buckets: nk.sqlQuery("SELECT * FROM game_rate_buckets WHERE ($1::text IS NULL OR user_id = $1) ORDER BY user_id, action, window_start", p),
    chat: nk.sqlQuery("SELECT * FROM game_chat WHERE ($1::text IS NULL OR user_id = $1) ORDER BY id", p),
    corrections: nk.sqlQuery("SELECT request_id, ticket_id, approver, target_user_id, currency, delta_minor, reason, reverses_request_id, balance_before_minor, balance_after_minor, ledger_id, audit_id, created_at::text AS created_at FROM game_corrections WHERE ($1::text IS NULL OR target_user_id = $1) ORDER BY created_at, request_id", p),
    fraud_reviews: nk.sqlQuery("SELECT review_id, signal, player_ids::text AS player_ids, evidence_refs::text AS evidence_refs, reviewed_at::text AS reviewed_at, reviewer, decision, note, created_at::text AS created_at FROM game_fraud_reviews ORDER BY reviewed_at, review_id", [])
  };
  var counts = {};
  for (var key in tables) if (Object.prototype.hasOwnProperty.call(tables, key)) counts[key] = tables[key].length;
  var catalog = {
    currencies: [{ code: "gold", kind: "soft", exponent: 0 }, { code: "gem", kind: "hard", exponent: 0 }],
    shop_offers: SHOP_OFFERS, craft_recipes: CRAFT_RECIPES, quests: QUESTS, stages: STAGES, chests: CHESTS,
    rate_limits: RATE_LIMITS, daily_stipend: { currency: "gold", amount_minor: 50, claim_key_prefix: "daily", once_per_utc_day: true },
    offline_income: { currency: "gold", per_minute_minor: OFFLINE_GOLD_PER_MINUTE_MINOR, cap_seconds: OFFLINE_CAP_SECONDS, min_seconds: OFFLINE_MIN_SECONDS },
    leaderboard_weights: { sword: 5000, potion: 100, ore: 20 }, chat_max_length: CHAT_MAX_LENGTH,
    fraud_signals: [{ id: "value_spike", threshold: "abs(delta_minor) >= 1000", auto_ban: false }, { id: "repeated_refused_intents", threshold: "pending intents per user >= 2", auto_ban: false }]
  };
  return JSON.stringify({ ok: true, result: { schema: "nakama-native-state-v1", engine: "nakama-3.42.0+69e3120d7", database: "postgresql-18.7", exported_at: new Date(serverNow(nk)).toISOString(), filtered_by_user: userId, counts: counts, catalog: catalog, tables: tables } });
}

function InitModule(ctx, logger, nk, initializer) {
  for (var i = 0; i < SCHEMA_SQL.length; i += 1) nk.sqlExec(SCHEMA_SQL[i], []);
  initializer.registerRpc("profile_get", rpcProfileGet);
  initializer.registerRpc("quests_get", rpcQuestsGet);
  initializer.registerRpc("save_get", rpcSaveGet);
  initializer.registerRpc("save_put", rpcSavePut);
  initializer.registerRpc("intent_create", rpcIntentCreate);
  initializer.registerRpc("intent_commit", rpcIntentCommit);
  initializer.registerRpc("leaderboard_get", rpcLeaderboardGet);
  initializer.registerRpc("chat_post", rpcChatPost);
  initializer.registerRpc("chat_list", rpcChatList);
  initializer.registerRpc("admin_clock_set", rpcAdminClockSet);
  initializer.registerRpc("admin_clock_clear", rpcAdminClockClear);
  initializer.registerRpc("admin_clock_get", rpcAdminClockGet);
  initializer.registerRpc("admin_correction_apply", rpcAdminCorrectionApply);
  initializer.registerRpc("admin_fraud_scan", rpcAdminFraudScan);
  initializer.registerRpc("admin_fraud_review_record", rpcAdminFraudReviewRecord);
  initializer.registerRpc("admin_fraud_review_list", rpcAdminFraudReviewList);
  initializer.registerRpc("admin_export_snapshot", rpcAdminExportSnapshot);
  logger.info("Aetherfall Nakama runtime module initialized: 17 RPCs, parity additions, PostgreSQL custom tables");
}
