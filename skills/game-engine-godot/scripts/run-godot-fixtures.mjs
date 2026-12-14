#!/usr/bin/env node
// Proves that check-godot.mjs accepts a good game and refuses bad ones. Each case is the template with one thing broken.
// Needs Godot and the kaykit-adventurers pack (game-tools.mjs status). Takes a few minutes.
//   node run-godot-fixtures.mjs [--only <part of a name>] [--keep]      --keep leaves the projects in place
// Exit: 0 every case as expected, 1 a mismatch, 2 a tool is missing.
import { spawnSync } from "node:child_process";
import { cpSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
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
  stage: { model: "res://floor.tscn", ring: 8 }, music: "", words: { win: "Win", win_sub: "", lose: "Lose", lose_sub: "", enter: "%d of %d" }, player: "knight", foes: ["barbarian", "barbarian"],
  cast: {
    knight: { title: "Knight", model: "res://models/Knight.glb", height: 2.3, hp: 130, speed: 4.4, wit: 0.8, wear: ["1H_Sword", "Badge_Shield", "Knight_Cape"], weapon: "1H_Sword", hang: ["Knight_Cape"], trail: "#a6d9ff", clips: { ...clips("Idle"), guard: "Blocking", guard_hit: "Block_Hit" }, blows: [{ clip: "1H_Melee_Attack_Slice_Diagonal", power: 12, reach: 2.5, push: 3.4, rate: 1.15 }, { clip: "1H_Melee_Attack_Chop", power: 22, reach: 2.7, push: 5, rate: 1.1, heavy: true }] },
    barbarian: { title: "Barbarian", model: "res://models/Barbarian.glb", height: 2.3, hp: 70, speed: 3.6, wit: 0.2, wear: ["2H_Axe"], weapon: "2H_Axe", hang: [], trail: "#ff8c4d", clips: clips("2H_Melee_Idle"), blows: [{ clip: "2H_Melee_Attack_Slice", power: 10, reach: 2.8, push: 3, rate: 0.85 }] },
  } };
const FLOOR = '[gd_scene format=3]\n\n[sub_resource type="BoxMesh" id="1"]\nsize = Vector3(40, 1, 40)\n\n[sub_resource type="StandardMaterial3D" id="2"]\nalbedo_color = Color(0.5, 0.48, 0.44, 1)\n\n[node name="Floor" type="Node3D"]\n\n[node name="Slab" type="MeshInstance3D" parent="."]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -0.5, 0)\nmesh = SubResource("1")\nsurface_material_override/0 = SubResource("2")\n';
const base = join(work, "good"); cpSync(TEMPLATE, base, { recursive: true });
mkdirSync(join(base, "models"), { recursive: true });
for (const m of ["Knight", "Barbarian"]) copyFileSync(join(pack.stdout.trim(), `${m}.glb`), join(base, "models", `${m}.glb`));
writeFileSync(join(base, "floor.tscn"), FLOOR); writeFileSync(join(base, "design.json"), JSON.stringify(good)); writeFileSync(join(base, "project.godot"), readFileSync(join(base, "project.godot"), "utf8").replace('"REPLACE"', '"Fixture"'));

