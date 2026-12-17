#!/usr/bin/env node
// Owns the proof that living 2D bodies really live: plays every clip of every body without a browser and measures it.
// A body Blender filmed (`sprites`) is also held against the owner's picture (check-sheet.mjs). Whether a walk is
// funny is not judged here; that is for the owner, on the motion board.
//
// Usage: node check-puppets.mjs --root <project> [--content content/game-content.json] [--motion content/motion.json]
//          [--blender PATH] [--likeness-gate PATH] [--json]
// Exit codes: 0 pass, 1 findings, 2 usage
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Puppet, CLIP_NAMES } from "../templates/puppet.mjs";
import { checkSheet } from "./check-sheet.mjs";

const STEP = 1 / 60;
const FIGHTERS = new Set(["character", "enemy", "boss"]);
const LIVING = new Set([...FIGHTERS, "npc"]);
const IDLE_MOVE = 0.006; // of its height: how far the liveliest point moves while it only stands
const BLOW_MOVE = 0.12; // how far the weapon travels in a blow, measured from the body
const AIM_MOVE = 0.05; // ...of one who sends something off: the gesture is smaller, the shot does the rest
const AIMED = new Set(["cast", "shoot"]);
const CHARGES = new Set(["ram", "sting", "flap"]); // here the whole body is the weapon
const HIT_TIME = [0.12, 0.8]; // a blow lands in this time, in seconds
const TORN = 3.4; // an edge of the mesh this many times longer than drawn looks like chewing gum
const TORN_SHARE = 0.035;
const WORDS_MIN = 8;

const arg = (name, or) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : or; };

/** Plays one clip and says how far things went. */
export function watch(data, clip) {
  const p = new Puppet(data, { seed: 3 });
  for (let i = 0; i < 30; i++) p.step(STEP);
  const n = p.ribbon;
  const start = p.points.slice();
  const tool = p.weapon ?? p.striker;
  const trunk = p.bones.find((b) => b.of < 0);
  const reach = () => { const [a, b] = [p.tip(tool), p.tip(trunk)]; return [a[0] - b[0], a[1] - b[1]]; }; // against the body: a lunge of everything is no blow
  const from = reach();
  const stood = p.tip(tool);
  const edges = [];
  for (let q = 0; q < p.quads.length; q += 4) {
    const [a, b, c] = p.quads.slice(q, q + 3);
    if (a >= n || p.seats[a].lid) continue;
    for (const [i, j] of [[a, b], [a, c]]) {
      const drawn = Math.hypot(p.seats[i].x - p.seats[j].x, p.seats[i].y - p.seats[j].y);
      edges.push([i, j, drawn]);
    }
  }
  const seen = { far: 0, tool: 0, charge: 0, hit: null, torn: 0, worst: 0, bends: new Set() };
  const once = !["idle", "walk", "win"].includes(clip);
  const time = once ? p.play(clip) : (p.play(clip), 2.4);
  const rest = [...p.turns];
  for (let t = 0; t < time; t += STEP) {
    if (p.step(STEP).includes("hit")) seen.hit = t + STEP;
    for (let i = 0; i < n; i += 5) if (!p.seats[i].lid) seen.far = Math.max(seen.far, Math.hypot(p.points[i * 4] - start[i * 4], p.points[i * 4 + 1] - start[i * 4 + 1]));
    const at = reach();
    const there = p.tip(tool);
    seen.charge = Math.max(seen.charge, Math.hypot(there[0] - stood[0], there[1] - stood[1]));
    seen.tool = Math.max(seen.tool, Math.hypot(at[0] - from[0], at[1] - from[1]));
    p.bones.forEach((b) => b.of >= 0 && Math.abs(p.turns[b.i] - p.turns[b.of] - rest[b.i] + rest[b.of]) > 0.02 && seen.bends.add(b.id));
    let torn = 0;
    for (const [i, j, drawn] of edges) {
      const now = Math.hypot(p.points[i * 4] - p.points[j * 4], p.points[i * 4 + 1] - p.points[j * 4 + 1]);
      if (now > drawn * TORN) torn++;
    }
    seen.torn = Math.max(seen.torn, torn / edges.length);
  }
  for (const k of ["far", "tool", "charge"]) seen[k] /= p.height;
  return seen;
}

