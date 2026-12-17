#!/usr/bin/env node
// Decides whether a place that was built (a Blender scene, a Godot stage, the layers of a 2D world) is the place
// in the owner's reference picture, seen from the same spot. Nothing is shown or shipped until this passes.
//
// Usage:
//   node check-place.mjs --reference REF.png --render RENDER.png [--out DIR] [--name WHERE] [--json]
//
// Both pictures fill their frame. The render is the place as the game shows it, from the view the reference
// shows. Both are brought to the same width; a small camera difference is found and taken out first.
//   W1 layout     the big shapes and lines of the place are not where the reference has them
//   W2 colour     the colours are off overall, or one area has the wrong colour
//   W3 thing      something the reference has is missing there, or the render has something the reference does not
//   W4 dirt       noise, scratches or specks where the reference is clean
//   W5 framing    another shape of picture, or a camera that is moved, turned or zoomed against the reference
//   W6 detail     the reference has detail there (windows, planks, leaves) and the render is blank
// Writes DIR/report.json, DIR/compare.png (reference | render | where they differ, boxes on each problem),
// DIR/details.png (each problem box of the reference beside the same box of the render, enlarged) and adds one
// line per run to DIR/rounds.jsonl.
// Exit: 0 the place matches, 1 it does not, 2 usage error or a picture that cannot be judged.
// The limits below are the floor. There is no flag to loosen them.

import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { decodePng, encodePng } from "./lib/png.mjs";

export const LIMITS = Object.freeze({
  width: 512, // both are compared at this width
  maxAspectGap: 0.03, // W5: the two pictures' width/height may differ this much
  maxScaleGap: 0.02, // W5: the camera may be this much closer or farther
  maxShift: 0.02, // W5: and moved this share of the width
  edge: 12, // W1: L* gradient that counts as a line or the edge of a shape
  lineTolerance: 4, // W1: pixels a line may be off at 512 wide
  minLineF1: 0.7, // W1
  cell: 32, // W2, W3: the place is judged in squares of this size
  medianDeltaE: 8, // W2: half of the squares within this colour distance (CIE76)
  p90DeltaE: 16, // W2: nine tenths within this
  wrongColour: 22, // W2: a square this far off has the wrong colour
  thingEdges: 0.07, // W3: share of line pixels by which a square differs when something is there in one only
  thingColour: 9, // W3: ... and its colour moved at least this much
  roughness: 6, // W4, W6: difference in local roughness (spread of L*, a*, b* in 5x5) that counts
  smooth: 4, // W4, W6: below this the area is clean
  minDirt: 0.0015, // W4, W6: an area at least this share of the picture
  maxClear: 0.2, // a place picture may have at most this share of clear pixels
});

const NAMES = { W1: "layout", W2: "colour", W3: "thing", W4: "dirt", W5: "framing", W6: "detail lost" };
class Usage extends Error {}

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
function load(path, what) {
  if (!existsSync(path)) throw new Usage(`${what} ${path} does not exist`);
  const buf = readFileSync(path);
  let img;
  try { img = decodePng(buf); } catch (e) { throw new Usage(`${what} ${path} is not a PNG this gate can read (${e.message})`); }
  let clear = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] < 128) clear++;
  if (clear / (img.width * img.height) > LIMITS.maxClear) throw new Usage(`${what} ${path} does not fill its frame: a place is judged as a whole picture. A cut-out character goes to check-likeness.mjs`);
  return { ...img, sha256: sha256(buf) };
}

