#!/usr/bin/env node
// The turnaround sheet gate. A character artist never builds from one picture: the front, its left side, its
// right side and its back are drawn on the same guidelines first, and the owner says yes to that sheet. This
// gate places every view on one canvas (same height, feet on one line) and refuses a sheet whose views are not
// the same character.
//
// Usage:
//   node check-turnaround.mjs --sheet refs/<id>/sheet.json [--root DIR] [--out DIR] [--json]
//
// sheet.json (paths count from --root, the project folder; the default is the folder it runs in):
//   {
//     "id": "mochi",
//     "views": { "front": "refs/mochi/front.png", "left": "refs/mochi/left.png",
//                "right": "refs/mochi/right.png", "back": "refs/mochi/back.png" },   cut-out PNGs, one character each
//     "made": { "front": "the owner's picture", "left": "generate_image from the front, approved", ... },
//     "pose": "A-pose, arms 30 degrees from the body, palms in",   the one pose every view is drawn in
//     "oneSided": [ { "part": "star hair clip", "side": "right" }, { "part": "satchel", "side": "right" } ],
//                                              every part on one side of the body only, the character's own side;
//                                              [] when there is none. Written before any view is drawn.
//     "mirror": { "right": "left" },          a view copied from another, flipped: only when oneSided is []
//     "lines": { "eyes": { "front": 214, "left": 215, "right": 215, "back": null }, "chin": { ... }, ... },
//                                              rows on the canvas where each landmark is, measured on out/<view>.png;
//                                              null where the view cannot show it (no eyes from the back)
//     "approved": { "words": "the owner's own words when they said yes to this sheet",
//                   "sha256": { "front": "<sha256 of the file the owner saw>", ... } }
//   }
//
// Refuses (exit 1):
//   T1 picture   a view is missing, not a PNG, not cut out, empty or too wide for the canvas
//   T2 back      the back is not the front seen from behind: the mirrored outlines overlap less than 90%
//   T3 sides     the left and the right are not one character turned: the mirrored outlines overlap less than 90%
//   T4 lines     fewer than 4 landmarks, a landmark missing in a view, or one landmark more than 2% of the
//                height apart between views (the head, the waist or the boots sit higher in one view)
//   T5 colour    a view has a colour area the front does not have
//   T6 yes       the owner's words are missing, or a view changed after the owner said yes
//   T7 made      a view is a picture a program made (a render of a model is never a reference)
//   T8 one side  oneSided is missing, a view is a flipped copy the sheet does not declare in mirror, or a
//                character with a part on one side only has a mirrored view (it puts that part on the wrong side)
// Writes OUT/<view>.png (each view on the canvas: what part-map, render-views and check-part use),
// OUT/sheet.png (all views side by side with the guidelines drawn across), OUT/turnaround.json and a line
// in OUT/rounds.jsonl. Exit 0 pass, 1 refused, 2 usage error. No flag loosens the limits.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CANVAS, VIEWS, Usage, loadCutOut, onCanvas, madeBy, labPlanes, dE, hex, blobs, open, mirror, bestShift, shifted, iouOf, painter, encodeMarked, sha256, palette } from "./lib/picture.mjs";

export const LIMITS = Object.freeze({
  mirrorIou: 0.9, // T2, T3
  minLines: 4, // T4
  lineGap: 0.02, // T4: share of the body height
  keyShare: 0.01, // T5: a colour of the front counts when it covers this share
  keyDistance: 18, // T5: a pixel this far from every front colour is a new colour
  newColourArea: 0.015, // T5: a new colour area this big (share of the view) is refused
});
const NAMES = { T1: "picture", T2: "back", T3: "sides", T4: "lines", T5: "colour", T6: "yes", T7: "made", T8: "one side" };
const FLIPPED = /\b(?:mirror\w*|flip\w*|flop\w*|reflect\w*)\b/i;
const PLACEHOLDER = /^\s*$|REPLACE|\bTODO\b|\bTBD\b|placeholder/i;

