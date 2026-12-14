"""Gives a rigged character other proportions and colours, and keeps its skeleton and every clip.

  blender --background --factory-startup --python-exit-code 1 --python restyle.py -- <project> <cast name ...|all>

Reads cast.<name>.restyle in <project>/design.json and writes cast.<name>.model:

  "restyle": {
    "from": "res://models/Base.glb",
    "head": 0.6, "legs": 2.0, "arms": 1.5, "torso": 1.25, "width": 0.9, "limbs": 0.9, "hands": 0.9, "feet": 1.1,
    "recolor": { "#b03030": "#2a6fd4" }
  }

Every number is a factor on the base model; 1 keeps it. head, hands and feet grow evenly; legs, arms and torso grow in
length; width is the thickness of the torso and limbs that of arms and legs. recolor turns every colour near the first
one into the second one and keeps its light and dark. One dress can hold two greens: give each its own line.
Prints the colours the model really uses, so you can name them, and how many heads tall the result is. Exit 1 on any error.
"""
import bpy, json, math, os, sys
import numpy as np
from mathutils import Matrix, Vector

PARTS = [("head", "head"), ("toe", "feet"), ("foot", "feet"), ("ball", "feet"), ("hand", "hands"), ("wrist", "hands"), ("finger", "hands"), ("thumb", "hands"), ("index", "hands"),
         ("middle", "hands"), ("ring", "hands"), ("pinky", "hands"), ("leg", "legs"), ("thigh", "legs"), ("calf", "legs"), ("shin", "legs"), ("arm", "arms"), ("neck", "torso"),
         ("shoulder", "torso"), ("clavicle", "torso"), ("chest", "torso"), ("spine", "torso"), ("hips", "torso"), ("pelvis", "torso")]


def part_of(name):
    n = name.lower()
    if any(w in n for w in ("ik", "control", "root")): return None
    return next((p for key, p in PARTS if key in n), None)


def main_child(bone):
    kids = [c for c in bone.children if part_of(c.name)]
    same = [c for c in kids if part_of(c.name) == part_of(bone.name)] or kids
    return max(same, key=lambda c: (c.head_local - bone.head_local).length) if same else None


def shape_matrix(bone, k):
    """How the flesh round this bone grows: along the bone by its length factor, across it by its thickness."""
    p = part_of(bone.name)
    if p is None: return Matrix.Identity(3)
    if p in ("head", "hands", "feet"): return Matrix.Identity(3) * k(p)
    if p == "torso": along, length, thick = Vector((0, 0, 1)), k("torso"), k("width")
    else:
        child = main_child(bone); d = (child.head_local if child else bone.tail_local) - bone.head_local
        along, length, thick = d.normalized(), k(p), k("limbs")
    m = Matrix.Identity(3) * thick
    for i in range(3):
        for j in range(3): m[i][j] += along[i] * along[j] * (length - thick)
    return m


def curves(action):
    if hasattr(action, "fcurves"): return list(action.fcurves)
    return [c for layer in action.layers for strip in layer.strips for bag in strip.channelbags for c in bag.fcurves]


def colours(meshes):
    """The colours the surface really shows, largest first: a texture holds many that no face uses."""
    seen = {}
    for o in meshes:
        for slot in o.material_slots:
            img = next((n.image for n in slot.material.node_tree.nodes if n.type == "TEX_IMAGE" and n.image), None) if slot.material and slot.material.node_tree else None
            if not img or not o.data.uv_layers: continue
            px = np.empty(len(img.pixels), dtype=np.float32); img.pixels.foreach_get(px); w, h = img.size; px = px.reshape(h, w, -1); uv = o.data.uv_layers.active.data
            for f in o.data.polygons:
                c = sum((uv[i].uv for i in f.loop_indices), Vector((0, 0))) / f.loop_total; p = px[min(h - 1, int(c.y % 1 * h)), min(w - 1, int(c.x % 1 * w))]
                key = tuple(int(round(v * 255 / 24)) * 24 for v in p[:3]); seen[key] = seen.get(key, 0) + f.area
    total = sum(seen.values()) or 1
    return "  ".join("#%02x%02x%02x %d%%" % (*(min(255, v) for v in c), round(100 * a / total)) for c, a in sorted(seen.items(), key=lambda x: -x[1])[:14])


def recolor(table):
    for img in bpy.data.images:
        if not img.size[0]: continue
        px = np.empty(len(img.pixels), dtype=np.float32); img.pixels.foreach_get(px); px = px.reshape(-1, 4); rgb = px[:, :3].copy()
        top = rgb.max(1); low = rgb.min(1); span = np.maximum(top - low, 1e-6); r, g, b = rgb.T
        hue = np.where(top == r, ((g - b) / span) % 6, np.where(top == g, (b - r) / span + 2, (r - g) / span + 4)) / 6; sat = span / np.maximum(top, 1e-6)
        for a, z in table.items():
            src, dst = ([int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)] for c in (a, z)); sm, sl = max(src), min(src); sp = max(sm - sl, 1e-6)
            sh = ((src[1] - src[2]) / sp % 6 if sm == src[0] else (src[2] - src[0]) / sp + 2 if sm == src[1] else (src[0] - src[1]) / sp + 4) / 6
            away = np.abs(hue - sh); away = np.minimum(away, 1 - away)
            hit = ((away < 0.055) & (sat > 0.3)) if sp / sm > 0.25 else ((sat < 0.22) & (np.abs(top - sm) < 0.22))   # a colour, or a grey
            px[hit, :3] = np.clip(np.array(dst) * (top[hit] / sm)[:, None], 0, 1)
            print(f"  recolor {a} -> {z}: {hit.mean() * 100:.1f}% of {img.name}")
        img.pixels.foreach_set(px.ravel()); img.update(); img.pack()