/** Samples a picture at (x, y) in its own pixels, bilinear, over a mid grey where it is clear. */
function sample(img, x, y) {
  const W = img.width, H = img.height, fx = Math.max(0, Math.min(W - 1.001, x - 0.5)), fy = Math.max(0, Math.min(H - 1.001, y - 0.5));
  const ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, out = [0, 0, 0];
  for (const [dx, dy, w] of [[0, 0, (1 - tx) * (1 - ty)], [1, 0, tx * (1 - ty)], [0, 1, (1 - tx) * ty], [1, 1, tx * ty]]) {
    const o = ((iy + dy) * W + ix + dx) * 4, a = img.data[o + 3] / 255;
    for (let c = 0; c < 3; c++) out[c] += ((img.data[o + c] / 255) * a + 0.5 * (1 - a)) * w;
  }
  return out;
}
/** The picture at W x H; t moves and scales the render about the middle (k > 1 shows it bigger). */
function canvas(img, W, H, t = { k: 1, dx: 0, dy: 0 }) {
  const out = new Float32Array(W * H * 3), sx = img.width / W, sy = img.height / H;
  // box filter when shrinking a lot, so a fine pattern is not read as noise
  const taps = Math.max(1, Math.min(4, Math.round(Math.max(sx, sy) / t.k)));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const acc = [0, 0, 0];
    for (let j = 0; j < taps; j++) for (let i = 0; i < taps; i++) {
      const cx = (x + (i + 0.5) / taps - W / 2 - t.dx) / t.k + W / 2, cy = (y + (j + 0.5) / taps - H / 2 - t.dy) / t.k + H / 2;
      const s = sample(img, cx * sx, cy * sy); acc[0] += s[0]; acc[1] += s[1]; acc[2] += s[2];
    }
    out.set(acc.map((v) => v / (taps * taps)), (y * W + x) * 3);
  }
  return out;
}

function lab(r, g, b) {
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, Y = R * 0.2126 + G * 0.7152 + B * 0.0722, Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
const labOf = (C, N) => { const L = new Float32Array(N), a = new Float32Array(N), b = new Float32Array(N); for (let i = 0; i < N; i++) [L[i], a[i], b[i]] = lab(C[i * 3], C[i * 3 + 1], C[i * 3 + 2]); return { L, a, b }; };
function boxMean(v, W, H, r) {
  const out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0, n = 0;
    for (let dy = -r; dy <= r; dy++) { const Y = y + dy; if (Y < 0 || Y >= H) continue; for (let dx = -r; dx <= r; dx++) { const X = x + dx; if (X < 0 || X >= W) continue; s += v[Y * W + X]; n++; } }
    out[y * W + x] = s / n;
  }
  return out;
}
function morph(m, W, H, r, grow) {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let hit = !grow;
    for (let dy = -r; dy <= r && hit !== grow; dy++) for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const X = x + dx, Y = y + dy, v = X >= 0 && Y >= 0 && X < W && Y < H ? m[Y * W + X] : grow ? 0 : 1;
      if (grow && v) { hit = true; break; }
      if (!grow && !v) { hit = false; break; }
    }
    out[y * W + x] = hit ? 1 : 0;
  }
  return out;
}
function blobs(m, W, H, min) {
  const seen = new Uint8Array(W * H), out = [];
  for (let i = 0; i < W * H; i++) {
    if (!m[i] || seen[i]) continue;
    const stack = [i]; seen[i] = 1;
    let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
    while (stack.length) {
      const j = stack.pop(), x = j % W, y = (j / W) | 0; n++;
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
      for (const k of [j - 1, j + 1, j - W, j + W]) if (k >= 0 && k < W * H && m[k] && !seen[k] && Math.abs((k % W) - x) <= 1) { seen[k] = 1; stack.push(k); }
    }
    if (n >= min) out.push({ area: n, x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return out.sort((a, b) => b.area - a.area);
}
const pct = (arr, q) => { if (!arr.length) return 0; const s = Float64Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const hex = (rgb) => "#" + rgb.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, "0")).join("");
function edgesOf(L, W, H) {
  const s = boxMean(L, W, H, 1), e = new Uint8Array(W * H);
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const i = y * W + x;
    const gx = s[i + 1 - W] + 2 * s[i + 1] + s[i + 1 + W] - s[i - 1 - W] - 2 * s[i - 1] - s[i - 1 + W];
    const gy = s[i - 1 + W] + 2 * s[i + W] + s[i + 1 + W] - s[i - 1 - W] - 2 * s[i - W] - s[i + 1 - W];
    e[i] = Math.hypot(gx, gy) / 4 > LIMITS.edge ? 1 : 0;
  }
  return e;
}

/** The camera difference: the move and zoom of the render that lines its shapes up with the reference best.
 *  Searched on small pictures, coarse first and then fine around the best. */
function findCamera(ref, ren, W, H) {
  const w = 128, h = Math.max(8, Math.round((128 * H) / W));
  const asImage = (C, cw, chh) => { const data = Buffer.alloc(cw * chh * 4); for (let i = 0; i < cw * chh; i++) data.set([C[i * 3] * 255, C[i * 3 + 1] * 255, C[i * 3 + 2] * 255, 255].map(Math.round), i * 4); return { width: cw, height: chh, data }; };
  const small = asImage(canvas(ren, w * 2, h * 2), w * 2, h * 2);
  const grad = (C) => { const L = new Float32Array(w * h), g = new Float32Array(w * h); // plain brightness is enough to line two pictures up
    for (let i = 0; i < w * h; i++) L[i] = 100 * (0.2126 * C[i * 3] + 0.7152 * C[i * 3 + 1] + 0.0722 * C[i * 3 + 2]);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; g[i] = Math.hypot(L[i + 1] - L[i - 1], L[i + w] - L[i - w]); } return g; };
  const a = grad(canvas(ref, w, h)), ma = a.reduce((s, v) => s + v, 0) / a.length;
  const score = (t) => { const b = grad(canvas(small, w, h, t)), mb = b.reduce((s, v) => s + v, 0) / b.length;
    let num = 0, va = 0, vb = 0; for (let i = 0; i < a.length; i++) { const p = a[i] - ma, q = b[i] - mb; num += p * q; va += p * p; vb += q * q; }
    return num / Math.sqrt(va * vb || 1); };
  const cost = (t) => Math.abs(t.k - 1) * 50 + Math.abs(t.dx) + Math.abs(t.dy);
  let best = { k: 1, dx: 0, dy: 0 }; best.score = score(best);
  const tryIt = (t) => { const v = score(t); if (v > best.score + 1e-6 || (Math.abs(v - best.score) <= 1e-6 && cost(t) < cost(best))) best = { ...t, score: v }; };
  for (const k of [0.94, 0.96, 0.98, 1, 1.02, 1.04, 1.06]) for (let dy = -6; dy <= 6; dy += 2) for (let dx = -6; dx <= 6; dx += 2) tryIt({ k, dx, dy });
  const c = { ...best };
  for (const k of [c.k - 0.01, c.k, c.k + 0.01]) for (let dy = c.dy - 1; dy <= c.dy + 1; dy++) for (let dx = c.dx - 1; dx <= c.dx + 1; dx++) tryIt({ k, dx, dy });
  return { k: best.k, dx: (best.dx * W) / w, dy: (best.dy * W) / w };
}

