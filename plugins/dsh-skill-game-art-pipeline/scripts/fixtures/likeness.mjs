// Owns the likeness gate's fixture pictures: one painted cartoon figure and one change per refusal class.
// Painted here, never shipped. The "render" is always the same figure at another size and position,
// so the gate must line them up before it judges.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodePng } from "../lib/png.mjs";

const SKIN = [242, 201, 160], HAIR = [90, 58, 138], SUIT = [48, 96, 192], CAPE = [176, 32, 48], BOOT = [80, 48, 32], BELT = [236, 196, 40], INK = [32, 32, 40], EYE = [24, 24, 30];

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** The parts, back to front, in figure units: x from the centre line, y from the top, height 1. */
function parts(v) {
  const hs = v.headScale ?? 1, P = [];
  P.push({ id: "cape", colour: v.cape ?? CAPE, hit: (x, y) => y >= 0.35 && y <= 0.76 && Math.abs(x) <= 0.13 + (y - 0.35) * 0.25 });
  if (!v.noLeftArm) P.push({ id: "armL", colour: SKIN, hit: (x, y) => x >= -0.23 && x <= -0.14 && y >= 0.36 && y <= 0.62 });
  P.push({ id: "armR", colour: SKIN, hit: (x, y) => x >= 0.14 && x <= 0.23 && y >= 0.36 && y <= 0.62 });
  P.push({ id: "legL", colour: BOOT, hit: (x, y) => x >= -0.11 && x <= -0.02 && y >= 0.66 && y <= 0.98 });
  P.push({ id: "legR", colour: BOOT, hit: (x, y) => x >= 0.02 && x <= 0.11 && y >= 0.66 && y <= 0.98 });
  P.push({ id: "suit", colour: SUIT, hit: (x, y) => Math.abs(x) <= 0.135 && y >= 0.33 && y <= 0.69 });
  P.push({ id: "belt", colour: BELT, hit: (x, y) => Math.abs(x) <= 0.135 && y >= 0.55 && y <= 0.59 });
  const hy = 0.2, hr = 0.15 * hs;
  P.push({ id: "head", colour: SKIN, hit: (x, y) => x * x + (y - hy) ** 2 <= hr * hr });
  P.push({ id: "hair", colour: HAIR, hit: (x, y) => x * x + (y - hy) ** 2 <= (hr * 1.04) ** 2 && y <= hy - hr * 0.25 });
  if (v.horn) P.push({ id: "horn", colour: [230, 230, 220], hit: (x, y) => y <= hy - hr * 0.8 && y >= hy - hr * 1.9 && Math.abs(x - 0.05) <= (y - (hy - hr * 1.9)) * 0.35 });
  if (!v.noEyes) for (const ex of [-0.055, 0.055]) P.push({ id: "eye", colour: EYE, ink: false, hit: (x, y) => ((x - ex) / 0.022) ** 2 + ((y - hy - 0.01) / 0.034) ** 2 <= 1 });
  return P;
}

/** Paints the figure `size` pixels tall at (ox, oy) on a transparent canvas, 2x2 samples a pixel. */
export function paint(w, h, size, ox, oy, v = {}) {
  const P = parts(v), data = Buffer.alloc(w * h * 4), line = v.noLines ? 0 : (v.line ?? 0.008), r = rng(v.seed ?? 7);
  const top = (x, y) => { for (let k = P.length - 1; k >= 0; k--) if (P[k].hit(x, y)) return P[k]; return null; };
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const acc = [0, 0, 0, 0];
    for (const [sx, sy] of [[0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75]]) {
      const x = (px + sx - ox) / size, y = (py + sy - oy) / size, p = top(x, y);
      if (!p) continue;
      let c = p.colour;
      if (line && p.ink !== false) for (const [dx, dy] of [[line, 0], [-line, 0], [0, line], [0, -line]]) { const q = top(x + dx, y + dy); if (q !== p && q?.ink !== false) { c = INK; break; } }
      const shade = 1 - (v.shade ?? 0) * y;
      for (let k = 0; k < 3; k++) acc[k] += c[k] * shade; acc[3] += 1;
    }
    if (!acc[3]) continue;
    const o = (py * w + px) * 4;
    for (let k = 0; k < 3; k++) data[o + k] = Math.max(0, Math.min(255, Math.round(acc[k] / acc[3] + (v.grain ? (r() - 0.5) * v.grain : 0))));
    data[o + 3] = Math.round((acc[3] / 4) * 255);
  }
  if (v.dirt) { // a patch of specks on the suit
    const cx = ox + 0.06 * size, cy = oy + 0.45 * size, R = 0.05 * size;
    for (let py = Math.floor(cy - R); py < cy + R; py++) for (let px = Math.floor(cx - R); px < cx + R; px++) {
      if (r() > 0.45) continue; const o = (py * w + px) * 4; if (!data[o + 3]) continue; const d = (r() - 0.5) * 160;
      for (let k = 0; k < 3; k++) data[o + k] = Math.max(0, Math.min(255, data[o + k] + d));
    }
  }
  if (v.opaque) for (let i = 0; i < w * h; i++) if (!data[i * 4 + 3]) data.set([255, 255, 255, 255], i * 4);
  return encodePng(w, h, data);
}

export const LIKENESS_CASES = [
  { name: "same-figure-other-size", render: { grain: 4 }, exit: 0, codes: [] },
  { name: "soft-light", render: { shade: 0.08 }, exit: 0, codes: [] },
  { name: "dirt-on-suit", render: { dirt: true }, exit: 1, codes: ["L5"] },
  { name: "cape-wrong-colour", render: { cape: [40, 150, 60] }, exit: 1, include: ["L4"] },
  { name: "arm-missing", render: { noLeftArm: true }, exit: 1, include: ["L2"] },
  { name: "horn-added", render: { horn: true }, exit: 1, include: ["L3"] },
  { name: "head-too-big", render: { headScale: 1.3 }, exit: 1, include: ["L3"] },
  { name: "eyes-not-drawn", render: { noEyes: true }, exit: 1, include: ["L6"] },
  { name: "no-ink-lines", render: { noLines: true }, exit: 1, include: ["L7"] },
  { name: "reference-not-cut-out", reference: { opaque: true }, exit: 2, codes: [] },
];

export function buildLikenessCase(root, c) {
  const dir = join(root, c.name); mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "reference.png"), paint(420, 520, 470, 210, 25, { ...(c.reference ?? {}), seed: 3 }));
  writeFileSync(join(dir, "render.png"), paint(760, 860, 700, 300, 120, { ...(c.render ?? {}), seed: 11 }));
  return dir;
}
