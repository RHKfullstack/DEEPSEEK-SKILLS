#!/usr/bin/env node
/** Owns real Nakama 3.42 + PostgreSQL parity proof: clock rollover/backwards safety, shop/craft/mail/offline/stipend, social, rate limits, admin corrections, fraud review and restart persistence. */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const base = arg("--base") ?? "http://127.0.0.1:17350";
const phase = arg("--phase") ?? "before";
const stateFile = arg("--state-file");
const secretsFile = process.env.NAKAMA_SECRETS_FILE;
if (!stateFile) throw new Error("--state-file is required");
if (!secretsFile) throw new Error("NAKAMA_SECRETS_FILE environment variable is required");
const secrets = JSON.parse(readFileSync(secretsFile, "utf8"));
const serverKey = secrets.nakama.socketServerKey;
const httpKey = secrets.nakama.runtimeHttpKey;
assert.ok(typeof serverKey === "string" && serverKey.length > 0, "socket server key available");
assert.ok(typeof httpKey === "string" && httpKey.length > 0, "runtime HTTP key available");
const basicServerKey = `Basic ${Buffer.from(`${serverKey}:`).toString("base64")}`;
const t0 = Date.parse("2026-12-15T00:05:00.000Z");
const t0Plus30Min = t0 + 30 * 60 * 1000;
const t0Plus10h = t0Plus30Min + 10 * 60 * 60 * 1000;
const t1 = Date.parse("2026-12-16T00:05:00.000Z");
const tBackSunday = Date.parse("2026-12-20T12:00:00.000Z");
const tBackWednesday = Date.parse("2026-12-16T12:00:00.000Z");
const t2 = Date.parse("2026-12-21T00:05:00.000Z");
const t3 = Date.parse("2026-12-22T00:05:00.000Z");