export function compare(refPath, renderPath) {
  const ref = load(refPath, "reference"), ren = load(renderPath, "render");
  const W = LIMITS.width, H = Math.round((W * ref.height) / ref.width), N = W * H, area = N;
  const problems = [];
  const add = (code, b, say) => problems.push({ code, what: NAMES[code], x: b.x, y: b.y, w: b.w, h: b.h, area: +(b.area / area).toFixed(4), say });
  const aspectGap = Math.abs(ren.width / ren.height / (ref.width / ref.height) - 1);
  const cam = findCamera(ref, ren, W, H);
  if (aspectGap > LIMITS.maxAspectGap) problems.push({ code: "W5", what: NAMES.W5, area: 1, say: `the render is ${ren.width}x${ren.height}, the reference ${ref.width}x${ref.height}: another shape of picture. Render with the reference's proportions` });
  const moved = Math.hypot(cam.dx, cam.dy) / W;
  if (Math.abs(cam.k - 1) > LIMITS.maxScaleGap || moved > LIMITS.maxShift) problems.push({ code: "W5", what: NAMES.W5, area: 1, say: `the camera differs: the render must be ${cam.k > 1 ? "closer" : "farther"} by ${(Math.abs(cam.k - 1) * 100).toFixed(0)}% and moved ${(moved * 100).toFixed(1)}% of the width (${cam.dx > 0 ? "right" : "left"} ${Math.abs(cam.dx).toFixed(0)}, ${cam.dy > 0 ? "down" : "up"} ${Math.abs(cam.dy).toFixed(0)} px at ${W} wide) to show the place the way the reference does` });
  const A = canvas(ref, W, H), B = canvas(ren, W, H, cam);
  const la = labOf(A, N), lb = labOf(B, N);

  // W1: the big shapes and lines
  const eA = edgesOf(la.L, W, H), eB = edgesOf(lb.L, W, H), nearA = morph(eA, W, H, LIMITS.lineTolerance, true), nearB = morph(eB, W, H, LIMITS.lineTolerance, true);
  let nA = 0, nB = 0, hitA = 0, hitB = 0;
  for (let i = 0; i < N; i++) { nA += eA[i]; nB += eB[i]; if (eA[i] && nearB[i]) hitA++; if (eB[i] && nearA[i]) hitB++; }
  const recall = nA ? hitA / nA : 1, precision = nB ? hitB / nB : 1, f1 = recall + precision ? (2 * recall * precision) / (recall + precision) : 0;
  if (f1 < LIMITS.minLineF1) problems.push({ code: "W1", what: NAMES.W1, area: +(1 - f1).toFixed(4), say: `the shapes and lines match ${(f1 * 100).toFixed(0)}% (at least ${LIMITS.minLineF1 * 100}%): ${(recall * 100).toFixed(0)}% of the reference's lines are there, ${(precision * 100).toFixed(0)}% of the render's lines belong there` });

  // W2, W3: square by square
  const C = LIMITS.cell, cw = Math.ceil(W / C), ch = Math.ceil(H / C), cells = [], dE = new Float32Array(cw * ch), thing = new Uint8Array(cw * ch), wrong = new Uint8Array(cw * ch), means = [];
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    const s = new Float64Array(10); let n = 0;
    for (let y = cy * C; y < Math.min(H, (cy + 1) * C); y++) for (let x = cx * C; x < Math.min(W, (cx + 1) * C); x++) {
      const i = y * W + x; n++;
      s[0] += la.L[i]; s[1] += la.a[i]; s[2] += la.b[i]; s[3] += lb.L[i]; s[4] += lb.a[i]; s[5] += lb.b[i]; s[6] += eA[i]; s[7] += eB[i];
      for (let c = 0; c < 3; c++) { s[8] += A[i * 3 + c]; s[9] += B[i * 3 + c]; }
    }
    const k = cy * cw + cx, d = Math.hypot((s[0] - s[3]) / n, (s[1] - s[4]) / n, (s[2] - s[5]) / n), de = Math.abs(s[6] - s[7]) / n;
    dE[k] = d; cells.push(d);
    thing[k] = de > LIMITS.thingEdges && d > LIMITS.thingColour ? 1 : 0;
    wrong[k] = !thing[k] && d > LIMITS.wrongColour ? 1 : 0;
    means[k] = { y0: cy * C, x0: cx * C, n };
  }
  const median = pct(cells, 0.5), p90 = pct(cells, 0.9);
  if (median > LIMITS.medianDeltaE || p90 > LIMITS.p90DeltaE) problems.push({ code: "W2", what: NAMES.W2, area: 1, say: `colours are off overall: median distance ${median.toFixed(1)} (at most ${LIMITS.medianDeltaE}), worst tenth ${p90.toFixed(1)} (at most ${LIMITS.p90DeltaE}); light, sky, fog or paint differ` });
  const inPixels = (b) => ({ ...b, x: b.x * C, y: b.y * C, w: Math.min(W - b.x * C, b.w * C), h: Math.min(H - b.y * C, b.h * C), area: b.area * C * C });
  const meanRgb = (C3, b) => { const s = [0, 0, 0]; let n = 0; for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) { const i = y * W + x; for (let c = 0; c < 3; c++) s[c] += C3[i * 3 + c]; n++; } return s.map((v) => v / n); };
  for (const b of blobs(thing, cw, ch, 1).map(inPixels)) add("W3", b, "something is here in one picture and not in the other: a building, a tree, a rock, a hole or a path is missing or extra");
  for (const b of blobs(wrong, cw, ch, 1).map(inPixels)) add("W2", b, `wrong colour: the reference is ${hex(meanRgb(A, b))} here, the render ${hex(meanRgb(B, b))}`);

  // W4, W6: dirt and lost detail
  const spread = (ch1) => { const m = boxMean(ch1, W, H, 2), sq = boxMean(Float32Array.from(ch1, (v) => v * v), W, H, 2); return Float32Array.from(m, (v, i) => Math.max(0, sq[i] - v * v)); };
  const rough = (c) => { const [x, y, z] = [spread(c.L), spread(c.a), spread(c.b)]; return Float32Array.from(x, (v, i) => Math.sqrt(v + y[i] + z[i])); };
  const ra = rough(la), rb = rough(lb), dirt = new Uint8Array(N), lost = new Uint8Array(N);
  for (let i = 0; i < N; i++) { dirt[i] = ra[i] < LIMITS.smooth && rb[i] - ra[i] > LIMITS.roughness ? 1 : 0; lost[i] = rb[i] < LIMITS.smooth && ra[i] - rb[i] > LIMITS.roughness ? 1 : 0; }
  const opened = (m) => morph(morph(m, W, H, 1, false), W, H, 1, true), min = Math.max(12, Math.round(LIMITS.minDirt * area));
  for (const b of blobs(opened(dirt), W, H, min)) add("W4", b, "dirt: noise, scratches or specks where the reference is clean");
  for (const b of blobs(opened(lost), W, H, min)) add("W6", b, "detail lost: the reference has windows, planks, leaves or lines here and the render is blank");

  const pixDE = new Float32Array(N);
  for (let i = 0; i < N; i++) pixDE[i] = Math.hypot(la.L[i] - lb.L[i], la.a[i] - lb.a[i], la.b[i] - lb.b[i]);
  return { ref, ren, W, H, A, B, dE: boxMean(pixDE, W, H, 2), problems, camera: { scale: +cam.k.toFixed(3), dx: +cam.dx.toFixed(1), dy: +cam.dy.toFixed(1) },
    scores: { lineMatch: +f1.toFixed(4), linesThere: +recall.toFixed(4), linesBelonging: +precision.toFixed(4), colourMedian: +median.toFixed(2), colourWorstTenth: +p90.toFixed(2), aspectGap: +aspectGap.toFixed(4) } };
}

