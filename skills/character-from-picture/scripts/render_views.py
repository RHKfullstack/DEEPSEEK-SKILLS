"""Films the character being built from the four sides of its turnaround sheet (front, left, right, back), each on the
same canvas as the sheet (the same height, the feet on the same line), in the look of the owner's picture: "look"
says which. It also films a part picture of each view, every part in its own flat colour, so check-part.mjs knows
which pixel is the head, the hair or a boot. The model is never changed; it is opened, filmed and closed.

  blender --background --factory-startup --python-exit-code 1 --python render_views.py -- CHARACTER.json --out DIR
          [--root DIR]

CHARACTER.json (paths count from --root, the project folder; the default is the folder Blender was started in):

  {
    "id": "mochi",
    "model": "models/mochi.blend",                     a .blend: every mesh in the collection of one part
    "turnaround": "refs/mochi/turnaround/turnaround.json",
    "parts": "refs/mochi/parts/parts-map.json",
    "pose": { "clip": null, "frame": 0 },               the pose of the sheet; null keeps the model as it stands
    "look": "toon", "outline": 2, "ink": "#1d2433", "light": [0.78, 0.5],
    "exports": ["models/mochi.glb"]
  }

  look     toon     a drawn picture with a lit and a shadow tone: flat cel colour, two tones (the default)
           flat     a drawn picture with no shading at all: each colour as it is
           painted  a painted or real-looking picture: the model's own materials, lit
           Never a clay or grey look: that is a check of form, never the character.
  outline  the ink line in pixels on the canvas, 0 for none; ink is its colour, taken from the picture's lines
  light    the shadow tone (share of the lit colour) and where it starts, for toon

Writes DIR/<view>.png, DIR/<view>.parts.png and DIR/views.json. Exit 1 on any error (with --python-exit-code 1).
"""
import hashlib
import json
import math
import os
import struct
import sys
import zlib

import bpy
import numpy as np
from mathutils import Vector

CANVAS = {"width": 768, "height": 640, "body": 576, "feet": 608}
VIEWS = {"front": 0, "left": 90, "right": -90, "back": 180}
FAIL = "render_views"


def die(msg):
    raise SystemExit(f"{FAIL}: {msg}")


def options():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not argv or argv[0].startswith("--"):
        die("usage: render_views.py -- CHARACTER.json --out DIR [--root DIR]")
    out = {"spec": argv[0], "root": os.getcwd(), "out": None}
    i = 1
    while i < len(argv):
        if argv[i] in ("--root", "--out") and i + 1 < len(argv):
            out[argv[i][2:]] = argv[i + 1]
            i += 2
            continue
        die(f"unknown argument {argv[i]}")
    if not out["out"]:
        die("--out DIR is needed: one folder per round, for example .work/character/<id>/round-03")
    return out


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def srgb_to_linear(h):
    h = h.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in srgb)


def part_of(obj, owners):
    """The part whose collections hold this object (directly or through a parent collection)."""
    found = set()
    for col in obj.users_collection:
        stack = [col]
        seen = set()
        while stack:
            c = stack.pop()
            if c.name in seen:
                continue
            seen.add(c.name)
            if c.name in owners:
                found.add(owners[c.name])
            for parent in bpy.data.collections:
                if c.name in parent.children:
                    stack.append(parent)
    return found


