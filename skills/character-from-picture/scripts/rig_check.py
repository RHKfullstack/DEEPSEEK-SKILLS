"""Checks that a rigged character bends, loops and exports without breaking. It never changes the model.

  blender --background --factory-startup --python-exit-code 1 --python rig_check.py -- --model models/hero.blend
      [--glb models/hero.glb] [--loops Idle Walk] [--root-motion root] [--out .work/rig/hero]

The character faces -Y and its left side is +X, as character-from-picture builds it. --model is a .blend or a .glb.

  R1 skeleton   no armature, an unapplied scale or rotation, a zero-length bone, limbs it cannot recognise
  R2 weights    a vertex no bone moves, more than 4 bones on a vertex, weights that do not add up to 1,
                a mesh not tied to the skeleton
  R3 bending    in six test poses: the skin tears or spikes, or a limb moves and its skin stays
  R4 loops      a clip named in --loops jumps or hitches where its end meets its start
  R5 export     the .glb has other clips, another size, or moves differently from the .blend

It writes <out>/rig-report.json and <out>/poses/<pose>-<view>.png. Open the pictures: a pinched elbow, a knee that
folds flat or a shoulder that sinks is seen there and is not measured.
Prints RIG PASS and exits 0, or RIG FAIL and exits 1.

Parts of the weight and loop checks are adapted from rig_check.py and loop_check.py of EL4CTEO/blender-skills,
MIT License, Copyright (c) 2026 EL4CTEO. See NOTICE.md.
"""
import argparse
import json
import math
import os
import re
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector

LIMITS = {
    "influences": 4,
    "tear": 0.010,          # of the height: two points that were one point may move this far apart
    "spike": 0.12,          # of the height: an edge may grow by this much
    "spikeRatio": 3.0,      # and be at most this many times as long as at rest
    "follow": 0.04,         # of the height: the skin of a posed limb moves at least this far
    "popDeg": 1.0, "popMove": 0.004,
    "exportSize": 0.01, "exportMove": 0.005,
}

ROLES = {
    "upper_arm": r"^(upper_?arm(_?fk)?|arm|(left|right)(upper)?arm)$",
    "forearm": r"^(fore_?arm(_?fk)?|lower_?arm|(left|right)(fore|lower)arm)$",
    "thigh": r"^(thigh(_?fk)?|upper_?leg|up_?leg|(left|right)up(per)?leg)$",
    "shin": r"^(shin(_?fk)?|calf|lower_?leg|leg|(left|right)(lower)?leg)$",
    "spine": r"^(chest|spine[._]?0*[12]|upper_?torso|torso|spine)$",
    "head": r"^head$",
}


def die(msg):
    raise SystemExit(f"rig_check: {msg}")


def plain(name):
    return re.sub(r"^(mixamorig\d*:|def-|org-)", "", name, flags=re.I)


def side_of(name):
    n = plain(name).lower()
    if re.search(r"([._-]l(\.\d+)?$|^left)", n):
        return "L"
    if re.search(r"([._-]r(\.\d+)?$|^right)", n):
        return "R"
    return None


def find_bones(arm):
    out = {}
    for role, pattern in ROLES.items():
        paired = role not in ("spine", "head")
        for side in (("L", "R") if paired else (None,)):
            hits = []
            for b in arm.data.bones:
                base = re.sub(r"[._-][lr](\.\d+)?$", "", plain(b.name), flags=re.I) if paired else plain(b.name)
                if re.match(pattern, base, re.I) and (not paired or side_of(b.name) == side):
                    hits.append(b)
            # a deforming bone first, then the shortest name
            hits.sort(key=lambda b: (not b.use_deform, "fk" not in b.name.lower(), len(b.name)))
            if hits:
                out[f"{role}.{side}" if side else role] = hits[0].name
    return out


def load(path):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if path.lower().endswith(".blend"):
        bpy.ops.wm.open_mainfile(filepath=path)
    else:
        bpy.ops.import_scene.gltf(filepath=path)
        # the importer adds a shape to draw bones with; it is not part of the character
        for pb in (pb for o in bpy.data.objects if o.type == "ARMATURE" for pb in o.pose.bones):
            pb.custom_shape = None
    bpy.context.view_layer.update()


def armature_of(name=None):
    arms = [o for o in bpy.context.scene.objects if o.type == "ARMATURE"]
    if name:
        arms = [o for o in arms if o.name == name]
    return max(arms, key=lambda o: len(o.data.bones)) if arms else None


