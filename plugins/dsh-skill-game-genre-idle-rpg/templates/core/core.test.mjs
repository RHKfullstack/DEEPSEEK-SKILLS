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
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const Q_NOW = 12 * HOUR; // Thursday 1970-01-01 12:00 UTC
const qCurrency = Object.keys(fresh().wallet)[0];

function stagedUnits(save, scale) {
  return core.teamUnits(idx, save).map((u) => ({ ...u, stats: { ...u.stats, hp: u.stats.hp * scale, atk: u.stats.atk * scale } }));
}

function questFixtureIdx() {
  const copy = JSON.parse(JSON.stringify(data));
  const hero = copy.heroes.find((h) => h.unlock === "start")?.id ?? copy.heroes[0].id;
  const bossStage = idx.stages.find((st) => st.boss);
  const bossId = bossStage ? [...(bossStage.waves?.at(-1) ?? [])].reverse().find((id) => idx.enemies.get(id)?.boss) : null;
  copy.quests = {
    main: [{ id: "q_stage", name: "First stage", event: "stage", target: first, count: 1, reward: { [qCurrency]: 10 } }],
    daily: [{ id: "q_daily", name: "Daily wins", event: "wins", target: "any", count: 2, reward: { [qCurrency]: 4 } }],
    weekly: [
      bossId
        ? { id: "q_weekly", name: "Weekly boss", event: "boss", target: bossId, count: 1, reward: { [qCurrency]: 7 } }
        : { id: "q_weekly", name: "Weekly stages", event: "stage", target: first, count: 2, reward: { [qCurrency]: 7 } },
    ],
    achievements: [
      { id: "q_chest", name: "Open chests", event: "chest", target: "any", count: 2, reward: { [qCurrency]: 6 } },
      { id: "q_level", name: "Level a hero", event: "level", target: hero, count: 1, reward: { [qCurrency]: 3 } },
      { id: "q_wins", name: "Win many fights", event: "wins", target: "any", count: 25, reward: { [qCurrency]: 5 } },
    ],
  };
  return core.indexData(copy);
}

const qidx = questFixtureIdx();
const qfresh = (now = Q_NOW) => core.newSave(qidx, now);
const qstatus = (save, id, now) => core.questStatus(qidx, save, now).find((q) => q.id === id);

