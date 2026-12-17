#!/usr/bin/env node
// Owns the proof that check-art.mjs still refuses what it claims: builds every fixture case and
// asserts the exit code and the exact refusal codes, then proves the keyer's exit codes.
//
// Usage: node run-fixtures.mjs [--keep <dir>]     Exit 0 only when every case matches.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { CASES, buildCase } from "./fixtures/build.mjs";
import { LIKENESS_CASES, buildLikenessCase } from "./fixtures/likeness.mjs";
import { PLACE_CASES, buildPlaceCase } from "./fixtures/place.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const gate = join(here, "check-art.mjs");
const template = join(here, "..", "templates", "game-content.template.json");
const keepIdx = process.argv.indexOf("--keep");
const root = keepIdx > 0 ? process.argv[keepIdx + 1] : mkdtempSync(join(tmpdir(), "art-gate-"));

let mismatches = 0;
for (const kase of CASES) {
  const dir = buildCase(root, kase, template);
  const run = spawnSync(process.execPath, [gate, "--root", dir, "--json"], { encoding: "utf8" });
  let codes = [];
  try {
    codes = [...new Set(JSON.parse(run.stdout).findings.map((f) => f.code))].sort();
  } catch {
    codes = ["<unparsable output>"];
  }
  let ok = run.status === kase.expectExit;
  if (kase.expectCodes) ok = ok && JSON.stringify(codes) === JSON.stringify([...kase.expectCodes].sort());
  if (kase.expectCodesInclude) ok = ok && kase.expectCodesInclude.every((c) => codes.includes(c));
  if (!ok) mismatches++;
  const want = kase.expectCodes ? kase.expectCodes.join(",") || "-" : `>=${kase.expectCodesInclude.join(",")}`;
  console.log(`${ok ? "MATCH   " : "MISMATCH"} ${kase.name.padEnd(22)} exit=${run.status} codes=${codes.join(",") || "-"} expected exit=${kase.expectExit} codes=${want}`);
}

const keyer = spawnSync("python", [join(here, "selftest_key.py")], { encoding: "utf8" });
process.stdout.write(keyer.stdout);
if (keyer.status !== 0) {
  mismatches++;
  process.stdout.write(keyer.stderr);
}

// The likeness gate: a figure against itself at another size, and one change per refusal class.
const likeness = join(here, "check-likeness.mjs");
for (const kase of LIKENESS_CASES) {
  const dir = buildLikenessCase(join(root, "likeness"), kase);
  const run = spawnSync(process.execPath, [likeness, "--reference", join(dir, "reference.png"), "--render", join(dir, "render.png"), "--json"], { encoding: "utf8" });
  let codes = [];
  try { codes = [...new Set(JSON.parse(run.stdout).problems.map((p) => p.code))].sort(); } catch { codes = run.status === 2 ? [] : ["<unparsable output>"]; }
  let ok = run.status === kase.exit;
  if (kase.codes) ok = ok && JSON.stringify(codes) === JSON.stringify([...kase.codes].sort());
  if (kase.include) ok = ok && kase.include.every((c) => codes.includes(c));
  if (!ok) mismatches++;
  console.log(`${ok ? "MATCH   " : "MISMATCH"} likeness ${kase.name.padEnd(24)} exit=${run.status} codes=${codes.join(",") || "-"} expected exit=${kase.exit} codes=${(kase.codes ?? kase.include).join(",") || "-"}`);
}

// The place gate: a painted village against itself, and one change per refusal class.
const placeGate = join(here, "check-place.mjs");
for (const kase of PLACE_CASES) {
  const dir = buildPlaceCase(join(root, "place"), kase);
  const run = spawnSync(process.execPath, [placeGate, "--reference", join(dir, "reference.png"), "--render", join(dir, "render.png"), "--json"], { encoding: "utf8" });
  let codes = [];
  try { codes = [...new Set(JSON.parse(run.stdout).problems.map((p) => p.code))].sort(); } catch { codes = run.status === 2 ? [] : ["<unparsable output>"]; }
  let ok = run.status === kase.exit;
  if (kase.codes) ok = ok && JSON.stringify(codes) === JSON.stringify([...kase.codes].sort());
  if (kase.include) ok = ok && kase.include.every((c) => codes.includes(c));
  if (!ok) mismatches++;
  console.log(`${ok ? "MATCH   " : "MISMATCH"} place ${kase.name.padEnd(27)} exit=${run.status} codes=${codes.join(",") || "-"} expected exit=${kase.exit} codes=${(kase.codes ?? kase.include).join(",") || "-"}`);
}

if (keepIdx < 0) rmSync(root, { recursive: true, force: true });
console.log(`CASES ${CASES.length + 1 + LIKENESS_CASES.length + PLACE_CASES.length} | MISMATCH ${mismatches}`);
process.exit(mismatches ? 1 : 0);