def toon(mat, shadow, cut):
    mat.use_nodes = True
    nt = mat.node_tree
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None) or next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    if out is None:
        out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
    source, value = None, (0.8, 0.8, 0.8, 1.0)
    if bsdf is not None:
        base = bsdf.inputs["Base Color"]
        if base.is_linked:
            source = base.links[0].from_socket
        else:
            value = tuple(base.default_value)
    else:
        emit = next((n for n in nt.nodes if n.type == "EMISSION"), None)
        if emit is not None:
            value = tuple(emit.inputs["Color"].default_value)
    diffuse = nt.nodes.new("ShaderNodeBsdfDiffuse")
    diffuse.inputs["Color"].default_value = (1, 1, 1, 1)
    to_rgb = nt.nodes.new("ShaderNodeShaderToRGB")
    nt.links.new(diffuse.outputs[0], to_rgb.inputs[0])
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.color_ramp.interpolation = "CONSTANT"
    ramp.color_ramp.elements[0].position = 0.0
    ramp.color_ramp.elements[0].color = (shadow, shadow, shadow, 1)
    ramp.color_ramp.elements[1].position = cut
    ramp.color_ramp.elements[1].color = (1, 1, 1, 1)
    nt.links.new(to_rgb.outputs["Color"], ramp.inputs["Fac"])
    times_ = nt.nodes.new("ShaderNodeVectorMath")
    times_.operation = "MULTIPLY"
    nt.links.new(ramp.outputs["Color"], times_.inputs[0])
    if source is not None:
        nt.links.new(source, times_.inputs[1])
    else:
        times_.inputs[1].default_value = value[:3]
    glow = nt.nodes.new("ShaderNodeEmission")
    glow.inputs["Strength"].default_value = 1.0
    nt.links.new(times_.outputs[0], glow.inputs["Color"])
    nt.links.new(glow.outputs[0], out.inputs["Surface"])


def ink_material(hexstr):
    ink = bpy.data.materials.new("ViewsInk")
    ink.use_nodes = True
    nt = ink.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    glow = nt.nodes.new("ShaderNodeEmission")
    glow.inputs["Color"].default_value = srgb_to_linear(hexstr) + (1.0,)
    clear = nt.nodes.new("ShaderNodeBsdfTransparent")
    side = nt.nodes.new("ShaderNodeNewGeometry")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(side.outputs["Backfacing"], mix.inputs[0])
    nt.links.new(clear.outputs[0], mix.inputs[1])
    nt.links.new(glow.outputs[0], mix.inputs[2])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    ink.use_backface_culling = False
    return ink


def outline(meshes, ink, thickness):
    lines = []
    for o in meshes:
        line = o.copy()
        line.name = f"{o.name}.ink"
        for c in o.users_collection:
            c.objects.link(line)
        if not line.material_slots:
            line.data = o.data.copy()
            line.data.materials.append(ink)
        for slot in line.material_slots:
            slot.link = "OBJECT"
            slot.material = ink
        weld = line.modifiers.new("ViewsWeld", "WELD")
        weld.merge_threshold = 0.0005
        grow = line.modifiers.new("ViewsGrow", "DISPLACE")
        grow.direction = "NORMAL"
        grow.mid_level = 0.0
        grow.strength = thickness
        if hasattr(line, "visible_shadow"):
            line.visible_shadow = False
        lines.append((line, o))
    return lines


def points(meshes):
    deps = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in meshes:
        ev = o.evaluated_get(deps)
        m = ev.to_mesh()
        co = np.empty(len(m.vertices) * 3, np.float32)
        m.vertices.foreach_get("co", co)
        mw = np.array(ev.matrix_world, np.float32)
        out.append(co.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3])
        ev.to_mesh_clear()
    return np.concatenate(out)


def basis(yaw):
    y = math.radians(yaw)
    d = Vector((math.sin(y), -math.cos(y), 0.0))
    r = (-d).cross(Vector((0, 0, 1))).normalized()
    return d, r, Vector((0, 0, 1))


def eevee(scene):
    for engine in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = engine
            break
        except TypeError:
            continue
    try:
        scene.eevee.taa_render_samples = 16
    except AttributeError:
        pass


def film(scene):
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = CANVAS["width"], CANVAS["height"]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1


def read_png(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return (px.reshape(h, w, 4)[::-1] * 255 + 0.5).clip(0, 255).astype(np.uint8)


def write_png(path, rgba, text):
    h, w = rgba.shape[:2]
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(h))
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    body = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    for k, v in text.items():
        body += chunk(b"tEXt", k.encode("latin-1") + b"\x00" + v.encode("latin-1", "replace"))
    body += chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(body)