def belongs(ob, arm):
    p = ob
    while p:
        if p == arm:
            return True
        p = p.parent
    return False


def character_meshes(arm):
    """Skinned meshes, things carried on a bone, and loose meshes nothing moves."""
    skinned, carried, loose = [], [], []
    for ob in bpy.context.scene.objects:
        if ob.type != "MESH" or ob.hide_render or not ob.data.polygons or not ob.visible_get():
            continue
        if any(m.type == "ARMATURE" and m.object == arm for m in ob.modifiers):
            skinned.append(ob)
        elif ob.parent_type == "BONE" and belongs(ob, arm):
            carried.append(ob)
        else:
            loose.append(ob)
    return skinned, carried, loose


class Skin:
    """World positions of the evaluated meshes. Edges and joins are read once, at rest."""

    def __init__(self, meshes):
        self.meshes = meshes
        self.off = []  # modifiers that add or move points per frame would break the point-to-point comparison
        for ob in meshes:
            for m in ob.modifiers:
                if m.type != "ARMATURE" and m.show_viewport:
                    self.off.append(m)
                    m.show_viewport = False
        self.rest = None

    def read(self):
        bpy.context.view_layer.update()
        dg = bpy.context.evaluated_depsgraph_get()
        blocks = []
        for ob in self.meshes:
            ev = ob.evaluated_get(dg)
            me = ev.to_mesh()
            co = np.empty(len(me.vertices) * 3, dtype=np.float32)
            me.vertices.foreach_get("co", co)
            m = np.asarray(ev.matrix_world)
            blocks.append(co.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3])
            ev.to_mesh_clear()
        return np.concatenate(blocks)

    def learn(self):
        self.rest = self.read()
        edges, base = [], 0
        self.owner = []
        for ob in self.meshes:
            e = np.empty(len(ob.data.edges) * 2, dtype=np.int32)
            ob.data.edges.foreach_get("vertices", e)
            edges.append(e.reshape(-1, 2) + base)
            self.owner += [ob.name] * len(ob.data.vertices)
            base += len(ob.data.vertices)
        self.edges = np.concatenate(edges)
        self.height = float(self.rest[:, 2].max() - self.rest[:, 2].min())
        # points of one mesh that share one place are one point of the skin, split by a seam
        seen, pairs = {}, []
        for i, p in enumerate(np.round(self.rest / (self.height * 1e-5)).astype(np.int64)):
            key = (self.owner[i], *p)
            if key in seen:
                pairs.append((seen[key], i))
            else:
                seen[key] = i
        self.pairs = np.array(pairs, dtype=np.int64).reshape(-1, 2)

    def weights(self, arm):
        """One row per point, one column per bone."""
        bones = {b.name: i for i, b in enumerate(arm.data.bones)}
        w = np.zeros((len(self.rest), len(bones)), dtype=np.float32)
        base = 0
        for ob in self.meshes:
            names = {g.index: bones.get(g.name) for g in ob.vertex_groups}
            for v in ob.data.vertices:
                for g in v.groups:
                    col = names.get(g.group)
                    if col is not None and g.weight > 1e-4 and arm.data.bones[col].use_deform:
                        w[base + v.index, col] += g.weight
            base += len(ob.data.vertices)
        return w, bones


def clear_pose(arm):
    for pb in arm.pose.bones:
        pb.matrix_basis = Matrix()
        for c in pb.constraints:
            c.mute = True
    bpy.context.view_layer.update()


def turn(arm, bone, axis, degrees):
    """Turn a bone about a world axis through its head, whatever its own roll is."""
    bpy.context.view_layer.update()
    pb = arm.pose.bones[bone]
    head = pb.head.copy()
    local = arm.matrix_world.to_quaternion().inverted() @ Vector(axis)
    pb.matrix = Matrix.Translation(head) @ Matrix.Rotation(math.radians(degrees), 4, local) @ Matrix.Translation(-head) @ pb.matrix
    bpy.context.view_layer.update()


def direction(arm, bone):
    pb = arm.pose.bones[bone]
    return (arm.matrix_world.to_3x3() @ (pb.tail - pb.head)).normalized()


def limb_direction(arm, upper, lower):
    """From joint to joint: the tail of an imported bone does not always point at the next one."""
    a, b = arm.pose.bones[upper], arm.pose.bones[lower]
    return (arm.matrix_world.to_3x3() @ (b.head - a.head)).normalized()


