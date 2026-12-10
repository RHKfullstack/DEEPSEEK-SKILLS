// Owns the gate's fixture projects: one complete pack and one mutation per refusal class.
// The pictures are synthetic, painted here with seeded noise so the gate has real bytes to judge;
// they exist only to exercise the gate and never ship in a game.

import { mkdirSync, writeFileSync, copyFileSync, readFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { encodePng } from "../lib/png.mjs";
import { buildPrompt } from "../check-art.mjs";

const KEY = [255, 0, 255];

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w, h, rgba = [0, 0, 0, 0]) {
  const data = Buffer.alloc(w * h * 4);
  for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
  return { width: w, height: h, data };
}

function put(c, x, y, rgb, a = 255) {
  if (x < 0 || y < 0 || x >= c.width || y >= c.height) return;
  const o = (y * c.width + x) * 4;
  c.data[o] = rgb[0];
  c.data[o + 1] = rgb[1];
  c.data[o + 2] = rgb[2];
  c.data[o + 3] = a;
}

const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

/** A shaded, noisy ellipse with a dark rim: light from the upper left. */
function blob(c, cx, cy, rx, ry, rgb, r, flat = false) {
  for (let y = Math.floor(cy - ry - 2); y <= cy + ry + 2; y++) {
    for (let x = Math.floor(cx - rx - 2); x <= cx + rx + 2; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d > 1.08) continue;
      if (flat) {
        put(c, x, y, rgb);
        continue;
      }
      if (d > 0.9) {
        put(c, x, y, [40, 28, 30]);
        continue;
      }
      const light = 1.25 - 0.45 * (dx + dy + 1) / 2 - 0.25 * d;
      const n = (r() - 0.5) * 26;
      put(c, x, y, rgb.map((v) => clamp(v * light + n)));
    }
  }
}

function figure(w, h, body, head, accent, seed) {
  const c = canvas(w, h);
  const r = rng(seed);
  blob(c, w * 0.5, h * 0.7, w * 0.3, h * 0.24, body, r);
  blob(c, w * 0.5, h * 0.36, w * 0.36, h * 0.27, head, r);
  blob(c, w * 0.38, h * 0.38, w * 0.05, h * 0.06, [25, 25, 35], r);
  blob(c, w * 0.62, h * 0.38, w * 0.05, h * 0.06, [25, 25, 35], r);
  blob(c, w * 0.5, h * 0.17, w * 0.3, h * 0.08, accent, r);
  blob(c, w * 0.78, h * 0.66, w * 0.07, h * 0.16, accent, r);
  return c;
}

function sky(w, h, top, bottom, seed) {
  const c = canvas(w, h, [0, 0, 0, 255]);
  const r = rng(seed);
  for (let y = 0; y < h; y++) {
    const t = y / (h - 1);
    for (let x = 0; x < w; x++) {
      const n = (r() - 0.5) * 18;
      put(c, x, y, top.map((v, i) => clamp(v + (bottom[i] - v) * t + n)));
    }
  }
  for (let k = 0; k < 9; k++) blob(c, r() * w, r() * h * 0.5, 60 + r() * 90, 18 + r() * 20, [245, 235, 250], r);
  for (let k = 0; k < 7; k++) blob(c, r() * w, h * 0.55 + r() * h * 0.3, 90 + r() * 120, 40 + r() * 40, [70 + k * 20, 120 + k * 8, 90 + k * 12], r);
  return c;
}

function band(w, h, base, seed, bumps) {
  const c = canvas(w, h);
  const r = rng(seed);
  const alt = [base[2], base[0], base[1]];
  const heights = [];
  for (let x = 0; x < w; x++) heights.push(h * 0.45 + Math.sin(x / bumps) * h * 0.12 + Math.sin(x / (bumps * 0.37)) * h * 0.05);
  for (let x = 0; x < w; x++) {
    const mix = 0.5 + 0.5 * Math.sin(x / (bumps * 1.7));
    for (let y = Math.floor(heights[x]); y < h; y++) {
      const t = (y - heights[x]) / (h - heights[x]);
      const n = (r() - 0.5) * 30;
      put(c, x, y, base.map((v, i) => clamp((v * (1 - mix * 0.5) + alt[i] * mix * 0.5) * (1.15 - 0.5 * t) + n)));
    }
  }
  const accents = [[242, 193, 78], [231, 111, 81], [79, 157, 105], [58, 134, 255], [247, 237, 226]];
  for (let k = 0; k < 60; k++) blob(c, r() * w, h * 0.55 + r() * h * 0.4, 6 + r() * 14, 5 + r() * 10, accents[k % accents.length], r);
  return c;
}

