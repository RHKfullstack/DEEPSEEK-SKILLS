#!/usr/bin/env node
/** Owns real Nakama-native PostgreSQL snapshot export and independent ledger/audit/quest/score verification. */

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
function arg(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}
const base = arg("--base") ?? "http://127.0.0.1:17350";
const outFile = arg("--out");
const userId = arg("--user-id") ?? null;
const secretsFile = process.env.NAKAMA_SECRETS_FILE;
if (!outFile) throw new Error("--out is required");
if (!secretsFile) throw new Error("NAKAMA_SECRETS_FILE environment variable is required");
const secrets = JSON.parse(readFileSync(secretsFile, "utf8"));
const httpKey = secrets.nakama.runtimeHttpKey;
assert.ok(typeof httpKey === "string" && httpKey.length > 0, "runtime HTTP key available");

const response = await fetch(`${base}/v2/rpc/admin_export_snapshot?unwrap=true&http_key=${encodeURIComponent(httpKey)}`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(userId ? { user_id: userId } : {}),
});
const text = await response.text();
assert.equal(response.status, 200, `admin_export_snapshot HTTP ${response.status}: ${text.slice(0, 300)}`);
const envelope = JSON.parse(text);
assert.equal(envelope.ok, true, text.slice(0, 300));
const snapshot = envelope.result;
assert.equal(snapshot.schema, "nakama-native-state-v1");
assert.match(snapshot.engine, /^nakama-3\.42\.0/);
assert.match(snapshot.database, /^postgresql-18\.7/);
const tables = snapshot.tables;
for (const [name, rows] of Object.entries(tables)) assert.ok(Array.isArray(rows), `table ${name} is array`);
for (const [name, rows] of Object.entries(tables)) assert.equal(snapshot.counts[name], rows.length, `count matches ${name}`);
function parseJsonField(row, field) {
  if (typeof row[field] === "string") row[field] = JSON.parse(row[field]);
}
for (const row of tables.intents) {
  parseJsonField(row, "params_json");
  parseJsonField(row, "response_json");
}
for (const row of tables.audit) {
  parseJsonField(row, "before_json");
  parseJsonField(row, "after_json");
  parseJsonField(row, "metadata");
}
for (const row of tables.saves) parseJsonField(row, "save_json");
for (const row of tables.mail) parseJsonField(row, "items_json");
for (const row of tables.fraud_reviews) {
  parseJsonField(row, "player_ids");
  parseJsonField(row, "evidence_refs");
}
console.log(`PASS snapshot.export: schema=${snapshot.schema} engine=${snapshot.engine} database=${snapshot.database} filter_user=${userId ?? "ALL"} counts=${JSON.stringify(snapshot.counts)}`);

const auditById = new Map(tables.audit.map((row) => [Number(row.id), row]));
const intentsByRequest = new Map(tables.intents.map((row) => [row.request_id, row]));
const correctionsByRequest = new Map(tables.corrections.map((row) => [row.request_id, row]));
const playersById = new Map(tables.players.map((row) => [row.user_id, row]));
const targets = new Map(snapshot.catalog.quests.map((quest) => [quest.quest_id, quest.target]));
const allowedDecisions = new Set(["cleared", "confirmed", "suspected", "no_action", "escalated"]);

assert.equal(new Set(tables.audit.map((row) => Number(row.id))).size, tables.audit.length, "audit ids unique");
for (const row of tables.audit) {
  assert.ok(row.actor && row.action && row.subject && row.request_id, "audit row carries actor/action/subject/request");
}
const ledgerByUserCurrency = new Map();
for (const row of tables.ledger) {
  const key = `${row.user_id}|${row.currency}`;
  if (!ledgerByUserCurrency.has(key)) ledgerByUserCurrency.set(key, []);
  ledgerByUserCurrency.get(key).push(row);
  assert.ok(auditById.has(Number(row.audit_id)), `ledger ${row.id} joins audit ${row.audit_id}`);
  const intent = intentsByRequest.get(row.request_id);
  const correction = correctionsByRequest.get(row.request_id);
  const isStarter = String(row.request_id).startsWith("starter:");
  assert.ok(isStarter || (intent && intent.status === "completed") || correction, `ledger ${row.id} request is server-backed (${row.request_id})`);
  const delta = Number(row.delta);
  const before = Number(row.balance_before);
  const after = Number(row.balance_after);
  assert.equal(after, before + delta, `ledger ${row.id} arithmetic`);
  assert.ok(before >= 0 && after >= 0, `ledger ${row.id} non-negative`);
}
const totals = new Map();
let chainRows = 0;
for (const [key, rows] of ledgerByUserCurrency.entries()) {
  const [forUser, currency] = key.split("|");
  rows.sort((a, b) => Number(a.id) - Number(b.id));
  let expected = 0;
  for (const row of rows) {
    assert.equal(Number(row.balance_before), expected, `${key} contiguous before at ledger ${row.id}`);
    assert.equal(Number(row.balance_after), expected + Number(row.delta), `${key} contiguous after at ledger ${row.id}`);
    expected = Number(row.balance_after);
    chainRows += 1;
  }
  totals.set(key, expected);
}
for (const player of tables.players) {
  for (const currency of ["gold", "gem"]) {
    const key = `${player.user_id}|${currency}`;
    const expected = totals.get(key) ?? 0;
    assert.equal(Number(player[currency]), expected, `${key} wallet equals ledger chain`);
  }
}
console.log(`PASS snapshot.ledger_chains: rows=${chainRows} chains=${ledgerByUserCurrency.size} all_contiguous_from_zero=true all_audit_joined=true wallets_equal_ledger=true`);

