#!/usr/bin/env node
// Owns the proof that rig2d.py still cuts, render_sprites.py still films and check-puppets.mjs still refuses what it
// claims. The figure is drawn here and the knight is a free test model of GameTools; both are for the test only, are
// never a reference and never ship in a game.
//
// Usage: node run-fixtures.mjs [--keep <dir>] [--blender PATH]     Exit 0 only when every case matches.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { findBlender } from "./check-sheet.mjs";
import { decodePng, encodePng } from "./lib/png.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const keep = process.argv.indexOf("--keep");
const root = keep > 0 ? process.argv[keep + 1] : mkdtempSync(join(tmpdir(), "living-2d-"));
const py = (...args) => spawnSync("python", args, { encoding: "utf8" });
const node = (...args) => spawnSync(process.execPath, args, { encoding: "utf8" });

const FIGURE = `
import sys
from PIL import Image, ImageDraw
s = 4
im = Image.new("RGBA", (200 * s, 256 * s))
d = ImageDraw.Draw(im)
ink, skin, coat, steel = (30, 20, 30, 255), (250, 206, 170, 255), (70, 120, 200, 255), (190, 200, 215, 255)
def limb(a, b, w, c):
    for width, colour in ((w + 8, ink), (w, c)):
        d.line([tuple(v * s for v in a), tuple(v * s for v in b)], fill=colour, width=width * s)
        for x, y in (a, b):
            d.ellipse([(x - width / 2) * s, (y - width / 2) * s, (x + width / 2) * s, (y + width / 2) * s], fill=colour)
def blob(x, y, rx, ry, c):
    d.ellipse([(x - rx - 4) * s, (y - ry - 4) * s, (x + rx + 4) * s, (y + ry + 4) * s], fill=ink)
    d.ellipse([(x - rx) * s, (y - ry) * s, (x + rx) * s, (y + ry) * s], fill=c)
limb((86, 200), (82, 238), 18, skin); limb((114, 200), (118, 238), 18, skin)
limb((76, 150), (40, 172), 14, skin); limb((34, 168), (16, 120), 8, steel)
limb((124, 150), (160, 172), 14, skin)
blob(100, 172, 32, 38, coat); blob(100, 84, 62, 56, skin)
for x in (78, 122):
    d.ellipse([(x - 9) * s, 72 * s, (x + 9) * s, 98 * s], fill=ink)
im.resize((200, 256), Image.LANCZOS).save(sys.argv[1])
`;
const RIG = {
  id: "char_test", picture: "public/char_test.png", faces: "left", moves: "walk", eyes: [[39, 33, 9, 10], [61, 33, 9, 10]], attack: { how: "slash", with: "armL" },
  bones: {
    body: { from: [50, 80], to: [50, 58] },
    head: { from: [50, 54], to: [50, 12], role: "head", thick: 42 },
    armL: { from: [38, 58], to: [20, 67], role: "arm", cut: true },
    blade: { from: [17, 66], to: [8, 47], of: "armL", role: "weapon" },
    armR: { from: [62, 58], to: [80, 67], role: "arm", cut: true },
    legL: { from: [43, 80], to: [41, 94], role: "leg" },
    legR: { from: [57, 80], to: [59, 94], role: "leg" },
  },
};
const only = (rig, names) => ({ ...rig, bones: Object.fromEntries(Object.entries(rig.bones).filter(([k]) => names.includes(k))) });

const CASES = [
  { name: "pass", codes: [] },
  { name: "fail-no-bodies", inventory: (a) => delete a.puppet, codes: ["P01"] },
  { name: "fail-doll", rig: only({ ...RIG, attack: { how: "bite", with: "head" } }, ["body", "head"]), codes: ["P02", "P04"] },
  { name: "fail-no-weapon", body: (b) => { b.attack = { how: "slash", with: "gone" }; }, codes: ["P03"] },
  { name: "fail-blow-without-a-weapon", body: (b) => { b.attack = { how: "slash", with: "legL" }; }, codes: ["P05"] },
  { name: "fail-tears", body: (b) => { for (const p of b.parts) p.on = p.on.map((_, i) => [i % 2 ? 2 : 4, 1]); }, codes: ["P06"] },
  { name: "fail-changed-after-the-yes", late: (b) => { b.weight = 1.4; }, codes: ["P07"] },
  { name: "fail-no-yes", motion: { owner: { words: "quick and funny, like a cartoon" } }, codes: ["P08"] },
  { name: "fail-rig-without-joint", rig: { ...RIG, bones: { ...RIG.bones, armL: { from: [38, 158], to: [20, 67], role: "arm" } } }, rigExit: 3 },
];

