"""Turns a picture of a character into a living 3D body: it sculpts the shapes you read off the picture onto a skeleton
that already has every clip. The result is a new model that walks, strikes, gets hurt and falls.

  blender --background --factory-startup --python-exit-code 1 --python sculpt.py -- <project> <cast name ...|all>

Reads cast.<name>.sculpt in <project>/design.json and writes cast.<name>.model:

  "sculpt": {
    "picture": "res://concept/sprout.png",        what the shapes were read from; the line-up is compared with it
    "from": "res://models/Donor.glb",              skeleton and clips; make it fit first with restyle.py
    "keep": ["1H_Sword"],                          meshes of the donor that stay; everything else is removed
    "parts": [
      { "shape": "limb", "chain": ["hips", "spine", "chest", "head"], "thick": [0.13, 0.14, 0.12, 0.05], "color": "#7cc24a" },
      { "shape": "limb", "chain": ["upperarm_l", "lowerarm_l", "hand_l"], "thick": [0.045, 0.04, 0.05], "color": "#7cc24a", "mirror": true },
      { "shape": "egg", "bone": "head", "at": [0, 0.2, 0], "size": [0.42, 0.4, 0.4], "color": "#a5dc6a" },
      { "shape": "ball", "bone": "head", "at": [0.09, 0.2, 0.18], "size": [0.05, 0.08, 0.03], "color": "#22301c", "mirror": true },
      { "shape": "leaf", "bone": "head", "at": [0, 0.4, 0], "size": [0.16, 0.3, 0.05], "turn": [0, 0, 35], "bend": 0.5, "color": "#4c9a2e", "mirror": true, "attach": "Leaf" }
    ]
  }

Every length is a share of the donor's height, so 0.5 is half the body. "at" counts from the joint of the bone:
[to the character's left, up, forward]. "size" is [wide, high, deep]. "turn" is degrees round those same three axes.
mirror makes the same part on the other side. attach gives the part a name of its own: it can be worn, hang or flap,
and it does not count as head or body when the gate measures how many heads tall the character is.
Only the clips that clips and blows of the design name go into the model, so run this again after you name a new clip.

Shapes   limb   a soft tube through a chain of bones that bends at the joints: torso, arms, legs, tails
         ball   egg (taper: -1 wide below .. 1 wide above)   drop (a point on top)   dome (mushroom cap, helmet, shell)
         cone   box (round: 0 sharp .. 1 soft)   ring   leaf (bend: how far the tip curls)   smile (a mouth or a brow; bend -1 .. 1)
Bones    hips spine chest head upperarm_l lowerarm_l hand_l upperleg_l lowerleg_l foot_l toes_l, and _r
Exit 1 on any error.
"""
import bpy, json, math, os, sys
from mathutils import Euler, Matrix, Vector

ROLE = {"hips": ["hips", "pelvis"], "spine": ["spine", "spine01", "spine1"], "chest": ["chest", "upperchest", "spine02", "spine2", "spine03"], "head": ["head"],
        "upperarm": ["upperarm", "arm"], "lowerarm": ["lowerarm", "forearm"], "hand": ["hand", "wrist"], "upperleg": ["upperleg", "upleg", "thigh"],
        "lowerleg": ["lowerleg", "leg", "shin", "calf"], "foot": ["foot"], "toes": ["toes", "toebase", "ball"]}
plain = lambda n: n.lower().replace("mixamorig", "").translate(str.maketrans("", "", "._-: "))
to_blender = lambda v: Vector((v[0], -v[2], v[1]))      # left, up, forward -> Blender's x, z, -y


def find_bone(rig, role):
    base, side = (role[:-2], role[-1]) if role[-2:] in ("_l", "_r") else (role, "")
    long = {"l": "left", "r": "right", "": ""}[side]
    for n in ROLE.get(base, [base]):
        for b in rig.data.bones:
            if plain(b.name) in (n + side, long + n): return b
    raise SystemExit(f"the donor has no bone for {role}; it has {', '.join(b.name for b in rig.data.bones)}")


def other_side(role): return role[:-2] + ("_r" if role.endswith("_l") else "_l") if role[-2:] in ("_l", "_r") else role


def lathe(profile, around=24):
    """A closed shape from (radius, height) points, from the bottom up, both between -0.5 and 0.5."""
    verts, faces = [], []
    for r, y in profile:
        for i in range(around):
            a = math.tau * i / around; verts.append(Vector((math.cos(a) * r, y, math.sin(a) * r)))
    for k in range(len(profile) - 1):
        for i in range(around):
            j = (i + 1) % around; faces.append((k * around + i, (k + 1) * around + i, (k + 1) * around + j, k * around + j))
    faces.append(tuple(range(around))); faces.append(tuple((len(profile) - 1) * around + i for i in reversed(range(around))))
    return verts, faces


