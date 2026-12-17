#!/usr/bin/env node
// Decides whether a character that was built (a Blender render, a cut 2D body) is the character in the
// owner's approved reference picture. Nothing is shown or shipped until this passes.
//
// Usage:
//   node check-likeness.mjs --reference REF.png --render RENDER.png [--out DIR] [--name WHO] [--json]
//
// Both pictures must be cut out (transparent around the character): the reference with key_sprite.py,
// the render with a transparent film. Both are scaled to the same height, feet on one line, then compared:
//   L1 shape      the outlines overlap less than MIN_IOU
//   L2 missing    a part of the reference is not in the render (an arm, a cape, a tail)
//   L3 extra      the render has a part the reference does not have (a horn, a stray mesh, a spike)
//   L4 colour     a colour is off overall, or one area has the wrong colour
//   L5 dirt       noise, scratches, specks or blotches where the reference is clean
//   L6 detail     the reference has detail there (eyes, a pattern, folds) and the render is blank
//   L7 lines      the drawn lines inside the character do not land where the reference has them
// Writes DIR/report.json, DIR/compare.png (reference | render | where they differ, boxes on each problem),
// DIR/details.png (every problem box of the reference beside the same box of the render, enlarged from the
// full-size pictures) and adds one line per run to DIR/rounds.jsonl.
// Exit: 0 the render matches, 1 it does not, 2 usage error or a picture that cannot be judged.
// The limits below are the floor. There is no flag to loosen them.

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { decodePng, encodePng } from "./lib/png.mjs";

export const LIMITS = Object.freeze({
  height: 512, // both are compared at this height
  minIou: 0.95, // L1
  minBlob: 0.0025, // L2, L3, L4: a problem area at least this share of the reference's area
  minDirtBlob: 0.0008, // L5, L6: smaller, because a speck on a face is already wrong
  medianDeltaE: 6, // L4: half of the character within this colour distance (CIE76)
  p90DeltaE: 15, // L4: nine tenths within this
  wrongColour: 25, // L4: a pixel this far off belongs to a wrong-colour area
  roughness: 6, // L5, L6: difference in local roughness (spread of L*, a*, b* in 5x5) that counts
  smooth: 4, // L5, L6: below this the area is clean (dirt is judged where the reference is clean, lost detail where the render is)
  edge: 16, // L7: L* gradient that counts as a drawn line
  minLineF1: 0.8, // L7
  minCutOut: 0.04, // a picture needs at least this share of clear pixels to be judged
});

const NAMES = { L1: "shape", L2: "missing part", L3: "extra part", L4: "colour", L5: "dirt", L6: "detail lost", L7: "lines" };

// ---- pictures -----------------------------------------------------------------------------------------
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

function load(path, what) {
  if (!existsSync(path)) throw new Usage(`${what} ${path} does not exist`);
  const buf = readFileSync(path);
  let img;
  try { img = decodePng(buf); } catch (e) { throw new Usage(`${what} ${path} is not a PNG this gate can read (${e.message}). Save it as PNG with transparency.`); }
  const { width, height, data } = img;
  let clear = 0, minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const a = data[(y * width + x) * 4 + 3];
    if (a < 128) { clear++; continue; }
    if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
  }
  if (clear / (width * height) < LIMITS.minCutOut) throw new Usage(`${what} ${path} is not cut out: the character must stand on transparent pixels (${what === "reference" ? "run key_sprite.py on the approved picture" : "render with a transparent film"})`);
  if (maxX < 0) throw new Usage(`${what} ${path} is empty`);
  return { width, height, data, box: { minX, minY, maxX, maxY }, sha256: sha256(buf), bytes: buf.length };
}

/** Samples a picture into a W x H canvas: canvas (x, y) shows source ((x - ox) / k, (y - oy) / k).
 *  Premultiplied colour; a box filter when it shrinks, bilinear when it grows. */
