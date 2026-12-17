// Owns the gate's fixture projects: one complete pack and one mutation per refusal class.
// The pictures are synthetic, painted here with seeded noise so the gate has real bytes to judge;
// they exist only to exercise the gate and never ship in a game.

import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { crc32 } from "node:zlib";
import { decodePng, encodePng } from "../lib/png.mjs";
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

function addUi(dir, doc, rounded, knots = false) {
  const frame = uiFrame(256, 192, 28, [120, 80, 160], 77, rounded);
  if (knots) for (let k = 0; k < 5; k++) blob(frame, 70 + k * 30, 80 + (k % 2) * 30, 14, 10, k % 2 ? [20, 12, 24] : [244, 232, 210], rng(k + 1));
  writeImage(join(dir, "public/assets/ui/ui_panel.png"), frame);
  writeFile(join(dir, "tools/make-ui.mjs"), "// Owns the nine-slice panel frame: a rounded, shaded box rendered at build time.\n");
  doc.assets.push({ id: "ui_panel", kind: "ui", description: "a violet nine-slice panel with a dark plum border and rounded corners", source: "procedural", generator: "tools/make-ui.mjs", file: "public/assets/ui/ui_panel.png" });
}

const SOUND = join(dirname(fileURLToPath(import.meta.url)), "..", "sound");

/** A small sound design: one two-part loop and the sounds of the fighters. */
function soundDesign(people) {
  const tune = "A4:1 C5:1 E5:1 D5:1 | C5:1 A4:1 G4:2", back = "E5:1 D5:1 C5:1 A4:1 | G4:1 A4:1 C5:2", band = (notes) => ({ bars: 4, chords: "Am | F | C | G", parts: [{ play: "flute", notes, repeat: 2 }, { play: "marimba", as: "broken" }, { play: "bass", as: "bass", rhythm: "x.x.5.x." }, { play: "frame", rhythm: "x..ox.o." }] });
  const blow = (on, size) => ({ about: "fixture", layers: [{ do: "hit", on, size }, { do: "thump", deep: 90 }] }), cry = (from, to) => ({ about: "fixture", layers: [{ do: "cry", from, to }] });
  return { schemaVersion: "1.0", title: "fixture", owner: { words: "fixture: wooden and close, like a toy theatre", approved: "fixture: yes, this is the sound" }, space: { size: 0.3, wet: 0.3 },
    music: { music_battle: { about: "fixture", tempo: 120, sections: { A: band(tune), B: band(back) } } },
    sfx: { sfx_hit: blow("wood", 1), ...Object.fromEntries(people.flatMap((id, i) => [[`atk_${id}`, blow(["blade", "slime", "stone", "bone"][i % 4], 1 + i * 0.3)], [`vox_${id}`, cry(700 - i * 140, 420 - i * 90)]])) } };
}