def aim(arm, bone, now, target):
    q = now.rotation_difference(Vector(target).normalized())
    axis, angle = q.to_axis_angle()
    turn(arm, bone, axis, math.degrees(angle))


def flex(arm, lower, toward, degrees):
    """Bend a lower limb the way the joint bends: elbows to the front, knees to the back."""
    d = direction(arm, lower)
    axis = d.cross(Vector(toward))
    if axis.length < 1e-3:
        axis = Vector((1, 0, 0))
    turn(arm, lower, axis.normalized(), degrees)


FRONT, BACK = (0, -1, 0), (0, 1, 0)


def poses(found):
    """Each pose: (name, the bones it needs, what to do)."""
    both = lambda role: [found.get(f"{role}.L"), found.get(f"{role}.R")]
    sx = (1, -1)

    def arms_up(arm):
        for s, u, l in zip(sx, both("upper_arm"), both("forearm")):
            aim(arm, u, limb_direction(arm, u, l), (0.55 * s, 0, 0.85))

    def arms_down(arm):
        for s, u, l in zip(sx, both("upper_arm"), both("forearm")):
            aim(arm, u, limb_direction(arm, u, l), (0.35 * s, 0, -0.94))

    def elbows(arm):
        for l in both("forearm"):
            flex(arm, l, FRONT, 100)

    def step(arm):
        aim(arm, found["thigh.L"], limb_direction(arm, found["thigh.L"], found["shin.L"]), (0, -0.9, -0.35))
        flex(arm, found["shin.L"], BACK, 80)

    def crouch(arm):
        for u, l in zip(both("thigh"), both("shin")):
            aim(arm, u, limb_direction(arm, u, l), (0, -0.85, -0.5))
            flex(arm, l, BACK, 100)

    def twist(arm):
        turn(arm, found["spine"], (0, 0, 1), 35)
        turn(arm, found["head"], (0, 0, 1), 35)

    pair = lambda *roles: [f"{r}.{s}" for r in roles for s in "LR"]
    return [
        ("arms-up", pair("upper_arm", "forearm"), arms_up),
        ("arms-down", pair("upper_arm", "forearm"), arms_down),
        ("elbows", pair("upper_arm", "forearm"), elbows),
        ("step", pair("thigh", "shin"), step),
        ("crouch", pair("thigh", "shin"), crouch),
        ("twist", ["spine", "head"], twist),
    ]


def bending(arm, skin, found, held, picture):
    errors, rows = [], []
    h = skin.height
    w, columns = skin.weights(arm)
    rest_len = np.linalg.norm(skin.rest[skin.edges[:, 0]] - skin.rest[skin.edges[:, 1]], axis=1)
    for name, needs, act in poses(found):
        missing = [n for n in needs if n not in found]
        if missing:
            errors.append(("R1", f"pose {name} cannot be made: no bone found for {', '.join(missing)}"))
            continue
        clear_pose(arm)
        act(arm)
        now = skin.read()
        row = {"pose": name}
        if len(skin.pairs):
            gap = np.linalg.norm(now[skin.pairs[:, 0]] - now[skin.pairs[:, 1]], axis=1) / h
            row["tear"] = round(float(gap.max()), 4)
            if gap.max() > LIMITS["tear"]:
                i = int(skin.pairs[int(gap.argmax()), 0])
                errors.append(("R3", f"{name}: the skin of {skin.owner[i]} tears open by {gap.max():.1%} of the height ({int((gap > LIMITS['tear']).sum())} places)"))
        length = np.linalg.norm(now[skin.edges[:, 0]] - now[skin.edges[:, 1]], axis=1)
        grown = (length - rest_len) / h
        bad = (grown > LIMITS["spike"]) & (length > LIMITS["spikeRatio"] * np.maximum(rest_len, 1e-9))
        row["stretch"], row["spikes"] = round(float(grown.max()), 4), int(bad.sum())
        if bad.any():
            i = int(skin.edges[int(np.where(bad, grown, -1).argmax()), 0])
            errors.append(("R3", f"{name}: {int(bad.sum())} edges of {skin.owner[i]} are pulled into spikes, the worst by {grown[bad].max():.0%} of the height"))
        moved = np.linalg.norm(now - skin.rest, axis=1) / h
        for n in needs:
            if name in ("elbows",) and n.startswith("upper_arm"):
                continue
            if name == "step" and n.endswith(".R"):
                continue
            own = w[:, columns[found[n]]] > 0.5
            if not own.any():
                # a limb may be a separate thing carried on its bone, such as a robot's arm
                if found[n] not in held:
                    errors.append(("R3", f"{name}: {found[n]} moves and no skin follows it"))
            elif moved[own].max() < LIMITS["follow"]:
                errors.append(("R3", f"{name}: {found[n]} moves but its skin stays where it is"))
        picture(name)
        rows.append(row)
    clear_pose(arm)
    return errors, rows


