// Owns the proof that the core keeps its promises on this project's own data. Run: node --test src/core
// check-rpg.mjs runs these too and refuses the game when one fails.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as core from "./index.mjs";

const data = JSON.parse(readFileSync(new URL("../../content/rpg-data.json", import.meta.url), "utf8"));
const idx = core.indexData(data);
const NOW = 1_000_000;
const fresh = () => core.newSave(idx, NOW);
const first = idx.stages[0].id;
const last = idx.stages[idx.stages.length - 1].id;

function stagedUnits(save, scale) {
  return core.teamUnits(idx, save).map((u) => ({ ...u, stats: { ...u.stats, hp: u.stats.hp * scale, atk: u.stats.atk * scale } }));
}

test("the random stream replays from its seed", () => {
  const a = core.createRng(42);
  const b = core.createRng(42);
  const xs = Array.from({ length: 20 }, () => a.next());
  assert.deepEqual(xs, Array.from({ length: 20 }, () => b.next()));
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});

test("damage falls as defence rises and never reaches zero", () => {
  const d0 = core.damageFormula(100, 1, 0);
  const d1 = core.damageFormula(100, 1, 100);
  const d2 = core.damageFormula(100, 1, 10_000);
  assert.ok(d0 > d1 && d1 > d2 && d2 > 0);
  assert.equal(d1, d0 / 2);
});

test("the same battle with the same seed ends the same way", () => {
  const save = fresh();
  const a = core.fightStage(idx, save, first, 7);
  const b = core.fightStage(idx, save, first, 7);
  assert.deepEqual(a, b);
});

test("an overwhelming team wins and a hopeless one loses", () => {
  const save = fresh();
  const waves = core.stageWaves(idx, last);
  const strong = core.createBattle({ idx, allies: stagedUnits(save, 1000), waves, seed: 1 });
  strong.run();
  assert.equal(strong.won, true);
  const weak = core.createBattle({ idx, allies: stagedUnits(save, 0.001), waves, seed: 1 });
  weak.run();
  assert.equal(weak.won, false);
});

test("step() hands out events in time order and finishes with one end event", () => {
  const battle = core.startStageBattle(idx, fresh(), first, 3);
  const events = [];
  for (let i = 0; i < 10_000 && !battle.done; i++) events.push(...battle.step(1 / 60));
  assert.ok(battle.done);
  assert.ok(events.every((e, i) => i === 0 || e.t >= events[i - 1].t));
  assert.equal(events.filter((e) => e.type === "end").length, 1);
  assert.equal(events.at(-1).type, "end");
});

test("upgrade costs rise with level", () => {
  const curve = data.upgrades.heroLevel;
  for (let level = 1; level < 50; level++) assert.ok(core.upgradeCost(curve, level + 1) >= core.upgradeCost(curve, level));
});

test("the wallet refuses to go negative or take fractions", () => {
  const save = fresh();
  const [currency] = Object.keys(save.wallet);
  const before = save.wallet[currency];
  assert.equal(core.spend(save, currency, before + 1), false);
  assert.equal(save.wallet[currency], before);
  assert.throws(() => core.earn(save, currency, 1.5));
  assert.throws(() => core.earn(save, currency, -1));
});

test("pity hands out the chase item within its limit", () => {
  for (const table of idx.loot.values()) {
    if (!table.pity) continue;
    const save = fresh();
    const rng = core.createRng(99);
    let seen = false;
    for (let i = 0; i < table.pity.afterRolls; i++) {
      if (core.rollTable(idx, table.id, rng, save).some((d) => d.item === table.pity.guarantee)) seen = true;
    }
    assert.ok(seen, `table ${table.id} never paid ${table.pity.guarantee}`);
  }
});

test("a won stage pays its reward once as first clear and opens the next stage", () => {
  const save = fresh();
  const result = { stageId: first, won: true, seconds: 10 };
  const before = { ...save.wallet };
  const out = core.applyResult(idx, save, result, 5);
  assert.ok(out.firstClear);
  for (const [c, n] of Object.entries(idx.stageById.get(first).reward)) assert.ok(save.wallet[c] >= before[c] + n);
  assert.ok(save.cleared.includes(first));
  assert.equal(save.stage, idx.stages[1].id);
  assert.equal(core.applyResult(idx, save, result, 6).firstClear, null);
});

test("a lost stage pays nothing and opens nothing", () => {
  const save = fresh();
  const wallet = { ...save.wallet };
  core.applyResult(idx, save, { stageId: first, won: false, seconds: 30 }, 5);
  assert.deepEqual(save.wallet, wallet);
  assert.equal(save.stage, first);
  assert.throws(() => core.startStageBattle(idx, save, last, 1));
});

test("a save survives a round trip, refuses an edit, and falls back to its backup", () => {
  const save = fresh();
  assert.deepEqual(core.deserialize(core.serialize(save)), save);
  const env = JSON.parse(core.serialize(save));
  assert.throws(() => core.deserialize(JSON.stringify({ ...env, data: env.data.replace(`"lastSeen":${NOW}`, `"lastSeen":${NOW + 1}`) })), core.SaveError);
  assert.throws(() => core.deserialize(core.serialize({ ...save, version: save.version + 1 })), core.SaveError);
  const mem = new Map();
  const store = core.createStore({ getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v) });
  store.write(save);
  store.write({ ...save, lastSeen: NOW + 5 });
  mem.set("save", "{broken");
  const loaded = store.load();
  assert.equal(loaded.slot, "save.backup");
  assert.equal(loaded.save.lastSeen, NOW);
});

test("offline gains are capped and a clock set back pays nothing", () => {
  const save = fresh();
  core.applyResult(idx, save, { stageId: first, won: true, seconds: 10 }, 1);
  const cap = data.offline.capHours * 3600;
  assert.equal(core.offlineGains(idx, save, NOW + 100 * 3600 * 1000).seconds, cap);
  const back = core.offlineGains(idx, save, NOW - 1000);
  assert.equal(back.seconds, 0);
  core.claimOffline(idx, save, NOW - 1000);
  assert.equal(save.lastSeen, NOW);
});
