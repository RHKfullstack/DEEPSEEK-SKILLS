#!/usr/bin/env node
// Decides whether a Godot game follows the owner's design and has living characters.
//
//   node check-godot.mjs --root <project> [--exe <exported game>] [--web <exported folder>] [--no-shots]
//
// Reads design.json, loads every cast model, plays the demo, presses the keys, takes pictures with the real renderer,
// starts the exported game, plays the web game in a real browser, and holds every character against the picture
// the owner approved, as the game draws it (G14), and the model character-from-picture passed (G16). Pictures go to
// <project>/.work/godot-check/.
// Exit: 0 PASS, 1 FAIL, 2 usage error or no Godot on this computer.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { downloadSize, findBrowser, runWeb } from "./web-run.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const value = (n) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
const stop = (m) => { console.error(m); process.exit(2); };
if (!value("--root")) stop("usage: node check-godot.mjs --root <project> [--exe <exported game>] [--web <exported folder>] [--no-shots]");
const ROOT = resolve(value("--root"));
if (!existsSync(join(ROOT, "project.godot"))) stop(`no project.godot in ${ROOT}`);

console.log(`Project: ${ROOT}`); // the skill guard compares this project's design.json with the owner's messages
const found = [];
const fail = (code, text) => { if (!found.some((f) => f[1] === text)) { found.push([code, text]); console.log(`FAIL ${code} ${text}`); } };
// What the owner's word for a style means in heads. A word that is not here is judged by design.json alone.
const STYLE = [[/chibi|super.?deformed/i, 1.5, 3.3], [/cartoon|toon/i, 3, 6.5], [/anime|manga/i, 5, 8.2], [/realis/i, 6.5, 8.6]];
const ROLES = ["idle", "run", "hit", "fall"];
const SLIDE = 0.25, ALIVE = 0.6, FRAME_MS = 16.7, WEB_LIGHT = 0.12, WEB_MB = 40, WEB_FPS = 30, WEB_STILL = 1.5;

