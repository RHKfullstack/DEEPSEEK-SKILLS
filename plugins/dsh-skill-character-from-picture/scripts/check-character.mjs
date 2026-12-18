#!/usr/bin/env node
// The last gate of a character built from a picture. Nothing about the character is shown to the owner, exported
// into a game or put in a video before this prints CHARACTER PASS. It does not trust earlier runs: it checks the
// turnaround and the part maps again, films the model that is there now from all four sides, and judges it whole.
//
// Usage:
//   node check-character.mjs --character CHARACTER.json [--root DIR] [--blender EXE] [--json]
//   node check-character.mjs --verify .work/character/<id>/character-report.json --model FILE [--film FILM.json] [--root DIR]
//
// Refuses (exit 1):
//   K1 sheet     the turnaround does not pass now (views changed, the owner's yes missing or on other files)
//   K2 parts     the part map does not pass now, or differs from the one the stages were judged on
//   K3 stages    a stage never passed, or passed before the stage ahead of it: blockout, every part in its order, whole
//   K4 now       the model as it is now, filmed again, fails the whole stage (it changed after it passed, or never matched)
//   K5 exports   an export is missing, or export_glb.py did not write it from this very .blend
// Writes .work/character/<id>/character-report.json and .work/character/<id>/final/ (the four views and compare.png).
// --verify exits 0 only when that report passed and FILE is the .blend it judged or one of its exports. With --film,
// FILM.json must be what film.py wrote when it filmed that very model in the look it was judged in.
// Exit 0 pass, 1 refused, 2 usage error or Blender missing.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Usage, shaOf } from "./lib/picture.mjs";
import { checkTurnaround } from "./check-turnaround.mjs";
import { buildPartMap, readJson } from "./part-map.mjs";
import { comparePicture, detailsPicture, judge, loadCharacter, readLedger, ledgerOf, stagesOf } from "./check-part.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const NAMES = { K1: "sheet", K2: "parts", K3: "stages", K4: "now", K5: "exports" };

export function findBlender(given) {
  let recorded;
  try { recorded = JSON.parse(readFileSync(join(homedir(), "GameTools", "tools.json"), "utf8")).blender?.path; } catch { recorded = undefined; }
  return [given, process.env.BLENDER, recorded].find((p) => p && existsSync(p));
}

function args(argv) {
  const o = { root: process.cwd(), json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") o.json = true;
    else if (["--character", "--root", "--blender", "--verify", "--model", "--film"].includes(a) && argv[i + 1]) o[a.slice(2)] = argv[++i];
    else throw new Usage(`unknown argument ${a}`);
  }
  if (!o.character && !o.verify) throw new Usage("usage: node check-character.mjs --character CHARACTER.json [--root DIR] [--blender EXE] [--json]\n       node check-character.mjs --verify REPORT --model FILE [--root DIR]");
  if (o.verify && !o.model) throw new Usage("--verify needs --model FILE: the .blend or the export that ships");
  return o;
}

/** Whether a passing report covers this model file. Used by the gates of games and videos. */
export function verifyCharacter(reportPath, modelPath, root = process.cwd(), filmPath = null) {
  const v = verifyModel(reportPath, modelPath, root);
  if (!v.ok || !filmPath) return v;
  const ff = resolve(root, filmPath);
  if (!existsSync(ff)) return { ok: false, why: `${filmPath} does not exist: film the character with film.py (character-from-picture), in the look it passed in` };
  let f; try { f = JSON.parse(readFileSync(ff, "utf8")); } catch { return { ok: false, why: `${filmPath} is not JSON` }; }
  const r = JSON.parse(readFileSync(resolve(root, reportPath), "utf8"));
  if (f.tool !== "film.py") return { ok: false, why: `${filmPath} was not written by film.py: a video shows the character in the look it passed in, filmed by film.py` };
  if (f.blendSha256 !== r.blendSha256) return { ok: false, why: `${filmPath} filmed another model than the one that passed: film it again` };
  if (f.reportSha256 !== shaOf(resolve(root, reportPath))) return { ok: false, why: `${filmPath} was filmed against another report: film it again after the last CHARACTER PASS` };
  if (!["toon", "flat", "painted"].includes(f.look) || !(f.count > 0)) return { ok: false, why: `${filmPath} has no frames in the look the character passed in` };
  return { ok: true, why: `${v.why}, filmed by film.py in the ${f.look} look (${f.count} frames)` };
}

