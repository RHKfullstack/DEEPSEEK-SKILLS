// Owns the runtime gate's fixture builds: tiny canvas pages that implement window.__game honestly,
// one complete and one per refusal class. Synthetic gradients stand in for art; they exercise the
// gate only and never ship in a game.

import { mkdirSync, writeFileSync, rmSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { encodePng } from "../lib/png.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const KIT_FILE = join(HERE, "kit.js");
const UI_TEMPLATE = join(HERE, "..", "..", "templates", "ui.js");
// The six Phaser members templates/ui.js touches; the pack itself has no Phaser dependency.
const PHASER_STUB = `// Stub Phaser surface for the UI kit fixture: templates/ui.js uses only these members.
export default {
  Display: { Color: { HexStringToColor: (value) => ({ color: parseInt(String(value).replace("#", ""), 16) }) } },
  Input: { Keyboard: { KeyCodes: { TAB: 9, ENTER: 13, SPACE: 32, SHIFT: 16 } } },
  Math: { Clamp: (value, min, max) => Math.min(max, Math.max(min, value)) },
};
`;

function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s ^ (s >>> 15), 2246822507) + 0x9e3779b9) >>> 0) / 4294967296);
}

function painting(w, h, a, b, seed, cutout) {
  const r = seeded(seed);
  const data = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      const t = (x / w + y / h) / 2;
      const inside = !cutout || ((x - w / 2) / (w / 2)) ** 2 + ((y - h / 2) / (h / 2)) ** 2 < 0.9;
      for (let c = 0; c < 3; c++) data[o + c] = Math.max(0, Math.min(255, a[c] + (b[c] - a[c]) * t + (r() - 0.5) * 40));
      data[o + 3] = inside ? 255 : 0;
    }
  }
  return encodePng(w, h, data);
}

const ASSETS = [
  { id: "arena_sky", kind: "background", w: 640, h: 360, a: [70, 120, 210], b: [250, 190, 140], cut: false },
  { id: "arena_stands", kind: "layer", w: 640, h: 160, a: [150, 100, 80], b: [90, 60, 70], cut: true },
  { id: "arena_floor", kind: "layer", w: 640, h: 120, a: [210, 180, 120], b: [160, 120, 80], cut: true },
  { id: "hero", kind: "character", w: 96, h: 128, a: [60, 110, 210], b: [250, 210, 170], cut: true },
  { id: "slime", kind: "enemy", w: 110, h: 96, a: [80, 180, 100], b: [30, 90, 60], cut: true },
];

