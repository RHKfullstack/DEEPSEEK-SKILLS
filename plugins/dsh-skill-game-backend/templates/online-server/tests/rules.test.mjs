/** Owns pure-rule coverage for offline income caps, save migrations and leaderboard scoring. */

import test from "node:test";
import assert from "node:assert/strict";
import {
  RuleError, SAVE_CURRENT_VERSION, calculateOfflineIncome, getDailyClaimKey,
  getShopOffer, leaderboardScore, migrateSave,
} from "../core/rules.mjs";

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;

test("offline income uses elapsed whole minutes and caps at eight hours", () => {
  const nowMs = 2_000_000_000_000;
  assert.equal(calculateOfflineIncome({ lastSeenAtMs: nowMs, nowMs }).eligible, false);
  assert.equal(calculateOfflineIncome({ lastSeenAtMs: nowMs - MINUTE_MS, nowMs }).amountMinor, 10);
  const capped = calculateOfflineIncome({ lastSeenAtMs: nowMs - 24 * HOUR_MS, nowMs });
  assert.equal(capped.capped, true);
  assert.equal(capped.minutes, 480);
  assert.equal(capped.amountMinor, 4800);
});

test("future saves are rejected and legacy saves migrate to version two", () => {
  assert.equal(SAVE_CURRENT_VERSION, 2);
  assert.throws(
    () => migrateSave({ save_version: 3, heroName: "Aria" }),
    (error) => error instanceof RuleError && error.code === "future_save_rejected",
  );
  const migrated = migrateSave({ save_version: 1, heroName: "Aria", tutorialSeen: true });
  assert.equal(migrated.save.save_version, 2);
  assert.equal(migrated.upgradedFrom, 1);
  assert.equal(migrated.save.heroName, "Aria");
  assert.deepEqual(migrated.save.questState, { tutorialStep: 0, dailyClaimKey: null });
});

test("prices, daily keys and leaderboard scores are deterministic server rules", () => {
  assert.equal(getShopOffer("ore_pack").priceMinor, 120);
  assert.throws(() => getShopOffer("free_gems"), (error) => error.code === "unknown_sku");
  assert.equal(getDailyClaimKey(Date.parse("2026-12-15T23:59:59Z")), "daily-2026-12-15");
  assert.equal(leaderboardScore([{ item_id: "sword", qty: 1 }, { item_id: "potion", qty: 3 }, { item_id: "ore", qty: 7 }]), 5440);
});