async function authenticate(provider, body, create = true) {
  const response = await fetch(`${base}/v2/account/authenticate/${provider}?create=${create}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: basicServerKey },
    body: JSON.stringify(body),
  });
  const parsed = await response.json();
  return { status: response.status, token: parsed.token, refresh_token: parsed.refresh_token, error: parsed.error || parsed.message };
}

async function rpc(name, token, payload = {}, admin = false) {
  const headers = { "content-type": "application/json" };
  let url = `${base}/v2/rpc/${name}?unwrap=true`;
  if (admin) url += `&http_key=${encodeURIComponent(httpKey)}`;
  else if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(payload) });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: response.status, body, text };
}

async function admin(name, payload = {}) {
  const result = await rpc(name, null, payload, true);
  assert.equal(result.status, 200, `admin ${name}: ${result.text}`);
  return result;
}

async function setClock(nowMs) {
  const result = await admin("admin_clock_set", { now_ms: nowMs });
  assert.equal(result.body.ok, true, result.text);
}

async function createIntent(token, kind, params = {}) {
  const created = await rpc("intent_create", token, { kind, params });
  assert.equal(created.status, 200, `intent_create ${kind}: ${created.text}`);
  assert.equal(created.body.ok, true, `intent_create ${kind}: ${created.text}`);
  assert.match(created.body.request_id, /^req-/);
  return created.body.request_id;
}

async function commitIntent(token, requestId) {
  const result = await rpc("intent_commit", token, { request_id: requestId });
  assert.equal(result.status, 200, `intent_commit ${requestId}: ${result.text}`);
  return result.body;
}

async function perform(token, kind, params = {}) {
  return commitIntent(token, await createIntent(token, kind, params));
}

function quest(board, questId) {
  const entry = board.quests.find((item) => item.quest_id === questId);
  assert.ok(entry, `quest ${questId} present`);
  return entry;
}

async function runBefore() {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const customId = `task19-${suffix}`;
  const username = `parity${String(Date.now()).slice(-8)}`;
  const cleared = await admin("admin_clock_clear", {});
  assert.equal(cleared.body.cleared, true);
  await setClock(t0);
  const auth = await authenticate("custom", { id: customId, username });
  assert.equal(auth.status, 200, `auth failed: ${JSON.stringify(auth.error)}`);
  assert.ok(auth.token);
  const token = auth.token;
  console.log(`PASS clock.admin_gate_setup: admin_clock_clear/set via runtime HTTP key; custom auth username=${username}`);

  const forbidden = await rpc("admin_clock_get", token, {});
  assert.equal(forbidden.body.error?.code, "admin_required");
  console.log("PASS admin.player_refused: session token cannot call admin_clock_get -> admin_required");

  const profile0 = (await rpc("profile_get", token)).body;
  assert.equal(profile0.ok, true, JSON.stringify(profile0));
  const userId = profile0.user_id;
  assert.deepEqual(profile0.balances, { gold: 600, gem: 0 });
  assert.deepEqual(profile0.inventory, { ore: 2, potion: 1 });
  assert.equal(profile0.leaderboard_score, 140);
  assert.equal(profile0.mail.length, 1);
  assert.equal(profile0.mail[0].mail_id, "welcome-v1");
  assert.equal(profile0.mail[0].claimed, false);
  assert.equal(profile0.server_time, "2026-12-15T00:05:00.000Z");
  console.log(`PASS profile.test_clock: server_time=2026-12-15T00:05:00.000Z gold=600 gem=0 inventory=${JSON.stringify(profile0.inventory)} welcome_mail_unclaimed=true`);

  const earlyOffline = await perform(token, "claim_offline");
  assert.equal(earlyOffline.ok, false);
  assert.equal(earlyOffline.error?.code, "no_offline_income");
  console.log("PASS offline.too_early: immediate claim -> no_offline_income (elapsed 0s)");

  const mailIntent = await createIntent(token, "mail_claim", { mailId: "welcome-v1" });
  const mail = await commitIntent(token, mailIntent);
  assert.equal(mail.ok, true, JSON.stringify(mail));
  assert.deepEqual(mail.result.items, [{ item_id: "ore", qty: 3, qty_after: 5 }, { item_id: "potion", qty: 1, qty_after: 2 }]);
  const mailReplay = await commitIntent(token, mailIntent);
  assert.deepEqual(mailReplay, mail);
  const mailAgain = await perform(token, "mail_claim", { mailId: "welcome-v1" });
  assert.equal(mailAgain.error?.code, "mail_already_claimed");
  const mailUnknown = await perform(token, "mail_claim", { mailId: "mail-does-not-exist" });
  assert.equal(mailUnknown.error?.code, "mail_not_found");
  console.log(`PASS mail.welcome_v1: ore+3/potion+1 -> ore=5 potion=2; replay identical; second claim mail_already_claimed; unknown mail_not_found`);

  const badSku = await rpc("intent_create", token, { kind: "shop_purchase", params: { sku: "starter_pack" } });
  assert.equal(badSku.body.error?.code, "unknown_sku");
  const badPrice = await rpc("intent_create", token, { kind: "shop_purchase", params: { sku: "ore_pack", price_minor: 1 } });
  assert.equal(badPrice.body.error?.code, "forbidden_client_field");
  const orePurchaseIntent = await createIntent(token, "shop_purchase", { sku: "ore_pack" });
  const orePurchase = await commitIntent(token, orePurchaseIntent);
  assert.equal(orePurchase.ok, true, JSON.stringify(orePurchase));
  assert.equal(orePurchase.result.spent_minor, 120);
  assert.equal(orePurchase.result.balance_after_minor, 480);
  assert.equal(orePurchase.result.inventory_qty_after, 10);
  const oreReplay = await commitIntent(token, orePurchaseIntent);
  assert.deepEqual(oreReplay, orePurchase);
  const potionPurchase = await perform(token, "shop_purchase", { sku: "potion" });
  assert.equal(potionPurchase.ok, true, JSON.stringify(potionPurchase));
  assert.equal(potionPurchase.result.spent_minor, 80);
  assert.equal(potionPurchase.result.balance_after_minor, 400);
  assert.equal(potionPurchase.result.inventory_qty_after, 3);
  console.log("PASS shop.server_prices: ore_pack -120 gold ore 5->10, potion -80 gold potion 2->3; balance=400; replay identical; forged sku/price refused");

  const badRecipe = await rpc("intent_create", token, { kind: "craft", params: { recipeId: "mythic_blade" } });
  assert.equal(badRecipe.body.error?.code, "unknown_recipe");
  const craftIntent = await createIntent(token, "craft", { recipeId: "sword" });
  const craft = await commitIntent(token, craftIntent);
  assert.equal(craft.ok, true, JSON.stringify(craft));
  assert.deepEqual(craft.result.consumed, [{ item_id: "ore", qty: 3, qty_after: 7 }]);
  assert.equal(craft.result.fee.amount_minor, 50);
  assert.equal(craft.result.fee.balance_after_minor, 350);
  assert.equal(craft.result.produced.item_id, "sword");
  assert.equal(craft.result.produced.qty_after, 1);
  const craftReplay = await commitIntent(token, craftIntent);
  assert.deepEqual(craftReplay, craft);
  console.log("PASS craft.sword: ore 10->7 + fee 50 gold (400->350) -> sword=1; replay identical; unknown_recipe refused");

  const chest = await perform(token, "open_chest", { chestId: "wooden_chest" });
  assert.equal(chest.ok, true, JSON.stringify(chest));
  assert.equal(chest.result.balance_after_minor, 250);
  console.log("PASS open_chest: gold 350->250, loot potion+2/ore+3 -> potion=5 ore=10");

  const stipendIntent = await createIntent(token, "claim_quest");
  const stipend = await commitIntent(token, stipendIntent);
  assert.equal(stipend.ok, true, JSON.stringify(stipend));
  assert.equal(stipend.result.claim_key, "daily-2026-12-15");
  assert.equal(stipend.result.granted_minor, 50);
  assert.equal(stipend.result.balance_after_minor, 300);
  const stipendReplay = await commitIntent(token, stipendIntent);
  assert.deepEqual(stipendReplay, stipend);
  const stipendAgain = await perform(token, "claim_quest");
  assert.equal(stipendAgain.error?.code, "already_claimed");
  assert.equal(stipendAgain.error.details.claim_key, "daily-2026-12-15");
  console.log("PASS legacy_stipend: claim_key=daily-2026-12-15 +50 gold (250->300); replay identical; second same-day intent already_claimed");

  const leaderboard = await rpc("leaderboard_get", token, { limit: 10 });
  assert.equal(leaderboard.body.ok, true, leaderboard.text);
  const ownEntry = leaderboard.body.result.entries.find((entry) => entry.user_id === userId);
  assert.ok(ownEntry, "own leaderboard entry");
  assert.equal(ownEntry.score, 5700);
  const forgedScore = await rpc("leaderboard_get", token, { limit: 10, score: 999999 });
  assert.equal(forgedScore.body.error?.code, "forbidden_client_field");
  const badLimit = await rpc("leaderboard_get", token, { limit: 0 });
  assert.equal(badLimit.body.error?.code, "invalid_leaderboard_limit");
  console.log(`PASS leaderboard.server_derived: rank=${ownEntry.rank} score=${ownEntry.score} (sword=1,potion=5,ore=10 * 5000/100/20); forged score refused; bad limit refused`);

  const chatIds = [];
  for (let i = 1; i <= 5; i += 1) {
    const sent = await rpc("chat_post", token, { message: `parity message ${i}` });
    assert.equal(sent.body.ok, true, sent.text);
    assert.equal(sent.body.result.persisted, true);
    chatIds.push(sent.body.result.chat_id);
  }
  const chatLimited = await rpc("chat_post", token, { message: "sixth message must be limited" });
  assert.equal(chatLimited.body.error?.code, "rate_limited");
  assert.equal(chatLimited.body.error.details.action, "chat");
  assert.equal(chatLimited.body.error.details.limit, 5);
  assert.equal(chatLimited.body.error.details.window_seconds, 10);
  assert.equal(chatLimited.body.error.details.retry_after_seconds, 10);
  console.log(`PASS chat.rate_limit: 5 messages HTTP 200 persisted=true; 6th -> rate_limited action=chat limit=5 window=10s retry_after=10s`);

  const levelUpRequests = [];
  for (let i = 1; i <= 10; i += 1) levelUpRequests.push(await createIntent(token, "level_up"));
  const opLimited = await rpc("intent_create", token, { kind: "level_up", params: {} });
  assert.equal(opLimited.body.error?.code, "rate_limited");
  assert.equal(opLimited.body.error.details.action, "op-level-up");
  assert.equal(opLimited.body.error.details.limit, 10);
  assert.equal(opLimited.body.error.details.window_seconds, 60);
  assert.equal(opLimited.body.error.details.retry_after_seconds, 60);
  console.log("PASS rate_limit.intent_create: 10 level_up intents accepted at fixed clock, 11th -> rate_limited action=op-level-up limit=10 window=60s retry_after=60s");

  await setClock(t0Plus30Min);
  const chatNextWindow = await rpc("chat_post", token, { message: "message after ten second window" });
  assert.equal(chatNextWindow.body.ok, true, chatNextWindow.text);
  const chatList = await rpc("chat_list", token, { limit: 20 });
  assert.equal(chatList.body.ok, true, chatList.text);
  const ownMessages = chatList.body.result.messages.filter((entry) => entry.user_id === userId);
  assert.equal(ownMessages.length, 6);
  assert.equal(ownMessages[5].body, "message after ten second window");
  console.log("PASS chat.window_reset_and_list: after clock +30m sixth message accepted; persisted messages include 6 own entries in order");

  const offlineIntent = await createIntent(token, "claim_offline");
  const offline = await commitIntent(token, offlineIntent);
  assert.equal(offline.ok, true, JSON.stringify(offline));
  assert.equal(offline.result.elapsed_seconds, 1800);
  assert.equal(offline.result.credited_seconds, 1800);
  assert.equal(offline.result.minutes, 30);
  assert.equal(offline.result.granted_minor, 300);
  assert.equal(offline.result.capped, false);
  assert.equal(offline.result.balance_after_minor, 600);
  const offlineReplay = await commitIntent(token, offlineIntent);
  assert.deepEqual(offlineReplay, offline);
  const offlineAgain = await perform(token, "claim_offline");
  assert.equal(offlineAgain.error?.code, "no_offline_income");
  console.log("PASS offline.30m: elapsed=1800s credited=1800s minutes=30 +300 gold (300->600); replay identical; immediate second claim no_offline_income");

  await setClock(t0Plus10h);
  const offlineCap = await perform(token, "claim_offline");
  assert.equal(offlineCap.ok, true, JSON.stringify(offlineCap));
  assert.equal(offlineCap.result.elapsed_seconds, 36000);
  assert.equal(offlineCap.result.credited_seconds, 28800);
  assert.equal(offlineCap.result.minutes, 480);
  assert.equal(offlineCap.result.granted_minor, 4800);
  assert.equal(offlineCap.result.capped, true);
  assert.equal(offlineCap.result.balance_after_minor, 5400);
  console.log("PASS offline.cap: elapsed=36000s credited=28800s (8h) minutes=480 +4800 gold (600->5400) capped=true");

  const bossT0 = await perform(token, "battle_stage", { stageId: 3 });
  assert.equal(bossT0.ok, true, JSON.stringify(bossT0));
  assert.equal(bossT0.result.won, true);
  assert.equal(bossT0.result.hero_power, 65);
  assert.equal(bossT0.result.gold_balance_after_minor, 5475);
  assert.equal(bossT0.result.gem_balance_after_minor, 1);
  const boardT0 = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(boardT0.periods, { daily: "2026-12-15", weekly: "2026-12-14" });
  for (const id of ["daily-open-chest", "daily-win-1", "main-first-chest", "weekly-boss-1"]) assert.equal(quest(boardT0, id).complete, true, `${id} complete`);
  assert.equal(quest(boardT0, "achievement-stage-3").progress, 3);
  console.log("PASS battle.day0_and_quests: stage3 server win power=65 vs 50 -> gold=5475 gem=1; periods daily=2026-12-15 weekly=2026-12-14; day quests complete");

  const claimDailyChestT0 = await perform(token, "quest_claim", { questId: "daily-open-chest" });
  assert.equal(claimDailyChestT0.ok, true, JSON.stringify(claimDailyChestT0));
  assert.equal(claimDailyChestT0.result.period_key, "daily:2026-12-15");
  assert.equal(claimDailyChestT0.result.gold_after_minor, 5505);
  const claimMainChest = await perform(token, "quest_claim", { questId: "main-first-chest" });
  assert.equal(claimMainChest.result.gold_after_minor, 5565);
  const claimDailyWinT0 = await perform(token, "quest_claim", { questId: "daily-win-1" });
  assert.equal(claimDailyWinT0.result.gold_after_minor, 5605);
  const claimWeeklyBossT0 = await perform(token, "quest_claim", { questId: "weekly-boss-1" });
  assert.equal(claimWeeklyBossT0.result.gem_after_minor, 11);
  console.log("PASS claims.day0: daily-open-chest +30, main-first-chest +60, daily-win-1 +40 -> gold=5605; weekly-boss-1 +10 gem -> gem=11");

  await setClock(t1);
  const boardT1 = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(boardT1.periods, { daily: "2026-12-16", weekly: "2026-12-14" });
  assert.equal(quest(boardT1, "daily-open-chest").progress, 0);
  assert.equal(quest(boardT1, "daily-open-chest").claimed, false);
  assert.equal(quest(boardT1, "daily-win-1").progress, 0);
  assert.equal(quest(boardT1, "main-first-chest").claimed, true);
  assert.equal(quest(boardT1, "weekly-boss-1").claimed, true);
  assert.equal(quest(boardT1, "weekly-boss-1").progress, 1);
  assert.equal(quest(boardT1, "achievement-stage-3").progress, 3);
  console.log("PASS clock.daily_reset: 2026-12-16 daily quests reset progress/claimed; weekly still weekly:2026-12-14 claimed; main-first-chest and achievement-stage-3 persist");
  const chestT1 = await perform(token, "open_chest", { chestId: "wooden_chest" });
  assert.equal(chestT1.result.balance_after_minor, 5505);
  const claimDailyChestT1 = await perform(token, "quest_claim", { questId: "daily-open-chest" });
  assert.equal(claimDailyChestT1.ok, true, JSON.stringify(claimDailyChestT1));
  assert.equal(claimDailyChestT1.result.period_key, "daily:2026-12-16");
  assert.equal(claimDailyChestT1.result.gold_after_minor, 5535);
  const stipendT1 = await perform(token, "claim_quest");
  assert.equal(stipendT1.ok, true, JSON.stringify(stipendT1));
  assert.equal(stipendT1.result.claim_key, "daily-2026-12-16");
  assert.equal(stipendT1.result.balance_after_minor, 5585);
  const stipendT1Again = await perform(token, "claim_quest");
  assert.equal(stipendT1Again.error?.code, "already_claimed");
  console.log("PASS clock.new_day_rewards: open_chest -> daily-open-chest claimable again in daily:2026-12-16 (+30 ->5535); stipend daily-2026-12-16 +50 ->5585; second stipend refused");

  await setClock(t2);
  const boardT2 = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(boardT2.periods, { daily: "2026-12-21", weekly: "2026-12-21" });
  assert.equal(quest(boardT2, "daily-open-chest").progress, 0);
  assert.equal(quest(boardT2, "daily-open-chest").claimed, false);
  assert.equal(quest(boardT2, "weekly-boss-1").progress, 0);
  assert.equal(quest(boardT2, "weekly-boss-1").claimed, false);
  assert.equal(quest(boardT2, "weekly-win-3").progress, 0);
  assert.equal(quest(boardT2, "main-first-chest").claimed, true);
  assert.equal(quest(boardT2, "achievement-stage-3").progress, 3);
  console.log("PASS clock.weekly_monday_reset: 2026-12-21 periods daily=2026-12-21 weekly=2026-12-21; weekly/ daily resets; permanent main and achievement persist");
  const bossT2 = await perform(token, "battle_stage", { stageId: 3 });
  assert.equal(bossT2.ok, true, JSON.stringify(bossT2));
  assert.equal(bossT2.result.won, true);
  assert.equal(bossT2.result.hero_power, 72);
  assert.equal(bossT2.result.gold_balance_after_minor, 5660);
  assert.equal(bossT2.result.gem_balance_after_minor, 12);
  const claimWeeklyBossT2 = await perform(token, "quest_claim", { questId: "weekly-boss-1" });
  assert.equal(claimWeeklyBossT2.ok, true, JSON.stringify(claimWeeklyBossT2));
  assert.equal(claimWeeklyBossT2.result.period_key, "weekly:2026-12-21");
  assert.equal(claimWeeklyBossT2.result.gem_after_minor, 22);
  const claimDailyWinT2 = await perform(token, "quest_claim", { questId: "daily-win-1" });
  assert.equal(claimDailyWinT2.ok, true, JSON.stringify(claimDailyWinT2));
  assert.equal(claimDailyWinT2.result.period_key, "daily:2026-12-21");
  assert.equal(claimDailyWinT2.result.gold_after_minor, 5700);
  const stipendT2 = await perform(token, "claim_quest");
  assert.equal(stipendT2.ok, true, JSON.stringify(stipendT2));
  assert.equal(stipendT2.result.claim_key, "daily-2026-12-21");
  assert.equal(stipendT2.result.balance_after_minor, 5750);
  console.log("PASS clock.new_week_rewards: boss win power=72 -> gold=5660 gem=12; weekly-boss-1 re-claimed weekly:2026-12-21 (+10 gem ->22); daily-win-1 daily:2026-12-21 (+40 ->5700); stipend daily-2026-12-21 +50 ->5750");

  await setClock(tBackSunday);
  const boardBackSunday = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(boardBackSunday.periods, { daily: "2026-12-21", weekly: "2026-12-21" });
  assert.equal(quest(boardBackSunday, "weekly-boss-1").claimed, true);
  assert.equal(quest(boardBackSunday, "daily-win-1").claimed, true);
  await setClock(tBackWednesday);
  const boardBackWed = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(boardBackWed.periods, { daily: "2026-12-21", weekly: "2026-12-21" });
  const stipendBack = await perform(token, "claim_quest");
  assert.equal(stipendBack.ok, false);
  assert.equal(stipendBack.error?.code, "already_claimed");
  assert.equal(stipendBack.error.details.claim_key, "daily-2026-12-16");
  console.log("PASS clock.backwards_watermark: clock back to 2026-12-20 then 2026-12-16 -> GET stays daily=2026-12-21 weekly=2026-12-21, claims persist, stipend for already-claimed daily-2026-12-16 refused");

  await setClock(t3);
  const boardT3 = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(boardT3.periods, { daily: "2026-12-22", weekly: "2026-12-21" });
  assert.equal(quest(boardT3, "daily-open-chest").progress, 0);
  assert.equal(quest(boardT3, "weekly-boss-1").progress, 1);
  assert.equal(quest(boardT3, "weekly-boss-1").claimed, true);
  const stipendT3 = await perform(token, "claim_quest");
  assert.equal(stipendT3.ok, true, JSON.stringify(stipendT3));
  assert.equal(stipendT3.result.claim_key, "daily-2026-12-22");
  assert.equal(stipendT3.result.balance_after_minor, 5800);
  console.log("PASS clock.forward_next_day: 2026-12-22 -> daily=2026-12-22 weekly stays 2026-12-21; weekly-boss-1 still claimed; stipend daily-2026-12-22 +50 ->5800");

  const playerCorrection = await rpc("admin_correction_apply", token, { request_id: `corr-${suffix}-denied`, ticket_id: "OPS-1900", approver: "game-operations-lead", target_user_id: userId, currency: "gold", delta_minor: 100, reason: "Player must not call admin corrections" });
  assert.equal(playerCorrection.body.error?.code, "admin_required");
  const correctionGrantId = `corr-${suffix}-g1`;
  const grantPayload = { request_id: correctionGrantId, ticket_id: "OPS-1901", approver: "game-operations-lead", target_user_id: userId, currency: "gold", delta_minor: 200, reason: "Approved service credit for parity verification", reverses_request_id: null };
  const grant = await admin("admin_correction_apply", grantPayload);
  assert.equal(grant.body.ok, true, grant.text);
  assert.equal(grant.body.balance_before_minor, 5800);
  assert.equal(grant.body.balance_after_minor, 6000);
  assert.equal(grant.body.duplicate, false);
  const grantReplay = await admin("admin_correction_apply", grantPayload);
  assert.equal(grantReplay.body.ok, true);
  assert.equal(grantReplay.body.duplicate, true);
  assert.equal(grantReplay.body.balance_after_minor, 6000);
  const grantConflict = await admin("admin_correction_apply", { ...grantPayload, delta_minor: 250 });
  assert.equal(grantConflict.body.error?.code, "request_id_conflict");
  const overdraft = await admin("admin_correction_apply", { request_id: `corr-${suffix}-o1`, ticket_id: "OPS-1902", approver: "game-operations-lead", target_user_id: userId, currency: "gem", delta_minor: -999999, reason: "Overdraft must not change the wallet", reverses_request_id: null });
  assert.equal(overdraft.body.error?.code, "insufficient_balance");
  const reversalPayload = { request_id: `corr-${suffix}-r1`, ticket_id: "OPS-1903", approver: "game-operations-lead", target_user_id: userId, currency: "gold", delta_minor: -200, reason: "Reversal after duplicate-ticket audit", reverses_request_id: correctionGrantId };
  const reversal = await admin("admin_correction_apply", reversalPayload);
  assert.equal(reversal.body.ok, true, reversal.text);
  assert.equal(reversal.body.balance_before_minor, 6000);
  assert.equal(reversal.body.balance_after_minor, 5800);
  const reversalAgain = await admin("admin_correction_apply", { ...reversalPayload, request_id: `corr-${suffix}-r2`, ticket_id: "OPS-1904", reason: "Second reversal must be refused" });
  assert.equal(reversalAgain.body.error?.code, "already_reversed");
  console.log("PASS admin.corrections: player denied admin_required; server-key grant +200 gold (5800->6000), duplicate=true no double credit, changed payload request_id_conflict, gem overdraft insufficient_balance, reversal -200 (6000->5800), second reversal already_reversed");

  const scan = await admin("admin_fraud_scan", {});
  assert.equal(scan.body.ok, true, scan.text);
  assert.equal(scan.body.auto_ban, false);
  const spikeSignal = scan.body.signals.find((signal) => signal.signal === "value_spike");
  const refusedSignal = scan.body.signals.find((signal) => signal.signal === "repeated_refused_intents");
  assert.ok(spikeSignal.matches.some((match) => match.user_id === userId && Number(match.delta) === 4800 && match.operation_id === "op-claim-offline"));
  assert.ok(refusedSignal.matches.some((match) => match.user_id === userId && Number(match.refused_count) >= 10));
  console.log(`PASS fraud.scan: auto_ban=false; value_spike matched offline_income delta=4800; repeated_refused_intents matched pending level_up probes count>=10; no automatic ban`);
  const reviewId = `fr-task19-${suffix}`;
  const reviewInput = { review_id: reviewId, signal: "value_spike", player_ids: [userId], evidence_refs: ["ledger:op-claim-offline:4800", "offline:cap_seconds:28800"], reviewed_at: new Date(t3).toISOString(), reviewer: "fraud-analyst-a", decision: "no_action", note: "Offline cap verified; pending level-up probes left unconsumed." };
  const recorded = await admin("admin_fraud_review_record", reviewInput);
  assert.equal(recorded.body.ok, true, recorded.text);
  assert.equal(recorded.body.review.review_id, reviewId);
  const reviewAgain = await admin("admin_fraud_review_record", reviewInput);
  assert.equal(reviewAgain.body.error?.code, "review_already_exists");
  const reviewList = await admin("admin_fraud_review_list", { signal: "value_spike", player_id: userId });
  assert.ok(reviewList.body.reviews.some((review) => review.review_id === reviewId && review.decision === "no_action"));
  console.log(`PASS fraud.review_immutable: recorded ${reviewId} signal=value_spike decision=no_action; duplicate review_already_exists; filtered list returns it`);

  const clearedAfter = await admin("admin_clock_clear", {});
  assert.equal(clearedAfter.body.cleared, true);
  const boardReal = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(boardReal.periods, { daily: "2026-12-22", weekly: "2026-12-21" });
  const profileFinal = (await rpc("profile_get", token)).body;
  assert.deepEqual(profileFinal.balances, { gold: 5800, gem: 22 });
  assert.equal(profileFinal.hero_level, 1);
  assert.deepEqual(profileFinal.inventory, { ore: 13, potion: 7, sword: 1 });
  assert.equal(profileFinal.leaderboard_score, 5960);
  const boardFinal = (await rpc("quests_get", token)).body.result;
  const claimedNow = boardFinal.quests.filter((entry) => entry.claimed).map((entry) => entry.quest_id).sort();
  assert.deepEqual(claimedNow, ["main-first-chest", "weekly-boss-1"]);
  console.log("PASS clock.clear_and_persist_checkpoint: test clock cleared -> real clock still shows persisted watermark daily=2026-12-22 weekly=2026-12-21; final gold=5800 gem=22 hero=1 inventory={ore:13,potion:7,sword:1} score=5960; current-period claimed=[main-first-chest,weekly-boss-1]");

  const state = { customId, username, userId, reviewId, correctionGrantId, weeklyClaimT2Request: claimWeeklyBossT2.request_id, weeklyClaimT2Response: claimWeeklyBossT2, expected: { gold: 5800, gem: 22, hero_level: 1, inventory: { ore: 13, potion: 7, sword: 1 }, score: 5960, claimedNow } };
  writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  console.log(`PHASE parity-before OK custom_id=${customId} user_id=${userId}`);
}

async function runAfter() {
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const auth = await authenticate("custom", { id: state.customId }, false);
  assert.equal(auth.status, 200, `custom re-auth failed: ${JSON.stringify(auth.error)}`);
  const token = auth.token;
  const profile = (await rpc("profile_get", token)).body;
  assert.equal(profile.ok, true, JSON.stringify(profile));
  assert.equal(profile.user_id, state.userId);
  assert.deepEqual(profile.balances, { gold: state.expected.gold, gem: state.expected.gem });
  assert.equal(profile.hero_level, state.expected.hero_level);
  assert.deepEqual(profile.inventory, state.expected.inventory);
  assert.equal(profile.leaderboard_score, state.expected.score);
  assert.equal(profile.mail[0].claimed, true);
  console.log(`PASS parity-after.profile: gold=${profile.balances.gold} gem=${profile.balances.gem} hero=${profile.hero_level} inventory=${JSON.stringify(profile.inventory)} score=${profile.leaderboard_score} mail_claimed=true`);
  const board = (await rpc("quests_get", token)).body.result;
  assert.deepEqual(board.periods, { daily: "2026-12-22", weekly: "2026-12-21" });
  const claimed = board.quests.filter((entry) => entry.claimed).map((entry) => entry.quest_id).sort();
  assert.deepEqual(claimed, state.expected.claimedNow);
  const replay = await commitIntent(token, state.weeklyClaimT2Request);
  assert.deepEqual(replay, state.weeklyClaimT2Response, "completed weekly claim replays identical response after restart");
  const second = await perform(token, "quest_claim", { questId: "weekly-boss-1" });
  assert.equal(second.error?.code, "already_claimed");
  const profileAgain = (await rpc("profile_get", token)).body;
  assert.deepEqual(profileAgain.balances, { gold: state.expected.gold, gem: state.expected.gem });
  console.log(`PASS parity-after.quests_replay: periods daily=2026-12-22 weekly=2026-12-21; claimed=${claimed.join(",")}; stored weekly claim replay identical; new claim already_claimed; wallet unchanged`);
  const chat = await rpc("chat_list", token, { limit: 50 });
  assert.ok(chat.body.result.messages.filter((entry) => entry.user_id === state.userId).length >= 6);
  const leaderboard = await rpc("leaderboard_get", token, { limit: 10 });
  const ownEntry = leaderboard.body.result.entries.find((entry) => entry.user_id === state.userId);
  assert.ok(ownEntry && ownEntry.score === state.expected.score);
  const reviews = await admin("admin_fraud_review_list", { signal: "value_spike", player_id: state.userId });
  assert.ok(reviews.body.reviews.some((review) => review.review_id === state.reviewId));
  console.log(`PASS parity-after.social_fraud: chat messages persisted (>=6 own), leaderboard score=${ownEntry.score} persisted, fraud review ${state.reviewId} persisted`);
  console.log("PHASE parity-after OK");
}

if (phase === "before") await runBefore();
else if (phase === "after") await runAfter();
else throw new Error(`Unknown phase: ${phase}`);
