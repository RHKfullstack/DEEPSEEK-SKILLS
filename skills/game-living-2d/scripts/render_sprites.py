"""Renders a Blender character into the sprite sheet of a 2D game: every clip it needs (stand, walk, blow, skills, hurt,
fall, poses for the story), seen from the side, cel-shaded with an ink outline, on a transparent film. The model is the
one built in Blender after the owner's picture; this only films it, so every frame is that character.

  blender --background --factory-startup --python-exit-code 1 --python render_sprites.py -- SPEC.json [--root DIR]
          [--out public/sprites] [--likeness OUT.png]

SPEC.json (paths count from --root, which is the folder Blender was started in when it is left out):

  {
    "id": "char_knight",                                   the asset id in the inventory
    "model": "models/knight.blend",                        what Blender built; .blend, .glb, .gltf or .fbx
    "reference": "art/refs/knight.png",                    the owner's picture of this character
    "reference_given": "what the owner said when they gave it",
    "height": 220,                                         pixels from the feet to the top of the head, standing
    "fps": 12,  "faces": "right",  "outline": 3,  "ink": "#1c1410",
    "light": [0.62, 0.5],                                  how bright the shadow side stays, where light turns to shadow
    "hide": ["2H_Sword"],                                  meshes of the model that are not worn
    "attack": { "how": "melee" },                          melee, shot (it sends something), whip (a long reach)
    "likeness": { "clip": "Idle", "frame": 0, "yaw": 0, "pitch": 0 },   the pose and view of the owner's picture
    "clips": {
      "idle": { "clip": "Idle" },  "walk": { "clip": "Walking_A" },
      "attack": { "clip": "1H_Melee_Attack_Chop", "hit": 0.42 },        hit: second the blow lands; left out, the farthest reach
      "hurt": { "clip": "Hit_A" },  "fall": { "clip": "Death_A" },  "win": { "clip": "Cheer" },
      "skill:whirl": { "clip": "2H_Melee_Attack_Spin" },                 skills, one each
      "pose:kneel": { "clip": "Sit_Floor_Pose" }                         still poses for the story
    }
  }

Writes OUT/<id>.png (the sheet) and OUT/<id>.json (every frame, every clip, its blow and its feet).
--likeness OUT.png writes only the character in the pose and view of the owner's picture, in the same look and line,
for check-likeness.mjs; check-puppets.mjs makes that picture itself from the model that ships.
Exit 1 on any error (with --python-exit-code 1).
"""
import hashlib
import json
import math
import os
import shutil
import struct
import sys
import tempfile
import zlib

import bpy
import numpy as np
from mathutils import Vector

BASE = {"idle", "walk", "run", "win"}  # these go round; the rest play once
NEED = ["idle", "walk", "attack", "hurt", "fall"]
MAX_SHEET = 4096
FAIL = "render_sprites"


def die(msg):
    raise SystemExit(f"{FAIL}: {msg}")


def options():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not argv or argv[0].startswith("--"):
        die("usage: render_sprites.py -- SPEC.json [--root DIR] [--out DIR] [--likeness OUT.png]")
    out = {"spec": argv[0], "root": os.getcwd(), "out": "public/sprites", "likeness": None}
    i = 1
    while i < len(argv):
        if argv[i] in ("--root", "--out", "--likeness") and i + 1 < len(argv):
            out[argv[i][2:]] = argv[i + 1]
            i += 2
            continue
        die(f"unknown argument {argv[i]}")
    return out


def sha(path, n=None):
    with open(path, "rb") as f:
        h = hashlib.sha256(f.read()).hexdigest()
    return h[:n] if n else h


def load_model(path):
    if not os.path.exists(path):
        die(f"the model {path} does not exist")
    ext = os.path.splitext(path)[1].lower()
    if ext == ".blend":
        bpy.ops.wm.open_mainfile(filepath=path)
        return
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    else:
        die(f"cannot open {ext}; give a .blend, .glb, .gltf or .fbx")


def rig_of(scene):
    rigs = [o for o in scene.objects if o.type == "ARMATURE"]
    if not rigs:
        die("the model has no armature: a character for a 2D game is rigged and has its clips (game-engine-godot, Step 3)")
    return rigs[0]