const BOX = { W2: [240, 160, 0], W3: [230, 60, 40], W4: [200, 0, 200], W6: [0, 160, 160] };
function comparePicture(r) {
  const { W, H, A, B, dE, problems } = r, gap = 12, OW = W * 3 + gap * 2, out = Buffer.alloc(OW * H * 4);
  for (let i = 0; i < OW * H; i++) out.set([236, 236, 240, 255], i * 4);
  const put = (x, y, rgb) => { if (x >= 0 && y >= 0 && x < OW && y < H) out.set([rgb[0], rgb[1], rgb[2], 255], (y * OW + x) * 4); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = y * W + x;
    put(x, y, [0, 1, 2].map((c) => Math.round(A[i * 3 + c] * 255)));
    put(x + W + gap, y, [0, 1, 2].map((c) => Math.round(B[i * 3 + c] * 255)));
    const t = Math.min(1, dE[i] / 40), g = Math.round(A[i * 3] * 60 + A[i * 3 + 1] * 60 + A[i * 3 + 2] * 60);
    put(x + 2 * (W + gap), y, [Math.round(g + (255 - g) * t), Math.round(g * (1 - t)), Math.round(g * (1 - t))]);
  }
  for (const p of problems) if (p.w) for (const off of [0, W + gap, 2 * (W + gap)]) for (let t = 0; t < 2; t++) {
    const c = BOX[p.code];
    for (let x = p.x - t; x <= p.x + p.w + t; x++) { put(off + x, p.y - t, c); put(off + x, p.y + p.h + t, c); }
    for (let y = p.y - t; y <= p.y + p.h + t; y++) { put(off + p.x - t, y, c); put(off + p.x + p.w + t, y, c); }
  }
  return encodePng(OW, H, out);
}
function detailsPicture(r, most = 16) {
  const boxed = r.problems.filter((p) => p.w).sort((p, q) => q.area - p.area).slice(0, most);
  if (!boxed.length) return null;
  const T = 260, gap = 8, band = 6, cols = 2, rows = Math.ceil(boxed.length / cols), pair = T * 2 + gap;
  const OW = cols * pair + (cols + 1) * gap * 2, OH = rows * (T + band) + (rows + 1) * gap * 2, out = Buffer.alloc(OW * OH * 4);
  for (let i = 0; i < OW * OH; i++) out.set([48, 50, 56, 255], i * 4);
  const list = [];
  boxed.forEach((p, n) => {
    const side = Math.max(p.w, p.h, 24) * 1.4, x0 = p.x + p.w / 2 - side / 2, y0 = p.y + p.h / 2 - side / 2, k = side / T;
    const col = n % cols, row = Math.floor(n / cols), X = gap * 2 + col * (pair + gap * 2), Y = gap * 2 + row * (T + band + gap * 2), c = BOX[p.code] ?? [255, 255, 255];
    for (const [C, off] of [[r.A, 0], [r.B, T + gap]]) {
      for (let v = 0; v < T; v++) for (let u = 0; u < T; u++) {
        const sx = Math.floor(x0 + (u + 0.5) * k), sy = Math.floor(y0 + (v + 0.5) * k), inside = sx >= 0 && sy >= 0 && sx < r.W && sy < r.H;
        const px = inside ? [0, 1, 2].map((q) => Math.round(C[(sy * r.W + sx) * 3 + q] * 255)) : [30, 30, 34];
        out.set([...px, 255], ((Y + band + v) * OW + X + off + u) * 4);
      }
      for (let u = 0; u < T; u++) for (let b = 0; b < band; b++) out.set([...c, 255], ((Y + b) * OW + X + off + u) * 4);
    }
    list.push({ tile: n + 1, row: row + 1, column: col + 1, code: p.code, what: p.what, x: p.x, y: p.y, w: p.w, h: p.h });
  });
  return { png: encodePng(OW, OH, out), list };
}