function uiFrame(w, h, radius, base, seed, rounded = true) {
  const c = canvas(w, h);
  const r = rng(seed);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = Math.max(radius - x, 0, x - (w - 1 - radius));
      const dy = Math.max(radius - y, 0, y - (h - 1 - radius));
      if (rounded && dx * dx + dy * dy > radius * radius) continue;
      const edge = Math.min(x, y, w - 1 - x, h - 1 - y) < 5;
      put(c, x, y, edge ? [43, 29, 58] : base.map((v) => clamp(v * (1.2 - (0.5 * y) / h) + (r() - 0.5) * 26)));
    }
  }
  return c;
}

function addUi(dir, doc, rounded) {
  writeImage(join(dir, "public/assets/ui/ui_panel.png"), uiFrame(256, 192, 28, [120, 80, 160], 77, rounded));
  writeFile(join(dir, "tools/make-ui.mjs"), "// Owns the nine-slice panel frame: a rounded, shaded box rendered at build time.\n");
  doc.assets.push({ id: "ui_panel", kind: "ui", description: "a violet nine-slice panel with a dark plum border and rounded corners", source: "procedural", generator: "tools/make-ui.mjs", file: "public/assets/ui/ui_panel.png" });
}

const MAKE_AUDIO = join(dirname(fileURLToPath(import.meta.url)), "..", "make-audio.mjs");

/** Renders sounds with the shipped synth, from a project copy of it, and lists them in the first scene. */
function addAudio(dir, doc, { silent = false, unplayed = false } = {}) {
  copyFileSync(MAKE_AUDIO, join(dir, "tools/make-audio.mjs"));
  const sounds = [
    { id: "sfx_hit", kind: "sfx", args: ["--sfx", "hit"], ext: "wav", description: "a short punchy thud with a dull crunch when a blow lands" },
    { id: "music_battle", kind: "music", args: ["--music", "battle", "--bars", "8"], ext: "ogg", description: "a driving minor-key battle loop with bass, pulse lead and steady drums" },
  ];
  for (const s of sounds) {
    const out = `public/audio/${s.id}.wav`;
    const formats = s.ext === "wav" ? "wav" : s.ext;
    const command = `node tools/make-audio.mjs ${s.args.join(" ")} --out ${out} --formats ${formats}`;
    const run = spawnSync(process.execPath, [join(dir, "tools/make-audio.mjs"), ...s.args, "--out", join(dir, out), "--formats", formats], { encoding: "utf8" });
    if (run.status !== 0) throw new Error(`make-audio failed: ${run.stderr}`);
    const file = out.replace(/wav$/, s.ext);
    doc.assets.push({ id: s.id, kind: s.kind, description: s.description, source: "procedural", generator: "tools/make-audio.mjs", command, file });
  }
  if (silent) {
    const wav = readFileSync(join(dir, "public/audio/sfx_hit.wav"));
    wav.fill(0, 44);
    writeFileSync(join(dir, "public/audio/sfx_hit.wav"), wav);
  }
  doc.scenes[0].music = "music_battle";
  if (!unplayed) doc.scenes[0].sfx = ["sfx_hit"];
}

function onKey(c) {
  const out = canvas(c.width, c.height, [...KEY, 255]);
  for (let i = 0; i < c.width * c.height; i++) {
    const a = c.data[i * 4 + 3] / 255;
    for (let ch = 0; ch < 3; ch++) out.data[i * 4 + ch] = clamp(c.data[i * 4 + ch] * a + KEY[ch] * (1 - a));
  }
  return out;
}

