#!/usr/bin/env node
/** Owns real concurrent Nakama commit proof: parallel duplicate commits and parallel distinct quest claims must mutate once. */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const base = "http://127.0.0.1:17350";
const secretsFile = process.env.NAKAMA_SECRETS_FILE;
if (!secretsFile) throw new Error("NAKAMA_SECRETS_FILE environment variable is required");
const secrets = JSON.parse(readFileSync(secretsFile, "utf8"));
const serverKey = secrets.nakama.socketServerKey;
const httpKey = secrets.nakama.runtimeHttpKey;
const basic = `Basic ${Buffer.from(`${serverKey}:`).toString("base64")}`;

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

async function snapshot(userId) {
  const result = await rpc("admin_export_snapshot", null, { user_id: userId }, true);
  assert.equal(result.status, 200, result.text);
  assert.equal(result.body.ok, true, result.text);
  return result.body.result.tables;
}

const cleared = await rpc("admin_clock_clear", null, {}, true);
assert.equal(cleared.body.cleared, true);
const suffix = `${Date.now()}-${Math.floor(Math.random() * 1_000_000)}`;
const authRes = await fetch(`${base}/v2/account/authenticate/custom?create=true`, {
  method: "POST", headers: { "content-type": "application/json", authorization: basic },
  body: JSON.stringify({ id: `task19-stress-${suffix}`, username: `stress${String(Date.now()).slice(-8)}` }),
});
const auth = await authRes.json();
assert.equal(authRes.status, 200, "stress user auth");
const token = auth.token;
const profile = (await rpc("profile_get", token)).body;
assert.equal(profile.ok, true, JSON.stringify(profile));
const userId = profile.user_id;
assert.deepEqual(profile.balances, { gold: 600, gem: 0 });

const chestCreate = await rpc("intent_create", token, { kind: "open_chest", params: { chestId: "wooden_chest" } });
assert.equal(chestCreate.body.ok, true, chestCreate.text);
const chestRequest = chestCreate.body.request_id;
const duplicateResults = await Promise.all(Array.from({ length: 8 }, () => rpc("intent_commit", token, { request_id: chestRequest })));
const duplicateOk = duplicateResults.filter((result) => result.status === 200 && result.body.ok === true);
const duplicateBusy = duplicateResults.filter((result) => result.status === 200 && result.body.ok === false);
assert.ok(duplicateOk.length >= 1, `at least one commit succeeds: ${JSON.stringify(duplicateResults.map((r) => r.status + ":" + (r.body.ok ?? r.text.slice(0, 80))))}`);
for (const result of duplicateOk) assert.deepEqual(result.body, duplicateOk[0].body, "all winning duplicate-commit responses are identical");
for (const result of duplicateBusy) assert.equal(result.body.error?.code, "intent_in_progress", "non-winning concurrent commit is honest in_progress");
const afterChest = await snapshot(userId);
const chestPlayer = afterChest.players[0];
assert.equal(Number(chestPlayer.gold), 500, "parallel duplicate open_chest debits exactly once");
const chestLedger = afterChest.ledger.filter((row) => row.request_id === chestRequest);
assert.equal(chestLedger.length, 1, "exactly one ledger row for duplicate commit request");
assert.equal(Number(chestLedger[0].delta), -100);
const chestInv = Object.fromEntries(afterChest.inventory.map((row) => [row.item_id, Number(row.qty)]));
assert.equal(chestInv.potion, 3, "chest loot potion applied once");
assert.equal(chestInv.ore, 5, "chest loot ore applied once");
console.log(`PASS stress.parallel_same_intent: 8 concurrent commits -> ${duplicateOk.length} identical ok response(s), ${duplicateBusy.length} intent_in_progress; ledger_rows=1; gold=500; potion=3 ore=5`);

const claimCreateA = await rpc("intent_create", token, { kind: "quest_claim", params: { questId: "daily-open-chest" } });
const claimCreateB = await rpc("intent_create", token, { kind: "quest_claim", params: { questId: "daily-open-chest" } });
assert.equal(claimCreateA.body.ok, true, claimCreateA.text);
assert.equal(claimCreateB.body.ok, true, claimCreateB.text);
const claimResults = await Promise.all([
  rpc("intent_commit", token, { request_id: claimCreateA.body.request_id }),
  rpc("intent_commit", token, { request_id: claimCreateB.body.request_id }),
]);
const claimOk = claimResults.filter((result) => result.status === 200 && result.body.ok === true);
const claimFailed = claimResults.filter((result) => result.status === 200 && result.body.ok === false);
assert.equal(claimOk.length, 1, `exactly one distinct claim wins: ${JSON.stringify(claimResults.map((r) => r.status + ":" + (r.body.ok ? "ok" : r.body.error?.code)))}`);
assert.equal(claimFailed.length, 1);
assert.equal(claimFailed[0].body.error?.code, "already_claimed");
const afterClaim = await snapshot(userId);
assert.equal(Number(afterClaim.players[0].gold), 530, "concurrent distinct claims credit reward exactly once");
const claimLedger = afterClaim.ledger.filter((row) => row.operation_id === "op-claim-quest-reward");
assert.equal(claimLedger.length, 1, "exactly one reward ledger row across concurrent distinct intents");
assert.equal(Number(claimLedger[0].delta), 30);
const claimedState = afterClaim.quest_state.find((row) => row.quest_id === "daily-open-chest");
assert.ok(claimedState.claimed_at !== null && Number(claimedState.progress) === 1, "quest state claimed once at progress 1");
const completedClaimIntents = afterClaim.intents.filter((row) => (row.request_id === claimCreateA.body.request_id || row.request_id === claimCreateB.body.request_id) && row.status === "completed");
assert.equal(completedClaimIntents.length, 1, "one completed claim intent, loser remains retryable pending");
console.log("PASS stress.parallel_distinct_claims: 2 concurrent distinct daily-open-chest claims -> 1 ok, 1 already_claimed; reward ledger_rows=1 delta=+30; gold=530; quest_state claimed once; 1 completed intent");
console.log("NAKAMA CONCURRENCY STRESS VERIFIED (crash-injection and database-backed multi-statement transactions remain unclaimed)");
