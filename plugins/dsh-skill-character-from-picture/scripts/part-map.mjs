#!/usr/bin/env node
// Splits every view of the approved turnaround into the parts the character is built in: head, hair, body,
// arms, legs, props (parts.json decides the list and its order). A drawn character is made of flat areas, closed by
// an ink line or by a change of flat colour; a part is the areas the artist outlines, so its edge follows the drawing's
// own lines and colours, not the rough outline. Each pixel of every view belongs to one part. check-part.mjs
// compares the model one part at a time against these maps.
//
// Usage:
//   node part-map.mjs --parts refs/<id>/parts.json [--root DIR] [--out DIR] [--json]
//
// parts.json (rows and columns on the canvas pictures check-turnaround wrote):
//   {
//     "id": "mochi",
//     "turnaround": "refs/mochi/turnaround/turnaround.json",
//     "parts": [                                    the order is the build order: the head first
//       { "id": "head", "collections": ["Head"],    the Blender collections this part is built in
//         "views": {
//           "front": { "outline": [[300, 160], [470, 160], [480, 330], [290, 330]], "seeds": [[384, 250]] },
//           "left":  { "outline": [[...], ...] },
//           "right": { "boxes": [[330, 170, 450, 330]] },
//           "back":  { "hidden": true } } },     the back of the head is all hair
//       { "id": "hair", ... }, { "id": "body", ... }, { "id": "arms", ... }, { "id": "legs", ... }
//     ]
//   }
//   outline  a rough polygon around the part (or several: "outlines"); the part takes every area lying at least
//            60% inside it, so the edge snaps to the drawing's own line or colour change
//   boxes    the same with rectangles [x0, y0, x1, y1]
//   seeds    points: each takes the one area it lies in (an eye, a button, a strand the outline missed)
//
// Refuses (exit 1):
//   U1 overlap     one area is claimed by two parts
//   U2 left over   more than 2% of a view belongs to no part
//   U3 empty       a part has no pixels in a view that is not marked hidden, or has pixels where it is hidden
//   U4 seed        a seed is outside the character, or the parts list is empty, repeated or has no collections
//   U5 stale       the turnaround is not a passing one, or its canvas pictures changed after it ran
// Writes OUT/<view>.png (one flat colour per part), OUT/parts.png (every view with its parts painted over it, what
// is left over in magenta) and OUT/parts-map.json. Exit 0 pass, 1 refused, 2 usage error.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CANVAS, VIEWS, Usage, decodePng, labPlanes, dE, blobs, painter, encodeMarked, sha256, shaOf, open as openMask, palette } from "./lib/picture.mjs";

export const LIMITS = Object.freeze({ ink: 45, inkWidth: 2, colours: 16, boxShare: 0.6, leftOver: 0.02, reach: 6, small: 60, hiddenArea: 0.002 });

/** The drawn lines of a picture: dark and thin. A dark area wider than a line (navy leggings, a black boot,
 *  the pupils) is not ink; it is an area of its own. */
export function inkMask(p, W, H) {
  const N = W * H, dark = new Uint8Array(N);
  for (let i = 0; i < N; i++) dark[i] = p.m[i] && p.L[i] < LIMITS.ink ? 1 : 0;
  const thick = openMask(dark, W, H, LIMITS.inkWidth), ink = new Uint8Array(N);
  for (let i = 0; i < N; i++) ink[i] = dark[i] && !thick[i] ? 1 : 0;
  return ink;
}

/** The flat areas of a picture: every pixel that is not ink takes the nearest of the picture's flat colours
 *  (palette), and touching pixels of the same colour make one area. An ink line or a change of colour (hair to
 *  skin, light to shadow) closes an area; an antialiased edge falls to one side and never bridges two. */
