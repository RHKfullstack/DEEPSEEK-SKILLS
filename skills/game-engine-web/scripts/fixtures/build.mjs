// Owns the runtime gate's fixture builds: tiny canvas pages that implement window.__game honestly,
// one complete and one per refusal class. Synthetic gradients stand in for art; they exercise the
// gate only and never ship in a game.

import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { encodePng } from "../lib/png.mjs";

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

// mode flags read by the page: shapes, still, broken, error
const GAME_JS = `// Fixture page: a canvas scene that reports honestly through window.__game.
const MODE = new URL(import.meta.url).searchParams.get("m") || document.body.dataset.mode;
const cfg = await (await fetch("./scene.json")).json();
const cv = document.createElement("canvas"); cv.width = 1280; cv.height = 720; document.body.appendChild(cv);
const ctx = cv.getContext("2d");
const img = {}; const failed = new Set();
await Promise.all(cfg.assets.map((a) => new Promise((ok) => { const i = new Image(); i.onload = () => { img[a.id] = i; ok(); }; i.onerror = () => { failed.add(a.id); ok(); }; i.src = a.src; })));
const objs = cfg.objects.map((o) => ({ ...o, dx: 0, dy: 0, s: 1 }));
let frame = { textures: new Set(), images: 0, shapes: 0 };
const last = new Map();
const ui = { clicks: 0 };
const BTN = { x: 1180, y: 60, w: 160, h: 60 };
if (MODE !== "deadbutton") cv.addEventListener("pointerup", (e) => { if (Math.abs(e.offsetX - BTN.x) < BTN.w / 2 && Math.abs(e.offsetY - BTN.y) < BTN.h / 2) ui.clicks++; });
let t0 = performance.now();
function draw(now) {
  const t = (now - t0) / 1000;
  frame = { textures: new Set(), images: 0, shapes: 0 };
  ctx.fillStyle = "#120c18"; ctx.fillRect(0, 0, 1280, 720);
  for (const o of objs) {
    if (MODE !== "still") { o.dx = o.layer ? Math.sin(t * 0.5) * 20 * o.depth : 0; o.dy = Math.sin(t * 3 + o.x) * 6; o.s = 1 + Math.sin(t * 2 + o.y) * 0.03; }
    const w = o.w * o.s, h = o.h * o.s, x = o.x + o.dx - w / 2, y = o.y + o.dy - h / 2;
    if (MODE === "shapes" && !o.layer) { ctx.fillStyle = "#e33"; ctx.beginPath(); ctx.arc(o.x + o.dx, o.y + o.dy, 50, 0, 7); ctx.fill(); frame.shapes++; continue; }
    if (img[o.key]) { ctx.drawImage(img[o.key], x, y, w, h); frame.textures.add(o.key); frame.images++; }
    else frame.textures.add("__MISSING");
  }
  if (MODE !== "nobuttons" && img.hero) { ctx.drawImage(img.hero, BTN.x - BTN.w / 2, BTN.y - BTN.h / 2, BTN.w, BTN.h); frame.textures.add("hero"); frame.images++; }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
if (MODE === "error") console.error("fixture: asset manager crashed");
if (MODE !== "nocontract") {
  window.__game = {
    scenes: () => [cfg.scene],
    goto: async (k) => k,
    buttons: () => (MODE === "nobuttons" ? [] : [{ scene: cfg.scene, label: "Speed", x: BTN.x, y: BTN.y }]),
    state: () => ({ clicks: ui.clicks }),
    probe: () => {
      let animated = 0;
      for (const o of objs) { const sig = [o.dx, o.dy, o.s].map((v) => v.toFixed(2)).join("|"); if (last.has(o) && last.get(o) !== sig) animated++; last.set(o, sig); }
      const audio = MODE === "silent" ? { loaded: ["music_arena"], playing: [], locked: false } : { loaded: ["music_arena"], playing: ["music_arena"], locked: false };
      return { scenes: [cfg.scene], textures: [...frame.textures], images: frame.images, shapes: frame.shapes, animated, audio };
    },
  };
}
`;

function write(path, body) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, body);
}

export const CASES = [
  { name: "pass", mode: "ok", expectExit: 0, expectCodes: [] },
  { name: "fail-shapes", mode: "shapes", expectExit: 1, expectCodes: ["R04", "R05"] },
  { name: "fail-still-world", mode: "still", expectExit: 1, expectCodes: ["R06", "R08"] },
  { name: "fail-no-contract", mode: "nocontract", expectExit: 1, expectCodes: ["R02"] },
  { name: "fail-broken-asset", mode: "broken", expectExit: 1, expectCodes: ["R01", "R04", "R09"] },
  { name: "fail-console-error", mode: "error", expectExit: 1, expectCodes: ["R01"] },
  { name: "fail-dead-button", mode: "deadbutton", expectExit: 1, expectCodes: ["R10"] },
  { name: "fail-menu-dead-end", mode: "nobuttons", kind: "menu", expectExit: 1, expectCodes: ["R11"] },
  { name: "fail-silent-scene", mode: "silent", expectExit: 1, expectCodes: ["R12"] },
];

export function buildCase(root, kase) {
  const dir = join(root, kase.name);
  rmSync(dir, { recursive: true, force: true });
  ASSETS.forEach((a, i) => write(join(dir, "dist", "assets", `${a.id}.png`), painting(a.w, a.h, a.a, a.b, 7 + i, a.cut)));
  const objects = [
    { key: "arena_sky", x: 640, y: 360, w: 1280, h: 720, layer: true, depth: 0.2 },
    { key: "arena_stands", x: 640, y: 430, w: 1280, h: 320, layer: true, depth: 0.5 },
    { key: "arena_floor", x: 640, y: 620, w: 1280, h: 240, layer: true, depth: 1 },
    { key: "hero", x: 420, y: 560, w: 192, h: 256 },
    { key: "slime", x: 880, y: 580, w: 220, h: 192 },
  ];
  const assets = ASSETS.map((a) => ({ id: a.id, src: kase.mode === "broken" && a.id === "slime" ? "assets/slime_missing.png" : `assets/${a.id}.png` }));
  write(join(dir, "dist", "scene.json"), JSON.stringify({ scene: "ArenaBattle", assets, objects }));
  write(join(dir, "dist", "game.js"), GAME_JS);
  write(join(dir, "dist", "index.html"), `<!doctype html><html><head><meta charset="utf-8"><title>fixture</title><style>body{margin:0;background:#000}</style></head><body data-mode="${kase.mode}"><script type="module" src="./game.js"></script></body></html>`);
  const doc = {
    schemaVersion: "1.0",
    game: "Runtime Gate Fixture",
    assets: [...ASSETS.map((a) => ({ id: a.id, kind: a.kind, file: `dist/assets/${a.id}.png` })), { id: "music_arena", kind: "music", file: "dist/audio/music_arena.ogg" }],
    scenes: [{ id: "ArenaBattle", kind: kase.kind ?? "battle", music: "music_arena", layers: ["arena_sky", "arena_stands", "arena_floor"], actors: ["hero", "slime"], minAnimated: 4 }],
  };
  write(join(dir, "content", "game-content.json"), JSON.stringify(doc, null, 2));
  return dir;
}