const BIBLE = {
  stylePrefix:
    "Hand-painted 2D mobile idle RPG art, soft cel shading with painterly texture, cute chibi proportions, warm saturated fantasy palette, clean readable silhouettes",
  palette: ["#2b1d3a", "#f2c14e", "#4f9d69", "#e76f51", "#3a86ff", "#f7ede2"],
  proportions: "chibi, head about 40% of total height, 2.5 heads tall, short rounded limbs",
  outline: "clean dark plum 3 px outline on every silhouette, no outline on backgrounds",
  lighting: "warm key light from upper left, soft cool rim light from the right",
  negative: "text, letters, watermark, signature, frame, border, extra limbs, blurry, photorealism",
  keyColor: "#ff00ff",
};

const SPRITES = [
  { id: "hero_knight", kind: "character", w: 160, h: 200, body: [58, 110, 200], head: [250, 214, 180], accent: [242, 193, 78], description: "a young knight in sky-blue plate armour with a golden crest, round cheeks, holding a short sword" },
  { id: "hero_mage", kind: "character", w: 160, h: 200, body: [120, 70, 170], head: [245, 210, 175], accent: [79, 157, 105], description: "a cheerful apprentice mage in a violet robe with a green scarf, carrying an oak staff with a glowing tip" },
  { id: "slime_green", kind: "enemy", w: 180, h: 160, body: [79, 175, 105], head: [120, 210, 140], accent: [40, 90, 60], description: "a wobbling green forest slime with a leaf stuck on its head and a mischievous grin" },
  { id: "golem_boss", kind: "boss", w: 260, h: 300, body: [120, 110, 100], head: [150, 140, 125], accent: [231, 111, 81], description: "a mossy stone golem boss with glowing orange runes on its chest and boulder fists" },
  { id: "villager_baker", kind: "npc", w: 150, h: 190, body: [230, 220, 200], head: [240, 205, 170], accent: [190, 120, 60], description: "a plump village baker in a flour-dusted apron and tall white hat, carrying a basket of bread" },
  { id: "villager_smith", kind: "npc", w: 150, h: 190, body: [90, 70, 60], head: [215, 170, 130], accent: [60, 60, 70], description: "a broad-shouldered blacksmith with a leather apron, soot on the cheeks and a hammer on the belt" },
  { id: "lantern_prop", kind: "prop", w: 96, h: 140, body: [242, 193, 78], head: [255, 230, 150], accent: [60, 45, 40], description: "a hanging iron street lantern with a warm candle flame behind amber glass" },
];

const WORLD = [
  { id: "arena_sky", kind: "background", make: (s) => sky(1280, 720, [90, 140, 220], [250, 200, 150], s), description: "a late-afternoon sky over a colosseum, warm orange horizon fading into soft blue clouds" },
  { id: "arena_stands", kind: "layer", make: (s) => band(1280, 400, [150, 110, 90], s, 70), description: "curved stone arena stands packed with a cheering crowd and hanging red banners" },
  { id: "arena_floor", kind: "layer", make: (s) => band(1280, 300, [200, 170, 120], s, 160), description: "sandy arena floor with scattered pebbles, footprints and a painted centre ring" },
  { id: "city_sky", kind: "background", make: (s) => sky(1280, 720, [120, 170, 230], [230, 240, 250], s), description: "a bright morning sky above a hillside town with drifting cotton clouds and distant birds" },
  { id: "city_houses", kind: "layer", make: (s) => band(1280, 420, [200, 120, 90], s, 55), description: "a row of timber-framed houses with red tile roofs, flower boxes and smoking chimneys" },
  { id: "city_street", kind: "layer", make: (s) => band(1280, 260, [170, 160, 150], s, 200), description: "a cobblestone market street with puddles, crates and a stone fountain" },
];

function asset(id, kind, description, file, extra = {}) {
  const a = { id, kind, description, source: "generated", model: "gemini-3.1-flash-image", raw: `art/raw/${id}.png`, file, ...extra };
  a.prompt = buildPrompt(BIBLE, a);
  return a;
}

const MAIN_JS = `// Owns the battle scene's composition: every texture comes from the content inventory.
import content from "../content/game-content.json";

export function buildBattle(scene) {
  for (const id of ["arena_sky", "arena_stands", "arena_floor"]) scene.add.image(640, 360, id);
  const bar = scene.add.rectangle(120, 40, 200, 14, 0xe76f51);
  return { bar, content };
}
`;

