/** Owns pure catalogue/period tests and file-backed lifecycle tests for server-authoritative quests. */

import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  QUEST_CATALOG, QUEST_METRICS, calculateHeroPower, getBattleStage, getChest, getPeriodKeys,
  getQuest, levelUpCostMinor, periodKeyForQuest, validateQuestCatalog,
} from "../core/quests.mjs";
import {
  api, commitIntent, createIntent, createTestApp, errorCode, login, playIntent, registerAccount,
} from "./test-helpers.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const TEST_TMP_ROOT = join(HERE, ".tmp");
const DEC_15 = Date.parse("2026-12-15T00:00:00.000Z");
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

function questById(status, questId) {
  const entry = status.body.quests.find((item) => item.quest_id === questId);
  assert.ok(entry, `quest ${questId} must exist in status`);
  return entry;
}

function count(db, sql, ...params) {
  return Number(Object.values(db.prepare(sql).get(...params))[0]);
}

test("quest catalogue, period boundaries, chest/stage definitions and formulas are valid", () => {
  const summary = validateQuestCatalog();
  assert.equal(summary.ok, true);
  assert.equal(summary.count, QUEST_CATALOG.length);
  assert.deepEqual([...summary.categories].sort(), ["achievement", "daily", "main", "weekly"]);
  assert.deepEqual([...summary.metrics].sort(), [...QUEST_METRICS].sort());
  assert.equal(new Set(QUEST_CATALOG.map((entry) => entry.quest_id)).size, QUEST_CATALOG.length);
  assert.throws(() => getQuest("no-such-quest"), (error) => error.code === "unknown_quest");
  assert.throws(() => getChest("free_chest"), (error) => error.code === "unknown_chest");
  assert.throws(() => getBattleStage(99), (error) => error.code === "unknown_stage");
  assert.equal(getChest("wooden_chest").price_minor, 100);
  assert.equal(getBattleStage(3).boss, true);

  assert.deepEqual(getPeriodKeys(Date.parse("2026-12-13T23:59:59.999Z")), { daily: "2026-12-13", weekly: "2026-12-07" });
  assert.deepEqual(getPeriodKeys(Date.parse("2026-12-14T00:00:00.000Z")), { daily: "2026-12-14", weekly: "2026-12-14" });
  assert.deepEqual(getPeriodKeys(Date.parse("2026-12-20T23:59:59.999Z")), { daily: "2026-12-20", weekly: "2026-12-14" });
  assert.deepEqual(getPeriodKeys(Date.parse("2026-12-21T00:00:00.000Z")), { daily: "2026-12-21", weekly: "2026-12-21" });
  const keys = getPeriodKeys(DEC_15);
  assert.equal(periodKeyForQuest(getQuest("main-first-win"), keys), "permanent");
  assert.equal(periodKeyForQuest(getQuest("achievement-stage-3"), keys), "permanent");
  assert.equal(periodKeyForQuest(getQuest("daily-win-1"), keys), "daily:2026-12-15");
  assert.equal(periodKeyForQuest(getQuest("weekly-win-3"), keys), "weekly:2026-12-14");
  assert.equal(levelUpCostMinor(1), 100);
  assert.equal(levelUpCostMinor(3), 300);
  assert.equal(calculateHeroPower({ level: 3, inventory: [{ item_id: "sword", qty: 1 }, { item_id: "potion", qty: 3 }, { item_id: "ore", qty: 5 }] }), 96);
});

