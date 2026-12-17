#!/usr/bin/env node
// Proves that check-godot.mjs accepts a good game and refuses bad ones. Each case is the template with one thing broken.
// Needs Godot, Blender, the kaykit-adventurers pack (game-tools.mjs status), the game-art-pipeline skill beside this
// one (check-likeness.mjs) and Chrome or Edge. Takes a few minutes.
//   node run-godot-fixtures.mjs [--only <part of a name>] [--keep]      --keep leaves the projects in place
// Exit: 0 every case as expected, 1 a mismatch, 2 a tool is missing.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url)); const TEMPLATE = join(HERE, "..", "templates", "living-game");
const pack = spawnSync(process.execPath, [join(HERE, "game-tools.mjs"), "path", "kaykit-adventurers"], { encoding: "utf8" });
if (pack.status !== 0) { console.error(pack.stderr.trim()); process.exit(2); }
const work = mkdtempSync(join(tmpdir(), "godot-fixtures-")); const only = process.argv.includes("--only") ? process.argv[process.argv.indexOf("--only") + 1] : "";

// A test-only design: one chibi knight against one barbarian on a bare floor, without music.
const clips = (idle) => ({ idle, run: "Running_A", left: "Running_Strafe_Left", right: "Running_Strafe_Right", hit: "Hit_A", hit_heavy: "Hit_B", fall: "Death_B", cheer: "Cheer", dodge_forward: "Dodge_Forward", dodge_back: "Dodge_Backward", dodge_left: "Dodge_Left", dodge_right: "Dodge_Right" });
const t = JSON.parse(readFileSync(join(TEMPLATE, "design.json"), "utf8"));
const good = { ...t, owner: { words: "fixture: a chibi duel", approved: "fixture" }, title: "Fixture", style: { name: "chibi", heads_tall: [1.8, 3] },
  look: { ...t.look, shading: "soft", font: ["Arial"], colors: { key: "#ffffff", ambient: "#8090b0", sky_top: "#203050", sky_low: "#8090a0", fire: "#ff8a3c", ink: "#ffffff", shade: "#101018", accent: "#ffd080", hero: "#80b0e0", foe: "#c03030" } },
  stage: { model: "res://floor.tscn", ring: 8, reference: "res://refs/place.png", reference_given: "Fixture only: the gate's own test place, never a reference for a game", view: { from: [0, 6, 14], at: [0, 1, 0], fov: 42 } }, music: "", words: { win: "Win", win_sub: "", lose: "Lose", lose_sub: "", enter: "%d of %d" }, player: "knight", foes: ["barbarian", "barbarian"],
  cast: {
    knight: { title: "Knight", model: "res://models/Knight.glb", height: 2.3, hp: 130, speed: 4.4, wit: 0.8, wear: ["1H_Sword", "Badge_Shield", "Knight_Cape"], weapon: "1H_Sword", hang: ["Knight_Cape"], trail: "#a6d9ff", clips: { ...clips("Idle"), guard: "Blocking", guard_hit: "Block_Hit" }, blows: [{ clip: "1H_Melee_Attack_Slice_Diagonal", power: 12, reach: 2.5, push: 3.4, rate: 1.15 }, { clip: "1H_Melee_Attack_Chop", power: 22, reach: 2.7, push: 5, rate: 1.1, heavy: true }] },
    barbarian: { title: "Barbarian", model: "res://models/Barbarian.glb", height: 2.3, hp: 70, speed: 3.6, wit: 0.2, wear: ["2H_Axe"], weapon: "2H_Axe", hang: [], trail: "#ff8c4d", clips: clips("2H_Melee_Idle"), blows: [{ clip: "2H_Melee_Attack_Slice", power: 10, reach: 2.8, push: 3, rate: 0.85 }] },
  } };
