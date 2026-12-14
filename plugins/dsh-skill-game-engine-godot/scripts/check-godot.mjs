#!/usr/bin/env node
// Decides whether a Godot game follows the owner's design and has living characters.
//
//   node check-godot.mjs --root <project> [--exe <exported game>] [--no-shots]
//
// Reads design.json, loads every cast model, plays the demo, presses the keys, takes pictures with the real renderer,
// and starts the exported game. Pictures go to <project>/.work/godot-check/sheet.png.
// Exit: 0 PASS, 1 FAIL, 2 usage error or no Godot on this computer.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const stop = (m) => { console.error(m); process.exit(2); };
if (!value("--root")) stop("usage: node check-godot.mjs --root <project> [--exe <exported game>] [--no-shots]");
const ROOT = resolve(value("--root"));
if (!existsSync(join(ROOT, "project.godot"))) stop(`no project.godot in ${ROOT}`);

console.log(`Project: ${ROOT}`); // the skill guard compares this project's design.json with the owner's messages
const found = [];
const fail = (code, text) => { if (!found.some((f) => f[1] === text)) { found.push([code, text]); console.log(`FAIL ${code} ${text}`); } };
// What the owner's word for a style means in heads. A word that is not here is judged by design.json alone.
const STYLE = [[/chibi|super.?deformed/i, 1.5, 3.3], [/cartoon|toon/i, 3, 6.5], [/anime|manga/i, 5, 8.2], [/realis/i, 6.5, 8.6]];
const ROLES = ["idle", "run", "hit", "fall"];
const SLIDE = 0.25, ALIVE = 0.6, FRAME_MS = 16.7;

