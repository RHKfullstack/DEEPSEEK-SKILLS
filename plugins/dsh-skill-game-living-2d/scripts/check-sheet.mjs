// Owns the proof that a character Blender filmed for a 2D game lives, is whole, stands on its feet, and is the
// character in the owner's picture. check-puppets.mjs runs it for every asset that has `sprites`.
//
// The likeness is not taken on trust: this films the model that ships again, in the pose and view of the owner's
// picture, and holds it against that picture with check-likeness.mjs of game-art-pipeline.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { decodePng } from "./lib/png.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const FIGHTERS = new Set(["character", "enemy", "boss"]);
const NEED = { fighter: ["idle", "walk", "attack", "hurt", "fall"], other: ["idle", "walk"] };
const SOLID = 16; // alpha above this is the body
const IDLE_CHANGE = 0.01; // share of the body that changes at least while it only stands
const BLOW_CHANGE = 0.08; // ...and in its blow
const HIT_TIME = [0.12, 0.8]; // a blow lands in this time, in seconds
const GROUND = 0.04; // of its height: how far its lowest point may leave the ground line while it stands or walks
const DRIFT = 0.15; // of its height: how far its middle may wander in a clip that should stay in place
const MIN_BODY = 0.004; // share of a frame a body covers at least
const MADE_KEYS = ["Camera", "RenderTime", "Render Time", "Scene", "Likeness", "Sprites"]; // text a program writes into its pictures

const sha = (buf) => createHash("sha256").update(buf).digest("hex");

export function findBlender(given) {
  let recorded;
  try {
    recorded = JSON.parse(readFileSync(join(homedir(), "GameTools", "tools.json"), "utf8")).blender?.path;
  } catch {
    recorded = undefined;
  }
  return [given, process.env.BLENDER, recorded].find((p) => p && existsSync(p));
}

export const findCharacterGate = () =>
  [process.env.CHARACTER_GATE, join(HERE, "..", "..", "dsh-skill-character-from-picture", "scripts", "check-character.mjs")].find((p) => p && existsSync(p));

export const findLikenessGate = (given) =>
  [given, process.env.LIKENESS_GATE, join(HERE, "..", "..", "dsh-skill-game-art-pipeline", "scripts", "check-likeness.mjs")].find((p) => p && existsSync(p));

/** The keys of a PNG's text chunks. Blender writes Camera, Scene and RenderTime into every picture it renders. */
export function textKeys(buf) {
  const keys = [];
  for (let at = 8; at + 8 <= buf.length; ) {
    const len = buf.readUInt32BE(at);
    const kind = buf.toString("latin1", at + 4, at + 8);
    if (kind === "tEXt" || kind === "iTXt" || kind === "zTXt") {
      const body = buf.subarray(at + 8, at + 8 + len);
      keys.push(body.toString("latin1", 0, Math.max(0, body.indexOf(0))));
    }
    if (kind === "IEND") break;
    at += 12 + len;
  }
  return keys;
}

function crop(img, [x, y, w, h]) {
  const data = Buffer.alloc(w * h * 4);
  for (let v = 0; v < h; v++) img.data.copy(data, v * w * 4, ((y + v) * img.width + x) * 4, ((y + v) * img.width + x + w) * 4);
  return { width: w, height: h, data };
}

function measure(f) {
  let n = 0, sx = 0, low = -1, edge = false;
  for (let y = 0; y < f.height; y++) {
    for (let x = 0; x < f.width; x++) {
      if (f.data[(y * f.width + x) * 4 + 3] <= SOLID) continue;
      n++;
      sx += x;
      low = y;
      if (x === 0 || y === 0 || x === f.width - 1 || y === f.height - 1) edge = true;
    }
  }
  return { share: n / (f.width * f.height), mid: n ? sx / n : 0, low, edge };
}

/** Share of the two bodies together whose pixels clearly differ. */
function changed(a, b) {
  let both = 0, moved = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const sa = a.data[i + 3] > SOLID, sb = b.data[i + 3] > SOLID;
    if (!sa && !sb) continue;
    both++;
    if (sa !== sb || Math.abs(a.data[i] - b.data[i]) + Math.abs(a.data[i + 1] - b.data[i + 1]) + Math.abs(a.data[i + 2] - b.data[i + 2]) > 60) moved++;
  }
  return both ? moved / both : 0;
}

const list = (ids) => `${ids.slice(0, 8).join(", ")}${ids.length > 8 ? ", ..." : ""}`;

