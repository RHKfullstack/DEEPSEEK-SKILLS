#!/usr/bin/env node
// Owns the proof that the gates of character-from-picture refuse what they claim. Fixture only: a test figure is
// built in Blender from simple shapes (fixtures/figure.py) and its own render stands in for an approved sheet, which
// no real character may ever do (check-turnaround refuses a render; here the marks are stripped for the test).
//
// Usage: node run-fixtures.mjs [--keep DIR] [--blender EXE]     Exit 0 only when every case matches.

import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CANVAS, VIEWS, decodePng, encodePng, labPlanes, blobs, loadCutOut, onCanvas, sha256, rgbOf } from "./lib/picture.mjs";
import { findBlender } from "./check-character.mjs";
import { regionsOf } from "./part-map.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const keep = argv.includes("--keep") ? argv[argv.indexOf("--keep") + 1] : null;
const BLENDER = findBlender(argv.includes("--blender") ? argv[argv.indexOf("--blender") + 1] : undefined);
const TMP = keep ?? mkdtempSync(join(tmpdir(), "cfp-fixtures-"));
mkdirSync(TMP, { recursive: true });
const WORDS = "Fixture only: a test figure from fixtures/figure.py, never a reference of a character";
const PARTS = [["head", "Head"], ["hair", "Hair"], ["body", "Body"], ["arms", "Arms"], ["legs", "Legs"]];
const COLOURS = ["#ff0000", "#00c800", "#0050ff", "#ffd200", "#ff00ff"];

let cases = 0, bad = 0;
const results = [];
function report(name, ok, got) { cases++; if (!ok) bad++; results.push(`${ok ? "MATCH   " : "MISMATCH"} ${name.padEnd(34)} ${got}`); console.log(results[results.length - 1]); }
const codesOf = (out) => [...new Set([...out.matchAll(/FAIL \[([A-Z]\d+)/g)].map((m) => m[1]))].sort();
function node(script, args, cwd) { const r = spawnSync(process.execPath, [join(HERE, script), ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 26, timeout: 900000 }); return { status: r.status, out: `${r.stdout}${r.stderr}` }; }
function blender(script, args, cwd) {
  const r = spawnSync(BLENDER, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 26, timeout: 900000 });
  if (r.status !== 0) throw new Error(`blender ${script} failed: ${`${r.stdout}${r.stderr}`.split(/\r?\n/).filter((l) => /Error|render_views|export_glb/.test(l)).slice(-4).join(" | ")}`);
  return r.stdout;
}
/** exact: the codes must be these; must: it fails and these codes are among them. */
function expect(name, r, want) {
  const got = codesOf(r.out);
  const ok = want.pass ? r.status === 0 && got.length === 0
    : want.exact ? r.status === 1 && JSON.stringify(got) === JSON.stringify([...want.exact].sort())
    : r.status === 1 && want.must.every((c) => got.includes(c));
  report(name, ok, `exit=${r.status} codes=${got.join(",") || "-"}${ok ? "" : ` want=${want.pass ? "pass" : (want.exact ?? want.must).join(",")}`}`);
}
const writeJson = (f, o) => { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, JSON.stringify(o, null, 2) + "\n"); };
const readJsonF = (f) => JSON.parse(readFileSync(f, "utf8"));
/** A PNG without its text chunks: the fixture's stand-in for a picture the owner approved. */
function unmarked(buf) { const img = decodePng(buf); return encodePng(img.width, img.height, img.data); }

if (!BLENDER) { console.log("MISMATCH Blender not found: give --blender, BLENDER or GameTools/tools.json"); console.log("CASES 0 | MISMATCH 1"); process.exit(1); }

// ---- the figures ------------------------------------------------------------------------------------------
const MODELS = join(TMP, "models");
mkdirSync(MODELS, { recursive: true });
for (const v of ["full", "blockout", "bighead", "nobun", "redhair", "horn", "stuckeyes"]) blender(join(HERE, "fixtures", "figure.py"), ["--out", join(MODELS, `${v}.blend`), "--variant", v], TMP);