export function regionsOf(p, W, H) {
  const N = W * H, ink = inkMask(p, W, H), notInk = new Uint8Array(N);
  for (let i = 0; i < N; i++) notInk[i] = p.m[i] && !ink[i] ? 1 : 0;
  const colours = palette(p, W, H, { k: LIMITS.colours, mask: notInk }).map((c) => c.lab);
  const tone = new Int16Array(N).fill(-1);
  for (let i = 0; i < N; i++) {
    if (!notInk[i]) continue;
    const px = [p.L[i], p.A[i], p.B[i]]; let b = 0, bd = Infinity;
    colours.forEach((c, j) => { const d = dE(px, c); if (d < bd) { bd = d; b = j; } }); tone[i] = b;
  }
  const regions = [], regionOf = new Int32Array(N).fill(-1);
  for (let s0 = 0; s0 < N; s0++) {
    if (tone[s0] < 0 || regionOf[s0] >= 0) continue;
    const k = regions.length, g = { members: [], area: 0, tone: tone[s0], x: W, y: H, x1: 0, y1: 0 }, stack = [s0];
    regions.push(g); regionOf[s0] = k;
    while (stack.length) {
      const i = stack.pop(), x = i % W, y = (i / W) | 0; g.members.push(i); g.area++;
      if (x < g.x) g.x = x; if (y < g.y) g.y = y; if (x > g.x1) g.x1 = x; if (y > g.y1) g.y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < W - 1 ? i + 1 : -1, y > 0 ? i - W : -1, y < H - 1 ? i + W : -1]) if (j >= 0 && regionOf[j] < 0 && tone[j] === g.tone) { regionOf[j] = k; stack.push(j); }
    }
  }
  for (const g of regions) { g.w = g.x1 - g.x + 1; g.h = g.y1 - g.y + 1; }
  return { regions, regionOf, ink, colours };
}

/** Pixels inside any of the polygons (even-odd, sampled at pixel centres) or boxes. */
export function areaMask(rule, W, H) {
  const m = new Uint8Array(W * H);
  const polys = [...(rule.outline ? [rule.outline] : []), ...(rule.outlines ?? [])];
  for (const poly of polys) {
    if (!Array.isArray(poly) || poly.length < 3) continue;
    for (let y = 0; y < H; y++) {
      const cy = y + 0.5, xs = [];
      for (let k = 0; k < poly.length; k++) {
        const [x0, y0] = poly[k], [x1, y1] = poly[(k + 1) % poly.length];
        if ((y0 <= cy && y1 > cy) || (y1 <= cy && y0 > cy)) xs.push(x0 + ((cy - y0) / (y1 - y0)) * (x1 - x0));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) for (let x = Math.max(0, Math.ceil(xs[k] - 0.5)); x <= Math.min(W - 1, Math.floor(xs[k + 1] - 0.5)); x++) m[y * W + x] ^= 1;
    }
  }
  for (const [x0, y0, x1, y1] of rule.boxes ?? []) for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) m[y * W + x] = 1;
  return m;
}
// Part colours in the maps (and in the part render of render_views.py): far apart, never skin, hair or ink.
export const PART_COLOURS = Object.freeze(["#ff0000", "#00c800", "#0050ff", "#ffd200", "#ff00ff", "#00e6e6", "#ff8000", "#8000ff", "#008080", "#804000", "#80ff00", "#ff0080"]);
const NAMES = { U1: "overlap", U2: "left over", U3: "empty", U4: "seed", U5: "stale" };

function args(argv) {
  const o = { root: process.cwd(), out: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (["--parts", "--root", "--out"].includes(a) && argv[i + 1]) o[a.slice(2)] = argv[++i];
    else throw new Usage(`unknown argument ${a}`);
  }
  if (!o.parts) throw new Usage("usage: node part-map.mjs --parts refs/<id>/parts.json [--root DIR] [--out DIR] [--json]");
  return o;
}

export function readJson(file, what) {
  if (!existsSync(file)) throw new Usage(`${what} ${file} does not exist`);
  try { return JSON.parse(readFileSync(file, "utf8")); } catch (e) { throw new Usage(`${what} ${file} is not JSON: ${e.message}`); }
}

/** The turnaround's canvas pictures, checked against the report that wrote them. */
export function turnaroundViews(turnFile, problems = null) {
  const turn = readJson(turnFile, "the turnaround report"), dir = dirname(turnFile), views = {};
  if (turn.tool !== "check-turnaround.mjs") throw new Usage(`${turnFile} was not written by check-turnaround.mjs`);
  if (!turn.pass) problems?.push({ code: "U5", what: NAMES.U5, say: `the turnaround ${turnFile} did not pass: fix the sheet and run check-turnaround.mjs first` });
  for (const v of VIEWS) {
    const rec = turn.views?.[v]; if (!rec) continue;
    const file = join(dir, rec.canvas);
    if (!existsSync(file)) throw new Usage(`${file} is missing; run check-turnaround.mjs again`);
    const buf = readFileSync(file);
    if (sha256(buf) !== rec.canvasSha256) problems?.push({ code: "U5", what: NAMES.U5, say: `${file} changed after check-turnaround.mjs wrote it; run it again` });
    views[v] = decodePng(buf);
  }
  return { turn, views };
}

