#!/usr/bin/env node
// The part gate. A character is built the way an artist builds one: a rough blockout of the whole body first, then
// one part at a time (the head first, then the hair, the body, the arms, the legs, the props), each part matched in
// every view of the turnaround before the next one starts. This gate judges one stage of that, from the four views
// render_views.py filmed, against the four views of the approved sheet and its part maps.
//
// Usage:
//   node check-part.mjs --character CHARACTER.json --round DIR --stage STAGE [--root DIR] [--json]
//
// The stages, in this order and no other: blockout, then every part of parts.json in its order, then whole.
//   blockout  the whole body in rough shapes: its outline overlaps 85% in every view and every part sits where the
//             sheet has it, within 4% of the height (the head is the right size for the body before it is refined)
//   <part>    that part and every part before it: shape, size, place, colour, lines and detail in every view
//   whole     every part, and the whole outline overlapping 95% in every view
// A stage starts only after the stage before it passed (C0). The parts already done are judged again every time,
// so a later part that spoils an earlier one is caught.
//
// Refuses (exit 1):
//   C0 order     the stage before this one has not passed, or the round is of another model or sheet
//   C1 shape     a part, or the whole, overlaps its sheet area less than needed (90% a part, 95% whole, 85% blockout)
//   C2 missing   the sheet has part of it here and the model does not, or it falls short of the sheet's outline
//   C3 extra     the model has part of it here and the sheet does not, it shows in a view where it is hidden, or
//                it sticks out of the sheet's outline (an eye glued on as a ball, a lump on the cheek)
//   C4 colour    its colour is off overall (median 6, worst tenth 15) or one area is the wrong colour
//   C5 dirt      specks or noise where the sheet is clean
//   C6 detail    the sheet has eyes, a pattern or lines here and the model is blank
//   C7 lines     its drawn lines match less than 80%
//   C8 size      its top, bottom, left or right edge is more than 2% of the height off (4% in the blockout)
//   C9 rounds    this stage already failed 12 times: stop and show the owner compare.png and details.png. Only
//                the owner's own words, written in CHARACTER.json "moreRounds": { "<stage>": [{ "words": "..." }] },
//                give 12 rounds more each
//   C10 boxes    after the blockout, a part is still a few boxes, balls or tubes (under 1000 vertices as rendered)
//                and hull.py did not build it from the sheet: start the part with hull.py, then sculpt
// Writes DIR/check-<stage>/report.json, compare.png (each view: sheet | model | where they differ), details.png
// (every problem, sheet beside model, enlarged) and adds a line to the ledger .work/character/<id>/stages.jsonl.
// Exit 0 pass, 1 refused, 2 usage error. No flag loosens the limits.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  CANVAS, VIEWS, Usage, decodePng, labPlanes, blobs, open, morph, boxMean, pct, hex, rgbOf, bestShift, shiftedImg, painter, sha256, shaOf,
} from "./lib/picture.mjs";
import { readJson, turnaroundViews } from "./part-map.mjs";

export const LIMITS = Object.freeze({
  partIou: 0.9, wholeIou: 0.95, blockoutIou: 0.85, // C1
  edge: 0.02, blockoutEdge: 0.04, // C8, share of the body height
  minBlob: 0.0025, minPartBlob: 0.04, minDirtBlob: 0.0008, // C2, C3, C4 / C5, C6
  medianDeltaE: 6, p90DeltaE: 15, wrongColour: 25, // C4
  roughness: 6, smooth: 4, // C5, C6
  lineEdge: 16, minLineF1: 0.8, // C7
  hidden: 0.002, // a part smaller than this share of the body is not in that view
  rounds: 12, // C9, failed rounds of one stage before the owner is asked
  outlineGap: 3, outlineBlob: 10, // C2, C3: a part may not stick out of, or fall short of, the sheet's outline by more than 3 px
  partColour: 60, // a part-picture pixel this close (RGB) to a part colour is that part
  handVerts: 1000, // C10: fewer vertices than this, and not built from the sheet, is a part still made of primitives
});
const NAMES = { C0: "order", C1: "shape", C2: "missing", C3: "extra", C4: "colour", C5: "dirt", C6: "detail", C7: "lines", C8: "size", C9: "rounds", C10: "boxes" };
const PLACEHOLDER = /^\s*$|REPLACE|\bTODO\b|\bTBD\b|placeholder/i;

