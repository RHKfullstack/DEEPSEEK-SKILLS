"""Films a character that passed check-character.mjs for a video or a turntable, in the very look it was judged in:
the same flat cel colour, shadow tone and ink line as render_views.py, never the model's raw materials under studio
lights. A video shows the character the owner said yes to; a plastic or clay render of it is another character.

  blender --background --factory-startup --python-exit-code 1 --python film.py -- CHARACTER.json --out DIR
          [--root DIR] [--report REPORT] [--clip NAME] [--frames A-B] [--orbit DEGREES] [--yaw DEGREES]
          [--size WxH] [--fill SHARE] [--background HEX]

  CHARACTER.json  the character file check-character.mjs passed (its look, outline, ink and light are used as they are)
  --report        default .work/character/<id>/character-report.json; it must say pass, for this very .blend
  --clip          an action of the model's armature to play, such as its walk; none keeps the pose it stands in
  --frames        the frames to film, such as 1-48; default the clip's range, or 1-60 without a clip
  --orbit         degrees the camera turns around the character over the frames (360 for a turntable); default 0
  --yaw           where the camera starts: 0 front, 90 the character's left, -90 its right, 180 the back; default 0
  --size          the frame size; default 1920x1080
  --fill          the share of the frame height the character stands in; default 0.8
  --background    a flat colour behind the character, such as #f4efe6; default transparent

Writes DIR/frame_0001.png ... and DIR/film.json, which `check-character.mjs --verify ... --film DIR/film.json` and the
motion-and-video gate read. The camera is orthographic, like the sheet, and follows the character when it walks.
Exit 1 when the report does not pass or is of another model (with --python-exit-code 1).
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

BODY = 576  # the canvas height of the body the outline width is measured on (render_views.py)
FAIL = "film"


def die(msg):
    print(f"FILM REFUSED {msg}")
    sys.exit(1)


def options():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if not argv or argv[0].startswith("--"):
        die("usage: film.py -- CHARACTER.json --out DIR [--report FILE] [--clip NAME] [--frames A-B] [--orbit DEG] ...")
    o = {"spec": argv[0], "root": os.getcwd(), "out": None, "report": None, "clip": None, "frames": None, "orbit": "0",
         "yaw": "0", "size": "1920x1080", "fill": "0.8", "background": None}
    i = 1
    while i < len(argv):
        key = argv[i][2:] if argv[i].startswith("--") else None
        if key in o and key != "spec" and i + 1 < len(argv):
            o[key] = argv[i + 1]
            i += 2
            continue
        die(f"unknown argument {argv[i]}")
    if not o["out"]:
        die("--out DIR is needed")
    return o


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def srgb_to_linear(h):
    h = h.lstrip("#")
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c)


def write_png(path, rgba, text):
    h, w = rgba.shape[:2]
    raw = b"".join(b"\x00" + rgba[y].tobytes() for y in range(h))
    chunk = lambda kind, data: struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    body = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0))
    for k, v in text.items():
        body += chunk(b"tEXt", k.encode("latin-1") + b"\x00" + v.encode("latin-1", "replace"))
    body += chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(body)


def read_png(path):
    img = bpy.data.images.load(path, check_existing=False)
    w, h = img.size
    px = np.empty(w * h * 4, np.float32)
    img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return (px.reshape(h, w, 4)[::-1] * 255 + 0.5).clip(0, 255).astype(np.uint8)


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    sys.path.insert(0, here)
    o = options()
    root = os.path.abspath(o["root"])
    at = lambda p: p if os.path.isabs(p) else os.path.join(root, p)
    with open(at(o["spec"]), encoding="utf-8") as f:
        spec = json.load(f)
    cid = spec.get("id") or die(f"{o['spec']} has no id")
    model = at(spec.get("model") or die(f"{o['spec']} has no model"))
    if not model.lower().endswith(".blend") or not os.path.exists(model):
        die(f"the model {spec.get('model')} must be the .blend that passed")
    report_path = at(o["report"] or os.path.join(spec.get("work") or os.path.join(".work", "character", cid), "character-report.json"))
    if not os.path.exists(report_path):
        die(f"{report_path} does not exist: the character never passed check-character.mjs; a video never shows it before CHARACTER PASS")
    with open(report_path, encoding="utf-8") as f:
        report = json.load(f)
    if report.get("tool") != "check-character.mjs" or not report.get("pass"):
        die(f"{report_path} does not say CHARACTER PASS: finish the character first")
    blend_sha = sha(model)
    if blend_sha != report.get("blendSha256"):
        die(f"{spec['model']} changed after it passed (or is another file): run check-character.mjs again before filming it")
    look = spec.get("look", "toon")
    if look not in ("toon", "flat", "painted"):
        die(f"look must be toon, flat or painted, not {look!r}: the look the character was judged in, never clay")
    try:
        width, height = (int(x) for x in o["size"].lower().split("x"))
        fill, orbit, yaw0 = float(o["fill"]), float(o["orbit"]), float(o["yaw"])
    except ValueError:
        die("--size is WxH, and --fill, --orbit and --yaw are numbers")
    if not (0.2 <= fill <= 0.95) or width < 64 or height < 64:
        die("--fill is between 0.2 and 0.95, and the frame at least 64 px each way")

    # the same look the gate judged: render_views.py's own functions, so the two can never drift apart
    import importlib.util
    rv_spec = importlib.util.spec_from_file_location("views_look", os.path.join(here, "render_views.py"))
    source = open(os.path.join(here, "render_views.py"), encoding="utf-8").read().replace("\nmain()\n", "\n")
    views = importlib.util.module_from_spec(rv_spec)
    exec(compile(source, rv_spec.origin, "exec"), views.__dict__)

    bpy.ops.wm.open_mainfile(filepath=model)
    scene = bpy.context.scene
    for ob in scene.objects:
        if ob.type == "LIGHT":
            ob.hide_render = True
    meshes = [ob for ob in scene.objects if ob.type == "MESH" and not ob.hide_render and ob.visible_get()]
    if not meshes:
        die("the model shows nothing")
    rigs = [ob for ob in scene.objects if ob.type == "ARMATURE"]
    first, last = 1, 60
    if o["clip"]:
        act = bpy.data.actions.get(o["clip"])
        if act is None or not rigs:
            die(f"clip {o['clip']} is not an action on an armature of the model")
        rigs[0].animation_data_create()
        for track in rigs[0].animation_data.nla_tracks:
            track.mute = True
        rigs[0].animation_data.action = act
        slots = getattr(act, "slots", None)
        if slots and hasattr(rigs[0].animation_data, "action_slot"):
            rigs[0].animation_data.action_slot = slots[0]
        first, last = (int(round(x)) for x in act.frame_range)
    if o["frames"]:
        try:
            first, last = (int(x) for x in o["frames"].split("-"))
        except ValueError:
            die("--frames is A-B, such as 1-48")
    if last < first:
        die("--frames ends before it starts")
    frames = list(range(first, last + 1))

    # one scale for the whole film: the tallest the character stands in any frame
    lows, highs = [], []
    for fr in frames[:: max(1, len(frames) // 12)] + [frames[-1]]:
        scene.frame_set(fr)
        pts = views.points(meshes)
        lows.append(float(pts[:, 2].min()))
        highs.append(float(pts[:, 2].max()))
    zmin, tall = min(lows), max(h - l for h, l in zip(highs, lows))
    if tall < 1e-6:
        die("the model has no height")

    views.film(scene)
    scene.render.resolution_x, scene.render.resolution_y = width, height
    shadow, cut = spec.get("light", [0.78, 0.5])
    done = set()
    for ob in meshes:
        for slot in ob.material_slots:
            if look != "painted" and slot.material is not None and slot.material.name not in done:
                views.toon(slot.material, 1.0 if look == "flat" or slot.material.get("sheet_paint") else shadow, cut)
                done.add(slot.material.name)
    line_px = max(0.0, float(spec.get("outline", 2)))
    thickness = line_px * tall / BODY  # the same width on the body as on the judged canvas
    if thickness > 0:
        views.outline(meshes, views.ink_material(spec.get("ink", "#1d2433")), thickness)
    if scene.world is None:
        scene.world = bpy.data.worlds.new("FilmWorld")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs[0].default_value = (1, 1, 1, 1)
        bg.inputs[1].default_value = 0.35 if look == "painted" else 0.0
    sun_data = bpy.data.lights.new("FilmSun", "SUN")
    sun_data.energy = 2.2 if look == "painted" else 4.0
    sun = bpy.data.objects.new("FilmSun", sun_data)
    scene.collection.objects.link(sun)
    cam_data = bpy.data.cameras.new("FilmCamera")
    cam_data.type = "ORTHO"
    ppu = height * fill / tall
    cam_data.ortho_scale = max(width, height) / ppu
    cam_data.clip_start = 0.01
    cam_data.clip_end = 10000
    cam = bpy.data.objects.new("FilmCamera", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    views.eevee(scene)

    paper = None
    if o["background"]:
        paper = np.array([int(o["background"].lstrip("#")[i:i + 2], 16) for i in (0, 2, 4)], np.float32)

    os.makedirs(at(o["out"]), exist_ok=True)
    out_dir = at(o["out"])
    digest = hashlib.sha256()
    mid_z = zmin + tall / 2
    for n, fr in enumerate(frames):
        scene.frame_set(fr)
        pts = views.points(meshes)
        centre = Vector((float((pts[:, 0].min() + pts[:, 0].max()) / 2), float((pts[:, 1].min() + pts[:, 1].max()) / 2), mid_z))
        yaw = yaw0 + (orbit * n / len(frames) if len(frames) > 1 else 0.0)
        d, r, u = views.basis(yaw)
        cam.location = centre + d * (float(np.abs(pts).max()) * 10 + 10)
        cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
        come = (d * 0.75 + u * 0.8 - r * 0.45).normalized()
        sun.rotation_euler = (-come).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()
        path = os.path.join(out_dir, f"frame_{n + 1:04d}.png")
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        rgba = read_png(path)
        if paper is not None:
            a = rgba[..., 3:4].astype(np.float32) / 255
            rgb = rgba[..., :3].astype(np.float32) * a + paper * (1 - a)
            rgba = np.concatenate([(rgb + 0.5).clip(0, 255).astype(np.uint8), np.full(rgba.shape[:2] + (1,), 255, np.uint8)], axis=2)
        write_png(path, rgba, {"Film": f"film.py {cid} frame {fr}", "Model": blend_sha})
        digest.update(open(path, "rb").read())

    record = {
        "tool": "film.py", "id": cid, "model": spec["model"], "blendSha256": blend_sha,
        "report": os.path.relpath(report_path, root).replace("\\", "/"), "reportSha256": sha(report_path),
        "look": look, "outline": line_px, "ink": spec.get("ink", "#1d2433"), "light": [shadow, cut],
        "size": [width, height], "fill": fill, "clip": o["clip"], "frames": [first, last], "count": len(frames),
        "orbit": orbit, "yaw": yaw0, "background": o["background"], "framesSha256": digest.hexdigest(),
    }
    with open(os.path.join(out_dir, "film.json"), "w", encoding="utf-8") as f:
        json.dump(record, f, indent=2)
    print(f"FILM {out_dir} frames={len(frames)} look={look} clip={o['clip'] or '-'} model={os.path.basename(model)} sha256={blend_sha[:16]}")


main()