// ---- G01, G02: the owner's design -------------------------------------------------------------------
let design = {};
const sheet = join(ROOT, "design.json");
if (!existsSync(sheet)) fail("G01", "design.json is missing: the owner's design has not been written down");
else try { design = JSON.parse(readFileSync(sheet, "utf8")); } catch (e) { fail("G01", `design.json is not JSON: ${e.message}`); }
const open = [];
(function walk(v, path) {
  if (typeof v === "string") { if (/^REPLACE\b/.test(v)) open.push(path); } else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (/^REPLACE\b/.test(k)) open.push(`${path}.${k}`); walk(x, path ? `${path}.${k}` : k); }
})(design, "");
if (/config\/name="REPLACE/.test(readFileSync(join(ROOT, "project.godot"), "utf8"))) open.push("project.godot config/name");
if (open.length) fail("G01", `${open.length} values are still REPLACE: ${open.slice(0, 6).join(", ")}${open.length > 6 ? ", ..." : ""}`);
if (found.length === 0) {
  if (!String(design.owner?.words ?? "").trim()) fail("G02", "owner.words is empty: quote what the owner asked for, or ask them");
  if (!String(design.owner?.approved ?? "").trim()) fail("G02", "owner.approved is empty: show the owner the line-up picture and quote their yes");
  const picture = join(ROOT, ".work", "lineup.png"); const models = Object.values(design.cast ?? {}).map((c) => join(ROOT, String(c.model ?? "").replace(/^res:\/\//, ""))).filter((f) => existsSync(f));
  if (!existsSync(picture)) fail("G02", ".work/lineup.png does not exist: the owner has not seen the cast. Run the game with -- --lineup .work/lineup.png and ask them");
  else if (models.some((f) => statSync(f).mtimeMs > statSync(picture).mtimeMs)) fail("G02", "a character changed after .work/lineup.png was made: the owner said yes to something else. Make the picture again and ask");
  const [least, most] = design.style?.heads_tall ?? [];
  if (!(least > 0 && most >= least)) fail("G02", "style.heads_tall needs two numbers: the least and the most heads tall");
  const known = STYLE.find(([re]) => re.test(design.style?.name ?? ""));
  if (known && least > 0 && (least < known[1] - 0.01 || most > known[2] + 0.01)) fail("G02", `style "${design.style.name}" is ${known[1]} to ${known[2]} heads tall, but heads_tall says ${least} to ${most}`);
  if (!["toon", "soft", "flat", "real"].includes(design.look?.shading)) fail("G02", `look.shading "${design.look?.shading}" is not toon, soft, flat or real`);
  if (!Object.keys(design.cast ?? {}).length) fail("G02", "cast is empty");
  for (const w of [design.player, ...(design.foes ?? [])]) if (w && !design.cast?.[w]) fail("G02", `"${w}" is not in cast`);
}
const finish = (extra = "") => { console.log(`CHECK-GODOT style=${design.style?.name ?? "none"} cast=${Object.keys(design.cast ?? {}).length} findings=${found.length}${extra} -> ${found.length ? "FAIL" : "PASS"}`); process.exit(found.length ? 1 : 0); };
if (found.length) finish();
console.log(`The owner asked: "${design.owner.words}"`);

// ---- Godot ------------------------------------------------------------------------------------------
const tool = spawnSync(process.execPath, [join(HERE, "game-tools.mjs"), "path", "godot"], { encoding: "utf8" });
if (tool.status !== 0) stop(tool.stderr.trim());
const exe = tool.stdout.trim(); const con = exe.replace(/\.exe$/i, "_console.exe"); const GODOT = existsSync(con) ? con : exe;
const noise = /resources still in use at exit|ObjectDB instances|RID allocations|leaked at exit/;
// --headless draws with a stand-in renderer that reports faults of its own; "drawing the game" below uses the real one.
const standIn = /servers[\\/]rendering[\\/]dummy/;
function godot(what, args, ms = 240000, bin = GODOT) {
  const r = spawnSync(bin, args, { encoding: "utf8", timeout: ms, windowsHide: true, maxBuffer: 1 << 27, cwd: ROOT });
  const out = `${r.stdout || ""}\n${r.stderr || ""}`.split(/\r?\n/); const errors = [];
  out.forEach((l, i) => { if (/^(?:SCRIPT |SHADER |USER )?ERROR:/.test(l) && !noise.test(l) && !standIn.test(out[i + 1] ?? "")) errors.push(`${l.replace(/^(?:SCRIPT |SHADER |USER )?ERROR:\s*/, "")}${/res:\/\//.test(out[i + 1] ?? "") ? ` (${out[i + 1].trim().replace(/^at: /, "")})` : ""}`); });
  for (const e of [...new Set(errors)].slice(0, 4)) fail("G03", `${what}: ${e.slice(0, 220)}`);
  if (r.error?.code === "ETIMEDOUT") fail("G03", `${what}: still running after ${ms / 1000} s`);
  else if (r.status !== 0 && !errors.length) fail("G03", `${what}: exit code ${r.status}`);
  return out.filter((l) => l.startsWith("FACT ")).map((l) => { const m = /^FACT (\w+) (.+)$/.exec(l); return { kind: m[1], ...JSON.parse(m[2]) }; });
}
const script = join(HERE, "godot-check.gd");
const inside = (...a) => ["--path", ROOT, "--fixed-fps", "60", "--script", script, "--", "--check", ...a];
godot("import", ["--headless", "--path", ROOT, "--import"]);

// ---- G04 to G06: every character is a rigged body in the owner's style ------------------------------
for (const c of godot("loading the cast", ["--headless", ...inside("cast")])) {
  if (c.kind === "font") { if (!c.here) fail("G02", `the font "${c.first}" is not on this computer, so the words fall back to a plain one. Name an installed font first${c.near.length ? `; close by: ${c.near.join(", ")}` : ""}`); continue; }
  const entry = design.cast[c.who];
  if (c.missing) { fail("G04", `${c.who}: ${c.missing} does not exist or is not imported`); continue; }
  if (!c.skeleton) { fail("G04", `${c.who}: ${entry.model} has no skeleton. It is a statue, not a character`); continue; }
  const roles = entry.clips ?? {};
  const need = entry.hp ? ROLES : ROLES.slice(0, 2);      // who cannot be hurt needs no hit and no fall
  for (const r of need) if (!roles[r]) fail("G05", `${c.who}: no clip for ${r}`);
  for (const [r, clip] of [...Object.entries(roles), ...(entry.blows ?? []).map((b, i) => [`blow ${i + 1}`, b.clip])]) if (!c.clips.includes(clip)) fail("G05", `${c.who}: the model has no clip "${clip}" for ${r}`);
  if (new Set(need.map((r) => roles[r])).size < need.length) fail("G05", `${c.who}: ${need.join(", ")} must be ${need.length} different clips`);
  for (const w of [...(entry.wear ?? []), ...(entry.weapon ? [entry.weapon] : [])]) if (!c.held.includes(w)) fail("G05", `${c.who}: "${w}" is not attached to this model; it has ${c.held.join(", ") || "nothing attached"}`);
  const [least, most] = design.style.heads_tall;
  if (!c.heads) fail("G06", `${c.who}: no head found to measure; name the head bone in design.json under "bones"`);
  else if (c.heads < least - 0.05 || c.heads > most + 0.05) fail("G06", `${c.who} is ${c.heads.toFixed(1)} heads tall; the owner's "${design.style.name}" is ${least} to ${most}. Use restyle.py or another model`);
  else console.log(`  ${c.who}: ${c.heads.toFixed(1)} heads tall, ${c.clips.length} clips`);
}

// ---- G07 to G09: the bodies live in the running game --------------------------------------------------
if (!found.length) {
  const facts = godot("playing the demo", ["--headless", ...inside("motion", "--demo")]); const run = facts.find((f) => f.kind === "run"); const bodies = facts.filter((f) => f.kind === "body");
  if (!run || !run.living) fail("G07", 'the demo shows no character: add each one to the group "living"');
  let steps = 0;
  for (const who of new Set([design.player, ...(design.foes ?? [])].filter(Boolean))) if (!bodies.some((b) => b.who.startsWith(who) && (b.ticks ?? 60) >= 60)) fail("G07", `${who} is not seen in the demo, so nobody has checked how it moves. Let the demo reach everyone, and name each character's node after its entry in cast`);
  for (const b of bodies) {
    if (!b.bones) { fail("G07", `${b.who} has no skeleton in the game`); continue; }
    if (b.ticks < 60) continue;
    steps += b.steps;
    if (b.alive / b.bones < ALIVE) fail("G07", `${b.who}: only ${b.alive} of ${b.bones} bones move`);
    if (b.steps >= 8 && b.slide > SLIDE) fail("G08", `${b.who}: a planted foot slides at ${Math.round(b.slide * 100)}% of the body's speed (${Math.round(SLIDE * 100)}% allowed). Play the clip at body speed / clip speed`);
    if (b.glide >= 0.2) fail("G08", `${b.who}: the body travels for ${b.glide.toFixed(1)} s while both legs stand still. A clip that does not stop the body may only move what is above the waist`);
    if (b.jumps) fail("G09", `${b.who}: a pose jumps ${b.jumps} times, worst ${Math.round(b.worst)} degrees in one tick (${b.where}). Blend the clips`);
    console.log(`  ${b.who}: ${b.alive}/${b.bones} bones move, foot slide ${b.steps < 8 ? "not judged, too few steps" : `${Math.round(b.slide * 100)}%`}, largest turn ${Math.round(b.worst)} degrees`);
  }
  if (run?.living && steps < 8) fail("G08", `the demo shows only ${steps} walking steps; let the characters travel so their feet can be judged`);

  // ---- G10: the keys ----------------------------------------------------------------------------------
  for (const k of godot("pressing the keys", ["--headless", ...inside("keys")])) {
    if (!k.ok) fail("G10", k.action === "none" ? k.why : `${k.action}: pressing ${k.event} does nothing. Give the player what this key does, or take the key out of controls`);
    else console.log(`  ${k.action} (${k.event}): ${k.why}`);
  }

  // ---- G11: the pictures ------------------------------------------------------------------------------
  if (!argv.includes("--no-shots")) {
    const to = join(ROOT, ".work", "godot-check"); mkdirSync(to, { recursive: true });
    const s = godot("drawing the game", ["--resolution", "1280x720", "--windowed", "--disable-vsync", ...inside("shots", to, "--demo")]).find((f) => f.kind === "shots");
    if (!s?.count) fail("G11", "no picture was taken");
    else {
      if (s.spread < 0.02) fail("G11", "a picture is one flat colour");
      if (s.change < 0.004) fail("G11", "the pictures do not change: nothing moves on the screen");
      if (s.gpu_ms > FRAME_MS) fail("G11", `a frame takes ${s.gpu_ms.toFixed(1)} ms on this graphics card; ${FRAME_MS} is the limit for 60 a second`);
      console.log(`  ${s.count} pictures, ${s.gpu_ms.toFixed(1)} ms a frame: ${join(to, "sheet.png")}`);
    }
  }
}

// ---- G12: the exported game -----------------------------------------------------------------------------
if (value("--exe")) {
  const file = resolve(value("--exe"));
  const newest = (d) => Math.max(0, ...readdirSync(d, { withFileTypes: true }).filter((e) => !e.name.startsWith(".")).map((e) => (e.isDirectory() ? newest(join(d, e.name)) : /\.(?:gd|gdshader|gdshaderinc|tscn|json|glb|wav|ogg)$/.test(e.name) ? statSync(join(d, e.name)).mtimeMs : 0)));
  if (!existsSync(file)) fail("G12", `${file} does not exist`);
  else if (statSync(file).mtimeMs < newest(ROOT)) fail("G12", "the exported game is older than the project; export it again");
  else { const r = spawnSync(file, ["--headless", "--fixed-fps", "60", "--quit-after", "3600", "--", "--demo"], { encoding: "utf8", timeout: 180000, windowsHide: true, cwd: dirname(file) }); if (r.status !== 0 || /SCRIPT ERROR|Failed to load|Cannot open file/.test(`${r.stdout}${r.stderr}`)) fail("G12", `the exported game does not run: ${(`${r.stdout}${r.stderr}`.match(/.*(?:ERROR|Failed|Cannot).*/)?.[0] ?? `exit code ${r.status}`).slice(0, 200)}`); else console.log("  the exported game runs"); }
}
finish();