function resample(img, k, ox, oy, W, H) {
  const out = new Float32Array(W * H * 4), src = img.data, IW = img.width, IH = img.height;
  const px = (x, y, acc, wgt) => {
    if (x < 0 || y < 0 || x >= IW || y >= IH) return;
    const o = (y * IW + x) * 4, a = src[o + 3] / 255;
    acc[0] += (src[o] / 255) * a * wgt; acc[1] += (src[o + 1] / 255) * a * wgt; acc[2] += (src[o + 2] / 255) * a * wgt; acc[3] += a * wgt;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const acc = [0, 0, 0, 0];
    const x0 = (x - ox) / k, x1 = (x + 1 - ox) / k, y0 = (y - oy) / k, y1 = (y + 1 - oy) / k;
    if (x1 <= 0 || y1 <= 0 || x0 >= IW || y0 >= IH) continue;
    if (k <= 1) {
      for (let sy = Math.floor(y0); sy < Math.ceil(y1); sy++) for (let sx = Math.floor(x0); sx < Math.ceil(x1); sx++) {
        const wgt = (Math.min(sx + 1, x1) - Math.max(sx, x0)) * (Math.min(sy + 1, y1) - Math.max(sy, y0));
        if (wgt > 0) px(sx, sy, acc, wgt);
      }
      const area = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) acc[c] /= area;
    } else {
      const fx = (x + 0.5 - ox) / k - 0.5, fy = (y + 0.5 - oy) / k - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy;
      px(ix, iy, acc, (1 - tx) * (1 - ty)); px(ix + 1, iy, acc, tx * (1 - ty)); px(ix, iy + 1, acc, (1 - tx) * ty); px(ix + 1, iy + 1, acc, tx * ty);
    }
    out.set(acc, (y * W + x) * 4);
  }
  return out;
}

/** Both characters on one canvas at LIMITS.height. The reference is placed by its box; the render starts
 *  the same way and is then moved and scaled until the two outlines overlap most, so one extra horn or a
 *  missing foot does not shift everything else. */
function stage(ref, ren) {
  const h = LIMITS.height, bw = (b) => b.maxX - b.minX + 1, bh = (b) => b.maxY - b.minY + 1;
  const kA = h / bh(ref.box), kB0 = h / bh(ren.box);
  const W = Math.round(Math.max(bw(ref.box) * kA, bw(ren.box) * kB0) * 1.5) + 16, H = Math.round(h * 1.5);
  const place = (img, k) => ({ k, ox: (W - bw(img.box) * k) / 2 - img.box.minX * k, oy: h * 0.25 - img.box.minY * k });
  const a = place(ref, kA);
  let b = place(ren, kB0);
  // overlap at a quarter of the size, nearest pixel, alpha only
  const step = 4, alphaAt = (img, t, x, y) => { const sx = Math.floor((x + 0.5 - t.ox) / t.k), sy = Math.floor((y + 0.5 - t.oy) / t.k); return sx >= 0 && sy >= 0 && sx < img.width && sy < img.height && img.data[(sy * img.width + sx) * 4 + 3] >= 128; };
  const cells = []; for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) cells.push([x, y, alphaAt(ref, a, x, y)]);
  const iou = (t) => { let i = 0, u = 0; for (const [x, y, inA] of cells) { const inB = alphaAt(ren, t, x, y); if (inA && inB) i++; if (inA || inB) u++; } return u ? i / u : 0; };
  let best = iou(b);
  for (const [ks, d] of [[0.02, 6], [0.008, 3], [0.003, 1]]) {
    for (let round = 0; round < 60; round++) {
      let moved = false;
      for (const t of [{ ...b, k: b.k * (1 + ks) }, { ...b, k: b.k * (1 - ks) }, { ...b, ox: b.ox + d }, { ...b, ox: b.ox - d }, { ...b, oy: b.oy + d }, { ...b, oy: b.oy - d }]) {
        if (t.k !== b.k) { const cx = W / 2, fy = h * 1.25; t.ox = cx - (cx - b.ox) * (t.k / b.k); t.oy = fy - (fy - b.oy) * (t.k / b.k); }
        const v = iou(t); if (v > best + 1e-6) { best = v; b = t; moved = true; }
      }
      if (!moved) break;
    }
  }
  return { W, H, A: resample(ref, a.k, a.ox, a.oy, W, H), B: resample(ren, b.k, b.ox, b.oy, W, H), ta: a, tb: b, fit: { scale: +(b.k / kB0).toFixed(4) } };
}

