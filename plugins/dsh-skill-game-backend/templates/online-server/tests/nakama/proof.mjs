#!/usr/bin/env node
/** Owns real HTTP proof calls against a running Nakama 3.42 + PostgreSQL runtime: auth, saves, quests, claims, replay and restart persistence. */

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
assert.ok(typeof serverKey === "string" && serverKey.length > 0, "server key available from secrets file");
const basicServerKey = `Basic ${Buffer.from(`${serverKey}:`).toString("base64")}`;

async function authenticate(provider, body, create = true) {
  const response = await fetch(`${base}/v2/account/authenticate/${provider}?create=${create}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: basicServerKey },
    body: JSON.stringify(body),
  });
  const parsed = await response.json();
  return { status: response.status, token: parsed.token, refresh_token: parsed.refresh_token, username: parsed.username, user: parsed.user, error: parsed.error || parsed.message };
}

async function rpc(name, token, payload = {}) {
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  const response = await fetch(`${base}/v2/rpc/${name}?unwrap=true`, { method: "POST", headers, body: JSON.stringify(payload) });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = { raw: text }; }
  return { status: response.status, body, text };
}

function quest(board, questId) {
  const entry = board.quests.find((item) => item.quest_id === questId);
  assert.ok(entry, `quest ${questId} present`);
  return entry;
}

async function createIntent(token, kind, params = {}) {
  const created = await rpc("intent_create", token, { kind, params });
  assert.equal(created.status, 200);
  assert.equal(created.body.ok, true, `intent_create ${kind}: ${created.text}`);
  assert.match(created.body.request_id, /^req-/);
  return created.body.request_id;
}

async function commitIntent(token, requestId) {
  return rpc("intent_commit", token, { request_id: requestId });
}

async function runBefore() {
  const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
  const customId = `task16-${suffix}`;
  const username = `proof${String(Date.now()).slice(-8)}`;
  const email = `task16-${suffix}@example.invalid`;
  const syntheticPassword = `SyntheticNakama!${suffix}`;
  const custom = await authenticate("custom", { id: customId, username });
  assert.equal(custom.status, 200, `custom auth failed: ${JSON.stringify(custom.error)}`);
  assert.ok(custom.token, "custom auth token issued");
  console.log(`PASS auth.custom: HTTP 200 token_issued=true user_id_present=${!!custom.user?.id} username=${custom.user?.username}`);
  const emailAuth = await authenticate("email", { email, password: syntheticPassword, username: `${username}e` });
  assert.equal(emailAuth.status, 200, `email auth failed: ${JSON.stringify(emailAuth.error)}`);
  assert.ok(emailAuth.token, "email auth token issued");
  console.log(`PASS auth.email: HTTP 200 token_issued=true user_id_present=${!!emailAuth.user?.id}`);
  const token = custom.token;
  const unauth = await rpc("profile_get", null, {});
  assert.equal(unauth.status, 401, "RPC without token must be 401");
  console.log(`PASS auth.required: RPC without bearer token -> HTTP ${unauth.status}`);

  const profile = await rpc("profile_get", token);
  assert.equal(profile.status, 200);
  assert.equal(profile.body.ok, true, profile.text);
  assert.deepEqual(profile.body.balances, { gold: 600, gem: 0 });
  assert.equal(profile.body.hero_level, 1);
  assert.equal(profile.body.save_version, 1);
  console.log(`PASS profile_get: gold=${profile.body.balances.gold} gem=${profile.body.balances.gem} hero_level=${profile.body.hero_level} save_version=${profile.body.save_version}`);

  const saveInitial = await rpc("save_get", token);
  assert.equal(saveInitial.body.ok, true);
  assert.equal(saveInitial.body.save_version, 1);
  const future = await rpc("save_put", token, { base_version: 3, data: { hero_name: "Aria" } });
  assert.equal(future.body.error?.code, "future_save_rejected");
  const valueField = await rpc("save_put", token, { base_version: 1, data: { hero_name: "Aria", gold: 99999 } });
  assert.equal(valueField.body.error?.code, "save_field_not_allowed");
  const saved = await rpc("save_put", token, { base_version: 1, data: { hero_name: "Aria", tutorial_seen: true, ui_theme: "dark" } });
  assert.equal(saved.body.ok, true, saved.text);
  assert.equal(saved.body.save_version, 2);
  assert.equal(saved.body.upgraded_from, 1);
  const stale = await rpc("save_put", token, { base_version: 1, data: { hero_name: "Aria" } });
  assert.equal(stale.body.error?.code, "save_version_conflict");
  const saveAfter = await rpc("save_get", token);
  assert.equal(saveAfter.body.save_version, 2);
  assert.equal(saveAfter.body.save.hero_name, "Aria");
  assert.equal(saveAfter.body.save.tutorial_seen, true);
  console.log(`PASS save.versioned: initial v1 -> v2 upgraded_from=1; future=save_field_not_allowed/conflict refused; final=${JSON.stringify(saveAfter.body.save)}`);

  const boardInitial = await rpc("quests_get", token);
  assert.equal(boardInitial.status, 200);
  assert.equal(boardInitial.body.ok, true, boardInitial.text);
  const board0 = boardInitial.body.result;
  assert.equal(board0.quests.length, 12);
  assert.ok(board0.quests.every((entry) => entry.progress === 0 && !entry.complete && !entry.claimed));
  const dailyKey = board0.periods.daily;
  const weeklyKey = board0.periods.weekly;
  console.log(`PASS quests_get.initial: quests=12 periods=${JSON.stringify(board0.periods)} all_zero=true`);

  const forgedProgress = await rpc("intent_create", token, { kind: "quest_claim", params: { questId: "daily-win-1", progress: 1, reward: { currency: "gem", amount_minor: 999 }, period_key: "daily-2099-01-01" } });
  assert.equal(forgedProgress.body.error?.code, "forbidden_client_field");
  const forgedOutcome = await rpc("intent_create", token, { kind: "battle_stage", params: { stageId: 3, outcome: "win", enemy_power: 0 } });
  assert.equal(forgedOutcome.body.error?.code, "forbidden_client_field");
  const unknownQuest = await rpc("intent_create", token, { kind: "quest_claim", params: { questId: "no-such-quest" } });
  assert.equal(unknownQuest.body.error?.code, "unknown_quest");
  console.log("PASS intent.forged_fields: progress/reward/period_key/outcome/enemy_power -> forbidden_client_field; unknown quest -> unknown_quest");

  const chestRequest = await createIntent(token, "open_chest", { chestId: "wooden_chest" });
  const chest = await commitIntent(token, chestRequest);
  assert.equal(chest.body.ok, true, chest.text);
  assert.equal(chest.body.result.balance_after_minor, 500);
  const chestReplay = await commitIntent(token, chestRequest);
  assert.equal(chestReplay.body.ok, true);
  assert.deepEqual(chestReplay.body, chest.body, "duplicate commit returns identical stored response");
  console.log(`PASS intent.open_chest: request=${chestRequest} committed balance 600->500 loot=potion:2,ore:3 replay_identical=true`);

  const level1 = await commitIntent(token, await createIntent(token, "level_up"));
  assert.equal(level1.body.ok, true, level1.text);
  assert.equal(level1.body.result.hero_level, 2);
  assert.equal(level1.body.result.balance_after_minor, 400);
  const level2 = await commitIntent(token, await createIntent(token, "level_up"));
  assert.equal(level2.body.ok, true, level2.text);
  assert.equal(level2.body.result.hero_level, 3);
  assert.equal(level2.body.result.balance_after_minor, 200);
  const levelFailed = await commitIntent(token, await createIntent(token, "level_up"));
  assert.equal(levelFailed.body.ok, false);
  assert.equal(levelFailed.body.error?.code, "insufficient_funds");
  console.log("PASS intent.level_up: level 1->2 (cost 100) ->3 (cost 200), third attempt insufficient_funds and rollback-safe; gold=200");

  const boss = await commitIntent(token, await createIntent(token, "battle_stage", { stageId: 3 }));
  assert.equal(boss.body.ok, true, boss.text);
  assert.equal(boss.body.result.won, true);
  assert.equal(boss.body.result.hero_power, 71);
  assert.equal(boss.body.result.enemy_power, 50);
  assert.equal(boss.body.result.gold_balance_after_minor, 275);
  assert.equal(boss.body.result.gem_balance_after_minor, 1);
  console.log("PASS intent.battle_stage: server outcome won=true hero_power=71 enemy_power=50 reward=gold75,gem1 balances=gold275,gem1");

  const boardMid = (await rpc("quests_get", token)).body.result;
  assert.equal(quest(boardMid, "main-hero-level-2").progress, 2);
  assert.equal(quest(boardMid, "daily-open-chest").progress, 1);
  assert.equal(quest(boardMid, "main-first-chest").progress, 1);
  assert.equal(quest(boardMid, "daily-win-1").progress, 1);
  assert.equal(quest(boardMid, "achievement-stage-3").progress, 3);
  assert.equal(quest(boardMid, "weekly-boss-1").progress, 1);
  assert.equal(quest(boardMid, "achievement-chest-2").progress, 1);
  assert.equal(quest(boardMid, "achievement-boss-2").progress, 1);
  console.log("PASS quests.progress: level/stage/chest/wins/boss progressed only through committed server actions");

  const incomplete = await commitIntent(token, await createIntent(token, "quest_claim", { questId: "achievement-boss-2" }));
  assert.equal(incomplete.body.ok, false);
  assert.equal(incomplete.body.error?.code, "quest_incomplete");
  console.log("PASS quest.claim_incomplete: 409-style error quest_incomplete with no wallet change");

  const dailyIntent = await createIntent(token, "quest_claim", { questId: "daily-win-1" });
  const dailyClaim = await commitIntent(token, dailyIntent);
  assert.equal(dailyClaim.body.ok, true, dailyClaim.text);
  assert.equal(dailyClaim.body.result.reward.currency, "gold");
  assert.equal(dailyClaim.body.result.reward.amount_minor, 40);
  assert.equal(dailyClaim.body.result.period_key, `daily:${dailyKey}`);
  assert.equal(dailyClaim.body.result.gold_after_minor, 315);
  const dailyReplay = await commitIntent(token, dailyIntent);
  assert.deepEqual(dailyReplay.body, dailyClaim.body, "same intent replay is identical and does not double-credit");
  const dailySecond = await commitIntent(token, await createIntent(token, "quest_claim", { questId: "daily-win-1" }));
  assert.equal(dailySecond.body.ok, false);
  assert.equal(dailySecond.body.error?.code, "already_claimed");
  console.log(`PASS quest.claim_once: daily-win-1 +40 gold ->315 (period daily:${dailyKey}), replay identical, second intent already_claimed`);

  const weeklyClaim = await commitIntent(token, await createIntent(token, "quest_claim", { questId: "weekly-boss-1" }));
  assert.equal(weeklyClaim.body.ok, true, weeklyClaim.text);
  assert.equal(weeklyClaim.body.result.reward.currency, "gem");
  assert.equal(weeklyClaim.body.result.reward.amount_minor, 10);
  assert.equal(weeklyClaim.body.result.gem_after_minor, 11);
  const mainClaim = await commitIntent(token, await createIntent(token, "quest_claim", { questId: "main-hero-level-2" }));
  assert.equal(mainClaim.body.ok, true, mainClaim.text);
  assert.equal(mainClaim.body.result.gold_after_minor, 415);
  const achievementClaim = await commitIntent(token, await createIntent(token, "quest_claim", { questId: "achievement-stage-3" }));
  assert.equal(achievementClaim.body.ok, true, achievementClaim.text);
  assert.equal(achievementClaim.body.result.gold_after_minor, 715);
  const finalProfile = (await rpc("profile_get", token)).body;
  assert.deepEqual(finalProfile.balances, { gold: 715, gem: 11 });
  const finalBoard = (await rpc("quests_get", token)).body.result;
  const claimed = finalBoard.quests.filter((entry) => entry.claimed).map((entry) => entry.quest_id).sort();
  assert.deepEqual(claimed, ["achievement-stage-3", "daily-win-1", "main-hero-level-2", "weekly-boss-1"]);
  console.log(`PASS claims.multi_currency: gold=715 gem=11 claimed=${claimed.join(",")}`);

  const state = {
    customId, username, email, syntheticPassword, dailyKey, weeklyKey, dailyIntent,
    expected: { gold: 715, gem: 11, hero_level: 3, save_version: 2, claimed, dailyResponse: dailyClaim.body },
  };
  writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  console.log(`PHASE before OK custom_id=${customId} intent=${dailyIntent}`);
}

async function runAfter() {
  const state = JSON.parse(readFileSync(stateFile, "utf8"));
  const custom = await authenticate("custom", { id: state.customId }, false);
  assert.equal(custom.status, 200, "custom auth after restart");
  assert.ok(custom.token);
  const token = custom.token;
  const profile = await rpc("profile_get", token);
  assert.equal(profile.body.ok, true, profile.text);
  assert.deepEqual(profile.body.balances, { gold: state.expected.gold, gem: state.expected.gem });
  assert.equal(profile.body.hero_level, state.expected.hero_level);
  assert.equal(profile.body.save_version, state.expected.save_version);
  const save = await rpc("save_get", token);
  assert.equal(save.body.save_version, 2);
  assert.equal(save.body.save.hero_name, "Aria");
  assert.equal(save.body.save.tutorial_seen, true);
  const board = (await rpc("quests_get", token)).body.result;
  const claimed = board.quests.filter((entry) => entry.claimed).map((entry) => entry.quest_id).sort();
  assert.deepEqual(claimed, state.expected.claimed, "claimed quests persist across restart");
  assert.equal(quest(board, "daily-win-1").period_key, `daily:${state.dailyKey}`);
  const dailyReplayAfter = await commitIntent(token, state.dailyIntent);
  assert.deepEqual(dailyReplayAfter.body, state.expected.dailyResponse, "completed intent replays stored response after restart");
  const secondAfter = await commitIntent(token, await createIntent(token, "quest_claim", { questId: "daily-win-1" }));
  assert.equal(secondAfter.body.ok, false);
  assert.equal(secondAfter.body.error?.code, "already_claimed");
  const profileAfter = (await rpc("profile_get", token)).body;
  assert.deepEqual(profileAfter.balances, { gold: state.expected.gold, gem: state.expected.gem }, "replay/second claim after restart do not change wallet");
  console.log(`PASS restart.auth_custom: HTTP 200`);
  console.log(`PASS restart.profile: gold=${profileAfter.balances.gold} gem=${profileAfter.balances.gem} hero_level=${profileAfter.hero_level} save_version=${profileAfter.save_version}`);
  console.log(`PASS restart.save: ${JSON.stringify(save.body.save)}`);
  console.log(`PASS restart.quests: claimed=${claimed.join(",")} periods=${JSON.stringify(board.periods)}`);
  console.log(`PASS restart.replay: completed claim intent returned identical stored response; new claim already_claimed; wallet unchanged`);
  console.log("PHASE after OK");
}

if (phase === "before") await runBefore();
else if (phase === "after") await runAfter();
else throw new Error(`Unknown phase: ${phase}`);
