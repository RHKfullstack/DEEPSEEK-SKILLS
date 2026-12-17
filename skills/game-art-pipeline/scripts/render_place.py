"""Renders a place built in Blender after the owner's picture into the layers of a 2D game, and one whole view of it
from the camera the owner's picture was seen from, for check-place.mjs. Every layer is the same place from the same
camera, so the layers stack back into that view.

  blender --background --factory-startup --python-exit-code 1 --python render_place.py -- SPEC.json [--root DIR]
          [--out public/places]

SPEC.json (paths count from --root, which is the folder Blender was started in when it is left out):

  {
    "id": "forest",                                       the name of the place
    "model": "places/forest.blend",                       the place Blender built after the owner's picture
    "camera": "Camera",                                   the camera that sees it the way the owner's picture does
    "reference": "refs/forest.png",                       the owner's picture of this place
    "reference_given": "what the owner said when they gave it",
    "size": [1920, 1080],                                 the picture size of every layer: the reference's proportions
    "layers": [                                           back to front; the first one fills the frame with its sky
      { "id": "bg_forest_far", "collections": ["Sky", "Far"] },
      { "id": "bg_forest_mid", "collections": ["Middle"] },
      { "id": "bg_forest_ground", "collections": ["Ground"] },
      { "id": "bg_forest_front", "collections": ["Front"] }
    ]
  }

Every object that is seen is in exactly one layer's collections. Writes OUT/<layer id>.png for every layer,
OUT/<id>.view.png (the whole place) and OUT/<id>.json (which model, its SHA-256, every file and its SHA-256), which
check-art.mjs holds against the owner's picture. Exit 1 on any error (with --python-exit-code 1).
"""
import hashlib
import json
import os
import sys

import bpy

FAIL = "render_place"


def die(msg):
    raise SystemExit(f"{FAIL}: {msg}")


def options():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not argv or argv[0].startswith("--"):
        die("usage: render_place.py -- SPEC.json [--root DIR] [--out DIR]")
    out = {"spec": argv[0], "root": os.getcwd(), "out": "public/places"}
    i = 1
    while i < len(argv):
        if argv[i] in ("--root", "--out") and i + 1 < len(argv):
            out[argv[i][2:]] = argv[i + 1]
            i += 2
            continue
        die(f"unknown argument {argv[i]}")
    return out


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def members(names):
    found = set()
    for name in names:
        col = bpy.data.collections.get(name)
        if col is None:
            have = ", ".join(sorted(c.name for c in bpy.data.collections)[:40])
            die(f"no collection called {name}; the place has: {have}")
        found |= set(col.all_objects)
    return found


def film(scene, size, clear):
    for engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    scene.render.film_transparent = clear
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"


def shoot(scene, path, show, seen):
    for o in seen:
        o.hide_render = o not in show
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def main():
    opt = options()
    root = os.path.abspath(opt["root"])
    at = lambda p: p if os.path.isabs(p) else os.path.join(root, p)
    spec_path = at(opt["spec"])
    if not os.path.exists(spec_path):
        die(f"{spec_path} does not exist")
    with open(spec_path, encoding="utf-8") as f:
        spec = json.load(f)
    for key in ("id", "model", "layers", "size"):
        if not spec.get(key):
            die(f"the spec has no {key}")
    if len(spec["layers"]) < 2:
        die("a 2D place needs at least two layers, back to front, so the game can move them apart")
    model = at(spec["model"])
    if not model.lower().endswith(".blend") or not os.path.exists(model):
        die(f"{model} is not a .blend on disk: the place is built in Blender")
    bpy.ops.wm.open_mainfile(filepath=model)
    scene = bpy.context.scene
    if spec.get("camera"):
        cam = scene.objects.get(spec["camera"])
        if cam is None or cam.type != "CAMERA":
            die(f"no camera called {spec['camera']}")
        scene.camera = cam
    if scene.camera is None:
        die("the place has no camera: put one where the owner's picture was seen from")

    seen = [o for o in scene.objects if o.type not in ("CAMERA", "LIGHT", "LIGHT_PROBE") and not o.hide_render]
    owner = {}
    for layer in spec["layers"]:
        for o in members(layer.get("collections", [])):
            if o in owner and owner[o] != layer["id"]:
                die(f"{o.name} is in two layers, {owner[o]} and {layer['id']}")
            owner[o] = layer["id"]
    lost = [o.name for o in seen if o not in owner]
    if lost:
        die(f"{', '.join(lost[:12])} {'are' if len(lost) > 1 else 'is'} in no layer: put every object of the place in one layer's collection")

    out_dir = at(opt["out"])
    os.makedirs(out_dir, exist_ok=True)
    size = [int(v) for v in spec["size"]]
    view = os.path.join(out_dir, f"{spec['id']}.view.png")
    film(scene, size, False)
    shoot(scene, view, set(seen), seen)
    files = []
    for k, layer in enumerate(spec["layers"]):
        path = os.path.join(out_dir, f"{layer['id']}.png")
        film(scene, size, k > 0)
        shoot(scene, path, {o for o in seen if owner[o] == layer["id"]}, seen)
        files.append({"id": layer["id"], "file": os.path.relpath(path, root).replace("\\", "/"), "sha256": sha(path), "collections": layer.get("collections", [])})
    data = {
        "tool": "render_place.py", "version": 1, "id": spec["id"],
        "spec": os.path.relpath(spec_path, root).replace("\\", "/"), "model": os.path.relpath(model, root).replace("\\", "/"), "sha256": sha(model),
        "blender": bpy.app.version_string, "camera": scene.camera.name, "size": size,
        "reference": spec.get("reference"), "reference_given": spec.get("reference_given"),
        "view": {"file": os.path.relpath(view, root).replace("\\", "/"), "sha256": sha(view)}, "layers": files,
    }
    with open(os.path.join(out_dir, f"{spec['id']}.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    print(f"PLACE {spec['id']} layers={len(files)} size={size[0]}x{size[1]} view={view}")


main()