// ---- measures -----------------------------------------------------------------------------------------
function lab(r, g, b) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
const mask = (C, W, H) => { const m = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) m[i] = C[i * 4 + 3] >= 0.5 ? 1 : 0; return m; };
function morph(m, W, H, r, grow) {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let hit = !grow;
    for (let dy = -r; dy <= r && hit !== grow; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const X = x + dx, Y = y + dy, v = X >= 0 && Y >= 0 && X < W && Y < H ? m[Y * W + X] : 0;
      if (grow && v) { hit = true; break; }
      if (!grow && !v) { hit = false; break; }
    }
    out[y * W + x] = hit ? 1 : 0;
  }
  return out;
}
const open = (m, W, H, r) => morph(morph(m, W, H, r, false), W, H, r, true);
function blobs(m, W, H, min) {
  const seen = new Uint8Array(W * H), out = [];
  for (let i = 0; i < W * H; i++) {
    if (!m[i] || seen[i]) continue;
    const stack = [i]; seen[i] = 1;
    let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0; const members = [];
    while (stack.length) {
      const j = stack.pop(), x = j % W, y = (j / W) | 0; n++; members.push(j);
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      for (const k of [j - 1, j + 1, j - W, j + W]) if (k >= 0 && k < W * H && m[k] && !seen[k] && Math.abs((k % W) - x) <= 1) { seen[k] = 1; stack.push(k); }
    }
    if (n >= min) out.push({ area: n, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, members });
  }
  return out.sort((a, b) => b.area - a.area);
}
/** Box mean of a per-pixel value over radius r, counted only where `inside` is set. */
function boxMean(v, inside, W, H, r) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const X = x + dx, Y = y + dy;
      if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
      const k = Y * W + X; if (!inside[k]) continue; s += v[k]; n++;
    }
    out[y * W + x] = n ? s / n : 0;
  }
  return out;
}
const pct = (arr, q) => { if (!arr.length) return 0; const s = Float64Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const hex = (rgb) => "#" + rgb.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, "0")).join("");