export function checkSheet(root, asset, kind, fail, { blender, likenessGate } = {}) {
  const file = resolve(root, asset.sprites);
  const sheet = file.replace(/\.json$/, ".png");
  if (!file.endsWith(".json") || !existsSync(file) || !existsSync(sheet)) return fail("P01", `${asset.sprites} or its .png is not there - run render_sprites.py`);
  let data;
  try {
    data = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    return fail("P01", `${asset.sprites} is not valid JSON: ${e.message}`);
  }
  if (data.tool !== "render_sprites.py") return fail("P01", `${asset.sprites} was not written by render_sprites.py`);
  if (data.id !== asset.id) return fail("P01", `${asset.sprites} is the sheet of "${data.id}"`);

  const png = readFileSync(sheet);
  const model = data.model ? resolve(root, data.model) : "";
  if (!model || !existsSync(model)) fail("P09", `the model it was filmed from (${data.model}) is not on disk`);
  else if (sha(readFileSync(model)).slice(0, 16) !== data.sha) fail("P09", `${data.model} changed after it was filmed - run render_sprites.py again`);
  if (sha(png).slice(0, 16) !== data.png) fail("P09", "the sheet was changed after Blender wrote it: every frame comes from render_sprites.py, never from a paint program");

  const anims = data.anims ?? {};
  const lack = NEED[FIGHTERS.has(kind) ? "fighter" : "other"].filter((n) => !anims[n]);
  if (lack.length) fail("P13", `the sheet has no ${lack.join(", ")} - name ${lack.length > 1 ? "them" : "it"} in clips of its spec`);
  for (const [name, a] of Object.entries(anims)) if (!name.startsWith("pose:") && a.frames.length < 2) fail("P13", `${name} has ${a.frames.length} frame - a clip that moves needs frames`);

  let img;
  try {
    img = decodePng(png);
  } catch (e) {
    return fail("P01", `the sheet cannot be read: ${e.message}`);
  }
  const frames = data.frames.map((r) => crop(img, r));
  const m = frames.map(measure);
  const empty = m.flatMap((v, i) => (v.share < MIN_BODY ? [i] : []));
  const cut = m.flatMap((v, i) => (v.edge ? [i] : []));
  if (empty.length) fail("P11", `frame${empty.length > 1 ? "s" : ""} ${list(empty)} ${empty.length > 1 ? "are" : "is"} empty`);
  if (cut.length) fail("P11", `frame${cut.length > 1 ? "s" : ""} ${list(cut)} touch${cut.length > 1 ? "" : "es"} the edge: part of the body is cut off - film it again with render_sprites.py, which fits every frame`);

  const tall = data.size[1];
  const stand = frames[data.standing];
  if (anims.idle) {
    const most = Math.max(0, ...anims.idle.frames.map((i) => changed(stand, frames[i])));
    if (most < IDLE_CHANGE) fail("P04", `stands like a picture: at most ${(most * 100).toFixed(1)}% of the body changes while it waits - give it an idle clip that breathes`);
  }
  if (FIGHTERS.has(kind) && anims.attack) {
    const a = anims.attack;
    const t = a.hit == null ? null : a.hit / a.fps;
    if (t === null || t < HIT_TIME[0] || t > HIT_TIME[1]) fail("P05", `its blow lands at ${t?.toFixed(2) ?? "no"} s - the game waits for it to draw the number; set hit in the spec`);
    const most = Math.max(0, ...a.frames.map((i) => changed(stand, frames[i])));
    if (most < BLOW_CHANGE) fail("P05", `only ${(most * 100).toFixed(0)}% of the body moves in its blow - give it an attack clip that swings`);
  }
  for (const name of ["idle", "walk", "run"]) {
    const a = anims[name];
    if (!a) continue;
    const off = Math.max(...a.frames.map((i) => Math.abs(m[i].low + 1 - data.anchor[1])));
    if (off > GROUND * tall + (data.outline ?? 0) + 3) fail("P12", `in ${name} its feet leave the ground line by ${off.toFixed(0)} px - a clip that hops or floats does not stand or walk`);
    const mids = a.frames.map((i) => m[i].mid);
    const drift = Math.max(...mids) - Math.min(...mids);
    if (drift > DRIFT * tall) fail("P12", `in ${name} it moves ${((drift / tall) * 100).toFixed(0)}% of its height inside its frame - use a clip that ${name === "idle" ? "stands" : "walks"} in place; the game carries the body`);
  }
  checkLikeness(root, asset, data, fail, { blender, likenessGate });
  checkMadeFromPicture(root, data, fail);
}