export function checkBody(data, kind, fail) {
  const roles = new Set(data.bones.map((b) => b.role));
  if (data.bones.length < 4) fail("P02", `only ${data.bones.length} bones - a body, a head and something that moves by itself at least`);
  if (![...roles].some((r) => r !== "body" && r !== "head" && r !== "loose")) fail("P02", "nothing but a body and a head: give it its arms, legs, wings, jaws or a tail");
  if (kind !== "npc" && !data.bones.some((b) => b.id === data.attack?.with)) fail("P03", "attack.with names no bone of this body");
  const idle = watch(data, "idle");
  if (idle.far < IDLE_MOVE || idle.bends.size < 2) fail("P04", `stands like a picture: the farthest point moves ${(idle.far * 100).toFixed(2)}% of its height and ${idle.bends.size} bones bend`);
  if (FIGHTERS.has(kind)) {
    const blow = watch(data, "attack");
    if (blow.hit === null || blow.hit < HIT_TIME[0] || blow.hit > HIT_TIME[1]) fail("P05", `its blow lands at ${blow.hit?.toFixed(2) ?? "no"} s - the game waits for it to draw the number`);
    const how = data.attack.how;
    const travel = CHARGES.has(how) ? blow.charge : blow.tool;
    if (travel < (AIMED.has(how) ? AIM_MOVE : BLOW_MOVE)) fail("P05", `${data.attack.with} travels only ${(travel * 100).toFixed(0)}% of its height in a blow - cut it free ("cut": true) or choose another attack.how`);
  }
  for (const clip of CLIP_NAMES) {
    const seen = clip === "idle" ? idle : watch(data, clip);
    if (seen.torn > TORN_SHARE) fail("P06", `${clip} tears the picture: ${(seen.torn * 100).toFixed(1)}% of the mesh is stretched more than ${TORN} times - cut the limb that turns ("cut": true) or bring its line nearer to the joint`);
  }
}

function main() {
  const root = arg("root");
  if (!root || !existsSync(join(root, arg("content", "content/game-content.json")))) {
    console.error("usage: node check-puppets.mjs --root <project> [--content content/game-content.json] [--motion content/motion.json] [--json]");
    process.exit(2);
  }
  const findings = [];
  const doc = JSON.parse(readFileSync(join(root, arg("content", "content/game-content.json")), "utf8"));
  const bodies = doc.assets.filter((a) => a.sprites || a.puppet);
  const add = (code, where, msg) => findings.push({ code, where, msg });
  if (!bodies.length) add("P01", "assets", "no asset has `sprites` or `puppet` - nothing lives yet");
  const board = join(root, ".work", "motion-board.json");
  const heard = existsSync(board) ? JSON.parse(readFileSync(board, "utf8")) : null;
  for (const a of bodies) {
    const file = resolve(root, a.sprites ?? a.puppet);
    const sheet = file.replace(/json$/, "png");
    if (!LIVING.has(a.kind)) add("P01", a.id, `is a ${a.kind}; only characters, enemies, bosses and npcs get a body`);
    if (a.sprites) checkSheet(root, a, a.kind, (code, msg) => add(code, a.id, msg), { blender: arg("blender"), likenessGate: arg("likeness-gate") });
    if (!existsSync(file) || !existsSync(sheet)) {
      if (!a.sprites) add("P01", a.id, `${a.puppet} or its .png is not there - run rig2d.py`);
      continue;
    }
    if (!a.sprites) checkBody(JSON.parse(readFileSync(file, "utf8")), a.kind, (code, msg) => add(code, a.id, msg));
    const code = createHash("sha256").update(readFileSync(file)).update(readFileSync(sheet)).digest("hex").slice(0, 12);
    if (heard && heard[a.id] !== code) add("P07", a.id, "changed after the owner saw it, or never on the page: make the motion board again and ask");
  }
  if (bodies.length && !heard) add("P07", ".work/motion-board.json", "the owner never got a page to look at: run motion-board.mjs --out .work/motion-board.html");
  const said = existsSync(join(root, arg("motion", "content/motion.json"))) ? JSON.parse(readFileSync(join(root, arg("motion", "content/motion.json")), "utf8")).owner ?? {} : {};
  const spoken = (v) => typeof v === "string" && v.trim().length >= WORDS_MIN;
  if (bodies.length && !spoken(said.words)) add("P08", "content/motion.json owner.words", "how the owner wants the characters to move and fight, in their own words");
  if (bodies.length && !spoken(said.approved)) add("P08", "content/motion.json owner.approved", "what the owner said after watching the motion board. No program can see whether a walk is funny; only the owner can");
  if (process.argv.includes("--json")) console.log(JSON.stringify({ findings }, null, 2));
  else {
    for (const f of findings) console.log(`FAIL ${f.code} ${f.where}: ${f.msg}`);
    console.log(`CHECK-PUPPETS bodies=${bodies.length} findings=${findings.length} -> ${findings.length ? "FAIL" : "PASS"}`);
  }
  process.exit(findings.length ? 1 : 0);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