export function buildPartMap(partsPath, root = process.cwd(), outDir = null) {
  const partsFile = resolve(root, partsPath), spec = readJson(partsFile, "the parts list");
  const out = resolve(root, outDir ?? join(dirname(partsPath), "parts"));
  mkdirSync(out, { recursive: true });
  const problems = [], add = (code, say, extra = {}) => problems.push({ code, what: NAMES[code], say, ...extra });
  if (!spec.turnaround) throw new Usage(`${partsPath} names no turnaround report`);
  const turnFile = resolve(root, spec.turnaround);
  const { turn, views } = turnaroundViews(turnFile, problems);
  const parts = Array.isArray(spec.parts) ? spec.parts : [];
  if (!parts.length) add("U4", "parts is empty: list the parts in the order they are built, the head first");
  const ids = parts.map((p) => p.id);
  if (new Set(ids).size !== ids.length || ids.some((i) => !i || ["blockout", "whole"].includes(i))) add("U4", "every part needs its own id (blockout and whole are stages, not parts)");
  const cols = parts.flatMap((p) => p.collections ?? []);
  if (parts.some((p) => !Array.isArray(p.collections) || !p.collections.length)) add("U4", "every part names the Blender collections it is built in");
  if (new Set(cols).size !== cols.length) add("U4", "a Blender collection belongs to two parts");
  if (parts.length > PART_COLOURS.length) add("U4", `at most ${PART_COLOURS.length} parts`);

  const { width: W, height: H } = CANVAS, N = W * H, maps = {}, info = {};
  for (const v of VIEWS) {
    const img = views[v]; if (!img) continue;
    const p = labPlanes(img), { regions, regionOf, ink } = regionsOf(p, W, H);
    let area = 0; for (let i = 0; i < N; i++) area += p.m[i];
    const claim = new Int32Array(regions.length).fill(-1), clash = new Set();
    const take = (k, part) => { if (claim[k] === -1 || claim[k] === part) claim[k] = part; else clash.add(k); };
    parts.forEach((part, n) => {
      const rule = part.views?.[v] ?? {};
      if (rule.hidden) return;
      for (const s of rule.seeds ?? []) {
        const [x, y] = s.map(Math.round);
        if (x < 0 || y < 0 || x >= W || y >= H || !p.m[y * W + x]) { add("U4", `seed [${x}, ${y}] of ${part.id} in the ${v} view is outside the character`, { view: v, boxes: [{ view: v, x: x - 6, y: y - 6, w: 12, h: 12 }] }); continue; }
        let k = regionOf[y * W + x];
        for (let r = 1; k < 0 && r <= 4; r++) for (let dy = -r; dy <= r && k < 0; dy++) for (let dx = -r; dx <= r && k < 0; dx++) { const X = x + dx, Y = y + dy; if (X >= 0 && Y >= 0 && X < W && Y < H) k = regionOf[Y * W + X]; }
        if (k < 0) { add("U4", `seed [${x}, ${y}] of ${part.id} in the ${v} view sits on an ink line; move it into the area`, { view: v }); continue; }
        take(k, n);
      }
      if (rule.outline || rule.outlines || rule.boxes) {
        const inside = areaMask(rule, W, H);
        regions.forEach((r, k) => { let c = 0; for (const j of r.members) c += inside[j]; if (c / r.area >= LIMITS.boxShare) take(k, n); });
      }
    });
    // every pixel of a claimed area is its part; ink and small leftovers join the nearest part within reach
    const label = new Int32Array(N).fill(-1);
    regions.forEach((r, k) => { if (claim[k] >= 0) for (const j of r.members) label[j] = claim[k]; });
    for (const k of clash) add("U1", `an area of the ${v} view is claimed by two parts; change the seeds or boxes`, { view: v, boxes: [{ view: v, x: regions[k].x, y: regions[k].y, w: regions[k].w, h: regions[k].h }] });
    let frontier = []; for (let i = 0; i < N; i++) if (label[i] >= 0) frontier.push(i);
    for (let step = 0; step < LIMITS.reach && frontier.length; step++) {
      const next = [];
      for (const j of frontier) { const x = j % W; for (const k of [j - 1, j + 1, j - W, j + W]) if (k >= 0 && k < N && Math.abs((k % W) - x) <= 1 && p.m[k] && label[k] < 0 && (ink[k] || regions[regionOf[k]]?.area < LIMITS.small)) { label[k] = label[j]; next.push(k); } }
      frontier = next;
    }
    const left = new Uint8Array(N); let leftN = 0;
    for (let i = 0; i < N; i++) if (p.m[i] && label[i] < 0) { left[i] = 1; leftN++; }
    if (area && leftN / area > LIMITS.leftOver) {
      const where = blobs(left, W, H, 40).slice(0, 6).map((b) => ({ view: v, x: b.x, y: b.y, w: b.w, h: b.h }));
      add("U2", `${(leftN / area * 100).toFixed(1)}% of the ${v} view belongs to no part (at most ${LIMITS.leftOver * 100}%): add seeds or boxes`, { view: v, boxes: where });
    }
    const shares = {};
    parts.forEach((part, n) => {
      let c = 0; for (let i = 0; i < N; i++) if (label[i] === n) c++;
      shares[part.id] = +(c / Math.max(1, area)).toFixed(4);
      const hidden = !!part.views?.[v]?.hidden;
      if (!hidden && c / Math.max(1, area) < LIMITS.hiddenArea) add("U3", `${part.id} has no pixels in the ${v} view; give it seeds there, or mark it hidden when that view cannot show it`, { view: v });
      if (hidden && c > 0) add("U3", `${part.id} is marked hidden in the ${v} view but areas there are given to it`, { view: v });
    });
    const rgba = Buffer.alloc(N * 4);
    for (let i = 0; i < N; i++) if (label[i] >= 0) { const c = PART_COLOURS[label[i]].slice(1); rgba.set([parseInt(c.slice(0, 2), 16), parseInt(c.slice(2, 4), 16), parseInt(c.slice(4, 6), 16), 255], i * 4); }
    const png = encodeMarked(W, H, rgba, { Parts: `part-map of the ${v} view of ${spec.id ?? "?"}` });
    writeFileSync(join(out, `${v}.png`), png);
    maps[v] = { label, left };
    info[v] = { file: `${v}.png`, sha256: sha256(png), canvasSha256: turn.views[v].canvasSha256, shares, leftOver: +(leftN / Math.max(1, area)).toFixed(4) };
  }
  writeFileSync(join(out, "parts.png"), overlay(views, maps, problems));
  const report = {
    tool: "part-map.mjs", id: spec.id ?? null, parts: partsPath, partsSha256: shaOf(partsFile), turnaround: spec.turnaround, turnaroundSha256: shaOf(turnFile),
    pass: problems.length === 0, order: ids, list: parts.map((p, n) => ({ id: p.id, colour: PART_COLOURS[n], collections: p.collections ?? [] })), views: info, problems,
  };
  writeFileSync(join(out, "parts-map.json"), JSON.stringify(report, null, 2) + "\n");
  return { report, out };
}

