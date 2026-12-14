// Owns the idle RPG gate's fixture projects: one balanced two-chapter game that passes, and one
// broken copy per refusal class. Names here exist only to exercise the gate.

import { mkdirSync, writeFileSync, rmSync, readdirSync, copyFileSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const CORE_TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "templates", "core");

const u = (hp, atk, def, spd, crit = 0.05, critDmg = 1.5) => ({ hp, atk, def, spd, crit, critDmg });

export function passData() {
  return {
    schemaVersion: "1.0",
    teamSize: 4,
    timeLimit: 90,
    pacing: { factor: 2 },
    currencies: [
      { id: "gold", name: "Gold", icon: "icon_gold" },
      { id: "gems", name: "Gems", icon: "icon_gem" },
    ],
    heroes: [
      { id: "hero_knight", name: "Bram the Shieldbearer", role: "tank", art: "hero_knight", unlock: "start", base: u(260, 18, 30, 0.8), growth: { hp: 1.08, atk: 1.06, def: 1.05 }, skills: ["shield_wall"] },
      { id: "hero_archer", name: "Lia Swiftwind", role: "dps", art: "hero_archer", unlock: "start", base: u(140, 30, 10, 1.2, 0.15, 1.8), growth: { hp: 1.06, atk: 1.08, def: 1.04 }, skills: ["volley"] },
      { id: "hero_mage", name: "Orrin Emberhand", role: "dps", art: "hero_mage", unlock: "firstClear", base: u(120, 36, 8, 0.9, 0.1, 1.7), growth: { hp: 1.06, atk: 1.08, def: 1.04 }, skills: ["fireball"] },
      { id: "hero_cleric", name: "Sister Mae", role: "healer", art: "hero_cleric", unlock: "firstClear", base: u(170, 16, 14, 0.9), growth: { hp: 1.07, atk: 1.06, def: 1.05 }, skills: ["mend", "blessing"] },
    ],
    skills: [
      { id: "shield_wall", name: "Shield Wall", sound: "sfx_shield_wall", icon: "icon_shield_wall", kind: "shield", target: "allies", power: 1.2, cooldown: 8 },
      { id: "volley", name: "Volley", sound: "sfx_volley", icon: "icon_volley", kind: "damage", target: "all", power: 0.8, cooldown: 6 },
      { id: "fireball", name: "Fireball", sound: "sfx_fireball", icon: "icon_fireball", kind: "damage", target: "lowest", power: 2.6, cooldown: 7 },
      { id: "mend", name: "Mend", sound: "sfx_mend", icon: "icon_mend", kind: "heal", target: "lowest", power: 2.2, cooldown: 5 },
      { id: "blessing", name: "Blessing", sound: "sfx_blessing", icon: "icon_blessing", kind: "buff", target: "allies", stat: "atk", pct: 0.25, seconds: 5, cooldown: 12 },
      { id: "boss_slam", name: "Ground Slam", sound: "sfx_boss_slam", icon: "icon_slam", kind: "damage", target: "all", power: 1.3, cooldown: 6 },
      { id: "boss_roar", name: "Bone Roar", sound: "sfx_boss_roar", icon: "icon_roar", kind: "buff", target: "self", stat: "atk", pct: 0.3, seconds: 6, cooldown: 14 },
    ],
    enemyGrowth: { hp: 1.22, atk: 1.16, def: 1.06 },
    enemies: [
      { id: "slime_green", name: "Moss Slime", art: "slime_green", base: u(90, 10, 5, 0.8) },
      { id: "bat_cave", name: "Cave Bat", art: "bat_cave", base: u(60, 14, 2, 1.4) },
      { id: "goblin_scout", name: "Goblin Scout", art: "goblin_scout", base: u(120, 14, 10, 1.0) },
      { id: "mushroom_brute", name: "Capstool Brute", art: "mushroom_brute", base: u(200, 16, 20, 0.6) },
      { id: "skeleton_archer", name: "Bone Archer", art: "skeleton_archer", base: u(110, 20, 8, 1.1) },
      { id: "wolf_grey", name: "Ash Wolf", art: "wolf_grey", base: u(150, 18, 12, 1.2) },
      { id: "boss_slime_king", name: "The Slime King", art: "boss_slime_king", boss: true, base: u(1400, 30, 25, 0.7), skills: ["boss_slam"] },
      { id: "boss_bone_lord", name: "Lord of Bones", art: "boss_bone_lord", boss: true, base: u(2600, 40, 35, 0.8), skills: ["boss_slam", "boss_roar"] },
    ],
    chapters: [
      {
        id: "c1",
        name: "Mossbell Meadow",
        scene: "BattleArena",
        stages: [
          { id: "1-1", enemyLevel: 1, waves: [["slime_green", "slime_green"]], reward: { gold: 20 }, loot: "table_c1", targetMinutes: 0.5 },
          { id: "1-2", enemyLevel: 2, waves: [["slime_green", "bat_cave"], ["bat_cave"]], reward: { gold: 26 }, loot: "table_c1", targetMinutes: 0.5 },
          { id: "1-3", enemyLevel: 3, waves: [["goblin_scout", "bat_cave"], ["slime_green", "goblin_scout"]], reward: { gold: 33 }, loot: "table_c1", targetMinutes: 1, firstClear: { gems: 20, hero: "hero_mage" } },
          { id: "1-4", enemyLevel: 4, waves: [["goblin_scout", "goblin_scout"], ["mushroom_brute"]], reward: { gold: 42 }, loot: "table_c1", targetMinutes: 1 },
          { id: "1-5", enemyLevel: 5, waves: [["mushroom_brute", "bat_cave"], ["goblin_scout", "goblin_scout", "bat_cave"]], reward: { gold: 54 }, loot: "table_c1", targetMinutes: 1 },
          { id: "1-6", enemyLevel: 6, boss: true, waves: [["slime_green", "slime_green"], ["boss_slime_king"]], reward: { gold: 120, gems: 10 }, loot: "table_c1", targetMinutes: 2, firstClear: { gems: 50, pet: "pet_fox" } },
        ],
      },
      {
        id: "c2",
        name: "Bone Hollow",
        scene: "BattleArena",
        stages: [
          { id: "2-1", enemyLevel: 7, waves: [["skeleton_archer", "goblin_scout"], ["wolf_grey"]], reward: { gold: 70 }, loot: "table_c2", targetMinutes: 3 },
          { id: "2-2", enemyLevel: 8, waves: [["wolf_grey", "wolf_grey"], ["skeleton_archer", "skeleton_archer"]], reward: { gold: 82 }, loot: "table_c2", targetMinutes: 3, firstClear: { gems: 20, hero: "hero_cleric" } },
          { id: "2-3", enemyLevel: 9, waves: [["mushroom_brute", "skeleton_archer"], ["wolf_grey", "bat_cave", "bat_cave"]], reward: { gold: 96 }, loot: "table_c2", targetMinutes: 4 },
          { id: "2-4", enemyLevel: 10, waves: [["wolf_grey", "skeleton_archer", "goblin_scout"], ["mushroom_brute", "mushroom_brute"]], reward: { gold: 112 }, loot: "table_c2", targetMinutes: 4 },
          { id: "2-5", enemyLevel: 11, waves: [["skeleton_archer", "skeleton_archer", "wolf_grey"], ["wolf_grey", "mushroom_brute", "goblin_scout"]], reward: { gold: 130 }, loot: "table_c2", targetMinutes: 4 },
          { id: "2-6", enemyLevel: 12, boss: true, waves: [["skeleton_archer", "skeleton_archer"], ["boss_bone_lord"]], reward: { gold: 260, gems: 15 }, loot: "table_c2", targetMinutes: 6, firstClear: { gems: 80, pet: "pet_owl" } },
        ],
      },
    ],
    gear: {
      slots: ["weapon", "armor", "helm", "boots"],
      rarities: [
        { id: "common", mult: 1, weight: 70 },
        { id: "rare", mult: 1.6, weight: 25 },
        { id: "epic", mult: 2.5, weight: 5 },
      ],
      items: [
        { id: "sword_iron", slot: "weapon", name: "Iron Sword", icon: "icon_sword_iron", stats: { atk: 0.1 } },
        { id: "bow_ash", slot: "weapon", name: "Ashwood Bow", icon: "icon_bow_ash", stats: { atk: 0.12, crit: 0.03 } },
        { id: "plate_iron", slot: "armor", name: "Iron Plate", icon: "icon_plate_iron", stats: { hp: 0.12, def: 0.08 } },
        { id: "robe_silk", slot: "armor", name: "Silk Robe", icon: "icon_robe_silk", stats: { hp: 0.08, atk: 0.05 } },
        { id: "helm_iron", slot: "helm", name: "Iron Helm", icon: "icon_helm_iron", stats: { hp: 0.08, def: 0.05 } },
        { id: "hood_leather", slot: "helm", name: "Leather Hood", icon: "icon_hood_leather", stats: { atk: 0.05, crit: 0.02 } },
        { id: "boots_iron", slot: "boots", name: "Iron Boots", icon: "icon_boots_iron", stats: { def: 0.06, hp: 0.05 } },
        { id: "boots_swift", slot: "boots", name: "Swift Boots", icon: "icon_boots_swift", stats: { spd: 0.08 } },
      ],
    },
    loot: [
      {
        id: "table_c1",
        rolls: 1,
        entries: [{ none: true, weight: 40 }, { item: "sword_iron", weight: 10 }, { item: "plate_iron", weight: 10 }, { item: "helm_iron", weight: 10 }, { item: "boots_iron", weight: 10 }, { item: "hood_leather", weight: 8 }, { item: "bow_ash", weight: 2 }, { currency: "gems", amount: 3, weight: 10 }],
        pity: { afterRolls: 12, guarantee: "bow_ash" },
      },
      {
        id: "table_c2",
        rolls: 1,
        entries: [{ none: true, weight: 35 }, { item: "robe_silk", weight: 10 }, { item: "boots_swift", weight: 8 }, { item: "bow_ash", weight: 10 }, { item: "plate_iron", weight: 10 }, { item: "hood_leather", weight: 10 }, { currency: "gems", amount: 5, weight: 12 }],
        pity: { afterRolls: 15, guarantee: "boots_swift" },
      },
      {
        id: "table_chest",
        rolls: 1,
        entries: [{ item: "sword_iron", weight: 12 }, { item: "bow_ash", weight: 12 }, { item: "plate_iron", weight: 12 }, { item: "robe_silk", weight: 12 }, { item: "helm_iron", weight: 12 }, { item: "hood_leather", weight: 12 }, { item: "boots_iron", weight: 12 }, { item: "boots_swift", weight: 12 }],
      },
    ],
    pets: [
      { id: "pet_fox", name: "Ember Fox", art: "pet_fox", bonus: { atk: 0.08 } },
      { id: "pet_owl", name: "Moon Owl", art: "pet_owl", bonus: { hp: 0.1, def: 0.05 } },
    ],
    shop: { chest: { currency: "gems", price: 30, table: "table_chest" } },
    upgrades: { heroLevel: { currency: "gold", base: 10, growth: 1.15, maxLevel: 200 } },
    offline: { capHours: 8, rate: 0.5, secondsPerClear: 30 },
    quests: {
      main: [
        { id: "main_first_win", name: "First Victory", event: "stage", target: "1-1", count: 1, reward: { gold: 25 } },
        { id: "main_meadow_boss", name: "Slime King Falls", event: "boss", target: "boss_slime_king", count: 1, reward: { gems: 10 } },
        { id: "main_bone_lord", name: "Bone Lord Falls", event: "boss", target: "boss_bone_lord", count: 1, reward: { gems: 10 } },
      ],
      daily: [
        { id: "daily_wins", name: "Daily Drills", event: "wins", target: "any", count: 2, reward: { gold: 20 } },
      ],
      weekly: [
        { id: "weekly_boss", name: "Weekly Boss Hunt", event: "boss", target: "boss_slime_king", count: 1, reward: { gems: 5 } },
      ],
      achievements: [
        { id: "ach_wins", name: "Veteran", event: "wins", target: "any", count: 5, reward: { gems: 10 } },
        { id: "ach_chest", name: "Treasure Hunter", event: "chest", target: "any", count: 1, reward: { gems: 5 } },
      ],
    },
    screens: { hub: "Hub", battle: "BattleArena", heroes: "Heroes", bag: "Bag", shop: "Shop", settings: "Settings", quests: "Quest" },
    sounds: { crit: "sfx_crit", coin: "sfx_coin", levelup: "sfx_levelup", click: "sfx_click", heal: "sfx_heal", bossMusic: "music_boss" },
  };
}

