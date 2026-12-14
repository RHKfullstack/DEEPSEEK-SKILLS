/** Owns table-backed tests for fraud review validation, idempotent recording, conflict refusal and list filters. */

import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createReferenceAccount, makeTempDir } from "./ops-test-helpers.mjs";
import { FraudReviewError, listFraudReviews, normalizeFraudReviewInput, recordFraudReview } from "../../ops/fraud-review.mjs";

const NOW_MS = Date.parse("2026-12-15T02:00:00.000Z");
const REVIEWED_AT = "2026-12-15T01:30:00.000Z";

function makeReview(accountId, overrides = {}) {
  return {
    review_id: "fr-test-0001",
    signal: "value_spike",
    player_ids: [accountId, "acc-synthetic-peer"],
    evidence_refs: ["ledger:currency_mutations:42", "audit:a-77"],
    reviewed_at: REVIEWED_AT,
    reviewer: "ops-reviewer",
    decision: "no_action",
    note: "Synthetic drill review: values matched expected test grant.",
    ...overrides,
  };
}

function assertFraudError(fn, code) {
  assert.throws(fn, (error) => error instanceof FraudReviewError && error.code === code);
}

test("fraud review records immutably, replays identically and refuses conflicting reuse", () => {
  const { dbPath, account } = createReferenceAccount("fraud-review", NOW_MS);
  const review = makeReview(account.account_id);
  const recorded = recordFraudReview({ dbPath, input: review, nowMs: NOW_MS });
  assert.equal(recorded.status, "recorded");
  assert.equal(recorded.duplicate, false);
  assert.deepEqual(recorded.writes, { fraud_reviews: 1 });
  assert.deepEqual(recorded.review.player_ids, review.player_ids);
  assert.equal(recorded.review.reviewed_at, REVIEWED_AT);
  const duplicate = recordFraudReview({ dbPath, input: review, nowMs: NOW_MS });
  assert.equal(duplicate.status, "already_recorded");
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.writes, { fraud_reviews: 0 });
  assertFraudError(
    () => recordFraudReview({ dbPath, input: { ...review, note: "Different note under the same review id." }, nowMs: NOW_MS }),
    "review_id_conflict",
  );
  const second = recordFraudReview({
    dbPath,
    input: makeReview(account.account_id, {
      review_id: "fr-test-0002", signal: "grant_anomaly", decision: "rollback_grant",
      player_ids: ["acc-synthetic-peer"], reviewer: "ops-lead",
      note: "Synthetic drill review: route to signed correction ticket.",
    }),
    nowMs: NOW_MS + 60_000,
  });
  assert.equal(second.status, "recorded");
  const all = listFraudReviews({ dbPath });
  assert.equal(all.count, 2);
  assert.deepEqual(all.reviews.map((entry) => entry.review_id), ["fr-test-0001", "fr-test-0002"]);
  assert.equal(listFraudReviews({ dbPath, filters: { signal: "value_spike" } }).count, 1);
  assert.equal(listFraudReviews({ dbPath, filters: { decision: "rollback_grant" } }).count, 1);
  assert.equal(listFraudReviews({ dbPath, filters: { playerId: account.account_id } }).count, 1);
  assert.equal(listFraudReviews({ dbPath, filters: { playerId: "acc-not-present" } }).count, 0);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(Number(db.prepare("SELECT COUNT(*) AS count FROM fraud_reviews").get().count), 2);
  } finally {
    db.close();
  }
});

test("fraud review validation rejects invalid decisions, missing evidence, duplicates and extra fields", () => {
  const { dbPath, account } = createReferenceAccount("fraud-invalid", NOW_MS);
  const base = makeReview(account.account_id);
  assertFraudError(() => normalizeFraudReviewInput({ ...base, decision: "auto_ban" }, NOW_MS), "invalid_decision");
  assertFraudError(() => normalizeFraudReviewInput({ ...base, evidence_refs: [] }, NOW_MS), "invalid_evidence_refs");
  assertFraudError(() => normalizeFraudReviewInput({ ...base, evidence_refs: ["a", "a"] }, NOW_MS), "invalid_evidence_refs");
  assertFraudError(() => normalizeFraudReviewInput({ ...base, player_ids: ["bad id with spaces"] }, NOW_MS), "invalid_player_ids");
  assertFraudError(() => normalizeFraudReviewInput({ ...base, note: "tiny" }, NOW_MS), "invalid_note");
  assertFraudError(() => normalizeFraudReviewInput({ ...base, auto_ban: true }, NOW_MS), "review_field_not_allowed");
  assertFraudError(() => normalizeFraudReviewInput({ ...base, reviewed_at: "not-a-date" }, NOW_MS), "invalid_reviewed_at");
  const generated = normalizeFraudReviewInput({ ...base, review_id: undefined }, NOW_MS);
  assert.match(generated.review_id, /^fr-[0-9a-f-]{36}$/);
  assertFraudError(() => recordFraudReview({ dbPath, input: { ...base, decision: "auto_ban" }, nowMs: NOW_MS }), "invalid_decision");
  assert.equal(listFraudReviews({ dbPath }).count, 0);
  const emptyDir = makeTempDir("fraud-no-schema");
  const emptyDb = `${emptyDir}/plain.sqlite`;
  const raw = new DatabaseSync(emptyDb);
  raw.exec("CREATE TABLE unrelated (id INTEGER PRIMARY KEY)");
  raw.close();
  assertFraudError(() => recordFraudReview({ dbPath: emptyDb, input: base, nowMs: NOW_MS }), "schema_outdated");
  assertFraudError(() => listFraudReviews({ dbPath: emptyDb }), "schema_outdated");
});