function args(argv) {
  const o = { root: process.cwd(), json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (["--character", "--round", "--stage", "--root"].includes(a) && argv[i + 1]) o[a.slice(2)] = argv[++i];
    else throw new Usage(`unknown argument ${a}`);
  }
  if (!o.character || !o.round || !o.stage) throw new Usage("usage: node check-part.mjs --character CHARACTER.json --round DIR --stage STAGE [--root DIR] [--json]");
  return o;
}

export const stagesOf = (partsMap) => ["blockout", ...partsMap.order, "whole"];
export const ledgerOf = (root, spec) => resolve(root, spec.work ?? join(".work", "character", spec.id), "stages.jsonl");
export function readLedger(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

/** Everything a stage is judged on, checked to belong together. */
export function loadCharacter(characterPath, root) {
  const file = resolve(root, characterPath), spec = readJson(file, "the character file");
  for (const k of ["id", "model", "turnaround", "parts"]) if (!spec[k]) throw new Usage(`${characterPath} has no ${k}`);
  const turnFile = resolve(root, spec.turnaround), partsFile = resolve(root, spec.parts);
  const pmap = readJson(partsFile, "the part map");
  if (pmap.tool !== "part-map.mjs") throw new Usage(`${spec.parts} was not written by part-map.mjs`);
  const problems = [];
  const { turn, views } = turnaroundViews(turnFile, problems);
  if (!turn.pass || !pmap.pass) problems.push({ code: "C0", what: NAMES.C0, say: "the turnaround or the part map did not pass; the model is judged only against an approved sheet split into parts" });
  if (pmap.turnaroundSha256 !== shaOf(turnFile)) problems.push({ code: "C0", what: NAMES.C0, say: "the part map was made from another turnaround; run part-map.mjs again" });
  const maps = {};
  for (const v of VIEWS) {
    const rec = pmap.views?.[v]; if (!rec) continue;
    const mf = join(dirname(partsFile), rec.file);
    if (!existsSync(mf)) throw new Usage(`${mf} is missing; run part-map.mjs again`);
    const buf = readFileSync(mf);
    if (sha256(buf) !== rec.sha256) problems.push({ code: "C0", what: NAMES.C0, say: `${mf} changed after part-map.mjs wrote it` });
    maps[v] = decodePng(buf);
  }
  return { spec, file, turnFile, partsFile, turn, pmap, views, maps, problems, model: resolve(root, spec.model) };
}

/** Part index of every pixel of a part picture: -1 for nothing. */
function labelsOf(img, colours) {
  const N = img.width * img.height, out = new Int8Array(N).fill(-1), rgb = colours.map(rgbOf);
  for (let i = 0; i < N; i++) {
    const o = i * 4; if (img.data[o + 3] < 128) continue;
    let best = -1, bd = Infinity;
    rgb.forEach((c, k) => { const d = Math.hypot(img.data[o] - c[0], img.data[o + 1] - c[1], img.data[o + 2] - c[2]); if (d < bd) { bd = d; best = k; } });
    out[i] = bd <= LIMITS.partColour ? best : -2; // -2: a pixel of no known part
  }
  return out;
}
const edgesOf = (rows, inside, W, H) => {
  // top, bottom, left, right of a part, at the 2nd and 98th percentile so one speck does not move them
  const xs = [], ys = []; for (let i = 0; i < W * H; i++) if (inside[i]) { xs.push(i % W); ys.push((i / W) | 0); }
  if (!xs.length) return null;
  return { top: pct(ys, 0.02), bottom: pct(ys, 0.98), left: pct(xs, 0.02), right: pct(xs, 0.98), area: xs.length };
};

export function judge({ spec, pmap, views, maps }, roundDir, stage) {
  const { width: W, height: H, body } = CANVAS, N = W * H;
  const order = stagesOf(pmap), k = order.indexOf(stage);
  if (k < 0) throw new Usage(`stage ${stage} is not one of ${order.join(", ")}`);
  const colours = pmap.list.map((p) => p.colour);
  const done = stage === "blockout" || stage === "whole" ? pmap.list.map((_, n) => n) : pmap.list.map((_, n) => n).filter((n) => n < k);
  const problems = [], rows = [];
  const vj = readJson(join(roundDir, "views.json"), "the round");
  if (vj.tool !== "render_views.py") throw new Usage(`${roundDir}/views.json was not written by render_views.py`);
  if (stage !== "blockout") {
    for (const n of done) {
      const id = pmap.list[n].id, b = vj.build?.[id];
      if (!b) { problems.push({ code: "C10", what: NAMES.C10, say: `${id}: the round does not say how the part was made; film it again with render_views.py` }); continue; }
      if (!b.fromSheet && b.verts < LIMITS.handVerts) problems.push({ code: "C10", what: NAMES.C10, say: `${id}: the part is still a few boxes, balls or tubes (${b.verts} vertices) and hull.py did not build it from the sheet; build it with hull.py from the sheet's outlines, then sculpt what they cannot show` });
    }
  }
  for (const v of VIEWS) {
    const ref = views[v], refMap = maps[v], rec = vj.views?.[v];
    if (!ref || !refMap) continue;
    if (!rec) { problems.push({ code: "C0", what: NAMES.C0, say: `the round has no ${v} view; render all four` }); continue; }
    const lookBuf = readFileSync(join(roundDir, rec.file)), partBuf = readFileSync(join(roundDir, rec.parts));
    if (sha256(lookBuf) !== rec.sha256 || sha256(partBuf) !== rec.partsSha256) { problems.push({ code: "C0", what: NAMES.C0, say: `the ${v} pictures of the round changed after render_views.py wrote them` }); continue; }
    let look = decodePng(lookBuf), partImg = decodePng(partBuf);
    if (look.width !== W || look.height !== H) throw new Usage(`${rec.file} is not on the sheet canvas`);
    const A = labPlanes(ref), refLab = labelsOf(refMap, colours);
    let B = labPlanes(look);
    const s = bestShift(A.m, B.m, W, H, 40, 8);
    look = shiftedImg(look, s.dx, s.dy); partImg = shiftedImg(partImg, s.dx, s.dy); B = labPlanes(look);
    const renLab = labelsOf(partImg, colours);
    let refArea = 0; for (let i = 0; i < N; i++) refArea += A.m[i];
    const say = (code, text, b, extra = {}) => problems.push({ code, what: NAMES[code], view: v, say: `${v}: ${text}`, ...(b ? { x: b.x, y: b.y, w: b.w, h: b.h } : {}), ...extra });
    const heat = new Uint8Array(N); // 1 missing, 2 extra, 3 colour
    const scores = {};

    // the whole outline
    let inter = 0, union = 0; for (let i = 0; i < N; i++) { inter += A.m[i] & B.m[i]; union += A.m[i] | B.m[i]; }
    const wholeIou = union ? inter / union : 0;
    scores.whole = +wholeIou.toFixed(4);
    const needWhole = stage === "blockout" ? LIMITS.blockoutIou : stage === "whole" ? LIMITS.wholeIou : 0;
    if (needWhole && wholeIou < needWhole) say("C1", `the whole outline overlaps ${(wholeIou * 100).toFixed(1)}%, at least ${needWhole * 100}% is needed`);
    for (let i = 0; i < N; i++) if (B.m[i] && renLab[i] === -2) { say("C3", "the part picture has a colour of no part: an object outside every part collection"); break; }

    const edgeGap = (stage === "blockout" ? LIMITS.blockoutEdge : LIMITS.edge) * body;
    const nearSheet = morph(A.m, W, H, LIMITS.outlineGap, true), nearModel = morph(B.m, W, H, LIMITS.outlineGap, true);
    const minBlob = Math.max(10, Math.round(LIMITS.minBlob * refArea)), minDirt = Math.max(6, Math.round(LIMITS.minDirtBlob * refArea));
    for (const n of done) {
      const id = pmap.list[n].id, R = new Uint8Array(N), M = new Uint8Array(N);
      for (let i = 0; i < N; i++) { R[i] = refLab[i] === n ? 1 : 0; M[i] = renLab[i] === n ? 1 : 0; }
      const eR = edgesOf(null, R, W, H), eM = edgesOf(null, M, W, H);
      const seenR = eR && eR.area >= LIMITS.hidden * refArea, seenM = eM && eM.area >= LIMITS.hidden * refArea;
      if (!seenR && !seenM) continue;
      if (seenR && !seenM) { say("C2", `${id} is missing: the sheet shows it in this view and the model does not`, { x: eR.left, y: eR.top, w: eR.right - eR.left, h: eR.bottom - eR.top }, { part: id }); continue; }
      if (!seenR && seenM) { say("C3", `${id} shows here, where the sheet does not show it`, { x: eM.left, y: eM.top, w: eM.right - eM.left, h: eM.bottom - eM.top }, { part: id }); continue; }
      let pi = 0, pu = 0; for (let i = 0; i < N; i++) { pi += R[i] & M[i]; pu += R[i] | M[i]; }
      const iou = pu ? pi / pu : 0;
      scores[id] = { shape: +iou.toFixed(4) };
      // size and place
      for (const side of ["top", "bottom", "left", "right"]) {
        const d = eM[side] - eR[side];
        if (Math.abs(d) > edgeGap) {
          const word = side === "top" || side === "bottom" ? (d > 0 ? "lower" : "higher") : d > 0 ? "further right" : "further left";
          say("C8", `the ${side} of ${id} is ${Math.abs(d)} px ${word} than on the sheet (at most ${edgeGap.toFixed(1)})`, { x: Math.min(eR.left, eM.left), y: Math.min(eR.top, eM.top), w: Math.max(eR.right, eM.right) - Math.min(eR.left, eM.left), h: Math.max(eR.bottom, eM.bottom) - Math.min(eR.top, eM.top) }, { part: id });
        }
      }
      if (stage === "blockout") continue; // the blockout is shapes and sizes only
      if (iou < LIMITS.partIou) say("C1", `${id} overlaps its sheet area ${(iou * 100).toFixed(1)}%, at least ${LIMITS.partIou * 100}% is needed`, null, { part: id });
      const partBlob = Math.max(8, Math.min(minBlob, Math.round(LIMITS.minPartBlob * eR.area)));
      const only = (p, q) => { const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = p[i] && !q[i] ? 1 : 0; return open(m, W, H, 2); };
      for (const b of blobs(only(R, M), W, H, partBlob)) { say("C2", `${id}: the sheet has it here and the model does not`, b, { part: id }); for (const j of b.members) heat[j] = 1; }
      for (const b of blobs(only(M, R), W, H, partBlob)) { say("C3", `${id}: the model has it here and the sheet does not`, b, { part: id }); for (const j of b.members) heat[j] = 2; }
      // the outline, to the pixel: nothing of the part outside the sheet's outline, no bite out of it
      const sticks = new Uint8Array(N), short = new Uint8Array(N);
      for (let i = 0; i < N; i++) { sticks[i] = M[i] && !nearSheet[i] ? 1 : 0; short[i] = R[i] && !nearModel[i] ? 1 : 0; }
      for (const b of blobs(sticks, W, H, LIMITS.outlineBlob)) { say("C3", `${id} sticks out of the sheet's outline here by more than ${LIMITS.outlineGap} px (${b.members.length} px): a shape glued on, a lump or a part too big at this edge`, b, { part: id }); for (const j of b.members) heat[j] = 2; }
      for (const b of blobs(short, W, H, LIMITS.outlineBlob)) { say("C2", `${id} falls short of the sheet's outline here by more than ${LIMITS.outlineGap} px (${b.members.length} px)`, b, { part: id }); for (const j of b.members) heat[j] = 1; }
      // colour, dirt, detail and lines inside the part where both have it
      const both = new Uint8Array(N); for (let i = 0; i < N; i++) both[i] = R[i] & M[i];
      const core = morph(both, W, H, 3, false);
      const sm = (x) => boxMean(x, both, W, H, 2);
      const [sLa, saa, sba, sLb, sab, sbb] = [sm(A.L), sm(A.A), sm(A.B), sm(B.L), sm(B.A), sm(B.B)];
      const d = new Float32Array(N), list = [];
      for (let i = 0; i < N; i++) if (core[i]) { d[i] = Math.hypot(sLa[i] - sLb[i], saa[i] - sab[i], sba[i] - sbb[i]); list.push(d[i]); }
      const med = pct(list, 0.5), p90 = pct(list, 0.9);
      scores[id].colourMedian = +med.toFixed(2); scores[id].colourWorstTenth = +p90.toFixed(2);
      if (list.length && (med > LIMITS.medianDeltaE || p90 > LIMITS.p90DeltaE)) say("C4", `${id}: colours are off overall, median ${med.toFixed(1)} (at most ${LIMITS.medianDeltaE}), worst tenth ${p90.toFixed(1)} (at most ${LIMITS.p90DeltaE})`, null, { part: id });
      const wrong = new Uint8Array(N); for (let i = 0; i < N; i++) wrong[i] = core[i] && d[i] > LIMITS.wrongColour ? 1 : 0;
      for (const b of blobs(open(wrong, W, H, 1), W, H, partBlob)) {
        const mean = (img) => { const t = [0, 0, 0]; for (const j of b.members) for (let c = 0; c < 3; c++) t[c] += img.data[j * 4 + c]; return t.map((x) => x / b.members.length); };
        say("C4", `${id}: wrong colour, the sheet is ${hex(mean(ref))} here and the model ${hex(mean(look))}`, b, { part: id }); for (const j of b.members) heat[j] = 3;
      }
      const spread = (ch) => { const m = boxMean(ch, both, W, H, 2), sq = boxMean(Float32Array.from(ch, (x) => x * x), both, W, H, 2); return Float32Array.from(m, (x, i) => Math.max(0, sq[i] - x * x)); };
      const rough = (P) => { const [x, y, z] = [spread(P.L), spread(P.A), spread(P.B)]; return Float32Array.from(x, (q, i) => Math.sqrt(q + y[i] + z[i])); };
      const ra = rough(A), rb = rough(B), dirt = new Uint8Array(N), lost = new Uint8Array(N);
      for (let i = 0; i < N; i++) if (core[i]) { dirt[i] = ra[i] < LIMITS.smooth && rb[i] - ra[i] > LIMITS.roughness ? 1 : 0; lost[i] = rb[i] < LIMITS.smooth && ra[i] - rb[i] > LIMITS.roughness ? 1 : 0; }
      for (const b of blobs(open(dirt, W, H, 1), W, H, minDirt)) say("C5", `${id}: dirt, specks or noise where the sheet is clean`, b, { part: id });
      for (const b of blobs(open(lost, W, H, 1), W, H, minDirt)) say("C6", `${id}: detail lost, the sheet has eyes, a pattern or lines here and the model is blank`, b, { part: id });
      const region = morph(both, W, H, 2, true);
      for (let i = 0; i < N; i++) region[i] = region[i] && A.m[i] && B.m[i] ? 1 : 0;
      const edges = (P) => { const e = new Uint8Array(N), sL = boxMean(P.L, region, W, H, 1);
        for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (!region[i]) continue;
          const gx = sL[i + 1 - W] + 2 * sL[i + 1] + sL[i + 1 + W] - sL[i - 1 - W] - 2 * sL[i - 1] - sL[i - 1 + W];
          const gy = sL[i - 1 + W] + 2 * sL[i + W] + sL[i + 1 + W] - sL[i - 1 - W] - 2 * sL[i - W] - sL[i + 1 - W];
          e[i] = Math.hypot(gx, gy) / 4 > LIMITS.lineEdge ? 1 : 0; }
        return e; };
      const eA = edges(A), eB = edges(B), nearA = morph(eA, W, H, 2, true), nearB = morph(eB, W, H, 2, true);
      let nA = 0, nB = 0, hA = 0, hB = 0;
      for (let i = 0; i < N; i++) { nA += eA[i]; nB += eB[i]; if (eA[i] && nearB[i]) hA++; if (eB[i] && nearA[i]) hB++; }
      const rec2 = nA ? hA / nA : 1, prec = nB ? hB / nB : 1, f1 = rec2 + prec ? (2 * rec2 * prec) / (rec2 + prec) : 0;
      scores[id].lines = +f1.toFixed(4);
      if (nA + nB > 20 && f1 < LIMITS.minLineF1) say("C7", `${id}: the lines match ${(f1 * 100).toFixed(0)}% (at least ${LIMITS.minLineF1 * 100}%): ${(rec2 * 100).toFixed(0)}% of the sheet's lines are there, ${(prec * 100).toFixed(0)}% of the model's belong`, null, { part: id });
    }
    rows.push({ view: v, ref, look, heat, shift: s, scores });
  }
  return { problems, rows, order, k, vj };
}