// ---- the base project: the sheet, its parts, the character file --------------------------------------------
const BASE = join(TMP, "base");
mkdirSync(join(BASE, "models"), { recursive: true });
copyFileSync(join(MODELS, "full.blend"), join(BASE, "models", "fig.blend"));
const character = { id: "fig", model: "models/fig.blend", turnaround: "refs/fig/turnaround/turnaround.json", parts: "refs/fig/parts/parts-map.json", outline: 2, ink: "#1d2433", light: [0.78, 0.5], exports: ["models/fig.glb"] };
writeJson(join(BASE, "fig.json"), character);
// film the figure once with a part list written by hand, to make the stand-in sheet
writeJson(join(BASE, "refs/fig/parts/parts-map.json"), { tool: "part-map.mjs", list: PARTS.map(([id, col], n) => ({ id, colour: COLOURS[n], collections: [col] })) });
writeJson(join(BASE, "refs/fig/turnaround/turnaround.json"), {});
blender(join(HERE, "render_views.py"), [join(BASE, "fig.json"), "--out", join(TMP, "sheet-film"), "--root", BASE], BASE);
const film = readJsonF(join(TMP, "sheet-film", "views.json"));
const sheet = { id: "fig", views: {}, made: {}, oneSided: [], lines: {}, approved: { words: WORDS, sha256: {} } };
for (const v of VIEWS) {
  const png = unmarked(readFileSync(join(TMP, "sheet-film", `${v}.png`)));
  writeFileSync(join(BASE, "refs/fig", `${v}.png`), png);
  sheet.views[v] = `refs/fig/${v}.png`; sheet.made[v] = "fixture render"; sheet.approved.sha256[v] = sha256(png);
}
const row = (z) => Math.round(CANVAS.feet - film.outlinePx - (z - film.zmin) * film.pixelsPerUnit);
sheet.lines = {
  buns: { front: row(1.86), left: row(1.86), right: row(1.86), back: row(1.86) },
  eyes: { front: row(1.4), left: row(1.4), right: row(1.4), back: null },
  chin: { front: row(1.0), left: row(1.0), right: row(1.0), back: row(1.0) },
  hem: { front: row(0.44), left: row(0.44), right: row(0.44), back: row(0.44) },
  boots: { front: row(0.2), left: row(0.2), right: row(0.2), back: row(0.2) },
};
writeJson(join(BASE, "refs/fig/sheet.json"), sheet);
rmSync(join(BASE, "refs/fig/turnaround"), { recursive: true, force: true });
const turn = node("check-turnaround.mjs", ["--sheet", "refs/fig/sheet.json"], BASE);
if (turn.status !== 0) { console.log(turn.out); console.log("MISMATCH the fixture sheet itself does not pass"); process.exit(1); }

// seeds: every flat area of each canvas view goes to the part the film's part picture shows there most
const parts = { id: "fig", turnaround: "refs/fig/turnaround/turnaround.json", parts: PARTS.map(([id, col]) => ({ id, collections: [col], views: {} })) };
for (const v of VIEWS) {
  const canvas = decodePng(readFileSync(join(BASE, "refs/fig/turnaround", `${v}.png`)));
  const idc = onCanvas(loadCutOut(join(TMP, "sheet-film", `${v}.parts.png`), "part picture"));
  const W = CANVAS.width, p = labPlanes(canvas), { regions } = regionsOf(p, W, CANVAS.height);
  const rgb = COLOURS.map(rgbOf), seeds = PARTS.map(() => []), seen = PARTS.map(() => 0);
  const partAt = (j) => { const o = j * 4; if (idc.data[o + 3] < 128) return -1; let k = -1, bd = 90; rgb.forEach((c, n) => { const d = Math.hypot(idc.data[o] - c[0], idc.data[o + 1] - c[1], idc.data[o + 2] - c[2]); if (d < bd) { bd = d; k = n; } }); return k; };
  for (let j = 0; j < W * CANVAS.height; j++) { const k = partAt(j); if (k >= 0) seen[k]++; }
  for (const r of regions) {
    if (r.area < 25) continue;
    const votes = new Array(PARTS.length).fill(0);
    for (const j of r.members) { const k = partAt(j); if (k >= 0) votes[k]++; }
    const k = votes.indexOf(Math.max(...votes)); if (votes[k] === 0) continue;
    const inner = r.members[Math.floor(r.members.length / 2)];
    seeds[k].push([inner % W, (inner / W) | 0]);
  }
  const area = seen.reduce((a, b) => a + b, 0);
  PARTS.forEach((_, n) => { parts.parts[n].views[v] = seen[n] / area < 0.002 ? { hidden: true } : { seeds: seeds[n] }; });
}
writeJson(join(BASE, "refs/fig/parts.json"), parts);
rmSync(join(BASE, "refs/fig/parts"), { recursive: true, force: true });
const pm = node("part-map.mjs", ["--parts", "refs/fig/parts.json"], BASE);
if (pm.status !== 0) { console.log(pm.out); console.log("MISMATCH the fixture part map itself does not pass"); process.exit(1); }