export function contentFor(data) {
  const assets = [];
  const add = (id, kind) => id && !assets.some((a) => a.id === id) && assets.push({ id, kind });
  data.heroes.forEach((h) => add(h.art, "character"));
  data.enemies.forEach((e) => add(e.art, e.boss ? "boss" : "enemy"));
  data.pets.forEach((p) => add(p.art, "character"));
  data.gear.items.forEach((i) => add(i.icon, "icon"));
  data.skills.forEach((s) => add(s.icon, "icon"));
  data.currencies.forEach((c) => add(c.icon, "icon"));
  Object.entries(data.sounds ?? {}).forEach(([role, id]) => add(id, role === "bossMusic" ? "music" : "sfx"));
  data.skills.forEach((s) => add(s.sound, "sfx"));
  for (const a of assets.filter((x) => ["character", "enemy", "boss"].includes(x.kind))) {
    a.sounds = { attack: `atk_${a.id}`, voice: `vox_${a.id}` };
    Object.values(a.sounds).forEach((id) => add(id, "sfx"));
  }
  add("music_town", "music");
  add("music_battle", "music");
  const scenes = [
    { id: "Hub", kind: "town", music: "music_town" },
    { id: "BattleArena", kind: "battle", music: "music_battle", spawns: [...data.heroes.map((h) => h.art), ...data.pets.map((p) => p.art), ...data.enemies.map((e) => e.art)] },
    { id: "Heroes", kind: "menu" },
    { id: "Bag", kind: "menu" },
    { id: "Shop", kind: "menu" },
    { id: "Settings", kind: "menu" },
    { id: "Quest", kind: "menu" },
  ];
  return { schemaVersion: "1.0", game: "Idle RPG gate fixture", assets, scenes };
}