def use_clip(rig, name):
    act = bpy.data.actions.get(name)
    if act is None:
        have = ", ".join(sorted(a.name for a in bpy.data.actions)[:60])
        die(f"no clip called {name}; the model has: {have}")
    rig.animation_data_create()
    for track in rig.animation_data.nla_tracks:
        track.mute = True
    rig.animation_data.action = act
    slots = getattr(act, "slots", None)
    if slots and hasattr(rig.animation_data, "action_slot"):
        rig.animation_data.action_slot = slots[0]
    return act


def meshes_of(scene, hide):
    for o in scene.objects:
        if o.name in hide:
            o.hide_render = True
            o.hide_viewport = True
    found = [o for o in scene.objects if o.type == "MESH" and not o.hide_render and o.visible_get()]
    missing = [h for h in hide if h not in scene.objects]
    if missing:
        die(f"hide names {', '.join(missing)}, which the model does not have")
    if not found:
        die("nothing of the model is left to see")
    return found


def points(meshes):
    deps = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in meshes:
        ev = o.evaluated_get(deps)
        m = ev.to_mesh()
        co = np.empty(len(m.vertices) * 3, np.float32)
        m.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        mw = np.array(ev.matrix_world, np.float32)
        out.append(co @ mw[:3, :3].T + mw[:3, 3])
        ev.to_mesh_clear()
    return np.concatenate(out)


def basis(yaw, pitch):
    """Where the camera is (d, from the character towards it), and the picture's right (r) and up (u)."""
    y, p = math.radians(yaw), math.radians(pitch)
    d = Vector((math.sin(y) * math.cos(p), -math.cos(y) * math.cos(p), math.sin(p)))
    r = (-d).cross(Vector((0, 0, 1)))
    if r.length < 1e-6:
        r = Vector((1, 0, 0))
    r.normalize()
    u = r.cross(-d).normalized()
    return d, r, u


def go_to(scene, frame):
    whole = math.floor(frame)
    scene.frame_set(int(whole), subframe=float(frame - whole))


def times(act, scene, fps, loop):
    a, b = act.frame_range
    rate = scene.render.fps / scene.render.fps_base
    span = (b - a) / rate
    if span <= 0:
        return [a]
    if loop:
        n = max(2, round(span * fps))
        return [a + (b - a) * i / n for i in range(n)]
    n = max(2, round(span * fps)) + 1
    return [a + (b - a) * i / (n - 1) for i in range(n)]


def bone_named(rig, wants, skip=("ik", "control", "roll", "heel", "pole", "slot")):
    found = []
    for b in rig.pose.bones:
        low = b.name.lower()
        if any(w in low for w in wants) and not any(s in low for s in skip):
            found.append(b)
    return found


def colour(hexstr):
    h = hexstr.lstrip("#")
    srgb = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple((c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4) for c in srgb) + (1.0,)


def toon(mat, shadow, cut):
    """Cel-shades a material: its own colour in the light, a darker step of it in shadow. The painted colour stays."""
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


def dress(scene, meshes, spec, thickness):
    shadow, cut = spec.get("light", [0.62, 0.5])
    done = set()
    for o in meshes:
        for slot in o.material_slots:
            if slot.material is not None and slot.material.name not in done:
                toon(slot.material, shadow, cut)
                done.add(slot.material.name)
    if thickness <= 0:
        return
    # The ink line is a copy of each mesh, welded shut and blown up a little, that shows only its back faces:
    # around the edge of the character and where one part lies over another. The model itself stays as built.
    ink = bpy.data.materials.new("SpriteInk")
    ink.use_nodes = True
    nt = ink.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    glow = nt.nodes.new("ShaderNodeEmission")
    glow.inputs["Color"].default_value = colour(spec.get("ink", "#1c1410"))
    clear = nt.nodes.new("ShaderNodeBsdfTransparent")
    side = nt.nodes.new("ShaderNodeNewGeometry")
    mix = nt.nodes.new("ShaderNodeMixShader")
    nt.links.new(side.outputs["Backfacing"], mix.inputs[0])
    nt.links.new(clear.outputs[0], mix.inputs[1])
    nt.links.new(glow.outputs[0], mix.inputs[2])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(mix.outputs[0], out.inputs["Surface"])
    ink.use_backface_culling = False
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
        weld = line.modifiers.new("SpriteWeld", "WELD")
        weld.merge_threshold = 0.0005
        grow = line.modifiers.new("SpriteGrow", "DISPLACE")
        grow.direction = "NORMAL"
        grow.mid_level = 0.0
        grow.strength = thickness
        if hasattr(line, "visible_shadow"):
            line.visible_shadow = False