// ---- G01, G02: the owner's design -------------------------------------------------------------------
let design = {};
const sheet = join(ROOT, "design.json");
if (!existsSync(sheet)) fail("G01", "design.json is missing: the owner's design has not been written down");
else try { design = JSON.parse(readFileSync(sheet, "utf8")); } catch (e) { fail("G01", `design.json is not JSON: ${e.message}`); }
const everyone = () => [...new Set([design.player, ...(design.allies ?? []), ...(design.pets ?? []), ...(design.foes ?? [])].filter(Boolean))];
// A stage for rules that live in the page: battle.tscn. It has no keys and no words of its own.
const inPage = /run\/main_scene="res:\/\/battle\.tscn"/.test(readFileSync(join(ROOT, "project.godot"), "utf8"));
let desktopLight = null;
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
  for (const w of everyone()) if (!design.cast?.[w]) fail("G02", `"${w}" is not in cast`);
  if (inPage) for (const w of Object.keys(design.cast ?? {})) if (!everyone().includes(w)) fail("G02", `"${w}" is in cast, but not player, allies, pets or foes, so the rehearsal never shows it`);
  for (const [w, c] of Object.entries(design.cast ?? {})) if (c.sculpt?.picture && !existsSync(join(ROOT, c.sculpt.picture.replace(/^res:\/\//, "")))) fail("G02", `${w}: the picture ${c.sculpt.picture} it was made from does not exist`);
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
  for (const who of everyone()) if (!bodies.some((b) => b.who.startsWith(who) && (b.ticks ?? 60) >= 60)) fail("G07", `${who} is not seen in the demo, so nobody has checked how it moves. Let the demo reach everyone, and name each character's node after its entry in cast`);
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
  if (inPage && !Object.keys(design.controls ?? {}).length) console.log("  no keys here: the controls are in the page, and check-runtime.mjs presses them");
  else for (const k of godot("pressing the keys", ["--headless", ...inside("keys")])) {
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
      desktopLight = s.mean;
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
// ---- G13: the game in a browser ---------------------------------------------------------------------------
if (value("--web")) {
  const dir = resolve(value("--web")); const main = join(dir, "index.html"); const pck = existsSync(dir) ? readdirSync(dir).find((f) => f.endsWith(".pck")) : null;
  const newest = (d) => Math.max(0, ...readdirSync(d, { withFileTypes: true }).filter((e) => !e.name.startsWith(".") && e.name !== "build").map((e) => (e.isDirectory() ? newest(join(d, e.name)) : /\.(?:gd|gdshader|gdshaderinc|tscn|json|glb|wav|ogg)$/.test(e.name) ? statSync(join(d, e.name)).mtimeMs : 0)));
  if (!existsSync(main) || !pck) fail("G13", `${dir} holds no exported web game: export the preset "Web" to <folder>/index.html`);
  else if (statSync(join(dir, pck)).mtimeMs < newest(ROOT)) fail("G13", "the web game is older than the project; export it again");
  else if (!findBrowser()) fail("G13", "no Chrome or Edge on this computer, so nobody has seen the web game. Set CHROME_PATH");
  else {
    const size = downloadSize(dir); const w = await runWeb({ dir, cast: everyone(), shots: join(ROOT, ".work", "godot-check") });
    if (!inPage && !design.look.font_file) fail("G13", "a browser has no installed fonts, so the words fall back to a plain one: put the font in the project and name it in look.font_file");
    for (const e of w.errors.slice(0, 4)) fail("G13", `in the browser: ${e.slice(0, 220)}`);
    if (!w.ready) fail("G13", "the game never started in the browser");
    else {
      for (const who of everyone()) if (!w.seen[who]) fail("G13", `${who} never appears in the browser`); else if (w.seen[who].moved < 8) fail("G13", `${who} stands like a statue in the browser: ${w.seen[who].moved} bones move`);
      const mean = w.pictures.reduce((a, p) => a + p.mean, 0) / Math.max(1, w.pictures.length); const fps = [...w.fps].sort((a, b) => a - b)[Math.floor(w.fps.length / 2)] ?? 0; const slow = /swiftshader|llvmpipe|software|basic render/i.test(w.gpu);
      if (!w.pictures.length) fail("G13", "the browser gave no picture");
      else if (w.pictures.some((p) => p.spread < 0.02)) fail("G13", "the browser shows one flat colour");
      else if (w.change < 0.004) fail("G13", "nothing moves in the browser");
      if (desktopLight !== null && w.pictures.length && Math.abs(mean - desktopLight) > WEB_LIGHT) fail("G13", `the light is wrong in the browser: brightness ${mean.toFixed(2)}, and ${desktopLight.toFixed(2)} on the desktop. The browser's renderer adds lights with shadows and see-through glow differently; keep the template's look.gd and fade added light to black`);
      if (w.still > WEB_STILL && !slow) fail("G13", `the page stands still for ${w.still.toFixed(1)} s in the middle of the game; ${WEB_STILL} is the most. Something is built when it is first shown: make it once, keep it, and show it once while the page still loads`);
      if (fps < WEB_FPS && !slow) fail("G13", `${fps} frames a second in the browser; ${WEB_FPS} is the least`);
      if (size > WEB_MB) fail("G13", `a visitor downloads ${size.toFixed(1)} MB; ${WEB_MB} is the limit`);
      console.log(`  in the browser: ${Object.keys(w.seen).length} characters alive, ${fps} frames a second${slow ? " (no graphics card, not judged)" : ""}, brightness ${mean.toFixed(2)}${desktopLight === null ? "" : ` against ${desktopLight.toFixed(2)}`}, ${size.toFixed(1)} MB to download, ready in ${w.loaded.toFixed(1)} s here, longest standstill after that ${w.still.toFixed(2)} s`);
    }
  }
}
// ---- G14: every character is the one in the picture the owner approved -----------------------------------
// The game draws each character alone, with its own shading, outline and light (-- --likeness), and that picture is
// held against the owner's reference. The gate draws it itself every run, so nothing can be borrowed or touched up.
{
  const gate = [process.env.LIKENESS_GATE, join(HERE, "..", "..", "dsh-skill-game-art-pipeline", "scripts", "check-likeness.mjs")].find((p) => p && existsSync(p));
  const local = (p) => join(ROOT, String(p ?? "").replace(/^res:\/\//, ""));
  // Text chunks tell a made picture from a given one: Blender writes its camera and render time, and this gate marks
  // every likeness shot it draws. Either one is a picture of the model, never the owner's.
  const SHOT = "Likeness";
  const marks = (f) => { const b = readFileSync(f), keys = []; if (b.toString("latin1", 1, 4) !== "PNG") return keys;
    for (let o = 8; o + 8 <= b.length;) { const n = b.readUInt32BE(o), t = b.toString("latin1", o + 4, o + 8);
      if (t === "tEXt" || t === "iTXt" || t === "zTXt") keys.push(b.toString("latin1", o + 8, Math.min(o + 8 + n, o + 88)).split("\0")[0]);
      if (t === "IEND") break; o += 12 + n; }
    return keys.filter((k) => ["Camera", "RenderTime", "Render Time", "Scene", SHOT].includes(k)); };
  const crc = (buf) => { let c = ~0; for (const x of buf) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const mark = (f) => { const b = readFileSync(f), body = Buffer.from(`tEXt${SHOT}\0check-godot shot of the game; never a reference`, "latin1");
    const len = Buffer.alloc(4); len.writeUInt32BE(body.length - 4); const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    writeFileSync(f, Buffer.concat([b.subarray(0, 33), len, body, sum, b.subarray(33)])); };
  const ready = [];
  for (const [w, c] of Object.entries(design.cast ?? {})) {
    if (!c.reference) { fail("G14", `${w}: no reference. Every character is built after the picture the owner gave or approved; name it in cast.${w}.reference, cut out with key_sprite.py`); continue; }
    if (!existsSync(local(c.reference))) { fail("G14", `${w}: the reference ${c.reference} does not exist`); continue; }
    if (!String(c.reference_given ?? "").trim()) { fail("G14", `${w}: reference_given is empty. Quote the owner's words when they gave or approved ${c.reference}; a picture they never saw is not a reference`); continue; }
    const made = marks(local(c.reference));
    if (made.length) { fail("G14", `${w}: ${c.reference} is a picture of a model (${made.join(", ")}), not the owner's picture. Never make a reference yourself: cut out the picture the owner gave`); continue; }
    ready.push([w, c]);
  }
  if (ready.length && !gate) fail("G14", "check-likeness.mjs was not found: install the game-art-pipeline skill next to this one, or set LIKENESS_GATE");
  else if (ready.length) {
    const shots = join(ROOT, ".work", "godot-check", "likeness");
    rmSync(shots, { recursive: true, force: true });
    godot("drawing each character alone", ["--resolution", "640x360", "--windowed", "--disable-vsync", "--path", ROOT, "--", "--likeness", shots]);
    for (const [w, c] of ready) {
      const shot = join(shots, `${w}.png`);
      if (!existsSync(shot)) { fail("G14", `${w}: the game drew no picture of it. Keep "--likeness" in show.gd's raise() and run: <godot> --path <project> -- --likeness .work/likeness`); continue; }
      mark(shot);
      const r = spawnSync(process.execPath, [gate, "--reference", local(c.reference), "--render", shot, "--out", join(shots, `${w}.likeness`), "--name", w, "--json"], { encoding: "utf8" });
      let rep = null; try { rep = JSON.parse(r.stdout); } catch { rep = null; }
      if (r.status === 0 && rep?.pass) { const s = rep.scores; console.log(`  ${w}: matches its reference (shape ${(s.shapeOverlap * 100).toFixed(1)}%, colour ${s.colourMedian}, lines ${(s.lineMatch * 100).toFixed(0)}%)`); continue; }
      if (!rep) { fail("G14", `${w}: the likeness gate could not judge: ${(r.stderr || r.stdout).trim().slice(0, 300)}`); continue; }
      const ps = rep.problems;
      fail("G14", `${w} as the game draws it is not the character in its reference: ${ps.slice(0, 3).map((p) => `${p.code} ${p.what}${p.w ? ` at x=${p.x} y=${p.y}` : ""}`).join("; ")}${ps.length > 3 ? `; ${ps.length - 3} more` : ""}. Look at ${rep.picture} and ${rep.details?.picture ?? "details.png"}, change the model in Blender or the look in design.json, and compare again. Show nobody a character that fails here`);
    }
  }
  // ---- G16: every character is the model character-from-picture passed ----------------------------------
  // The character is made first with character-from-picture: a turnaround sheet the owner approved, a blockout, then
  // one part at a time in four views. Its last gate writes a report; the model the game loads must be that very model.
  {
    const verify = [process.env.CHARACTER_GATE, join(HERE, "..", "..", "dsh-skill-character-from-picture", "scripts", "check-character.mjs")].find((p) => p && existsSync(p));
    for (const [w, c] of Object.entries(design.cast ?? {})) {
      if (!c.character || /^REPLACE/.test(String(c.character))) { fail("G16", `${w}: no character report. Make every character with character-from-picture first (turnaround sheet, blockout, the head first, then each part in four views) and name its .work/character/<id>/character-report.json in cast.${w}.character`); continue; }
      if (!verify) { fail("G16", "check-character.mjs was not found: install the character-from-picture skill next to this one, or set CHARACTER_GATE"); break; }
      const r = spawnSync(process.execPath, [verify, "--verify", local(c.character), "--model", local(c.model)], { encoding: "utf8", cwd: ROOT });
      if (r.status !== 0) fail("G16", `${w}: ${(r.stdout || r.stderr).trim().replace(/^NOT VERIFIED /, "").slice(0, 300)}. Load the model check-character.mjs passed, or run it again after the change`);
    }
  }

  // ---- G15: the place is the one in the owner's picture of it ---------------------------------------------
  // The game draws its stage alone from stage.view (-- --place), with its own light, sky and fog, and check-place.mjs
  // holds that against the owner's picture. A place that is only a picture pasted in, or never given, is refused.
  const stage = design.stage ?? {};
  const placeGate = gate ? join(dirname(gate), "check-place.mjs") : [process.env.PLACE_GATE, join(HERE, "..", "..", "dsh-skill-game-art-pipeline", "scripts", "check-place.mjs")].find((p) => p && existsSync(p));
  const size = (f) => { const b = readFileSync(f); return b.toString("latin1", 1, 4) === "PNG" ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
  if (!stage.reference) fail("G15", "stage: no reference. The place is built in Blender after the owner's picture of it; name that picture in stage.reference");
  else if (!existsSync(local(stage.reference))) fail("G15", `stage: the reference ${stage.reference} does not exist`);
  else if (!String(stage.reference_given ?? "").trim() || /^REPLACE/.test(String(stage.reference_given))) fail("G15", "stage: reference_given is empty. Quote the owner's words when they gave or approved this picture of the place");
  else if (marks(local(stage.reference)).length) fail("G15", `stage: ${stage.reference} is a picture a program made (${marks(local(stage.reference)).join(", ")}), not the owner's picture of the place`);
  else if (!size(local(stage.reference))) fail("G15", `stage: ${stage.reference} must be a PNG`);
  else if (!Array.isArray(stage.view?.from) || !Array.isArray(stage.view?.at)) fail("G15", 'stage: no view. Write stage.view {"from": [x, y, z], "at": [x, y, z], "fov": degrees}: where the owner\'s picture of the place was seen from');
  else if (!placeGate || !existsSync(placeGate)) fail("G15", "check-place.mjs was not found: install the game-art-pipeline skill next to this one, or set PLACE_GATE");
  else {
    const [rw, rh] = size(local(stage.reference)), k = Math.min(1, 1280 / rw, 1280 / rh);
    const shots = join(ROOT, ".work", "godot-check");
    const shot = join(shots, "place.png");
    rmSync(shot, { force: true });
    godot("drawing the place alone", ["--resolution", `${Math.round((rw * k) / 2) * 2}x${Math.round((rh * k) / 2) * 2}`, "--windowed", "--disable-vsync", "--path", ROOT, "--", "--place", shot]);
    if (!existsSync(shot)) fail("G15", 'the game drew no picture of its place. Keep "--place" in show.gd\'s raise() and run: <godot> --path <project> -- --place .work/place.png');
    else {
      mark(shot);
      const r = spawnSync(process.execPath, [placeGate, "--reference", local(stage.reference), "--render", shot, "--out", join(shots, "place.check"), "--name", "stage", "--json"], { encoding: "utf8" });
      let rep = null; try { rep = JSON.parse(r.stdout); } catch { rep = null; }
      if (rep?.pass) console.log(`  the place matches its reference (lines ${(rep.scores.lineMatch * 100).toFixed(0)}%, colour ${rep.scores.colourMedian})`);
      else if (!rep) fail("G15", `the place gate could not judge: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
      else fail("G15", `the place as the game draws it is not the place in its reference: ${rep.problems.slice(0, 3).map((p) => `${p.code} ${p.what}`).join("; ")}${rep.problems.length > 3 ? `; ${rep.problems.length - 3} more` : ""}. Look at ${rep.picture} and ${rep.details?.picture ?? "details.png"}, change the place in Blender, the look or stage.view, and compare again. Show nobody a place that fails here`);
    }
  }
}
finish(value("--web") ? " web=yes" : "");