def shape(p):
    kind = p["shape"]; rows = 16; turn = lambda k: (0.5 * math.sin(math.pi * k / rows), -0.5 * math.cos(math.pi * k / rows)); tip = 0.004
    if kind in ("ball", "egg"):
        taper = float(p.get("taper", 0.25 if kind == "egg" else 0))
        return lathe([(max(tip, r * (1 + taper * y * 1.2)), y) for r, y in map(turn, range(rows + 1))])
    if kind == "drop": return lathe([(max(tip, r * (1 if y < 0 else (1 - 2 * y) ** 0.45 * 0.9 + 0.1)), y) for r, y in map(turn, range(rows + 1))])
    if kind == "dome":      # a cap with a soft rim, hollow below
        out = [(0.5 * math.cos(math.pi / 2 * k / 10), -0.5 + math.sin(math.pi / 2 * k / 10)) for k in range(11)]
        return lathe([(tip, -0.22), (0.3, -0.27), (0.42, -0.4), (0.47, -0.5)] + [(max(tip, r), y) for r, y in out])
    if kind == "cone": return lathe([(0.42, -0.5), (0.5, -0.46), (0.48, -0.38), (0.05, 0.46), (tip, 0.5)])
    if kind == "ring":
        verts, faces, n, m = [], [], 28, 10; thick = float(p.get("thick", 0.16)) / 2
        for i in range(n):
            for j in range(m):
                a, b = math.tau * i / n, math.tau * j / m; r = 0.5 - thick + math.cos(b) * thick; verts.append(Vector((math.cos(a) * r, math.sin(b) * 0.5, math.sin(a) * r)))
                faces.append((i * m + j, i * m + (j + 1) % m, (i + 1) % n * m + (j + 1) % m, (i + 1) % n * m + j))
        return verts, faces
    if kind == "box":
        soft = min(1.0, max(0.0, float(p.get("round", 0.4)))); power = 2 / (2 + (1 - soft) * 12); verts, faces, n, m = [], [], 28, 18
        bend = lambda v: math.copysign(abs(v) ** power, v)
        for k in range(m + 1):
            b = math.pi * k / m - math.pi / 2
            for i in range(n): a = math.tau * i / n; verts.append(Vector((bend(math.cos(b)) * bend(math.cos(a)), bend(math.sin(b)), bend(math.cos(b)) * bend(math.sin(a)))) * 0.5)
        for k in range(m):
            for i in range(n): j = (i + 1) % n; faces.append((k * n + i, (k + 1) * n + i, (k + 1) * n + j, k * n + j))
        return verts, faces
    if kind == "leaf":      # grows up from its foot, with a fold along the middle and a tip that curls forward
        verts, faces, n, m = [], [], 12, 6; bend = float(p.get("bend", 0.3))
        for side in (1, -1):
            for k in range(n + 1):
                t = k / n; wide = 0.5 * math.sin(math.pi * min(1, t * 0.94 + 0.06) ** 0.8) ** 0.8 if 0 < k < n else 0.02; a = bend * t * 1.6
                for i in range(m + 1):
                    u = i / m * 2 - 1; fold = (abs(u) - 1) * 0.5 * math.sin(math.pi * t); body = side * 0.5 * (1 - u * u) * math.sin(math.pi * max(0.06, min(0.97, t)))
                    verts.append(Vector((u * wide, t * math.cos(a * 0.6), t * math.sin(a) * 0.9 + fold * 0.12 + body * 0.16)))
        row, back = m + 1, (n + 1) * (m + 1)
        for k in range(n):
            for i in range(m):
                q = (k * row + i, k * row + i + 1, (k + 1) * row + i + 1, (k + 1) * row + i); faces.append(q); faces.append(tuple(back + x for x in reversed(q)))
        return verts, faces
    if kind == "smile":
        verts, faces, n, m = [], [], 14, 8; bend = float(p.get("bend", 0.6))
        for k in range(n + 1):
            t = k / n * 2 - 1; r = 0.5 * math.sqrt(max(0.02, 1 - abs(t) ** 4))
            for j in range(m): b = math.tau * j / m; verts.append(Vector((t * 0.5, (t * t - 0.5) * bend + math.cos(b) * r * 0.3, math.sin(b) * r)))
        for k in range(n):
            for j in range(m): faces.append((k * m + j, k * m + (j + 1) % m, (k + 1) * m + (j + 1) % m, (k + 1) * m + j))
        faces.append(tuple(range(m))); faces.append(tuple(n * m + j for j in reversed(range(m))))
        return verts, faces
    raise SystemExit(f'there is no shape "{kind}"; use limb, ball, egg, drop, dome, cone, box, ring, leaf or smile')