export function comparePicture(rows, problems) {
  const { width: W, height: H } = CANVAS, gap = 12, OW = W * 3 + gap * 2, p = painter(OW, H * rows.length + gap * (rows.length - 1));
  rows.forEach((r, n) => {
    const oy = n * (H + gap);
    p.over(r.ref, 0, oy); p.over(r.look, W + gap, oy);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, a = r.ref.data[i * 4 + 3] >= 128, b = r.look.data[i * 4 + 3] >= 128;
      let c = null;
      if (r.heat[i] === 1) c = [40, 90, 230]; else if (r.heat[i] === 2) c = [230, 60, 40]; else if (r.heat[i] === 3) c = [240, 160, 0];
      else if (a && !b) c = [140, 170, 240]; else if (b && !a) c = [240, 160, 150]; else if (a && b) c = [205, 205, 210];
      if (c) p.put(2 * (W + gap) + x, oy + y, c);
    }
    for (const pr of problems) if (pr.view === r.view && pr.w) for (const off of [0, W + gap, 2 * (W + gap)]) p.box(off + pr.x, oy + pr.y, pr.w, pr.h, pr.code === "C2" ? [40, 90, 230] : pr.code === "C3" ? [230, 60, 40] : pr.code === "C8" ? [20, 150, 60] : [240, 160, 0]);
  });
  return p.png({ Parts: "check-part compare" });
}