/** Renders the design with a project copy of the maker, makes the page, and lists the sounds. */
function addAudio(dir, doc, { silent = false, unplayed = false, sound } = {}) {
  cpSync(SOUND, join(dir, "tools/sound"), { recursive: true });
  const people = doc.assets.filter((a) => ["character", "enemy", "boss"].includes(a.kind)), design = soundDesign(people.map((a) => a.id)), path = join(dir, "content/sound.json"), save = () => writeFile(path, JSON.stringify(design, null, 2));
  const make = (...args) => { const run = spawnSync(process.execPath, [join(dir, "tools/sound/make.mjs"), "--design", path, "--root", dir, ...args], { encoding: "utf8" }); if (run.status !== 0) throw new Error(`sound maker failed: ${run.stderr}`); };
  save(); make("--formats", "ogg"); make("--board", join(dir, ".work/sound-board.html"));
  for (const id of [...Object.keys(design.music), ...Object.keys(design.sfx)]) doc.assets.push({ id, kind: id.startsWith("music") ? "music" : "sfx", description: "a small wooden toy-theatre sound that only the fixture pack uses", source: "procedural", generator: "tools/sound/make.mjs", command: `node tools/sound/make.mjs --design content/sound.json --only ${id} --formats ogg`, file: `public/audio/${id}.ogg` });
  for (const a of people) a.sounds = { attack: `atk_${a.id}`, voice: `vox_${a.id}` };
  if (silent) { const wav = Buffer.alloc(44 + 44100 * 2); wav.write("RIFF", 0); wav.writeUInt32LE(36 + 88200, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(44100, 24); wav.writeUInt32LE(88200, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(88200, 40); writeFileSync(join(dir, "public/audio/sfx_hit.wav"), wav); doc.assets.find((a) => a.id === "sfx_hit").file = "public/audio/sfx_hit.wav"; }
  doc.scenes[0].music = "music_battle";
  if (!unplayed) doc.scenes[0].sfx = ["sfx_hit"];
  if (sound) { sound(design, doc); save(); }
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
  stillCharacters: "the owner of this fixture asked for pictures that do not move",
};

/** A 3D stage sheet with a body on disk for each of these names. */
function livingStage(dir, names) {
  writeFile(join(dir, "stage3d/design.json"), JSON.stringify({ stage: { model: "res://models/arena.glb" }, cast: Object.fromEntries(names.map((n) => [n, { model: `res://models/${n}.glb` }])) }));
  for (const n of [...names, "arena"]) writeFile(join(dir, `stage3d/models/${n}.glb`), "fixture body");
}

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
  places(dir, assets);
  writeFile(join(dir, "src/battle.js"), MAIN_JS);
  writeFile(join(dir, "index.html"), '<!doctype html><html><head><meta charset="utf-8"><title>Mossbell Guard</title></head><body><script type="module" src="/src/battle.js"></script></body></html>\n');
  return doc;
}

// The places the scenes are played in. In a game render_place.py renders them from a place built in Blender after the
// owner's picture; here the layers are painted, stacked into the view, and the view is marked the way Blender marks its
// renders. The reference is that same view: a stand-in for the gate's test only, never a reference for a game.
const PLACES = [
  { id: "arena", layers: [["arena_sky", 0], ["arena_stands", 240], ["arena_floor", 420]] },
  { id: "city", layers: [["city_sky", 0], ["city_houses", 180], ["city_street", 460]] },
];
const shaOf = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
/** Puts the text Blender writes into every render (Camera, RenderTime) into a PNG. */
export function markRendered(png) {
  const chunk = (key, value) => { const body = Buffer.from(`tEXt${key}\0${value}`, "latin1"); const out = Buffer.alloc(body.length + 8); out.writeUInt32BE(body.length - 4, 0); body.copy(out, 4); out.writeUInt32BE(crc32(body) >>> 0, body.length + 4); return out; };
  return Buffer.concat([png.subarray(0, 33), chunk("Camera", "Camera"), chunk("RenderTime", "00:01.00"), png.subarray(33)]);
}
function places(dir, assets) {
  const W = 1280, H = 720;
  for (const pl of PLACES) {
    const view = canvas(W, H, [0, 0, 0, 255]);
    const layers = [];
    for (const [id, y] of pl.layers) {
      const wd = WORLD.find((w) => w.id === id);
      const img = wd.make(200 + WORLD.indexOf(wd));
      const full = canvas(W, H);
      for (let v = 0; v < img.height && y + v < H; v++) img.data.copy(full.data, (y + v) * W * 4, v * img.width * 4, v * img.width * 4 + Math.min(img.width, W) * 4);
      for (let i = 0; i < W * H * 4; i += 4) { const a = full.data[i + 3] / 255; for (let c = 0; c < 3; c++) view.data[i + c] = Math.round(full.data[i + c] * a + view.data[i + c] * (1 - a)); }
      const file = `public/places/${id}.png`;
      writeImage(join(dir, file), full);
      layers.push({ id, file, sha256: shaOf(join(dir, file)), collections: [id] });
      const a = assets.find((x) => x.id === id);
      for (const k of ["model", "prompt", "raw"]) delete a[k];
      Object.assign(a, { source: "in-house", author: "Blender, render_place.py (fixture stand-in)", sourcePath: `places/${pl.id}.blend`, file, place: `public/places/${pl.id}.json` });
    }
    writeFile(join(dir, `places/${pl.id}.blend`), "fixture stand-in for a place built in Blender\n");
    writeImage(join(dir, `refs/${pl.id}.png`), view);
    const viewFile = `public/places/${pl.id}.view.png`;
    writeFile(join(dir, viewFile), markRendered(encodePng(W, H, view.data)));
    writeFile(join(dir, `public/places/${pl.id}.json`), JSON.stringify({
      tool: "render_place.py", version: 1, id: pl.id, model: `places/${pl.id}.blend`, sha256: shaOf(join(dir, `places/${pl.id}.blend`)),
      reference: `refs/${pl.id}.png`, reference_given: "Fixture only: the gate's own test place, never a reference for a game",
      view: { file: viewFile, sha256: shaOf(join(dir, viewFile)) }, layers,
    }, null, 1));
  }
}
const placeJson = (dir, id) => join(dir, `public/places/${id}.json`);
const editPlace = (dir, id, f) => { const p = JSON.parse(readFileSync(placeJson(dir, id), "utf8")); f(p); writeFile(placeJson(dir, id), JSON.stringify(p)); };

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
    name: "fail-ui-restless-middle",
    expectExit: 1,
    expectCodes: ["A19"],
    mutate: (dir, doc) => addUi(dir, doc, true, true),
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
    name: "fail-nobody-asked",
    expectExit: 1,
    expectCodes: ["A16"],
    mutate: (dir, doc) => addAudio(dir, doc, { sound: (d) => (d.owner = { words: "", approved: "" }) }),
  },
  {
    name: "fail-changed-sound",
    expectExit: 1,
    expectCodes: ["A16"],
    mutate: (dir, doc) => addAudio(dir, doc, { sound: (d) => (d.music.music_battle.tempo = 90) }),
  },
  {
    name: "fail-ringtone",
    expectExit: 1,
    expectCodes: ["A16"],
    mutate: (dir, doc) => addAudio(dir, doc, { sound: (d) => (d.music.music_battle.sections = { A: { bars: 4, chords: "Am", parts: [{ play: "marimba", as: "broken" }] } }) }),
  },
  {
    name: "fail-one-hit-for-all",
    expectExit: 1,
    expectCodes: ["A17", "A11"],
    mutate: (dir, doc) => addAudio(dir, doc, { sound: (d, all) => { const [a, b] = all.assets.filter((x) => x.sounds); b.sounds.attack = a.sounds.attack; } }),
  },
  {
    name: "fail-mute-fighter",
    expectExit: 1,
    expectCodes: ["A17", "A11"],
    mutate: (dir, doc) => addAudio(dir, doc, { sound: (d, all) => delete all.assets.find((x) => x.sounds).sounds }),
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
    name: "fail-flat-characters",
    expectExit: 1,
    expectCodes: ["A15"],
    mutate: (dir, doc) => {
      doc.artBible = { ...doc.artBible };
      delete doc.artBible.stillCharacters;
    },
  },
  {
    name: "pass-living",
    expectExit: 0,
    expectCodes: [],
    mutate: (dir, doc) => {
      doc.artBible = { ...doc.artBible };
      delete doc.artBible.stillCharacters;
      livingStage(dir, ["hero_knight", "hero_mage", "slime_green", "golem_boss", "villager_baker", "villager_smith"]);
      writeFile(join(dir, "public/stage/index.pck"), "exported");
      writeFile(join(dir, "public/stage/index.js"), "ctx.arc(0, 0, 1, 0, 7);\n");
      const world = (s) => s.layers.filter((id) => !id.endsWith("_sky"));
      for (const s of doc.scenes) {
        const gone = world(s);
        doc.assets = doc.assets.filter((a) => !gone.includes(a.id));
        s.living = "stage3d/design.json";
        s.layers = s.layers.filter((id) => !gone.includes(id));
        s.ambient = [{ id: "embers", kind: "particles", targets: ["spark_fx"], note: "golden embers rise over the stage and fade out" }];
      }
    },
  },
  {
    name: "fail-world-pasted-in",
    expectExit: 1,
    expectCodes: ["A20"],
    mutate: (dir, doc) => { delete find(doc, "arena_floor").place; },
  },
  {
    name: "fail-place-unlike-its-picture",
    expectExit: 1,
    expectCodes: ["A20"],
    mutate: (dir) => copyFileSync(join(dir, "refs/city.png"), join(dir, "refs/arena.png")),
  },
  {
    name: "fail-place-reference-is-a-render",
    expectExit: 1,
    expectCodes: ["A20"],
    mutate: (dir) => copyFileSync(join(dir, "public/places/arena.view.png"), join(dir, "refs/arena.png")),
  },
  {
    name: "fail-place-reference-never-given",
    expectExit: 1,
    expectCodes: ["A20"],
    mutate: (dir) => editPlace(dir, "arena", (p) => { p.reference_given = ""; }),
  },
  {
    name: "fail-layer-changed-after-render",
    expectExit: 1,
    expectCodes: ["A20"],
    mutate: (dir) => {
      const floor = decodePng(readFileSync(join(dir, "public/places/arena_floor.png")));
      for (let y = 500; y < 600; y++) for (let x = 100; x < 400; x++) floor.data.set([40, 30, 30, 255], (y * floor.width + x) * 4);
      writeImage(join(dir, "public/places/arena_floor.png"), floor);
    },
  },
  {
    name: "fail-layers-not-the-view",
    expectExit: 1,
    expectCodes: ["A20"],
    mutate: (dir) => {
      const other = decodePng(readFileSync(join(dir, "public/places/city_houses.png")));
      for (let y = 0; y < other.height; y++) for (let x = 0; x < other.width / 2; x++) { const a = (y * other.width + x) * 4, b = (y * other.width + other.width - 1 - x) * 4, t = Buffer.from(other.data.subarray(a, a + 4)); other.data.copy(other.data, a, b, b + 4); t.copy(other.data, b); }
      writeImage(join(dir, "public/places/arena_stands.png"), other);
      editPlace(dir, "arena", (p) => { p.layers.find((l) => l.id === "arena_stands").sha256 = shaOf(join(dir, "public/places/arena_stands.png")); });
    },
  },
  {
    name: "pass-puppets",
    expectExit: 0,
    expectCodes: [],
    mutate: (dir, doc) => puppets(dir, doc),
  },
  {
    name: "fail-puppet-left-out",
    expectExit: 1,
    expectCodes: ["A15"],
    mutate: (dir, doc) => {
      puppets(dir, doc);
      delete find(doc, "slime_green").puppet;
    },
  },
  {
    name: "fail-puppet-old-picture",
    expectExit: 1,
    expectCodes: ["A18"],
    mutate: (dir, doc) => {
      puppets(dir, doc);
      writeFile(join(dir, find(doc, "hero_mage").puppet), JSON.stringify({ id: "hero_mage", sha: "0000000000000000" }));
      rmSync(join(dir, find(doc, "golem_boss").puppet));
    },
  },
  {
    name: "fail-living-picture",
    expectExit: 1,
    expectCodes: ["A14"],
    mutate: (dir, doc) => {
      livingStage(dir, ["hero_knight", "hero_mage", "slime_green"]);
      doc.scenes[0].living = "stage3d/design.json";
      doc.scenes[1].living = "stage3d/missing.json";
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

/** Gives every character of the fixture a body file that names it and the picture it was made from. */
function puppets(dir, doc) {
  doc.artBible = { ...doc.artBible };
  delete doc.artBible.stillCharacters;
  for (const a of doc.assets.filter((x) => ["character", "enemy", "boss", "npc"].includes(x.kind))) {
    a.puppet = `public/puppets/${a.id}.json`;
    writeFile(join(dir, a.puppet), JSON.stringify({ id: a.id, sha: createHash("sha256").update(readFileSync(join(dir, a.file))).digest("hex").slice(0, 16) }));
    copyFileSync(join(dir, a.file), join(dir, a.puppet.replace(/json$/, "png")));
  }
}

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