def limb(rig, p, tall, chain):
    """A tube along the joints. Near a joint the skin belongs to both bones, so it bends instead of breaking."""
    bones = [find_bone(rig, c) for c in chain]; joints = [b.head_local.copy() for b in bones]; thick = [float(t) * tall for t in p["thick"]]
    if len(thick) != len(joints) or len(joints) < 2: raise SystemExit(f"limb {chain}: give one thickness for each of at least two bones")
    flat = float(p.get("flat", 1.0)); verts, faces, weights, around, per = [], [], [], 18, 8; rings = []
    for s in range(len(joints) - 1):
        for k in range(per + (s == len(joints) - 2)):
            t = k / per; rings.append((joints[s].lerp(joints[s + 1], t), thick[s] + (thick[s + 1] - thick[s]) * (t * t * (3 - 2 * t)), s + t))
    first, last = (rings[1][0] - rings[0][0]).normalized(), (rings[-1][0] - rings[-2][0]).normalized()
    caps = lambda ring, way: [(ring[0] + way * ring[1] * math.sin(a), ring[1] * max(0.03, math.cos(a)), ring[2]) for a in (math.pi * x / 10 for x in range(1, 6))]
    rings = list(reversed(caps(rings[0], -first))) + rings + caps(rings[-1], last)
    for i, (at, r, s) in enumerate(rings):
        d = (rings[min(i + 1, len(rings) - 1)][0] - rings[max(i - 1, 0)][0]).normalized(); side = d.cross(Vector((0, 1, 0)));
        side = side.normalized() if side.length > 0.1 else Vector((1, 0, 0)); front = side.cross(d).normalized()
        for k in range(around): a = math.tau * k / around; verts.append(at + side * math.cos(a) * r + front * math.sin(a) * r * flat)
        seg = min(int(s), len(bones) - 1); t = s - seg; w = {bones[seg].name: 1.0}
        if t < 0.3 and seg > 0: share = 0.5 * (1 - t / 0.3); w = {bones[seg].name: 1 - share, bones[seg - 1].name: share}
        if t > 0.7 and seg + 1 < len(bones): share = 0.5 * (t - 0.7) / 0.3; w = {bones[seg].name: 1 - share, bones[seg + 1].name: share}
        weights += [w] * around
    for k in range(len(rings) - 1):
        for i in range(around): j = (i + 1) % around; faces.append((k * around + i, k * around + j, (k + 1) * around + j, (k + 1) * around + i))
    faces.append(tuple(reversed(range(around)))); faces.append(tuple((len(rings) - 1) * around + i for i in range(around)))
    return verts, faces, weights


def paint(color, p):
    name = f"{color}-{p.get('shine', 0)}-{p.get('glow', 0)}"; m = bpy.data.materials.get(name)
    if m: return m
    m = bpy.data.materials.new(name); m.use_nodes = True; n = next(x for x in m.node_tree.nodes if x.type == "BSDF_PRINCIPLED")
    rgb = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]; lin = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
    n.inputs["Base Color"].default_value = (*lin, 1); n.inputs["Roughness"].default_value = 0.85 - 0.7 * float(p.get("shine", 0)); n.inputs["Metallic"].default_value = 0.0
    if p.get("glow"): n.inputs["Emission Color"].default_value = (*lin, 1); n.inputs["Emission Strength"].default_value = float(p["glow"])
    return m


def build(name, verts, faces, mats, which, weights, rig, bone=None):
    data = bpy.data.meshes.new(name); data.from_pydata(verts, [], faces)
    for m in mats: data.materials.append(m)
    for f, w in zip(data.polygons, which): f.material_index = w; f.use_smooth = True
    data.validate(); o = bpy.data.objects.new(name, data); bpy.context.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT"); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode="OBJECT"); o.select_set(False)
    if bone:
        o.parent = rig; o.parent_type = "BONE"; o.parent_bone = bone; bpy.context.view_layer.update(); o.matrix_world = rig.matrix_world.copy()
    else:
        groups = {}
        for i, w in enumerate(weights):
            for b, x in w.items(): groups.setdefault(b, o.vertex_groups.new(name=b) if b not in groups else groups[b]).add([i], x, "REPLACE")
        o.parent = rig; o.modifiers.new("Armature", "ARMATURE").object = rig
    return o