function writeFile(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

function writeImage(path, img) {
  writeFile(path, encodePng(img.width, img.height, img.data));
}

/** Build the complete pack. Returns its content document for mutation. */
function buildPass(dir) {
  const assets = [];
  SPRITES.forEach((s, i) => {
    const img = figure(s.w, s.h, s.body, s.head, s.accent, 100 + i);
    const file = `public/assets/${s.kind}/${s.id}.png`;
    writeImage(join(dir, file), img);
    writeImage(join(dir, `art/raw/${s.id}.png`), onKey(img));
    assets.push(asset(s.id, s.kind, s.description, file));
  });
  WORLD.forEach((wd, i) => {
    const img = wd.make(200 + i);
    const file = `public/assets/world/${wd.id}.png`;
    writeImage(join(dir, file), img);
    writeImage(join(dir, `art/raw/${wd.id}.png`), wd.kind === "layer" ? onKey(img) : img);
    const a = asset(wd.id, wd.kind, wd.description, file);
    assets.push(a);
  });
  // a procedural fx sprite is allowed, with its generator committed
  const spark = canvas(64, 64);
  const r = rng(9);
  blob(spark, 32, 32, 26, 26, [255, 220, 120], r);
  writeImage(join(dir, "public/assets/fx/spark_fx.png"), spark);
  writeFile(join(dir, "tools/make-spark.mjs"), "// Owns the spark particle texture: a soft radial dot rendered at build time.\n");
  assets.push({ id: "spark_fx", kind: "fx", description: "a soft golden spark used for hit sparks, torch embers and level-up bursts", source: "procedural", generator: "tools/make-spark.mjs", file: "public/assets/fx/spark_fx.png" });

  const doc = {
    schemaVersion: "1.0",
    game: "Mossbell Guard",
    artBible: BIBLE,
    generator: { tool: "generate_image", provider: "evomap", model: "gemini-3.1-flash-image" },
    assets,
    scenes: [
      {
        id: "BattleArena",
        kind: "battle",
        description: "the party fights waves in a sunlit colosseum while the crowd cheers and banners sway",
        layers: ["arena_sky", "arena_stands", "arena_floor"],
        actors: ["hero_knight", "hero_mage", "slime_green", "golem_boss"],
        ambient: [
          { id: "crowd_bob", kind: "tween", targets: ["arena_stands"], note: "the stands bob 3 px on a staggered loop like a cheering crowd" },
          { id: "sky_drift", kind: "parallax", targets: ["arena_sky", "arena_stands", "arena_floor"], note: "the camera drifts slowly so each layer slides at its own depth" },
          { id: "embers", kind: "particles", targets: ["spark_fx"], note: "golden embers rise from the arena torches and fade out" },
          { id: "breathe", kind: "tween", targets: ["hero_knight", "hero_mage", "slime_green", "golem_boss"], note: "every fighter breathes with a yoyo scale on a different phase" },
        ],
        minAnimated: 6,
      },
      {
        id: "CityHub",
        kind: "city",
        description: "a busy hillside market town where villagers walk their routes and chimneys smoke",
        layers: ["city_sky", "city_houses", "city_street"],
        actors: ["villager_baker", "villager_smith", "hero_knight", "lantern_prop"],
        ambient: [
          { id: "walkers", kind: "path", targets: ["villager_baker", "villager_smith"], note: "villagers walk back and forth along the street, flipping at each end and bobbing per step" },
          { id: "lantern_sway", kind: "tween", targets: ["lantern_prop"], note: "the lantern swings a few degrees on its hook" },
          { id: "chimney_smoke", kind: "particles", targets: ["spark_fx"], note: "soft particles drift up from the chimneys and fade" },
        ],
        minAnimated: 5,
      },
    ],
    codeWaivers: [{ file: "src/battle.js", line: 6, reason: "health bar fill is a tinted rectangle inside the ui frame art" }],
  };
  writeFile(join(dir, "src/battle.js"), MAIN_JS);
  writeFile(join(dir, "index.html"), '<!doctype html><html><head><meta charset="utf-8"><title>Mossbell Guard</title></head><body><script type="module" src="/src/battle.js"></script></body></html>\n');
  return doc;
}

function saveDoc(dir, doc) {
  writeFile(join(dir, "content/game-content.json"), JSON.stringify(doc, null, 2) + "\n");
}

function find(doc, id) {
  return doc.assets.find((a) => a.id === id);
}

/** Each case: a name, the mutation, the exit code and the exact refusal codes the gate must report. */
export const CASES = [
  { name: "pass", expectExit: 0, expectCodes: [], mutate: () => {} },
  {
    name: "fail-flat-art",
    expectExit: 1,
    expectCodes: ["A07", "A12"],
    mutate: (dir, doc) => {
      const flat = canvas(160, 200);
      blob(flat, 80, 100, 70, 90, [230, 60, 60], rng(1), true);
      writeImage(join(dir, find(doc, "hero_knight").file), flat);
      writeFile(join(dir, "src/hero.js"), "// Owns the hero sprite.\nexport const hero = (s) => s.add.circle(100, 100, 40, 0xff0000);\n");
    },
  },
  {
    name: "fail-style-drift",
    expectExit: 1,
    expectCodes: ["A05"],
    mutate: (dir, doc) => {
      const a = find(doc, "slime_green");
      a.prompt = `cute slime monster, ${a.description}, flat ${BIBLE.keyColor} background`;
    },
  },
  {
    name: "fail-dead-world",
    expectExit: 1,
    expectCodes: ["A10", "A11"],
    mutate: (dir, doc) => {
      const sc = doc.scenes[0];
      sc.layers = ["arena_sky"];
      sc.ambient = [sc.ambient[3]];
      sc.minAnimated = 1;
    },
  },
  {
    name: "pass-spawned-boss",
    expectExit: 0,
    expectCodes: [],
    mutate: (dir, doc) => {
      const sc = doc.scenes[0];
      sc.actors = sc.actors.filter((id) => id !== "golem_boss");
      sc.spawns = ["golem_boss"];
    },
  },
  {
    name: "fail-bad-spawn",
    expectExit: 1,
    expectCodes: ["A10"],
    mutate: (dir, doc) => {
      doc.scenes[0].spawns = ["arena_floor", "no_such_asset"];
    },
  },
  {
    name: "pass-ui-frame",
    expectExit: 0,
    expectCodes: [],
    mutate: (dir, doc) => addUi(dir, doc, true),
  },
  {
    name: "fail-ui-rectangle",
    expectExit: 1,
    expectCodes: ["A07"],
    mutate: (dir, doc) => addUi(dir, doc, false),
  },
  {
    name: "pass-audio",
    expectExit: 0,
    expectCodes: [],
    mutate: (dir, doc) => addAudio(dir, doc),
  },
  {
    name: "fail-silent-audio",
    expectExit: 1,
    expectCodes: ["A13"],
    mutate: (dir, doc) => addAudio(dir, doc, { silent: true }),
  },
  {
    name: "fail-unplayed-sound",
    expectExit: 1,
    expectCodes: ["A11"],
    mutate: (dir, doc) => addAudio(dir, doc, { unplayed: true }),
  },
  {
    name: "fail-reused-unkeyed",
    expectExit: 1,
    expectCodes: ["A07", "A08", "A09"],
    mutate: (dir, doc) => {
      copyFileSync(join(dir, find(doc, "golem_boss").file), join(dir, find(doc, "slime_green").file));
      const smith = find(doc, "villager_smith");
      copyFileSync(join(dir, smith.raw), join(dir, smith.file));
    },
  },
  {
    name: "fail-stale-waiver",
    expectExit: 1,
    expectCodes: ["A12"],
    mutate: (dir, doc) => {
      doc.codeWaivers.push({ file: "src/battle.js", line: 2, reason: "left over from an earlier draft of the battle scene" });
    },
  },
  {
    name: "fail-template",
    expectExit: 1,
    expectCodesInclude: ["A02", "A03", "A06"],
    mutate: (dir, doc, templatePath) => {
      return JSON.parse(readFileSync(templatePath, "utf8"));
    },
  },
];

export function buildCase(root, kase, templatePath) {
  const dir = join(root, kase.name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let doc = buildPass(dir);
  const replaced = kase.mutate(dir, doc, templatePath);
  if (replaced) doc = replaced;
  saveDoc(dir, doc);
  return dir;
}