// mode flags read by the page: shapes, still, broken, error, hanggoto, slowgoto, kit, kitfail, scale
const GAME_JS = `// Fixture page: a canvas scene that reports honestly through window.__game.
const MODE = new URL(import.meta.url).searchParams.get("m") || document.body.dataset.mode;
const cfg = await (await fetch("./scene.json")).json();
const VIEW = { w: 1280, h: 720 };
// A scaled fixture is the honest shape of a Phaser.Scale.FIT game: the backing store is the game size
// in game units, the element is displayed at VIEW in CSS px, and the browser upscales or downscales it.
const GAME = { w: (cfg.scale && cfg.scale.width) || VIEW.w, h: (cfg.scale && cfg.scale.height) || VIEW.h };
const cv = document.createElement("canvas");
cv.width = GAME.w; cv.height = GAME.h;
cv.style.width = VIEW.w + "px"; cv.style.height = VIEW.h + "px"; cv.style.display = "block";
document.body.appendChild(cv);
const ctx = cv.getContext("2d");
const img = {}; const failed = new Set();
await Promise.all(cfg.assets.map((a) => new Promise((ok) => { const i = new Image(); i.onload = () => { img[a.id] = i; ok(); }; i.onerror = () => { failed.add(a.id); ok(); }; i.src = a.src; })));
const objs = cfg.objects.map((o) => ({ ...o, dx: 0, dy: 0, s: 1 }));
const HUD = (cfg.hud || []).slice();
const pointer = { x: -1, y: -1 };
cv.addEventListener("pointermove", (e) => { pointer.x = e.offsetX; pointer.y = e.offsetY; });
let frame = { textures: new Set(), images: 0, shapes: 0 };
const last = new Map();
const ui = { clicks: 0 };
const BTN = { x: 1180, y: 60, w: 160, h: 60 };
if (MODE !== "deadbutton") cv.addEventListener("pointerup", (e) => { if (Math.abs(e.offsetX - BTN.x) < BTN.w / 2 && Math.abs(e.offsetY - BTN.y) < BTN.h / 2) ui.clicks++; });
// The kit cases mount the pack's real templates/ui.js: kit.js is copied in byte for byte, and the
// scaled cases measure their control with that module's own hudRect() conversion.
let KIT = null;
if (cfg.kit) { const kit = await import("./kit.js"); KIT = kit.mount(cfg.kit, cv); if (KIT.row) HUD.push(KIT.row); }
let t0 = performance.now();
function over(c) {
  const x = c.x - c.w / 2, y = c.y - c.h / 2;
  return pointer.x >= x && pointer.x <= x + c.w && pointer.y >= y && pointer.y <= y + c.h;
}
function draw(now) {
  const t = (now - t0) / 1000;
  frame = { textures: new Set(), images: 0, shapes: 0 };
  ctx.setTransform(cv.width / VIEW.w, 0, 0, cv.height / VIEW.h, 0, 0);
  ctx.fillStyle = "#120c18"; ctx.fillRect(0, 0, VIEW.w, VIEW.h);
  for (const o of objs) {
    if (MODE !== "still") { o.dx = o.layer ? Math.sin(t * 0.5) * 20 * o.depth : 0; o.dy = Math.sin(t * 3 + o.x) * 6; o.s = 1 + Math.sin(t * 2 + o.y) * 0.03; }
    const w = o.w * o.s, h = o.h * o.s, x = o.x + o.dx - w / 2, y = o.y + o.dy - h / 2;
    if (MODE === "shapes" && !o.layer) { ctx.fillStyle = "#e33"; ctx.beginPath(); ctx.arc(o.x + o.dx, o.y + o.dy, 50, 0, 7); ctx.fill(); frame.shapes++; continue; }
    if (img[o.key]) { ctx.drawImage(img[o.key], x, y, w, h); frame.textures.add(o.key); frame.images++; }
    else frame.textures.add("__MISSING");
  }
  if (MODE !== "nobuttons" && img.hero) { ctx.drawImage(img.hero, BTN.x - BTN.w / 2, BTN.y - BTN.h / 2, BTN.w, BTN.h); frame.textures.add("hero"); frame.images++; }
  // The HUD is UI, not world art: it never enters the image and shape counters. Each control's face
  // is opaque so its hover crop can be compared against its own default crop. A row that carries a
  // place() is measured again every frame, exactly as probe.js hud() does.
  for (const c of HUD) {
    if (c.place) c.place();
    const x = c.x - c.w / 2, y = c.y - c.h / 2;
    ctx.fillStyle = "#2a2233"; ctx.fillRect(x, y, c.w, c.h);
    if (img.hero) ctx.drawImage(img.hero, x, y, c.w, c.h);
    if (!c.flat && over(c)) { ctx.fillStyle = "rgba(255, 236, 200, 0.45)"; ctx.fillRect(x, y, c.w, c.h); }
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
// The living cases: the actors are 3D bodies on a stage under the canvas, reported the way the stage reports them.
if (cfg.living) {
  const units = Object.entries(cfg.living).map(([who, moved], i) => ({ uid: String(i), who, x: 0.3 + i * 0.3, y: 0.5, moved }));
  setTimeout(() => { window.livingStage = { state: JSON.stringify({ ready: true, mode: "battle", busy: false, fps: 60, units }) }; }, 300);
}
if (MODE === "error") console.error("fixture: asset manager crashed");
if (MODE !== "nocontract") {
  window.__game = {
    scenes: () => [cfg.scene],
    goto: (k) => {
      if (MODE === "hanggoto") return new Promise(() => {});
      if (MODE === "throwgoto") return new Promise((ok, bad) => bad(new Error("scene '" + cfg.scene + "' is not in the scene manager")));
      if (MODE === "slowgoto") return new Promise((ok) => setTimeout(() => ok(k), 1200));
      return Promise.resolve(k);
    },
    buttons: () => (MODE === "nobuttons" ? [] : [{ scene: cfg.scene, label: "Speed", x: BTN.x, y: BTN.y }]),
    hud: () => HUD.filter((c) => !(c.node && c.node.disabled)).map((c) => { if (c.place) c.place(); return { label: c.label, x: c.x, y: c.y, w: c.w, h: c.h, states: c.states }; }),
    state: () => (KIT ? { clicks: ui.clicks, kit: KIT.state } : { clicks: ui.clicks }),
    probe: () => {
      let animated = 0;
      for (const o of objs) { const sig = [o.dx, o.dy, o.s].map((v) => v.toFixed(2)).join("|"); if (last.has(o) && last.get(o) !== sig) animated++; last.set(o, sig); }
      const audio = MODE === "silent" ? { loaded: ["music_arena"], playing: [], locked: false } : { loaded: ["music_arena"], playing: ["music_arena"], locked: false };
      return { scenes: [cfg.scene], textures: [...frame.textures], images: frame.images, shapes: frame.shapes, animated, puppets: cfg.puppets ? Object.entries(cfg.puppets).map(([id, moves]) => ({ id, turns: [0.1, moves ? performance.now() / 1000 : 0.2] })) : undefined, stands: cfg.stands ?? [{ id: "hero", on: "arena_floor" }], audio };
    },
  };
}
`;