def sculpt(project, name, entry, used):
    s = entry["sculpt"]; local = lambda p: os.path.join(project, p.replace("res://", ""))
    if os.path.abspath(local(s["from"])) == os.path.abspath(local(entry["model"])): raise SystemExit(f"{name}: model and sculpt.from are the same file; give the new model its own name")
    if s.get("picture") and not os.path.exists(local(s["picture"])): raise SystemExit(f"{name}: the picture {s['picture']} does not exist")
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=local(s["from"]))
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE"); tracks = list(rig.animation_data.nla_tracks) if rig.animation_data else []
    if rig.animation_data: rig.animation_data.action = None
    for t in tracks: t.mute = True
    for pb in rig.pose.bones: pb.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update(); to_rig = rig.matrix_world.inverted(); meshes = [o for o in bpy.data.objects if o.type == "MESH"]
    skins = [o for o in meshes if any(m.type == "ARMATURE" for m in o.modifiers)]; zs = [(to_rig @ o.matrix_world @ v.co).z for o in skins for v in o.data.vertices]; tall = max(zs) - min(zs)
    keep = set(s.get("keep", [])); lost = keep - {o.name for o in meshes}
    if lost: raise SystemExit(f"{name}: the donor has no mesh {', '.join(sorted(lost))}; it has {', '.join(sorted(o.name for o in meshes))}")
    for o in meshes:
        if o.name not in keep: bpy.data.objects.remove(o, do_unlink=True)
    verts, faces, weights, mats, which, loose = [], [], [], [], [], {}
    for p in s["parts"]:
        for flip in ([False, True] if p.get("mirror") else [False]):
            role = lambda r: other_side(r) if flip else r
            if p["shape"] == "limb": v, f, w = limb(rig, p, tall, [role(c) for c in p["chain"]]); bone = None
            else:
                bone = find_bone(rig, role(p["bone"])); v, f = shape(p); size = [float(x) * tall for x in p["size"]]; t = p.get("turn", [0, 0, 0]); spin = Euler([math.radians(x) for x in t], "XYZ").to_matrix(); at = Vector([float(x) * tall for x in p.get("at", [0, 0, 0])])
                v = [spin @ Vector((x.x * size[0], x.y * size[1], x.z * size[2])) + at for x in v]
                v = [bone.head_local + to_blender((-x.x if flip else x.x, x.y, x.z)) for x in v]; w = [{bone.name: 1.0}] * len(v)
            colour = paint(p["color"], p)
            if p.get("attach") and bone:
                key = p["attach"] + (("_R" if flip else "_L") if p.get("mirror") else ""); box = loose.setdefault(key, [bone.name, [], [], [], []])
                if box[0] != bone.name: raise SystemExit(f'{name}: parts named "{key}" hang on two bones')
                if colour not in box[3]: box[3].append(colour)
                base = len(box[1]); box[1] += v; box[2] += [tuple(base + i for i in q) for q in f]; box[4] += [box[3].index(colour)] * len(f); continue
            if colour not in mats: mats.append(colour)
            base = len(verts); verts += v; faces += [tuple(base + i for i in q) for q in f]; weights += w; which += [mats.index(colour)] * len(f)
    if not verts: raise SystemExit(f"{name}: no part makes a body; without attach at least the torso and the head must be here")
    # Stand on the ground: the new feet may be thicker than the old ones.
    body = build(f"{name}_Body", verts, faces, mats, which, weights, rig); low = min(v.z for v in verts)
    for key, (bone, v, f, m, w) in loose.items(): build(key, v, f, m, w, [], rig, bone)
    for t in tracks: t.mute = False
    # A model for the web carries only the clips the design names: 76 clips on every character is most of the download.
    for a in list(bpy.data.actions):
        if a.name in used: continue
        for t in [t for t in rig.animation_data.nla_tracks if any(x.action == a for x in t.strips)]: rig.animation_data.nla_tracks.remove(t)
        bpy.data.actions.remove(a)
    missing = sorted(used_by(entry) - {a.name for a in bpy.data.actions})
    if missing: raise SystemExit(f"{name}: the donor has no clip {', '.join(missing)}")
    on_head = {find_bone(rig, "head").name}; h = [v.z for v, w in zip(verts, weights) if sum(x for b, x in w.items() if b in on_head) > 0.6]
    if not h: raise SystemExit(f'{name}: nothing is sculpted on the bone "head"')
    bpy.ops.export_scene.gltf(filepath=local(entry["model"]), export_format="GLB", export_animation_mode="ACTIONS", export_yup=True)
    print(f"SCULPT {name}: {(max(v.z for v in verts) - low) / (max(h) - min(h)):.1f} heads tall, feet at {low / tall:+.3f}, {sum(len(f) - 2 for f in faces)} triangles, worn: {', '.join(list(loose) + sorted(keep)) or 'nothing'} -> {entry['model']}")


def used_by(entry): return set(entry.get("clips", {}).values()) | {b["clip"] for b in entry.get("blows", [])} | set(entry.get("clips_to_keep", []))


args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if len(args) < 2: raise SystemExit("usage: -- <project folder> <cast name ...|all>")
with open(os.path.join(args[0], "design.json"), encoding="utf-8") as f: cast = json.load(f)["cast"]
for n in ([c for c in cast if "sculpt" in cast[c]] if "all" in args[1:] else args[1:]): sculpt(args[0], n, cast[n], set().union(*(used_by(c) for c in cast.values())))
