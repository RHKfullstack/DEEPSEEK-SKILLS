#!/usr/bin/env node
// Owns the idle RPG gate: content minimums, every id and art reference, number sanity, the core's
// contract and tests, and a scripted player who plays the whole progression on the project's own
// core to prove there is no wall, no skip, a boss that feels like one, and a sink for every currency.
//
// Usage: node check-rpg.mjs --root <project> [--data content/rpg-data.json]
//          [--content content/game-content.json] [--core src/core/index.mjs] [--seed 7] [--json]
// Exit: 0 pass, 1 findings, 2 usage error.

import { readFileSync, existsSync, readdirSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MIN = { heroes: 4, roles: 3, enemies: 6, chapters: 2, stagesPerChapter: 5, slots: 4, itemsPerSlot: 2, rarities: 3, pets: 2, currencies: 2 };
const SCREENS = ["hub", "battle", "heroes", "bag", "shop", "settings"];
const ART_KINDS = { hero: ["character"], enemy: ["enemy"], boss: ["boss"], pet: ["character", "npc", "prop"], item: ["icon"], skill: ["icon", "fx"], currency: ["icon"] };
const BATTLE_SCENE_KINDS = ["battle", "arena"];
const SOUND_ROLES = ["crit", "coin", "levelup", "click", "heal"]; // what all fighters share; blows, voices and skills have their own
const CORE_EXPORTS = ["indexData", "newSave", "fightStage", "applyResult", "levelUpHero", "heroLevelCost", "autoEquip", "buyChest", "teamUnits", "teamPower", "offlineGains", "claimOffline", "serialize", "deserialize", "createStore", "createBattle", "startStageBattle"];
const MAX_ATTEMPTS_PER_STAGE = 400;
const BUDGET_FACTOR = 3;
const DEFAULT_PACING_FACTOR = 2;
const BOSS_DURATION_RATIO = 1.5;
const MIN_SPENT_SHARE = 0.25;
const TEMPLATE_MARK = /\bREPLACE\b/;

function parseArgs(argv) {
  const a = { root: null, data: "content/rpg-data.json", content: "content/game-content.json", core: "src/core/index.mjs", seed: 7, json: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--json") a.json = true;
    else if (["--root", "--data", "--content", "--core"].includes(k)) a[k.slice(2)] = argv[++i];
    else if (k === "--seed") a.seed = Number(argv[++i]);
    else return { error: `unknown argument ${k}` };
  }
  if (!a.root) return { error: "--root <project> is required" };
  return a;
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const isInt = (v) => Number.isInteger(v);
const median = (xs) => {
  const s = [...xs].sort((x, y) => x - y);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

function checkContent(d, inventory, fail) {
  const heroes = d.heroes ?? [];
  const enemies = d.enemies ?? [];
  const chapters = d.chapters ?? [];
  const bosses = enemies.filter((e) => e.boss);
  const normals = enemies.filter((e) => !e.boss);
  if (heroes.length < MIN.heroes) fail("P02", "heroes", `${heroes.length} hero(es); an idle RPG needs at least ${MIN.heroes} to build a team from`);
  if (!heroes.some((h) => h.unlock === "start")) fail("P02", "heroes", 'no hero has unlock "start"');
  const roles = new Set(heroes.map((h) => h.role));
  if (roles.size < MIN.roles) fail("P02", "heroes", `${roles.size} role(s); at least ${MIN.roles} of tank, dps, healer, support so team building is a decision`);
  heroes.forEach((h) => (h.skills ?? []).length || fail("P02", `heroes[${h.id}]`, "has no skill - an auto-battler shows its heroes through their skills"));
  if (normals.length < MIN.enemies) fail("P02", "enemies", `${normals.length} normal enemy type(s); at least ${MIN.enemies}`);
  if (chapters.length < MIN.chapters) fail("P02", "chapters", `${chapters.length} chapter(s); at least ${MIN.chapters}`);
  if (bosses.length < chapters.length) fail("P02", "enemies", `${bosses.length} boss(es) for ${chapters.length} chapter(s); every chapter ends on its own boss`);
  for (const ch of chapters) {
    const stages = ch.stages ?? [];
    if (stages.length < MIN.stagesPerChapter) fail("P02", `chapters[${ch.id}]`, `${stages.length} stage(s); at least ${MIN.stagesPerChapter}`);
    const last = stages[stages.length - 1];
    const bossIds = new Set(bosses.map((b) => b.id));
    if (!last || !last.boss || !(last.waves ?? []).at(-1)?.some((id) => bossIds.has(id))) fail("P02", `chapters[${ch.id}]`, "the last stage must be marked boss: true and have a boss in its last wave");
  }
  const slots = d.gear?.slots ?? [];
  const items = d.gear?.items ?? [];
  if (slots.length < MIN.slots) fail("P02", "gear.slots", `${slots.length} slot(s); at least ${MIN.slots}`);
  for (const s of slots) {
    const n = items.filter((i) => i.slot === s).length;
    if (n < MIN.itemsPerSlot) fail("P02", `gear.items`, `slot "${s}" has ${n} item(s); at least ${MIN.itemsPerSlot}`);
  }
  if ((d.gear?.rarities ?? []).length < MIN.rarities) fail("P02", "gear.rarities", `at least ${MIN.rarities} rarities`);
  if ((d.pets ?? []).length < MIN.pets) fail("P02", "pets", `at least ${MIN.pets}`);
  if ((d.currencies ?? []).length < MIN.currencies) fail("P02", "currencies", `at least ${MIN.currencies}: a soft currency and a premium one`);
  if (!d.shop?.chest) fail("P02", "shop.chest", "missing - the premium currency needs a sink");
  if (!d.offline) fail("P02", "offline", "missing - idle income is the genre");

  // references to art: every visible thing has a generated asset of the right kind
  const art = (id, kinds, where) => {
    const a = inventory.get(id);
    if (!id) fail("P03", where, "no art id");
    else if (!a) fail("P03", where, `art "${id}" is not in content/game-content.json - generate it with game-art-pipeline`);
    else if (!kinds.includes(a.kind)) fail("P03", where, `art "${id}" is a ${a.kind}; expected ${kinds.join(" or ")}`);
  };
  heroes.forEach((h) => art(h.art, ART_KINDS.hero, `heroes[${h.id}].art`));
  enemies.forEach((e) => art(e.art, e.boss ? ART_KINDS.boss : ART_KINDS.enemy, `enemies[${e.id}].art`));
  (d.pets ?? []).forEach((p) => art(p.art, ART_KINDS.pet, `pets[${p.id}].art`));
  items.forEach((i) => art(i.icon, ART_KINDS.item, `gear.items[${i.id}].icon`));
  (d.skills ?? []).forEach((s) => art(s.icon, ART_KINDS.skill, `skills[${s.id}].icon`));
  (d.currencies ?? []).forEach((c) => art(c.icon, ART_KINDS.currency, `currencies[${c.id}].icon`));
}

function checkNumbers(d, fail) {
  const pos = (v, where) => isNum(v) && v > 0 || fail("P05", where, `must be a number > 0, got ${JSON.stringify(v)}`);
  const unitStats = (b, where) => {
    if (!b) return fail("P05", where, "missing base stats");
    ["hp", "atk", "def"].forEach((k) => (isNum(b[k]) && b[k] >= (k === "def" ? 0 : 1)) || fail("P05", `${where}.${k}`, "must be a number (hp, atk >= 1; def >= 0)"));
    (isNum(b.spd) && b.spd >= 0.2 && b.spd <= 5) || fail("P05", `${where}.spd`, "attacks per second, 0.2 to 5");
    (isNum(b.crit) && b.crit >= 0 && b.crit <= 1) || fail("P05", `${where}.crit`, "a chance from 0 to 1");
    (isNum(b.critDmg) && b.critDmg >= 1) || fail("P05", `${where}.critDmg`, "a multiplier >= 1");
  };
  const growth = (g, where) => g && Object.entries(g).forEach(([k, v]) => (isNum(v) && v >= 1 && v <= 2) || fail("P05", `${where}.${k}`, "per-level multiplier from 1 to 2"));
  (d.heroes ?? []).forEach((h) => (unitStats(h.base, `heroes[${h.id}].base`), growth(h.growth, `heroes[${h.id}].growth`)));
  (d.enemies ?? []).forEach((e) => unitStats(e.base, `enemies[${e.id}].base`));
  growth(d.enemyGrowth, "enemyGrowth");
  (d.skills ?? []).forEach((s) => {
    pos(s.cooldown, `skills[${s.id}].cooldown`);
    if (s.kind === "buff") (pos(s.pct, `skills[${s.id}].pct`), pos(s.seconds, `skills[${s.id}].seconds`));
    else pos(s.power, `skills[${s.id}].power`);
    ["damage", "heal", "shield", "buff"].includes(s.kind) || fail("P05", `skills[${s.id}].kind`, "damage, heal, shield or buff");
  });
  let lastLevel = 0;
  for (const ch of d.chapters ?? []) {
    for (const st of ch.stages ?? []) {
      const w = `stages[${st.id}]`;
      (isInt(st.enemyLevel) && st.enemyLevel >= lastLevel && st.enemyLevel >= 1) || fail("P05", `${w}.enemyLevel`, `a whole number >= 1 that never falls (previous ${lastLevel})`);
      lastLevel = isInt(st.enemyLevel) ? st.enemyLevel : lastLevel;
      pos(st.targetMinutes, `${w}.targetMinutes`);
      Object.entries(st.reward ?? {}).forEach(([c, n]) => (isInt(n) && n > 0) || fail("P05", `${w}.reward.${c}`, "a whole number > 0"));
      if (!st.reward || !Object.keys(st.reward).length) fail("P05", `${w}.reward`, "every stage pays something");
    }
  }
  (d.gear?.rarities ?? []).forEach((r) => (isNum(r.mult) && r.mult >= 1 && isNum(r.weight) && r.weight > 0) || fail("P05", `gear.rarities[${r.id}]`, "mult >= 1 and weight > 0"));
  for (const t of d.loot ?? []) {
    (t.entries ?? []).forEach((e, i) => (isNum(e.weight) && e.weight > 0) || fail("P05", `loot[${t.id}].entries[${i}].weight`, "> 0"));
    (t.entries ?? []).forEach((e, i) => e.currency && !(isInt(e.amount) && e.amount > 0) && fail("P05", `loot[${t.id}].entries[${i}].amount`, "a whole number > 0"));
    if (t.pity && !(isInt(t.pity.afterRolls) && t.pity.afterRolls >= 2 && (t.entries ?? []).some((e) => e.item === t.pity.guarantee))) fail("P05", `loot[${t.id}].pity`, "afterRolls a whole number >= 2 and guarantee an item in the table");
  }
  const hl = d.upgrades?.heroLevel;
  if (!hl || !(isNum(hl.base) && hl.base > 0 && isNum(hl.growth) && hl.growth > 1 && isInt(hl.maxLevel) && hl.maxLevel >= 10)) fail("P05", "upgrades.heroLevel", "base > 0, growth > 1, maxLevel a whole number >= 10, currency");
  const o = d.offline;
  if (o && !(isNum(o.capHours) && o.capHours > 0 && o.capHours <= 24 && isNum(o.rate) && o.rate > 0 && o.rate <= 1 && isNum(o.secondsPerClear) && o.secondsPerClear > 0)) fail("P05", "offline", "capHours 0-24, rate 0-1, secondsPerClear > 0");
  const c = d.shop?.chest;
  if (c && !(isInt(c.price) && c.price > 0)) fail("P05", "shop.chest.price", "a whole number > 0");
  if (d.pacing?.factor !== undefined && !(isNum(d.pacing.factor) && d.pacing.factor >= 1.1 && d.pacing.factor <= 3)) fail("P05", "pacing.factor", "1.1 to 3");
}

function checkScreens(d, scenes, fail) {
  const s = d.screens ?? {};
  for (const role of SCREENS) {
    if (typeof s[role] !== "string") fail("P14", `screens.${role}`, `name the scene that is the ${role} screen`);
    else if (!scenes.has(s[role])) fail("P14", `screens.${role}`, `scene "${s[role]}" is not in content/game-content.json`);
  }
  for (const ch of d.chapters ?? []) {
    const sc = scenes.get(ch.scene);
    if (!sc) fail("P14", `chapters[${ch.id}].scene`, `"${ch.scene}" is not a scene in content/game-content.json`);
    else if (!BATTLE_SCENE_KINDS.includes(sc.kind)) fail("P14", `chapters[${ch.id}].scene`, `"${ch.scene}" is a ${sc.kind} scene; a chapter is fought in a battle or arena scene`);
  }
}

/** Every fighter the data can put in a chapter scene is listed there, and spawns list nothing else. */
function checkSpawns(d, scenes, fail) {
  const enemyArt = new Map((d.enemies ?? []).map((e) => [e.id, e.art]));
  const fighters = [...(d.heroes ?? []).map((h) => h.art), ...(d.pets ?? []).map((p) => p.art)];
  const dataArt = new Set([...fighters, ...enemyArt.values()]);
  for (const sc of scenes.values()) {
    for (const id of sc.spawns ?? []) {
      if (!dataArt.has(id)) fail("P03", `scenes[${sc.id}].spawns`, `"${id}" is not the art of a hero, enemy or pet in the data - spawns list only what the game data puts on screen`);
    }
  }
  for (const ch of d.chapters ?? []) {
    const sc = scenes.get(ch.scene);
    if (!sc) continue;
    const shown = new Set([...(sc.actors ?? []), ...(sc.spawns ?? [])]);
    const need = new Set(fighters);
    for (const st of ch.stages ?? []) for (const wave of st.waves ?? []) for (const id of wave) if (enemyArt.get(id)) need.add(enemyArt.get(id));
    const missing = [...need].filter((a) => a && !shown.has(a));
    if (missing.length) fail("P14", `scenes[${sc.id}]`, `chapter ${ch.id} is fought here and puts ${missing.join(", ")} on screen - list them in the scene's actors or spawns`);
  }
}

/** Every battle beat and button has a sound, and the hub and every fight scene have music. */
function checkSounds(d, inventory, scenes, fail) {
  const sounds = d.sounds ?? {};
  for (const role of SOUND_ROLES) {
    const a = inventory.get(sounds[role]);
    if (!sounds[role]) fail("P16", `sounds.${role}`, "name the sfx asset played for it");
    else if (!a || a.kind !== "sfx") fail("P16", `sounds.${role}`, `"${sounds[role]}" is not an sfx asset in content/game-content.json`);
  }
  const fighters = [...(d.heroes ?? []).map((x) => ["heroes", x]), ...(d.enemies ?? []).map((x) => ["enemies", x])];
  for (const [list, f] of fighters) {
    if (!inventory.has(f.art)) continue; // P03 says so already
    const has = inventory.get(f.art).sounds ?? {};
    for (const what of ["attack", "voice"]) if (inventory.get(has[what])?.kind !== "sfx") fail("P16", `${list}[${f.id}]`, `its picture "${f.art}" names no sounds.${what} in content/game-content.json - every fighter strikes and cries out with a sound of its own`);
  }
  for (const s of d.skills ?? []) if (inventory.get(s.sound)?.kind !== "sfx") fail("P16", `skills[${s.id}].sound`, "name the sfx asset made for this skill");
  if (sounds.bossMusic !== undefined && inventory.get(sounds.bossMusic)?.kind !== "music") fail("P16", "sounds.bossMusic", `"${sounds.bossMusic}" is not a music asset`);
  const needMusic = new Set([d.screens?.hub, d.screens?.battle, ...(d.chapters ?? []).map((c) => c.scene).filter((id) => BATTLE_SCENE_KINDS.includes(scenes.get(id)?.kind))].filter(Boolean));
  for (const id of needMusic) {
    const sc = scenes.get(id);
    if (sc && !sc.music) fail("P16", `scenes[${id}].music`, "the hub and every fight scene play music");
  }
}

function runCoreTests(coreDir, fail) {
  const tests = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir)) {
      const p = join(dir, e);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.test\.m?js$/.test(e)) tests.push(p);
    }
  };
  walk(coreDir);
  if (!tests.length) return fail("P15", coreDir, "no *.test.mjs next to the core - copy core.test.mjs from the skill's templates");
  const run = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...tests], { encoding: "utf8", cwd: coreDir });
  if (run.status !== 0) {
    const failing = (run.stdout || "").split(/\r?\n/).filter((l) => /^not ok/.test(l.trim())).slice(0, 5).join(" | ");
    fail("P15", coreDir, `node --test exit ${run.status}: ${failing || (run.stderr || "").trim().slice(0, 200)}`);
  }
  return tests.length;
}

