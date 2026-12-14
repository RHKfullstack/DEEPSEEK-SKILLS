#!/usr/bin/env node
// Owns the proof that rig2d.py still cuts and check-puppets.mjs still refuses what it claims. The figure is drawn here
// for the test only and never ships in a game.
//
// Usage: node run-fixtures.mjs [--keep <dir>]     Exit 0 only when every case matches.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
if (keep < 0) rmSync(root, { recursive: true, force: true });
console.log(`CASES ${CASES.length} | MISMATCH ${wrong}`);
process.exit(wrong ? 1 : 0);
