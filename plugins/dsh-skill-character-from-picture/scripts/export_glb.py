"""Exports the finished character from its .blend to every file CHARACTER.json lists under "exports" (.glb or .gltf),
with its skeleton and clips, and writes <file>.json beside each: which .blend it came from and both checksums.
check-character.mjs and the gates of the game and video skills use that note to know the file is the model that passed.

  blender --background --factory-startup --python-exit-code 1 --python export_glb.py -- CHARACTER.json [--root DIR]
"""
import hashlib
import json
import os
import sys

import bpy


def die(msg):
    raise SystemExit(f"export_glb: {msg}")


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if not argv:
    die("usage: export_glb.py -- CHARACTER.json [--root DIR]")
root = os.getcwd()
if "--root" in argv:
    root = argv[argv.index("--root") + 1]
root = os.path.abspath(root)
at = lambda p: p if os.path.isabs(p) else os.path.join(root, p)
with open(at(argv[0]), encoding="utf-8") as f:
    spec = json.load(f)
model = at(spec.get("model", ""))
if not model.lower().endswith(".blend") or not os.path.exists(model):
    die("the model must be the .blend the character is built in")
exports = spec.get("exports") or []
if not exports:
    die("CHARACTER.json lists no exports")
blend_sha = sha(model)
bpy.ops.wm.open_mainfile(filepath=model)
for rel in exports:
    path = at(rel)
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    fmt = "GLB" if path.lower().endswith(".glb") else "GLTF_SEPARATE"
    bpy.ops.export_scene.gltf(filepath=path, export_format=fmt, export_animations=True, export_apply=False, use_visible=True)
    note = {"tool": "export_glb.py", "id": spec.get("id"), "blend": spec["model"], "blendSha256": blend_sha, "file": rel, "sha256": sha(path)}
    with open(path + ".json", "w", encoding="utf-8") as f:
        json.dump(note, f, indent=2)
    print(f"EXPORT {rel} sha256={note['sha256'][:16]} from {os.path.basename(model)} {blend_sha[:16]}")