function args(argv) {
  const o = { root: process.cwd(), out: null, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (["--sheet", "--root", "--out"].includes(a) && argv[i + 1]) o[a.slice(2)] = argv[++i];
    else throw new Usage(`unknown argument ${a}`);
  }
  if (!o.sheet) throw new Usage("usage: node check-turnaround.mjs --sheet refs/<id>/sheet.json [--root DIR] [--out DIR] [--json]");
  return o;
}

/** The front's colour key: its flat colours that cover a real share. */
const colourKey = (planes, W, H) => palette(planes, W, H, { k: 14 }).filter((c) => c.share >= LIMITS.keyShare);

export function checkTurnaround(sheetPath, root = process.cwd(), outDir = null) {
  const sheetFile = resolve(root, sheetPath);
  if (!existsSync(sheetFile)) throw new Usage(`${sheetPath} does not exist`);
  let sheet; try { sheet = JSON.parse(readFileSync(sheetFile, "utf8")); } catch (e) { throw new Usage(`${sheetPath} is not JSON: ${e.message}`); }
  const out = resolve(root, outDir ?? join(dirname(sheetPath), "turnaround"));
  mkdirSync(out, { recursive: true });
  const { width: W, height: H } = CANVAS, N = W * H;
  const problems = [], add = (code, say, extra = {}) => problems.push({ code, what: NAMES[code], say, ...extra });
  const views = {}, canvases = {}, info = {};
  const mirrorOf = sheet.mirror ?? {};

  // one side: an artist notes what is on one side of the body before drawing the sides, and never flips a
  // view of a character that has such a part
  const oneSided = sheet.oneSided;
  if (!Array.isArray(oneSided)) add("T8", "oneSided must list every part that is on one side of the body only, such as a hair clip, a satchel or a single glove, with the character's own side (\"left\" or \"right\"); write [] when there is none");
  else for (const o of oneSided) {
    if (!o || typeof o.part !== "string" || !o.part.trim() || !["left", "right"].includes(o.side)) add("T8", `oneSided entry ${JSON.stringify(o)} needs a part and its side, "left" or "right" (the character's own side)`);
  }
  for (const v of VIEWS) {
    const how = sheet.made?.[v];
    if (typeof how === "string" && FLIPPED.test(how) && !mirrorOf[v]) add("T8", `the ${v} view was made by flipping another picture (made.${v} says "${how.slice(0, 80)}"): draw it as its own view${Array.isArray(oneSided) && oneSided.length ? `; ${oneSided.map((o) => o.part).join(", ")} must come out on the character's own side` : ""}`);
  }
  if (Object.keys(mirrorOf).length && Array.isArray(oneSided) && oneSided.length) {
    add("T8", `the sheet mirrors ${Object.entries(mirrorOf).map(([v, from]) => `the ${v} from the ${from}`).join(" and ")}, but ${oneSided.map((o) => `the ${o.part} is on the ${o.side}`).join(" and ")} only; a flipped view puts it on the wrong side. Draw each view`);
  }

  for (const v of VIEWS) {
    if (mirrorOf[v]) continue;
    const rel = sheet.views?.[v];
    if (!rel) { add("T1", `the ${v} view is missing: a character is built from its front, left, right and back`); continue; }
    const file = resolve(root, rel);
    let img;
    try { img = loadCutOut(file, `the ${v} view`); } catch (e) { if (e instanceof Usage) { add("T1", e.message); continue; } throw e; }
    const made = madeBy(img.buf);
    if (made.length) add("T7", `the ${v} view ${rel} was made by a program (${made.join(", ")}): a render of a model is never a reference; only the owner's pictures and the views they said yes to are`);
    const c = onCanvas(img);
    if (!c.fits) add("T1", `the ${v} view is wider than the canvas when it stands ${CANVAS.body} px tall: crop the empty sides or ask for a tighter picture`);
    views[v] = { file: rel, sha256: img.sha256 };
    canvases[v] = c;
  }
  for (const [v, from] of Object.entries(mirrorOf)) {
    if (!VIEWS.includes(v) || !VIEWS.includes(from) || from === v) { add("T1", `mirror ${v}: ${from} is not a view`); continue; }
    if (!canvases[from]) continue;
    canvases[v] = mirror(canvases[from]);
    views[v] = { file: views[from].file, sha256: views[from].sha256, mirrorOf: from };
  }

  const planes = {}; for (const v of Object.keys(canvases)) planes[v] = labPlanes(canvases[v]);
  const shifts = {};
  const pair = (code, a, b, say) => {
    if (!planes[a] || !planes[b] || mirrorOf[b] === a || mirrorOf[a] === b) return;
    const mb = mirror(canvases[b]), m2 = labPlanes(mb).m, s = bestShift(planes[a].m, m2, W, H, 40);
    shifts[`${a}~${b}`] = s;
    if (s.iou < LIMITS.mirrorIou) {
      const only = (p, q) => { const m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = p[i] && !q[i] ? 1 : 0; return open(m, W, H, 2); };
      const moved = shifted(m2, W, H, s.dx, s.dy);
      const where = [...blobs(only(planes[a].m, moved), W, H, 150), ...blobs(only(moved, planes[a].m), W, H, 150)].slice(0, 6).map((bl) => ({ view: a, x: bl.x, y: bl.y, w: bl.w, h: bl.h }));
      add(code, `${say}: the ${a} and the mirrored ${b} overlap ${(s.iou * 100).toFixed(1)}%, at least ${LIMITS.mirrorIou * 100}% is needed (pose, proportions or a part differ)`, { boxes: where });
    }
  };
  pair("T2", "front", "back", "the back is not the front seen from behind");
  pair("T3", "left", "right", "the left and right are not one character turned");

  // guidelines: the landmarks the artist measured on every view
  const lines = sheet.lines ?? {}, names = Object.keys(lines);
  if (names.length < LIMITS.minLines) add("T4", `only ${names.length} landmarks in lines; measure at least ${LIMITS.minLines} (top of the head, eyes, chin, shoulders, waist, hem, knees, ankles) on every view of ${out}`);
  const gap = LIMITS.lineGap * CANVAS.body;
  for (const n of names) {
    const rows = lines[n] ?? {}, seen = VIEWS.filter((v) => rows[v] !== null && rows[v] !== undefined);
    const missing = VIEWS.filter((v) => rows[v] === undefined);
    if (missing.length) add("T4", `landmark ${n} has no row for ${missing.join(", ")} (null when that view cannot show it)`);
    if (seen.some((v) => typeof rows[v] !== "number" || rows[v] < 0 || rows[v] >= H)) { add("T4", `landmark ${n} has a row that is not on the canvas`); continue; }
    if (seen.length < 2) continue;
    const lo = Math.min(...seen.map((v) => rows[v])), hi = Math.max(...seen.map((v) => rows[v]));
    if (hi - lo > gap) add("T4", `landmark ${n} sits at rows ${seen.map((v) => `${v} ${rows[v]}`).join(", ")}: ${hi - lo} px apart, at most ${gap.toFixed(1)} (2% of the height); the views do not agree`, { row: lo, rows });
  }

  // colour key of the front, and colours another view adds
  const key = planes.front ? colourKey(planes.front, W, H) : [];
  for (const v of Object.keys(planes)) {
    if (v === "front" || mirrorOf[v]) continue;
    const p = planes[v], off = new Uint8Array(N); let area = 0;
    for (let i = 0; i < N; i++) { if (!p.m[i]) continue; area++; const px = [p.L[i], p.A[i], p.B[i]]; if (key.every((k) => dE(px, k.lab) > LIMITS.keyDistance)) off[i] = 1; }
    for (const b of blobs(open(off, W, H, 1), W, H, Math.max(30, Math.round(LIMITS.newColourArea * area)))) {
      const s = [0, 0, 0]; for (const j of b.members) for (let c = 0; c < 3; c++) s[c] += canvases[v].data[j * 4 + c];
      add("T5", `the ${v} view has a ${hex(s.map((x) => x / b.members.length))} area the front does not have (${(b.area / area * 100).toFixed(1)}% of it)`, { boxes: [{ view: v, x: b.x, y: b.y, w: b.w, h: b.h }] });
    }
  }

  // the owner's yes, on these very files
  const ok = sheet.approved ?? {};
  if (typeof ok.words !== "string" || PLACEHOLDER.test(ok.words)) add("T6", "approved.words must quote what the owner said when they saw this sheet and said yes; ask them first");
  for (const v of VIEWS) {
    if (!views[v] || views[v].mirrorOf) continue;
    if (ok.sha256?.[v] !== views[v].sha256) add("T6", `the ${v} view is not the file the owner said yes to (approved.sha256.${v} ${ok.sha256?.[v] ? "differs" : "is missing"}); show them the sheet again`);
  }

  // what everything after this uses: each view on the canvas
  for (const [v, c] of Object.entries(canvases)) {
    const png = encodeMarked(W, H, c.data, { Sheet: `check-turnaround canvas of the ${v} view of ${sheet.id ?? "?"}` });
    writeFileSync(join(out, `${v}.png`), png);
    info[v] = { ...views[v], canvas: `${v}.png`, canvasSha256: sha256(png) };
  }
  writeFileSync(join(out, "sheet.png"), sheetPicture(canvases, lines, problems));
  const report = {
    tool: "check-turnaround.mjs", id: sheet.id ?? null, sheet: sheetPath, sheetSha256: sha256(readFileSync(sheetFile)), pass: problems.length === 0,
    canvas: CANVAS, views: info, key: key.map((k) => ({ share: +k.share.toFixed(3), lab: k.lab.map((x) => +x.toFixed(1)) })),
    mirrors: Object.fromEntries(Object.entries(shifts).map(([k, s]) => [k, +s.iou.toFixed(4)])), problems,
  };
  writeFileSync(join(out, "turnaround.json"), JSON.stringify(report, null, 2) + "\n");
  appendFileSync(join(out, "rounds.jsonl"), JSON.stringify({ at: new Date().toISOString(), pass: report.pass, problems: problems.length, codes: [...new Set(problems.map((p) => p.code))] }) + "\n");
  return { report, out };
}

function sheetPicture(canvases, lines, problems) {
  const { width: W, height: H } = CANVAS, gap = 16, p = painter(W * 4 + gap * 3, H);
  VIEWS.forEach((v, k) => { if (canvases[v]) p.over(canvases[v], k * (W + gap), 0); });
  const colours = [[220, 40, 40], [30, 120, 220], [20, 150, 60], [200, 120, 0], [150, 50, 200], [0, 150, 150], [200, 0, 120], [90, 90, 90]];
  Object.entries(lines).forEach(([, rows], n) => {
    const c = colours[n % colours.length], front = rows.front ?? Object.values(rows).find((r) => typeof r === "number");
    if (typeof front === "number") p.hline(0, p.W - 1, front, c, 6);
    VIEWS.forEach((v, k) => { if (typeof rows[v] === "number") for (let t = -1; t <= 1; t++) p.hline(k * (W + gap), k * (W + gap) + 40, rows[v] + t, c); });
  });
  for (const pr of problems) for (const b of pr.boxes ?? []) p.box(VIEWS.indexOf(b.view) * (W + gap) + b.x, b.y, b.w, b.h, [230, 60, 40]);
  return p.png({ Parts: "check-turnaround sheet picture" });
}

async function main() {
  let o;
  try { o = args(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  try {
    const { report, out } = checkTurnaround(o.sheet, o.root, o.out);
    if (o.json) console.log(JSON.stringify(report, null, 2));
    else {
      for (const pr of report.problems) console.log(`FAIL [${pr.code} ${pr.what}] ${pr.say}`);
      console.log(`look at: ${join(out, "sheet.png")} (front, left, right, back on one canvas; dashed lines are the front's landmarks)`);
      console.log(`TURNAROUND ${report.pass ? "PASS" : "FAIL"} views=${Object.keys(report.views).length} problems=${report.problems.length}`);
    }
    process.exit(report.pass ? 0 : 1);
  } catch (e) {
    if (e instanceof Usage) { console.error(e.message); process.exit(2); }
    throw e;
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