def restyle(project, name, entry):
    s = entry["restyle"]; k = lambda n: float(s.get(n, 1.0)); local = lambda p: os.path.join(project, p.replace("res://", ""))
    if os.path.abspath(local(s["from"])) == os.path.abspath(local(entry["model"])): raise SystemExit(f"{name}: model and restyle.from are the same file; give the new model its own name")
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=local(s["from"]))
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE"); bones = rig.data.bones; tracks = list(rig.animation_data.nla_tracks) if rig.animation_data else []
    if rig.animation_data: rig.animation_data.action = None
    for t in tracks: t.mute = True      # rest pose while the body is reshaped; the clips stay attached for the export
    for pb in rig.pose.bones: pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()
    old = {b.name: b.head_local.copy() for b in bones}; grow = {b.name: shape_matrix(b, k) for b in bones}; new = {}
    for b in bones: new[b.name] = (new[b.parent.name] + grow[b.parent.name] @ (old[b.name] - old[b.parent.name])) if b.parent else old[b.name].copy()   # parents come first
    skins = [o for o in bpy.data.objects if o.type == "MESH" and any(m.type == "ARMATURE" for m in o.modifiers)]
    held = [o for o in bpy.data.objects if o.type == "MESH" and o.parent_type == "BONE" and o.parent_bone]
    to_rig = rig.matrix_world.inverted(); moved = {}
    for o in skins:
        at = to_rig @ o.matrix_world; groups = {g.index: g.name for g in o.vertex_groups}; out = []
        for v in o.data.vertices:
            p = at @ v.co; w = [(groups[g.group], g.weight) for g in v.groups if g.weight > 0 and groups[g.group] in new]; total = sum(x for _, x in w) or 1
            out.append(sum(((new[n] + grow[n] @ (p - old[n])) * (x / total) for n, x in w), Vector()) if w else p)
        moved[o.name] = out
    # Stand on the ground again: the legs changed length, so the whole body goes up or down.
    lift = Vector((0, 0, min(0.0, min((to_rig @ o.matrix_world @ v.co).z for o in skins for v in o.data.vertices)) - min(p.z for l in moved.values() for p in l)))
    body = {b.name for b in bones if part_of(b.name)}
    for o in skins:
        o.data = o.data.copy(); back = (to_rig @ o.matrix_world).inverted()
        for v, p in zip(o.data.vertices, moved[o.name]): v.co = back @ (p + lift)
    kept = {o.name: to_rig @ o.matrix_world for o in held}
    leg = lambda at: sum((at[b.name] - at[b.parent.name]).length for b in bones if b.parent and part_of(b.parent.name) == "legs" and part_of(b.name) in ("legs", "feet")); ratio = leg(new) / max(leg(old), 1e-6)
    bpy.context.view_layer.objects.active = rig; bpy.ops.object.mode_set(mode="EDIT")
    for e in rig.data.edit_bones: e.use_connect = False
    for e in rig.data.edit_bones:
        step = new[e.name] + (lift if e.name in body else Vector()) - old[e.name]; e.head += step; e.tail += step
    bpy.ops.object.mode_set(mode="OBJECT"); bpy.context.view_layer.update()
    for o in held:
        b = o.parent_bone; g = grow[b] if part_of(b) == "head" else Matrix.Diagonal((k("width"), k("width"), (k("torso") * 0.5 + k("legs") * 0.5))) if part_of(b) == "torso" else Matrix.Identity(3) * float(s.get("gear", 1.0))
        o.data = o.data.copy(); was = kept[o.name]; step = new[b] + (lift if b in body else Vector()) - old[b]; now = Matrix.Translation(step) @ was; back = now.inverted(); pivot = old[b]
        for v in o.data.vertices: v.co = back @ (pivot + step + g @ (was @ v.co - pivot))
        o.matrix_world = rig.matrix_world @ now
    for a in bpy.data.actions:
        for c in curves(a):
            if c.data_path.endswith("location") and any(f'"{b.name}"' in c.data_path for b in bones if part_of(b.name) == "torso"):
                for q in c.keyframe_points: q.co.y *= ratio; q.handle_left.y *= ratio; q.handle_right.y *= ratio
    print(f"  colours of {name}: {colours(skins + held)}")
    if s.get("recolor"): recolor(s["recolor"])
    for t in tracks: t.mute = False
    zs = [p.z + lift.z for l in moved.values() for p in l]; heads = []
    for o in skins:
        g = {v.index for v in o.vertex_groups if part_of(v.name) == "head"}
        heads += [(p + lift).z for v, p in zip(o.data.vertices, moved[o.name]) if sum(x.weight for x in v.groups if x.group in g) > 0.6]
    bpy.ops.export_scene.gltf(filepath=local(entry["model"]), export_format="GLB", export_animation_mode="ACTIONS", export_yup=True)
    print(f"RESTYLE {name}: {max(zs) / (max(heads) - min(heads)):.1f} heads tall, {len(bpy.data.actions)} clips -> {entry['model']}")


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if len(args) < 2: raise SystemExit("usage: -- <project folder> <cast name ...|all>")
with open(os.path.join(args[0], "design.json"), encoding="utf-8") as f: cast = json.load(f)["cast"]
for n in ([c for c in cast if "restyle" in cast[c]] if "all" in args[1:] else args[1:]): restyle(args[0], n, cast[n])