/** P14: the model the sheet was filmed from is the very model character-from-picture passed. */
function checkMadeFromPicture(root, data, fail) {
  const specFile = data.spec ? resolve(root, data.spec) : "";
  if (!specFile || !existsSync(specFile)) return; // P10 already refuses a sheet without its spec
  const spec = JSON.parse(readFileSync(specFile, "utf8"));
  if (!spec.character || /^REPLACE/i.test(String(spec.character))) return fail("P14", "its spec names no character report: make the character with character-from-picture first (a turnaround sheet the owner approved, a blockout, the head first, then each part in four views) and name its .work/character/<id>/character-report.json in character");
  const verify = findCharacterGate();
  if (!verify) return fail("P14", "check-character.mjs was not found: install character-from-picture next to this skill, or set CHARACTER_GATE");
  const r = spawnSync(process.execPath, [verify, "--verify", resolve(root, spec.character), "--model", resolve(root, data.model ?? "")], { encoding: "utf8", timeout: 120000 });
  if (r.status !== 0) fail("P14", `${`${r.stdout}${r.stderr}`.trim().replace(/^NOT VERIFIED /, "")} - film the model check-character.mjs passed, or run it again after the change`);
}

/** P10: films the model that ships in the pose and view of the owner's picture, and holds the two side by side. */
function checkLikeness(root, asset, data, fail, { blender, likenessGate }) {
  const specFile = data.spec ? resolve(root, data.spec) : "";
  if (!specFile || !existsSync(specFile)) return fail("P10", `the spec it was filmed from (${data.spec}) is not on disk`);
  const spec = JSON.parse(readFileSync(specFile, "utf8"));
  const ref = spec.reference ? resolve(root, spec.reference) : "";
  if (!ref || !existsSync(ref)) return fail("P10", "its spec names no reference on disk: the owner's picture of this character is what it is held against");
  const given = typeof spec.reference_given === "string" ? spec.reference_given.trim() : "";
  if (given.length < 8 || /^REPLACE/i.test(given)) return fail("P10", "reference_given is empty: write what the owner said when they gave this picture. A picture they never gave is no reference");
  const made = textKeys(readFileSync(ref)).filter((k) => MADE_KEYS.includes(k));
  if (made.length) return fail("P10", `${spec.reference} is a picture a program made (${made.join(", ")}): a render of the model or a sheet is never the reference; only the owner's picture is`);
  const exe = findBlender(blender);
  if (!exe) return fail("P10", "Blender was not found (--blender, BLENDER or GameTools/tools.json): the gate films the model itself");
  const gate = findLikenessGate(likenessGate);
  if (!gate) return fail("P10", "check-likeness.mjs was not found: install game-art-pipeline next to this skill, or set LIKENESS_GATE");
  const dir = join(root, ".work", "sprite-check");
  mkdirSync(dir, { recursive: true });
  const shot = join(dir, `${asset.id}.likeness.png`);
  const film = spawnSync(exe, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(HERE, "render_sprites.py"), "--", specFile, "--root", root, "--likeness", shot], { encoding: "utf8", timeout: 300000 });
  if (film.status !== 0 || !existsSync(shot)) {
    const why = `${film.stdout ?? ""}${film.stderr ?? ""}`.split(/\r?\n/).filter((l) => /render_sprites:|Error/.test(l)).slice(-2).join(" ");
    return fail("P10", `Blender could not film ${data.model}: ${why || `exit ${film.status}`}`);
  }
  const judge = spawnSync(process.execPath, [gate, "--reference", ref, "--render", shot, "--out", join(dir, `${asset.id}.likeness`), "--name", asset.id, "--json"], { encoding: "utf8", timeout: 300000 });
  let report;
  try {
    report = JSON.parse(judge.stdout);
  } catch {
    return fail("P10", `check-likeness could not judge: ${`${judge.stderr}${judge.stdout}`.trim().split(/\r?\n/).pop()}`);
  }
  if (report.pass) return;
  const codes = {};
  for (const p of report.problems) codes[p.code] = (codes[p.code] ?? 0) + 1;
  fail("P10", `not the character in the owner's picture: ${report.problems.length} problems (${Object.entries(codes).map(([k, v]) => `${k} x${v}`).join(", ")}) - look at ${report.picture} and ${report.details?.picture ?? "details.png"}, fix the model in Blender and film it again`);
}