const swap = (dir, file, a, b) => { const p = join(dir, file); const s = readFileSync(p, "utf8").replace(/\r\n/g, "\n"); if (!s.includes(a)) throw new Error(`fixture is out of date: ${file} no longer has ${a.slice(0, 60)}`); writeFileSync(p, s.split(a).join(b)); };
const plan = (change) => (dir) => { const d = JSON.parse(readFileSync(join(dir, "design.json"), "utf8")); change(d); writeFileSync(join(dir, "design.json"), JSON.stringify(d)); };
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
  ["legs that stop while the body goes on", "G08", (d) => { plan((x) => { Object.assign(x.cast.barbarian, { wit: 0.9, hp: 260 }); })(d); swap(d, "scripts/fighter.gd", 'body.react("guard_hit", 1.5, false)', 'body.react("guard_hit", 1.0)'); }],      // a wilder foe, so that blows are blocked
  ["a capsule in place of a character", "G04", (d) => { writeFileSync(join(d, "pill.tscn"), '[gd_scene format=3]\n\n[sub_resource type="CapsuleMesh" id="1"]\n\n[node name="Pill" type="MeshInstance3D"]\nmesh = SubResource("1")\n'); plan((x) => { x.cast.barbarian.model = "res://pill.tscn"; })(d); }],
  ["a clip the model does not have", "G05", plan((d) => { d.cast.knight.clips.hit = "Ouch"; })],
  ["standing and running are one clip", "G05", plan((d) => { d.cast.knight.clips.run = "Idle"; })],
  ["realistic asked, chibi delivered", "G06", plan((d) => { d.style = { name: "realistic", heads_tall: [6.8, 8.2] }; })],
  ["bodies that never move", "G07", (d) => swap(d, "scripts/body.gd", "_tree.advance(dt); _turn_hips()", "pass")],
  ["a foe the demo never reaches", "G07", (d) => { plan((x) => { x.cast.raider = x.cast.barbarian; x.foes = ["barbarian", "raider"]; })(d); swap(d, "scripts/main.gd", "if round_no == design.foes.size():", "if round_no == 1:"); }],
  ["feet that slide", "G08", (d) => swap(d, "scripts/body.gd", '_tree["parameters/pace/scale"] = beat if speed > 0.25 else 1.0', '_tree["parameters/pace/scale"] = 0.3')],
  ["clips that are switched, not blended", "G09", (d) => { swap(d, "scripts/body.gd", "shot.fadein_time = 0.09; shot.fadeout_time = 0.14", "shot.fadein_time = 0.0; shot.fadeout_time = 0.0"); }],
  ["a screen layer that swallows the mouse", "G10", (d) => swap(d, "scripts/main.gd", "hud.mouse_filter = Control.MOUSE_FILTER_IGNORE", "hud.mouse_filter = Control.MOUSE_FILTER_STOP")],
  ["a picture of nothing", "G11", (d) => swap(d, "scripts/main.gd", "	look.light(self);", "	var sheet := ColorRect.new(); sheet.set_anchors_preset(Control.PRESET_FULL_RECT); var top := CanvasLayer.new(); top.layer = 9; add_child(top); top.add_child(sheet)\n	look.light(self);"), ["shots"]],
  ["an exported game that is not there", "G12", () => {}, ["--exe", join(work, "none.exe")]],
];
let bad = 0, ran = 0;
for (const [name, want, breakIt, more = []] of CASES) {
  if (only && !name.includes(only)) continue;
  const dir = name === "a good game" ? base : join(work, `case-${ran}`);
  if (dir !== base) cpSync(base, dir, { recursive: true });
  mkdirSync(join(dir, ".work"), { recursive: true }); writeFileSync(join(dir, ".work", "lineup.png"), "fixture: the gate only asks that the picture was made after the models\n"); const soon = new Date(Date.now() + 30000); utimesSync(join(dir, ".work", "lineup.png"), soon, soon);
  breakIt(dir); ran++;
  const r = spawnSync(process.execPath, [join(HERE, "check-godot.mjs"), "--root", dir, ...(more.includes("shots") ? [] : ["--no-shots"]), ...more.filter((x) => x !== "shots")], { encoding: "utf8" });
  const codes = [...new Set([...r.stdout.matchAll(/^FAIL (G\d\d)/gm)].map((m) => m[1]))]; const ok = want ? r.status === 1 && codes.includes(want) : r.status === 0;
  if (!ok) bad++;
  console.log(`${ok ? "ok      " : "MISMATCH"} ${(want || "PASS").padEnd(5)} ${name}${ok ? "" : `\n${r.stdout}${r.stderr}`}`);
}
if (process.argv.includes("--keep")) console.log(work); else rmSync(work, { recursive: true, force: true });
console.log(`GODOT CASES ${ran} | MISMATCH ${bad}`);
process.exit(bad ? 1 : 0);