def weights(arm, skin, loose):
    errors = []
    deform = {b.name for b in arm.data.bones if b.use_deform}
    for ob in skin.meshes:
        names = {g.index: g.name for g in ob.vertex_groups}
        none = many = off = 0
        for v in ob.data.vertices:
            ws = [g.weight for g in v.groups if g.weight > 1e-4 and names.get(g.group) in deform]
            none += not ws
            many += len(ws) > LIMITS["influences"]
            off += bool(ws) and abs(sum(ws) - 1) > 0.01
        if none:
            errors.append(("R2", f"{ob.name}: {none} of {len(ob.data.vertices)} points are moved by no bone"))
        if many:
            errors.append(("R2", f"{ob.name}: {many} points have more than {LIMITS['influences']} bones, and a game engine drops the rest"))
        if off:
            errors.append(("R2", f"{ob.name}: {off} points have weights that do not add up to 1"))
    for ob in loose:
        errors.append(("R2", f"{ob.name} is not tied to the skeleton, so it stays behind when the character moves"))
    return errors


def skeleton(arm, found):
    errors = []
    if any(abs(s - 1) > 1e-3 for s in arm.matrix_world.to_scale()):
        errors.append(("R1", f"the scale of {arm.name} is not applied"))
    zero = [b.name for b in arm.data.bones if b.length < 1e-6]
    if zero:
        errors.append(("R1", f"bones without length: {', '.join(zero[:8])}"))
    return errors


def use_clip(arm, action):
    ad = arm.animation_data_create()
    for t in ad.nla_tracks:
        t.mute = True
    ad.action = action
    if ad.action_slot is None:
        slot = next(iter(ad.action_suitable_slots), None)
        if slot is None:
            return False
        ad.action_slot = slot
    return True


def clips_of(arm):
    """Actions that really move this skeleton."""
    out = {}
    names = {b.name for b in arm.data.bones}
    for act in bpy.data.actions:
        hit = any(m.group(1) in names for layer in act.layers for strip in layer.strips for bag in strip.channelbags
                  for fc in bag.fcurves for m in [re.match(r'pose\.bones\["(.+?)"\]', fc.data_path)] if m)
        if hit:
            out[act.name] = act
    return out


def spin(a, b):
    q = a.to_quaternion().rotation_difference(b.to_quaternion())
    if q.w < 0:
        q.negate()
    return Vector(q.to_exponential_map()) * (180 / math.pi)


def pose_at(arm, frame, root):
    whole = math.floor(frame)
    bpy.context.scene.frame_set(whole, subframe=frame - whole)
    pose = {pb.name: pb.matrix.copy() for pb in arm.pose.bones}
    if root in pose:
        t = pose[root].translation.copy()
        t.z = 0
        off = Matrix.Translation(-t)
        moved = {root, *(c.name for c in arm.pose.bones[root].children_recursive)}
        pose = {k: off @ m if k in moved else m for k, m in pose.items()}
    return pose


