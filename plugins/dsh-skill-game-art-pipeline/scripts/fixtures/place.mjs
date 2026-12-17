// Test places for check-place.mjs: a small village painted from numbers, so every case knows what changed.
// They prove the gate in a temporary folder. They are not references and never go into a game.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePng } from "../lib/png.mjs";

const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);

/** The village at w x h. The scene is laid out in a 1000 x 560 world; v changes one thing. */
export function paintPlace(w, h, v = {}) {
  const data = Buffer.alloc(w * h * 4), sky = rgb(v.sky ?? "#7fb6e8"), skyLow = rgb("#d8ecf7"), hill = rgb("#6aa35a"), ground = rgb("#8bbf62");
  const wall = rgb("#e9d7b0"), roof = rgb("#b8483a"), glass = rgb("#3a5a7a"), trunk = rgb("#6b4a2e"), leaf = rgb("#3f8a3a"), path = rgb("#cdb48a"), ink = rgb("#2a2018");
  const shift = v.shift ?? 0, zoom = v.zoom ?? 1;
  let seed = 7; const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const houses = [[180, 330, 150, 110], [420, 350, 120, 90], [720, 320, 170, 120]].filter((_, i) => !(v.noHouse === i));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    // world point under this pixel
    const X = ((x / w - 0.5) / zoom + 0.5) * 1000 + shift, Y = ((y / h - 0.5) / zoom + 0.5) * 560;
    let c = mix(sky, skyLow, Math.min(1, Y / 300));
    const hillTop = 300 - 40 * Math.sin(X / 140) - 20 * Math.sin(X / 47 + 1);
    if (Y > hillTop) c = hill;
    if (Y > 380) c = ground;
    if (Y > 380 && Math.abs(X - 520 - (Y - 380) * 0.8) < 18 + (Y - 380) * 0.25) c = path;
    for (const [hx, hy, hw, hh] of houses) {
      const inWall = X > hx && X < hx + hw && Y > hy && Y < hy + hh;
      const roofTop = hy - hh * 0.55, inRoof = Y > roofTop && Y <= hy && Math.abs(X - (hx + hw / 2)) < (hw / 2 + 10) * ((Y - roofTop) / (hy - roofTop));
      if (inWall) {
        c = wall;
        if (!v.blankWalls) for (const k of [0.2, 0.6]) if (X > hx + hw * k && X < hx + hw * (k + 0.2) && Y > hy + hh * 0.2 && Y < hy + hh * 0.5) {
          c = glass; if (Math.abs(X - (hx + hw * (k + 0.1))) < 1.6 || Math.abs(Y - (hy + hh * 0.35)) < 1.6) c = wall;
        }
        if (Math.abs(X - (hx + 2)) < 2 || Math.abs(X - (hx + hw - 2)) < 2 || Math.abs(Y - (hy + hh - 2)) < 2) c = ink;
      }
      if (inRoof) c = Math.abs(Y - hy) < 2.5 || Math.abs(Math.abs(X - (hx + hw / 2)) - (hw / 2 + 10) * ((Y - roofTop) / (hy - roofTop))) < 2.5 ? ink : roof;
    }
    for (const [tx, ty] of [[90, 300], [600, 290], [920, 310]]) {
      if (Math.abs(X - tx) < 7 && Y > ty && Y < ty + 90) c = trunk;
      if (Math.hypot(X - tx, Y - ty) < 42) c = Math.hypot(X - tx, Y - ty) > 40 ? ink : leaf;
    }
    if (v.shade) c = c.map((q) => q * (1 - v.shade * (y / h)));
    if (v.dirt && Y > 390 && X > 600 && X < 900) { const n = (rand() - 0.5) * v.dirt; c = c.map((q) => q + n); }
    if (v.grain) { const n = (rand() - 0.5) * v.grain / 255; c = c.map((q) => q + n); }
    data.set([...c.map((q) => Math.round(Math.max(0, Math.min(1, q)) * 255)), 255], (y * w + x) * 4);
  }
  return encodePng(w, h, data);
}

export const PLACE_CASES = [
  { name: "same-place-other-size", render: { grain: 3 }, size: [1200, 672], exit: 0, codes: [] },
  { name: "softer-light", render: { shade: 0.06 }, exit: 0, codes: [] },
  { name: "camera-a-little-off", render: { shift: 6 }, exit: 0, codes: [] },
  { name: "house-missing", render: { noHouse: 2 }, exit: 1, include: ["W3"] },
  { name: "sky-wrong-colour", render: { sky: "#e8a07f" }, exit: 1, include: ["W2"] },
  { name: "dirt-on-the-ground", render: { dirt: 0.5 }, exit: 1, codes: ["W4"] },
  { name: "windows-not-made", render: { blankWalls: true }, exit: 1, include: ["W6"] },
  { name: "camera-moved", render: { shift: 70 }, exit: 1, include: ["W5"] },
  { name: "camera-zoomed", render: { zoom: 1.12 }, exit: 1, include: ["W5"] },
  { name: "other-shape-of-picture", render: {}, size: [800, 600], exit: 1, include: ["W5"] },
  { name: "reference-is-a-cut-out", cutOut: true, exit: 2, codes: [] },
];

export function buildPlaceCase(root, c) {
  const dir = join(root, c.name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "reference.png"), paintPlace(800, 448, c.reference ?? {}));
  const [w, h] = c.size ?? [800, 448];
  writeFileSync(join(dir, "render.png"), paintPlace(w, h, c.render ?? {}));
  if (c.cutOut) { const clear = Buffer.alloc(200 * 200 * 4); writeFileSync(join(dir, "reference.png"), encodePng(200, 200, clear)); }
  return dir;
}