def light(scene, d, r, u):
    for o in scene.objects:
        if o.type == "LIGHT":
            o.hide_render = True
    data = bpy.data.lights.new("SpriteSun", "SUN")
    data.energy = 4.0
    sun = bpy.data.objects.new("SpriteSun", data)
    scene.collection.objects.link(sun)
    come = (d * 0.75 + u * 0.8 - r * 0.45).normalized()
    sun.rotation_euler = (-come).to_track_quat("-Z", "Y").to_euler()
    if scene.world is None:
        scene.world = bpy.data.worlds.new("SpriteWorld")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[1].default_value = 0.0


def film(scene, w, h):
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
    scene.render.film_transparent = True
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0
    scene.view_settings.gamma = 1


def camera(scene, d, r, u, mid_r, mid_u, depth, w, h, s):
    data = bpy.data.cameras.new("SpriteCamera")
    data.type = "ORTHO"
    data.ortho_scale = max(w, h) / s
    data.sensor_fit = "AUTO"
    data.clip_start = 0.01
    data.clip_end = depth * 40 + 100
    cam = bpy.data.objects.new("SpriteCamera", data)
    scene.collection.objects.link(cam)
    cam.location = r * mid_r + u * mid_u + d * (depth * 10 + 10)
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam
    return cam


def shoot(scene, path):
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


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


def soft(w, h, rgb, most):
    yy, xx = np.mgrid[0:h, 0:w]
    k = ((xx + 0.5 - w / 2) / (w / 2)) ** 2 + ((yy + 0.5 - h / 2) / (h / 2)) ** 2
    a = (np.clip(1 - k, 0, 1) ** 1.5 * most * 255).astype(np.uint8)
    out = np.zeros((h, w, 4), np.uint8)
    out[..., :3] = rgb
    out[..., 3] = a
    return out