def loops(arm, names, root, height):
    errors, rows = [], []
    have = clips_of(arm)
    if root and root not in arm.pose.bones:
        errors.append(("R4", f"no bone called {root} for --root-motion"))
        root = None
    scale = arm.matrix_world.to_scale()[0]
    deform = {b.name for b in arm.data.bones if b.use_deform}
    for name in names:
        if name not in have:
            errors.append(("R4", f"no clip called {name}; the model has {', '.join(sorted(have)) or 'none'}"))
            continue
        if not use_clip(arm, have[name]):
            errors.append(("R4", f"{name} cannot play on {arm.name}"))
            continue
        f0, f1 = have[name].frame_range
        if f1 - f0 < 5:
            errors.append(("R4", f"{name} is only {f1 - f0:.0f} frames long"))
            continue
        a0, a1, a2 = (pose_at(arm, f0 + i, root) for i in (0, 1, 2))
        b0, b1, b2 = (pose_at(arm, f1 - i, root) for i in (0, 1, 2))
        body = [pose_at(arm, f0 + i, root) for i in range(int(math.floor(f1 - f0)) + 1)]
        turns = {k: [spin(x[k], y[k]) for x, y in zip(body, body[1:])] for k in deform}
        pop, hitch = (0.0, ""), (0.0, "")
        for k in deform:
            deg = spin(a0[k], b0[k]).length
            dist = (a0[k].translation - b0[k].translation).length * scale / height
            score = max(deg / LIMITS["popDeg"], dist / LIMITS["popMove"])
            if score > pop[0]:
                pop = (score, f"{k} jumps {deg:.1f} degrees and {dist:.1%} of the height")
            # the jolt over the seam must be like the jolts inside the clip: a run has sharp turns of its own
            v = [spin(b2[k], b1[k]), spin(b1[k], b0[k]), spin(a0[k], a1[k]), spin(a1[k], a2[k])]
            jerk = max((v[2] - v[1]).length, 0.0)
            inside = max((x - y).length for x, y in zip(turns[k][1:], turns[k][:-1]))
            if jerk > 6 and jerk > 2.5 * inside and jerk / max(inside, 1) > hitch[0]:
                hitch = (jerk / max(inside, 1), f"{k} changes speed by {jerk:.1f} degrees a frame at the seam, and by {inside:.1f} at most inside the clip")
        rows.append({"clip": name, "frames": [round(f0, 2), round(f1, 2)], "pop": pop[1], "popScore": round(pop[0], 2), "hitch": hitch[1]})
        if pop[0] > 1:
            errors.append(("R4", f"{name}: the end does not meet the start, {pop[1]}"))
        elif hitch[0]:
            errors.append(("R4", f"{name}: {hitch[1]}"))
    arm.animation_data_create().action = None
    clear_pose(arm)
    return errors, rows


def seconds(action):
    r = bpy.context.scene.render
    return (action.frame_range[1] - action.frame_range[0]) / (r.fps / r.fps_base)


def track(arm, names):
    """Where the deforming joints are at five moments of every clip, as shares of the height of the skeleton."""
    out = {}
    have = clips_of(arm)
    m = arm.matrix_world
    # A glTF joint has no tail, so only heads are comparable. Both files start from the same rest pose.
    for name in names:
        if name not in have or not use_clip(arm, have[name]):
            continue
        f0, f1 = have[name].frame_range
        shots = []
        for i in range(5):
            f = f0 + (f1 - f0) * i / 4
            whole = math.floor(f)
            bpy.context.scene.frame_set(whole, subframe=f - whole)
            shots.append({pb.name: tuple(m @ pb.head) for pb in arm.pose.bones if arm.data.bones[pb.name].use_deform})
        out[name] = {"seconds": seconds(have[name]), "shots": shots}
    return out


def size(skin):
    p = skin.read()
    return (p.max(axis=0) - p.min(axis=0)).tolist()


def compare_export(path, want, want_size, height):
    errors = []
    load(path)
    arm = armature_of()
    if not arm:
        return [("R5", f"{os.path.basename(path)} has no skeleton")]
    skinned, _, _ = character_meshes(arm)
    if not skinned:
        return [("R5", f"{os.path.basename(path)} has no skinned mesh")]
    have = clips_of(arm)
    gone = sorted(set(want) - set(have))
    if gone:
        errors.append(("R5", f"clips missing from the .glb: {', '.join(gone)}"))
    got = track(arm, want)
    for name, clip in got.items():
        if abs(clip["seconds"] - want[name]["seconds"]) > 0.05:
            errors.append(("R5", f"{name}: {want[name]['seconds']:.2f} s in the .blend, {clip['seconds']:.2f} s in the .glb"))
            continue
        worst = (0.0, "")
        for a, b in zip(want[name]["shots"], clip["shots"]):
            for bone in set(a) & set(b):
                d = math.dist(a[bone], b[bone]) / height
                if d > worst[0]:
                    worst = (d, bone)
        if worst[0] > LIMITS["exportMove"]:
            errors.append(("R5", f"{name}: {worst[1]} is off by {worst[0]:.1%} of the height in the .glb"))
    arm.animation_data_create().action = None
    clear_pose(arm)
    got_size = size(Skin(skinned))
    off = max(abs(a - b) for a, b in zip(want_size, got_size)) / height
    if off > LIMITS["exportSize"]:
        errors.append(("R5", f"the size differs by {off:.1%} of the height"))
    return errors