/** The scripted player: spend everything, fight the current stage, farm the best cleared one on a loss. */
function simulate(core, data, seed) {
  const idx = core.indexData(data);
  const save = core.newSave(idx, 0);
  let s = seed;
  let clock = 0;
  const totalTarget = idx.stages.reduce((n, st) => n + st.targetMinutes, 0) * 60;
  const budget = totalTarget * BUDGET_FACTOR;
  const rows = [];
  let upgrades = 0;
  const spendAll = () => {
    while (core.buyChest(idx, save, s++)) upgrades++;
    core.autoEquip(idx, save);
    for (;;) {
      const options = save.team.map((id) => ({ id, cost: core.heroLevelCost(idx, save, id) })).filter((o) => o.cost);
      options.sort((x, y) => x.cost.amount - y.cost.amount);
      if (!options.length || !core.levelUpHero(idx, save, options[0].id)) break;
      upgrades++;
    }
  };
  for (const stage of idx.stages) {
    let attempts = 0;
    for (;;) {
      spendAll();
      const r = core.fightStage(idx, save, stage.id, s++);
      core.applyResult(idx, save, r, s++);
      clock += r.seconds;
      attempts++;
      if (r.won) {
        const power = core.teamPower(core.teamUnits(idx, save).map((u) => u.stats));
        rows.push({ stage: stage.id, chapter: stage.chapter, boss: !!stage.boss, attempts, battleSeconds: r.seconds, minutes: Math.round((clock / 60) * 10) / 10, upgrades, power });
        break;
      }
      if (attempts >= MAX_ATTEMPTS_PER_STAGE || clock > budget) return { rows, stuck: { stage: stage.id, attempts, minutes: Math.round(clock / 60) }, save, idx };
      const farm = save.cleared.at(-1);
      if (farm) {
        const f = core.fightStage(idx, save, farm, s++);
        core.applyResult(idx, save, f, s++);
        clock += f.seconds;
      }
    }
  }
  return { rows, stuck: null, save, idx };
}