const project = (name) => { const d = join(TMP, name); rmSync(d, { recursive: true, force: true }); cpSync(BASE, d, { recursive: true }); return d; };
const setModel = (d, v) => copyFileSync(join(MODELS, `${v}.blend`), join(d, "models", "fig.blend"));
const filmRound = (d, round) => blender(join(HERE, "render_views.py"), [join(d, "fig.json"), "--out", join(d, ".work/character/fig", round), "--root", d], d);
const stage = (d, round, st) => node("check-part.mjs", ["--character", "fig.json", "--round", `.work/character/fig/${round}`, "--stage", st], d);

// ---- the turnaround gate ----------------------------------------------------------------------------------
function turnCase(name, change, want) {
  const d = project(`turn-${name}`), s = readJsonF(join(d, "refs/fig/sheet.json"));
  const img = (v) => decodePng(readFileSync(join(d, s.views[v])));
  const save = (v, im, approve = true) => { const png = encodePng(im.width, im.height, im.data); writeFileSync(join(d, s.views[v]), png); if (approve) s.approved.sha256[v] = sha256(png); };
  const paint = (im, x0, y0, w, h, rgb) => { for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (x >= 0 && y >= 0 && x < im.width && y < im.height) im.data.set([...rgb, 255], (y * im.width + x) * 4); };
  change({ d, s, img, save, paint });
  writeJson(join(d, "refs/fig/sheet.json"), s);
  expect(`turnaround ${name}`, node("check-turnaround.mjs", ["--sheet", "refs/fig/sheet.json"], d), want);
}
turnCase("pass", () => {}, { pass: true });
turnCase("view-missing", ({ s }) => { delete s.views.right; }, { exact: ["T1"] });
turnCase("back-is-another-pose", ({ img, save, paint }) => { const b = img("back"); paint(b, 520, 260, 110, 220, [244, 239, 214]); save("back", b); }, { exact: ["T2"] });
turnCase("sides-disagree", ({ img, save, paint }) => { const l = img("left"); paint(l, 140, 300, 110, 200, [244, 239, 214]); save("left", l); }, { exact: ["T3"] });
turnCase("lines-apart", ({ s }) => { s.lines.chin.left += 30; }, { exact: ["T4"] });
turnCase("new-colour-in-back", ({ img, save }) => { const b = img("back"); for (let i = 0; i < b.width * b.height; i++) { const o = i * 4; if (b.data[o + 3] > 128 && b.data[o + 1] > 150 && b.data[o] < 140 && b.data[o + 2] > 140) b.data.set([208, 74, 74], o); } save("back", b); }, { exact: ["T5"] });
turnCase("no-yes", ({ s }) => { s.approved.words = ""; }, { exact: ["T6"] });
turnCase("changed-after-yes", ({ img, save, paint }) => { const f = img("front"); paint(f, 380, 300, 6, 6, [246, 213, 195]); save("front", f, false); }, { exact: ["T6"] });
turnCase("one-sided-not-listed", ({ s }) => { delete s.oneSided; }, { exact: ["T8"] });
turnCase("flipped-view-not-declared", ({ s }) => { s.made.right = "the left view, flipped"; }, { exact: ["T8"] });
turnCase("mirror-with-a-one-sided-part", ({ s }) => { s.oneSided = [{ part: "bun", side: "right" }]; s.mirror = { right: "left" }; }, { exact: ["T8"] });
turnCase("mirror-of-a-symmetric-figure", ({ s }) => { s.mirror = { right: "left" }; s.made.right = "the left view, mirrored"; }, { pass: true });
turnCase("render-as-view", ({ d, s }) => { const buf = readFileSync(join(TMP, "sheet-film", "front.png")); writeFileSync(join(d, s.views.front), buf); s.approved.sha256.front = sha256(buf); }, { exact: ["T7"] });

