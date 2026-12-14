#!/usr/bin/env node
// Proves game-tools.mjs looks before it downloads. Needs the four tools installed; downloads nothing.
// Exit: 0 every case behaved, 1 a case did not, 2 the tools are not installed yet.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, "game-tools.mjs");
const offline = pathToFileURL(join(here, "fixtures", "no-network.mjs")).href;
const go = (args, env = {}) => { const r = spawnSync(process.execPath, ["--import", offline, tool, ...args], { encoding: "utf8", env: { ...process.env, ...env } }); return { code: r.status, out: (r.stdout || "") + (r.stderr || "") }; };
const status = JSON.parse(go(["status", "--json"]).out);
if (!status.tools.every((t) => t.ready)) { console.log("BLOCKED install the tools first: node game-tools.mjs ensure all --yes"); process.exit(2); }
const at = Object.fromEntries(status.tools.map((t) => [t.id, t.path]));
const tmp = mkdtempSync(join(tmpdir(), "game-tools-"));
// PATH without the user's own program folders, so a case sees only what it sets up.
const bare = { PATH: "C:\\Windows\\System32", ProgramFiles: tmp, "ProgramFiles(x86)": tmp, LOCALAPPDATA: tmp };
let bad = 0, n = 0;
const check = (name, ok, r) => { n++; if (!ok) bad++; console.log(`${ok ? "ok  " : "BAD "} ${name}${ok ? "" : `\n     exit=${r.code} ${r.out.trim().split("\n").slice(-4).join("\n     ")}`}`); };
try {
  let r = go(["ensure", "all", "--yes"]);
  check("second run skips all four and uses no network", r.code === 0 && (r.out.match(/^SKIP/gm) || []).length === 4 && /skipped=4 installed=0/.test(r.out) && !/NETWORK/.test(r.out), r);

  const empty = join(tmp, "empty-root");
  r = go(["ensure", "blender", "--yes", "--root", empty], { ...bare, PATH: `${dirname(at.blender)};C:\\Windows\\System32` });
  check("a Blender installed elsewhere is found on PATH", r.code === 0 && /^SKIP/m.test(r.out) && !/NETWORK/.test(r.out), r);

  const pf = join(tmp, "Godot_4.8"); mkdirSync(pf); copyFileSync(at.godot, join(pf, "godot.exe"));
  r = go(["ensure", "godot", "--yes", "--root", empty], bare);
  check("a Godot under Program Files is found without PATH", r.code === 0 && r.out.includes(pf) && !/NETWORK/.test(r.out), r);
  rmSync(pf, { recursive: true });

  const left = join(tmp, "Blender Foundation", "Blender 5.3"); mkdirSync(left, { recursive: true }); writeFileSync(join(left, "blender.exe"), "left over");
  r = go(["ensure", "blender", "--root", empty], bare);
  check("a leftover folder that does not answer is not called installed", r.code === 3 && /^NEEDS/m.test(r.out), r);

  r = go(["ensure", "blender", "--root", empty], bare);
  check("without --yes nothing is downloaded, only listed with its size", r.code === 3 && /406 MB/.test(r.out) && !/NETWORK|INSTALL/.test(r.out), r);

  r = go(["ensure", "unity"]);
  check("an unknown tool is a usage error", r.code === 2, r);
  r = go(["path", "godot"]);
  check("path prints only the executable", r.code === 0 && r.out.trim() === at.godot, r);
} finally { rmSync(tmp, { recursive: true, force: true }); }
console.log(`TOOL CASES ${n} | BAD ${bad}`);
process.exit(bad ? 1 : 0);
