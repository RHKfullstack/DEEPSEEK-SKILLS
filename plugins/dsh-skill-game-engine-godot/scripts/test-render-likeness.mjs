#!/usr/bin/env node
// Proves that a Blender render can be held against a reference picture: the same model passes at another
// size, and a changed colour, an added part or the wrong view are refused. Needs Blender, the KayKit
// starter characters and the game-art-pipeline skill beside this one. Downloads nothing.
// Exit: 0 every case behaved, 1 a case did not, 2 a tool or the likeness gate is missing.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tools = JSON.parse(spawnSync(process.execPath, [join(here, "game-tools.mjs"), "status", "--json"], { encoding: "utf8" }).stdout || "{}").tools ?? [];
const at = Object.fromEntries(tools.filter((t) => t.ready).map((t) => [t.id, t.path]));
const gate = [join(here, "..", "..", "dsh-skill-game-art-pipeline", "scripts", "check-likeness.mjs"), process.env.LIKENESS_GATE].find((p) => p && existsSync(p));
const knight = at["kaykit-adventurers"] && join(at["kaykit-adventurers"], "Knight.glb");
if (!at.blender || !knight || !existsSync(knight) || !gate) { console.log(`BLOCKED needs blender, kaykit-adventurers and check-likeness.mjs (found: blender=${!!at.blender} knight=${!!knight} gate=${!!gate})`); process.exit(2); }

const tmp = mkdtempSync(join(tmpdir(), "likeness-blender-"));
const blender = (script, args) => spawnSync(at.blender, ["--background", "--factory-startup", "--python-exit-code", "1", "--python", script, "--", ...args], { encoding: "utf8", timeout: 300000 });
const render = (model, out, extra = []) => { const r = blender(join(here, "render_likeness.py"), ["--model", model, "--out", out, ...extra]); if (r.status !== 0) throw new Error(`render failed: ${(r.stderr || r.stdout).slice(-600)}`); };
// Changes of the model, written as .blend files next to the renders
const change = (name, body) => {
  const py = join(tmp, `${name}.py`), out = join(tmp, `${name}.blend`);
  writeFileSync(py, `import bpy, sys\nbpy.ops.wm.read_factory_settings(use_empty=True)\nbpy.ops.import_scene.gltf(filepath=r"${knight}")\n${body}\nbpy.ops.wm.save_as_mainfile(filepath=r"${out}")\n`);
  const r = blender(py, []); if (r.status !== 0) throw new Error(`${name}: ${(r.stderr || r.stdout).slice(-600)}`);
  return out;
};
const judge = (ref, ren) => { const r = spawnSync(process.execPath, [gate, "--reference", ref, "--render", ren, "--json"], { encoding: "utf8" }); let codes = []; try { codes = [...new Set(JSON.parse(r.stdout).problems.map((p) => p.code))].sort(); } catch { codes = ["<unparsable>"]; } return { code: r.status, codes }; };

let bad = 0, n = 0;
const check = (name, ok, r) => { n++; if (!ok) bad++; console.log(`${ok ? "ok  " : "BAD "} ${name}  exit=${r.code} codes=${r.codes.join(",") || "-"}`); };
try {
  const ref = join(tmp, "reference.png");
  render(knight, ref);
  let ren = join(tmp, "same.png"); render(knight, ren, ["--size", "760", "980"]);
  let r = judge(ref, ren); check("the same model at another size matches", r.code === 0, r);

  ren = join(tmp, "recoloured.png");
  render(change("recoloured", "for m in bpy.data.materials:\n    m.use_nodes = True\n    for n in m.node_tree.nodes:\n        if n.type == 'BSDF_PRINCIPLED':\n            t = m.node_tree.nodes.new('ShaderNodeHueSaturation'); t.inputs['Hue'].default_value = 0.8\n            src = n.inputs['Base Color'].links[0].from_socket if n.inputs['Base Color'].links else None\n            if src: m.node_tree.links.new(src, t.inputs['Color'])\n            m.node_tree.links.new(t.outputs['Color'], n.inputs['Base Color'])"), ren);
  r = judge(ref, ren); check("other colours are refused (L4)", r.code === 1 && r.codes.includes("L4"), r);

  ren = join(tmp, "horned.png");
  render(change("horned", "import mathutils\nobs = [o for o in bpy.context.scene.objects if o.type == 'MESH']\ntop = max((o.matrix_world @ mathutils.Vector(c)).z for o in obs for c in o.bound_box)\nbpy.ops.mesh.primitive_cone_add(radius1=0.12, depth=0.45, location=(0.15, 0, top + 0.2))"), ren);
  r = judge(ref, ren); check("an added part is refused (L3)", r.code === 1 && r.codes.includes("L3"), r);

  ren = join(tmp, "turned.png"); render(knight, ren, ["--yaw", "35"]);
  r = judge(ref, ren); check("the wrong view is refused", r.code === 1, r);
} catch (e) { bad++; console.log(`BAD  ${e.message}`); }
rmSync(tmp, { recursive: true, force: true });
console.log(`RENDER-LIKENESS CASES ${n} | BAD ${bad}`);
process.exit(bad ? 1 : 0);