export function compare(refPath, renderPath) {
  const ref = load(refPath, "reference"), ren = load(renderPath, "render");
  const { W, H, A, B, ta, tb } = stage(ref, ren);
  const N = W * H, mA = mask(A, W, H), mB = mask(B, W, H);
  let inter = 0, union = 0, areaA = 0;
  for (let i = 0; i < N; i++) { inter += mA[i] & mB[i]; union += mA[i] | mB[i]; areaA += mA[i]; }
  const iou = union ? inter / union : 0;
  const minBlob = Math.max(12, Math.round(LIMITS.minBlob * areaA)), minDirt = Math.max(6, Math.round(LIMITS.minDirtBlob * areaA));
  const problems = [];
  const add = (code, b, say) => problems.push({ code, what: NAMES[code], x: b.x, y: b.y, w: b.w, h: b.h, area: +(b.area / areaA).toFixed(4), say });

  if (iou < LIMITS.minIou) problems.push({ code: "L1", what: NAMES.L1, area: +(1 - iou).toFixed(4), say: `the outlines overlap ${(iou * 100).toFixed(1)}%, at least ${LIMITS.minIou * 100}% is needed: proportions, pose or view differ` });
  const only = (p, q) => { const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = p[i] && !q[i] ? 1 : 0; return open(m, W, H, 2); };
  for (const b of blobs(only(mA, mB), W, H, minBlob)) add("L2", b, "the reference has a part here that the render does not");
  for (const b of blobs(only(mB, mA), W, H, minBlob)) add("L3", b, "the render has something here that the reference does not");

  // colours inside both outlines, away from the edges
  const both = new Uint8Array(N); for (let i = 0; i < N; i++) both[i] = mA[i] & mB[i];
  const core = morph(both, W, H, 3, false);
  const labOf = (C) => { const L = new Float32Array(N), a = new Float32Array(N), b = new Float32Array(N), rgb = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) { const al = C[i * 4 + 3]; if (al <= 0) continue; const r = C[i * 4] / al, g = C[i * 4 + 1] / al, bl = C[i * 4 + 2] / al; rgb.set([r, g, bl], i * 3); [L[i], a[i], b[i]] = lab(r, g, bl); }
    return { L, a, b, rgb }; };
  const la = labOf(A), lb = labOf(B);
  const sm = (x) => boxMean(x, both, W, H, 2);
  const [sLa, saa, sba, sLb, sab, sbb] = [sm(la.L), sm(la.a), sm(la.b), sm(lb.L), sm(lb.a), sm(lb.b)];
  const dE = new Float32Array(N), list = [];
  for (let i = 0; i < N; i++) if (core[i]) { dE[i] = Math.hypot(sLa[i] - sLb[i], saa[i] - sab[i], sba[i] - sbb[i]); list.push(dE[i]); }
  const median = pct(list, 0.5), p90 = pct(list, 0.9);
  if (median > LIMITS.medianDeltaE || p90 > LIMITS.p90DeltaE) problems.push({ code: "L4", what: NAMES.L4, area: 1, say: `colours are off overall: median distance ${median.toFixed(1)} (at most ${LIMITS.medianDeltaE}), worst tenth ${p90.toFixed(1)} (at most ${LIMITS.p90DeltaE}); light, shading or paint differ` });
  const wrong = new Uint8Array(N); for (let i = 0; i < N; i++) wrong[i] = core[i] && dE[i] > LIMITS.wrongColour ? 1 : 0;
  for (const b of blobs(open(wrong, W, H, 1), W, H, minBlob)) {
    const mean = (rgb) => { const s = [0, 0, 0]; for (const j of b.members) for (let k = 0; k < 3; k++) s[k] += rgb[j * 3 + k]; return s.map((v) => v / b.members.length); };
    add("L4", b, `wrong colour: the reference is ${hex(mean(la.rgb))} here, the render ${hex(mean(lb.rgb))}`);
  }

  // roughness: noise and specks the reference does not have, or detail the render lost
  // local spread of L*, a* and b* together in 5x5: specks of another hue count as much as dark ones
  const spread = (ch) => { const m = boxMean(ch, both, W, H, 2), sq = boxMean(Float32Array.from(ch, (v) => v * v), both, W, H, 2); return Float32Array.from(m, (v, i) => Math.max(0, sq[i] - v * v)); };
  const rough = (c) => { const [x, y, z] = [spread(c.L), spread(c.a), spread(c.b)]; return Float32Array.from(x, (v, i) => Math.sqrt(v + y[i] + z[i])); };
  const ra = rough(la), rb = rough(lb);
  const dirt = new Uint8Array(N), lost = new Uint8Array(N);
  for (let i = 0; i < N; i++) if (core[i]) { dirt[i] = ra[i] < LIMITS.smooth && rb[i] - ra[i] > LIMITS.roughness ? 1 : 0; lost[i] = rb[i] < LIMITS.smooth && ra[i] - rb[i] > LIMITS.roughness ? 1 : 0; }
  for (const b of blobs(open(dirt, W, H, 1), W, H, minDirt)) add("L5", b, "dirt: noise, scratches or specks where the reference is clean");
  for (const b of blobs(open(lost, W, H, 1), W, H, minDirt)) add("L6", b, "detail lost: the reference has eyes, a pattern or lines here and the render is blank");

  // drawn lines inside the character
  const edges = (L) => { const e = new Uint8Array(N), s = boxMean(L, both, W, H, 1);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!core[i]) continue;
      const gx = s[i + 1 - W] + 2 * s[i + 1] + s[i + 1 + W] - s[i - 1 - W] - 2 * s[i - 1] - s[i - 1 + W];
      const gy = s[i - 1 + W] + 2 * s[i + W] + s[i + 1 + W] - s[i - 1 - W] - 2 * s[i - W] - s[i + 1 - W];
      e[i] = Math.hypot(gx, gy) / 4 > LIMITS.edge ? 1 : 0; }
    return e; };
  const eA = edges(la.L), eB = edges(lb.L), nearA = morph(eA, W, H, 2, true), nearB = morph(eB, W, H, 2, true);
  let nA = 0, nB = 0, hitA = 0, hitB = 0;
  for (let i = 0; i < N; i++) { nA += eA[i]; nB += eB[i]; if (eA[i] && nearB[i]) hitA++; if (eB[i] && nearA[i]) hitB++; }
  const recall = nA ? hitA / nA : 1, precision = nB ? hitB / nB : 1, f1 = recall + precision ? (2 * recall * precision) / (recall + precision) : 0;
  if (f1 < LIMITS.minLineF1) problems.push({ code: "L7", what: NAMES.L7, area: +(1 - f1).toFixed(4), say: `the lines inside match ${(f1 * 100).toFixed(0)}% (at least ${LIMITS.minLineF1 * 100}%): ${(recall * 100).toFixed(0)}% of the reference's lines are drawn, ${(precision * 100).toFixed(0)}% of the render's lines belong there` });

  return { ref, ren, W, H, A, B, ta, tb, mA, mB, dE, problems,
    scores: { shapeOverlap: +iou.toFixed(4), colourMedian: +median.toFixed(2), colourWorstTenth: +p90.toFixed(2), lineMatch: +f1.toFixed(4), linesDrawn: +recall.toFixed(4), linesBelonging: +precision.toFixed(4) } };
}