const FLOOR = '[gd_scene format=3]\n\n[sub_resource type="BoxMesh" id="1"]\nsize = Vector3(40, 1, 40)\n\n[sub_resource type="StandardMaterial3D" id="2"]\nalbedo_color = Color(0.5, 0.48, 0.44, 1)\n\n[node name="Floor" type="Node3D"]\n\n[node name="Slab" type="MeshInstance3D" parent="."]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -0.5, 0)\nmesh = SubResource("1")\nsurface_material_override/0 = SubResource("2")\n';
const base = join(work, "good"); cpSync(TEMPLATE, base, { recursive: true });
mkdirSync(join(base, "models"), { recursive: true });
for (const m of ["Knight", "Barbarian"]) copyFileSync(join(pack.stdout.trim(), `${m}.glb`), join(base, "models", `${m}.glb`));
for (const [w, c] of Object.entries(good.cast)) { c.reference = `res://refs/${w}.png`; c.reference_given = "Fixture only: the gate's own test figure, never a reference for a game"; }
// Each character's reference. In the fixture it is the game's own picture of the character at another size, standing
// in for the owner's cut-out picture. Only this test does that: a game takes its references from the owner.
const pathOf = (id) => spawnSync(process.execPath, [join(HERE, "game-tools.mjs"), "path", id], { encoding: "utf8" }).stdout.trim();
const refsFromGame = (d, names) => {
  const exe = pathOf("godot"), con = exe.replace(/\.exe$/i, "_console.exe"), g = existsSync(con) ? con : exe, tmp = join(d, ".work", "ref-shots");
  spawnSync(g, ["--headless", "--path", d, "--import"], { encoding: "utf8", timeout: 300000 });
  const r = spawnSync(g, ["--resolution", "640x360", "--windowed", "--disable-vsync", "--path", d, "--", "--likeness", tmp, "900", "1100"], { encoding: "utf8", timeout: 300000 });
  mkdirSync(join(d, "refs"), { recursive: true });
  for (const w of names ?? Object.keys(JSON.parse(readFileSync(join(d, "design.json"), "utf8")).cast)) {
    const f = join(tmp, `${w}.png`); if (!existsSync(f)) throw new Error(`no likeness shot of ${w}:\n${r.stdout}${r.stderr}`); copyFileSync(f, join(d, "refs", `${w}.png`)); }
  rmSync(tmp, { recursive: true, force: true });
};
// The place drawn by the game itself from a view, as the reference of the fixture's place: for the gate's test only.
const placeFromGame = (d, view, out) => {
  const exe = pathOf("godot"), con = exe.replace(/\.exe$/i, "_console.exe"), g = existsSync(con) ? con : exe, file = join(d, "design.json"), keep = readFileSync(file, "utf8");
  if (view) { const x = JSON.parse(keep); x.stage.view = view; writeFileSync(file, JSON.stringify(x)); }
  const r = spawnSync(g, ["--resolution", "960x540", "--windowed", "--disable-vsync", "--path", d, "--", "--place", out], { encoding: "utf8", timeout: 300000 });
  writeFileSync(file, keep);
  if (!existsSync(out)) throw new Error(`no place shot:\n${r.stdout}${r.stderr}`);
};
// A picture Blender rendered of the model, used as a reference: the gate must see that it is not the owner's.
const blenderShot = (model, out) => { const r = spawnSync(pathOf("blender"), ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(HERE, "render_likeness.py"), "--", "--model", model, "--out", out], { encoding: "utf8", timeout: 300000 }); if (r.status) throw new Error(r.stdout + r.stderr); rmSync(out.replace(/\.png$/, ".json"), { force: true }); };
// The mark check-godot puts on its own likeness shots.
const markShot = (f) => { const b = readFileSync(f), body = Buffer.from("tEXtLikeness\0check-godot G14 shot of the model; never a reference", "latin1");
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length - 4); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
  writeFileSync(f, Buffer.concat([b.subarray(0, 33), len, body, sum, b.subarray(33)])); };
writeFileSync(join(base, "floor.tscn"), FLOOR); writeFileSync(join(base, "design.json"), JSON.stringify(good)); writeFileSync(join(base, "project.godot"), readFileSync(join(base, "project.godot"), "utf8").replace('"REPLACE"', '"Fixture"')); refsFromGame(base); placeFromGame(base, null, join(base, "refs", "place.png"));