def main():
    opt = options()
    root = os.path.abspath(opt["root"])
    at = lambda p: p if os.path.isabs(p) else os.path.join(root, p)
    spec_path = at(opt["spec"])
    if not os.path.exists(spec_path):
        die(f"{spec_path} does not exist")
    with open(spec_path, encoding="utf-8") as f:
        spec = json.load(f)
    for key in ("id", "model", "clips"):
        if not spec.get(key):
            die(f"the spec has no {key}")
    model = at(spec["model"])
    load_model(model)
    scene = bpy.context.scene
    rig = rig_of(scene)
    meshes = meshes_of(scene, set(spec.get("hide", [])))
    clips = spec["clips"]
    lack = [n for n in NEED if n not in clips]
    if lack:
        die(f"clips has no {', '.join(lack)}: a 2D character stands, walks, strikes, gets hurt and falls")
    height = float(spec.get("height", 220))
    fps = float(spec.get("fps", 12))
    outline = float(spec.get("outline", 3))

    # Its size: the standing height in the first frame of idle sets how many pixels a metre is.
    use_clip(rig, clips["idle"]["clip"])
    go_to(scene, bpy.data.actions[clips["idle"]["clip"]].frame_range[0])
    rest = points(meshes)
    tall = float(rest[:, 2].max() - rest[:, 2].min())
    if tall <= 1e-6:
        die("the model has no height")
    s = height / tall
    ink = outline / s
    origin = rig.matrix_world.translation.copy()

    if opt["likeness"]:
        look = spec.get("likeness", {})
        d, r, u = basis(float(look.get("yaw", 0)), float(look.get("pitch", 0)))
        act = use_clip(rig, look.get("clip", clips["idle"]["clip"]))
        go_to(scene, act.frame_range[0] + float(look.get("frame", 0)))
        pts = points(meshes)
        pr, pu = pts @ np.array(r), pts @ np.array(u)
        w, h = look.get("size", [900, 1200])
        k = min(w / ((pr.max() - pr.min()) * 1.12), h / ((pu.max() - pu.min()) * 1.12))
        dress(scene, meshes, spec, ink)
        light(scene, d, r, u)
        film(scene, w, h)
        depth = float(np.abs(pts).max())
        camera(scene, d, r, u, float(pr.max() + pr.min()) / 2, float(pu.max() + pu.min()) / 2, depth, w, h, k)
        out = os.path.abspath(opt["likeness"])
        os.makedirs(os.path.dirname(out), exist_ok=True)
        shoot(scene, out)
        side = {"tool": "render_sprites.py", "id": spec["id"], "model": model, "sha256": sha(model), "blender": bpy.app.version_string, "view": look, "outline": outline}
        with open(os.path.splitext(out)[0] + ".json", "w", encoding="utf-8") as f:
            json.dump(side, f, indent=2)
        print(f"LIKENESS {out} id={spec['id']}")
        return

    # Every frame of every clip, measured before anything is drawn, so all frames share one size and one ground.
    faces = spec.get("faces", "right")
    d, r, u = basis(-90.0 if faces == "right" else 90.0, 0.0)
    rv, uv = np.array(r), np.array(u)
    hand = bone_named(rig, ("hand",))
    feet = bone_named(rig, ("foot", "toe"))
    plan, lo_r, hi_r, lo_u, hi_u = [], 1e9, -1e9, 1e9, -1e9
    a_r, a_u = float(origin @ r), float(origin @ u)
    for role, c in clips.items():
        act = use_clip(rig, c["clip"])
        loop = c.get("loop", role in BASE)
        ts = [act.frame_range[0]] if role.startswith("pose:") else times(act, scene, fps, loop)
        for t in ts:
            go_to(scene, t)
            pts = points(meshes)
            pr, pu = pts @ rv, pts @ uv
            lo_r, hi_r, lo_u, hi_u = min(lo_r, pr.min()), max(hi_r, pr.max()), min(lo_u, pu.min()), max(hi_u, pu.max())
            hand_at = []
            for b in hand:
                p = rig.matrix_world @ b.head
                hand_at.append([round(float((p @ r - a_r) * s), 2), round(float(-(p @ u - a_u) * s), 2)])
            foot_r = [float((rig.matrix_world @ f.head) @ r) for f in feet]
            plan.append({"role": role, "t": t, "reach": float(pr.max()), "wide": float(pr.max() - pr.min()), "low": float(pu.min()), "top": float(pu.max()), "hand": hand_at, "feet": foot_r})
    lo_r, hi_r, lo_u, hi_u = float(lo_r), float(hi_r), float(lo_u), float(hi_u)
    margin = int(math.ceil(outline)) + 4
    W = int(math.ceil((hi_r - lo_r) * s)) + 2 * margin
    H = int(math.ceil((hi_u - lo_u) * s)) + 2 * margin
    W, H = W + W % 2, H + H % 2
    mid_r, mid_u = (hi_r + lo_r) / 2, (hi_u + lo_u) / 2
    ax = (a_r - (mid_r - W / (2 * s))) * s
    ay = ((mid_u + H / (2 * s)) - a_u) * s

    n = len(plan)
    cols = max(1, min(n, int(math.ceil(math.sqrt(n * H / W))), (MAX_SHEET - 4) // (W + 2)))
    rows = int(math.ceil(n / cols)) + 1  # the last row holds the shadow and the trail
    SW, SH = cols * (W + 2) + 2, rows * (H + 2) + 2
    if SW > MAX_SHEET or SH > MAX_SHEET:
        die(f"{n} frames of {W}x{H} do not fit in {MAX_SHEET}x{MAX_SHEET}: lower height ({height:g}) or fps ({fps:g}), or drop a clip")

    dress(scene, meshes, spec, ink)
    light(scene, d, r, u)
    film(scene, W, H)
    camera(scene, d, r, u, mid_r, mid_u, float(max(abs(lo_r), abs(hi_r), abs(lo_u), abs(hi_u))), W, H, s)
    sheet = np.zeros((SH, SW, 4), np.uint8)
    frames = []
    tmp = tempfile.mkdtemp(prefix="sprites-")
    try:
        last_role = None
        for i, f in enumerate(plan):
            if f["role"] != last_role:
                use_clip(rig, clips[f["role"]]["clip"])
                last_role = f["role"]
            go_to(scene, f["t"])
            path = os.path.join(tmp, f"f{i:04d}.png")
            shoot(scene, path)
            img = read_png(path)
            x, y = 2 + (i % cols) * (W + 2), 2 + (i // cols) * (H + 2)
            sheet[y:y + H, x:x + W] = img
            frames.append([x, y, W, H])
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    y_last = 2 + (rows - 1) * (H + 2)
    sw, sh = min(W - 4, 128), max(8, min(H // 4, 32))
    sheet[y_last:y_last + sh, 2:2 + sw] = soft(sw, sh, (0, 0, 0), 0.4)
    sheet[y_last:y_last + sh, 4 + sw:4 + 2 * sw] = soft(sw, sh, (255, 255, 255), 0.9)

    anims = {}
    for role, c in clips.items():
        idx = [i for i, f in enumerate(plan) if f["role"] == role]
        loop = c.get("loop", role in BASE)
        a = {"clip": c["clip"], "frames": idx, "fps": fps, "loop": bool(loop)}
        if role == "attack" or role.startswith("skill"):
            if "hit" in c:
                k = min(len(idx) - 1, max(0, round(float(c["hit"]) * fps)))
            else:
                reach = [plan[i]["reach"] for i in idx]
                k = int(np.argmax(reach))
            a["hit"] = k
            a["hand"] = max(plan[idx[k]]["hand"], key=lambda h: h[0]) if plan[idx[k]]["hand"] else None  # the hand that is most forward strikes
        if role == "walk" or role == "run":
            spans = [max(plan[i]["feet"][j] for i in idx) - min(plan[i]["feet"][j] for i in idx) for j in range(len(feet))] if feet else []
            secs = len(idx) / fps
            a["pace"] = float(c.get("pace", (2 * max(spans) * s / secs) if spans else height * 0.42))
        anims[role] = a
    lift = [round(max(0.0, (f["low"] - a_u) * s), 2) for f in plan]
    top = [round((f["top"] - a_u) * s, 2) for f in plan]
    appear = anims.get("appear")
    if appear:
        up = [lift[i] for i in appear["frames"]]
        k = next((j for j in range(1, len(up)) if up[j - 1] > 2 and up[j] <= 2), None)
        appear["land"] = k

    out_dir = at(opt["out"])
    os.makedirs(out_dir, exist_ok=True)
    png = os.path.join(out_dir, f"{spec['id']}.png")
    write_png(png, sheet, {"Software": "render_sprites.py", "Sprites": spec["id"]})
    standing = anims["idle"]["frames"][0]
    data = {
        "tool": "render_sprites.py", "version": 1, "id": spec["id"],
        "spec": os.path.relpath(spec_path, root).replace("\\", "/"), "model": os.path.relpath(model, root).replace("\\", "/"),
        "sha": sha(model, 16), "png": sha(png, 16), "blender": bpy.app.version_string,
        "reference": spec.get("reference"), "faces": "right", "fps": fps, "outline": outline,
        "size": [round(plan[standing]["wide"] * s, 2), round(height)], "frame": [W, H], "anchor": [round(ax, 2), round(ay, 2)], "scale": round(s, 4),
        "sheet": [SW, SH], "frames": frames, "shade": [2, y_last, sw, sh], "trail": [4 + sw, y_last, sw, sh],
        "lift": lift, "top": top, "standing": standing, "attack": spec.get("attack", {"how": "melee"}), "anims": anims,
    }
    with open(os.path.join(out_dir, f"{spec['id']}.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, indent=1)
    print(f"SPRITES {png} id={spec['id']} frames={n} frame={W}x{H} sheet={SW}x{SH} clips={len(anims)}")


main()