function verifyModel(reportPath, modelPath, root) {
  const rf = resolve(root, reportPath), mf = resolve(root, modelPath);
  if (!existsSync(rf)) return { ok: false, why: `${reportPath} does not exist: the character was never passed by check-character.mjs (character-from-picture)` };
  if (!existsSync(mf)) return { ok: false, why: `${modelPath} does not exist` };
  let r; try { r = JSON.parse(readFileSync(rf, "utf8")); } catch { return { ok: false, why: `${reportPath} is not JSON` }; }
  if (r.tool !== "check-character.mjs") return { ok: false, why: `${reportPath} was not written by check-character.mjs` };
  if (!r.pass) return { ok: false, why: `${reportPath} says CHARACTER FAIL: finish the character first` };
  const sha = shaOf(mf);
  if (sha === r.blendSha256 || (r.exports ?? []).some((e) => e.sha256 === sha)) return { ok: true, why: `${modelPath} is the character that passed` };
  return { ok: false, why: `${modelPath} is not the model check-character.mjs passed (it changed after, or it is another file): run check-character.mjs again` };
}

export function checkCharacter(characterPath, root = process.cwd(), blenderGiven) {
  const blender = findBlender(blenderGiven);
  if (!blender) throw new Usage("Blender is not found (--blender, BLENDER or GameTools/tools.json): the model is filmed again before it passes");
  const problems = [], add = (code, say) => problems.push({ code, what: NAMES[code], say });
  const spec = readJson(resolve(root, characterPath), "the character file");
  const work = resolve(root, spec.work ?? join(".work", "character", spec.id ?? "character"));

  // K1, K2: the sheet and its parts, checked again now
  const pm = readJson(resolve(root, spec.parts), "the part map");
  const partsSource = pm.parts, turn = readJson(resolve(root, spec.turnaround), "the turnaround report");
  const sheetCheck = checkTurnaround(turn.sheet, root, dirname(spec.turnaround));
  if (!sheetCheck.report.pass) add("K1", `the turnaround does not pass now: ${sheetCheck.report.problems.map((p) => p.code).join(", ")}; run check-turnaround.mjs and fix it`);
  const before = JSON.stringify(Object.fromEntries(Object.entries(pm.views ?? {}).map(([v, x]) => [v, x.sha256])));
  const mapCheck = buildPartMap(partsSource, root, dirname(spec.parts));
  if (!mapCheck.report.pass) add("K2", `the part map does not pass now: ${mapCheck.report.problems.map((p) => p.code).join(", ")}`);
  const after = JSON.stringify(Object.fromEntries(Object.entries(mapCheck.report.views).map(([v, x]) => [v, x.sha256])));
  if (before !== after) add("K2", "the part map is not the one the stages were judged on: the sheet or parts.json changed; judge the stages again");

  // K3: the ledger of stages
  const order = stagesOf(mapCheck.report), ledger = readLedger(ledgerOf(root, spec));
  let last = -1;
  for (const st of order) {
    const at = ledger.findIndex((l) => l.stage === st && l.pass);
    if (at < 0) { add("K3", `stage ${st} never passed; the stages go ${order.join(" -> ")}`); continue; }
    if (at < last) add("K3", `stage ${st} passed before the stage ahead of it; a part is built only after the one before it passed`);
    last = Math.max(last, at);
  }

  // K4: film the model as it is now and judge it whole
  const finalDir = join(work, "final");
  rmSync(finalDir, { recursive: true, force: true }); mkdirSync(finalDir, { recursive: true });
  const run = spawnSync(blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", join(HERE, "render_views.py"), "--", resolve(root, characterPath), "--out", finalDir, "--root", root], { encoding: "utf8", maxBuffer: 1 << 26, timeout: 600000 });
  if (run.status !== 0) {
    const why = `${run.stdout ?? ""}${run.stderr ?? ""}`.split(/\r?\n/).filter((l) => /render_views:|Error/.test(l)).slice(-3).join(" | ");
    add("K4", `render_views.py could not film the model: ${why || `exit ${run.status}`}`);
  } else {
    const ch = loadCharacter(characterPath, root);
    const r = judge(ch, finalDir, "whole");
    const look = join(finalDir, "check-whole"); mkdirSync(look, { recursive: true });
    writeFileSync(join(look, "compare.png"), comparePicture(r.rows, r.problems));
    writeFileSync(join(look, "details.png"), detailsPicture(r.rows, r.problems));
    if (r.problems.length) add("K4", `the model as it is now fails the whole stage with ${r.problems.length} problems (${[...new Set(r.problems.map((p) => p.code))].join(", ")}): ${r.problems.slice(0, 3).map((p) => p.say).join("; ")}`);
  }

  // K5: the exports, from this very .blend
  const blendSha = existsSync(resolve(root, spec.model)) ? shaOf(resolve(root, spec.model)) : null;
  const exports = [];
  for (const rel of spec.exports ?? []) {
    const f = resolve(root, rel), note = `${f}.json`;
    if (!existsSync(f) || !existsSync(note)) { add("K5", `${rel} or its note ${rel}.json is missing: run export_glb.py`); continue; }
    let n; try { n = JSON.parse(readFileSync(note, "utf8")); } catch { add("K5", `${rel}.json is not JSON`); continue; }
    const sha = shaOf(f);
    if (n.tool !== "export_glb.py" || n.sha256 !== sha || n.blendSha256 !== blendSha) { add("K5", `${rel} is not export_glb.py's export of the .blend as it is now: run export_glb.py again`); continue; }
    exports.push({ file: rel, sha256: sha });
  }

  const report = {
    tool: "check-character.mjs", id: spec.id, pass: problems.length === 0, at: new Date().toISOString(), model: spec.model, blendSha256: blendSha,
    exports, order, turnaroundSha256: shaOf(resolve(root, spec.turnaround)), partsSha256: shaOf(resolve(root, spec.parts)), problems,
  };
  mkdirSync(work, { recursive: true });
  writeFileSync(join(work, "character-report.json"), JSON.stringify(report, null, 2) + "\n");
  return { report, work };
}

async function main() {
  let o;
  try { o = args(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(2); }
  if (o.verify) {
    const v = verifyCharacter(o.verify, o.model, o.root, o.film ?? null);
    console.log(`${v.ok ? "VERIFIED" : "NOT VERIFIED"} ${v.why}`);
    process.exit(v.ok ? 0 : 1);
  }
  try {
    const { report, work } = checkCharacter(o.character, o.root, o.blender);
    if (o.json) console.log(JSON.stringify(report, null, 2));
    else {
      for (const p of report.problems) console.log(`FAIL [${p.code} ${p.what}] ${p.say}`);
      console.log(`look at: ${join(work, "final", "check-whole", "compare.png")} when it exists, and ${join(work, "final")}`);
      console.log(`CHARACTER ${report.pass ? "PASS" : "FAIL"} id=${report.id} stages=${report.order.length} exports=${report.exports.length} problems=${report.problems.length}`);
    }
    process.exit(report.pass ? 0 : 1);
  } catch (e) {
    if (e instanceof Usage) { console.error(e.message); process.exit(2); }
    throw e;
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main();