export function detailsPicture(rows, problems, most = 16) {
  const boxed = problems.filter((p) => p.w).slice(0, most);
  if (!boxed.length) return painter(32, 32).png({ Parts: "check-part details (none)" });
  const cell = 200, gap = 8, p = painter(cell * 2 + gap * 3, boxed.length * (cell + gap) + gap);
  boxed.forEach((pr, n) => {
    const r = rows.find((x) => x.view === pr.view); if (!r) return;
    const pad = 6, x0 = Math.max(0, pr.x - pad), y0 = Math.max(0, pr.y - pad), w = Math.min(CANVAS.width - x0, pr.w + pad * 2), h = Math.min(CANVAS.height - y0, pr.h + pad * 2);
    const k = Math.min(cell / w, cell / h);
    for (const [img, ox] of [[r.ref, gap], [r.look, cell + gap * 2]]) for (let y = 0; y < cell; y++) for (let x = 0; x < cell; x++) {
      const sx = Math.floor(x0 + x / k), sy = Math.floor(y0 + y / k); if (sx >= x0 + w || sy >= y0 + h) continue;
      const o = (sy * CANVAS.width + sx) * 4, a = img.data[o + 3] / 255;
      p.put(ox + x, gap + n * (cell + gap) + y, [0, 1, 2].map((c) => img.data[o + c] * a + 236 * (1 - a)));
    }
  });
  return p.png({ Parts: "check-part details" });
}