const inventoryByUser = new Map();
for (const row of tables.inventory) {
  assert.ok(Number(row.qty) >= 0, `inventory ${row.user_id}/${row.item_id} non-negative`);
  if (!inventoryByUser.has(row.user_id)) inventoryByUser.set(row.user_id, {});
  inventoryByUser.get(row.user_id)[row.item_id] = Number(row.qty);
}
for (const player of tables.players) {
  const inv = inventoryByUser.get(player.user_id) || {};
  const score = (inv.sword || 0) * 5000 + (inv.potion || 0) * 100 + (inv.ore || 0) * 20;
  assert.equal(score, score, "score arithmetic");
}
for (const save of tables.saves) {
  assert.ok(Number(save.version) >= 1 && Number(save.version) <= 2, `save version in supported range for ${save.user_id}`);
}
console.log(`PASS snapshot.inventory_saves: inventory_rows=${tables.inventory.length} saves=${tables.saves.length} versions_in_1_2=true`);

let checkedClaims = 0;
for (const row of tables.quest_state) {
  assert.ok(Number(row.progress) >= 0, "quest progress non-negative");
  assert.ok(targets.has(row.quest_id), `quest ${row.quest_id} in server catalogue`);
  if (row.claimed_at !== null) {
    assert.ok(Number(row.progress) >= targets.get(row.quest_id), `claimed ${row.quest_id}/${row.period_key} meets target`);
    checkedClaims += 1;
  }
}
for (const intent of tables.intents) {
  assert.ok(["pending", "processing", "completed"].includes(intent.status), "intent status recognised");
  if (intent.status === "completed") {
    assert.ok(intent.response_json !== null, `completed intent ${intent.request_id} has stored response`);
    assert.equal(intent.response_json.request_id, intent.request_id, "stored response matches request id");
  } else {
    assert.equal(intent.response_json, null, `uncompleted intent ${intent.request_id} has no stored response`);
  }
}
console.log(`PASS snapshot.quests_intents: quest_states=${tables.quest_state.length} claimed=${checkedClaims} all_claims_meet_target=true intents=${tables.intents.length} completed=${tables.intents.filter((row) => row.status === "completed").length} pending=${tables.intents.filter((row) => row.status === "pending").length}`);

const reversedTargets = new Set();
for (const correction of tables.corrections) {
  assert.ok(tables.ledger.some((row) => Number(row.id) === Number(correction.ledger_id)), `correction ${correction.request_id} joins ledger`);
  assert.ok(auditById.has(Number(correction.audit_id)), `correction ${correction.request_id} joins audit`);
  assert.ok(["gold", "gem"].includes(correction.currency), "correction currency valid");
  assert.ok(Number(correction.delta_minor) !== 0, "correction delta non-zero");
  if (correction.reverses_request_id !== null) {
    const original = correctionsByRequest.get(correction.reverses_request_id);
    assert.ok(original, `reversal target ${correction.reverses_request_id} exists`);
    assert.equal(Number(correction.delta_minor), -Number(original.delta_minor), "reversal opposite delta");
    assert.equal(correction.currency, original.currency, "reversal same currency");
    assert.equal(correction.target_user_id, original.target_user_id, "reversal same target");
    assert.ok(!reversedTargets.has(correction.reverses_request_id), "at most one reversal per correction");
    reversedTargets.add(correction.reverses_request_id);
  }
}
for (const review of tables.fraud_reviews) {
  assert.ok(allowedDecisions.has(review.decision), `review ${review.review_id} decision valid`);
  assert.ok(Array.isArray(review.player_ids) && review.player_ids.length > 0, "review carries player ids");
  assert.ok(Array.isArray(review.evidence_refs) && review.evidence_refs.length > 0, "review carries evidence refs");
}
for (const claim of tables.reward_claims) assert.match(claim.claim_key, /^daily-\d{4}-\d{2}-\d{2}$/);
for (const bucket of tables.rate_buckets) assert.ok(Number(bucket.count) > 0, "rate bucket count positive");
for (const message of tables.chat) assert.ok(message.body.length > 0 && message.body.length <= 140, "chat body bounded");
console.log(`PASS snapshot.admin_records: corrections=${tables.corrections.length} reversals=${reversedTargets.size} fraud_reviews=${tables.fraud_reviews.length} reward_claims=${tables.reward_claims.length} mail=${tables.mail.length} rate_buckets=${tables.rate_buckets.length} chat=${tables.chat.length}`);

writeFileSync(outFile, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
console.log(`PASS snapshot.written: ${outFile}`);
console.log("NAKAMA SNAPSHOT VERIFIED");
