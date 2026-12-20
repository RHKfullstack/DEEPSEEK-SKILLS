// Proves rig_check.py refuses what it says and passes a sound rig. Fixture only, a figure made of tubes.
//   node run-rig-fixtures.mjs --blender <blender exe> [--keep DIR]
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const opt = (n) => { const i = process.argv.indexOf(n); return i < 0 ? null : process.argv[i + 1]; };
let blender = opt("--blender");
if (!blender) {
  const tools = join(homedir(), "GameTools", "tools.json");
  if (existsSync(tools)) blender = JSON.parse(readFileSync(tools, "utf8").replace(/^\uFEFF/, "")).blender?.path;
}
if (!blender) { console.error("run-rig-fixtures: name Blender with --blender"); process.exit(2); }
const keep = opt("--keep");
const dir = keep ?? mkdtempSync(join(tmpdir(), "rig-fixtures-"));

// case, the code expected (null = pass), words the message must hold
const CASES = [
  ["good", null, ""], ["skeleton", "R1", "no skeleton"], ["scale", "R1", "scale"], ["bones", "R1", "no bone found"],
  ["unweighted", "R2", "moved by no bone"], ["influences", "R2", "more than 4"], ["unnormal", "R2", "add up to 1"],
  ["loose", "R2", "not tied"], ["spike", "R3", "spikes"], ["tear", "R3", "tears open"],
  ["still", "R3", "no skin follows"], ["pop", "R4", "does not meet"], ["hitch", "R4", "changes speed"],
  ["glb-clip", "R5", "clips missing"], ["glb-size", "R5", "size differs"], ["glb-move", "R5", "is off by"],
];

const run = (script, args) => new Promise((done) => {
  const p = spawn(blender, ["-b", "--factory-startup", "--python-exit-code", "1", "--python", join(here, script), "--", ...args]);
  let text = "";
  p.stdout.on("data", (d) => (text += d));
  p.stderr.on("data", (d) => (text += d));
  p.on("close", (code) => done({ code, text }));
});

async function one([name, code, words]) {
  const at = join(dir, name);
  const made = await run("rig_fixture.py", [name, at]);
  if (made.code) return { name, ok: false, why: `the fixture was not built: ${made.text.slice(-600)}` };
  const glb = join(at, "model.glb");
  const r = await run("rig_check.py", ["--model", join(at, "model.blend"), "--loops", "Walk", "--out", join(at, "out"),
    ...(existsSync(glb) ? ["--glb", glb] : []), ...(name === "good" ? [] : ["--no-shots"])]);
  const file = join(at, "out", "rig-report.json");
  if (!existsSync(file)) return { name, ok: false, why: r.text.slice(-900) };
  const rep = JSON.parse(readFileSync(file, "utf8"));
  const hit = rep.errors.some((e) => e.code === code && e.what.includes(words));
  const ok = code ? r.code === 1 && hit && !rep.pass : r.code === 0 && rep.pass;
  return { name, ok, why: rep.errors.map((e) => `${e.code} ${e.what}`).join("\n      ") };
}

const queue = [...CASES];
const results = [];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) results.push(await one(queue.shift())); }));
for (const [name] of CASES) {
  const r = results.find((x) => x.name === name);
  console.log(`${r.ok ? "MATCH   " : "MISMATCH"} ${name}${r.ok && !process.argv.includes("--verbose") ? "" : `\n      ${r.why}`}`);
}
const bad = results.filter((r) => !r.ok).length;
console.log(`CASES ${CASES.length} | MATCH ${CASES.length - bad} | MISMATCH ${bad}`);
if (!keep) rmSync(dir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