export function checkPart(characterPath, roundPath, stage, root = process.cwd()) {
  const ch = loadCharacter(characterPath, root), roundDir = resolve(root, roundPath);
  const problems = [...ch.problems];
  const order = stagesOf(ch.pmap), k = order.indexOf(stage);
  if (k < 0) throw new Usage(`stage ${stage} is not one of ${order.join(", ")}`);
  const ledgerFile = ledgerOf(root, ch.spec), ledger = readLedger(ledgerFile);
  if (k > 0 && !ledger.some((l) => l.stage === order[k - 1] && l.pass)) problems.push({ code: "C0", what: NAMES.C0, say: `stage ${order[k - 1]} has not passed yet; the stages go ${order.join(" -> ")} and none is skipped` });
  const failed = ledger.filter((l) => l.stage === stage && !l.pass).length;
  const granted = (Array.isArray(ch.spec.moreRounds?.[stage]) ? ch.spec.moreRounds[stage] : []).filter((m) => typeof m?.words === "string" && !PLACEHOLDER.test(m.words)).length;
  if (failed >= LIMITS.rounds * (1 + granted)) problems.push({ code: "C9", what: NAMES.C9, say: `stage ${stage} failed ${failed} times: stop, show the owner compare.png and details.png and ask; only their own words in moreRounds.${stage} give ${LIMITS.rounds} rounds more` });
  if (!existsSync(join(roundDir, "views.json"))) throw new Usage(`${roundPath}/views.json is missing: film the round with render_views.py first`);
  const r = judge(ch, roundDir, stage);
  const vj = r.vj;
  if (!existsSync(ch.model)) throw new Usage(`the model ${ch.spec.model} does not exist`);
  if (vj.blendSha256 !== shaOf(ch.model)) problems.push({ code: "C0", what: NAMES.C0, say: "the model changed after this round was filmed: film it again with render_views.py" });
  if (vj.turnaroundSha256 !== shaOf(ch.turnFile) || vj.partsSha256 !== shaOf(ch.partsFile)) problems.push({ code: "C0", what: NAMES.C0, say: "the round was filmed against another sheet or part map: film it again" });
  problems.push(...r.problems);
  const out = join(roundDir, `check-${stage}`); mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "compare.png"), comparePicture(r.rows, problems));
  writeFileSync(join(out, "details.png"), detailsPicture(r.rows, problems));
  const pass = problems.length === 0;
  const report = {
    tool: "check-part.mjs", id: ch.spec.id, stage, order, pass, round: relative(root, roundDir).replace(/\\/g, "/"), blendSha256: vj.blendSha256,
    turnaroundSha256: vj.turnaroundSha256, partsSha256: vj.partsSha256, viewsSha256: shaOf(join(roundDir, "views.json")),
    scores: Object.fromEntries(r.rows.map((x) => [x.view, x.scores])), problems,
  };
  writeFileSync(join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
  mkdirSync(dirname(ledgerFile), { recursive: true });
  appendFileSync(ledgerFile, JSON.stringify({ at: new Date().toISOString(), stage, pass, round: report.round, blendSha256: vj.blendSha256, viewsSha256: report.viewsSha256, problems: problems.length, codes: [...new Set(problems.map((p) => p.code))] }) + "\n");
  return { report, out };
}

async function main() {
  let o;
  try { o = args(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  try {
    const { report, out } = checkPart(o.character, o.round, o.stage, o.root);
    if (o.json) console.log(JSON.stringify(report, null, 2));
    else {
      for (const p of report.problems) console.log(`FAIL [${p.code} ${p.what}] ${p.say}`);
      for (const [v, s] of Object.entries(report.scores)) console.log(`${v.padEnd(6)} whole ${(s.whole * 100).toFixed(1)}%  ${Object.entries(s).filter(([k2]) => k2 !== "whole").map(([k2, x]) => `${k2} ${(x.shape * 100).toFixed(1)}%`).join("  ")}`);
      console.log(`look at: ${join(out, "compare.png")} and ${join(out, "details.png")}`);
      const next = report.pass ? report.order[report.order.indexOf(report.stage) + 1] : null;
      console.log(`PART ${report.stage} ${report.pass ? "PASS" : "FAIL"} problems=${report.problems.length}${next ? ` next=${next}` : ""}`);
    }
    process.exit(report.pass ? 0 : 1);
  } catch (e) {
    if (e instanceof Usage) { console.error(e.message); process.exit(2); }
    throw e;
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