def main():
    opt = options()
    root = os.path.abspath(opt["root"])
    at = lambda p: p if os.path.isabs(p) else os.path.join(root, p)
    with open(at(opt["spec"]), encoding="utf-8") as f:
        spec = json.load(f)
    for key in ("id", "model", "turnaround", "parts"):
        if not spec.get(key):
            die(f"{opt['spec']} has no {key}")
    model = at(spec["model"])
    if not model.lower().endswith(".blend") or not os.path.exists(model):
        die(f"the model {spec['model']} must be the .blend the character is built in (its collections are its parts)")
    with open(at(spec["parts"]), encoding="utf-8") as f:
        pmap = json.load(f)
    if pmap.get("tool") != "part-map.mjs":
        die(f"{spec['parts']} was not written by part-map.mjs")
    owners, colours = {}, {}
    for p in pmap["list"]:
        colours[p["id"]] = p["colour"]
        for c in p["collections"]:
            owners[c] = p["id"]
    blend_sha = sha(model)
    bpy.ops.wm.open_mainfile(filepath=model)
    scene = bpy.context.scene
    missing = [c for c in owners if c not in bpy.data.collections]
    if missing:
        die(f"the model has no collection {', '.join(missing)}; every part of parts.json is built in its own collection")
    for o in scene.objects:
        if o.type == "LIGHT":
            o.hide_render = True
    meshes = [o for o in scene.objects if o.type == "MESH" and not o.hide_render and o.visible_get()]
    if not meshes:
        die("the model shows nothing")
    part = {}
    for o in meshes:
        found = part_of(o, owners)
        if len(found) != 1:
            where = "no part" if not found else "two parts (" + ", ".join(sorted(found)) + ")"
            die(f"mesh {o.name} is in {where}: put every mesh of the model in the collection of exactly one part, the blockout too")
        part[o.name] = found.pop()

    pose = spec.get("pose") or {}
    rigs = [o for o in scene.objects if o.type == "ARMATURE"]
    if pose.get("clip"):
        act = bpy.data.actions.get(pose["clip"])
        if act is None or not rigs:
            die(f"pose clip {pose['clip']} not found on an armature of the model")
        rigs[0].animation_data_create()
        for track in rigs[0].animation_data.nla_tracks:
            track.mute = True
        rigs[0].animation_data.action = act
        slots = getattr(act, "slots", None)
        if slots and hasattr(rigs[0].animation_data, "action_slot"):
            rigs[0].animation_data.action_slot = slots[0]
    scene.frame_set(int(pose.get("frame", scene.frame_current)))
    bpy.context.view_layer.update()

    pts = points(meshes)
    zmin, zmax = float(pts[:, 2].min()), float(pts[:, 2].max())
    if zmax - zmin < 1e-6:
        die("the model has no height")
    # the drawn character, ink line included, stands CANVAS["body"] pixels tall with its feet on CANVAS["feet"]
    line_px = max(0.0, float(spec.get("outline", 2)))
    s = (CANVAS["body"] - 2 * line_px) / (zmax - zmin)                    # pixels per Blender unit
    mid_z = zmin + (CANVAS["feet"] - line_px - CANVAS["height"] / 2) / s  # the canvas middle row, in Blender height

    out_dir = at(opt["out"])
    os.makedirs(out_dir, exist_ok=True)
    film(scene)
    shadow, cut = spec.get("light", [0.78, 0.5])
    look = spec.get("look", "toon")
    if look not in ("toon", "flat", "painted"):
        die(f"look must be toon, flat or painted, not {look!r}: the look of the owner's picture, never clay")
    done = set()
    for o in meshes:
        for slot in o.material_slots:
            if look != "painted" and slot.material is not None and slot.material.name not in done:
                toon(slot.material, 1.0 if look == "flat" or slot.material.get("sheet_paint") else shadow, cut)
                done.add(slot.material.name)
    thickness = line_px / s
    lines = outline(meshes, ink_material(spec.get("ink", "#1d2433")), thickness) if thickness > 0 else []
    if scene.world is None:
        scene.world = bpy.data.worlds.new("ViewsWorld")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (1, 1, 1, 1)
        bg.inputs[1].default_value = 0.35 if look == "painted" else 0.0
    sun_data = bpy.data.lights.new("ViewsSun", "SUN")
    sun_data.energy = 2.2 if look == "painted" else 4.0
    sun = bpy.data.objects.new("ViewsSun", sun_data)
    scene.collection.objects.link(sun)
    cam_data = bpy.data.cameras.new("ViewsCamera")
    cam_data.type = "ORTHO"
    cam_data.ortho_scale = max(CANVAS["width"], CANVAS["height"]) / s
    cam_data.sensor_fit = "AUTO"
    depth = float(np.abs(pts).max()) + 1.0
    cam_data.clip_start = 0.01
    cam_data.clip_end = depth * 40 + 100
    cam = bpy.data.objects.new("ViewsCamera", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam

    # the part picture: Workbench, flat, each object in its part's colour, no smoothing at the edges
    for o in meshes:
        o.color = srgb_to_linear(colours[part[o.name]]) + (1.0,)
    for line, o in lines:
        line.color = o.color

    record = {}
    for view, yaw in VIEWS.items():
        d, r, u = basis(yaw)
        across = pts @ np.array(r, np.float32)
        mid_r = float((across.min() + across.max()) / 2)
        cam.location = r * mid_r + Vector((0, 0, mid_z)) + d * (depth * 10 + 10)
        cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        come = (d * 0.75 + u * 0.8 - r * 0.45).normalized()
        sun.rotation_euler = (-come).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()

        eevee(scene)
        look_path = os.path.join(out_dir, f"{view}.png")
        scene.render.filepath = look_path
        bpy.ops.render.render(write_still=True)
        write_png(look_path, read_png(look_path), {"Views": f"render_views.py {spec['id']} {view}", "Model": blend_sha})

        scene.render.engine = "BLENDER_WORKBENCH"
        shading = scene.display.shading
        shading.light = "FLAT"
        shading.color_type = "OBJECT"
        shading.show_object_outline = False
        shading.show_cavity = False
        shading.show_shadows = False
        shading.show_specular_highlight = False
        try:
            scene.display.render_aa = "OFF"
        except (AttributeError, TypeError):
            pass
        parts_path = os.path.join(out_dir, f"{view}.parts.png")
        scene.render.filepath = parts_path
        bpy.ops.render.render(write_still=True)
        write_png(parts_path, read_png(parts_path), {"Views": f"render_views.py parts {spec['id']} {view}", "Model": blend_sha})
        record[view] = {"file": f"{view}.png", "sha256": sha(look_path), "parts": f"{view}.parts.png", "partsSha256": sha(parts_path), "yaw": yaw,
                        "right": [round(c, 6) for c in r], "midAcross": mid_r}

    # how each part was made: its vertices as rendered, and whether hull.py built it from the sheet
    dg = bpy.context.evaluated_depsgraph_get()
    build = {p["id"]: {"verts": 0, "fromSheet": False} for p in pmap["list"]}
    for o in meshes:
        ev = o.evaluated_get(dg)
        build[part[o.name]]["verts"] += len(ev.data.vertices)
        if "sheet_view" in o.data.attributes:
            build[part[o.name]]["fromSheet"] = True

    report = {
        "tool": "render_views.py", "id": spec["id"], "model": spec["model"], "blendSha256": blend_sha,
        "turnaroundSha256": sha(at(spec["turnaround"])), "partsSha256": sha(at(spec["parts"])),
        "look": look, "canvas": CANVAS, "pixelsPerUnit": s, "height": zmax - zmin, "zmin": zmin, "outlinePx": line_px, "pose": pose,
        "parts": {p["id"]: p["colour"] for p in pmap["list"]}, "meshes": {k: v for k, v in sorted(part.items())}, "build": build, "views": record,
    }
    with open(os.path.join(out_dir, "views.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    print(f"VIEWS {out_dir} model={os.path.basename(model)} sha256={blend_sha[:16]} meshes={len(meshes)} height={zmax - zmin:.3f}")


main()