function walletDelta(before, after) {
  const out = {};
  for (const currency of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const change = (after[currency] ?? 0) - (before[currency] ?? 0);
    if (change !== 0) out[currency] = change;
  }
  return out;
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

test("quests: the same clock and events produce the same status and rewards", () => {
  const a = qfresh();
  const b = qfresh();
  for (const save of [a, b]) {
    core.recordQuestEvent(qidx, save, "wins", "any", 1, Q_NOW);
    core.recordQuestEvent(qidx, save, "wins", "any", 1, Q_NOW);
    core.recordQuestEvent(qidx, save, "chest", "any", 1, Q_NOW);
    core.recordQuestEvent(qidx, save, "chest", "any", 1, Q_NOW);
  }
  assert.deepEqual(core.questStatus(qidx, a, Q_NOW), core.questStatus(qidx, b, Q_NOW));
  const outA = core.claimReadyQuests(qidx, a, Q_NOW);
  const outB = core.claimReadyQuests(qidx, b, Q_NOW);
  assert.deepEqual(outA, outB);
  assert.deepEqual(outA.claimed.map((q) => q.id), ["q_daily", "q_chest"]);
  assert.deepEqual(outA.total, { [qCurrency]: 10 });
  assert.deepEqual(a.wallet, b.wallet);
  assert.deepEqual(a.quests, b.quests);
});

test("quests: progress reaches the target and a reward pays exactly once", () => {
  const save = qfresh();
  const def = qidx.questDefs.find((q) => q.id === "q_daily");
  const before = { ...save.wallet };
  for (let i = 0; i < def.count + 5; i++) core.recordQuestEvent(qidx, save, "wins", "any", 1, Q_NOW);
  const ready = qstatus(save, "q_daily", Q_NOW);
  assert.equal(ready.progress, def.count);
  assert.equal(ready.completed, true);
  assert.equal(ready.claimable, true);
  assert.equal(ready.claimed, false);
  assert.deepEqual(save.wallet, before);
  const reward = core.claimQuest(qidx, save, "q_daily", Q_NOW);
  assert.deepEqual(reward, def.reward);
  assert.deepEqual(walletDelta(before, save.wallet), reward);
  const after = { ...save.wallet };
  assert.equal(core.claimQuest(qidx, save, "q_daily", Q_NOW), null);
  assert.equal(core.claimQuest(qidx, save, "missing_quest", Q_NOW), null);
  assert.deepEqual(save.wallet, after);
  const claimed = qstatus(save, "q_daily", Q_NOW);
  assert.equal(claimed.progress, def.count);
  assert.equal(claimed.completed, true);
  assert.equal(claimed.claimed, true);
  assert.equal(claimed.claimable, false);
});

test("quests: daily resets on the next UTC day, weekly holds until Monday, permanent groups never reset", () => {
  const thursday = Q_NOW;
  const friday = thursday + DAY;
  const sunday = thursday + 3 * DAY;
  const monday = thursday + 4 * DAY;
  assert.deepEqual(core.questPeriodKeys(thursday), { daily: 0, weekly: 0 });
  assert.deepEqual(core.questPeriodKeys(friday), { daily: 1, weekly: 0 });
  assert.deepEqual(core.questPeriodKeys(sunday), { daily: 3, weekly: 0 });
  assert.deepEqual(core.questPeriodKeys(monday), { daily: 4, weekly: 1 });
  const save = qfresh(thursday);
  core.recordQuestEvent(qidx, save, "stage", first, 1, thursday);
  assert.ok(core.claimQuest(qidx, save, "q_stage", thursday));
  core.recordQuestEvent(qidx, save, "chest", "any", 1, thursday);
  core.recordQuestEvent(qidx, save, "wins", "any", 2, thursday);
  assert.ok(core.claimQuest(qidx, save, "q_daily", thursday));
  const weekly = qidx.questDefs.find((q) => q.id === "q_weekly");
  for (let i = 0; i < weekly.count; i++) core.recordQuestEvent(qidx, save, weekly.event, weekly.target, 1, thursday);
  assert.ok(core.claimQuest(qidx, save, "q_weekly", thursday));

  core.questStatus(qidx, save, friday);
  assert.equal(save.quests.daily.key, 1);
  assert.deepEqual(save.quests.daily.progress, {});
  assert.deepEqual(save.quests.daily.claimed, {});
  assert.equal(qstatus(save, "q_daily", friday).progress, 0);
  assert.equal(qstatus(save, "q_daily", friday).claimable, false);
  assert.equal(save.quests.weekly.key, 0);
  assert.equal(qstatus(save, "q_weekly", friday).progress, weekly.count);
  assert.equal(qstatus(save, "q_weekly", friday).claimed, true);
  assert.equal(qstatus(save, "q_stage", friday).claimed, true);
  assert.equal(qstatus(save, "q_chest", friday).progress, 1);
  assert.equal(qstatus(save, "q_chest", friday).claimed, false);

  core.questStatus(qidx, save, monday);
  assert.equal(save.quests.daily.key, 4);
  assert.equal(save.quests.weekly.key, 1);
  assert.deepEqual(save.quests.weekly.progress, {});
  assert.deepEqual(save.quests.weekly.claimed, {});
  assert.equal(qstatus(save, "q_weekly", monday).progress, 0);
  assert.equal(qstatus(save, "q_weekly", monday).claimable, false);
  assert.equal(qstatus(save, "q_stage", monday).claimed, true);
  assert.equal(qstatus(save, "q_chest", monday).progress, 1);
  assert.equal(qstatus(save, "q_chest", monday).claimed, false);
});

test("quests: a clock set back pays nothing and never rolls progress, claims or period keys back", () => {
  const earlier = Q_NOW;
  const later = 4 * DAY + Q_NOW;
  const save = qfresh(later);
  core.recordQuestEvent(qidx, save, "wins", "any", 2, later);
  assert.ok(core.claimQuest(qidx, save, "q_daily", later));
  const weekly = qidx.questDefs.find((q) => q.id === "q_weekly");
  for (let i = 0; i < weekly.count; i++) core.recordQuestEvent(qidx, save, weekly.event, weekly.target, 1, later);
  assert.ok(core.claimQuest(qidx, save, "q_weekly", later));
  const before = { ...save.wallet };
  const snapshot = JSON.parse(JSON.stringify({ daily: save.quests.daily, weekly: save.quests.weekly }));
  core.syncQuests(qidx, save, earlier);
  assert.deepEqual({ daily: save.quests.daily, weekly: save.quests.weekly }, snapshot);
  assert.equal(core.claimQuest(qidx, save, "q_daily", earlier), null);
  assert.equal(core.claimQuest(qidx, save, "q_weekly", earlier), null);
  assert.deepEqual(save.wallet, before);
  assert.deepEqual({ daily: save.quests.daily, weekly: save.quests.weekly }, snapshot);

  const pending = qfresh(later);
  core.recordQuestEvent(qidx, pending, "wins", "any", 2, later);
  const pendingBefore = { ...pending.wallet };
  const back = qstatus(pending, "q_daily", earlier);
  assert.equal(back.progress, 2);
  assert.equal(back.completed, true);
  assert.equal(back.claimed, false);
  assert.equal(back.claimable, false);
  assert.deepEqual(core.claimReadyQuests(qidx, pending, earlier), { claimed: [], total: {} });
  assert.equal(core.claimQuest(qidx, pending, "q_daily", earlier), null);
  assert.deepEqual(pending.wallet, pendingBefore);
  assert.equal(pending.quests.daily.key, Math.floor(later / DAY));
  assert.ok(core.claimQuest(qidx, pending, "q_daily", later));
});

test("quests: a save round trip keeps quest progress and claims", () => {
  const save = qfresh(Q_NOW);
  core.recordQuestEvent(qidx, save, "wins", "any", 2, Q_NOW);
  core.claimQuest(qidx, save, "q_daily", Q_NOW);
  const back = core.deserialize(core.serialize(save));
  assert.deepEqual(back.quests, save.quests);
  assert.deepEqual(back, save);
  assert.equal(qstatus(back, "q_daily", Q_NOW).claimed, true);
});

test("quests: a v1 save migrates to v2 with wallet and progress intact and empty quest state", () => {
  const current = qfresh(NOW);
  core.earn(current, qCurrency, 42);
  current.cleared.push(first);
  const heroId = current.team[0];
  current.heroes[heroId].level = 3;
  const old = { ...current, version: 1 };
  delete old.quests;
  const text = JSON.stringify({ v: 1, sum: core.checksum(JSON.stringify(old)), data: JSON.stringify(old) });
  const migrated = core.deserialize(text);
  assert.equal(core.SAVE_VERSION, 2);
  assert.equal(migrated.version, 2);
  for (const [key, value] of Object.entries(old)) if (key !== "version") assert.deepEqual(migrated[key], value);
  assert.deepEqual(migrated.quests, core.newQuestState(old.lastSeen || 0));
  assert.deepEqual(migrated.quests, {
    main: { progress: {}, claimed: {} },
    daily: { key: Math.floor(NOW / DAY), progress: {}, claimed: {} },
    weekly: { key: Math.floor((Math.floor(NOW / DAY) + 3) / 7), progress: {}, claimed: {} },
    achievements: { progress: {}, claimed: {} },
  });
});

test("quests: won stages, bosses, chests and level-ups record only on success and never auto-claim", () => {
  const save = qfresh(Q_NOW);
  const before = { ...save.wallet };
  const win = core.applyResult(qidx, save, { stageId: first, won: true, seconds: 10 }, 5, Q_NOW);
  const stage = qidx.stageById.get(first);
  const expected = (stage.reward?.[qCurrency] ?? 0) + (stage.firstClear?.[qCurrency] ?? 0)
    + win.drops.filter((d) => d.currency === qCurrency).reduce((n, d) => n + d.amount, 0);
  assert.ok(win.firstClear);
  assert.equal(walletDelta(before, save.wallet)[qCurrency] ?? 0, expected);
  const main = qstatus(save, "q_stage", Q_NOW);
  assert.equal(main.progress, 1);
  assert.equal(main.completed, true);
  assert.equal(main.claimable, true);
  assert.equal(main.claimed, false);
  assert.equal(qstatus(save, "q_daily", Q_NOW).progress, 1);
  assert.equal(qstatus(save, "q_daily", Q_NOW).claimed, false);
  core.applyResult(qidx, save, { stageId: first, won: false, seconds: 5 }, 6, Q_NOW);
  assert.equal(qstatus(save, "q_daily", Q_NOW).progress, 1);

  const bossStage = qidx.stages.find((st) => st.boss);
  if (bossStage) {
    const bossSave = qfresh(Q_NOW);
    core.applyResult(qidx, bossSave, { stageId: bossStage.id, won: true, seconds: 10 }, 7, Q_NOW);
    const weekly = qidx.questDefs.find((q) => q.id === "q_weekly");
    if (weekly.event === "boss") assert.equal(qstatus(bossSave, "q_weekly", Q_NOW).progress, 1);
  }

  const chestSave = qfresh(Q_NOW);
  assert.equal(core.buyChest(qidx, chestSave, 123, Q_NOW), null);
  assert.equal(qstatus(chestSave, "q_chest", Q_NOW).progress, 0);
  const chest = qidx.data.shop.chest;
  core.earn(chestSave, chest.currency, chest.price);
  assert.ok(Array.isArray(core.buyChest(qidx, chestSave, 123, Q_NOW)));
  assert.equal(qstatus(chestSave, "q_chest", Q_NOW).progress, 1);

  const levelSave = qfresh(Q_NOW);
  const heroId = qidx.questDefs.find((q) => q.id === "q_level").target;
  assert.equal(core.levelUpHero(qidx, levelSave, heroId, Q_NOW), false);
  assert.equal(qstatus(levelSave, "q_level", Q_NOW).progress, 0);
  const cost = core.heroLevelCost(qidx, levelSave, heroId);
  assert.ok(cost);
  core.earn(levelSave, cost.currency, cost.amount);
  assert.equal(core.levelUpHero(qidx, levelSave, heroId, Q_NOW), true);
  assert.equal(levelSave.heroes[heroId].level, 2);
  assert.equal(qstatus(levelSave, "q_level", Q_NOW).progress, 1);

  const defaultSave = qfresh(NOW);
  core.applyResult(qidx, defaultSave, { stageId: first, won: true, seconds: 1 }, 9);
  assert.equal(qstatus(defaultSave, "q_stage", NOW).progress, 1);
});

test("quests: indexData and recordQuestEvent refuse duplicate ids and unknown events or targets", () => {
  const badData = (mutate) => {
    const copy = JSON.parse(JSON.stringify(data));
    mutate(copy.quests);
    return copy;
  };
  assert.throws(() => core.indexData(badData((q) => { q.daily[0].id = q.main[0].id; })), /duplicate quest id/);
  assert.throws(() => core.indexData(badData((q) => { q.main[0].event = "mystery"; })), /unknown event/);
  assert.throws(() => core.indexData(badData((q) => { q.main[0].target = "missing-stage"; })), /unknown stage target/);
  assert.throws(() => core.indexData(badData((q) => { q.daily[0].target = "not-any"; })), /unknown wins target/);
  assert.throws(() => core.indexData(badData((q) => { q.weekly[0].target = "missing-boss"; })), /unknown boss target/);
  assert.throws(() => core.recordQuestEvent(qidx, qfresh(), "mystery", "any", 1, Q_NOW), /unknown quest event/);
  assert.throws(() => core.recordQuestEvent(qidx, qfresh(), "stage", "missing-stage", 1, Q_NOW), /unknown stage target/);
});

test("quests: malformed rewards are rejected at load and claim preflights before paying anything", () => {
  const badData = (mutate) => {
    const copy = JSON.parse(JSON.stringify(data));
    mutate(copy.quests);
    return copy;
  };
  assert.throws(() => core.indexData(badData((q) => { q.daily[0].reward = { gold: 5, bogus: 1 }; })), /unknown currency "bogus"/);
  assert.throws(() => core.indexData(badData((q) => { q.daily[0].reward = { gold: 0 }; })), /whole number >= 1/);
  assert.throws(() => core.indexData(badData((q) => { q.daily[0].count = 0; })), /whole count >= 1/);
  const save = qfresh(Q_NOW);
  core.recordQuestEvent(qidx, save, "stage", first, 1, Q_NOW);
  const broken = {
    ...qidx,
    questDefs: qidx.questDefs.map((q) => (q.id === "q_stage" ? { ...q, reward: { gold: 5, bogus: 1 } } : q)),
    questById: new Map(qidx.questDefs.map((q) => [q.id, q.id === "q_stage" ? { ...q, reward: { gold: 5, bogus: 1 } } : q])),
  };
  const before = { ...save.wallet };
  assert.throws(() => core.claimQuest(broken, save, "q_stage", Q_NOW), /unknown currency "bogus"/);
  assert.deepEqual(save.wallet, before);
  assert.equal(save.quests.main.claimed.q_stage, undefined);
});