test("server-authoritative quests progress, claim once, reset by period, resist backwards clock and survive restart", async () => {
  mkdirSync(TEST_TMP_ROOT, { recursive: true });
  const tempDir = mkdtempSync(join(TEST_TMP_ROOT, "quests-"));
  const dbPath = join(tempDir, "quests.sqlite");
  const nowRef = { nowMs: DEC_15 };
  let app = null;
  try {
    let started = await createTestApp({ dbPath, nowRef });
    app = started.app;
    await registerAccount(app, { username: "quinn", displayName: "Quinn", ip: "198.51.100.21" });
    await registerAccount(app, { username: "broke", displayName: "Broke", ip: "198.51.100.22" });
    let session = await login(app, { username: "quinn", ip: "198.51.100.21" });
    const loginBroke = await login(app, { username: "broke", ip: "198.51.100.22" });
    let token = session.body.access_token;
    let refreshToken = session.body.refresh_token;
    let tokenBroke = loginBroke.body.access_token;
    const accountId = session.body.account_id;
    const characterId = session.body.character_id;
    const refresh = async () => {
      const rotated = await api(app, "POST", "/v1/sessions/refresh", { body: { refresh_token: refreshToken } });
      assert.equal(rotated.status, 200);
      token = rotated.body.access_token;
      refreshToken = rotated.body.refresh_token;
    };

    nowRef.nowMs = DEC_15 + HOUR_MS;
    await refresh();
    const brokeRefresh = await api(app, "POST", "/v1/sessions/refresh", { body: { refresh_token: loginBroke.body.refresh_token } });
    assert.equal(brokeRefresh.status, 200);
    tokenBroke = brokeRefresh.body.access_token;
    const offline = await playIntent(app, token, "claim_offline");
    assert.equal(offline.committed.status, 200);
    assert.equal(offline.committed.body.result.granted_minor, 600);

    const initial = await api(app, "GET", "/v1/quests", { token });
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body.periods, { daily: "2026-12-15", weekly: "2026-12-14" });
    assert.equal(initial.body.hero_level, 1);
    assert.equal(initial.body.quests.length, QUEST_CATALOG.length);
    assert.ok(initial.body.quests.every((entry) => entry.progress === 0 && !entry.complete && !entry.claimable && !entry.claimed));
    assert.ok(["main", "daily", "weekly", "achievement"].every((category) => initial.body.quests.some((entry) => entry.category === category)));
    assert.equal(questById(initial, "daily-win-1").period_key, "daily:2026-12-15");
    assert.equal(questById(initial, "weekly-win-3").period_key, "weekly:2026-12-14");
    assert.equal(questById(initial, "main-first-win").period_key, "permanent");

    const db = app.db;
    const beforeIncomplete = {
      mutations: count(db, "SELECT COUNT(*) FROM currency_mutations WHERE account_id = ?", accountId),
      audits: count(db, "SELECT COUNT(*) FROM audit_log"),
    };
    const incomplete = await playIntent(app, token, "quest_claim", { questId: "daily-win-1" });
    assert.equal(incomplete.committed.status, 409);
    assert.equal(errorCode(incomplete.committed), "quest_incomplete");
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE account_id = ?", accountId), beforeIncomplete.mutations);
    assert.equal(count(db, "SELECT COUNT(*) FROM audit_log"), beforeIncomplete.audits);
    assert.equal(count(db, "SELECT COUNT(*) FROM quest_state WHERE character_id = ? AND claimed_at IS NOT NULL", characterId), 0);

    const forgedProgress = await createIntent(app, token, "quest_claim", { questId: "daily-win-1", progress: 1, period_key: "daily-2099-01-01", reward: { currency: "gem", amount_minor: 999 }, target: 0 });
    assert.equal(forgedProgress.status, 400);
    assert.equal(errorCode(forgedProgress), "forbidden_client_field");
    const unknownQuest = await createIntent(app, token, "quest_claim", { questId: "no-such-quest" });
    assert.equal(unknownQuest.status, 400);
    assert.equal(errorCode(unknownQuest), "unknown_quest");
    const forgedBattle = await createIntent(app, token, "battle_stage", { stageId: 1, outcome: "win", enemy_power: 0, reward: 99999 });
    assert.equal(forgedBattle.status, 400);
    assert.equal(errorCode(forgedBattle), "forbidden_client_field");
    const unknownChest = await createIntent(app, token, "open_chest", { chestId: "free_chest" });
    assert.equal(errorCode(unknownChest), "unknown_chest");
    const unknownStage = await createIntent(app, token, "battle_stage", { stageId: 99 });
    assert.equal(errorCode(unknownStage), "unknown_stage");

    const brokeHero = await api(app, "GET", "/v1/quests", { token: tokenBroke });
    const brokeId = loginBroke.body.account_id;
    const brokeChar = loginBroke.body.character_id;
    assert.equal(brokeHero.body.hero_level, 1);
    const brokeChest = await playIntent(app, tokenBroke, "open_chest", { chestId: "wooden_chest" });
    assert.equal(brokeChest.committed.status, 409);
    assert.equal(errorCode(brokeChest.committed), "insufficient_funds");
    const brokeAfterChest = await api(app, "GET", "/v1/quests", { token: tokenBroke });
    assert.ok(brokeAfterChest.body.quests.every((entry) => entry.progress === 0));
    assert.equal(count(db, "SELECT COUNT(*) FROM quest_state WHERE character_id = ?", brokeChar), 0);
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE account_id = ?", brokeId), 0);
    const brokeLoss = await playIntent(app, tokenBroke, "battle_stage", { stageId: 3 });
    assert.equal(brokeLoss.committed.status, 200);
    assert.equal(brokeLoss.committed.body.result.won, false);
    assert.equal(brokeLoss.committed.body.result.hero_power, 24);
    assert.equal(brokeLoss.committed.body.result.enemy_power, 50);
    assert.equal(count(db, "SELECT COUNT(*) FROM quest_state WHERE character_id = ?", brokeChar), 0);
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE account_id = ?", brokeId), 0);

    const firstChest = await playIntent(app, token, "open_chest", { chestId: "wooden_chest" });
    assert.equal(firstChest.committed.status, 200);
    assert.equal(firstChest.committed.body.result.spent.amount_minor, 100);
    assert.equal(firstChest.committed.body.result.balance_after_minor, 500);
    assert.deepEqual(firstChest.committed.body.result.loot.map((drop) => [drop.item_id, drop.qty, drop.qty_after]), [["potion", 2, 3], ["ore", 3, 5]]);
    const chestReplay = await commitIntent(app, token, firstChest.created.body.request_id);
    assert.equal(chestReplay.status, 200);
    assert.equal(chestReplay.headers.get("idempotency-replayed"), "true");
    let status = await api(app, "GET", "/v1/quests", { token });
    assert.equal(questById(status, "daily-open-chest").progress, 1);
    assert.equal(questById(status, "daily-open-chest").claimable, true);
    assert.equal(questById(status, "main-first-chest").progress, 1);
    assert.equal(questById(status, "achievement-chest-2").progress, 1);
    assert.equal(questById(status, "main-hero-level-2").progress, 0);
    assert.equal(questById(status, "main-first-win").progress, 0);

    const levelOne = await playIntent(app, token, "level_up");
    assert.equal(levelOne.committed.status, 200);
    assert.equal(levelOne.committed.body.result.hero_level, 2);
    assert.equal(levelOne.committed.body.result.balance_after_minor, 400);
    const levelTwo = await playIntent(app, token, "level_up");
    assert.equal(levelTwo.committed.status, 200);
    assert.equal(levelTwo.committed.body.result.hero_level, 3);
    assert.equal(levelTwo.committed.body.result.balance_after_minor, 200);
    const levelFailed = await playIntent(app, token, "level_up");
    assert.equal(levelFailed.committed.status, 409);
    assert.equal(errorCode(levelFailed.committed), "insufficient_funds");
    status = await api(app, "GET", "/v1/quests", { token });
    assert.equal(status.body.hero_level, 3);
    assert.equal(questById(status, "main-hero-level-2").progress, 2);
    assert.equal(questById(status, "main-hero-level-2").claimable, true);
    assert.equal(questById(status, "achievement-hero-level-3").progress, 3);
    assert.equal(questById(status, "achievement-hero-level-3").claimable, true);

    const winOne = await playIntent(app, token, "battle_stage", { stageId: 1 });
    assert.equal(winOne.committed.status, 200);
    assert.equal(winOne.committed.body.result.won, true);
    assert.equal(winOne.committed.body.result.hero_power, 71);
    assert.equal(winOne.committed.body.result.reward.gold_minor, 25);
    const winTwo = await playIntent(app, token, "battle_stage", { stageId: 2 });
    assert.equal(winTwo.committed.body.result.won, true);
    assert.equal(winTwo.committed.body.result.reward.gold_minor, 40);
    const winBoss = await playIntent(app, token, "battle_stage", { stageId: 3 });
    assert.equal(winBoss.committed.body.result.won, true);
    assert.equal(winBoss.committed.body.result.boss, true);
    assert.equal(winBoss.committed.body.result.reward.gem_minor, 1);
    assert.equal(winBoss.committed.body.result.gem_balance_after_minor, 1);
    const secondChest = await playIntent(app, token, "open_chest", { chestId: "wooden_chest" });
    assert.equal(secondChest.committed.status, 200);
    status = await api(app, "GET", "/v1/quests", { token });
    assert.equal(questById(status, "daily-win-2").progress, 2);
    assert.equal(questById(status, "weekly-win-3").progress, 3);
    assert.equal(questById(status, "weekly-boss-1").progress, 1);
    assert.equal(questById(status, "achievement-stage-3").progress, 3);
    assert.equal(questById(status, "achievement-chest-2").progress, 2);
    assert.equal(questById(status, "achievement-boss-2").progress, 1);
    assert.equal(questById(status, "achievement-boss-2").complete, false);
    let me = await api(app, "GET", "/v1/me", { token });
    assert.equal(me.body.balances.gold, 240);
    assert.equal(me.body.balances.gem, 1);

    const stillIncomplete = await playIntent(app, token, "quest_claim", { questId: "achievement-boss-2" });
    assert.equal(stillIncomplete.committed.status, 409);
    assert.equal(errorCode(stillIncomplete.committed), "quest_incomplete");
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", stillIncomplete.created.body.request_id), 0);

    const beforeClaim = {
      mutations: count(db, "SELECT COUNT(*) FROM currency_mutations WHERE account_id = ?", accountId),
      audits: count(db, "SELECT COUNT(*) FROM audit_log"),
    };
    const claimDaily = await playIntent(app, token, "quest_claim", { questId: "daily-win-1" });
    assert.equal(claimDaily.committed.status, 200);
    assert.equal(claimDaily.committed.body.result.reward.currency, "gold");
    assert.equal(claimDaily.committed.body.result.reward.amount_minor, 40);
    assert.equal(claimDaily.committed.body.result.balance_after_minor, 280);
    assert.equal(claimDaily.committed.body.result.period_key, "daily:2026-12-15");
    const dailyRequestId = claimDaily.created.body.request_id;
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", dailyRequestId), 1);
    const dailyMutation = db.prepare("SELECT delta_minor, balance_before_minor, balance_after_minor, operation_id FROM currency_mutations WHERE idempotency_key = ?").get(dailyRequestId);
    assert.deepEqual({ ...dailyMutation }, { delta_minor: 40, balance_before_minor: 240, balance_after_minor: 280, operation_id: "op-claim-quest-reward" });
    const dailyAudit = db.prepare("SELECT action, actor_type, actor_id, request_id, after_json FROM audit_log WHERE request_id = ?").get(dailyRequestId);
    assert.equal(dailyAudit.action, "grant_currency");
    assert.equal(dailyAudit.actor_type, "player");
    assert.equal(dailyAudit.actor_id, accountId);
    const dailyAfter = JSON.parse(dailyAudit.after_json);
    assert.equal(dailyAfter.balance_minor, 280);
    assert.equal(dailyAfter.quest_id, "daily-win-1");
    assert.equal(dailyAfter.period_key, "daily:2026-12-15");
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE account_id = ?", accountId), beforeClaim.mutations + 1);
    assert.equal(count(db, "SELECT COUNT(*) FROM audit_log"), beforeClaim.audits + 1);

    const replayDaily = await commitIntent(app, token, dailyRequestId);
    assert.equal(replayDaily.status, 200);
    assert.equal(replayDaily.headers.get("idempotency-replayed"), "true");
    assert.deepEqual(replayDaily.body, claimDaily.committed.body);
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", dailyRequestId), 1);
    const secondDaily = await playIntent(app, token, "quest_claim", { questId: "daily-win-1" });
    assert.equal(secondDaily.committed.status, 409);
    assert.equal(errorCode(secondDaily.committed), "already_claimed");
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", secondDaily.created.body.request_id), 0);
    me = await api(app, "GET", "/v1/me", { token });
    assert.equal(me.body.balances.gold, 280);

    const claimWeekly = await playIntent(app, token, "quest_claim", { questId: "weekly-win-3" });
    assert.equal(claimWeekly.committed.status, 200);
    assert.equal(claimWeekly.committed.body.result.reward.currency, "gem");
    assert.equal(claimWeekly.committed.body.result.reward.amount_minor, 5);
    assert.equal(claimWeekly.committed.body.result.balance_after_minor, 6);
    const claimMain = await playIntent(app, token, "quest_claim", { questId: "main-hero-level-2" });
    assert.equal(claimMain.committed.status, 200);
    assert.equal(claimMain.committed.body.result.balance_after_minor, 380);
    const claimAchievement = await playIntent(app, token, "quest_claim", { questId: "achievement-hero-level-3" });
    assert.equal(claimAchievement.committed.status, 200);
    assert.equal(claimAchievement.committed.body.result.reward.currency, "gem");
    assert.equal(claimAchievement.committed.body.result.reward.amount_minor, 15);
    assert.equal(claimAchievement.committed.body.result.balance_after_minor, 21);

    nowRef.nowMs = Date.parse("2026-12-16T00:05:00.000Z");
    await refresh();
    status = await api(app, "GET", "/v1/quests", { token });
    assert.deepEqual(status.body.periods, { daily: "2026-12-16", weekly: "2026-12-14" });
    assert.equal(questById(status, "daily-win-1").progress, 0);
    assert.equal(questById(status, "daily-win-1").claimed, false);
    assert.equal(questById(status, "daily-win-1").period_key, "daily:2026-12-16");
    assert.equal(questById(status, "weekly-win-3").claimed, true);
    assert.equal(questById(status, "weekly-win-3").period_key, "weekly:2026-12-14");
    assert.equal(questById(status, "weekly-boss-1").progress, 1);
    assert.equal(questById(status, "main-hero-level-2").claimed, true);
    assert.equal(questById(status, "achievement-hero-level-3").claimed, true);
    assert.equal(questById(status, "achievement-stage-3").progress, 3);

    const nextDayWin = await playIntent(app, token, "battle_stage", { stageId: 1 });
    assert.equal(nextDayWin.committed.body.result.won, true);
    const nextDayClaim = await playIntent(app, token, "quest_claim", { questId: "daily-win-1" });
    assert.equal(nextDayClaim.committed.status, 200);
    assert.equal(nextDayClaim.committed.body.result.period_key, "daily:2026-12-16");
    assert.equal(nextDayClaim.committed.body.result.balance_after_minor, 445);
    const weeklyAgain = await playIntent(app, token, "quest_claim", { questId: "weekly-win-3" });
    assert.equal(weeklyAgain.committed.status, 409);
    assert.equal(errorCode(weeklyAgain.committed), "already_claimed");
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", weeklyAgain.created.body.request_id), 0);

    nowRef.nowMs = Date.parse("2026-12-15T12:00:00.000Z");
    await refresh();
    status = await api(app, "GET", "/v1/quests", { token });
    assert.deepEqual(status.body.periods, { daily: "2026-12-16", weekly: "2026-12-14" });
    assert.equal(questById(status, "daily-win-1").claimed, true);
    assert.equal(questById(status, "daily-win-1").period_key, "daily:2026-12-16");
    assert.equal(questById(status, "main-hero-level-2").claimed, true);
    const backwardsClaim = await playIntent(app, token, "quest_claim", { questId: "daily-win-1" });
    assert.equal(backwardsClaim.committed.status, 409);
    assert.equal(errorCode(backwardsClaim.committed), "already_claimed");
    me = await api(app, "GET", "/v1/me", { token });
    assert.equal(me.body.balances.gold, 445);
    assert.equal(count(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", backwardsClaim.created.body.request_id), 0);
    const clockRow = db.prepare("SELECT last_daily_date, last_weekly_monday FROM quest_clock WHERE character_id = ?").get(characterId);
    assert.deepEqual({ ...clockRow }, { last_daily_date: "2026-12-16", last_weekly_monday: "2026-12-14" });

    nowRef.nowMs = Date.parse("2026-12-21T00:05:00.000Z");
    await refresh();
    status = await api(app, "GET", "/v1/quests", { token });
    assert.deepEqual(status.body.periods, { daily: "2026-12-21", weekly: "2026-12-21" });
    for (const id of ["daily-win-1", "daily-win-2", "weekly-win-3", "weekly-boss-1"]) {
      assert.equal(questById(status, id).progress, 0);
      assert.equal(questById(status, id).claimed, false);
      assert.equal(questById(status, id).claimable, false);
    }
    assert.equal(questById(status, "main-hero-level-2").claimed, true);
    assert.equal(questById(status, "achievement-stage-3").claimed, false);
    assert.equal(questById(status, "achievement-stage-3").progress, 3);
    for (let index = 0; index < 3; index += 1) {
      const weekWin = await playIntent(app, token, "battle_stage", { stageId: 1 });
      assert.equal(weekWin.committed.body.result.won, true);
    }
    status = await api(app, "GET", "/v1/quests", { token });
    assert.equal(questById(status, "weekly-win-3").complete, true);
    assert.equal(questById(status, "weekly-win-3").period_key, "weekly:2026-12-21");
    assert.equal(questById(status, "weekly-boss-1").progress, 0);
    const newWeekClaim = await playIntent(app, token, "quest_claim", { questId: "weekly-win-3" });
    assert.equal(newWeekClaim.committed.status, 200);
    assert.equal(newWeekClaim.committed.body.result.period_key, "weekly:2026-12-21");
    assert.equal(newWeekClaim.committed.body.result.balance_after_minor, 26);
    me = await api(app, "GET", "/v1/me", { token });
    assert.equal(me.body.balances.gold, 520);
    assert.equal(me.body.balances.gem, 26);
    assert.equal(count(db, "SELECT COUNT(*) FROM quest_state WHERE character_id = ? AND quest_id = 'daily-win-1' AND period_key = 'daily:2026-12-15' AND claimed_at IS NOT NULL", characterId), 1);
    assert.equal(count(db, "SELECT COUNT(*) FROM quest_state WHERE character_id = ? AND quest_id = 'weekly-win-3' AND period_key = 'weekly:2026-12-14' AND claimed_at IS NOT NULL", characterId), 1);

    const raw = new DatabaseSync(dbPath);
    try {
      assert.throws(() => raw.exec(`UPDATE quest_state SET progress = 0 WHERE character_id = '${characterId}' AND quest_id = 'weekly-win-3' AND period_key = 'weekly:2026-12-21'`), /quest_progress_regression/);
      assert.throws(() => raw.exec(`UPDATE quest_state SET claimed_at = NULL WHERE character_id = '${characterId}' AND quest_id = 'weekly-win-3' AND period_key = 'weekly:2026-12-21'`), /quest_claim_irreversible/);
      assert.throws(() => raw.exec(`DELETE FROM quest_state WHERE character_id = '${characterId}' AND quest_id = 'weekly-win-3' AND period_key = 'weekly:2026-12-21'`), /quest_state_delete_forbidden/);
    } finally {
      raw.close();
    }
    const beforeRestart = await api(app, "GET", "/v1/quests", { token });
    const meBeforeRestart = await api(app, "GET", "/v1/me", { token });
    await app.close();
    app = null;

    started = await createTestApp({ dbPath, nowRef });
    app = started.app;
    const loginAgain = await login(app, { username: "quinn", ip: "198.51.100.21" });
    token = loginAgain.body.access_token;
    const afterRestart = await api(app, "GET", "/v1/quests", { token });
    const meAfterRestart = await api(app, "GET", "/v1/me", { token });
    assert.deepEqual(afterRestart.body.periods, { daily: "2026-12-21", weekly: "2026-12-21" });
    assert.deepEqual(afterRestart.body.quests, beforeRestart.body.quests);
    assert.equal(afterRestart.body.hero_level, 3);
    assert.deepEqual(meAfterRestart.body.balances, meBeforeRestart.body.balances);
    assert.deepEqual(meAfterRestart.body.inventory, meBeforeRestart.body.inventory);
    const postRestartClaim = await playIntent(app, token, "quest_claim", { questId: "weekly-win-3" });
    assert.equal(postRestartClaim.committed.status, 409);
    assert.equal(errorCode(postRestartClaim.committed), "already_claimed");
  } finally {
    if (app) await app.close();
    rmSync(tempDir, { recursive: true, force: true });
    try { rmdirSync(TEST_TMP_ROOT); } catch { /* Another test may still own the shared temporary root. */ }
  }
});

test("GET /v1/quests persists the forward-only watermark so a later clock-back GET cannot flip periods", async () => {
  const nowRef = { nowMs: Date.parse("2026-12-15T00:00:00.000Z") };
  const { app } = await createTestApp({ dbPath: ":memory:", nowRef });
  try {
    await registerAccount(app, { username: "gwen", displayName: "Gwen", ip: "198.51.100.41" });
    const session = await login(app, { username: "gwen", ip: "198.51.100.41" });
    const characterId = session.body.character_id;
    let token = session.body.access_token;
    let refreshToken = session.body.refresh_token;
    const refresh = async () => {
      const rotated = await api(app, "POST", "/v1/sessions/refresh", { body: { refresh_token: refreshToken } });
      assert.equal(rotated.status, 200);
      token = rotated.body.access_token;
      refreshToken = rotated.body.refresh_token;
    };

    const first = await api(app, "GET", "/v1/quests", { token });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.periods, { daily: "2026-12-15", weekly: "2026-12-14" });
    const clockAfterFirst = app.db.prepare("SELECT last_daily_date, last_weekly_monday FROM quest_clock WHERE character_id = ?").get(characterId);
    assert.deepEqual({ ...clockAfterFirst }, { last_daily_date: "2026-12-15", last_weekly_monday: "2026-12-14" });

    nowRef.nowMs = Date.parse("2026-12-21T00:05:00.000Z");
    await refresh();
    const forward = await api(app, "GET", "/v1/quests", { token });
    assert.equal(forward.status, 200);
    assert.deepEqual(forward.body.periods, { daily: "2026-12-21", weekly: "2026-12-21" });
    const clockAfterForward = app.db.prepare("SELECT last_daily_date, last_weekly_monday FROM quest_clock WHERE character_id = ?").get(characterId);
    assert.deepEqual({ ...clockAfterForward }, { last_daily_date: "2026-12-21", last_weekly_monday: "2026-12-21" }, "forward GET must persist watermark without any progress action");
    assert.equal(count(app.db, "SELECT COUNT(*) FROM quest_clock WHERE character_id = ?", characterId), 1);

    nowRef.nowMs = Date.parse("2026-12-16T12:00:00.000Z");
    await refresh();
    const backwards = await api(app, "GET", "/v1/quests", { token });
    assert.equal(backwards.status, 200);
    assert.deepEqual(backwards.body.periods, { daily: "2026-12-21", weekly: "2026-12-21" });
    assert.ok(backwards.body.quests.every((entry) => entry.period_key === "permanent" || entry.period_key === "daily:2026-12-21" || entry.period_key === "weekly:2026-12-21"));
    const clockAfterBackwards = app.db.prepare("SELECT last_daily_date, last_weekly_monday FROM quest_clock WHERE character_id = ?").get(characterId);
    assert.deepEqual({ ...clockAfterBackwards }, { last_daily_date: "2026-12-21", last_weekly_monday: "2026-12-21" }, "clock-back GET must not regress persisted watermark");
    assert.equal(count(app.db, "SELECT COUNT(*) FROM quest_clock WHERE character_id = ?", characterId), 1);
  } finally {
    await app.close();
  }
});