// ---- the part map -----------------------------------------------------------------------------------------
function partsCase(name, change, want) {
  const d = project(`parts-${name}`), p = readJsonF(join(d, "refs/fig/parts.json"));
  change(p);
  writeJson(join(d, "refs/fig/parts.json"), p);
  expect(`part-map ${name}`, node("part-map.mjs", ["--parts", "refs/fig/parts.json"], d), want);
}
partsCase("pass", () => {}, { pass: true });
partsCase("one-area-two-parts", (p) => { p.parts[1].views.front.seeds.push(p.parts[0].views.front.seeds[0]); }, { exact: ["U1"] });
partsCase("arms-left-out", (p) => { p.parts.splice(3, 1); }, { exact: ["U2"] });
partsCase("legs-not-pointed-at", (p) => { p.parts[4].views.left = {}; }, { exact: ["U2", "U3"] });
partsCase("seed-outside", (p) => { p.parts[0].views.front.seeds.push([3, 3]); }, { exact: ["U4"] });

// ---- the stages, in order ---------------------------------------------------------------------------------
const good = project("stages-good");
setModel(good, "blockout"); filmRound(good, "round-01");
expect("stage blockout of rough shapes", stage(good, "round-01", "blockout"), { pass: true });
const afterBlockout = project("after-blockout"); cpSync(join(good, ".work"), join(afterBlockout, ".work"), { recursive: true });
expect("stage head while still rough", stage(good, "round-01", "head"), { must: ["C4", "C6", "C10"] });
setModel(good, "full"); filmRound(good, "round-02");
for (const st of ["head", "hair", "body", "arms", "legs", "whole"]) expect(`stage ${st}`, stage(good, "round-02", st), { pass: true });
const afterHead = project("after-head"); cpSync(join(good, ".work"), join(afterHead, ".work"), { recursive: true });

const order = project("stages-order"); filmRound(order, "round-01");
expect("stage head before the blockout", stage(order, "round-01", "head"), { exact: ["C0"] });

const bighead = join(TMP, "stages-bighead"); rmSync(bighead, { recursive: true, force: true }); cpSync(afterBlockout, bighead, { recursive: true });
setModel(bighead, "bighead"); filmRound(bighead, "round-02");
expect("stage head too big for the body", stage(bighead, "round-02", "head"), { must: ["C8"] });

for (const [v, want] of [["nobun", ["C2"]], ["redhair", ["C4"]], ["horn", ["C3"]]]) {
  const d = join(TMP, `stages-${v}`); rmSync(d, { recursive: true, force: true }); cpSync(afterHead, d, { recursive: true });
  setModel(d, v); filmRound(d, "round-03");
  expect(`stage hair ${v}`, stage(d, "round-03", "hair"), { must: want });
}

const glued = join(TMP, "stages-stuckeyes"); rmSync(glued, { recursive: true, force: true }); cpSync(afterBlockout, glued, { recursive: true });
setModel(glued, "stuckeyes"); filmRound(glued, "round-02");
expect("stage head with eyes glued on as balls", stage(glued, "round-02", "head"), { must: ["C3"] });

// hull.py builds every part from the sheet's outlines, in place of the blockout's rough shapes, painted from the sheet
const hulled = join(TMP, "stages-hull"); rmSync(hulled, { recursive: true, force: true }); cpSync(afterBlockout, hulled, { recursive: true });
setModel(hulled, "blockout");
blender(join(HERE, "hull.py"), ["fig.json", "--root", hulled], hulled);
filmRound(hulled, "round-02");
{
  const r = stage(hulled, "round-02", "head"), got = codesOf(r.out);
  const shapes = [...r.out.matchAll(/head overlaps its sheet area ([\d.]+)%/g)].map((m) => +m[1]);
  report("hull.py builds the head from the sheet", got.every((c) => c === "C1") && shapes.every((x) => x >= 88), `exit=${r.status} codes=${got.join(",") || "-"}${shapes.length ? ` shape ${shapes.join("%, ")}%` : ""}`);
}

const stale = join(TMP, "stages-stale"); rmSync(stale, { recursive: true, force: true }); cpSync(afterBlockout, stale, { recursive: true });
setModel(stale, "full"); filmRound(stale, "round-02"); setModel(stale, "bighead");
expect("stage judged on a model changed after filming", stage(stale, "round-02", "head"), { must: ["C0"] });