const clone = (x) => JSON.parse(JSON.stringify(x));

export const CASES = [
  { name: "pass", expectExit: 0, expectCodes: [] },
  {
    name: "fail-thin-content",
    expectExit: 1,
    expectCodes: ["P02"],
    mutate: (d) => {
      d.heroes = d.heroes.slice(0, 2);
      d.chapters[0].stages.forEach((s) => s.firstClear && delete s.firstClear.hero);
      d.chapters[1].stages.forEach((s) => s.firstClear && delete s.firstClear.hero);
      d.pets = d.pets.slice(0, 1);
      d.chapters[1].stages.forEach((s) => s.firstClear?.pet && delete s.firstClear.pet);
    },
    content: (c) => {
      const d = passData();
      const gone = new Set([...d.heroes.slice(2).map((h) => h.art), ...d.pets.slice(1).map((p) => p.art)]);
      const battle = c.scenes.find((s) => s.id === "BattleArena");
      battle.spawns = battle.spawns.filter((id) => !gone.has(id));
    },
  },
  {
    name: "fail-missing-art",
    expectExit: 1,
    expectCodes: ["P03"],
    content: (c) => {
      c.assets = c.assets.filter((a) => a.id !== "boss_bone_lord" && a.id !== "icon_fireball");
    },
  },
  {
    name: "fail-wall",
    expectExit: 1,
    expectCodes: ["P07"],
    mutate: (d) => {
      d.enemies.find((e) => e.id === "boss_slime_king").base.hp = 400000;
    },
  },
  {
    name: "fail-too-fast",
    expectExit: 1,
    expectCodes: ["P08"],
    mutate: (d) => {
      for (const e of d.enemies) e.base.hp = Math.max(1, Math.round(e.base.hp / 20));
    },
  },
  {
    name: "fail-weak-boss",
    expectExit: 1,
    expectCodes: ["P08", "P09"],
    mutate: (d) => {
      for (const e of d.enemies.filter((x) => x.boss)) e.base.hp = 160;
    },
  },
  {
    name: "fail-no-sink",
    expectExit: 1,
    expectCodes: ["P10"],
    mutate: (d) => {
      d.shop.chest.price = 100000;
    },
  },
  {
    name: "fail-broken-save",
    expectExit: 1,
    expectCodes: ["P11", "P15"],
    core: (files) => {
      files["save.mjs"] = files["save.mjs"].replace("checksum(envelope.data) !== envelope.sum", "false");
    },
  },
  {
    name: "fail-unlisted-fighter",
    expectExit: 1,
    expectCodes: ["P14"],
    content: (c) => {
      const battle = c.scenes.find((s) => s.id === "BattleArena");
      battle.spawns = battle.spawns.filter((id) => !id.startsWith("boss_"));
    },
  },
  {
    name: "fail-fake-spawn",
    expectExit: 1,
    expectCodes: ["P03"],
    content: (c) => {
      c.scenes.find((s) => s.id === "Hub").spawns = [c.assets.find((a) => a.kind === "icon").id];
    },
  },
  {
    name: "fail-silent-game",
    expectExit: 1,
    expectCodes: ["P16"],
    mutate: (d) => {
      delete d.sounds.crit;
      d.sounds.click = "icon_gold";
    },
    content: (c) => {
      delete c.scenes.find((s) => s.id === "BattleArena").music;
    },
  },
  {
    name: "fail-borrowed-voice",
    expectExit: 1,
    expectCodes: ["P16"],
    mutate: (d) => {
      delete d.skills[0].sound;
    },
    content: (c) => {
      delete c.assets.find((a) => a.kind === "enemy").sounds;
    },
  },
  {
    name: "fail-no-screens",
    expectExit: 1,
    expectCodes: ["P14"],
    mutate: (d) => {
      delete d.screens.shop;
      d.chapters[1].scene = "Bag";
    },
  },
  {
    name: "fail-quest-target",
    expectExit: 1,
    expectCodesInclude: ["P17"],
    mutate: (d) => {
      d.quests.main[0].target = "missing-stage";
    },
  },
  {
    name: "fail-quest-unending",
    expectExit: 1,
    expectCodes: ["P17"],
    mutate: (d) => {
      d.quests.main[0].count = 999999;
    },
  },
  {
    name: "fail-quest-nothing",
    expectExit: 1,
    expectCodesInclude: ["P17"],
    mutate: (d) => {
      d.quests.daily[0].reward = { gold: 0 };
    },
  },
  {
    name: "fail-quest-double-pay",
    expectExit: 1,
    expectCodesInclude: ["P17"],
    core: (files) => {
      files["quests.mjs"] = files["quests.mjs"].replace("if (slot.claimed[def.id] || progressOf(slot, def) < def.count) return null;", "if (progressOf(slot, def) < def.count) return null;");
    },
  },
  {
    name: "fail-raw-template",
    expectExit: 1,
    expectCodesInclude: ["P02", "P03", "P04"],
    replace: () => JSON.parse(readFileSync(new URL("../../templates/rpg-data.template.json", import.meta.url), "utf8")),
  },
  {
    name: "fail-template",
    expectExit: 1,
    expectCodes: ["P04"],
    mutate: (d) => {
      d.heroes[0].name = "REPLACE with the hero's name";
    },
  },
  {
    name: "fail-no-tests",
    expectExit: 1,
    expectCodes: ["P15"],
    core: (files) => {
      delete files["core.test.mjs"];
    },
  },
];

export function buildCase(root, kase) {
  const dir = join(root, kase.name);
  rmSync(dir, { recursive: true, force: true });
  const data = kase.replace ? kase.replace() : passData();
  if (kase.mutate) kase.mutate(data);
  const content = contentFor(passData());
  if (kase.content) kase.content(content);
  const write = (rel, body) => {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), body);
  };
  write("content/rpg-data.json", JSON.stringify(data, null, 2));
  write("content/game-content.json", JSON.stringify(content, null, 2));
  const files = {};
  for (const f of readdirSync(CORE_TEMPLATE)) files[f] = null;
  if (kase.core) {
    for (const f of Object.keys(files)) files[f] = readFileSync(join(CORE_TEMPLATE, f), "utf8");
    kase.core(files);
    mkdirSync(join(dir, "src", "core"), { recursive: true });
    for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, "src", "core", f), body);
  } else {
    mkdirSync(join(dir, "src", "core"), { recursive: true });
    for (const f of Object.keys(files)) copyFileSync(join(CORE_TEMPLATE, f), join(dir, "src", "core", f));
  }
  return dir;
}
