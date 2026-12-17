# Renders a character the way its reference picture shows it, so check-likeness.mjs can compare the two.
#
#   blender --background --factory-startup --python-exit-code 1 --python render_likeness.py -- \
#       --model MODEL(.blend|.glb|.gltf|.fbx|.obj) --out RENDER.png [--size W H] [--yaw DEG] [--pitch DEG]
#       [--camera NAME] [--perspective LENS_MM] [--clip NAME] [--frame N] [--object NAME]
#
# The camera looks at the character from the front (yaw 0). --yaw turns it around the character, positive
# towards the character's left side; --pitch raises it. Use the yaw and pitch the reference was drawn from.
# --clip NAME and --frame N put the model in the pose of the reference. --camera uses a camera already in
# the .blend instead. The film is transparent and colours use the
# Standard view, so a painted colour stays the colour the reference shows.
# Writes RENDER.png and RENDER.json (which model, its SHA-256, the view), which check-likeness copies
# into its report, so a gate can tell when the model changed after it was compared.
# Exit 1 on any error (with --python-exit-code 1).

import hashlib
import json
import math
import os
import sys

import bpy
from mathutils import Vector


def args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    out = {"size": [1024, 1024], "yaw": 0.0, "pitch": 0.0, "camera": None, "perspective": None, "frame": None, "object": None, "clip": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a == "--size":
            out["size"] = [int(argv[i + 1]), int(argv[i + 2])]; i += 3; continue
        if a in ("--model", "--out", "--camera", "--object", "--clip"):
            out[a[2:]] = argv[i + 1]; i += 2; continue
        if a in ("--yaw", "--pitch", "--perspective"):
            out[a[2:]] = float(argv[i + 1]); i += 2; continue
        if a == "--frame":
            out["frame"] = int(argv[i + 1]); i += 2; continue
        raise SystemExit(f"render_likeness: unknown argument {a}")
    for need in ("model", "out"):
        if not out.get(need):
            raise SystemExit("usage: render_likeness.py -- --model MODEL --out RENDER.png [--size W H] [--yaw DEG] [--pitch DEG] [--camera NAME] [--perspective MM] [--clip NAME] [--frame N] [--object NAME]")
    return out


def load(model):
    model = os.path.abspath(model)
    if not os.path.exists(model):
        raise SystemExit(f"render_likeness: {model} does not exist")
    ext = os.path.splitext(model)[1].lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=model)
        return model
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=model)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=model)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=model)
    else:
        raise SystemExit(f"render_likeness: cannot open {ext} files")
    return model


def pose(clip):
    """Puts every armature into the named action, so the model stands in the pose the reference shows."""
    act = bpy.data.actions.get(clip)
    if act is None:
        names = ", ".join(sorted(a.name for a in bpy.data.actions)[:40])
        raise SystemExit(f"render_likeness: no action named {clip}; the model has: {names}")
    rigs = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if not rigs:
        raise SystemExit("render_likeness: --clip needs an armature")
    for rig in rigs:
        rig.animation_data_create()
        rig.animation_data.action = act
        slots = getattr(act, "slots", None)
        if slots and hasattr(rig.animation_data, "action_slot"):
            rig.animation_data.action_slot = slots[0]


def character(name):
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH" and o.visible_get()]
    if name:
        root = bpy.context.scene.objects.get(name)
        if root is None:
            raise SystemExit(f"render_likeness: no object named {name}")
        keep = {root} | set(root.children_recursive)
        meshes = [o for o in meshes if o in keep]
    if not meshes:
        raise SystemExit("render_likeness: the scene has no visible mesh")
    return meshes


def bounds(meshes):
    deps = bpy.context.evaluated_depsgraph_get()
    pts = []
    for o in meshes:
        ev = o.evaluated_get(deps)
        mesh = ev.to_mesh()
        pts += [ev.matrix_world @ v.co for v in mesh.vertices]
        ev.to_mesh_clear()
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi, pts