// ---- the picture the agent and the owner look at -------------------------------------------------------
function comparePicture(r) {
  const { W, H, A, B, mA, mB, dE, problems } = r, gap = 12, out = Buffer.alloc((W * 3 + gap * 2) * H * 4), OW = W * 3 + gap * 2;
  const bg = [236, 236, 240];
  for (let i = 0; i < OW * H; i++) out.set([...bg, 255], i * 4);
  const put = (x, y, rgb) => { if (x < 0 || y < 0 || x >= OW || y >= H) return; out.set([rgb[0], rgb[1], rgb[2], 255], (y * OW + x) * 4); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    for (const [C, off] of [[A, 0], [B, W + gap]]) { const a = C[i * 4 + 3]; put(x + off, y, [0, 1, 2].map((k) => Math.round((C[i * 4 + k] + (1 - a) * (bg[k] / 255)) * 255))); }
    let heat = bg;
    if (mA[i] && !mB[i]) heat = [40, 90, 230]; else if (mB[i] && !mA[i]) heat = [230, 60, 40];
    else if (mA[i] && mB[i]) { const t = Math.min(1, dE[i] / 40); heat = [Math.round(200 + 55 * t), Math.round(200 * (1 - t)), Math.round(200 * (1 - t))]; }
    put(x + 2 * (W + gap), y, heat);
  }
  const colours = { L2: [40, 90, 230], L3: [230, 60, 40], L4: [240, 160, 0], L5: [200, 0, 200], L6: [0, 160, 160] };
  for (const p of problems) if (p.w) for (const off of [0, W + gap, 2 * (W + gap)]) for (let t = 0; t < 2; t++) {
    const c = colours[p.code];
    for (let x = p.x - t; x <= p.x + p.w + t; x++) { put(off + x, p.y - t, c); put(off + x, p.y + p.h + t, c); }
    for (let y = p.y - t; y <= p.y + p.h + t; y++) { put(off + p.x - t, y, c); put(off + p.x + p.w + t, y, c); }
  }
  return encodePng(OW, H, out);
}

// ---- the close look: each problem box, reference beside render, from the full-size pictures --------------
const BOX_COLOURS = { L2: [40, 90, 230], L3: [230, 60, 40], L4: [240, 160, 0], L5: [200, 0, 200], L6: [0, 160, 160] };
function detailsPicture(r, most = 16) {
  const boxed = r.problems.filter((p) => p.w).sort((p, q) => q.area - p.area).slice(0, most);
  if (!boxed.length) return null;
  const T = 260, gap = 8, pair = T * 2 + gap, cols = 2, rows = Math.ceil(boxed.length / cols), band = 6;
  const OW = cols * pair + (cols + 1) * gap * 2, OH = rows * (T + band) + (rows + 1) * gap * 2, out = Buffer.alloc(OW * OH * 4);
  for (let i = 0; i < OW * OH; i++) out.set([48, 50, 56, 255], i * 4);
  const bilinear = (img, fx, fy) => { const acc = [0, 0, 0, 0], ix = Math.floor(fx - 0.5), iy = Math.floor(fy - 0.5), tx = fx - 0.5 - ix, ty = fy - 0.5 - iy;
    for (const [dx, dy, w] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
      const x = ix + dx, y = iy + dy; if (x < 0 || y < 0 || x >= img.width || y >= img.height) continue;
      const o = (y * img.width + x) * 4, a = img.data[o + 3] / 255; for (let c = 0; c < 3; c++) acc[c] += (img.data[o + c] / 255) * a * w; acc[3] += a * w; }
    return acc; };
  const list = [];
  boxed.forEach((p, n) => {
    const side = Math.max(p.w, p.h, 24) * 1.6, cx = p.x + p.w / 2, cy = p.y + p.h / 2, x0 = cx - side / 2, y0 = cy - side / 2, k = side / T;
    const col = n % cols, row = Math.floor(n / cols), X = gap * 2 + col * (pair + gap * 2), Y = gap * 2 + row * (T + band + gap * 2);
    const c = BOX_COLOURS[p.code] ?? [255, 255, 255];
    for (const [img, t, off] of [[r.ref, r.ta, 0], [r.ren, r.tb, T + gap]]) {
      for (let v = 0; v < T; v++) for (let u = 0; u < T; u++) {
        const ex = x0 + (u + 0.5) * k, ey = y0 + (v + 0.5) * k, chk = ((u >> 4) + (v >> 4)) & 1 ? 214 : 236;
        const s = bilinear(img, (ex - t.ox) / t.k, (ey - t.oy) / t.k);
        const px = [0, 1, 2].map((i) => Math.round(Math.min(1, s[i] + (1 - s[3]) * (chk / 255)) * 255));
        out.set([...px, 255], ((Y + band + v) * OW + X + off + u) * 4);
      }
      for (let u = 0; u < T; u++) for (let b = 0; b < band; b++) out.set([...c, 255], ((Y + b) * OW + X + off + u) * 4);
      // the problem box itself, thin, inside the tile
      const bx0 = Math.round((p.x - x0) / k), by0 = Math.round((p.y - y0) / k), bx1 = Math.round((p.x + p.w - x0) / k), by1 = Math.round((p.y + p.h - y0) / k);
      const dot = (x, y) => { if (x >= 0 && y >= 0 && x < T && y < T && ((x + y) & 3) < 2) out.set([...c, 255], ((Y + band + y) * OW + X + off + x) * 4); };
      for (let x = bx0; x <= bx1; x++) { dot(x, by0); dot(x, by1); } for (let y = by0; y <= by1; y++) { dot(bx0, y); dot(bx1, y); }
    }
    list.push({ tile: n + 1, row: row + 1, column: col + 1, code: p.code, what: p.what, x: p.x, y: p.y, w: p.w, h: p.h });
  });
  return { png: encodePng(OW, OH, out), list };
}

