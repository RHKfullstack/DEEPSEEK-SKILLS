/** Owns the executable cheat and fault scenarios that prove server authority over HTTP and durable rows. */

import {
  TEST_PASSWORD, advanceHours, api, commitIntent, createIntent, createTestApp, errorCode,
  login, playIntent, registerAccount,
} from "./test-helpers.mjs";

function scalar(db, sql, ...params) {
  const row = db.prepare(sql).get(...params);
  return Number(Object.values(row)[0]);
}

export async function runCheatScenarios({ dbPath = ":memory:", log = console.log } = {}) {
  const { app, clock } = await createTestApp({ dbPath });
  const db = app.db;
  const checks = [];
  const check = (name, condition, evidence) => {
    if (!condition) throw new Error(`CHECK FAILED ${name}: ${evidence}`);
    checks.push({ name, evidence });
    log(`PASS ${name}: ${evidence}`);
  };
  try {
    const reg = await registerAccount(app, { username: "aria", displayName: "Aria", ip: "198.51.100.11" });
    const loginA = await login(app, { username: "aria", ip: "198.51.100.1" });
    const accountA = loginA.body.account_id;
    let tokenA = loginA.body.access_token;
    let refreshA = loginA.body.refresh_token;
    check("setup.register_login", reg.status === 201 && loginA.status === 200, "201 created account; 200 issued first access/refresh session");
    let me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("baseline.server_granted", me.body.balances.gold === 0 && me.body.inventory.ore === 2 && me.body.inventory.potion === 1, `gold=0; starter ore=2 potion=1; save_version=${me.body.save_version}`);

    const nullResults = [];
    for (const path of ["/v1/accounts", "/v1/sessions", "/v1/recovery/request", "/v1/sessions/refresh"]) {
      const response = await fetch(`${app.url}${path}`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.120" }, body: "null" });
      nullResults.push({ path, status: response.status, code: (await response.json())?.error?.code });
    }
    const arrayResponse = await fetch(`${app.url}/v1/accounts`, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.121" }, body: "[]" });
    const arrayCode = (await arrayResponse.json())?.error?.code;
    check("validation.raw_json_null_400", nullResults.every((item) => item.status === 400 && item.code === "invalid_json_object") && arrayResponse.status === 400 && arrayCode === "invalid_json_object", `POST null to ${nullResults.map((item) => item.path).join(", ")} -> all 400 invalid_json_object; JSON array -> 400 invalid_json_object`);

    const topPrice = await api(app, "POST", "/v1/intents", { token: tokenA, body: { kind: "shop_purchase", params: { sku: "ore_pack" }, price_minor: 1 } });
    const paramPrice = await createIntent(app, tokenA, "shop_purchase", { sku: "ore_pack", price_minor: 1 });
    const intentsAfterTamper = scalar(db, "SELECT COUNT(*) FROM intents WHERE account_id = ?", accountA);
    check("cheat.changed_price_fields_rejected", topPrice.status === 400 && errorCode(topPrice) === "forbidden_client_field" && paramPrice.status === 400 && errorCode(paramPrice) === "forbidden_client_field" && intentsAfterTamper === 0, `top-level price=1 -> 400 forbidden_client_field; params.price_minor=1 -> 400 forbidden_client_field; intents stored=0`);

    const questInitial = await api(app, "GET", "/v1/quests", { token: tokenA });
    const forgedQuest = await createIntent(app, tokenA, "quest_claim", { questId: "daily-win-1", progress: 1, period_key: "daily-2099-01-01", reward: { currency: "gem", amount_minor: 999 }, target: 0 });
    const forgedOutcome = await createIntent(app, tokenA, "battle_stage", { stageId: 1, outcome: "win", enemy_power: 0, reward: 99999 });
    check("cheat.quest_forged_fields_rejected", forgedQuest.status === 400 && errorCode(forgedQuest) === "forbidden_client_field" && forgedOutcome.status === 400 && errorCode(forgedOutcome) === "forbidden_client_field" && questInitial.status === 200 && questInitial.body.quests.every((entry) => entry.progress === 0), "forged progress/period/reward/target and battle outcome fields -> 400 forbidden_client_field; quest board remains all-zero");
    const incompleteQuest = await playIntent(app, tokenA, "quest_claim", { questId: "daily-win-1" });
    const meAfterIncompleteQuest = await api(app, "GET", "/v1/me", { token: tokenA });
    const incompleteQuestLedger = scalar(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", incompleteQuest.created.body.request_id);
    check("cheat.quest_incomplete_claim_no_ledger", incompleteQuest.committed.status === 409 && errorCode(incompleteQuest.committed) === "quest_incomplete" && incompleteQuestLedger === 0 && meAfterIncompleteQuest.body.balances.gold === 0, "incomplete quest claim -> 409 quest_incomplete; ledger rows for request=0; gold=0");

    const clockField = await createIntent(app, tokenA, "claim_offline", { client_now_ms: clock.nowMs + 86_400_000 });
    check("cheat.client_clock_field_rejected", clockField.status === 400 && errorCode(clockField) === "forbidden_client_field", "params.client_now_ms -> 400 forbidden_client_field");
    const earlyOffline = await playIntent(app, tokenA, "claim_offline");
    const meAfterEarly = await api(app, "GET", "/v1/me", { token: tokenA });
    check("cheat.early_offline_claim_rejected", earlyOffline.committed.status === 409 && errorCode(earlyOffline.committed) === "no_offline_income" && meAfterEarly.body.balances.gold === 0, `commit -> 409 no_offline_income; gold=${meAfterEarly.body.balances.gold}`);

    advanceHours(clock, 1);
    const expired = await api(app, "GET", "/v1/me", { token: tokenA });
    const refreshed = await api(app, "POST", "/v1/sessions/refresh", { body: { refresh_token: refreshA } });
    tokenA = refreshed.body.access_token;
    refreshA = refreshed.body.refresh_token;
    check("session.access_expiry_refresh_rotation", expired.status === 401 && errorCode(expired) === "session_expired" && refreshed.status === 200, "access TTL expired after 60 min -> 401 session_expired; refresh -> 200 rotated tokens");
    const offlineHour = await playIntent(app, tokenA, "claim_offline");
    const offlineAgain = await playIntent(app, tokenA, "claim_offline");
    me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("server_clock.offline_income_once", offlineHour.committed.status === 200 && offlineHour.committed.body.result.minutes === 60 && offlineHour.committed.body.result.granted_minor === 600 && offlineAgain.committed.status === 409 && me.body.balances.gold === 600, "60 server-clock minutes -> +600 gold; immediate second claim -> 409 no_offline_income; gold=600");

    const quest = await playIntent(app, tokenA, "claim_quest");
    const questAgain = await playIntent(app, tokenA, "claim_quest");
    me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("reward.daily_once", quest.committed.status === 200 && questAgain.committed.status === 409 && errorCode(questAgain.committed) === "already_claimed" && me.body.balances.gold === 650, "daily reward +50 gold; second claim 409 already_claimed; gold=650");

    const mailId = me.body.mail[0].mail_id;
    const mail = await playIntent(app, tokenA, "mail_claim", { mailId });
    const mailAgain = await playIntent(app, tokenA, "mail_claim", { mailId });
    me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("reward.welcome_mail_once", mail.committed.status === 200 && mailAgain.committed.status === 409 && errorCode(mailAgain.committed) === "mail_already_claimed" && me.body.inventory.ore === 5 && me.body.inventory.potion === 2, "welcome mail -> ore=5 potion=2; second claim 409 mail_already_claimed");

    const buy = await createIntent(app, tokenA, "shop_purchase", { sku: "ore_pack" });
    const buyId = buy.body.request_id;
    const [buyOne, buyTwo] = await Promise.all([commitIntent(app, tokenA, buyId), commitIntent(app, tokenA, buyId)]);
    const replayFlags = [buyOne.headers.get("idempotency-replayed"), buyTwo.headers.get("idempotency-replayed")].sort();
    const buyMutations = scalar(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", buyId);
    const buyEvents = scalar(db, "SELECT COUNT(*) FROM inventory_events WHERE idempotency_key = ?", buyId);
    me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("cheat.repeated_packet_replays_once", buyOne.status === 200 && buyTwo.status === 200 && JSON.stringify(buyOne.body) === JSON.stringify(buyTwo.body) && replayFlags.join(",") === "false,true" && buyMutations === 1 && buyEvents === 1 && me.body.balances.gold === 530 && me.body.inventory.ore === 10, `concurrent duplicate commits -> bodies identical; replay flags=${replayFlags.join(",")}; ledger rows=1/1; gold=530 ore=10`);

    const potion = await createIntent(app, tokenA, "shop_purchase", { sku: "potion" });
    const potionId = potion.body.request_id;
    const tamperPrice = await commitIntent(app, tokenA, potionId, { kind: "shop_purchase", params: { sku: "potion", price_minor: 1 } });
    const tamperSku = await commitIntent(app, tokenA, potionId, { kind: "shop_purchase", params: { sku: "ore_pack" } });
    const potionBefore = scalar(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", potionId);
    me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("cheat.changed_price_same_request_rejected", tamperPrice.status === 409 && errorCode(tamperPrice) === "payload_mismatch" && tamperSku.status === 409 && potionBefore === 0 && me.body.balances.gold === 530 && me.body.inventory.potion === 2, "same request id with price_minor=1 or different sku -> 409 payload_mismatch; zero ledger rows; gold=530 potion=2");
    const potionLegit = await commitIntent(app, tokenA, potionId);
    const replayTampered = await commitIntent(app, tokenA, potionId, { kind: "shop_purchase", params: { sku: "potion", price_minor: 1 } });
    me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("shop.server_price_committed", potionLegit.status === 200 && potionLegit.body.result.spent_minor === 80 && replayTampered.status === 409 && me.body.balances.gold === 450 && me.body.inventory.potion === 3, "legit commit charged server price 80; tampered replay 409; gold=450 potion=3");

    const craft = await playIntent(app, tokenA, "craft", { recipeId: "sword" });
    me = await api(app, "GET", "/v1/me", { token: tokenA });
    check("craft.server_recipe_atomic", craft.committed.status === 200 && me.body.inventory.sword === 1 && me.body.inventory.ore === 7 && me.body.balances.gold === 400, "3 ore + 50 gold -> 1 sword; ore=7 gold=400 sword=1");

    await registerAccount(app, { username: "cora", displayName: "Cora", ip: "198.51.100.12" });
    const loginC = await login(app, { username: "cora", ip: "198.51.100.2" });
    const tokenC = loginC.body.access_token;
    const mailC = await api(app, "GET", "/v1/me", { token: tokenC });
    await playIntent(app, tokenC, "mail_claim", { mailId: mailC.body.mail[0].mail_id });
    const failedCraft = await playIntent(app, tokenC, "craft", { recipeId: "sword" });
    const meC = await api(app, "GET", "/v1/me", { token: tokenC });
    const failedCraftRows = scalar(db, "SELECT COUNT(*) FROM currency_mutations WHERE idempotency_key = ?", failedCraft.created.body.request_id) + scalar(db, "SELECT COUNT(*) FROM inventory_events WHERE idempotency_key = ?", failedCraft.created.body.request_id);
    check("fault.craft_rolls_back_all_legs", failedCraft.committed.status === 409 && errorCode(failedCraft.committed) === "insufficient_funds" && meC.body.inventory.ore === 5 && !meC.body.inventory.sword && meC.body.balances.gold === 0 && failedCraftRows === 0, "ore debit rolled back with fee failure; ore=5 sword absent gold=0; ledger rows=0");

    await registerAccount(app, { username: "dave", displayName: "Dave", ip: "198.51.100.13" });
    const loginD = await login(app, { username: "dave", ip: "198.51.100.3" });
    const tokenD = loginD.body.access_token;
    let tenthStatus = 0;
    for (let index = 0; index < 10; index += 1) tenthStatus = (await createIntent(app, tokenD, "shop_purchase", { sku: "potion" })).status;
    const eleventh = await createIntent(app, tokenD, "shop_purchase", { sku: "potion" });
    check("rate_limit.shop_intents_429", tenthStatus === 201 && eleventh.status === 429 && errorCode(eleventh) === "rate_limited" && Number(eleventh.headers.get("retry-after")) > 0, "10 intents in one minute -> 201; 11th -> 429 rate_limited with Retry-After");

    const badLoginStatuses = [];
    for (let index = 0; index < 10; index += 1) badLoginStatuses.push((await login(app, { username: "aria", password: "wrong-password-000", ip: "203.0.113.77" })).status);
    const eleventhLogin = await login(app, { username: "aria", password: "wrong-password-000", ip: "203.0.113.77" });
    check("rate_limit.login_attempt_429", badLoginStatuses.every((status) => status === 401) && eleventhLogin.status === 429, "10 bad logins from one IP -> 401; 11th -> 429 rate_limited");

    const chatStatuses = [];
    for (let index = 0; index < 6; index += 1) chatStatuses.push((await api(app, "POST", "/v1/chat", { token: tokenA, body: { message: `hello-${index}` } })).status);
    const chatRows = scalar(db, "SELECT COUNT(*) FROM chat_messages WHERE account_id = ?", accountA);
    check("rate_limit.chat_429", chatStatuses.slice(0, 5).every((status) => status === 201) && chatStatuses[5] === 429 && chatRows === 5, `5 chat messages 201; 6th 429; persisted rows=${chatRows}`);

    const burstStatuses = [];
    const burstResponses = [];
    for (let index = 0; index < 12; index += 1) {
      const response = await registerAccount(app, { username: `burst${index}`, displayName: `Burst${index}`, ip: "203.0.113.88" });
      burstResponses.push(response);
      burstStatuses.push(response.status);
    }
    const burstAccepted = burstStatuses.filter((status) => status === 201).length;
    const burstLimited = burstResponses.filter((response) => response.status === 429 && errorCode(response) === "rate_limited" && Number(response.headers.get("retry-after")) > 0).length;
    check("rate_limit.account_create_ip_429", burstAccepted === 5 && burstLimited === 7, `12 rapid signup attempts from one trusted client IP -> ${burstAccepted}x201 then ${burstLimited}x429 rate_limited with Retry-After`);

    const savedFirst = await api(app, "GET", "/v1/save", { token: tokenA });
    const savedFuture = await api(app, "PUT", "/v1/save", { token: tokenA, body: { expected_version: 3, data: { heroName: "Aria" } } });
    const savedValue = await api(app, "PUT", "/v1/save", { token: tokenA, body: { expected_version: 2, data: { heroName: "Aria", gold: 999_999 } } });
    const savedOk = await api(app, "PUT", "/v1/save", { token: tokenA, body: { expected_version: 2, data: { heroName: "Aria", tutorialSeen: true, ui: { theme: "dark" } } } });
    const savedStale = await api(app, "PUT", "/v1/save", { token: tokenA, body: { expected_version: 1, data: { heroName: "Aria" } } });
    check("save.versioned_and_value_free", savedFirst.body.save_version === 2 && savedFirst.body.upgraded_from === 1 && savedOk.status === 200 && savedOk.body.save_version === 2 && savedOk.body.upgraded_from === 1 && savedOk.body.save.tutorialSeen === true && savedFuture.status === 409 && errorCode(savedFuture) === "future_save_rejected" && savedValue.status === 400 && errorCode(savedValue) === "save_field_not_allowed" && savedStale.status === 409 && errorCode(savedStale) === "save_version_conflict", "GET migrated 1->2; legit save with tutorialSeen/theme -> 200 v2; expected_version 3 -> 409 future_save_rejected; gold field -> 400 save_field_not_allowed; stale v1 -> 409 conflict");

    const link = await api(app, "POST", "/v1/links", { token: tokenA, body: { provider: "steam", externalId: "76561198000000001" } });
    const duplicateLink = await api(app, "POST", "/v1/links", { token: tokenC, body: { provider: "steam", externalId: "76561198000000001" } });
    const unlinked = await api(app, "DELETE", `/v1/links/${link.body.link_id}`, { token: tokenA });
    const relink = await api(app, "POST", "/v1/links", { token: tokenA, body: { provider: "steam", externalId: "76561198000000001" } });
    check("identity.platform_link_unique_and_unlink", link.status === 201 && duplicateLink.status === 409 && errorCode(duplicateLink) === "platform_already_linked" && unlinked.status === 200 && unlinked.body.link_removed && relink.status === 201, "same (provider, external_id) on second account -> 409; unlink keeps account; relink works");

    const leaderboard = await api(app, "GET", "/v1/leaderboard");
    const ariaEntry = leaderboard.body.entries.find((entry) => entry.character_id === me.body.character_id);
    const forgedScore = await api(app, "POST", "/v1/leaderboard", { token: tokenA, body: { score: 999_999_999 } });
    check("leaderboard.server_derived", ariaEntry?.score === 5440 && forgedScore.status === 404, `sword=1 potion=3 ore=7 -> score=${ariaEntry?.score}; forged POST /v1/leaderboard -> ${forgedScore.status}`);

    await registerAccount(app, { username: "erin", displayName: "Erin", ip: "198.51.100.14" });
    const [erinOne, erinTwo] = await Promise.all([
      login(app, { username: "erin", ip: "198.51.100.4" }),
      login(app, { username: "erin", ip: "198.51.100.4" }),
    ]);
    const erinChecks = await Promise.all([api(app, "GET", "/v1/me", { token: erinOne.body.access_token }), api(app, "GET", "/v1/me", { token: erinTwo.body.access_token })]);
    const activeIndex = erinChecks[0].status === 200 ? 0 : 1;
    const activeErin = activeIndex === 0 ? erinOne.body : erinTwo.body;
    const activeSessionCount = scalar(db, "SELECT COUNT(*) FROM sessions WHERE account_id = ? AND revoked_at IS NULL", activeErin.account_id);
    const rotated = await api(app, "POST", "/v1/sessions/refresh", { body: { refresh_token: activeErin.refresh_token } });
    const oldRefreshReuse = await api(app, "POST", "/v1/sessions/refresh", { body: { refresh_token: activeErin.refresh_token } });
    const newAccessMe = await api(app, "GET", "/v1/me", { token: rotated.body.access_token });
    const oldAccessMe = await api(app, "GET", "/v1/me", { token: activeErin.access_token });
    const logout = await api(app, "POST", "/v1/sessions/logout", { token: rotated.body.access_token });
    const afterLogout = await api(app, "GET", "/v1/me", { token: rotated.body.access_token });
    check("cheat.two_logins_at_once_single_active_session", erinOne.status === 200 && erinTwo.status === 200 && erinOne.body.access_token !== erinTwo.body.access_token && erinChecks.map((r) => r.status).sort().join(",") === "200,401" && activeSessionCount === 1, "two concurrent logins -> two 200 tokens; exactly one /v1/me 200 and one 401; DB active sessions=1");
    check("session.refresh_rotates_and_logout_revokes", rotated.status === 200 && oldRefreshReuse.status === 401 && newAccessMe.status === 200 && oldAccessMe.status === 401 && logout.status === 200 && afterLogout.status === 401, "rotated refresh works once; old refresh 401; old access 401; logout revokes new access -> 401");

    await registerAccount(app, { username: "faye", displayName: "Faye", ip: "198.51.100.15" });
    const loginF = await login(app, { username: "faye", ip: "198.51.100.5" });
    const futureHeader = new Date(clock.nowMs + 86_400_000).toUTCString();
    const earlyWithHeader = await api(app, "POST", "/v1/intents", { token: loginF.body.access_token, body: { kind: "claim_offline", params: {} }, headers: { "x-client-time": futureHeader } });
    const earlyCommit = await commitIntent(app, loginF.body.access_token, earlyWithHeader.body.request_id);
    check("cheat.client_clock_header_ignored", earlyWithHeader.status === 201 && earlyCommit.status === 409 && errorCode(earlyCommit) === "no_offline_income", "X-Client-Time +24h header ignored; server-clock elapsed 0 -> 409 no_offline_income");
    advanceHours(clock, 24);
    const refreshF = await api(app, "POST", "/v1/sessions/refresh", { body: { refresh_token: loginF.body.refresh_token } });
    const capped = await playIntent(app, refreshF.body.access_token, "claim_offline");
    const cappedAgain = await playIntent(app, refreshF.body.access_token, "claim_offline");
    const meF = await api(app, "GET", "/v1/me", { token: refreshF.body.access_token });
    check("cheat.clock_forward_capped_server_side", capped.committed.status === 200 && capped.committed.body.result.capped === true && capped.committed.body.result.minutes === 480 && capped.committed.body.result.granted_minor === 4800 && cappedAgain.committed.status === 409 && meF.body.balances.gold === 4800, "server clock +24h -> cap 480 min / +4800 gold; second claim 409; gold=4800");

    const firstMutationId = db.prepare("SELECT mutation_id FROM currency_mutations ORDER BY mutation_id LIMIT 1").get().mutation_id;
    const firstEventId = db.prepare("SELECT event_id FROM inventory_events ORDER BY event_id LIMIT 1").get().event_id;
    const triggerCases = [
      ["audit_log UPDATE", "UPDATE audit_log SET action = 'tampered' WHERE audit_id = 'a-1'"],
      ["audit_log DELETE", "DELETE FROM audit_log WHERE audit_id = 'a-1'"],
      ["currency_mutations UPDATE", `UPDATE currency_mutations SET delta_minor = 999999 WHERE mutation_id = '${firstMutationId}'`],
      ["currency_mutations DELETE", `DELETE FROM currency_mutations WHERE mutation_id = '${firstMutationId}'`],
      ["inventory_events UPDATE", `UPDATE inventory_events SET delta = 999 WHERE event_id = '${firstEventId}'`],
      ["inventory_events DELETE", `DELETE FROM inventory_events WHERE event_id = '${firstEventId}'`],
    ];
    const blocked = [];
    for (const [label, sql] of triggerCases) {
      let message = "";
      try { db.exec(sql); } catch (error) { message = error.message; }
      if (message.includes("append_only")) blocked.push(label);
    }
    check("db.append_only_triggers", blocked.length === triggerCases.length, `${blocked.length}/${triggerCases.length} UPDATE/DELETE attempts aborted by database triggers`);
  } finally {
    await app.close();
  }
  return { checks };
}