def place_camera(scene, opt, lo, hi, pts):
    if opt["camera"]:
        cam = scene.objects.get(opt["camera"])
        if cam is None or cam.type != "CAMERA":
            raise SystemExit(f"render_likeness: no camera named {opt['camera']}")
        scene.camera = cam
        return cam
    centre = (lo + hi) / 2
    yaw, pitch = math.radians(opt["yaw"]), math.radians(opt["pitch"])
    # front is -Y in Blender; positive yaw walks towards +X, the character's left
    direction = Vector((math.sin(yaw) * math.cos(pitch), -math.cos(yaw) * math.cos(pitch), math.sin(pitch)))
    size = (hi - lo).length
    data = bpy.data.cameras.new("LikenessCamera")
    cam = bpy.data.objects.new("LikenessCamera", data)
    scene.collection.objects.link(cam)
    cam.location = centre + direction * size * 3
    cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    bpy.context.view_layer.update()
    inv = cam.matrix_world.inverted()
    local = [inv @ p for p in pts]
    w, h = opt["size"]
    if opt["perspective"]:
        data.type = "PERSP"
        data.lens = opt["perspective"]
        # back off until every point is inside the frame with 6% margin
        for _ in range(200):
            bpy.context.view_layer.update()
            from bpy_extras.object_utils import world_to_camera_view
            uv = [world_to_camera_view(scene, cam, p) for p in pts]
            if all(0.03 < c.x < 0.97 and 0.03 < c.y < 0.97 for c in uv):
                break
            cam.location += direction * size * 0.1
    else:
        data.type = "ORTHO"
        span_x = max(p.x for p in local) - min(p.x for p in local)
        span_y = max(p.y for p in local) - min(p.y for p in local)
        mid = Vector(((max(p.x for p in local) + min(p.x for p in local)) / 2, (max(p.y for p in local) + min(p.y for p in local)) / 2, 0))
        cam.location = cam.matrix_world @ mid
        # the orthographic scale spans the longer side of the picture
        data.ortho_scale = (max(span_x, span_y * w / h) if w >= h else max(span_y, span_x * h / w)) * 1.12
    data.clip_end = size * 20
    scene.camera = cam
    return cam


def light_if_dark(scene, cam):
    if any(o.type == "LIGHT" for o in scene.objects):
        return False
    sun_data = bpy.data.lights.new("LikenessKey", "SUN")
    sun_data.energy = 3.0
    sun = bpy.data.objects.new("LikenessKey", sun_data)
    scene.collection.objects.link(sun)
    sun.rotation_euler = cam.rotation_euler
    sun.rotation_euler.x -= math.radians(25)
    sun.rotation_euler.z += math.radians(20)
    if scene.world is None:
        scene.world = bpy.data.worlds.new("LikenessWorld")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (1, 1, 1, 1)
        bg.inputs[1].default_value = 0.6
    return True


def render(scene, opt):
    for engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = opt["size"]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1
    out = os.path.abspath(opt["out"])
    os.makedirs(os.path.dirname(out), exist_ok=True)
    scene.render.filepath = out
    bpy.ops.render.render(write_still=True)
    return out


def main():
    opt = args()
    model = load(opt["model"])
    scene = bpy.context.scene
    if opt["clip"]:
        pose(opt["clip"])
    if opt["frame"] is not None:
        scene.frame_set(opt["frame"])
    meshes = character(opt["object"])
    lo, hi, pts = bounds(meshes)
    cam = place_camera(scene, opt, lo, hi, pts)
    added_light = light_if_dark(scene, cam)
    out = render(scene, opt)
    with open(model, "rb") as f:
        digest = hashlib.sha256(f.read()).hexdigest()
    side = {
        "tool": "render_likeness.py", "model": model, "sha256": digest, "blender": bpy.app.version_string,
        "view": {"yaw": opt["yaw"], "pitch": opt["pitch"], "camera": opt["camera"], "perspective": opt["perspective"], "clip": opt["clip"], "frame": opt["frame"]},
        "size": opt["size"], "addedLight": added_light, "meshes": len(meshes),
    }
    with open(os.path.splitext(out)[0] + ".json", "w", encoding="utf-8") as f:
        json.dump(side, f, indent=2)
    print(f"RENDER {out} model={os.path.basename(model)} sha256={digest[:16]} meshes={len(meshes)}")


main()