const tired = join(TMP, "stages-rounds"); rmSync(tired, { recursive: true, force: true }); cpSync(afterBlockout, tired, { recursive: true });
setModel(tired, "full"); filmRound(tired, "round-02");
{ const f = join(tired, ".work/character/fig/stages.jsonl"); let t = readFileSync(f, "utf8"); for (let n = 0; n < 12; n++) t += JSON.stringify({ stage: "head", pass: false }) + "\n"; writeFileSync(f, t); }
expect("stage head after 12 failed rounds", stage(tired, "round-02", "head"), { exact: ["C9"] });
{ const c = readJsonF(join(tired, "fig.json")); c.moreRounds = { head: [{ words: "TODO" }] }; writeJson(join(tired, "fig.json"), c); }
expect("stage head, more rounds without words", stage(tired, "round-02", "head"), { exact: ["C9"] });
{ const c = readJsonF(join(tired, "fig.json")); c.moreRounds = { head: [{ words: "Fixture only: twelve more rounds for the head" }] }; writeJson(join(tired, "fig.json"), c); }
expect("stage head, the owner gave more rounds", stage(tired, "round-02", "head"), { pass: true });

{ const d = project("parts-stale"); const f = join(d, "refs/fig/turnaround/front.png"); const im = decodePng(readFileSync(f)); im.data[(300 * im.width + 384) * 4] ^= 8; writeFileSync(f, encodePng(im.width, im.height, im.data));
  expect("part-map on a changed turnaround", node("part-map.mjs", ["--parts", "refs/fig/parts.json"], d), { must: ["U5"] }); }

// ---- the last gate ----------------------------------------------------------------------------------------
blender(join(HERE, "export_glb.py"), [join(good, "fig.json"), "--root", good], good);
expect("character all stages and the export", node("check-character.mjs", ["--character", "fig.json", "--blender", BLENDER], good), { pass: true });
const v1 = node("check-character.mjs", ["--verify", ".work/character/fig/character-report.json", "--model", "models/fig.glb"], good);
report("verify the export that passed", v1.status === 0, `exit=${v1.status}`);
// the film of a passed character, in the look it passed in
const filmRun = (d) => spawnSync(BLENDER, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(HERE, "film.py"), "--",
  "fig.json", "--out", ".work/film/turn", "--orbit", "90", "--frames", "1-3", "--size", "480x270", "--background", "#f4efe6"], { cwd: d, encoding: "utf8", maxBuffer: 1 << 26, timeout: 900000 });
{
  const f = filmRun(good), film = join(good, ".work/film/turn/film.json");
  const made = existsSync(film) ? readJsonF(film) : {};
  report("film the character that passed", f.status === 0 && made.count === 3 && made.look === "toon" && existsSync(join(good, ".work/film/turn/frame_0003.png")), `exit=${f.status} frames=${made.count ?? 0}`);
  const v = node("check-character.mjs", ["--verify", ".work/character/fig/character-report.json", "--model", "models/fig.blend", "--film", ".work/film/turn/film.json"], good);
  report("verify the model and its film", v.status === 0, `exit=${v.status}`);
  writeJson(join(good, ".work/film/other.json"), { ...made, tool: "render_video.py" });
  const w = node("check-character.mjs", ["--verify", ".work/character/fig/character-report.json", "--model", "models/fig.blend", "--film", ".work/film/other.json"], good);
  report("verify a film another tool made", w.status === 1, `exit=${w.status}`);
}
const changed = join(TMP, "character-changed"); rmSync(changed, { recursive: true, force: true }); cpSync(good, changed, { recursive: true });
setModel(changed, "nobun");
expect("character changed after it passed", node("check-character.mjs", ["--character", "fig.json", "--blender", BLENDER], changed), { must: ["K4", "K5"] });
const v2 = node("check-character.mjs", ["--verify", ".work/character/fig/character-report.json", "--model", "models/fig.blend"], changed);
report("verify a changed model", v2.status === 1, `exit=${v2.status}`);
{ const f = filmRun(changed); report("film a model changed after it passed", f.status === 1 && /FILM REFUSED/.test(`${f.stdout}`), `exit=${f.status}`); }
const skipped = join(TMP, "character-skipped"); rmSync(skipped, { recursive: true, force: true }); cpSync(afterBlockout, skipped, { recursive: true });
setModel(skipped, "full"); { const c = readJsonF(join(skipped, "fig.json")); c.exports = []; writeJson(join(skipped, "fig.json"), c); }
expect("character whose parts were never judged", node("check-character.mjs", ["--character", "fig.json", "--blender", BLENDER], skipped), { exact: ["K3"] });

if (!keep) rmSync(TMP, { recursive: true, force: true });
console.log(`CASES ${cases} | MISMATCH ${bad}`);
process.exit(bad ? 1 : 0);