mkdirSync(root, { recursive: true });
const drawing = join(root, "figure.py");
writeFileSync(drawing, FIGURE);
let wrong = 0;
for (const c of CASES) {
  const dir = join(root, c.name);
  rmSync(dir, { recursive: true, force: true });
  for (const d of ["public/puppets", "content/rigs", ".work"]) mkdirSync(join(dir, d), { recursive: true });
  const drawn = py(drawing, join(dir, "public/char_test.png"));
  if (drawn.status !== 0) throw new Error(drawn.stderr);
  writeFileSync(join(dir, "content/rigs/char_test.json"), JSON.stringify(c.rig ?? RIG));
  const cut = py(join(HERE, "rig2d.py"), join(dir, "content/rigs/char_test.json"), "--out", join(dir, "public/puppets"), "--root", dir);
  let codes = [];
  let ok = cut.status === (c.rigExit ?? 0);
  if (ok && !c.rigExit) {
    const file = join(dir, "public/puppets/char_test.json");
    const change = (f) => { const b = JSON.parse(readFileSync(file, "utf8")); f(b); writeFileSync(file, JSON.stringify(b)); };
    if (c.body) change(c.body);
    const asset = { id: "char_test", kind: "character", file: "public/char_test.png", puppet: "public/puppets/char_test.json" };
    c.inventory?.(asset);
    writeFileSync(join(dir, "content/game-content.json"), JSON.stringify({ assets: [asset] }));
    writeFileSync(join(dir, "content/motion.json"), JSON.stringify(c.motion ?? { owner: { words: "quick and funny, like a cartoon", approved: "yes, I like how it swings (fixture)" } }));
    const page = node(join(HERE, "motion-board.mjs"), "--dir", join(dir, "public/puppets"), "--out", join(dir, ".work/motion-board.html"));
    if (page.status !== 0) throw new Error(page.stderr);
    if (c.late) change(c.late);
    const run = node(join(HERE, "check-puppets.mjs"), "--root", dir, "--json");
    codes = [...new Set(JSON.parse(run.stdout).findings.map((f) => f.code))].sort();
    ok = JSON.stringify(codes) === JSON.stringify(c.codes) && run.status === (c.codes.length ? 1 : 0);
  }
  if (!ok) wrong++;
  console.log(`${ok ? "MATCH   " : "MISMATCH"} ${c.name.padEnd(28)} rig exit=${cut.status} codes=${codes.join(",") || "-"}${ok ? "" : ` expected ${c.rigExit ?? c.codes.join(",")} ${cut.stdout}${cut.stderr}`}`);
}
// A character Blender filmed: one good sheet, then one change per refusal.
const blenderAt = process.argv.indexOf("--blender");
const blender = findBlender(blenderAt > 0 ? process.argv[blenderAt + 1] : undefined);
let pack;
try {
  pack = JSON.parse(readFileSync(join(homedir(), "GameTools", "tools.json"), "utf8"))["kaykit-adventurers"]?.path;
} catch {
  pack = undefined;
}
const HIDE = ["1H_Sword_Offhand", "Rectangle_Shield", "Round_Shield", "Spike_Shield", "2H_Sword", "Icosphere"];
const SPEC = {
  id: "char_knight", model: "models/Knight.glb", reference: "refs/knight.png", reference_given: "Fixture only: the gate's own test figure, never a reference for a game",
  character: ".work/character/char_knight/character-report.json",
  height: 120, fps: 8, outline: 2, hide: HIDE, likeness: { clip: "Idle", frame: 0, size: [600, 800] },
  clips: { idle: { clip: "Idle" }, walk: { clip: "Walking_A" }, attack: { clip: "1H_Melee_Attack_Chop" }, hurt: { clip: "Hit_A" }, fall: { clip: "Death_A" }, "skill:spin": { clip: "2H_Melee_Attack_Spin" }, "pose:sit": { clip: "Sit_Floor_Pose" } },
};
const film = (dir, ...more) => spawnSync(blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(HERE, "render_sprites.py"), "--", ...more, "--root", dir], { encoding: "utf8", timeout: 600000 });
const plain = (from, to) => { const p = decodePng(readFileSync(from)); writeFileSync(to, encodePng(p.width, p.height, p.data)); }; // the same picture without the text Blender writes into it
const sheetJson = (d) => join(d, "public/sprites/char_knight.json");
const edit = (d, f) => { const b = JSON.parse(readFileSync(sheetJson(d), "utf8")); f(b); writeFileSync(sheetJson(d), JSON.stringify(b)); };
const paint = (d, f) => { const file = sheetJson(d).replace(/json$/, "png"); const p = decodePng(readFileSync(file)); const b = JSON.parse(readFileSync(sheetJson(d), "utf8")); f(p, b); writeFileSync(file, encodePng(p.width, p.height, p.data)); };
const SHEET_CASES = [
  { name: "sheet-pass", codes: [] },
  { name: "sheet-model-changed", change: (d) => copyFileSync(join(pack, "Barbarian.glb"), join(d, "models/Knight.glb")), codes: ["P09", "P10", "P14"] },
  { name: "sheet-never-made-from-picture", spec: (s) => { delete s.character; }, codes: ["P14"] },
  { name: "sheet-character-failed", change: (d) => { const f = join(d, ".work/character/char_knight/character-report.json"); const r = JSON.parse(readFileSync(f, "utf8")); r.pass = false; writeFileSync(f, JSON.stringify(r)); }, codes: ["P14"] },
  { name: "sheet-painted-over", change: (d) => paint(d, (p, b) => { const [x, y, w, h] = b.frames[b.standing]; for (let v = h / 3; v < h / 2; v++) for (let u = w / 3; u < w / 2; u++) p.data.set([255, 0, 255, 255], ((y + Math.floor(v)) * p.width + x + Math.floor(u)) * 4); }), codes: ["P09"] },
  { name: "sheet-frame-cut", change: (d) => paint(d, (p, b) => { const [x, y, , h] = b.frames[3]; for (let v = 0; v < h / 2; v++) p.data.set([20, 20, 20, 255], ((y + v) * p.width + x) * 4); }), codes: ["P09", "P11"] },
  { name: "sheet-clip-missing", change: (d) => edit(d, (b) => { delete b.anims.hurt; }), codes: ["P13"] },
  { name: "sheet-statue", change: (d) => edit(d, (b) => { b.anims.idle.frames = b.anims.idle.frames.map(() => b.standing); }), codes: ["P04"] },
  { name: "sheet-blow-too-late", change: (d) => edit(d, (b) => { b.anims.attack.hit = b.anims.attack.frames.length - 1; }), codes: ["P05"] },
  { name: "sheet-walks-away", change: (d) => edit(d, (b) => { const f = b.anims.fall.frames; b.anims.walk.frames = b.anims.walk.frames.map((_, i) => (i % 2 ? f[f.length - 1] : b.standing)); }), codes: ["P12"] },
  { name: "sheet-reference-is-a-render", change: (d) => copyFileSync(join(root, "sheet-shots/knight.png"), join(d, "refs/knight.png")), codes: ["P10"] },
  { name: "sheet-reference-never-given", spec: (s) => { s.reference_given = ""; }, codes: ["P10"] },
  { name: "sheet-unlike-its-reference", change: (d) => plain(join(root, "sheet-shots/barbarian.png"), join(d, "refs/knight.png")), codes: ["P10"] },
];
if (!blender || !pack || !existsSync(join(pack ?? "", "Knight.glb"))) {
  wrong++;
  console.log(`MISMATCH sheets: ${!blender ? "Blender" : "the KayKit test models"} not found in GameTools/tools.json - the sheet cases cannot run`);
} else {
  const base = join(root, "sheet-base");
  rmSync(base, { recursive: true, force: true });
  for (const d of ["models", "refs", "content/sprites", "public/sprites", ".work"]) mkdirSync(join(base, d), { recursive: true });
  copyFileSync(join(pack, "Knight.glb"), join(base, "models/Knight.glb"));
  copyFileSync(join(pack, "Barbarian.glb"), join(base, "models/Barbarian.glb"));
  // Fixture only: a report standing in for the one check-character.mjs writes, so P14 can be tested on the test knight.
  mkdirSync(join(base, ".work/character/char_knight"), { recursive: true });
  writeFileSync(join(base, ".work/character/char_knight/character-report.json"), JSON.stringify({ tool: "check-character.mjs", id: "char_knight", pass: true, fixture: "Fixture only: not made by check-character.mjs", blendSha256: null, exports: [{ file: "models/Knight.glb", sha256: createHash("sha256").update(readFileSync(join(base, "models/Knight.glb"))).digest("hex") }], problems: [] }));
  writeFileSync(join(base, "content/sprites/char_knight.json"), JSON.stringify(SPEC, null, 1));
  writeFileSync(join(base, "content/sprites/barbarian.json"), JSON.stringify({ ...SPEC, id: "barbarian", model: "models/Barbarian.glb", hide: [] }, null, 1));
  const shots = join(root, "sheet-shots");
  mkdirSync(shots, { recursive: true });
  for (const [spec, out] of [["content/sprites/char_knight.json", "knight.png"], ["content/sprites/barbarian.json", "barbarian.png"]]) {
    const r = film(base, join(base, spec), "--likeness", join(shots, out));
    if (r.status !== 0) throw new Error(`render_sprites --likeness failed: ${r.stdout.slice(-400)}${r.stderr.slice(-400)}`);
  }
  plain(join(shots, "knight.png"), join(base, "refs/knight.png"));
  const sheet = film(base, join(base, "content/sprites/char_knight.json"), "--out", join(base, "public/sprites"));
  if (sheet.status !== 0) throw new Error(`render_sprites failed: ${sheet.stdout.slice(-400)}${sheet.stderr.slice(-400)}`);
  for (const c of SHEET_CASES) {
    const dir = join(root, c.name);
    rmSync(dir, { recursive: true, force: true });
    cpSync(base, dir, { recursive: true });
    if (c.spec) { const f = join(dir, "content/sprites/char_knight.json"); const s = JSON.parse(readFileSync(f, "utf8")); c.spec(s); writeFileSync(f, JSON.stringify(s)); }
    c.change?.(dir);
    writeFileSync(join(dir, "content/game-content.json"), JSON.stringify({ assets: [{ id: "char_knight", kind: "character", file: "refs/knight.png", sprites: "public/sprites/char_knight.json" }] }));
    writeFileSync(join(dir, "content/motion.json"), JSON.stringify({ owner: { words: "quick and funny, like a cartoon", approved: "yes, I like how it swings (fixture)" } }));
    const page = node(join(HERE, "motion-board.mjs"), "--dir", join(dir, "public/sprites"), "--out", join(dir, ".work/motion-board.html"));
    if (page.status !== 0) throw new Error(page.stderr);
    const run = node(join(HERE, "check-puppets.mjs"), "--root", dir, "--json", ...(blender ? ["--blender", blender] : []));
    let codes = [];
    try { codes = [...new Set(JSON.parse(run.stdout).findings.map((f) => f.code))].sort(); } catch { codes = ["<unparsable>"]; }
    const ok = JSON.stringify(codes) === JSON.stringify(c.codes) && run.status === (c.codes.length ? 1 : 0);
    if (!ok) wrong++;
    const why = ok ? "" : ` expected ${c.codes.join(",") || "-"} ${(() => { try { return JSON.parse(run.stdout).findings.map((f) => `${f.code}: ${f.msg}`).join(" | ").slice(0, 600); } catch { return run.stderr.slice(-300); } })()}`;
    console.log(`${ok ? "MATCH   " : "MISMATCH"} ${c.name.padEnd(28)} codes=${codes.join(",") || "-"}${why}`);
  }
}

if (keep < 0) rmSync(root, { recursive: true, force: true });
console.log(`CASES ${CASES.length + SHEET_CASES.length} | MISMATCH ${wrong}`);
process.exit(wrong ? 1 : 0);