class Usage extends Error {}

// ---- command line ---------------------------------------------------------------------------------------
const isMain = !!process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const argv = process.argv.slice(2), value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const refPath = value("--reference"), renPath = value("--render");
  const loosen = argv.filter((a) => a.startsWith("--") && !["--reference", "--render", "--out", "--name", "--json"].includes(a));
  if (!refPath || !renPath || loosen.length) {
    console.error(`usage: node check-likeness.mjs --reference REF.png --render RENDER.png [--out DIR] [--name WHO] [--json]${loosen.length ? `\n  unknown ${loosen.join(" ")}: the limits cannot be changed` : ""}`);
    process.exit(2);
  }
  try {
    const r = compare(resolve(refPath), resolve(renPath));
    const out = resolve(value("--out") || join(dirname(resolve(renPath)), `${basename(renPath).replace(/\.png$/i, "")}.likeness`));
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "compare.png"), comparePicture(r));
    const close = detailsPicture(r);
    if (close) writeFileSync(join(out, "details.png"), close.png);
    const sidecar = resolve(renPath).replace(/\.png$/i, ".json");
    let made = null; try { made = existsSync(sidecar) ? JSON.parse(readFileSync(sidecar, "utf8")) : null; } catch { made = null; }
    const report = {
      gate: "check-likeness", version: 1, name: value("--name") || null, pass: r.problems.length === 0, checkedAt: new Date().toISOString(),
      reference: { path: resolve(refPath), sha256: r.ref.sha256 }, render: { path: resolve(renPath), sha256: r.ren.sha256, madeFrom: made },
      limits: LIMITS, scores: r.scores, problems: r.problems.map(({ members, ...p }) => p), picture: join(out, "compare.png"),
      details: close ? { picture: join(out, "details.png"), tiles: close.list } : null,
    };
    writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
    const codes = {}; for (const p of report.problems) codes[p.code] = (codes[p.code] ?? 0) + 1;
    appendFileSync(join(out, "rounds.jsonl"), JSON.stringify({ at: report.checkedAt, pass: report.pass, problems: report.problems.length, codes, scores: report.scores, render: report.render.sha256 }) + "\n");
    if (argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
    else {
      for (const p of report.problems) console.log(`FAIL [${p.code} ${p.what}]${p.w ? ` at x=${p.x} y=${p.y} ${p.w}x${p.h}` : ""} ${p.say}`);
      const s = r.scores;
      console.log(`shape ${(s.shapeOverlap * 100).toFixed(1)}% | colour median ${s.colourMedian} worst tenth ${s.colourWorstTenth} | lines ${(s.lineMatch * 100).toFixed(0)}%`);
      if (report.details) console.log(`look closely: ${report.details.picture} (${report.details.tiles.length} pairs, reference left, render right)`);
      console.log(`LIKENESS ${report.pass ? "PASS" : "FAIL"} problems=${report.problems.length} picture=${report.picture}`);
    }
    process.exit(report.pass ? 0 : 1);
  } catch (e) {
    if (e instanceof Usage) { console.error(`LIKENESS cannot judge: ${e.message}`); process.exit(2); }
    throw e;
  }
}