def camera_for(skin, folder):
    """A quick picture of every pose from the front and the left, in the model's own colours."""
    scene = bpy.context.scene
    for o in list(scene.objects):
        if o.type in ("LIGHT", "CAMERA"):
            o.hide_render = True
    scene.render.engine = "BLENDER_WORKBENCH"
    shade = scene.display.shading
    shade.light, shade.color_type, shade.show_object_outline = "FLAT", "TEXTURE", True
    scene.view_settings.view_transform = "Standard"
    scene.render.resolution_x = scene.render.resolution_y = 480
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    cam = bpy.data.objects.new("rig_check_camera", bpy.data.cameras.new("rig_check_camera"))
    cam.data.type, cam.data.ortho_scale = "ORTHO", skin.height * 1.9
    cam.data.clip_end = skin.height * 40
    scene.collection.objects.link(cam)
    scene.camera = cam
    mid = Vector((skin.rest.max(axis=0) + skin.rest.min(axis=0)) / 2)
    os.makedirs(folder, exist_ok=True)

    def shoot(name):
        halves = []
        for view, yaw in (("front", 0), ("left", 90)):
            r = Matrix.Rotation(math.radians(yaw), 4, "Z")
            cam.matrix_world = Matrix.Translation(mid) @ r @ Matrix.Translation((0, -skin.height * 10, 0)) @ Matrix.Rotation(math.radians(90), 4, "X")
            scene.render.filepath = os.path.join(folder, f"{name}-{view}.png")
            bpy.ops.render.render(write_still=True)
            halves.append(scene.render.filepath)
        return halves

    return shoot


def main():
    p = argparse.ArgumentParser(prog="rig_check.py", allow_abbrev=False)
    p.add_argument("--model", required=True)
    p.add_argument("--glb")
    p.add_argument("--armature")
    p.add_argument("--loops", nargs="*", default=[])
    p.add_argument("--root-motion")
    p.add_argument("--out")
    p.add_argument("--no-shots", action="store_true")
    a = p.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    for f in filter(None, (a.model, a.glb)):
        if not os.path.isfile(f):
            die(f"no such file: {f}")
    model = os.path.abspath(a.model)
    glb = os.path.abspath(a.glb) if a.glb else None
    out = os.path.abspath(a.out or os.path.join(".work", "rig", os.path.splitext(os.path.basename(model))[0]))
    os.makedirs(out, exist_ok=True)
    load(model)
    arm = armature_of(a.armature)
    report = {"tool": "rig_check.py", "model": model, "limits": LIMITS}
    if not arm:
        errors = [("R1", "the model has no skeleton")]
    else:
        arm.data.pose_position = "POSE"
        arm.animation_data_create().action = None
        for t in arm.animation_data.nla_tracks:
            t.mute = True
        found = find_bones(arm)
        skinned, carried, loose = character_meshes(arm)
        errors = skeleton(arm, found)
        report["bones"] = found
        if not skinned:
            errors.append(("R2", "no mesh is skinned to the skeleton"))
        else:
            muted = [c for pb in arm.pose.bones for c in pb.constraints if not c.mute]
            clear_pose(arm)
            skin = Skin(skinned)
            skin.learn()
            errors += weights(arm, skin, loose)
            shoot = (lambda name: None) if a.no_shots else camera_for(skin, os.path.join(out, "poses"))
            bad, report["poses"] = bending(arm, skin, found, {o.parent_bone for o in carried}, shoot)
            errors += bad
            rest_size = size(skin)
            for c in muted:
                c.mute = False
            bad, report["loops"] = loops(arm, a.loops, a.root_motion, skin.height)
            errors += bad
            if glb:
                for c in muted:
                    c.mute = False
                want = track(arm, list(clips_of(arm)))
                errors += compare_export(glb, want, rest_size, skin.height)
                report["glb"] = glb
    report["pass"] = not errors
    report["errors"] = [{"code": c, "what": t} for c, t in errors]
    with open(os.path.join(out, "rig-report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=2)
    for c, t in errors:
        print(f"{c} {t}")
    print(f"RIG {'PASS' if not errors else 'FAIL'} {os.path.basename(model)} ({len(errors)} problems) {out}")
    sys.stdout.flush()
    if errors:
        raise SystemExit(1)


main()
