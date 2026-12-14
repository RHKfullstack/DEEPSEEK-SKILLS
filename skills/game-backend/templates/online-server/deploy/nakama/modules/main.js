/** Owns real Nakama 3.42 JavaScript RPCs for server-authoritative profile, versioned saves, quests, ledger rewards and idempotent intents. */

var SAVE_CURRENT_VERSION = 2;
var SAVE_MIN_VERSION = 1;
var STARTER_GOLD_MINOR = 600;
var MAX_HERO_LEVEL = 10;
var LEVEL_UP_BASE_COST_MINOR = 100;
var CHEST_PRICE_MINOR = 100;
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
var ALLOWED_PARAMS = { open_chest: ["chestId"], level_up: [], battle_stage: ["stageId"], quest_claim: ["questId"] };
var OPERATION_BY_KIND = { open_chest: "op-open-chest", level_up: "op-level-up", battle_stage: "op-battle-stage", quest_claim: "op-claim-quest-reward" };
var FORBIDDEN_FIELD = /(price|amount|qty|quantity|delta|balance|reward|grant|value|total|now|time|clock|progress|target|period|currency|outcome|enemy|level|claimed|complete|gold|gem)/i;
var SCHEMA_SQL = [
  "CREATE TABLE IF NOT EXISTS game_players (user_id text PRIMARY KEY, gold bigint NOT NULL DEFAULT 0, gem bigint NOT NULL DEFAULT 0, hero_level int NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_inventory (user_id text NOT NULL, item_id text NOT NULL, qty int NOT NULL DEFAULT 0, PRIMARY KEY (user_id, item_id))",
  "CREATE TABLE IF NOT EXISTS game_saves (user_id text PRIMARY KEY, version int NOT NULL DEFAULT 1, save_json jsonb NOT NULL DEFAULT '{}'::jsonb, upgraded_from int, updated_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_quest_clock (user_id text PRIMARY KEY, last_daily date NOT NULL, last_weekly date NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_quest_state (user_id text NOT NULL, quest_id text NOT NULL, period_key text NOT NULL, progress int NOT NULL DEFAULT 0 CHECK (progress >= 0), claimed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, quest_id, period_key))",
  "CREATE TABLE IF NOT EXISTS game_ledger (id bigserial PRIMARY KEY, user_id text NOT NULL, currency text NOT NULL, delta bigint NOT NULL, balance_before bigint NOT NULL, balance_after bigint NOT NULL, operation_id text NOT NULL, request_id text NOT NULL, audit_id bigint, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE (user_id, currency, request_id), CHECK (balance_before >= 0), CHECK (balance_after >= 0), CHECK (balance_after = balance_before + delta))",
  "CREATE TABLE IF NOT EXISTS game_audit (id bigserial PRIMARY KEY, user_id text NOT NULL, actor text NOT NULL, action text NOT NULL, subject text NOT NULL, before_json jsonb, after_json jsonb, request_id text NOT NULL, metadata jsonb, created_at timestamptz NOT NULL DEFAULT now())",
  "CREATE TABLE IF NOT EXISTS game_intents (request_id text PRIMARY KEY, user_id text NOT NULL, kind text NOT NULL, params_json jsonb NOT NULL, status text NOT NULL DEFAULT 'pending', response_json jsonb, created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz)",
  "CREATE INDEX IF NOT EXISTS game_quest_state_user_idx ON game_quest_state(user_id, quest_id)",
  "CREATE OR REPLACE FUNCTION game_forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '%_mutation_forbidden', TG_TABLE_NAME; END $$",
  "DROP TRIGGER IF EXISTS game_ledger_append_only ON game_ledger",
  "CREATE TRIGGER game_ledger_append_only BEFORE UPDATE OR DELETE ON game_ledger FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()",
  "DROP TRIGGER IF EXISTS game_audit_append_only ON game_audit",
  "CREATE TRIGGER game_audit_append_only BEFORE UPDATE OR DELETE ON game_audit FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()",
  "DROP TRIGGER IF EXISTS game_quest_delete_forbidden ON game_quest_state",
  "CREATE TRIGGER game_quest_delete_forbidden BEFORE DELETE ON game_quest_state FOR EACH ROW EXECUTE FUNCTION game_forbid_mutation()"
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

function ensurePlayer(nk, ctx) {
  var userId = ctx.userId;
  nk.sqlQuery(
    "WITH p AS (INSERT INTO game_players(user_id, gold, gem, hero_level) VALUES($1, 600, 0, 1) ON CONFLICT(user_id) DO NOTHING RETURNING user_id, 0::bigint AS before, 600::bigint AS after), " +
    "a AS (INSERT INTO game_audit(user_id, actor, action, subject, before_json, after_json, request_id, metadata) SELECT $1, 'system', 'starter_credit', 'wallet:gold', jsonb_build_object('balance_minor', before), jsonb_build_object('balance_minor', after), 'starter:' || $1, '{\"reason\":\"new_player_starter_purse\"}'::jsonb FROM p RETURNING id), " +
    "l AS (INSERT INTO game_ledger(user_id, currency, delta, balance_before, balance_after, operation_id, request_id, audit_id) SELECT $1, 'gold', 600, before, after, 'op-starter-grant', 'starter:' || $1, a.id FROM p CROSS JOIN a RETURNING id) " +
    "SELECT (SELECT count(*) FROM p) AS created, (SELECT count(*) FROM l) AS ledger_rows",
    [userId]
  );
  nk.sqlExec("INSERT INTO game_inventory(user_id, item_id, qty) VALUES($1, 'potion', 1), ($1, 'ore', 2) ON CONFLICT(user_id, item_id) DO NOTHING", [userId]);
  nk.sqlExec("INSERT INTO game_saves(user_id, version, save_json) VALUES($1, 1, '{\"hero_name\":\"Wanderer\",\"tutorial_seen\":false,\"ui_theme\":\"classic\"}'::jsonb) ON CONFLICT(user_id) DO NOTHING", [userId]);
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
  ensurePlayer(nk, ctx);
  var nowMs = Date.now();
  var keys = ensureClock(nk, ctx.userId, nowMs);
  var player = getPlayer(nk, ctx.userId);
  var save = nk.sqlQuery("SELECT version FROM game_saves WHERE user_id = $1", [ctx.userId])[0];
  return JSON.stringify({ ok: true, user_id: ctx.userId, username: ctx.username || "", balances: { gold: player.gold, gem: player.gem }, hero_level: player.hero_level, save_version: Number(save.version), periods: keys, server_time: new Date(nowMs).toISOString() });
}

function rpcQuestsGet(ctx, logger, nk, payload) {
  ensurePlayer(nk, ctx);
  return JSON.stringify({ ok: true, result: questBoard(nk, ctx.userId, Date.now()) });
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
  return { ok: true, kind: kind, params: {} };
}

function rpcIntentCreate(ctx, logger, nk, payload) {
  ensurePlayer(nk, ctx);
  var input = parsePayload(payload);
  if (!input) return errorResponse("invalid_json", "Payload must be a JSON object.");
  var validated = validateIntentPayload(input);
  if (!validated.ok) return errorResponse(validated.code, validated.message);
  var requestId = "req-" + nk.uuidv4();
  nk.sqlExec("INSERT INTO game_intents(request_id, user_id, kind, params_json, status) VALUES($1, $2, $3, $4::jsonb, 'pending')", [requestId, ctx.userId, validated.kind, JSON.stringify(validated.params)]);
  return JSON.stringify({ ok: true, request_id: requestId, kind: validated.kind, operation_id: OPERATION_BY_KIND[validated.kind], status: "pending" });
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

function rpcIntentCommit(ctx, logger, nk, payload) {
  ensurePlayer(nk, ctx);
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
  var nowMs = Date.now();
  var outcome;
  try {
    if (kind === "open_chest") outcome = executeOpenChest(nk, ctx, params, requestId, nowMs);
    else if (kind === "level_up") outcome = executeLevelUp(nk, ctx, params, requestId, nowMs);
    else if (kind === "battle_stage") outcome = executeBattleStage(nk, ctx, params, requestId, nowMs);
    else if (kind === "quest_claim") outcome = executeQuestClaim(nk, ctx, params, requestId, nowMs);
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

function InitModule(ctx, logger, nk, initializer) {
  for (var i = 0; i < SCHEMA_SQL.length; i += 1) nk.sqlExec(SCHEMA_SQL[i], []);
  initializer.registerRpc("profile_get", rpcProfileGet);
  initializer.registerRpc("quests_get", rpcQuestsGet);
  initializer.registerRpc("save_get", rpcSaveGet);
  initializer.registerRpc("save_put", rpcSavePut);
  initializer.registerRpc("intent_create", rpcIntentCreate);
  initializer.registerRpc("intent_commit", rpcIntentCommit);
  logger.info("Aetherfall Nakama runtime module initialized: 6 RPCs, PostgreSQL custom tables");
}