function judgeSim(sim, data, fail) {
  const { rows, stuck, save, idx } = sim;
  if (stuck) fail("P07", `stages[${stuck.stage}]`, `the scripted player could not clear it after ${stuck.attempts} attempts and ${stuck.minutes} min of play - a wall; lower the enemy level, raise rewards, or slow the cost curve`);
  const factor = data.pacing?.factor ?? DEFAULT_PACING_FACTOR;
  let cumTarget = 0;
  for (const st of idx.stages) {
    cumTarget += st.targetMinutes;
    const row = rows.find((r) => r.stage === st.id);
    if (!row || !st.boss) continue;
    if (row.minutes < cumTarget / factor || row.minutes > cumTarget * factor) {
      fail("P08", `chapters[${st.chapter}]`, `boss ${st.id} cleared at ${row.minutes} min; the design says ${Math.round(cumTarget * 10) / 10} min (x${factor} window) - ${row.minutes < cumTarget / factor ? "too fast, nothing to decide" : "too slow, a grind"}`);
    }
    const normal = rows.filter((r) => r.chapter === st.chapter && !r.boss).map((r) => r.battleSeconds);
    const med = median(normal);
    if (med > 0 && row.battleSeconds < med * BOSS_DURATION_RATIO) fail("P09", `stages[${st.id}]`, `the boss fight lasted ${row.battleSeconds} s against ${med} s for a normal stage; a boss lasts at least x${BOSS_DURATION_RATIO}`);
  }
  for (const c of idx.currencies) {
    const earned = save.totals.earned[c] ?? 0;
    const spent = save.totals.spent[c] ?? 0;
    if (earned > 0 && spent < earned * MIN_SPENT_SHARE) fail("P10", `currencies[${c}]`, `earned ${earned}, spent ${spent} over the whole run - a currency with no real sink`);
    if (save.wallet[c] < 0) fail("P10", `currencies[${c}]`, "went negative");
  }
}