// Each character's report from character-from-picture. Fixture only: written here for the fixture's own models so
// the gate's G16 check can be tested; a game takes the report check-character.mjs wrote after every stage passed.
const passReport = (d, w, model) => { const file = join(d, ".work", "character", w, "character-report.json"); mkdirSync(dirname(file), { recursive: true });
  const sha = createHash("sha256").update(readFileSync(join(d, model.replace(/^res:\/\//, "")))).digest("hex");
  writeFileSync(file, JSON.stringify({ tool: "check-character.mjs", id: w, pass: true, fixture: "Fixture only: not made by check-character.mjs", blendSha256: null, exports: [{ file: model, sha256: sha }], problems: [] })); };
const reports = (d) => { const x = JSON.parse(readFileSync(join(d, "design.json"), "utf8")); for (const [w, c] of Object.entries(x.cast)) { passReport(d, w, c.model); c.character = `.work/character/${w}/character-report.json`; } writeFileSync(join(d, "design.json"), JSON.stringify(x)); };
reports(base);
const swap = (dir, file, a, b) => { const p = join(dir, file); const s = readFileSync(p, "utf8").replace(/\r\n/g, "\n"); if (!s.includes(a)) throw new Error(`fixture is out of date: ${file} no longer has ${a.slice(0, 60)}`); writeFileSync(p, s.split(a).join(b)); };
const plan = (change) => (dir) => { const d = JSON.parse(readFileSync(join(dir, "design.json"), "utf8")); change(d); writeFileSync(join(dir, "design.json"), JSON.stringify(d)); };
// A stage for rules that live in a page: nobody holds keys, and the rehearsal shows the whole cast.
const stage = (d) => { plan((x) => { x.cast.squire = { ...x.cast.knight, title: "Squire", height: 2 }; x.cast.hound = { ...x.cast.barbarian, title: "Hound", height: 1.2, blows: [] }; x.allies = ["squire"]; x.pets = ["hound"]; x.foes = ["barbarian"]; x.controls = {}; })(d); swap(d, "project.godot", "res://main.tscn", "res://battle.tscn"); };
const tool = (id) => spawnSync(process.execPath, [join(HERE, "game-tools.mjs"), "path", id], { encoding: "utf8" }).stdout.trim();
const toWeb = (d) => { mkdirSync(join(d, "build", "web"), { recursive: true }); for (const a of [["--import"], ["--export-release", "Web", join(d, "build", "web", "index.html")]]) spawnSync(tool("godot"), ["--headless", "--path", d, ...a], { encoding: "utf8" }); };
const sculpt = (d) => { plan((x) => { const k = x.cast.knight; k.sculpt = { from: k.model, keep: ["1H_Sword"], parts: [{ shape: "limb", chain: ["hips", "spine", "chest", "head"], thick: [0.12, 0.15, 0.13, 0.05], color: "#b06030" }, { shape: "limb", chain: ["upperarm_l", "lowerarm_l", "hand_l"], thick: [0.05, 0.05, 0.05], color: "#80c050", mirror: true }, { shape: "limb", chain: ["upperleg_l", "lowerleg_l", "foot_l"], thick: [0.06, 0.06, 0.06], color: "#80c050", mirror: true }, { shape: "egg", bone: "head", at: [0, 0.2, 0], size: [0.45, 0.42, 0.42], color: "#a0e070" }, { shape: "leaf", bone: "head", at: [0.02, 0.4, 0], size: [0.15, 0.28, 0.14], turn: [0, 0, -38], color: "#409030", attach: "Leaf", mirror: true }] }; k.model = "res://models/sprout.glb"; k.wear = ["1H_Sword", "Leaf_L", "Leaf_R"]; k.hang = []; })(d);
  const r = spawnSync(tool("blender"), ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(HERE, "sculpt.py"), "--", d, "knight"], { encoding: "utf8" }); if (r.status) throw new Error(r.stdout + r.stderr); refsFromGame(d, ["knight"]); reports(d); };
const CASES = [
  ["a good game", "", () => {}, ["shots"]],
  ["the template as it ships", "G01", (d) => copyFileSync(join(TEMPLATE, "design.json"), join(d, "design.json"))],
  ["the owner's words are missing", "G02", plan((d) => { d.owner.words = " "; })],
  ["the owner never said yes to the line-up", "G02", plan((d) => { d.owner.approved = ""; })],
  ["no line-up picture was ever made", "G02", (d) => rmSync(join(d, ".work"), { recursive: true })],
  ["a character changed after the line-up", "G02", (d) => { const later = new Date(Date.now() + 60000); utimesSync(join(d, "models", "Knight.glb"), later, later); }],
  ["realistic bent to fit a chibi model", "G02", plan((d) => { d.style = { name: "realistic", heads_tall: [1.8, 3] }; })],
  ["a font that is not installed", "G02", plan((d) => { d.look.font = ["No Such Font 9"]; })],
  ["a script that does not parse", "G03", (d) => swap(d, "scripts/brain.gd", "func tick(dt: float) -> void:", "func tick(dt: float) -> void\n")],
  ["legs that stop while the body goes on", "G08", (d) => swap(d, "scripts/body.gd", '_tree["parameters/pace/scale"] = beat if speed > 0.25 else 1.0', '_tree["parameters/pace/scale"] = 0.02 if speed > 0.25 else 1.0')],
  ["a capsule in place of a character", "G04", (d) => { writeFileSync(join(d, "pill.tscn"), '[gd_scene format=3]\n\n[sub_resource type="CapsuleMesh" id="1"]\n\n[node name="Pill" type="MeshInstance3D"]\nmesh = SubResource("1")\n'); plan((x) => { x.cast.barbarian.model = "res://pill.tscn"; })(d); }],
  ["a clip the model does not have", "G05", plan((d) => { d.cast.knight.clips.hit = "Ouch"; })],
  ["standing and running are one clip", "G05", plan((d) => { d.cast.knight.clips.run = "Idle"; })],
  ["realistic asked, chibi delivered", "G06", plan((d) => { d.style = { name: "realistic", heads_tall: [6.8, 8.2] }; })],
  ["bodies that never move", "G07", (d) => swap(d, "scripts/body.gd", "_tree.advance(dt); _turn_hips()", "pass")],
  ["a foe the demo never reaches", "G07", (d) => { plan((x) => { x.cast.raider = x.cast.barbarian; x.foes = ["barbarian", "raider"]; })(d); swap(d, "scripts/main.gd", "if round_no == design.foes.size():", "if round_no == 1:"); }],
  ["feet that slide", "G08", (d) => swap(d, "scripts/body.gd", '_tree["parameters/pace/scale"] = beat if speed > 0.25 else 1.0', '_tree["parameters/pace/scale"] = 0.3')],
  ["clips that are switched, not blended", "G09", (d) => { swap(d, "scripts/body.gd", "shot.fadein_time = 0.09; shot.fadeout_time = 0.14", "shot.fadein_time = 0.0; shot.fadeout_time = 0.0"); }],
  ["a screen layer that swallows the mouse", "G10", (d) => swap(d, "scripts/main.gd", "hud.mouse_filter = Control.MOUSE_FILTER_IGNORE", "hud.mouse_filter = Control.MOUSE_FILTER_STOP")],
  ["a picture of nothing", "G11", (d) => swap(d, "scripts/show.gd", "	look.light(self);", "	var sheet := ColorRect.new(); sheet.set_anchors_preset(Control.PRESET_FULL_RECT); var top := CanvasLayer.new(); top.layer = 9; add_child(top); top.add_child(sheet)\n	look.light(self);"), ["shots"]],
  ["a body sculpted from parts", "", sculpt],
  ["the picture a body was made from is lost", "G02", plan((d) => { d.cast.knight.sculpt = { picture: "res://concept/knight.png" }; })],
  ["a stage in a browser", "", (d) => { stage(d); toWeb(d); }, ["shots", "--web", "build/web"]],
  ["a cast member nobody will ever see", "G02", (d) => { stage(d); plan((x) => { x.cast.extra = x.cast.knight; })(d); }],
  ["a web game that was never exported", "G13", stage, ["--web", "build/web"]],
  ["a web game older than the project", "G13", (d) => { stage(d); toWeb(d); const later = new Date(Date.now() + 90000); utimesSync(join(d, "scripts", "body.gd"), later, later); }, ["--web", "build/web"]],
  ["statues in the browser", "G13", (d) => { stage(d); swap(d, "scripts/body.gd", "_tree.advance(dt); _turn_hips()", "if not OS.has_feature(\"web\"): _tree.advance(dt); _turn_hips()"); toWeb(d); }, ["--web", "build/web"]],
  ["light that burns out in the browser", "G13", (d) => { stage(d); swap(d, "scripts/look.gd", "pow(r, g), 1.0 / g) * 0.8", "pow(r, g), 1.0 / g) * 6.0"); toWeb(d); }, ["shots", "--web", "build/web"]],
  ["an exported game that is not there", "G12", () => {}, ["--exe", join(work, "none.exe")]],
  ["a character without its reference", "G14", plan((d) => { delete d.cast.knight.reference; })],
  ["a reference Blender rendered from the model", "G14", (d) => blenderShot(join(d, "models", "Knight.glb"), join(d, "refs", "knight.png"))],
  ["a character unlike its reference", "G14", (d) => copyFileSync(join(d, "refs", "barbarian.png"), join(d, "refs", "knight.png"))],
  ["a reference the owner never gave", "G14", plan((d) => { d.cast.knight.reference_given = ""; })],
  ["the gate's own picture as a reference", "G14", (d) => markShot(join(d, "refs", "knight.png"))],
  ["a character never made with character-from-picture", "G16", plan((d) => { delete d.cast.knight.character; })],
  ["a model changed after CHARACTER PASS", "G16", (d) => copyFileSync(join(d, "models", "Barbarian.glb"), join(d, "models", "Knight.glb"))],
  ["a report that did not pass", "G16", (d) => { const f = join(d, ".work", "character", "knight", "character-report.json"); const r = JSON.parse(readFileSync(f, "utf8")); r.pass = false; writeFileSync(f, JSON.stringify(r)); }],
  ["a place without its reference", "G15", plan((d) => { delete d.stage.reference; })],
  ["a place the owner never gave", "G15", plan((d) => { d.stage.reference_given = ""; })],
  ["the gate's own place shot as a reference", "G15", (d) => markShot(join(d, "refs", "place.png"))],
  ["a place unlike its reference", "G15", (d) => placeFromGame(d, { from: [0, 30, 1], at: [0, 0, 0], fov: 42 }, join(d, "refs", "place.png"))],
];
let bad = 0, ran = 0;
for (const [name, want, breakIt, more = []] of CASES) {
  if (only && !name.includes(only)) continue;
  const dir = name === "a good game" ? base : join(work, `case-${ran}`);
  if (dir !== base) cpSync(base, dir, { recursive: true });
  mkdirSync(join(dir, ".work"), { recursive: true }); writeFileSync(join(dir, ".work", "lineup.png"), "fixture: the gate only asks that the picture was made after the models\n"); const soon = new Date(Date.now() + 30000); utimesSync(join(dir, ".work", "lineup.png"), soon, soon);
  breakIt(dir); ran++;
  const r = spawnSync(process.execPath, [join(HERE, "check-godot.mjs"), "--root", dir, ...(more.includes("shots") ? [] : ["--no-shots"]), ...more.filter((x) => x !== "shots").map((x) => (x === "build/web" ? join(dir, x) : x))], { encoding: "utf8" });
  const codes = [...new Set([...r.stdout.matchAll(/^FAIL (G\d\d)/gm)].map((m) => m[1]))]; const ok = want ? r.status === 1 && codes.includes(want) : r.status === 0;
  if (!ok) bad++;
  console.log(`${ok ? "ok      " : "MISMATCH"} ${(want || "PASS").padEnd(5)} ${name}${ok ? "" : `\n${r.stdout}${r.stderr}`}`);
}
if (process.argv.includes("--keep")) console.log(work); else rmSync(work, { recursive: true, force: true });
console.log(`GODOT CASES ${ran} | MISMATCH ${bad}`);
process.exit(bad ? 1 : 0);