function overlay(views, maps, problems) {
  const { width: W, height: H } = CANVAS, gap = 16, p = painter(W * 4 + gap * 3, H);
  VIEWS.forEach((v, k) => {
    const img = views[v], m = maps[v]; if (!img || !m) return;
    const ox = k * (W + gap);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, o = i * 4, a = img.data[o + 3] / 255; if (a <= 0) continue;
      let rgb = [img.data[o], img.data[o + 1], img.data[o + 2]];
      if (m.label[i] >= 0) { const c = PART_COLOURS[m.label[i]].slice(1), pc = [0, 2, 4].map((s) => parseInt(c.slice(s, s + 2), 16)); rgb = rgb.map((v2, c2) => v2 * 0.45 + pc[c2] * 0.55); }
      else if (m.left[i]) rgb = (x + y) % 6 < 3 ? [255, 0, 255] : rgb;
      const d = (y * p.W + ox + x) * 4; for (let c = 0; c < 3; c++) p.data[d + c] = Math.round(rgb[c] * a + p.data[d + c] * (1 - a));
    }
  });
  for (const pr of problems) for (const b of pr.boxes ?? []) p.box(VIEWS.indexOf(b.view) * (W + gap) + b.x, b.y, b.w, b.h, [20, 20, 20]);
  return p.png({ Parts: "part-map overlay" });
}

async function main() {
  let o;
  try { o = args(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  try {
    const { report, out } = buildPartMap(o.parts, o.root, o.out);
    if (o.json) console.log(JSON.stringify(report, null, 2));
    else {
      for (const pr of report.problems) console.log(`FAIL [${pr.code} ${pr.what}] ${pr.say}`);
      for (const p of report.list) console.log(`part ${p.id.padEnd(10)} ${p.colour}  ${Object.entries(report.views).map(([v, i]) => `${v} ${(i.shares[p.id] * 100).toFixed(1)}%`).join("  ")}`);
      console.log(`look at: ${join(out, "parts.png")} (every view with its parts painted; magenta is left over)`);
      console.log(`PART-MAP ${report.pass ? "PASS" : "FAIL"} parts=${report.list.length} problems=${report.problems.length}`);
    }
    process.exit(report.pass ? 0 : 1);
  } catch (e) {
    if (e instanceof Usage) { console.error(e.message); process.exit(2); }
    throw e;
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