function probeSave(core, sim, fail) {
  const { save, idx } = sim;
  try {
    const text = core.serialize(save);
    const back = core.deserialize(text);
    if (JSON.stringify(back) !== JSON.stringify(save)) fail("P11", "save", "serialize then deserialize does not return the same save");
    const env = JSON.parse(text);
    const purse = idx.data.currencies[0].id; // whatever this game calls its money
    const tampered = JSON.stringify({ ...env, data: env.data.replace(new RegExp(`"${purse}":(\\d)`), (m, d) => `"${purse}":${(Number(d) + 1) % 10}`) });
    let refused = false;
    try {
      core.deserialize(tampered);
    } catch {
      refused = true;
    }
    if (!refused) fail("P11", "save", "an edited save was accepted - the checksum is not checked");
    let futureRefused = false;
    try {
      core.deserialize(core.serialize({ ...save, version: save.version + 1 }));
    } catch {
      futureRefused = true;
    }
    if (!futureRefused) fail("P11", "save", "a save from a newer build was loaded - it must be refused, not guessed at");
    const mem = new Map();
    const storage = { getItem: (k) => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)) };
    const store = core.createStore(storage, "save");
    store.write(save);
    store.write({ ...save, lastSeen: save.lastSeen + 1 });
    mem.set("save", mem.get("save").slice(0, 20));
    const loaded = store.load();
    if (!loaded.save || loaded.slot !== "save.backup") fail("P11", "save", "a corrupted main slot did not fall back to the backup slot");
  } catch (e) {
    fail("P11", "save", `the save round trip threw: ${e.message}`);
  }
  try {
    const capHours = idx.data.offline.capHours;
    const base = { ...JSON.parse(JSON.stringify(save)), lastSeen: 1_000_000 };
    const g = core.offlineGains(idx, base, base.lastSeen + 100 * 3600 * 1000);
    if (g.seconds !== Math.floor(capHours * 3600)) fail("P12", "offline", `100 h away paid ${g.seconds} s; the cap is ${capHours} h`);
    if (!Object.values(g.rewards).some((n) => n > 0)) fail("P12", "offline", "a long absence paid nothing");
    const back = core.offlineGains(idx, base, base.lastSeen - 3600 * 1000);
    if (back.seconds !== 0 || Object.values(back.rewards).some((n) => n > 0)) fail("P12", "offline", "a clock set back paid gains");
    core.claimOffline(idx, base, base.lastSeen - 3600 * 1000);
    if (base.lastSeen !== 1_000_000) fail("P12", "offline", "a clock set back moved lastSeen backwards - the next claim pays twice");
  } catch (e) {
    fail("P12", "offline", `the offline check threw: ${e.message}`);
  }
}