// ---- command line ---------------------------------------------------------------------------------------
const isMain = !!process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const argv = process.argv.slice(2), value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const refPath = value("--reference"), renPath = value("--render");
  const loosen = argv.filter((a) => a.startsWith("--") && !["--reference", "--render", "--out", "--name", "--json"].includes(a));
  if (!refPath || !renPath || loosen.length) {
    console.error(`usage: node check-place.mjs --reference REF.png --render RENDER.png [--out DIR] [--name WHERE] [--json]${loosen.length ? `\n  unknown ${loosen.join(" ")}: the limits cannot be changed` : ""}`);
    process.exit(2);
  }
  try {
    const r = compare(resolve(refPath), resolve(renPath));
    const out = resolve(value("--out") || join(dirname(resolve(renPath)), `${basename(renPath).replace(/\.png$/i, "")}.place`));
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, "compare.png"), comparePicture(r));
    const close = detailsPicture(r);
    if (close) writeFileSync(join(out, "details.png"), close.png);
    const sidecar = resolve(renPath).replace(/\.png$/i, ".json");
    let made = null; try { made = existsSync(sidecar) ? JSON.parse(readFileSync(sidecar, "utf8")) : null; } catch { made = null; }
    const report = {
      gate: "check-place", version: 1, name: value("--name") || null, pass: r.problems.length === 0, checkedAt: new Date().toISOString(),
      reference: { path: resolve(refPath), sha256: r.ref.sha256 }, render: { path: resolve(renPath), sha256: r.ren.sha256, madeFrom: made },
      limits: LIMITS, camera: r.camera, scores: r.scores, problems: r.problems, picture: join(out, "compare.png"),
      details: close ? { picture: join(out, "details.png"), tiles: close.list } : null,
    };
    writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
    const codes = {}; for (const p of report.problems) codes[p.code] = (codes[p.code] ?? 0) + 1;
    appendFileSync(join(out, "rounds.jsonl"), JSON.stringify({ at: report.checkedAt, pass: report.pass, problems: report.problems.length, codes, scores: report.scores, camera: report.camera, render: report.render.sha256 }) + "\n");
    if (argv.includes("--json")) console.log(JSON.stringify(report, null, 2));
    else {
      for (const p of report.problems) console.log(`FAIL [${p.code} ${p.what}]${p.w ? ` at x=${p.x} y=${p.y} ${p.w}x${p.h}` : ""} ${p.say}`);
      const s = r.scores;
      console.log(`lines ${(s.lineMatch * 100).toFixed(0)}% | colour median ${s.colourMedian} worst tenth ${s.colourWorstTenth} | camera x${r.camera.scale} moved ${r.camera.dx},${r.camera.dy}`);
      if (report.details) console.log(`look closely: ${report.details.picture} (${report.details.tiles.length} pairs, reference left, render right)`);
      console.log(`PLACE ${report.pass ? "PASS" : "FAIL"} problems=${report.problems.length} picture=${report.picture}`);
    }
    process.exit(report.pass ? 0 : 1);
  } catch (e) {
    if (e instanceof Usage) { console.error(`PLACE cannot judge: ${e.message}`); process.exit(2); }
    throw e;
  }
}