function write(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

const HUD_STATES = ["default", "hover", "pressed", "focus", "disabled"];
// Every case gets this HUD unless it carries its own: 64 px, all five states, a visible hover.
const PLAY_HUD = [{ label: "Play", x: 240, y: 636, w: 64, h: 64, states: HUD_STATES }];
const SMALL_HUD = [{ label: "Mute", x: 240, y: 636, w: 30, h: 30, states: HUD_STATES }];
const NO_FOCUS_HUD = [{ label: "Play", x: 240, y: 636, w: 64, h: 64, states: ["default", "hover", "pressed", "disabled"] }];
const FLAT_HUD = [{ label: "Play", x: 240, y: 636, w: 64, h: 64, states: HUD_STATES, flat: true }];
const LOOK_CLEAN_SRC = {
  "ui.js": '// The one module allowed to name the art bible literals.\nexport const TOKENS = { ink: "#120c18", paper: "#f4e9d8", fontFamily: "Cinzel, serif" };\n',
  "scenes/Hub.js": 'import { button, text, hudTokens } from "../ui.js";\nexport function hub(scene) {\n  const tokens = hudTokens();\n  text(scene, 240, 580, "Play", "button").setColor(tokens.ink);\n  button(scene, 240, 636, "Play", () => {}, { w: 64, h: 64 });\n}\n',
};
const LOOK_DIRTY_SRC = {
  "scenes/Arena.js": '// A literal colour that should have come from the art bible.\nexport function paint(scene) {\n  scene.cameras.main.setBackgroundColor("#ff0000");\n}\n',
};
// A second ui.js in a scene folder is game code: the exemption belongs to the exact src/ui.js the
// template installs, never to the basename.
const LOOK_NESTED_UI_SRC = {
  "scenes/ui.js": '// A scene folder ui.js: the gate reads it like any other file.\nexport const LOOK = { ink: "#ff0000" };\nexport const FACE = { fontFamily: "Trebuchet MS" };\n',
};
// Phaser takes colour as a number and ui.js converts ink to that form, so this is the idiom a game
// actually writes; a "#rrggbb" scan alone never sees it.
const LOOK_NUMERIC_SRC = {
  "scenes/Arena.js": '// A numeric colour literal that should have come from the art bible.\nexport function paint(scene) {\n  scene.cameras.main.setBackgroundColor(0xff0000);\n}\n',
};
// The idle-rpg core's own arithmetic: FNV and mulberry32 constants are eight-digit 0x literals that
// no colour call ever sees, so R15 must leave them alone or every game built on that core fails.
const LOOK_HASH_SRC = {
  "core/rng.mjs": 'export function createRng(seed) {\n  let s = seed >>> 0 || 0x9e3779b9;\n  return () => {\n    s = (s + 0x6d2b79f5) >>> 0;\n    return s / 4294967296;\n  };\n}\n',
  "core/save.mjs": 'export function checksum(text) {\n  let h = 0x811c9dc5;\n  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;\n  return h;\n}\n',
};
// The same eight-digit spelling handed to a colour call is a colour, and still refused.
const LOOK_NUMERIC_32_SRC = {
  "scenes/Arena.js": '// An ARGB number passed to a colour call.\nexport function paint(scene) {\n  scene.cameras.main.setBackgroundColor(0xff102030);\n}\n',
};
// The third spelling of the same default: a CSS colour function.
const LOOK_RGB_SRC = {
  "scenes/Hud.js": '// CSS colour functions are literals too.\nexport function chip(el) {\n  el.style.background = "rgb(200, 10, 10)";\n  el.style.borderColor = "rgba(200, 10, 10, 0.5)";\n}\n',
};
// Nine controls: C1-C8 answer the hover, C9 does not. The old cap of eight never cropped C9, so this
// HUD reported unjudged:["C9"] and passed.
const NINTH_FLAT_HUD = [
  { label: "C1", x: 200, y: 200, w: 64, h: 64, states: HUD_STATES },
  { label: "C2", x: 480, y: 200, w: 64, h: 64, states: HUD_STATES },
  { label: "C3", x: 760, y: 200, w: 64, h: 64, states: HUD_STATES },
  { label: "C4", x: 200, y: 340, w: 64, h: 64, states: HUD_STATES },
  { label: "C5", x: 480, y: 340, w: 64, h: 64, states: HUD_STATES },
  { label: "C6", x: 760, y: 340, w: 64, h: 64, states: HUD_STATES },
  { label: "C7", x: 200, y: 480, w: 64, h: 64, states: HUD_STATES },
  { label: "C8", x: 480, y: 480, w: 64, h: 64, states: HUD_STATES },
  { label: "C9", x: 760, y: 480, w: 64, h: 64, states: HUD_STATES, flat: true },
];
// The scaled pairs. Both declare the control in game units and let the kit measure it in CSS px: 30
// units is 60 CSS px at 2x, so button() must accept it, and 44 units is 22 CSS px at 0.5x, so
// button() must refuse it even though 44 game units passes a game-unit floor. The 0.5x page also
// reports a 30-unit row (15 CSS px) so R13 proves the gate measures the same CSS size the kit does.
const SCALED_AT = { x: 320, y: 600, units: 30 };
const SCALED_FLOOR_UNITS = 44;
const SCALED_2X = { width: 640, height: 360 };
const SCALED_HALF = { width: 2560, height: 1440 };

function scaledSpec(scale, extra) {
  return {
    gameW: scale.width,
    gameH: scale.height,
    units: SCALED_AT.units,
    cx: Math.round((SCALED_AT.x * scale.width) / 1280),
    cy: Math.round((SCALED_AT.y * scale.height) / 720),
    label: "Go",
    ...extra,
  };
}

export const CASES = [
  { name: "pass", mode: "ok", expectExit: 0, expectCodes: [] },
  { name: "pass-living", mode: "ok", livingScene: true, living: { hero: 16, slime: 14 }, expectExit: 0, expectCodes: [] },
  { name: "fail-living-statue", mode: "ok", livingScene: true, living: { hero: 16, slime: 0 }, expectExit: 1, expectCodes: ["R16"] },
  { name: "fail-living-absent", mode: "ok", livingScene: true, living: { hero: 16 }, expectExit: 1, expectCodes: ["R16"] },
  { name: "fail-no-stage", mode: "ok", livingScene: true, expectExit: 1, expectCodes: ["R06", "R16"] },
  // living 2D: both bodies bend; one is still the flat picture; one never moves a bone; the feet hang in the sky
  { name: "pass-puppets", mode: "ok", puppets: { hero: true, slime: true }, expectExit: 0, expectCodes: [] },
  { name: "fail-puppet-flat", mode: "ok", puppets: { hero: true }, expectExit: 1, expectCodes: ["R17"] },
  { name: "fail-puppet-stiff", mode: "ok", puppets: { hero: true, slime: false }, expectExit: 1, expectCodes: ["R17"] },
  { name: "fail-feet-in-air", mode: "ok", stands: [{ id: "hero", on: null }, { id: "slime", on: "arena_floor" }], expectExit: 1, expectCodes: ["R18"] },
  { name: "fail-shapes", mode: "shapes", expectExit: 1, expectCodes: ["R04", "R05"] },
  { name: "fail-still-world", mode: "still", expectExit: 1, expectCodes: ["R06", "R08"] },
  { name: "fail-no-contract", mode: "nocontract", expectExit: 1, expectCodes: ["R02"] },
  { name: "fail-broken-asset", mode: "broken", expectExit: 1, expectCodes: ["R01", "R04", "R09"] },
  { name: "fail-console-error", mode: "error", expectExit: 1, expectCodes: ["R01"] },
  { name: "fail-dead-button", mode: "deadbutton", expectExit: 1, expectCodes: ["R10"] },
  { name: "fail-menu-dead-end", mode: "nobuttons", kind: "menu", expectExit: 1, expectCodes: ["R11"] },
  { name: "fail-silent-scene", mode: "silent", expectExit: 1, expectCodes: ["R12"] },
  { name: "pass-hud-states", mode: "ok", expectExit: 0, expectCodes: [] },
  { name: "pass-token-look", mode: "ok", src: LOOK_CLEAN_SRC, expectExit: 0, expectCodes: [] },
  { name: "fail-tap-target", mode: "ok", hud: SMALL_HUD, expectExit: 1, expectCodes: ["R13"] },
  { name: "fail-no-focus-state", mode: "ok", hud: NO_FOCUS_HUD, expectExit: 1, expectCodes: ["R14"] },
  { name: "fail-hover-flat", mode: "ok", hud: FLAT_HUD, expectExit: 1, expectCodes: ["R14"] },
  { name: "fail-literal-look", mode: "ok", src: LOOK_DIRTY_SRC, expectExit: 1, expectCodes: ["R15"] },
  { name: "fail-nested-ui-literals", mode: "ok", src: LOOK_NESTED_UI_SRC, expectExit: 1, expectCodes: ["R15"] },
  { name: "fail-numeric-colour", mode: "ok", src: LOOK_NUMERIC_SRC, expectExit: 1, expectCodes: ["R15"] },
  { name: "fail-css-fn-colour", mode: "ok", src: LOOK_RGB_SRC, expectExit: 1, expectCodes: ["R15"] },
  { name: "pass-hash-constants", mode: "ok", src: LOOK_HASH_SRC, expectExit: 0, expectCodes: [] },
  { name: "fail-numeric-colour-32", mode: "ok", src: LOOK_NUMERIC_32_SRC, expectExit: 1, expectCodes: ["R15"] },
  { name: "fail-ninth-hud-flat", mode: "ok", hud: NINTH_FLAT_HUD, expectExit: 1, expectCodes: ["R14"] },
  // 2x: a 30-unit control is 60 CSS px, so button() must build it and R13 must stay silent.
  { name: "pass-scaled-2x", mode: "ok", hud: [], scale: SCALED_2X, kit: scaledSpec(SCALED_2X, { kind: "scaled-button" }), expectExit: 0, expectCodes: [] },
  // 0.5x: a 44-unit control is 22 CSS px and must be refused; a 30-unit row is 15 CSS px, so R13 fires.
  { name: "fail-scaled-half", mode: "ok", hud: [], scale: SCALED_HALF, kit: scaledSpec(SCALED_HALF, { kind: "scaled", gw: SCALED_AT.units, gh: SCALED_AT.units, floorUnits: SCALED_FLOOR_UNITS }), expectExit: 1, expectCodes: ["R13"] },
  // The real templates/ui.js, mounted on the stub scene: five states, the 44 px throw, the disabled path.
  { name: "pass-kit", mode: "ok", hud: [], kit: { kind: "kit", gameW: 1280, gameH: 720, x: 320, y: 600, w: 220, h: 64, label: "Go" }, expectExit: 0, expectCodes: [] },
  // The same page with one expectation inverted, so a failed fact is proven to reach the gate as R01.
  { name: "fail-kit-assertion", mode: "ok", hud: [], kit: { kind: "kitfail", gameW: 1280, gameH: 720, x: 320, y: 600, w: 220, h: 64, label: "Go", invertStateCount: true }, expectExit: 1, expectCodes: ["R01"] },
  // goto: 1200 ms answers inside a 800 ms budget only on the retry; a goto that never answers must still be R03.
  { name: "pass-goto-retry", mode: "slowgoto", hud: [], args: ["--goto-timeout", "800"], expectExit: 0, expectCodes: [] },
  { name: "fail-goto-timeout", mode: "hanggoto", hud: [], args: ["--goto-timeout", "800"], expectExit: 1, expectCodes: ["R03"] },
  // A goto that throws is a real failure: it is not retried, so it costs one budget and still says R03.
  { name: "fail-goto-throw", mode: "throwgoto", hud: [], args: ["--goto-timeout", "800"], expectExit: 1, expectCodes: ["R03"] },
];

export function buildCase(root, kase) {
  const dir = join(root, kase.name);
  rmSync(dir, { recursive: true, force: true });
  ASSETS.forEach((a, i) => write(join(dir, "dist", "assets", `${a.id}.png`), painting(a.w, a.h, a.a, a.b, 7 + i, a.cut)));
  const flat = !kase.livingScene;
  const objects = [
    { key: "arena_sky", x: 640, y: 360, w: 1280, h: 720, layer: true, depth: 0.2 },
    { key: "arena_stands", x: 640, y: 430, w: 1280, h: 320, layer: true, depth: 0.5 },
    { key: "arena_floor", x: 640, y: 620, w: 1280, h: 240, layer: true, depth: 1 },
    ...(flat ? [{ key: "hero", x: 420, y: 560, w: 192, h: 256 }, { key: "slime", x: 880, y: 580, w: 220, h: 192 }] : []),
  ];
  const assets = ASSETS.map((a) => ({ id: a.id, src: kase.mode === "broken" && a.id === "slime" ? "assets/slime_missing.png" : `assets/${a.id}.png` }));
  write(join(dir, "dist", "scene.json"), JSON.stringify({ scene: "ArenaBattle", assets, objects, living: kase.living ?? null, puppets: kase.puppets ?? null, stands: kase.stands ?? null, hud: kase.hud ?? PLAY_HUD, scale: kase.scale ?? null, kit: kase.kit ?? null }));
  for (const [name, body] of Object.entries(kase.src || {})) write(join(dir, "src", ...name.split("/")), body);
  if (kase.kit) {
    write(join(dir, "dist", "phaser.js"), PHASER_STUB);
    write(join(dir, "dist", "ui.js"), readFileSync(UI_TEMPLATE));
    write(join(dir, "dist", "kit.js"), readFileSync(KIT_FILE));
  }
  write(join(dir, "dist", "game.js"), GAME_JS);
  const importMap = kase.kit ? '<script type="importmap">{"imports":{"phaser":"./phaser.js"}}</script>' : "";
  write(join(dir, "dist", "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>fixture</title><style>body{margin:0;background:#000}canvas{display:block}</style>${importMap}</head><body data-mode="${kase.mode}"><script type="module" src="./game.js"></script></body></html>`);
  const doc = {
    schemaVersion: "1.0",
    game: "Runtime Gate Fixture",
    assets: [...ASSETS.map((a) => ({ id: a.id, kind: a.kind, file: `dist/assets/${a.id}.png`, ...(kase.puppets && !a.kind.startsWith("layer") && a.kind !== "background" ? { puppet: `puppets/${a.id}.json` } : {}) })), { id: "music_arena", kind: "music", file: "dist/audio/music_arena.ogg" }],
    scenes: [{ id: "ArenaBattle", kind: kase.kind ?? "battle", music: "music_arena", layers: ["arena_sky", "arena_stands", "arena_floor"], actors: ["hero", "slime"], minAnimated: 4, ...(kase.livingScene ? { living: "stage3d/design.json" } : {}) }],
  };
  write(join(dir, "content", "game-content.json"), JSON.stringify(doc, null, 2));
  return dir;
}