export async function checkRpg(opts) {
  const findings = [];
  const fail = (code, where, msg) => findings.push({ code, where, msg });
  const root = resolve(opts.root);
  const dataPath = resolve(root, opts.data);
  if (!existsSync(dataPath)) return { usage: `${opts.data} not found under ${root}` };
  let data;
  try {
    data = JSON.parse(readFileSync(dataPath, "utf8"));
  } catch (e) {
    fail("P01", opts.data, `not JSON: ${e.message}`);
    return { findings, summary: {} };
  }
  const raw = readFileSync(dataPath, "utf8");
  if (TEMPLATE_MARK.test(raw)) fail("P04", opts.data, "still holds REPLACE values from the template");
  const contentPath = resolve(root, opts.content);
  const content = existsSync(contentPath) ? JSON.parse(readFileSync(contentPath, "utf8")) : { assets: [], scenes: [] };
  if (!existsSync(contentPath)) fail("P03", opts.content, "missing - the art inventory comes first (game-art-pipeline)");
  const inventory = new Map((content.assets ?? []).map((a) => [a.id, a]));
  const scenes = new Map((content.scenes ?? []).map((s) => [s.id, s]));
  checkContent(data, inventory, fail);
  checkNumbers(data, fail);
  checkScreens(data, scenes, fail);
  checkSpawns(data, scenes, fail);
  checkSounds(data, inventory, scenes, fail);

  const corePath = resolve(root, opts.core);
  let core = null;
  if (!existsSync(corePath)) fail("P06", opts.core, "the game core is missing - copy templates/core into src/core");
  else {
    try {
      core = await import(pathToFileURL(corePath).href);
      const missing = CORE_EXPORTS.filter((k) => typeof core[k] !== "function");
      if (missing.length) {
        fail("P06", opts.core, `missing exports: ${missing.join(", ")}`);
        core = null;
      }
    } catch (e) {
      fail("P06", opts.core, `does not load: ${e.message}`);
      core = null;
    }
    runCoreTests(dirname(corePath), fail);
  }
  const summary = { heroes: (data.heroes ?? []).length, stages: (data.chapters ?? []).reduce((n, c) => n + (c.stages ?? []).length, 0) };
  const blocking = findings.some((f) => ["P01", "P02", "P03", "P04", "P05", "P06"].includes(f.code));
  if (core && !blocking) {
    try {
      core.indexData(data);
      const sim = simulate(core, data, opts.seed);
      const again = simulate(core, data, opts.seed);
      if (JSON.stringify(sim.rows) !== JSON.stringify(again.rows)) fail("P13", "core", "two runs with the same seed differ - Math.random or Date.now inside the core");
      judgeSim(sim, data, fail);
      probeSave(core, sim, fail);
      summary.simMinutes = sim.rows.at(-1)?.minutes ?? null;
      summary.rows = sim.rows;
      summary.stuck = sim.stuck;
    } catch (e) {
      fail("P10", "core", `the core threw during the simulated run: ${e.message}`);
    }
  }
  const out = join(root, ".work", "game-rpg");
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "sim-report.json"), JSON.stringify({ summary, findings }, null, 2));
  return { findings, summary, out };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.error) {
    console.error(`usage error: ${args.error}`);
    process.exit(2);
  }
  const res = await checkRpg(args);
  if (res.usage) {
    console.error(`usage error: ${res.usage}`);
    process.exit(2);
  }
  if (args.json) console.log(JSON.stringify(res, null, 2));
  else {
    for (const r of res.summary.rows ?? []) if (r.boss) console.log(`BOSS ${r.stage.padEnd(6)} chapter=${r.chapter} cleared at ${r.minutes} min, attempts=${r.attempts}, fight=${r.battleSeconds} s, power=${r.power}`);
    for (const f of res.findings) console.log(`FAIL ${f.code} ${f.where}: ${f.msg}`);
    console.log(`CHECK-RPG heroes=${res.summary.heroes} stages=${res.summary.stages} simMinutes=${res.summary.simMinutes ?? "-"} findings=${res.findings.length} -> ${res.findings.length ? "FAIL" : "PASS"}`);
  }
  process.exit(res.findings.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
